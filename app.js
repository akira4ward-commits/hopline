'use strict';
const API = 'https://api.transitous.org/api';
const BOX = { s: 36.9, n: 38.9, w: -123.6, e: -121.2 };          // Bay Area
const DOWNTOWN = { name: 'Downtown SF', lat: 37.7844, lon: -122.408 };
const MODE = { BUS: 'Bus', COACH: 'Bus', TRAM: 'Light rail', SUBWAY: 'BART', REGIONAL_RAIL: 'Train', SUBURBAN: 'Train', LONG_DISTANCE: 'Train', FUNICULAR: 'Cable car', FERRY: 'Ferry' };
const $ = (s, r = document) => r.querySelector(s);
const view = $('#view');

/* ---------- small helpers ---------- */
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const store = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem('hl.' + k)) ?? d; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem('hl.' + k, JSON.stringify(v)); } catch {} },
};
const metres = (a, b) => Math.hypot((a.lat - b.lat) * 111320, (a.lon - b.lon) * 111320 * Math.cos(a.lat * Math.PI / 180));
const walkMin = m => Math.max(1, Math.round(m * 1.25 / 75));      // streets are longer than straight lines
const clock = t => new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Los_Angeles' });
const minsTo = t => Math.floor((new Date(t) - Date.now()) / 60000);
const dur = s => { const m = Math.round(s / 60); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60 ? m % 60 + ' min' : ''}`.trim(); };
const hex = c => /^[0-9a-f]{6}$/i.test(c || '') ? '#' + c : '';
const tidy = s => String(s ?? '').replace(/`/g, '’').replace(/\s+/g, ' ').trim();
const title = s => { s = tidy(s); return s.length > 3 && s === s.toUpperCase() ? s.toLowerCase().replace(/(^|[\s/(-])([a-z])/g, (m, a, b) => a + b.toUpperCase()) : s; };
const away = m => walkMin(m) <= 30 ? `${walkMin(m)} min walk` : `${(m / 1609).toFixed(m < 16090 ? 1 : 0)} mi away`;
const lineName = (id, n) => /_BA:/.test(id || '') ? tidy(n).replace(/-[NS]$/, '') : tidy(n);
function ink(c) {                                               // readable text on any official line color
  const [r, g, b] = [1, 3, 5].map(i => parseInt(c.substr(i, 2), 16) / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
  return .2126 * r + .7152 * g + .0722 * b > .179 ? '#000' : '#fff';
}
const badge = (n, c) => { c = hex(c); return `<span class="badge"${c ? ` style="background:${c};color:${ink(c)}"` : ''}>${esc(n)}</span>`; };

async function api(path, params, signal) {
  const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== ''));
  const r = await fetch(`${API}/${path}?${q}`, { signal });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}
const problem = () => navigator.onLine === false ? 'You’re offline. Live times need a connection.' : 'Live data didn’t load. Try again in a moment.';

/* ---------- location ---------- */
let here = null, hereState = 'unknown', asking = null;
function locate(force) {
  const pinned = store.get('pin');
  if (pinned) { hereState = 'pinned'; here = pinned; return Promise.resolve(here); }
  if (here && !force && Date.now() - here.at < 60000) return Promise.resolve(here);
  return asking ||= new Promise(done => {
    const end = (p, s) => { here = p; hereState = s; asking = null; done(p); };
    const fallback = () => end({ ...DOWNTOWN, at: Date.now() }, 'off');
    if (!navigator.geolocation) return fallback();
    navigator.geolocation.getCurrentPosition(p => {
      const at = { name: 'Current location', lat: p.coords.latitude, lon: p.coords.longitude, at: Date.now() };
      const inside = at.lat > BOX.s && at.lat < BOX.n && at.lon > BOX.w && at.lon < BOX.e;
      inside ? end(at, 'on') : end({ ...DOWNTOWN, at: Date.now() }, 'outside');
    }, fallback, { enableHighAccuracy: true, timeout: 9000, maximumAge: 30000 });
  });
}
const placeNote = () => ({ off: 'Location is off, so this is downtown SF.', outside: 'You’re outside the Bay Area, so this is downtown SF.', pinned: `Near ${here?.name}.` })[hereState] || '';

/* ---------- lines ---------- */
let linesReady;
const loadLines = () => linesReady ||= fetch('data/lines.json').then(r => { if (!r.ok) throw 0; return r.json(); }).then(d => {
  d.lines.forEach((l, k) => { l.k = k; l.key = l.a + '|' + l.n; });
  return d;
}).catch(e => { linesReady = null; throw e; });

