// Servicos gratuitos usados pelo app:
//  - Busca de endereco: Photon (komoot), dados OpenStreetMap
//  - Rota: servidor demo do OSRM (uso pessoal; sem garantia de disponibilidade)
//  - Radares e limite de velocidade: Overpass API, dados OpenStreetMap
import { parseCameras } from './nav.js';

const PHOTON = 'https://photon.komoot.io/api/';
const OSRM = 'https://router.project-osrm.org/route/v1/driving/';
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];

async function fetchJson(url, opts = {}, timeoutMs = 15000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...opts, signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(t);
  }
}

export async function searchPlaces(query, near) {
  const p = new URLSearchParams({ q: query, limit: '7' });
  if (near) {
    p.set('lat', near[1].toFixed(5));
    p.set('lon', near[0].toFixed(5));
  }
  const data = await fetchJson(`${PHOTON}?${p}`, {}, 10000);
  return (data.features || []).map((f) => {
    const t = f.properties || {};
    const street = [t.street, t.housenumber].filter(Boolean).join(', ');
    const name = t.name || street || t.city || 'Sem nome';
    const sub = [t.name && street ? street : null, t.district, t.city, t.state]
      .filter(Boolean)
      .filter((v, i, a) => a.indexOf(v) === i && v !== name)
      .join(' · ');
    return { name, sub, pos: f.geometry.coordinates };
  });
}

export async function getRoute(from, to, heading = null) {
  const coords = `${from[0].toFixed(6)},${from[1].toFixed(6)};${to[0].toFixed(6)},${to[1].toFixed(6)}`;
  const p = new URLSearchParams({ overview: 'false', geometries: 'geojson', steps: 'true' });
  if (heading != null) p.set('bearings', `${Math.round(heading) % 360},60;`);
  const data = await fetchJson(`${OSRM}${coords}?${p}`, {}, 15000);
  if (data.code !== 'Ok' || !data.routes || !data.routes.length) {
    throw new Error(data.message || 'Rota não encontrada');
  }
  return data.routes[0];
}

async function overpass(query, timeoutMs = 25000) {
  let lastErr;
  for (const url of OVERPASS) {
    try {
      return await fetchJson(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'data=' + encodeURIComponent(query),
      }, timeoutMs);
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr;
}

// bbox = [oeste, sul, leste, norte]
export async function getCameras(bbox) {
  const b = `${bbox[1]},${bbox[0]},${bbox[3]},${bbox[2]}`;
  const q = `[out:json][timeout:25];
rel["type"="enforcement"](${b})->.e;
(node["highway"="speed_camera"](${b}); node(r.e:"device"););
out body;
.e out body;`;
  return parseCameras(await overpass(q));
}

// Limite de velocidade da via mais proxima com a tag maxspeed.
export async function getSpeedLimit(pos, streetName = '') {
  const q = `[out:json][timeout:10];way(around:25,${pos[1]},${pos[0]})["highway"]["maxspeed"];out tags 6;`;
  const data = await overpass(q, 12000);
  const ways = (data.elements || []).filter((e) => e.tags);
  if (!ways.length) return null;
  const match = streetName && ways.find((w) => w.tags.name === streetName);
  const v = parseInt((match || ways[0]).tags.maxspeed, 10);
  return Number.isFinite(v) ? v : null;
}
