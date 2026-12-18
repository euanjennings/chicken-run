// Chicken Run: shared globe/map, zone and pub logic for index.html (players) and admin.html.
(() => {
const CITY = { lat: 52.6638, lng: -8.6267 };   // Limerick city centre
const AREA_HALF_M = 6000;                       // load every pub in a 12 x 12 km box
const CACHE_KEY = 'chickenrun.osm.v1';
const CACHE_TTL = 24 * 3600 * 1000;
const OVERPASS = [
  'https://overpass-api.de/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;

const $ = (id) => document.getElementById(id);
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

// ---------- geometry (plain {lat, lng} objects) ----------
const R_EARTH = 6371008.8, RAD = Math.PI / 180;
function offset(p, d, bearing) {
  const a = d / R_EARTH, b = bearing * RAD, la1 = p.lat * RAD, lo1 = p.lng * RAD;
  const la2 = Math.asin(Math.sin(la1) * Math.cos(a) + Math.cos(la1) * Math.sin(a) * Math.cos(b));
  const lo2 = lo1 + Math.atan2(Math.sin(b) * Math.sin(a) * Math.cos(la1), Math.cos(a) - Math.sin(la1) * Math.sin(la2));
  return { lat: la2 / RAD, lng: lo2 / RAD };
}
function dist(p, q) {
  const dLat = (q.lat - p.lat) * RAD, dLng = (q.lng - p.lng) * RAD;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(p.lat * RAD) * Math.cos(q.lat * RAD) * Math.sin(dLng / 2) ** 2;
  return 2 * R_EARTH * Math.asin(Math.sqrt(h));
}
function ring(c, r, n = 128) {
  const pts = [];
  for (let i = 0; i <= n; i++) { const p = offset(c, r, (i % n) * 360 / n); pts.push([p.lng, p.lat]); }
  return pts;
}
const ll = (p) => [p.lng, p.lat];

// Zone row → current circle. Every client interpolates the shrink locally.
function zoneAt(z, t = Date.now()) {
  const s = Date.parse(z.shrink_start), e = Date.parse(z.shrink_end);
  const k = e <= s ? 1 : Math.min(1, Math.max(0, (t - s) / (e - s)));
  return {
    center: { lat: z.from_lat + (z.to_lat - z.from_lat) * k, lng: z.from_lng + (z.to_lng - z.from_lng) * k },
    radius: z.from_radius + (z.to_radius - z.from_radius) * k,
    target: { center: { lat: z.to_lat, lng: z.to_lng }, radius: z.to_radius },
    closing: k < 1 && t >= s,
    remainingMs: Math.max(0, e - t),
  };
}

/**
 * Random circle of radius r that contains the secret point (well inside the edge),
 * does NOT have it near the centre, and optionally fits inside `within` and/or
 * has its centre near `centerNear`. Uniform over valid centres, so it leaks nothing.
 */
function smartCircle({ secret, r, within, centerNear, minFrac = 0.3, maxFrac = 0.8, margin = 0 }) {
  const cap = Math.max(0, (r - margin) / r);
  const ok = (c) => (!within || dist(c, within.center) + r <= within.radius) &&
                    (!centerNear || dist(c, centerNear.center) <= centerNear.radius);
  for (const [lo, hi] of [[minFrac, maxFrac], [minFrac * 0.6, 0.85], [0.1, 0.9], [0, 0.9]]) {
    for (let i = 0; i < 4000; i++) {
      const h = Math.min(hi, cap), l = Math.min(lo, h);
      const d = r * Math.sqrt(l * l + Math.random() * (h * h - l * l));
      const c = offset(secret, d, Math.random() * 360);
      if (ok(c)) return c;
    }
  }
  return null;
}

// ---------- the globe ----------
const STYLE = {
  version: 8,
  sky: {
    'sky-color': '#0b1b3a', 'horizon-color': '#bcd6ff', 'fog-color': '#d9e7ff',
    'sky-horizon-blend': 0.6, 'horizon-fog-blend': 0.7, 'fog-ground-blend': 0.85,
    'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 9, 1, 12, 0],
  },
  glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
  sources: {
    sat: {
      type: 'raster', tileSize: 256, maxzoom: 19,
      tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
      attribution: 'Imagery © Esri, Maxar, Earthstar Geographics',
    },
    omt: { type: 'vector', url: 'https://tiles.openfreemap.org/planet', attribution: '© OpenStreetMap contributors · OpenFreeMap' },
  },
  layers: [
    { id: 'space', type: 'background', paint: { 'background-color': '#050b18' } },
    { id: 'sat', type: 'raster', source: 'sat', paint: { 'raster-saturation': -0.1, 'raster-contrast': 0.08, 'raster-fade-duration': 200 } },
    {
      id: 'buildings', type: 'fill-extrusion', source: 'omt', 'source-layer': 'building', minzoom: 14.5,
      paint: {
        'fill-extrusion-color': '#e8eef6',
        'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 6],
        'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
        'fill-extrusion-opacity': ['interpolate', ['linear'], ['zoom'], 14.5, 0, 16, 0.6],
      },
    },
  ],
};
const LABELS = [
  {
    id: 'water-name', type: 'symbol', source: 'omt', 'source-layer': 'water_name', minzoom: 12,
    layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Italic'], 'text-size': 13, 'symbol-placement': 'line', 'text-letter-spacing': 0.1 },
    paint: { 'text-color': '#cfe6ff', 'text-halo-color': 'rgba(0,20,50,.55)', 'text-halo-width': 1.2 },
  },
  {
    id: 'road-name', type: 'symbol', source: 'omt', 'source-layer': 'transportation_name', minzoom: 15,
    layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Regular'], 'text-size': 11.5, 'symbol-placement': 'line' },
    paint: { 'text-color': '#ffffff', 'text-halo-color': 'rgba(0,0,0,.65)', 'text-halo-width': 1.3 },
  },
  {
    id: 'place-name', type: 'symbol', source: 'omt', 'source-layer': 'place', minzoom: 5,
    filter: ['in', ['get', 'class'], ['literal', ['city', 'town', 'suburb', 'neighbourhood', 'quarter']]],
    layout: {
      'text-field': ['get', 'name'], 'text-font': ['Noto Sans Bold'],
      'text-size': ['match', ['get', 'class'], 'city', 18, 'town', 15, 13],
      'text-max-width': 8,
    },
    paint: { 'text-color': '#ffffff', 'text-halo-color': 'rgba(0,0,0,.6)', 'text-halo-width': 1.5 },
  },
];

/**
 * basemap: 'satellite' (Esri imagery + 3D buildings) or an OpenFreeMap vector style:
 * 'positron', 'liberty', 'bright', 'dark', 'fiord'.
 * look: { ring, halo, glow, lit, litOpacity, next, plan, storm, stormOpacity, buildings, sweep }
 */
function createMap({ basemap = 'satellite', look = {} } = {}) {
  const sat = basemap === 'satellite';
  const L = { ring: '#ffffff', storm: '#06102a', stormOpacity: 0.5, halo: '#000000', glow: null, lit: null, litOpacity: 0.08,
              buildings: null, sweep: null, ...look };
  L.next = L.next || L.ring; L.plan = L.plan || '#f6b40e';
  const map = new maplibregl.Map({
    container: 'map',
    style: sat ? STYLE : `https://tiles.openfreemap.org/styles/${basemap}`,
    center: [CITY.lng, CITY.lat], zoom: 13.5, pitch: 0, bearing: 0, minZoom: 10,
    maxPitch: 70,
    attributionControl: { compact: true },
  });
  const ready = new Promise(res => map.on('load', () => {
    const layers = map.getStyle().layers;
    // Re-tint the base style (e.g. turn the near-black dark style into a readable charcoal grey).
    for (const [id, props] of Object.entries(L.recolor || {})) {
      if (!map.getLayer(id)) continue;
      for (const [k, v] of Object.entries(props)) { try { map.setPaintProperty(id, k, v); } catch {} }
    }
    const firstSymbol = sat ? undefined : layers.find(l => l.type === 'symbol')?.id;
    // Optional 3D buildings on vector styles (OpenFreeMap's source is called "openmaptiles").
    if (!sat && L.buildings && map.getSource('openmaptiles')) {
      layers.filter(l => l['source-layer'] === 'building').forEach(l => map.setLayoutProperty(l.id, 'visibility', 'none'));
      map.addLayer({
        id: 'cr-buildings', type: 'fill-extrusion', source: 'openmaptiles', 'source-layer': 'building', minzoom: 13,
        paint: {
          'fill-extrusion-color': L.buildings,
          'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 7],
          'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
          'fill-extrusion-opacity': 0.92,
          'fill-extrusion-vertical-gradient': true,
        },
      }, firstSymbol);
    }
    ['storm', 'zone', 'zonefill', 'next', 'plan', 'sweep'].forEach(id => map.addSource(id, { type: 'geojson', data: empty() }));
    if (L.lit) map.addLayer({ id: 'lit', type: 'fill', source: 'zonefill', paint: { 'fill-color': L.lit, 'fill-opacity': L.litOpacity } }, firstSymbol);
    map.addLayer({ id: 'storm', type: 'fill', source: 'storm', paint: { 'fill-color': L.storm, 'fill-opacity': L.stormOpacity } }, firstSymbol);
    if (sat) LABELS.forEach(l => map.addLayer(l));
    if (L.sweep) map.addLayer({ id: 'sweep', type: 'fill', source: 'sweep', paint: { 'fill-color': L.sweep, 'fill-opacity': ['get', 'o'] } }, firstSymbol);
    if (L.glow) {
      map.addLayer({ id: 'zone-glow', type: 'line', source: 'zone', paint: { 'line-color': L.glow, 'line-opacity': 0.55, 'line-width': 18, 'line-blur': 14 } });
    } else {
      map.addLayer({ id: 'zone-halo', type: 'line', source: 'zone', paint: { 'line-color': L.halo, 'line-opacity': 0.85, 'line-width': 7, 'line-blur': 1 } });
    }
    map.addLayer({ id: 'zone-line', type: 'line', source: 'zone', paint: { 'line-color': L.ring, 'line-width': 3 } });
    map.addLayer({ id: 'next-line', type: 'line', source: 'next', paint: { 'line-color': L.next, 'line-width': 2, 'line-dasharray': [2, 1.6], 'line-opacity': 0.95 } });
    map.addLayer({ id: 'plan-line', type: 'line', source: 'plan', paint: { 'line-color': L.plan, 'line-width': 3, 'line-dasharray': [2, 1.5] } });
    res(map);
  }));
  map._crLook = L;
  return { map, ready };
}
const empty = () => ({ type: 'FeatureCollection', features: [] });
const line = (coords) => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: coords }, properties: {} });