/* ---------- favorites ---------- */
const favs = () => store.get('favs', []);
const isFav = id => favs().some(f => f.id === id);
function toggleFav(f) { const l = favs(); store.set('favs', isFav(f.id) ? l.filter(x => x.id !== f.id) : [...l, f]); }
const favButton = f => `<button data-fav="${esc(JSON.stringify(f))}" aria-pressed="${isFav(f.id)}">${isFav(f.id) ? 'Saved' : 'Save'}</button>`;

/* ---------- departures ---------- */
function group(stopTimes, from) {
  const g = new Map();
  for (const s of stopTimes) {
    const t = s.place.departure || s.place.scheduledDeparture;
    if (!t || s.cancelled || s.tripCancelled || s.tripTo?.stopId === s.place.stopId || minsTo(t) < 0) continue;
    const name = lineName(s.routeId, s.displayName || s.routeShortName), head = tidy(s.headsign), key = name + '|' + s.agencyId + '|' + head;
    const d = from ? metres(from, s.place) : 0;
    const x = g.get(key);
    const dep = { t, live: !!s.realTime, trip: s.tripId, end: s.tripTo };
    if (!x || d < x.d - 1) g.set(key, { name, head, d, color: s.routeColor, routeId: s.routeId, mode: s.mode, stop: s.place, deps: [dep] });
    else if (x.stop.stopId === s.place.stopId) x.deps.push(dep);
  }
  const out = [...g.values()];
  out.forEach(x => x.deps.sort((a, b) => new Date(a.t) - new Date(b.t)));
  return out;
}
function timeCell(deps) {
  const [a, ...rest] = deps, m = minsTo(a.t), far = m >= 60;
  const later = rest.slice(0, 2).map(d => minsTo(d.t) < 60 ? minsTo(d.t) : clock(d.t));
  return `<span class="time ${a.live ? 'live' : ''}"><b>${far ? clock(a.t) : m < 1 ? 'Now' : m}</b>${far || m < 1 ? '' : ' min'}
    <small>${later.length ? 'then ' + later.join(', ') : a.live ? 'live' : 'scheduled'}</small></span>`;
}
const stopLink = (p, name) => `#/stop/${encodeURIComponent(p.stopId)}/${encodeURIComponent(tidy(name || p.name))}/${p.lat.toFixed(5)}/${p.lon.toFixed(5)}`;
const depRow = (x, sub) => `<a class="row" href="${stopLink(x.stop)}">${badge(x.name, x.color)}
  <span class="grow"><span class="clip">${esc(x.head || x.name)}</span><small class="dim clip">${esc(sub ?? `${away(x.d)}, ${tidy(x.stop.name)}`)}</small></span>${timeCell(x.deps)}</a>`;

let nearCache = null;
async function nearby(at, signal) {
  if (nearCache && Date.now() - nearCache.when < 20000 && metres(nearCache.at, at) < 40) return nearCache.data;
  let data = [];
  for (const radius of [500, 1500]) {
    const r = await api('v6/stoptimes', { center: `${at.lat},${at.lon}`, radius, exactRadius: true, n: 300 }, signal);
    data = group(r.stopTimes, at);
    if (data.length >= 4) break;
  }
  data.sort((a, b) => a.d - b.d || new Date(a.deps[0].t) - new Date(b.deps[0].t));
  nearCache = { at, data, when: Date.now() };
  return data;
}
// Next departures of one line, at whichever of its stops is closest.
async function lineNear(line, at, signal) {
  const { stops } = await loadLines();
  const closest = line.s.map(i => ({ id: stops[i][0], lat: stops[i][1], lon: stops[i][2] })).map(s => ({ ...s, d: metres(at, s) })).sort((a, b) => a.d - b.d)[0];
  const r = await api('v6/stoptimes', { center: `${closest.lat},${closest.lon}`, radius: 150, exactRadius: true, n: 100 }, signal);
  return group(r.stopTimes.filter(s => line.i.includes(s.routeId)), at).sort((a, b) => new Date(a.deps[0].t) - new Date(b.deps[0].t));
}

// A vehicle that runs straight on into its next trip comes back as one long leg. Keep only the trip asked for.
function oneWay(leg, dep) {
  const all = [leg.from, ...(leg.intermediateStops || []), leg.to], hm = /_(\d\d:\d\d)_/.exec(dep.trip)?.[1];
  const at = s => new Date(s.scheduledDeparture || s.scheduledArrival).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Los_Angeles' });
  const a = Math.max(0, hm ? all.findIndex(s => at(s) === hm) : 0), z = dep.end ? all.findIndex((s, i) => i > a && s.stopId === dep.end.stopId) : -1;
  return all.slice(a, z < 0 ? undefined : z + 1);
}

