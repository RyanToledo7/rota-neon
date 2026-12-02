import { haversine, bearing, bboxAround } from './geo.js';
import {
  buildRoute, Navigator, instructionText, maneuverIcon, formatDistance, formatDuration,
  cameraAheadOnRoute, cameraAheadFree, CAMERA_LABEL,
} from './nav.js';
import { searchPlaces, getRoute, getCameras, getSpeedLimit } from './services.js';
import { neonStyle, overlayLayers } from './style.js';
import { Simulator } from './sim.js';

const $ = (id) => document.getElementById(id);
const DEFAULT_CENTER = [-46.6333, -23.5505]; // Sao Paulo, usado ate o GPS responder
const EMPTY = { type: 'FeatureCollection', features: [] };

// ---------- Estado ----------
const S = {
  mode: 'free', // free | preview | nav
  pos: null,
  heading: null,
  speed: 0, // m/s
  accuracy: null,
  lastFix: null,
  follow: true,
  dest: null,
  route: null,
  nav: null,
  navState: null,
  sim: null,
  simRate: 1,
  rerouting: false,
  lastReroute: 0,
  cameras: new Map(),
  camFetchCenter: null,
  camFetching: false,
  alertCamId: null,
  alertStage: 0,
  limit: null,
  limitAt: 0,
  limitPos: null,
  limitFetching: false,
  muted: readLS('rn.muted') === '1',
  wakeLock: null,
  watchId: null,
  lastGpsAt: 0,
};

function readLS(k) { try { return localStorage.getItem(k); } catch { return null; } }
function writeLS(k, v) { try { localStorage.setItem(k, v); } catch { /* sem armazenamento */ } }

// ---------- Mapa ----------
const map = new maplibregl.Map({
  container: 'map',
  style: neonStyle(),
  center: DEFAULT_CENTER,
  zoom: 15.5,
  pitch: 50,
  maxPitch: 70,
  attributionControl: false,
  fadeDuration: 0,
});
map.addControl(new maplibregl.AttributionControl({
  compact: true,
  customAttribution: 'Rotas <a href="https://project-osrm.org" target="_blank">OSRM</a> · Busca <a href="https://photon.komoot.io" target="_blank">Photon</a>',
}), 'bottom-right');
window.__map = map; // usado pelos testes
window.__rn = S;

const playerEl = document.createElement('div');
playerEl.className = 'player stale';
playerEl.innerHTML = `<svg viewBox="0 0 46 46"><path class="body" d="M23 3 L40 41 L23 32 L6 41 Z"/><path class="core" d="M23 13 L31 33 L23 28.5 L15 33 Z"/></svg>`;
const player = new maplibregl.Marker({ element: playerEl, rotationAlignment: 'map', pitchAlignment: 'map' })
  .setLngLat(DEFAULT_CENTER)
  .addTo(map);

let mapReady = false;
// Creditos sempre recolhidos (so o botao "i"), para nao cobrir o HUD.
const collapseAttrib = () => document.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');
map.on('styledata', collapseAttrib);
map.on('load', () => {
  collapseAttrib();
  map.addSource('route', { type: 'geojson', data: EMPTY });
  map.addSource('dest', { type: 'geojson', data: EMPTY });
  map.addSource('cameras', { type: 'geojson', data: EMPTY });
  for (const l of overlayLayers()) map.addLayer(l, 'road-label');
  mapReady = true;
  refreshCameraLayer();
});

// Enquanto segue o jogador, o marcador fica preso ao centro animado do mapa.
map.on('move', () => {
  if (S.follow && S.pos) {
    player.setLngLat(map.getCenter());
    player.setRotation(S.heading ?? map.getBearing());
  }
});

for (const ev of ['dragstart', 'rotatestart', 'pitchstart', 'zoomstart']) {
  map.on(ev, (e) => {
    if (e.originalEvent && S.pos) {
      S.follow = false;
      $('btn-recenter').hidden = false;
      player.setLngLat(S.pos);
    }
  });
}

function zoomForSpeed(ms) {
  const kmh = ms * 3.6;
  if (S.mode !== 'nav') return 16;
  if (kmh < 25) return 17.4;
  if (kmh < 50) return 16.9;
  if (kmh < 80) return 16.2;
  if (kmh < 110) return 15.6;
  return 15.0;
}

