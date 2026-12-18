// Thin data layer: Supabase when configured, otherwise a localStorage demo mode
// (so you can try the admin + viewer pages in two tabs without any setup).
(() => {
const cfg = window.PZ_CONFIG || {};
const live = !!(cfg.supabaseUrl && cfg.supabaseAnonKey);
const sb = live ? window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey) : null;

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
const ZONE_COLS = 'from_lat,from_lng,from_radius,to_lat,to_lng,to_radius,shrink_start,shrink_end,updated_at,pot';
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
