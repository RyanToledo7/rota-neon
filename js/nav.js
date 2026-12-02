// Logica de navegacao pura (sem DOM): rota, progresso, instrucoes e alertas.
import { Polyline, haversine, bearing, angleDiff } from './geo.js';

const ORD = ['', 'primeira', 'segunda', 'terceira', 'quarta', 'quinta', 'sexta', 'sétima', 'oitava'];

const DIR = {
  left: 'à esquerda',
  right: 'à direita',
  'slight left': 'levemente à esquerda',
  'slight right': 'levemente à direita',
  'sharp left': 'acentuadamente à esquerda',
  'sharp right': 'acentuadamente à direita',
  straight: 'em frente',
  uturn: 'o retorno',
};

// Preposicao conforme o tipo da via: "na Rua", "no Viaduto".
const MASC = /^(viaduto|largo|parque|t[úu]nel|elevado|complexo|acesso|anel|corredor|rodoanel|boulevard|p[áa]tio|beco|caminho|contorno|trevo|retorno|minhoc[ãa]o)\b/i;
function onto(name) {
  if (!name) return '';
  return MASC.test(name) ? ` no ${name}` : ` na ${name}`;
}

// Texto da manobra em pt-BR a partir de um passo do OSRM.
export function instructionText(step) {
  const m = step.maneuver || {};
  const type = m.type;
  const mod = m.modifier;
  const name = step.name || step.ref || '';
  const dir = DIR[mod] || '';

  switch (type) {
    case 'depart':
      return name ? `Siga pela ${name}` : 'Siga em frente';
    case 'arrive':
      if (mod === 'left') return 'Destino à esquerda';
      if (mod === 'right') return 'Destino à direita';
      return 'Você chegou ao destino';
    case 'roundabout':
    case 'rotary':
    case 'exit roundabout':
    case 'exit rotary': {
      const ex = m.exit;
      if (ex && ORD[ex]) return `Na rotatória, pegue a ${ORD[ex]} saída${onto(name)}`;
      return `Entre na rotatória${onto(name)}`;
    }
    case 'merge':
      return `Entre ${dir || 'na via'}${onto(name)}`.replace('Entre em frente', 'Siga em frente');
    case 'on ramp':
      return `Pegue o acesso ${dir}${onto(name)}`.replace(/\s+/g, ' ').trim();
    case 'off ramp':
      return `Pegue a saída ${dir}${onto(name)}`.replace(/\s+/g, ' ').trim();
    case 'fork':
      if (mod && mod.includes('left')) return `Mantenha-se à esquerda${onto(name)}`;
      if (mod && mod.includes('right')) return `Mantenha-se à direita${onto(name)}`;
      return `Siga em frente${onto(name)}`;
    case 'continue':
    case 'new name':
      if (!mod || mod === 'straight') return `Continue${onto(name)}`;
      if (mod === 'uturn') return 'Faça o retorno';
      return `Continue ${dir}${onto(name)}`;
    case 'end of road':
    case 'turn':
    default:
      if (mod === 'uturn') return 'Faça o retorno';
      if (mod === 'straight') return `Siga em frente${onto(name)}`;
      return `Vire ${dir}${onto(name)}`.replace(/\s+/g, ' ').trim();
  }
}

// Icone simplificado da manobra (usado pela UI).
export function maneuverIcon(step) {
  const m = step.maneuver || {};
  if (m.type === 'arrive') return 'arrive';
  if (m.type === 'roundabout' || m.type === 'rotary' || m.type === 'exit roundabout' || m.type === 'exit rotary') return 'roundabout';
  const mod = m.modifier || 'straight';
  return mod.replace(' ', '-');
}

export function formatDistance(m) {
  if (m >= 1000) return { value: (m / 1000).toFixed(m >= 10000 ? 0 : 1).replace('.', ','), unit: 'km' };
  if (m >= 100) return { value: String(Math.round(m / 10) * 10), unit: 'm' };
  return { value: String(Math.max(0, Math.round(m / 5) * 5)), unit: 'm' };
}