function cameraPadding() {
  const h = window.innerHeight;
  return S.mode === 'nav' ? { top: Math.round(h * 0.42), bottom: 0, left: 0, right: 0 } : { top: Math.round(h * 0.2), bottom: 0, left: 0, right: 0 };
}

function followCamera(duration) {
  if (!S.pos) return;
  if (!S.follow) { player.setLngLat(S.pos); if (S.heading != null) player.setRotation(S.heading); return; }
  map.easeTo({
    center: S.pos,
    bearing: S.heading ?? map.getBearing(),
    pitch: S.mode === 'nav' ? 62 : 50,
    zoom: zoomForSpeed(S.speed),
    padding: cameraPadding(),
    duration,
    easing: (t) => t,
  });
}

// ---------- GPS ----------
function startGps() {
  if (!('geolocation' in navigator)) { toast('Este aparelho não tem GPS disponível.'); return; }
  S.watchId = navigator.geolocation.watchPosition(
    (fix) => { if (!S.sim) onFix(fix); },
    (err) => {
      if (err.code === 1) toast('Permita a localização em Ajustes > Safari > Localização.', 6000);
      else toast('Sem sinal de GPS. Tentando de novo...');
    },
    { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 },
  );
}

function onFix(fix) {
  const c = fix.coords;
  const p = [c.longitude, c.latitude];
  const now = fix.timestamp || Date.now();
  const prev = S.lastFix;

  let speed = Number.isFinite(c.speed) && c.speed >= 0 ? c.speed : null;
  if (speed == null && prev) {
    const dt = (now - prev.t) / 1000;
    speed = dt > 0 ? haversine(prev.p, p) / dt : 0;
  }
  S.speed = speed ?? 0;
  S.accuracy = c.accuracy;

  if (S.speed > 1.5) {
    if (Number.isFinite(c.heading) && c.heading >= 0) S.heading = c.heading;
    else if (prev && haversine(prev.p, p) > 3) S.heading = bearing(prev.p, p);
  }
  S.lastFix = { p, t: now };
  S.pos = p;
  S.lastGpsAt = Date.now();
  playerEl.classList.remove('stale');

  if (S.mode === 'nav' && S.nav) {
    const st = S.nav.update(p, c.accuracy ?? 10);
    S.navState = st;
    if (st.distFromRoute < 25) {
      S.pos = st.snapped;
      if (S.speed > 1) S.heading = st.routeBearing;
    }
    renderNav(st);
    const say = S.nav.announcement(st, S.speed);
    if (say) speak(say);
    if (st.arrived) { arrive(); return; }
    if (st.offRoute && !S.sim) reroute();
  }

  updateSpeedHud();
  checkCameras();
  maybeFetchLimit();
  maybeFetchAreaCameras();
  followCamera(fix.simulated ? 520 / S.simRate : 1000);
}

// ---------- HUD de velocidade ----------
const arc = $('arc-value');
arc.setAttribute('pathLength', '100');
const MAX_KMH = 180;
function updateSpeedHud() {
  const kmh = Math.round(S.speed * 3.6);
  $('spd').textContent = String(kmh);
  const pct = Math.min(100, (kmh / MAX_KMH) * 100);
  arc.style.strokeDasharray = `${pct} 100`;
  arc.style.opacity = pct > 0.5 ? '1' : '0';

  const limit = currentLimit();
  if (limit) { $('limit').hidden = false; $('limit-val').textContent = String(limit); }
  else $('limit').hidden = true;
  $('hud').classList.toggle('over', !!limit && kmh > limit + 2);
}

function currentLimit() {
  if (S.alertCamId) {
    const cam = S.cameras.get(S.alertCamId);
    if (cam && cam.maxspeed) return cam.maxspeed;
  }
  return S.limit;
}

async function maybeFetchLimit() {
  if (!S.pos || S.limitFetching) return;
  const now = Date.now();
  const moved = S.limitPos ? haversine(S.limitPos, S.pos) : Infinity;
  if (now - S.limitAt < 20000 || moved < 200) return;
  S.limitFetching = true;
  S.limitAt = now;
  S.limitPos = S.pos;
  try {
    const step = S.route && S.navState ? S.route.steps[S.navState.currentStep] : null;
    S.limit = await getSpeedLimit(S.pos, step ? step.name : '');
  } catch { /* mantem o ultimo valor */ }
  S.limitFetching = false;
  updateSpeedHud();
}