/* ---------- still map: a few tiles and an SVG, only when asked for ---------- */
function decode(str, precision) {
  const out = [], f = 10 ** precision; let i = 0, la = 0, lo = 0;
  const next = () => { let r = 0, m = 1, b; do { b = str.charCodeAt(i++) - 63; r += (b & 31) * m; m *= 32; } while (b >= 32); return r % 2 ? -(r + 1) / 2 : r / 2; };
  while (i < str.length) { la += next(); lo += next(); out.push([la / f, lo / f]); }
  return out;
}
function drawMap(el, paths, dots) {
  const W = el.clientWidth, H = el.clientHeight, pts = [...paths.flatMap(p => p.pts), ...dots];
  const merc = ([la, lo], z) => { const n = 256 * 2 ** z, s = Math.sin(la * Math.PI / 180); return [(lo + 180) / 360 * n, (.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n]; };
  let z = 16, b;
  for (; z > 7; z--) {
    const m = pts.map(p => merc(p, z)), xs = m.map(p => p[0]), ys = m.map(p => p[1]);
    b = [xs, ys].map(a => a.reduce(([lo, hi], v) => [Math.min(lo, v), Math.max(hi, v)], [Infinity, -Infinity]));
    if (b[0][1] - b[0][0] < W - 56 && b[1][1] - b[1][0] < H - 56) break;
  }
  const ox = (b[0][0] + b[0][1]) / 2 - W / 2, oy = (b[1][0] + b[1][1]) / 2 - H / 2;
  let tiles = '';
  for (let x = Math.floor(ox / 256); x * 256 < ox + W; x++) for (let y = Math.floor(oy / 256); y * 256 < oy + H; y++)
    tiles += `<img alt="" src="https://tile.openstreetmap.org/${z}/${x}/${y}.png" style="left:${x * 256 - ox}px;top:${y * 256 - oy}px">`;
  const xy = p => merc(p, z).map((v, i) => (v - [ox, oy][i]).toFixed(1)).join(' ');
  el.innerHTML = `<div class="tiles">${tiles}</div><svg aria-hidden="true">${paths.map(p => `<path d="M${p.pts.map(xy).join('L')}" fill="none" stroke="${p.color || 'var(--fg)'}" stroke-width="${p.walk ? 3 : 5}" stroke-linecap="round" stroke-linejoin="round" ${p.walk ? 'stroke-dasharray="1 7"' : ''}/>`).join('')}
    ${dots.map(d => { const [x, y] = xy(d).split(' '); return `<circle cx="${x}" cy="${y}" r="6" fill="var(--bg)" stroke="var(--fg)" stroke-width="3"/>`; }).join('')}</svg>
    <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap</a>`;
}

/* ---------- screens ---------- */
const trip = { from: null, to: null, when: 'now', at: '', sort: 'soon', result: null, open: null };
const screens = {};
const back = (right = '') => `<div class="bar"><button data-back>Back</button>${right}</div>`;

screens.home = async ctx => {
  ctx.html(`<button class="where" data-go="#/search/to">Where to?</button>
    <div id="favs"></div><h2><span>Nearby</span></h2><div id="near"><p class="dim">Finding departures…</p></div>
    <p class="small"><button class="text small" data-go="#/about">About</button></p>`);
  const load = async () => {
    const at = await locate();
    const list = favs();
    const jobs = [nearby(at, ctx.signal).then(d => ctx.put('#near', (placeNote() ? `<p class="small dim">${esc(placeNote())} ${hereState === 'pinned' ? '<button class="text small" data-unpin>Use my location</button>' : '<button class="text small" data-go="#/search/pin">Choose a place</button>'}</p>` : '') + (d.slice(0, 8).map(x => depRow(x)).join('') || '<p class="dim">Nothing is leaving within a 20 minute walk.</p>'))),
      list.length ? Promise.all(list.map(f => favRow(f, at, ctx.signal))).then(r => ctx.put('#favs', `<h2><span>Favorites</span></h2>${r.join('')}`)) : ctx.put('#favs', '')];
    const bad = (await Promise.allSettled(jobs)).find(j => j.status === 'rejected');
    if (bad && bad.reason?.name !== 'AbortError' && !$('#near .row')) ctx.put('#near', `<p class="dim">${problem()}</p>`);
  };
  ctx.every(45, load); await load();
};
async function favRow(f, at, signal) {
  const plain = (href, b, title, sub) => `<a class="row" href="${href}">${b}<span class="grow"><span class="clip">${esc(title)}</span><small class="dim clip">${esc(sub)}</small></span></a>`;
  try {
    if (f.type === 'stop') {
      const r = await api('v6/stoptimes', { stopId: f.stop.stopId, n: 12 }, signal), x = group(r.stopTimes).sort((a, b) => new Date(a.deps[0].t) - new Date(b.deps[0].t))[0];
      return x ? `<a class="row" href="${stopLink(f.stop)}">${badge(x.name, x.color)}<span class="grow"><span class="clip">${esc(f.stop.name)}</span><small class="dim clip">${esc(x.head)}</small></span>${timeCell(x.deps)}</a>` : plain(stopLink(f.stop), '', f.stop.name, 'Nothing leaving soon');
    }
    const { lines } = await loadLines(), line = lines.find(l => 'line:' + l.key === f.id);
    if (!line) return '';
    const href = '#/line/' + encodeURIComponent(line.key), x = (await lineNear(line, at, signal)).slice(0, 2);
    return x.length ? x.map(y => depRow(y).replace(/href="[^"]*"/, `href="${esc(href)}"`)).join('') : plain(href, badge(line.n, line.c), title(line.l) || line.n, 'Nothing leaving soon');
  } catch (e) {
    if (e.name === 'AbortError') throw e;
    return plain(f.type === 'stop' ? stopLink(f.stop) : '#/line/' + encodeURIComponent(f.id.slice(5)), '', f.name, 'Live times unavailable');
  }
}

screens.nearby = async ctx => {
  ctx.html(`<h1>Nearby</h1><div id="list"><p class="dim">Finding stops…</p></div>`);
  const load = async () => {
    const at = await locate();
    try {
      const d = await nearby(at, ctx.signal), stops = new Map();
      for (const x of d) { const k = tidy(x.stop.name); stops.has(k) ? stops.get(k).push(x) : stops.set(k, [x]); }
      ctx.put('#list', (placeNote() ? `<p class="small dim">${esc(placeNote())}</p>` : '') + ([...stops].map(([n, xs]) =>
        `<h2><span>${esc(n)}</span><span style="flex:none">${away(xs[0].d)}</span></h2>${xs.map(x => depRow(x, MODE[x.mode] || 'Transit')).join('')}`).join('') || '<p class="dim">No stops within a 20 minute walk.</p>'));
    } catch (e) { if (e.name !== 'AbortError' && !$('#list .row')) ctx.put('#list', `<p class="dim">${problem()}</p>`); }
  };
  ctx.every(45, load); await load();
};

screens.stop = async (ctx, id, name, lat, lon) => {
  const stop = { stopId: id, name, lat: +lat, lon: +lon };
  ctx.html(`${back(favButton({ id: 'stop:' + id, type: 'stop', name, stop }))}<h1>${esc(name)}</h1>
    <div class="bar" style="margin:8px 0 0"><button data-here>Go here</button><button data-map>Show map</button></div><div id="map"></div><div id="list"><p class="dim">Loading departures…</p></div>`);
  ctx.on('[data-here]', () => { Object.assign(trip, { to: { name, lat: stop.lat, lon: stop.lon }, result: null }); go('#/trip'); });
  ctx.on('[data-map]', b => { const m = $('#map'); if (m.innerHTML) { m.innerHTML = ''; b.textContent = 'Show map'; } else { m.innerHTML = '<div class="map"></div>'; drawMap(m.firstChild, [], [[stop.lat, stop.lon]]); b.textContent = 'Hide map'; } });
  const load = async () => {
    try {
      const r = await api('v6/stoptimes', { stopId: id, n: 60 }, ctx.signal);
      const d = group(r.stopTimes).sort((a, b) => new Date(a.deps[0].t) - new Date(b.deps[0].t));
      ctx.put('#list', d.map(x => depRow(x, MODE[x.mode] || 'Transit').replace(/^<a class="row" href="[^"]*"/, '<div class="row"').replace(/<\/a>$/, '</div>')).join('') || '<p class="dim">Nothing is scheduled to leave soon.</p>');
    } catch (e) { if (e.name !== 'AbortError' && !$('#list .row')) ctx.put('#list', `<p class="dim">${problem()}</p>`); }
  };
  ctx.every(30, load); await load();
};

let lineFilter = { q: '', a: '' };
screens.lines = async ctx => {
  ctx.html(`<h1>Lines</h1><input type="search" id="q" placeholder="Line or place" aria-label="Search lines" autocomplete="off" autocorrect="off" value="${esc(lineFilter.q)}"><div class="chips" id="ops"></div><div id="list"><p class="dim">Loading lines…</p></div>`);
  let d; try { d = await loadLines(); } catch { return ctx.put('#list', `<p class="dim">The line list didn’t load. Check your connection and reopen this tab.</p>`); }
  const main = ['Muni', 'BART', 'AC Transit', 'Caltrain', 'VTA', 'SamTrans'], ops = [...main, ...[...new Set(d.lines.map(l => l.a))].filter(a => !main.includes(a) && a !== 'Other')];
  const row = l => `<a class="row" href="#/line/${encodeURIComponent(l.key)}">${badge(l.n, l.c)}<span class="grow"><span class="clip">${esc(title(l.l) || l.n)}</span><small class="dim">${esc(l.a)}</small></span></a>`;
  const draw = () => {
    const q = lineFilter.q.trim().toLowerCase(), saved = d.lines.filter(l => isFav('line:' + l.key));
    ctx.put('#ops', ops.map(a => `<button data-op="${esc(a)}" aria-pressed="${a === lineFilter.a}">${esc(a)}</button>`).join(''));
    let out = d.lines.filter(l => (!lineFilter.a || l.a === lineFilter.a) && (!q || l.n.toLowerCase().startsWith(q) || (l.l + ' ' + l.a).toLowerCase().includes(q)));
    if (q) out.sort((a, b) => (b.n.toLowerCase() === q) - (a.n.toLowerCase() === q) || b.n.toLowerCase().startsWith(q) - a.n.toLowerCase().startsWith(q));
    if (!q && !lineFilter.a) ctx.put('#list', saved.length ? `<h2><span>Favorites</span></h2>${saved.map(row).join('')}` : '<p class="dim">Search for a line, or pick an agency. Lines you save show up here.</p>');
    else ctx.put('#list', out.slice(0, 80).map(row).join('') || `<p class="dim">No lines match “${esc(lineFilter.q)}”.</p>`);
    ctx.on('[data-op]', b => { lineFilter.a = lineFilter.a === b.dataset.op ? '' : b.dataset.op; const x = $('#ops').scrollLeft; draw(); $('#ops').scrollLeft = x; });
  };
  $('#q').oninput = e => { lineFilter.q = e.target.value; draw(); };
  draw();
};

screens.line = async (ctx, key) => {
  const { lines } = await loadLines(), line = lines.find(l => l.key === key);
  if (!line) return ctx.html(`${back()}<p>That line isn’t in the list any more.</p>`);
  ctx.html(`${back(favButton({ id: 'line:' + key, type: 'line', name: line.n }))}<p style="margin-top:0">${badge(line.n, line.c)}</p><h1>${esc(title(line.l) || line.n)}</h1><p class="dim">${esc(line.a)}</p>
    <div id="dirs"><p class="dim">Loading departures…</p></div><div id="stops"></div>`);
  let dirs = [], pick = 0, shown = '';
  const showStops = async () => {
    const x = dirs[pick]; if (!x || shown === x.deps[0].trip) return;
    const id = shown = x.deps[0].trip;
    try {
      const r = await api('v6/trip', { tripId: id }, ctx.signal), leg = r.legs.find(l => l.tripId === id) || r.legs.find(l => tidy(l.headsign) === x.head) || r.legs[0];
      if (shown !== id) return;
      ctx.put('#stops', `<h2><span>Stops toward ${esc(x.head)}</span></h2>` + oneWay(leg, x.deps[0]).map(s =>
        `<a class="row" href="${stopLink(s)}"><span class="grow clip">${esc(tidy(s.name))}</span><span class="time dim">${clock(s.departure || s.arrival)}</span></a>`).join(''));
    } catch (e) { if (e.name !== 'AbortError') { shown = ''; ctx.put('#stops', `<p class="dim">The stop list didn’t load.</p>`); } }
  };
  const load = async () => {
    try {
      const keep = dirs[pick]?.head; dirs = await lineNear(line, await locate(), ctx.signal); pick = Math.max(0, dirs.findIndex(x => x.head === keep));
      ctx.put('#dirs', dirs.length ? `<h2><span>Nearest stop to you</span></h2>${dirs.map(x => depRow(x)).join('')}${dirs.length > 1 ? `<div class="chips">${dirs.map((x, i) => `<button data-dir="${i}" aria-pressed="${i === pick}">${esc(x.head)}</button>`).join('')}</div>` : ''}` : '<p class="dim">Nothing is leaving from the nearest stop soon. This line may not run right now.</p>');
      ctx.on('[data-dir]', b => { pick = +b.dataset.dir; view.querySelectorAll('[data-dir]').forEach(y => y.setAttribute('aria-pressed', y === b)); showStops(); });
      showStops();
    } catch (e) { if (e.name !== 'AbortError' && !$('#dirs .row')) ctx.put('#dirs', `<p class="dim">${problem()}</p>`); }
  };
  ctx.every(45, load); await load();
};

screens.search = async (ctx, target) => {
  const label = { to: 'Where to?', from: 'Starting where?', pin: 'Show departures near' }[target] || 'Where to?';
  ctx.html(`${back()}<input type="search" id="q" style="font-size:24px;font-weight:600" placeholder="${label}" aria-label="${label}" autocomplete="off" autocorrect="off" enterkeyhint="search"><div id="list"></div>`);
  const choose = p => {
    if (!p.here) store.set('recent', [p, ...store.get('recent', []).filter(r => r.name !== p.name)].slice(0, 6));
    if (target === 'pin') { store.set('pin', p); here = null; nearCache = null; return go('#/', true); }
    trip[target] = p.here ? null : p; trip.result = null; go('#/trip', true);
  };
  const rows = (list, head) => {
    ctx.put('#list', (head ? `<h2><span>${head}</span></h2>` : '') + list.map((p, i) => `<button class="row" data-i="${i}"><span class="grow"><span class="clip">${esc(p.name)}</span><small class="dim clip">${esc(p.area)}</small></span></button>`).join(''));
    ctx.on('[data-i]', b => choose(list[b.dataset.i]));
  };
  const idle = () => { const r = store.get('recent', []), cur = target === 'from' ? [{ here: true, name: 'Current location', area: '' }] : []; rows([...cur, ...r], r.length ? 'Recent' : ''); };
  let timer, seq = 0, last = [];
  const run = async text => {
    const n = ++seq, at = here || DOWNTOWN;
    try {
      const r = await api('v1/geocode', { text, place: `${at.lat},${at.lon}`, placeBias: 5 }, ctx.signal); if (n !== seq) return;
      const seen = [];
      last = r.filter(g => g.lat > BOX.s && g.lat < BOX.n && g.lon > BOX.w && g.lon < BOX.e).map(g => ({ name: tidy(g.name), lat: g.lat, lon: g.lon,
        area: [g.type === 'STOP' ? 'Stop' : g.type === 'PLACE' && g.street ? tidy(`${g.houseNumber || ''} ${g.street}`) : '', g.areas?.find(a => a.default)?.name].filter(Boolean).join(', ') }))
        .filter(p => !seen.some(s => s.name === p.name && metres(s, p) < 400) && seen.push(p)).sort((a, b) => (b.name.toLowerCase() === text.toLowerCase()) - (a.name.toLowerCase() === text.toLowerCase())).slice(0, 8);
      last.length ? rows(last) : ctx.put('#list', `<p class="dim">No Bay Area places match “${esc(text)}”.</p>`);
    } catch (e) { if (e.name !== 'AbortError' && n === seq) ctx.put('#list', `<p class="dim">${problem()}</p>`); }
  };
  const q = $('#q');
  q.oninput = () => { clearTimeout(timer); last = []; const t = q.value.trim(); if (t.length < 2) { seq++; return idle(); } timer = setTimeout(() => run(t), 280); };
  q.onkeydown = e => { if (e.key === 'Enter' && last[0]) choose(last[0]); };
  idle(); q.focus(); locate();
};

const walkOf = i => i.legs.filter(l => l.mode === 'WALK').reduce((s, l) => s + l.duration, 0);
const SORT = { soon: ['Soonest', (a, b) => new Date(a.endTime) - new Date(b.endTime) || new Date(b.startTime) - new Date(a.startTime)], walk: ['Less walking', (a, b) => walkOf(a) - walkOf(b) || SORT.soon[1](a, b)], easy: ['Fewer transfers', (a, b) => a.transfers - b.transfers || SORT.soon[1](a, b)] };
const localISO = d => new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
screens.trip = async ctx => {
  if (!trip.to) return go('#/', true);
  ctx.html(`${back()}<h1>${esc(trip.to.name)}</h1><div style="margin-top:16px"><button class="field" data-go="#/search/from"><span>From</span><span class="clip">${esc(trip.from?.name || 'Current location')}</span></button>
    <button class="field" data-go="#/search/to"><span>To</span><span class="clip">${esc(trip.to.name)}</span></button>
    <div class="when"><select id="when" aria-label="When">${[['now', 'Leave now'], ['dep', 'Leave at'], ['arr', 'Arrive by']].map(([v, t]) => `<option value="${v}" ${v === trip.when ? 'selected' : ''}>${t}</option>`).join('')}</select>
    <input type="datetime-local" id="at" aria-label="Time" value="${esc(trip.at)}" ${trip.when === 'now' ? 'hidden' : ''}></div></div><div class="chips" id="sort"></div><div id="list"></div>`);
  const draw = () => {
    ctx.put('#sort', Object.entries(SORT).map(([k, [t]]) => `<button data-sort="${k}" aria-pressed="${k === trip.sort}">${t}</button>`).join(''));
    ctx.on('[data-sort]', b => { trip.sort = b.dataset.sort; draw(); });
    const list = [...trip.result].sort(SORT[trip.sort][1]);
    ctx.put('#list', list.map((i, k) => { const m = minsTo(i.startTime), w = Math.round(walkOf(i) / 60);
      return `<button class="trip" data-k="${k}"><span class="top"><b>${clock(i.startTime)} – ${clock(i.endTime)}</b><span>${dur(i.duration)}</span></span><span class="legs">${i.legs.filter(l => l.mode !== 'WALK').map(l => badge(lineName(l.routeId, l.displayName || l.routeShortName), l.routeColor)).join('') || 'Walk all the way'}</span>
        <small class="dim">${trip.when === 'now' && m >= 0 && m < 60 ? (m < 1 ? 'Leave now' : `Leave in ${m} min`) + ', ' : ''}${w} min walking${i.transfers ? `, ${i.transfers} transfer${i.transfers > 1 ? 's' : ''}` : ''}</small></button>`; }).join('') || '<p class="dim">No trips found. Try another time or a nearby starting point.</p>');
    ctx.on('[data-k]', b => { trip.open = list[b.dataset.k]; go('#/steps'); });
  };
  const load = async () => {
    ctx.put('#list', '<p class="dim">Finding trips…</p>');
    try {
      const from = trip.from || await locate(true), p = x => `${x.lat},${x.lon}`;
      if (!trip.from && hereState !== 'on') $('.field .clip').textContent = from.name;
      const r = await api('v6/plan', { fromPlace: p(from), toPlace: p(trip.to), numItineraries: 5, time: trip.when === 'now' ? undefined : new Date(trip.at).toISOString(), arriveBy: trip.when === 'arr' || undefined }, ctx.signal);
      trip.result = [...r.itineraries, ...(r.direct || []).filter(i => i.duration <= 2700)]; draw();
    } catch (e) { if (e.name !== 'AbortError') ctx.put('#list', `<p class="dim">${problem()}</p><button class="text" data-retry>Try again</button>`), ctx.on('[data-retry]', load); }
  };
  $('#when').onchange = e => { trip.when = e.target.value; $('#at').hidden = trip.when === 'now'; if (trip.when !== 'now' && !trip.at) $('#at').value = trip.at = localISO(new Date()); load(); };
  $('#at').onchange = e => { if (e.target.value) { trip.at = e.target.value; load(); } };
  trip.result ? draw() : await load();
};

screens.steps = async ctx => {
  const i = trip.open; if (!i) return go('#/', true);
  const nm = s => s.name === 'START' ? (trip.from?.name || here?.name || 'Start') : s.name === 'END' ? trip.to.name : tidy(s.name);
  ctx.html(`${back('<button data-map>Show map</button>')}<h1>${clock(i.startTime)} – ${clock(i.endTime)}</h1><p class="dim">${dur(i.duration)} to ${esc(trip.to.name)}</p><div id="map"></div>
    ${i.legs.map(l => l.mode === 'WALK' ? (l.duration < 45 ? '' : `<div class="step"><span class="dim">${clock(l.startTime)}</span><span>Walk ${dur(l.duration)} to ${esc(nm(l.to))}</span></div>`) :
      `<div class="step"><span>${clock(l.startTime)}</span><span>${esc(nm(l.from))}${l.from.track ? `<small class="dim">, platform ${esc(l.from.track)}</small>` : ''}</span><span></span><span><span class="ride">${badge(lineName(l.routeId, l.displayName || l.routeShortName), l.routeColor)}<span>${esc(tidy(l.headsign))}</span></span><small class="dim">${(l.intermediateStops?.length || 0) + 1} stop${l.intermediateStops?.length ? 's' : ''}, ${dur(l.duration)}${l.realTime ? ', live' : ', scheduled'}</small></span><span>${clock(l.endTime)}</span><span>Get off at ${esc(nm(l.to))}</span></div>`).join('')}
    <div class="step"><b>${clock(i.endTime)}</b><b>${esc(trip.to.name)}</b></div>`);
  ctx.on('[data-map]', b => { const m = $('#map'); if (m.innerHTML) { m.innerHTML = ''; b.textContent = 'Show map'; return; }
    m.innerHTML = '<div class="map"></div>'; b.textContent = 'Hide map';
    const paths = i.legs.filter(l => l.legGeometry?.points).map(l => ({ pts: decode(l.legGeometry.points, l.legGeometry.precision ?? 6), color: hex(l.routeColor), walk: l.mode === 'WALK' })).filter(p => p.pts.length > 1);
    const a = i.legs[0].from, z = i.legs.at(-1).to; drawMap(m.firstChild, paths, [[a.lat, a.lon], [z.lat, z.lon]]); });
};

// On GitHub Pages the project page doubles as the contact address, so nobody's email is in the code.
const repo = () => { const o = /^([\w-]+)\.github\.io$/.exec(location.hostname)?.[1], r = location.pathname.split('/')[1]; return o && r ? `https://github.com/${o}/${r}` : ''; };
screens.about = async ctx => ctx.html(`${back()}<h1>Hopline</h1><p>A quiet transit app for the Bay Area. No ads, no account.</p>
  <p>Times in <span style="color:var(--live)">green</span> are live predictions. The rest are from the schedule.</p>
  <p class="dim">Favorites and recent places stay on this phone. To find trips and stops, the app sends the locations you search, or your current one, to Transitous. Maps load from OpenStreetMap.</p>
  <p><a href="https://transitous.org/sources/" target="_blank" rel="noopener">Transit data: Transitous and its sources</a></p><p><a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">Map data: © OpenStreetMap contributors</a></p>${repo() ? `<p><a href="${repo()}/issues" target="_blank" rel="noopener">Source code and contact</a></p>` : ''}`);

/* ---------- routing ---------- */
let leave = () => {};
function go(hash, replace) { if (replace) { history.replaceState(null, '', hash); route(); } else location.hash = hash; }
const scrolls = {}; let current = '';
async function route() {
  leave(); scrolls[current] = scrollY; current = location.hash;
  const [name = '', ...args] = location.hash.replace(/^#\/?/, '').split('/').map(s => { try { return decodeURIComponent(s); } catch { return s; } });
  const key = Object.hasOwn(screens, name) ? name : 'home', ac = new AbortController(), timers = [];
  leave = () => { ac.abort(); timers.forEach(clearInterval); };
  const alive = () => !ac.signal.aborted;
  const ctx = { signal: ac.signal,
    html: h => { if (alive()) view.innerHTML = h; },
    put: (sel, h) => { const el = alive() && $(sel); if (el) el.innerHTML = h; },
    on: (sel, fn) => { if (alive()) view.querySelectorAll(sel).forEach(b => b.onclick = () => fn(b)); },
    every: (s, fn) => { timers.push(setInterval(() => { if (!document.hidden) fn(); }, s * 1000)); ctx.refresh = fn; } };
  leave.refresh = () => alive() && ctx.refresh?.();
  const tab = { home: 0, search: 0, trip: 0, steps: 0, about: 0, nearby: 1, stop: 1, lines: 2, line: 2 }[key];
  document.querySelectorAll('#tabs a').forEach((a, i) => i === tab ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
  scrollTo(0, 0);
  try { await screens[key](ctx, ...args); } catch (e) { if (e?.name !== 'AbortError') { console.error(e); ctx.html(`${back()}<p>${problem()}</p>`); } }
  if (alive() && scrolls[current]) scrollTo(0, scrolls[current]);
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-go],[data-back],[data-fav],[data-unpin]'); if (!b) return;
  if (b.dataset.go) go(b.dataset.go);
  else if ('back' in b.dataset) history.length > 1 ? history.back() : go('#/', true);
  else if ('unpin' in b.dataset) { store.set('pin', null); here = null; nearCache = null; route(); }
  else { const f = JSON.parse(b.dataset.fav); toggleFav(f); b.setAttribute('aria-pressed', isFav(f.id)); b.textContent = isFav(f.id) ? 'Saved' : 'Save'; }
});
document.addEventListener('visibilitychange', () => { if (!document.hidden) leave.refresh?.(); });
addEventListener('hashchange', route);
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
route();