export function spokenDistance(m) {
  if (m >= 1000) {
    const km = Math.round(m / 100) / 10;
    return km === 1 ? '1 quilômetro' : `${String(km).replace('.', ',')} quilômetros`;
  }
  return `${Math.round(m / 50) * 50 || Math.round(m / 10) * 10} metros`;
}

export function formatDuration(sec) {
  const min = Math.round(sec / 60);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  return `${h} h ${String(min % 60).padStart(2, '0')}`;
}

// Monta a rota a partir de uma resposta /route do OSRM (geometries=geojson, steps=true).
export function buildRoute(osrmRoute) {
  const coords = [];
  const stepStartIdx = [];
  const steps = [];
  for (const leg of osrmRoute.legs) {
    for (const s of leg.steps) {
      const g = s.geometry.coordinates;
      stepStartIdx.push(coords.length ? coords.length - 1 : 0);
      for (let i = 0; i < g.length; i++) {
        if (coords.length && i === 0) {
          const last = coords[coords.length - 1];
          if (last[0] === g[0][0] && last[1] === g[0][1]) continue;
        }
        coords.push(g[i]);
      }
      steps.push(s);
    }
  }
  const line = new Polyline(coords);
  const stepStart = stepStartIdx.map((i) => line.cum[i]);
  return {
    line,
    steps,
    stepStart,
    distance: osrmRoute.distance,
    duration: osrmRoute.duration,
  };
}

// Estado de progresso numa rota.
export class Navigator {
  constructor(route, opts = {}) {
    this.route = route;
    this.hint = 0;
    this.along = 0;
    this.offCount = 0;
    this.offRouteMeters = opts.offRouteMeters ?? 45;
    this.offRouteFixes = opts.offRouteFixes ?? 3;
    this.announced = new Set();
  }

  update(pos, accuracy = 10) {
    const r = this.route;
    const proj = r.line.project(pos, this.hint);
    this.hint = proj.index;
    // Nao deixar a posicao andar para tras por ruido de GPS.
    if (proj.along > this.along - 25) this.along = Math.max(this.along, proj.along);
    else this.along = proj.along;

    const tolerance = this.offRouteMeters + Math.min(accuracy, 50);
    if (proj.dist > tolerance) this.offCount++;
    else this.offCount = 0;

    let cur = 0;
    for (let i = 0; i < r.stepStart.length; i++) {
      if (r.stepStart[i] <= this.along + 1) cur = i; else break;
    }
    const next = Math.min(cur + 1, r.steps.length - 1);
    const distToNext = Math.max(0, r.stepStart[next] - this.along);
    const remaining = Math.max(0, r.line.length - this.along);

    // Tempo restante: duracao dos passos que faltam, com o passo atual proporcional.
    let remainingSec = 0;
    for (let i = cur; i < r.steps.length; i++) {
      const s = r.steps[i];
      if (i === cur) {
        const stepLen = (r.stepStart[i + 1] ?? r.line.length) - r.stepStart[i];
        const left = stepLen > 0 ? distToNext / stepLen : 0;
        remainingSec += s.duration * Math.min(1, Math.max(0, left));
      } else remainingSec += s.duration;
    }

    return {
      snapped: proj.point,
      distFromRoute: proj.dist,
      offRoute: this.offCount >= this.offRouteFixes,
      along: this.along,
      currentStep: cur,
      nextStep: next,
      distToNext,
      remaining,
      remainingSec,
      arrived: remaining < 25,
      routeBearing: r.line.bearingAt(this.along),
    };
  }