// ---------- Radares ----------
function addCameras(list) {
  for (const c of list) S.cameras.set(c.id, c);
  refreshCameraLayer();
}

function refreshCameraLayer() {
  if (!mapReady) return;
  map.getSource('cameras').setData({
    type: 'FeatureCollection',
    features: [...S.cameras.values()].map((c) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: c.pos }, properties: { kind: c.kind } })),
  });
}

async function maybeFetchAreaCameras() {
  if (!S.pos || S.camFetching) return;
  if (S.camFetchCenter && haversine(S.camFetchCenter, S.pos) < 2500) return;
  S.camFetching = true;
  S.camFetchCenter = S.pos;
  try { addCameras(await getCameras(bboxAround(S.pos, 4000))); }
  catch { S.camFetchCenter = null; setTimeout(() => { S.camFetching = false; }, 30000); return; }
  S.camFetching = false;
}

function checkCameras() {
  if (!S.pos || !S.cameras.size) return hideCamAlert();
  const cams = [...S.cameras.values()];
  const hit = S.mode === 'nav' && S.route && S.navState
    ? cameraAheadOnRoute(cams, S.route, S.navState.along, 600)
    : cameraAheadFree(cams, S.pos, S.speed > 2 ? S.heading : null, 450);
  if (!hit) return hideCamAlert();

  const { camera, distance } = hit;
  const label = CAMERA_LABEL[camera.kind] || 'RADAR';
  $('cam-alert').hidden = false;
  $('cam-kind').textContent = label;
  const d = formatDistance(distance);
  $('cam-dist').textContent = `${d.value} ${d.unit}`;
  $('cam-limit').hidden = !camera.maxspeed;
  if (camera.maxspeed) $('cam-limit').firstElementChild.textContent = String(camera.maxspeed);

  if (S.alertCamId !== camera.id) {
    S.alertCamId = camera.id;
    S.alertStage = 1;
    beep(2);
    speak(`${label.toLowerCase()} em ${Math.round(distance / 50) * 50 || 50} metros${camera.maxspeed ? `, limite ${camera.maxspeed}` : ''}`);
  } else if (distance < 150 && S.alertStage < 2) {
    S.alertStage = 2;
    beep(3);
  }
  $('cam-alert').classList.toggle('close', distance < 150);

  const kmh = S.speed * 3.6;
  document.body.classList.toggle('danger', !!camera.maxspeed && kmh > camera.maxspeed + 2);
}

function hideCamAlert() {
  $('cam-alert').hidden = true;
  document.body.classList.remove('danger');
  S.alertCamId = null;
  S.alertStage = 0;
}

// ---------- Busca ----------
const input = $('search');
let searchTimer = null;
let searchSeq = 0;

input.addEventListener('input', () => {
  const q = input.value.trim();
  $('btn-clear').hidden = !q;
  clearTimeout(searchTimer);
  if (q.length < 3) { renderRecent(); return; }
  searchTimer = setTimeout(() => runSearch(q), 350);
});
input.addEventListener('focus', () => { if (input.value.trim().length < 3) renderRecent(); });
input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { clearTimeout(searchTimer); runSearch(input.value.trim()); }
});
$('btn-clear').addEventListener('click', () => { input.value = ''; $('btn-clear').hidden = true; $('results').hidden = true; input.focus(); });
map.on('click', () => { $('results').hidden = true; input.blur(); });

async function runSearch(q) {
  if (!q) return;
  const seq = ++searchSeq;
  try {
    const list = await searchPlaces(q, S.pos || map.getCenter().toArray());
    if (seq !== searchSeq) return;
    renderResults(list, null);
  } catch {
    if (seq === searchSeq) renderResults([], 'Sem conexão com a busca.');
  }
}

function recentList() {
  try { return JSON.parse(readLS('rn.recent') || '[]'); } catch { return []; }
}
function pushRecent(place) {
  const list = recentList().filter((p) => p.name !== place.name || haversine(p.pos, place.pos) > 30);
  list.unshift({ name: place.name, sub: place.sub, pos: place.pos });
  writeLS('rn.recent', JSON.stringify(list.slice(0, 6)));
}

function renderRecent() {
  const list = recentList();
  if (!list.length) { $('results').hidden = true; return; }
  renderResults(list, null, 'RECENTES');
}