// Frame the whole zone circle on screen (padding = space taken by floating UI).
function flyIn(map, center, radius, { padding = 40, animate = false, pitch = 0, bearing = 0 } = {}) {
  const r = radius * 1.08;
  const sw = offset(offset(center, r, 180), r, 270), ne = offset(offset(center, r, 0), r, 90);
  map.fitBounds([ll(sw), ll(ne)], { padding, pitch: 0, bearing: 0, duration: animate && !REDUCED ? 800 : 0 });
  if (pitch && !REDUCED) map.easeTo({ pitch, bearing, zoom: map.getZoom() + 0.15, duration: 2600, easing: t => 1 - Math.pow(1 - t, 3) });
  else if (pitch) map.jumpTo({ pitch, bearing });
}

function createZoneLayer(map) {
  let cur = null;
  const sweepOn = !!map._crLook?.sweep && !REDUCED;
  // Searchlight: a leading wedge plus fading trail wedges, rotating once every ~9 s.
  function sweep(t) {
    if (cur) {
      const lead = (t / 25) % 360, feats = [];
      for (let i = 0; i < 10; i++) {
        const a0 = lead - (i + 1) * 3.2, a1 = lead - i * 3.2, pts = [ll(cur.center)];
        for (let a = a0; a <= a1 + 0.01; a += 0.8) pts.push(ll(offset(cur.center, cur.radius, a)));
        pts.push(ll(cur.center));
        feats.push({ type: 'Feature', properties: { o: 0.26 * Math.pow(1 - i / 10, 1.6) }, geometry: { type: 'Polygon', coordinates: [pts] } });
      }
      map.getSource('sweep')?.setData({ type: 'FeatureCollection', features: feats });
    }
    requestAnimationFrame(sweep);
  }
  if (sweepOn) requestAnimationFrame(sweep);
  return {
    draw(center, radius, target) {
      cur = { center, radius };
      const hole = ring(center, radius);
      const box = [[center.lng - 40, center.lat - 30], [center.lng + 40, center.lat - 30], [center.lng + 40, Math.min(85, center.lat + 30)], [center.lng - 40, Math.min(85, center.lat + 30)], [center.lng - 40, center.lat - 30]];
      map.getSource('storm').setData({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [box, hole.slice().reverse()] }, properties: {} });
      map.getSource('zonefill').setData({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [hole] }, properties: {} });
      map.getSource('zone').setData(line(hole));
      const showNext = target && (Math.abs(target.radius - radius) > 1 || dist(target.center, center) > 1);
      map.getSource('next').setData(showNext ? line(ring(target.center, target.radius)) : empty());
    },
    plan(center, radius) {
      map.getSource('plan').setData(center ? line(ring(center, radius)) : empty());
    },
  };
}