  // Decide o que falar. Retorna texto ou null. Cada aviso dispara uma vez por passo.
  announcement(state, speedMs) {
    const step = this.route.steps[state.nextStep];
    if (!step || state.nextStep === 0) return null;
    const d = state.distToNext;
    const v = Math.max(speedMs || 0, 8);
    const farAt = Math.max(400, v * 30);
    const nearAt = Math.max(60, v * 6);
    const text = instructionText(step);
    const key = state.nextStep;

    if (d <= nearAt && !this.announced.has(`${key}:near`)) {
      this.announced.add(`${key}:near`);
      this.announced.add(`${key}:far`);
      const after = this.route.steps[state.nextStep + 1];
      const afterGap = (this.route.stepStart[state.nextStep + 1] ?? Infinity) - this.route.stepStart[state.nextStep];
      if (after && afterGap < 120 && after.maneuver.type !== 'arrive') {
        return `${text}. Em seguida, ${lowerFirst(instructionText(after))}`;
      }
      return text;
    }
    const stepLen = this.route.stepStart[state.nextStep] - this.route.stepStart[state.currentStep];
    if (d <= farAt && d > nearAt * 1.8 && stepLen > farAt * 0.6 && !this.announced.has(`${key}:far`)) {
      this.announced.add(`${key}:far`);
      return `Em ${spokenDistance(d)}, ${lowerFirst(text)}`;
    }
    return null;
  }
}

function lowerFirst(s) {
  return s.charAt(0).toLowerCase() + s.slice(1);
}

// ---------- Radares ----------

export const CAMERA_LABEL = {
  maxspeed: 'RADAR',
  average_speed: 'VELOCIDADE MÉDIA',
  traffic_signals: 'RADAR DE SEMÁFORO',
  speed_camera: 'RADAR',
};

// Converte a resposta do Overpass numa lista de radares.
export function parseCameras(overpassJson) {
  const els = overpassJson.elements || [];
  const nodes = new Map();
  const relByDevice = new Map();
  for (const e of els) {
    if (e.type === 'node') nodes.set(e.id, e);
    if (e.type === 'relation' && e.members) {
      for (const m of e.members) {
        if (m.type === 'node' && m.role === 'device') relByDevice.set(m.ref, e.tags || {});
      }
    }
  }
  const out = [];
  for (const n of nodes.values()) {
    const t = n.tags || {};
    const rel = relByDevice.get(n.id);
    let kind = 'speed_camera';
    if (rel && rel.enforcement) kind = rel.enforcement;
    else if (t.enforcement) kind = t.enforcement;
    if (!CAMERA_LABEL[kind]) kind = 'speed_camera';
    const ms = parseInt((rel && rel.maxspeed) || t.maxspeed || '', 10);
    out.push({
      id: n.id,
      pos: [n.lon, n.lat],
      kind,
      maxspeed: Number.isFinite(ms) ? ms : null,
      direction: parseDirection(t.direction || t['camera:direction']),
    });
  }
  return out;
}

function parseDirection(v) {
  if (v == null) return null;
  const n = parseFloat(v);
  if (Number.isFinite(n)) return ((n % 360) + 360) % 360;
  const card = { N: 0, NE: 45, E: 90, SE: 135, S: 180, SW: 225, W: 270, NW: 315 };
  return card[String(v).toUpperCase()] ?? null;
}

// Radar a frente com rota ativa: projeta cada radar na rota e pega o mais proximo adiante.
export function cameraAheadOnRoute(cameras, route, along, maxAhead = 600, maxOffset = 35) {
  let best = null;
  for (const c of cameras) {
    const p = route.line.project(c.pos);
    if (p.dist > maxOffset) continue;
    const ahead = p.along - along;
    if (ahead < -5 || ahead > maxAhead) continue;
    if (c.direction != null) {
      const rb = route.line.bearingAt(p.along);
      if (Math.abs(angleDiff(rb, c.direction)) > 60) continue;
    }
    if (!best || ahead < best.distance) best = { camera: c, distance: Math.max(0, ahead) };
  }
  return best;
}

// Radar a frente sem rota: dentro de um cone a partir do rumo atual.
export function cameraAheadFree(cameras, pos, heading, maxAhead = 450, cone = 30) {
  if (heading == null) return null;
  let best = null;
  for (const c of cameras) {
    const d = haversine(pos, c.pos);
    if (d > maxAhead || d < 3) continue;
    if (Math.abs(angleDiff(heading, bearing(pos, c.pos))) > cone) continue;
    if (c.direction != null && Math.abs(angleDiff(heading, c.direction)) > 60) continue;
    if (!best || d < best.distance) best = { camera: c, distance: d };
  }
  return best;
}
