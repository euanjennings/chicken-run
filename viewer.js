// Player page: map, zone, pub list, place card, location and alerts.
window.startViewer = async (opts = {}) => {
  const { createMap, flyIn, createZoneLayer, createPubLayer, addControls, zoneAt, fmtDuration, fmtDist, walkMins, dist, el, PINT, TICK, $ } = PZ;
  const phone = () => innerWidth < 900;
  const { map, ready } = createMap({ basemap: opts.basemap, look: opts.look });
  const setPad = () => { map._crPad = phone() ? { top: 120, bottom: 190, left: 30, right: 30 } : { top: 40, bottom: 40, left: 440, right: 80 }; };
  setPad();
  let zone = null, zl = null, lastKey = '', me = null, phase = null, lastUpdated = null, insideNow = 0, leftNow = 0;
  let sort = 'middle';

  // ---------- toast + vibration ----------
  let toastTimer;
  function toast(text, kind = '') {
    $('toastText').textContent = text; $('toast').className = 'toast show ' + kind;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').className = 'toast ' + kind, 6000);
  }
  const buzz = (p) => { try { navigator.vibrate?.(p); } catch {} };

  // ---------- pubs ----------
  const pubs = createPubLayer(map, {
    onPick: openPlace,
    // a tick is shared with everyone on your team
    onToggle: (id, on) => { if (team()) Backend.setVisit(team(), pubs.game(), id, on).catch(() => toast('Couldn’t share that tick with your team. Check your signal.', 'warn')); },
  });
  pubs.onCount((inside, left) => {
    insideNow = inside; leftNow = left;
    $('sheetCount').textContent = left === inside ? `${inside} pubs to check` : `${left} of ${inside} left to check`;
    $('sheetSub').textContent = inside - left ? `${inside - left} visited` : (sort === 'me' && me ? 'Nearest to you first' : 'Nearest the middle of the zone first');
    $('sheetSub').classList.toggle('accent', inside - left > 0);
  });
  pubs.onChange((why, id) => {
    if (why === 'visited' && id) { updateRow(id); if (placeId === id) renderPlace(); return; }
    renderList();
  });

  // ---------- list (rebuilt only when the zone's pubs, sort or filter change) ----------
  function rowMeta(p) {
    if (sort === 'me' && me) return `${fmtDist(p.dMe)} away, ${walkMins(p.dMe)} min walk`;
    return p.street || (p.type === 'pub' ? 'Pub' : 'Bar');
  }
  function renderList() {
    const ul = $('pubs');
    const sc = $('sheetScroll'), keep = sc.scrollTop;
    const rows = pubs.rows(sort);
    ul.replaceChildren();
    if (!rows.length) {
      const li = el('li', 'empty');
      li.append(Object.assign(el('img', 'mascot'), { src: PZ.mascot(), alt: '' }),
        el('span', '', pubs.all().length ? (pubs.hideVisited() ? 'You’ve visited every pub in the zone.' : 'No pubs are inside the zone.') : 'Finding pubs…'));
      ul.append(li); return;
    }
    const frag = document.createDocumentFragment();
    for (const p of rows) {
      const li = el('li'); li.dataset.id = p.id;
      const main = el('button', 'li-main'); main.type = 'button';
      const icon = el('span', 'li-icon'); icon.innerHTML = PINT;
      const txt = el('span', 'li-text');
      txt.append(el('span', 'li-name', p.name), el('span', 'li-meta', rowMeta(p)));
      main.append(icon, txt);
      main.onclick = () => pubs.pick(p.id, true);
      const chk = el('button', 'li-check'); chk.type = 'button'; chk.innerHTML = TICK;
      chk.onclick = () => pubs.toggleVisited(p.id);
      li.append(main, chk);
      paintRow(li, p);
      frag.append(li);
    }
    ul.append(frag);
    sc.scrollTop = keep;
  }
  function paintRow(li, p) {
    const done = pubs.isVisited(p.id);
    li.classList.toggle('visited', done);
    li.classList.toggle('active', pubs.activeId() === p.id);
    const chk = li.querySelector('.li-check');
    chk.setAttribute('aria-pressed', done);
    chk.setAttribute('aria-label', done ? `${p.name}: visited. Tap to untick.` : `Mark ${p.name} as visited`);
  }
  function updateRow(id) {
    const li = $('pubs').querySelector(`li[data-id="${CSS.escape(id)}"]`);
    if (!li) { renderList(); return; }
    if (pubs.hideVisited() && pubs.isVisited(id)) { renderList(); return; }
    paintRow(li, pubs.get(id));
  }

  // ---------- place card (tap a pin) ----------
  let placeId = null;
  function openPlace(p) {
    placeId = p.id; renderPlace();
    $('place').hidden = false; document.body.classList.add('placing');
    $('pubs').querySelectorAll('li.active').forEach(li => li.classList.remove('active'));
    $('pubs').querySelector(`li[data-id="${CSS.escape(p.id)}"]`)?.classList.add('active');
  }
  function renderPlace() {
    const p = pubs.get(placeId); if (!p) return;
    const done = pubs.isVisited(p.id);
    $('placeName').textContent = p.name;
    const bits = [];
    if (p.address) bits.push(p.address);
    if (zone && !p.inside) bits.push('Outside the zone');
    $('placeAddr').textContent = bits.join('. ');
    $('placeDist').textContent = me ? `${fmtDist(dist(me, p))} away, about ${walkMins(dist(me, p))} min walk` : '';
    $('placeDist').hidden = !me;
    $('placeDir').href = `https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}&travelmode=walking`;
    const b = $('placeVisit');
    b.classList.toggle('done', done);
    b.querySelector('span').textContent = done ? 'Visited' : 'Mark visited';
    b.setAttribute('aria-pressed', done);
  }
  function closePlace() {
    placeId = null; $('place').hidden = true; document.body.classList.remove('placing');
    pubs.clearActive();
    $('pubs').querySelectorAll('li.active').forEach(li => li.classList.remove('active'));
  }
  $('placeClose').onclick = closePlace;
  $('placeVisit').onclick = () => placeId && pubs.toggleVisited(placeId);
  map.on('click', (e) => {
    const hit = map.queryRenderedFeatures(e.point, { layers: ['pubs-pin', 'pubs-cluster', 'pubs-out'].filter(l => map.getLayer(l)) });
    if (!hit.length && placeId) closePlace();
  });

  // ---------- location ----------
  let lastListMe = null;
  const ctr = addControls(map, {
    locate: true,
    getZone: () => zone && zoneAt(zone),
    onLocate: (pos) => {
      me = pos; pubs.setMe(pos); checkMe(); share(pos);
      // only re-sort the list when you've actually moved
      if (sort === 'me' && (!lastListMe || dist(lastListMe, pos) > 25)) { lastListMe = pos; renderList(); }
      if (placeId) renderPlace();
      setSortUI();
    },
    beforeLocate: (go) => askLocation(go),
    onLocateError: (why) => {
      if (sort === 'me' && !me) setSort('middle');
      if (why === 'blocked') showLocHelp(); else toast(why === 'timeout' ? 'Finding you is taking a while. Step outside or turn Wi-Fi on, then tap the arrow again.' : 'Couldn’t find your location. Try again outside or with Wi-Fi on.', 'warn');
    },
  });
  function checkMe() {
    const a = $('alert'); if (!zone) return;
    if (!me) { a.hidden = true; return; }
    const z = zoneAt(zone), d = dist(me, z.center);
    a.hidden = d <= z.radius;
    if (!a.hidden) a.textContent = `You’re outside the zone. Head ${fmtDist(d - z.radius)} towards the middle.`;
  }

  // ---------- asking for location ----------
  // Browsers never re-show their "Allow" popup after someone taps Block, so:
  // 1) explain why before the browser asks, 2) if it's blocked, show how to turn it back on,
  // 3) start automatically the moment it's allowed again.
  let locState = 'prompt';
  const perm = navigator.permissions?.query({ name: 'geolocation' }).then(p => {
    locState = p.state;
    p.onchange = () => { locState = p.state; if (p.state === 'granted') { $('locHelp').hidden = true; ctr.locate(); toast('Location is on.'); } };
    if (p.state === 'granted') ctr.locate();      // already allowed on a previous visit
    return p;
  }).catch(() => null);
  function askLocation(go) {
    if (locState === 'granted') { go(); return; }
    if (locState === 'denied') { showLocHelp(); return; }
    $('locAsk').hidden = false;
    $('locAskYes').onclick = () => { $('locAsk').hidden = true; go(); };
  }
  $('locAskNo').onclick = () => { $('locAsk').hidden = true; if (sort === 'me' && !me) setSort('middle'); };
  function showLocHelp() {
    if (!window.isSecureContext) {
      // Phones refuse location on plain http:// links without ever asking.
      $('locHelpTitle').textContent = 'Location needs a secure link';
      $('locSteps').replaceChildren(el('li', '', 'Open the game from its https:// link (the live site), not a local test address.'));
      $('locRetry').hidden = true; $('locHelp').hidden = false; return;
    }
    const ua = navigator.userAgent;
    const iOS = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const steps = iOS
      ? (/CriOS|FxiOS|EdgiOS/.test(ua)
        ? ['Open the iPhone Settings app', `Scroll down to ${/FxiOS/.test(ua) ? 'Firefox' : /EdgiOS/.test(ua) ? 'Edge' : 'Chrome'} and tap Location`, 'Choose While Using the App', 'Come back here and tap Try again']
        : ['Tap the aA (or page) button on the left of the address bar, tap Website Settings, and set Location to Allow',
           'Still not working? Open Settings, then Privacy & Security, then Location Services. Make sure it’s on, then tap Safari Websites and choose While Using the App',
           'Come back here and tap Try again'])
      : /Android/.test(ua)
        ? ['Tap the icon on the left of the address bar (it looks like two sliders or a lock)', 'Tap Permissions, then Location', 'Choose Allow', 'Tap Try again']
        : ['Click the icon on the left of the address bar', 'Find Location and set it to Allow', 'Click Try again'];
    const ol = $('locSteps'); ol.replaceChildren(...steps.map(t => el('li', '', t)));
    $('locHelp').hidden = false;
  }
  $('locRetry').onclick = () => { $('locHelp').hidden = true; ctr.locate(); };
  $('locClose').onclick = () => { $('locHelp').hidden = true; };

  // ---------- your team, as the chicken sees it ----------
  const team = () => { try { return localStorage.getItem('chickenrun.team') || ''; } catch { return ''; } };
  let lastSent = null, lastSentAt = 0, sharing = false;
  function share(pos, force = false) {
    if (!team() || !pos) return;
    const moved = !lastSent || dist(lastSent, pos) > 15;
    if (!force && !moved && Date.now() - lastSentAt < 45000) return;   // don't spam: every 15 m or 45 s
    lastSent = pos; lastSentAt = Date.now();
    Backend.savePlayer({ team: team(), lat: pos.lat, lng: pos.lng, accuracy: pos.accuracy })
      .then(() => setShareUI(true))
      .catch((e) => { setShareUI(false); toast(e.message || 'Couldn’t send your location to the chicken.', 'warn'); });
  }
  function setShareUI(on) {
    sharing = on;
    $('teamLabel').textContent = team() || 'no team yet';
    $('shareState').textContent = on ? 'Chicken can see you' : 'Location off';
    $('shareState').className = 'share ' + (on ? 'on' : 'off');
  }
  setShareUI(false);
  // keep "last seen" fresh for the chicken while the game is open
  setInterval(() => { if (me && !document.hidden) share(me, true); }, 60000);
  // your team's shared ticks
  const refreshVisits = Backend.subscribeVisits(team, () => pubs.game(), (ids) => pubs.replaceVisited(ids));
  async function joinTeam() {
    if (!team()) return;
    try { await Backend.joinTeam(team()); } catch (e) { toast(e.message || 'Couldn’t join your team. Check your signal.', 'warn'); return; }
    // anything ticked on this phone before joining is shared with the team
    const mine = pubs.all().filter(p => pubs.isVisited(p.id)).map(p => p.id);
    await Promise.all(mine.map(id => Backend.setVisit(team(), pubs.game(), id, true).catch(() => {})));
    refreshVisits();
  }
  addEventListener('team-ready', (e) => {
    joinTeam();
    setShareUI(sharing);
    if (me) share(me, true);
    else askLocation(() => ctr.locate());
  });

  // ---------- sort + filters ----------
  function setSortUI() {
    $('sortMiddle').setAttribute('aria-pressed', sort === 'middle');
    $('sortMe').setAttribute('aria-pressed', sort === 'me');
  }
  function setSort(s) { sort = s; setSortUI(); renderList(); }
  $('sortMiddle').onclick = () => setSort('middle');
  $('sortMe').onclick = () => { if (!me) askLocation(() => { ctr.locate(); toast('Finding you…'); }); setSort('me'); };
  $('hideSearched').onchange = (e) => pubs.setHideVisited(e.target.checked);
  $('resetSearched').onclick = () => { if (confirm('Untick every pub you’ve marked as visited?')) pubs.clearVisited(); };
  $('demo').hidden = Backend.live;

  // ---------- keep screen on ----------
  let lock = null;
  async function wantLock(on) {
    try { if (on) lock = await navigator.wakeLock.request('screen'); else { await lock?.release(); lock = null; } }
    catch { $('wake').checked = false; toast('This phone can’t keep the screen on from a web page.', 'warn'); }
  }
  if (!('wakeLock' in navigator)) $('wakeRow').hidden = true;
  $('wake').onchange = (e) => wantLock(e.target.checked);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && $('wake').checked) wantLock(true); });

  // ---------- bottom sheet (phone) ----------
  const sheet = $('sheet'), PEEK = 150;
  let state = 'peek';
  const snapY = (s) => { const h = sheet.offsetHeight; return s === 'full' ? 0 : s === 'half' ? Math.max(0, h - innerHeight * 0.55) : h - PEEK; };
  function setSheet(s, animate = true) {
    if (!phone()) { sheet.style.transform = ''; return; }
    state = s; sheet.dataset.state = s;
    sheet.style.transition = animate ? '' : 'none';
    sheet.style.transform = `translateY(${snapY(s)}px)`;
    $('sheetToggle').setAttribute('aria-expanded', s !== 'peek');
  }
  let drag = null;
  const handle = $('sheetHandle');
  handle.addEventListener('pointerdown', (e) => {
    if (!phone() || e.target.closest('button')) return;
    drag = { y0: e.clientY, t0: snapY(state), moved: false, at: Date.now() };
    handle.setPointerCapture(e.pointerId); sheet.style.transition = 'none';
  });
  handle.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dy = e.clientY - drag.y0; if (Math.abs(dy) > 4) drag.moved = true;
    sheet.style.transform = `translateY(${Math.max(0, drag.t0 + dy)}px)`;
  });
  const endDrag = (e) => {
    if (!drag) return;
    const dy = e.clientY - drag.y0, v = dy / Math.max(1, Date.now() - drag.at), moved = drag.moved;
    drag = null; sheet.style.transition = '';
    if (!moved) { setSheet(state === 'peek' ? 'half' : 'peek'); return; }
    const order = ['full', 'half', 'peek'];
    if (Math.abs(v) > 0.45) { const i = order.indexOf(state) + (v > 0 ? 1 : -1); setSheet(order[Math.max(0, Math.min(2, i))]); return; }
    const y = snapY(state) + dy;
    setSheet(order.reduce((b, s) => Math.abs(snapY(s) - y) < Math.abs(snapY(b) - y) ? s : b, 'peek'));
  };
  handle.addEventListener('pointerup', endDrag); handle.addEventListener('pointercancel', endDrag);
  $('sheetToggle').onclick = () => setSheet(state === 'peek' ? 'half' : 'peek');
  addEventListener('resize', () => { setPad(); setSheet(state, false); });
  $('pubs').addEventListener('click', (e) => { if (phone() && e.target.closest('.li-main')) setSheet('peek'); });
  setSheet('peek', false);

  // ---------- live zone ----------
  function tick() {
    if (!zone || !zl) return;
    const z = zoneAt(zone);
    const key = `${z.center.lat.toFixed(6)},${z.center.lng.toFixed(6)},${z.radius.toFixed(1)},${z.target.radius}`;
    if (key !== lastKey) { lastKey = key; zl.draw(z.center, z.radius, z.target); pubs.setZone(z); checkMe(); }
    const s = Date.parse(zone.shrink_start), e = Date.parse(zone.shrink_end);
    const progress = e > s ? Math.min(1, Math.max(0, (Date.now() - s) / (e - s))) : 1;
    const now = z.closing ? 'closing' : 'holding';
    if (phase && now !== phase) {
      if (now === 'closing') { toast(`The zone is closing. You’ve ${fmtDuration(z.remainingMs)} to get inside.`, 'warn'); buzz([220, 120, 220]); }
      else { toast(`The zone has closed. ${insideNow} pubs left inside.`); buzz(200); }
    }
    phase = now;
    document.body.dataset.phase = now;
    const km = z.radius >= 1000, size = km ? `${(z.radius / 1000).toFixed(1)} km` : `${Math.round(z.radius)} m`;
    $('statusLine').textContent = z.closing ? `Zone closing, ${fmtDuration(z.remainingMs)} left` : `Zone holding at ${size}`;
    $('bar').style.transform = `scaleX(${z.closing ? 1 - progress : 0})`;
    const pot = Number(zone.pot) || 0;
    if (pot !== lastPot) {
      if (lastPot != null) { $('pot').parentElement.classList.remove('bump'); void $('pot').offsetWidth; $('pot').parentElement.classList.add('bump'); }
      lastPot = pot; $('pot').textContent = PZ.fmtMoney(pot);
    }
  }
  let lastPot = null;

  try {
    const zoneP = Backend.getZone();
    await ready;
    zl = createZoneLayer(map);
    zone = await zoneP; lastUpdated = zone.updated_at;
    pubs.setGame(zone.game);
    pubs.setExcluded(zone.hidden);
    const z0 = zoneAt(zone);
    tick();
    flyIn(map, z0.center, z0.radius, { padding: map._crPad });
    Backend.subscribe(row => {
      // only shout about it when the circle itself jumped (not when the pot changes)
      const moved = row.to_lat !== zone.to_lat || row.to_lng !== zone.to_lng || row.to_radius !== zone.to_radius;
      const instant = moved && Date.parse(row.shrink_end) <= Date.parse(row.shrink_start);
      const potUp = Number(row.pot) > Number(zone.pot);
      lastUpdated = row.updated_at; zone = row;
      const newGame = pubs.setGame(row.game);
      pubs.setExcluded(row.hidden);
      if (newGame) refreshVisits();
      tick();
      if (newGame) { toast('A new game has started. Your ticks have been cleared.', 'warn'); buzz([220, 120, 220]); return; }
      if (instant) { toast(`The zone has moved. ${insideNow} pubs inside now.`, 'warn'); buzz([220, 120, 220]); }
      else if (potUp) toast(`The pot is now ${PZ.fmtMoney(Number(row.pot))}.`);
    });
    setInterval(tick, 250);
    const at = await pubs.load();
    $('status').textContent = `Pub data from OpenStreetMap, ${new Date(at).toLocaleDateString()}`;
    renderList();
    if (team()) joinTeam();
  } catch (err) {
    $('splashText').textContent = err.message || 'Something went wrong loading the game. Reload to try again.';
    return;
  }
  document.body.classList.add('ready');
  return map;
};