// ---------- pubs ----------
// Pins are drawn by the map engine (WebGL symbol layers), not as HTML elements, so panning stays smooth on phones.
const PINT_PATHS = {
  glass: 'M6.2 5.5h11.6l-1.3 14.1a1.6 1.6 0 0 1-1.6 1.4H9.1a1.6 1.6 0 0 1-1.6-1.4z',
  beer: 'M6.9 9.2h10.2l-1 10.3a.9.9 0 0 1-.9.8H8.8a.9.9 0 0 1-.9-.8z',
  foam: 'M5.6 6.6c0-1.9 1.6-3.2 3.3-2.9.6-1 1.8-1.6 3.1-1.6s2.5.6 3.1 1.6c1.7-.3 3.3 1 3.3 2.9 0 1.3-.9 2.4-2.1 2.6H7.7c-1.2-.2-2.1-1.3-2.1-2.6z',
};
const PINT = `<svg viewBox="0 0 24 24" aria-hidden="true"><path class="glass" d="${PINT_PATHS.glass}"/><path class="beer" d="${PINT_PATHS.beer}"/><path class="foam" d="${PINT_PATHS.foam}"/></svg>`;
const TICK = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.2 4.2L19 7" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const CHECK_KEY = 'chickenrun.searched.v1';
const WALK_M_PER_MIN = 80;
const fmtDist = (m) => m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`;
const walkMins = (m) => Math.max(1, Math.round(m / WALK_M_PER_MIN));

// Teardrop map pins drawn on a canvas once, then handed to the map as images.
function pinImage({ body, ring, glyph, liquid, tick = false, scale = 1 }) {
  const r = 2, W = 40 * scale, H = 50 * scale;
  const c = document.createElement('canvas'); c.width = W * r; c.height = H * r;
  const g = c.getContext('2d'); g.scale(r * scale, r * scale);
  // drop shadow
  g.save(); g.fillStyle = 'rgba(0,0,0,.35)'; g.beginPath(); g.ellipse(20, 47, 6, 2.2, 0, 0, Math.PI * 2); g.fill(); g.restore();
  // teardrop
  const pin = new Path2D('M20 46 C20 46 5 30.5 5 19.5 A15 15 0 1 1 35 19.5 C35 30.5 20 46 20 46 Z');
  g.fillStyle = body; g.fill(pin);
  g.lineWidth = 2; g.strokeStyle = ring; g.stroke(pin);
  if (tick) {
    g.strokeStyle = glyph; g.lineWidth = 3.2; g.lineCap = 'round'; g.lineJoin = 'round';
    g.beginPath(); g.moveTo(13, 19.5); g.lineTo(18, 24.5); g.lineTo(27.5, 14.5); g.stroke();
  } else {
    g.save(); g.translate(8.6, 7.6); g.scale(0.95, 0.95);
    g.fillStyle = liquid; g.fill(new Path2D(PINT_PATHS.beer));
    g.lineWidth = 1.5; g.strokeStyle = glyph; g.stroke(new Path2D(PINT_PATHS.glass));
    g.fillStyle = glyph; g.fill(new Path2D(PINT_PATHS.foam));
    g.restore();
  }
  return { width: c.width, height: c.height, data: g.getImageData(0, 0, c.width, c.height).data };
}
function addPinImages(map, theme) {
  const T = { pin: '#ffffff', ink: '#1c1c1e', accent: '#cc5500', visited: '#48484a', ...theme };
  const imgs = {
    'pin': pinImage({ body: T.pin, ring: T.ink, glyph: T.ink, liquid: T.accent }),
    'pin-visited': pinImage({ body: T.visited, ring: '#1c1c1e', glyph: '#ffffff', tick: true }),
    'pin-active': pinImage({ body: T.accent, ring: '#ffffff', glyph: '#ffffff', liquid: '#ffffff', scale: 1.25 }),
    'pin-active-visited': pinImage({ body: T.accent, ring: '#ffffff', glyph: '#ffffff', tick: true, scale: 1.25 }),
  };
  for (const [k, v] of Object.entries(imgs)) if (!map.hasImage(k)) map.addImage(k, v, { pixelRatio: 2 });
}

/**
 * Pub data + map layers. The page draws its own list from rows(); this module only keeps state
 * and the map in sync. onChange fires when the set of pubs inside the zone (or visited state) changes.
 */
function createPubLayer(map, { onPick, onToggle, theme, admin = false } = {}) {
  let excluded = new Set();   // pubs the chicken removed from the game (players never see them)
  let all = [], byId = new Map(), activeId = null, zone = null, includeBars = true, hideVisited = false, me = null;
  let game = '';                                   // ticks are saved per game
  let visited = new Set(store.get(CHECK_KEY) || []);
  const checkKey = () => game ? `${CHECK_KEY}:${game}` : CHECK_KEY;
  const changeFns = [], countFns = [];
  let layersReady = false, lastMembership = '';

  const visible = (p) => p.type === 'pub' || includeBars;
  const inGame = (p) => visible(p) && !excluded.has(p.id);

  function addLayers() {
    if (layersReady) return;
    addPinImages(map, theme);
    map.addSource('pubs-in', { type: 'geojson', data: empty(), cluster: true, clusterMaxZoom: 13, clusterRadius: 22 });
    map.addSource('pubs-out', { type: 'geojson', data: empty() });
    map.addLayer({ id: 'pubs-out', type: 'circle', source: 'pubs-out', paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 12, 2.5, 16, 5], 'circle-color': '#8e8e93',
      'circle-stroke-color': '#1c1c1e', 'circle-stroke-width': 1.5, 'circle-opacity': 0.8 } });
    map.addLayer({ id: 'pubs-cluster', type: 'circle', source: 'pubs-in', filter: ['has', 'point_count'], paint: {
      'circle-color': '#ffffff', 'circle-stroke-color': '#1c1c1e', 'circle-stroke-width': 2,
      'circle-radius': ['step', ['get', 'point_count'], 15, 5, 18, 15, 22, 30, 26] } });
    map.addLayer({ id: 'pubs-cluster-count', type: 'symbol', source: 'pubs-in', filter: ['has', 'point_count'],
      layout: { 'text-field': ['get', 'point_count_abbreviated'], 'text-font': ['Noto Sans Bold'], 'text-size': 14, 'text-allow-overlap': true },
      paint: { 'text-color': '#1c1c1e' } });
    map.addLayer({ id: 'pubs-pin', type: 'symbol', source: 'pubs-in', filter: ['!', ['has', 'point_count']],
      layout: {
        'icon-image': ['case',
          ['all', ['get', 'active'], ['get', 'visited']], 'pin-active-visited',
          ['get', 'active'], 'pin-active',
          ['get', 'visited'], 'pin-visited', 'pin'],
        'icon-anchor': 'bottom', 'icon-allow-overlap': true, 'icon-ignore-placement': true,
        'icon-size': ['interpolate', ['linear'], ['zoom'], 13, 0.8, 17, 1],
        'symbol-sort-key': ['case', ['get', 'active'], 2, ['get', 'visited'], 0, 1],
        'text-field': ['step', ['zoom'], '', 16, ['get', 'name']],
        'text-font': ['Noto Sans Bold'], 'text-size': 12, 'text-anchor': 'top', 'text-offset': [0, 0.35], 'text-optional': true, 'text-max-width': 9,
      },
      paint: { 'text-color': '#ffffff', 'text-halo-color': '#1c1c1e', 'text-halo-width': 1.6 } });

    map.on('click', 'pubs-pin', (e) => { const id = e.features[0]?.properties.id; if (id) pick(id, false); });
    map.on('click', 'pubs-cluster', async (e) => {
      const f = e.features[0];
      const z = await map.getSource('pubs-in').getClusterExpansionZoom(f.properties.cluster_id);
      map.easeTo({ center: f.geometry.coordinates, zoom: z + 0.3, duration: REDUCED ? 0 : 500 });
    });
    map.on('click', 'pubs-out', (e) => { const id = e.features[0]?.properties.id; if (id) pick(id, false); });
    for (const id of ['pubs-pin', 'pubs-cluster', 'pubs-out']) {
      map.on('mouseenter', id, () => map.getCanvas().style.cursor = 'pointer');
      map.on('mouseleave', id, () => map.getCanvas().style.cursor = '');
    }
    layersReady = true;
    paint();
  }
  if (map.loaded()) addLayers(); else map.once('load', addLayers);

  const feat = (p) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [p.lng, p.lat] },
    properties: { id: p.id, name: p.name, visited: visited.has(p.id), active: p.id === activeId } });

  function paint() {
    if (!layersReady) return;
    const inside = [], outside = [];
    for (const p of all) {
      if (!visible(p)) continue;
      if (excluded.has(p.id)) { if (admin) outside.push(feat(p)); continue; }   // the admin still sees them, greyed out
      if (hideVisited && visited.has(p.id) && p.id !== activeId) continue;
      (p.inside ? inside : outside).push(feat(p));
    }
    map.getSource('pubs-in').setData({ type: 'FeatureCollection', features: inside });
    map.getSource('pubs-out').setData({ type: 'FeatureCollection', features: outside });
  }

  // Recompute who's inside. Cheap; only repaints/notifies when membership actually changes.
  function recompute(force = false) {
    let ids = '', inside = 0, left = 0;
    for (const p of all) {
      p.inZone = visible(p) && !!zone && dist(zone.center, p) <= zone.radius;
      p.inside = p.inZone && !excluded.has(p.id);
      if (p.inside) { ids += p.id + ','; inside++; if (!visited.has(p.id)) left++; }
    }
    countFns.forEach(fn => fn(inside, left));
    if (force || ids !== lastMembership) { lastMembership = ids; paint(); changeFns.forEach(fn => fn('zone')); }
  }

  function pick(id, fromList) {
    const p = byId.get(id); if (!p) return;
    activeId = id; paint();
    if (fromList || !map.getBounds().contains([p.lng, p.lat])) {
      map.easeTo({ center: [p.lng, p.lat], zoom: Math.max(map.getZoom(), 16), duration: REDUCED ? 0 : 600, padding: map._crPad || 0 });
    }
    onPick?.(p);
  }

  function toggleVisited(id) {
    const on = !visited.has(id);
    on ? visited.add(id) : visited.delete(id);
    store.set(checkKey(), [...visited]);
    onToggle?.(id, on);
    try { navigator.vibrate?.(10); } catch {}
    paint(); recompute(); changeFns.forEach(fn => fn('visited', id));
  }

  async function fetchOverpass() {
    const sw = offset(CITY, AREA_HALF_M * Math.SQRT2, 225), ne = offset(CITY, AREA_HALF_M * Math.SQRT2, 45);
    const bbox = [sw.lat, sw.lng, ne.lat, ne.lng].map(v => v.toFixed(5)).join(',');
    const q = `[out:json][timeout:60];(nwr["amenity"="pub"](${bbox});nwr["amenity"="bar"](${bbox}););out center tags;`;
    let lastErr;
    for (const url of OVERPASS) {
      try {
        const res = await fetch(url, { method: 'POST', body: 'data=' + encodeURIComponent(q), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } });
        if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
        const json = await res.json();
        if (!Array.isArray(json.elements)) throw new Error('unexpected response');
        return json.elements;
      } catch (e) { lastErr = e; }
    }
    throw lastErr;
  }

  async function load() {
    let cache = store.get(CACHE_KEY), elements;
    try {
      const snap = await (await fetch('pubs.json', { cache: 'no-cache' })).json();
      if (Array.isArray(snap.elements) && (!cache || snap.at >= cache.at)) cache = snap;
    } catch {}
    if (cache?.elements?.length) elements = cache.elements;
    else {
      try { elements = await fetchOverpass(); cache = { at: Date.now(), elements }; store.set(CACHE_KEY, cache); }
      catch (e) { throw new Error(`Couldn't load the pubs (${e.message}).`); }
    }
    all = elements.map(x => {
      const t = x.tags || {};
      const lat = x.lat ?? x.center?.lat, lng = x.lon ?? x.center?.lon;
      if (lat == null || t['disused:amenity'] || t.opening_hours === 'closed') return null;
      const street = [t['addr:housenumber'], t['addr:street']].filter(Boolean).join(' ');
      return {
        id: x.type[0] + x.id, lat, lng,
        name: t.name || (t.amenity === 'pub' ? 'Unnamed pub' : 'Unnamed bar'),
        type: t.amenity === 'pub' ? 'pub' : 'bar',
        street, address: [street, t['addr:city']].filter(Boolean).join(', '),
      };
    }).filter(Boolean);
    byId = new Map(all.map(p => [p.id, p]));
    recompute(true);
    return cache.at;
  }

  return {
    load,
    setZone(z) { zone = z; recompute(); },
    setIncludeBars(v) { includeBars = v; recompute(true); },
    setExcluded(ids) {
      const next = new Set(ids || []);
      if (next.size === excluded.size && [...next].every(id => excluded.has(id))) return false;
      excluded = next; recompute(true); return true;
    },
    isExcluded: (id) => excluded.has(id),
    excludedIds: () => [...excluded],
    /** admin: every pub inside the zone, including ones taken out of the game */
    zoneRows: () => all.filter(p => p.inZone).sort((a, b) => a.name.localeCompare(b.name)),
    setHideVisited(v) { hideVisited = v; paint(); changeFns.forEach(fn => fn('filter')); },
    setMe(pos) { me = pos; },
    pick, toggleVisited,
    clearActive() { activeId = null; paint(); },
    // replace the ticks with the team's shared list (from the server)
    replaceVisited(ids) {
      const next = new Set(ids || []);
      if (next.size === visited.size && [...next].every(id => visited.has(id))) return;
      visited = next; store.set(checkKey(), [...visited]);
      paint(); recompute(); changeFns.forEach(fn => fn('visited'));
    },
    game: () => game,
    setGame(g) {
      g = g || ''; if (g === game) return false;
      game = g; visited = new Set(store.get(checkKey()) || []);
      paint(); recompute(true); changeFns.forEach(fn => fn('visited'));
      return true;
    },
    clearVisited() { visited.clear(); store.set(checkKey(), []); paint(); recompute(); changeFns.forEach(fn => fn('visited')); },
    isVisited: (id) => visited.has(id),
    get: (id) => byId.get(id),
    activeId: () => activeId,
    hideVisited: () => hideVisited,
    /** pubs inside the zone, with distances, in a stable order (sort: 'me' | 'middle') */
    rows(sort) {
      const out = all.filter(p => p.inside && !(hideVisited && visited.has(p.id)));
      for (const p of out) { p.dist = zone ? dist(zone.center, p) : 0; p.dMe = me ? dist(me, p) : null; }
      out.sort((a, b) => (sort === 'me' && me) ? a.dMe - b.dMe : a.dist - b.dist);
      return out;
    },
    onChange(fn) { changeFns.push(fn); },
    onCount(fn) { countFns.push(fn); },
    all: () => all,
    countIn: (c, r) => all.filter(p => inGame(p) && dist(c, p) <= r).length,
  };
}