function renderResults(list, emptyMsg, head) {
  const ul = $('results');
  ul.innerHTML = '';
  if (head) {
    const li = document.createElement('li');
    li.className = 'r-head';
    li.textContent = head;
    ul.appendChild(li);
  }
  if (!list.length) {
    const li = document.createElement('li');
    li.className = 'r-empty';
    li.textContent = emptyMsg || 'Nada encontrado.';
    ul.appendChild(li);
  }
  for (const place of list) {
    const li = document.createElement('li');
    const n = document.createElement('div'); n.className = 'r-name'; n.textContent = place.name;
    const s = document.createElement('div'); s.className = 'r-sub'; s.textContent = place.sub || '';
    li.append(n, s);
    li.addEventListener('click', () => selectDestination(place));
    ul.appendChild(li);
  }
  ul.hidden = false;
}

// ---------- Rota ----------
function setMode(mode) {
  S.mode = mode;
  document.body.classList.remove('mode-free', 'mode-preview', 'mode-nav');
  document.body.classList.add(`mode-${mode}`);
  $('preview').hidden = mode !== 'preview';
  $('maneuver').hidden = mode !== 'nav';
  $('trip').hidden = mode !== 'nav';
  if (mode !== 'nav') $('then').hidden = true;
  $('btn-rate').hidden = !(mode === 'nav' && S.sim);
}

function drawRoute(route) {
  if (!mapReady) return;
  map.getSource('route').setData({ type: 'Feature', geometry: { type: 'LineString', coordinates: route.line.coords }, properties: {} });
  const end = route.line.coords[route.line.coords.length - 1];
  map.getSource('dest').setData({ type: 'Feature', geometry: { type: 'Point', coordinates: end }, properties: {} });
}

function clearRoute() {
  if (!mapReady) return;
  map.getSource('route').setData(EMPTY);
  map.getSource('dest').setData(EMPTY);
}

async function selectDestination(place) {
  $('results').hidden = true;
  input.blur();
  S.dest = place;
  pushRecent(place);
  const from = S.pos;
  if (!from) { toast('Aguardando o GPS para traçar a rota...'); return; }
  toast('Calculando rota...', 1500);
  try {
    const osrm = await getRoute(from, place.pos, S.speed > 2 ? S.heading : null);
    S.route = buildRoute(osrm);
  } catch (e) {
    toast(`Não foi possível traçar a rota. ${e.message || ''}`.trim(), 4000);
    return;
  }
  setMode('preview');
  drawRoute(S.route);
  $('pv-name').textContent = place.name;
  $('pv-sub').textContent = place.sub || '';
  $('pv-time').textContent = formatDuration(S.route.duration);
  const km = S.route.distance / 1000;
  $('pv-dist').textContent = `${km >= 10 ? km.toFixed(0) : km.toFixed(1).replace('.', ',')} km`;
  $('pv-eta').textContent = clock(Date.now() + S.route.duration * 1000);
  $('pv-cams').textContent = 'Buscando radares na rota...';

  S.follow = false;
  const [w, s, e, n] = S.route.line.bbox();
  map.fitBounds([[w, s], [e, n]], {
    padding: { top: 80, bottom: $('preview').offsetHeight + 40, left: 40, right: 40 },
    pitch: 0, bearing: 0, duration: 800, maxZoom: 16,
  });

  fetchRouteCameras(S.route);
}

async function fetchRouteCameras(route) {
  const bb = route.line.bbox(150);
  const areaKm2 = ((bb[2] - bb[0]) * 111 * Math.cos((bb[1] * Math.PI) / 180)) * ((bb[3] - bb[1]) * 111);
  if (areaKm2 > 2500) { $('pv-cams').textContent = 'Rota longa: radares carregados por região durante a viagem.'; return; }
  try {
    const cams = await getCameras(bb);
    addCameras(cams);
    const onRoute = cams.filter((c) => route.line.project(c.pos).dist < 35).length;
    if (route === S.route) $('pv-cams').textContent = onRoute ? `${onRoute} radar${onRoute > 1 ? 'es' : ''} na rota` : 'Nenhum radar cadastrado na rota';
  } catch {
    if (route === S.route) $('pv-cams').textContent = 'Não foi possível carregar os radares agora.';
  }
}

