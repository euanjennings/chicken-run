// Thin data layer: Supabase when configured, otherwise a localStorage demo mode
// (so you can try the admin + viewer pages in two tabs without any setup).
(() => {
const cfg = window.PZ_CONFIG || {};
const live = !!(cfg.supabaseUrl && cfg.supabaseAnonKey);
const sb = live ? window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey) : null;

const DEMO_PLAYERS = 'chickenrun.demo.players', DEVICE_KEY = 'chickenrun.device', DEMO_VISITS = 'chickenrun.demo.visits';
const teamKey = (t) => (t || '').trim().toLowerCase();
const DEMO_ZONE = 'pubzone.demo.zone', DEMO_SECRET = 'pubzone.demo.secret', DEMO_LOGIN = 'chickenrun.demo.admin', DEMO_ADMIN_HASH = 'chickenrun.demo.adminHash';
// The single admin account. Players never sign in; the admin only ever types a password.
const ADMIN_EMAIL = cfg.adminEmail || 'admin@chickenrun.app';
async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('chickenrun:' + text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}
const now = () => new Date().toISOString();
function defaultZone() {
  const { lat, lng } = window.PZ.CITY;
  return { from_lat: lat, from_lng: lng, from_radius: 1500, to_lat: lat, to_lng: lng, to_radius: 1500, shrink_start: now(), shrink_end: now(), pot: 0 };
}
const ZONE_COLS = 'from_lat,from_lng,from_radius,to_lat,to_lng,to_radius,shrink_start,shrink_end,updated_at,pot,game,hidden';
const local = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};
const localSubs = [];