// ---------- map controls ----------
const ICONS = {
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  minus: '<svg viewBox="0 0 24 24"><path d="M5 12h14"/></svg>',
  compass: '<svg viewBox="0 0 24 24" class="needle"><path d="M12 3l3.2 9H8.8z" fill="#cc5500" stroke="none"/><path d="M12 21l-3.2-9h6.4z" fill="#8e8e93" stroke="none"/></svg>',
  locate: '<svg viewBox="0 0 24 24"><path d="M3 11l18-8-8 18-2-8z" stroke-linejoin="round"/></svg>',
  zone: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8" stroke-dasharray="3 2.5"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/></svg>',
};
/** Returns { locate() } so pages can turn location on from their own buttons. */
function addControls(map, { locate = false, getZone, parent, onLocate, onLocateError, beforeLocate } = {}) {
  const wrap = el('div', 'ctrls');
  const btn = (html, label, fn) => { const b = el('button', 'ctrl'); b.type = 'button'; b.innerHTML = html; b.title = label; b.setAttribute('aria-label', label); b.onclick = fn; return b; };
  const compass = btn(ICONS.compass, 'Point north', () => map.easeTo({ bearing: 0, pitch: 0, duration: REDUCED ? 0 : 600 }));
  compass.hidden = true;
  map.on('rotate', () => { compass.hidden = Math.abs(map.getBearing()) < 1 && map.getPitch() < 1; compass.firstChild.style.transform = `rotate(${-map.getBearing()}deg)`; });
  map.on('pitch', () => { compass.hidden = Math.abs(map.getBearing()) < 1 && map.getPitch() < 1; });
  const group = el('div', 'ctrl-group');
  if (getZone) group.append(btn(ICONS.zone, 'Show the whole zone', () => {
    const z = getZone(); if (!z) return;
    const sw = offset(z.center, z.radius * 1.1 * Math.SQRT2, 225), ne = offset(z.center, z.radius * 1.1 * Math.SQRT2, 45);
    map.fitBounds([ll(sw), ll(ne)], { padding: map._crPad || 20, bearing: map.getBearing(), duration: REDUCED ? 0 : 800 });
  }));
  let me = null, watching = false;
  function startLocate() {
    if (!navigator.geolocation) { onLocateError?.('Location isn’t available in this browser.'); return; }
    if (watching) { if (me) map.easeTo({ center: me.getLngLat(), zoom: Math.max(map.getZoom(), 16), padding: map._crPad || 0 }); return; }
    watching = true; locBtn.classList.add('on');
    navigator.geolocation.watchPosition(pos => {
      const p = [pos.coords.longitude, pos.coords.latitude];
      if (!me) {
        me = new maplibregl.Marker({ element: el('div', 'me') }).setLngLat(p).addTo(map);
        map.easeTo({ center: p, zoom: Math.max(map.getZoom(), 15.5), padding: map._crPad || 0 });
      } else me.setLngLat(p);
      onLocate?.({ lat: p[1], lng: p[0], accuracy: pos.coords.accuracy });
    }, err => {
      watching = false; locBtn.classList.remove('on');
      onLocateError?.(err.code === 1 ? 'blocked' : err.code === 3 ? 'timeout' : 'unavailable');
    }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
  }
  const locBtn = btn(ICONS.locate, 'Show my location', () => beforeLocate ? beforeLocate(startLocate) : startLocate());
  if (locate) group.append(locBtn);
  const zoom = el('div', 'ctrl-group zoom');
  zoom.append(btn(ICONS.plus, 'Zoom in', () => map.zoomIn()), btn(ICONS.minus, 'Zoom out', () => map.zoomOut()));
  wrap.append(compass, group, zoom);
  if (parent) wrap.classList.add('inset');
  (parent || document.body).append(wrap);
  return { locate: startLocate };
}

// Charcoal-grey night map (OpenFreeMap 'dark' re-tinted) with a white zone line and burnt-orange next zone.
const LOOK_GREY = {
    ring: '#ffffff', halo: '#000000', next: '#cc5500',
    storm: '#000000', stormOpacity: 0.42,
    lit: '#ffffff', litOpacity: 0.04,
    recolor: {
      background: { 'background-color': '#2c2c2e' },
      landuse_residential: { 'fill-color': '#2f3035' },
      landcover_wood: { 'fill-color': '#2e3330' },
      landuse_park: { 'fill-color': '#2e3330' },
      water: { 'fill-color': '#1a1c21' },
      waterway: { 'line-color': '#1a1c21' },
      building: { 'fill-color': '#38393f', 'fill-outline-color': '#44454b' },
      highway_path: { 'line-color': '#3a3b40' },
      highway_minor: { 'line-color': '#45464c' },
      highway_major_casing: { 'line-color': '#55565c' },
      highway_major_inner: { 'line-color': '#4b4c52' },
      highway_major_subtle: { 'line-color': '#4b4c52' },
      highway_motorway_casing: { 'line-color': '#5c5d63' },
      highway_motorway_subtle: { 'line-color': '#4b4c52' },
      highway_name_other: { 'text-color': '#a3a4aa', 'text-halo-color': '#25262a' },
      highway_name_motorway: { 'text-color': '#a3a4aa' },
      water_name: { 'text-color': '#7f8796', 'text-halo-color': '#1a1c21' },
      place_suburb: { 'text-color': '#c9cace', 'text-halo-color': '#25262a' },
      place_village: { 'text-color': '#c9cace', 'text-halo-color': '#25262a' },
      place_town: { 'text-color': '#e6e6e8', 'text-halo-color': '#25262a' },
      place_city: { 'text-color': '#ffffff', 'text-halo-color': '#25262a' },
      place_other: { 'text-color': '#a3a4aa', 'text-halo-color': '#25262a' },
    },
  };

// Mascot: uses mascot.png from the site folder if it exists, otherwise the built-in chicken.svg.
let mascotSrc = 'chicken.svg';
(() => {
  const probe = new Image();
  probe.onload = () => { mascotSrc = 'mascot.png'; document.querySelectorAll('img.mascot').forEach(i => { i.src = mascotSrc; }); };
  probe.src = 'mascot.png';
})();
const mascot = () => mascotSrc;

const fmtMoney = (n) => new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR', minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 }).format(n || 0);

function fmtDuration(ms) {
  const s = Math.ceil(ms / 1000), m = Math.floor(s / 60);
  return m >= 60 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m` : `${m}:${String(s % 60).padStart(2, '0')}`;
}
const fmtRadius = (r) => r >= 1000 ? (r / 1000).toFixed(2).replace(/\.?0+$/, '') + ' km' : Math.round(r) + ' m';

window.PZ = { fmtMoney, PINT, TICK, LOOK_GREY, fmtDist, walkMins, mascot, CITY, REDUCED, offset, dist, zoneAt, smartCircle, createMap, flyIn, createZoneLayer, createPubLayer, addControls, fmtDuration, fmtRadius, $, el, ll };
})();