function startNav(simulate) {
  if (!S.route) return;
  unlockAudio();
  S.nav = new Navigator(S.route);
  S.follow = true;
  $('btn-recenter').hidden = true;
  if (simulate) {
    S.sim = new Simulator(S.route, onFix, { rate: S.simRate });
    $('btn-rate').textContent = `x${S.simRate}`;
  }
  setMode('nav');
  requestWakeLock();
  const first = S.route.steps[0];
  speak(first ? instructionText(first) : 'Rota iniciada');
  if (S.sim) S.sim.start();
  else if (S.lastFix) onFix({ coords: { longitude: S.lastFix.p[0], latitude: S.lastFix.p[1], speed: S.speed, heading: S.heading, accuracy: S.accuracy ?? 10 }, timestamp: Date.now() });
}

function endNav() {
  if (S.sim) { S.sim.stop(); S.sim = null; }
  S.nav = null; S.navState = null; S.route = null; S.dest = null;
  clearRoute();
  hideCamAlert();
  releaseWakeLock();
  setMode('free');
  S.follow = true;
  $('btn-recenter').hidden = true;
  input.value = ''; $('btn-clear').hidden = true;
  followCamera(800);
}

function arrive() {
  speak('Você chegou ao destino');
  toast('Você chegou!', 3000);
  if (S.sim) { S.sim.stop(); }
  setTimeout(endNav, 2500);
  S.nav = null;
}

async function reroute() {
  if (S.rerouting || !S.dest || Date.now() - S.lastReroute < 8000) return;
  S.rerouting = true;
  S.lastReroute = Date.now();
  speak('Recalculando a rota');
  toast('Recalculando...', 1500);
  try {
    const osrm = await getRoute(S.pos, S.dest.pos, S.heading);
    if (S.mode !== 'nav') return;
    S.route = buildRoute(osrm);
    S.nav = new Navigator(S.route);
    drawRoute(S.route);
    fetchRouteCameras(S.route);
  } catch {
    toast('Sem conexão para recalcular. Tentando de novo...');
  } finally {
    S.rerouting = false;
  }
}

// ---------- UI da navegacao ----------
function renderNav(st) {
  const r = S.route;
  const next = r.steps[st.nextStep];
  const d = formatDistance(st.distToNext);
  $('m-dist').textContent = d.value;
  $('m-unit').textContent = d.unit;
  $('m-instr').textContent = instructionText(next);
  setIcon($('m-icon'), next);
  $('maneuver').classList.toggle('soon', st.distToNext < Math.max(80, S.speed * 6));

  const after = r.steps[st.nextStep + 1];
  const gap = (r.stepStart[st.nextStep + 1] ?? Infinity) - r.stepStart[st.nextStep];
  if (after && gap < 150) { $('then').hidden = false; setIcon($('then-icon'), after); }
  else $('then').hidden = true;

  $('tr-eta').textContent = clock(Date.now() + st.remainingSec * 1000);
  $('tr-time').textContent = formatDuration(st.remainingSec);
  const km = st.remaining / 1000;
  $('tr-dist').textContent = km >= 10 ? km.toFixed(0) : km.toFixed(1).replace('.', ',');
}

const ICONS = {
  straight: '<path d="M24 42 V8"/><path d="M14 18 L24 8 L34 18"/>',
  right: '<path d="M16 42 V26 Q16 16 26 16 H38"/><path d="M30 8 L38 16 L30 24"/>',
  'slight-right': '<path d="M18 42 V30 L34 12"/><path d="M24 11 H35 V22"/>',
  'sharp-right': '<path d="M16 42 V12"/><path d="M16 14 L34 34"/><path d="M34 22 V34 H22"/>',
  uturn: '<path d="M32 42 V20 Q32 8 22 8 Q12 8 12 20 V32"/><path d="M4 26 L12 34 L20 26"/>',
  roundabout: '<circle cx="24" cy="20" r="8"/><path d="M24 42 V28"/><path d="M30 14 L38 6"/><path d="M30 6 H38 V14"/>',
  arrive: '<path d="M24 44 V8"/><path d="M24 8 H38 L34 14 L38 20 H24"/>',
};

function setIcon(el, step) {
  let key = maneuverIcon(step);
  let mirror = false;
  if (key.endsWith('left')) { key = key.replace('left', 'right'); mirror = true; }
  const body = ICONS[key] || ICONS.straight;
  const g = mirror ? `<g transform="translate(48 0) scale(-1 1)">${body}</g>` : body;
  const html = `<svg viewBox="0 0 48 48">${g}</svg>`;
  if (el.dataset.k !== html) { el.innerHTML = html; el.dataset.k = html; }
}