window.Backend = {
  live,

  async getZone() {
    if (!live) return local.get(DEMO_ZONE) || defaultZone();
    const { data, error } = await sb.from('zone').select(ZONE_COLS).eq('id', 1).single();
    if (error) throw error;
    return data;
  },

  // Calls cb(zone) whenever the zone changes. Realtime, plus a slow poll as a safety net.
  subscribe(cb) {
    if (!live) {
      localSubs.push(cb);
      addEventListener('storage', (e) => { if (e.key === DEMO_ZONE && e.newValue) cb(JSON.parse(e.newValue)); });
      return;
    }
    sb.channel('zone')
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'zone' }, (p) => cb(p.new))
      .subscribe();
    const poll = () => this.getZone().then(cb).catch(() => {});
    setInterval(poll, 15000);
    addEventListener('online', poll);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });
  },

  async saveZone(z) {
    const row = { ...z, updated_at: now() };
    if (!live) { const merged = { ...(local.get(DEMO_ZONE) || defaultZone()), ...row }; local.set(DEMO_ZONE, merged); localSubs.forEach(cb => cb(merged)); return merged; }
    const { data, error } = await sb.from('zone').update(row).eq('id', 1).select(ZONE_COLS);
    if (error) throw error;
    if (!data.length) throw new Error('Not allowed: this account is not an admin.');
    return data[0];
  },

  // The pot: how much money is left. Everyone can see it; only the admin can change it.
  async savePot(amount) {
    return this.saveZone({ pot: Math.max(0, Math.round(amount * 100) / 100) });
  },

  // ----- admin only -----
  async getSecret() {
    if (!live) { const s = local.get(DEMO_SECRET); return s && s.lat != null ? s : null; }
    const { data, error } = await sb.from('hider').select('pub_id,pub_name,lat,lng').eq('id', 1).maybeSingle();
    if (error) throw error;
    return data && data.lat != null ? data : null;
  },
  async saveSecret(s) {
    if (!live) { local.set(DEMO_SECRET, s); return; }
    const { data, error } = await sb.from('hider').upsert({ id: 1, ...s, updated_at: now() }).select('id');
    if (error) throw error;
    if (!data.length) throw new Error('Not allowed: this account is not an admin.');
  },

  // ----- teams (players) -----
  // Players don't log in. Each phone gets an invisible anonymous identity the first time it
  // shares a location, so it can only ever update its own team's row. Only the admin can read them.
  async me() {
    if (!live) {
      let id = local.get(DEVICE_KEY);
      if (!id) { id = crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2); local.set(DEVICE_KEY, id); }
      return id;
    }
    let { data: { session } } = await sb.auth.getSession();
    if (session?.user?.email === ADMIN_EMAIL) return session.user.id;
    if (!session) {
      const { data, error } = await sb.auth.signInAnonymously();
      if (error) throw new Error('Couldn’t join the game (' + error.message + '). The organiser needs to allow anonymous sign-ins in Supabase.');
      session = data.session;
    }
    return session.user.id;
  },
  async savePlayer({ team, lat, lng, accuracy }) {
    const id = await this.me();
    const row = { id, team, lat, lng, accuracy: accuracy == null ? null : Math.round(accuracy), updated_at: now() };
    if (!live) {
      const all = local.get(DEMO_PLAYERS) || {}; all[id] = row; local.set(DEMO_PLAYERS, all); return;
    }
    const { error } = await sb.from('players').upsert(row);
    if (error) throw error;
  },
  // Join (or rename) your team without needing a location yet.
  async joinTeam(team) {
    const id = await this.me();
    if (!live) { const all = local.get(DEMO_PLAYERS) || {}; all[id] = { ...(all[id] || { lat: null, lng: null }), id, team, updated_at: now() }; local.set(DEMO_PLAYERS, all); return; }
    const { error } = await sb.from('players').upsert({ id, team, updated_at: now() });
    if (error) throw error;
  },
  // Team names already playing, newest first (no locations).
  async teamNames() {
    if (!live) {
      // one name per team: the spelling most of its phones use, preferring one with capitals
      const teams = new Map();
      for (const p of Object.values(local.get(DEMO_PLAYERS) || {})) {
        if (!p.team) continue;
        const k = teamKey(p.team), t = teams.get(k) || { last: 0, names: {} };
        t.names[p.team.trim()] = (t.names[p.team.trim()] || 0) + 1;
        t.last = Math.max(t.last, Date.parse(p.updated_at) || 0); teams.set(k, t);
      }
      const best = (names) => Object.entries(names).sort((a, b) => (b[1] - a[1]) || ((b[0] !== b[0].toLowerCase()) - (a[0] !== a[0].toLowerCase())))[0][0];
      return [...teams.values()].sort((a, b) => b.last - a.last).map(t => best(t.names));
    }
    const { data, error } = await sb.rpc('team_names');
    if (error) throw error;
    return (data || []).map(r => typeof r === 'string' ? r : r.team_names ?? Object.values(r)[0]);
  },

  // ----- the team's shared ticks -----
  async getVisits(team, game) {
    const k = teamKey(team); if (!k) return [];
    if (!live) return Object.keys((local.get(DEMO_VISITS) || {})[`${k}|${game || ''}`] || {});
    await this.me();
    const { data, error } = await sb.from('visits').select('pub_id').eq('team_key', k).eq('game', game || '');
    if (error) throw error;
    return data.map(r => r.pub_id);
  },
  async setVisit(team, game, pubId, on) {
    const k = teamKey(team); if (!k) return;
    if (!live) {
      const all = local.get(DEMO_VISITS) || {}, key = `${k}|${game || ''}`;
      all[key] = all[key] || {}; if (on) all[key][pubId] = 1; else delete all[key][pubId];
      local.set(DEMO_VISITS, all); return;
    }
    await this.me();
    const q = on ? sb.from('visits').upsert({ team_key: k, game: game || '', pub_id: pubId })
                 : sb.from('visits').delete().eq('team_key', k).eq('game', game || '').eq('pub_id', pubId);
    const { error } = await q;
    if (error) throw error;
  },
  // Calls cb(pubIds) whenever a teammate ticks or unticks a pub. getTeam/getGame are read fresh each time.
  subscribeVisits(getTeam, getGame, cb) {
    const refresh = () => { if (getTeam()) this.getVisits(getTeam(), getGame()).then(cb).catch(() => {}); };
    if (!live) { addEventListener('storage', (e) => { if (e.key === DEMO_VISITS) refresh(); }); return refresh; }
    sb.channel('visits').on('postgres_changes', { event: '*', schema: 'public', table: 'visits' }, refresh).subscribe();
    setInterval(refresh, 15000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
    return refresh;
  },

  async listPlayers() {
    if (!live) return Object.values(local.get(DEMO_PLAYERS) || {});
    const { data, error } = await sb.from('players').select('id,team,lat,lng,accuracy,updated_at').order('updated_at', { ascending: false });
    if (error) throw error;
    return data;
  },
  // Admin only: calls cb(list) whenever any team moves.
  subscribePlayers(cb) {
    const refresh = () => this.listPlayers().then(cb).catch(() => {});
    if (!live) {
      addEventListener('storage', (e) => { if (e.key === DEMO_PLAYERS) refresh(); });
      setInterval(refresh, 5000);
      return refresh();
    }
    sb.channel('players')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'players' }, refresh)
      .subscribe();
    setInterval(refresh, 15000);
    return refresh();
  },

  // ----- the admin account -----
  // There is exactly one admin. Nobody has a password until the admin page is first opened;
  // whoever opens it first chooses the password (meant to be the chicken). After that the page only signs in.
  async adminExists() {
    if (!live) return !!local.get(DEMO_ADMIN_HASH);
    const { data, error } = await sb.rpc('admin_claimed');
    if (error) throw error;
    return !!data;
  },
  async createAdmin(password) {
    if (password.length < 8) throw new Error('Use at least 8 characters.');
    if (!live) {
      if (local.get(DEMO_ADMIN_HASH)) throw new Error('The admin password has already been set.');
      local.set(DEMO_ADMIN_HASH, await sha256(password));
      try { sessionStorage.setItem(DEMO_LOGIN, '1'); } catch {}
      return;
    }
    const { data, error } = await sb.auth.signUp({ email: ADMIN_EMAIL, password });
    if (error) throw new Error(/registered|exists/i.test(error.message) ? 'The admin password has already been set.' : error.message);
    if (!data.session) throw new Error('Supabase is asking for email confirmation. Turn off "Confirm email" in Supabase (Authentication, Sign In / Providers, Email).');
  },
  async session() {
    if (!live) { try { return sessionStorage.getItem(DEMO_LOGIN) ? { demo: true } : null; } catch { return null; } }
    const { data } = await sb.auth.getSession();
    return data.session;
  },
  async isAdmin() {
    if (!live) return !!(await this.session());
    const { data: { user } } = await sb.auth.getUser();
    return user?.email === ADMIN_EMAIL;
  },
  async signIn(password) {
    if (!live) {
      if ((await sha256(password)) !== local.get(DEMO_ADMIN_HASH)) throw new Error('That password is wrong.');
      try { sessionStorage.setItem(DEMO_LOGIN, '1'); } catch {}
      return;
    }
    const { error } = await sb.auth.signInWithPassword({ email: ADMIN_EMAIL, password });
    if (error) throw new Error(/invalid/i.test(error.message) ? 'That password is wrong.' : error.message);
  },
  async changePassword(password) {
    if (password.length < 8) throw new Error('Use at least 8 characters.');
    if (!live) { local.set(DEMO_ADMIN_HASH, await sha256(password)); return; }
    const { error } = await sb.auth.updateUser({ password });
    if (error) throw error;
  },
  async signOut() { if (live) await sb.auth.signOut(); else try { sessionStorage.removeItem(DEMO_LOGIN); } catch {} },
};
})();