// ---------- Voz, som e tela ligada ----------
let audioCtx = null;
function unlockAudio() {
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();
  } catch { /* sem audio */ }
  try {
    if ('speechSynthesis' in window) {
      const u = new SpeechSynthesisUtterance(' ');
      u.volume = 0;
      speechSynthesis.speak(u);
    }
  } catch { /* sem voz */ }
}

function beep(n = 1) {
  if (S.muted || !audioCtx) return;
  const t0 = audioCtx.currentTime;
  for (let i = 0; i < n; i++) {
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.type = 'square';
    o.frequency.value = 1320;
    g.gain.setValueAtTime(0.0001, t0 + i * 0.18);
    g.gain.exponentialRampToValueAtTime(0.25, t0 + i * 0.18 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + i * 0.18 + 0.12);
    o.connect(g).connect(audioCtx.destination);
    o.start(t0 + i * 0.18);
    o.stop(t0 + i * 0.18 + 0.14);
  }
}

let voice = null;
function pickVoice() {
  if (!('speechSynthesis' in window)) return;
  const vs = speechSynthesis.getVoices();
  voice = vs.find((v) => v.lang === 'pt-BR') || vs.find((v) => v.lang && v.lang.startsWith('pt')) || null;
}
if ('speechSynthesis' in window) {
  pickVoice();
  speechSynthesis.addEventListener?.('voiceschanged', pickVoice);
}

function speak(text) {
  if (S.muted || !('speechSynthesis' in window)) return;
  try {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'pt-BR';
    if (voice) u.voice = voice;
    u.rate = 1.05;
    speechSynthesis.speak(u);
  } catch { /* sem voz */ }
}

async function requestWakeLock() {
  try {
    if ('wakeLock' in navigator) S.wakeLock = await navigator.wakeLock.request('screen');
  } catch { /* nao suportado */ }
}
function releaseWakeLock() {
  try { S.wakeLock?.release(); } catch { /* ok */ }
  S.wakeLock = null;
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && S.mode === 'nav') requestWakeLock();
});

// ---------- Utilidades ----------
function clock(ms) {
  return new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

let toastTimer = null;
function toast(msg, ms = 2500) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}

// GPS parado: marca o jogador como "sem sinal".
setInterval(() => {
  if (!S.sim && S.lastGpsAt && Date.now() - S.lastGpsAt > 12000) playerEl.classList.add('stale');
}, 3000);

// ---------- Botoes ----------
$('btn-start').addEventListener('click', () => {
  unlockAudio();
  $('splash').classList.add('out');
  setTimeout(() => { $('splash').hidden = true; }, 400);
  if (!DEMO) startGps();
});
$('btn-recenter').addEventListener('click', () => {
  S.follow = true;
  $('btn-recenter').hidden = true;
  followCamera(600);
});
$('btn-mute').classList.toggle('muted', S.muted);
$('btn-mute').addEventListener('click', () => {
  S.muted = !S.muted;
  writeLS('rn.muted', S.muted ? '1' : '0');
  $('btn-mute').classList.toggle('muted', S.muted);
  if (S.muted && 'speechSynthesis' in window) speechSynthesis.cancel();
});
$('btn-rate').addEventListener('click', () => {
  S.simRate = S.simRate >= 4 ? 1 : S.simRate * 2;
  if (S.sim) S.sim.rate = S.simRate;
  $('btn-rate').textContent = `x${S.simRate}`;
});
$('btn-go').addEventListener('click', () => startNav(false));
$('btn-sim').addEventListener('click', () => startNav(true));
$('btn-cancel').addEventListener('click', endNav);
$('btn-end').addEventListener('click', endNav);

// ---------- Service worker (funciona como app instalado) ----------
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

// ---------- Modo demonstracao: ?demo=lon,lat;lon,lat ----------
// Coloca o jogador na origem sem GPS real. Usado para testar no computador.
const params = new URLSearchParams(location.search);
const DEMO = params.get('demo');
if (DEMO) {
  const [a, b] = DEMO.split(';').map((s) => s.split(',').map(Number));
  const start = () => {
    onFix({ coords: { longitude: a[0], latitude: a[1], speed: 0, heading: null, accuracy: 5 }, timestamp: Date.now() });
    if (b) selectDestination({ name: params.get('nome') || 'Destino de teste', sub: '', pos: b });
  };
  if (map.loaded()) start(); else map.once('load', start);
}
