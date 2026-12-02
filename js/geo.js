// Geometria em coordenadas [lon, lat]. Distancias em metros.

const R = 6371008.8;
const toRad = (d) => (d * Math.PI) / 180;
const toDeg = (r) => (r * 180) / Math.PI;

export function haversine(a, b) {
  const dLat = toRad(b[1] - a[1]);
  const dLon = toRad(b[0] - a[0]);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

export function bearing(a, b) {
  const y = Math.sin(toRad(b[0] - a[0])) * Math.cos(toRad(b[1]));
  const x =
    Math.cos(toRad(a[1])) * Math.sin(toRad(b[1])) -
    Math.sin(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.cos(toRad(b[0] - a[0]));
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

// Diferenca angular assinada em graus, no intervalo (-180, 180].
export function angleDiff(a, b) {
  let d = ((b - a) % 360 + 540) % 360 - 180;
  return d === -180 ? 180 : d;
}

// Ponto a `dist` metros de `p` no rumo `brg`.
export function destination(p, brg, dist) {
  const d = dist / R;
  const t = toRad(brg);
  const lat1 = toRad(p[1]);
  const lon1 = toRad(p[0]);
  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(t));
  const lon2 = lon1 + Math.atan2(Math.sin(t) * Math.sin(d) * Math.cos(lat1), Math.cos(d) - Math.sin(lat1) * Math.sin(lat2));
  return [toDeg(lon2), toDeg(lat2)];
}

// Linha com distancia acumulada, para projetar a posicao e medir "distancia ao longo".
export class Polyline {
  constructor(coords) {
    this.coords = coords;
    this.cum = new Float64Array(coords.length);
    for (let i = 1; i < coords.length; i++) {
      this.cum[i] = this.cum[i - 1] + haversine(coords[i - 1], coords[i]);
    }
    this.length = coords.length ? this.cum[coords.length - 1] : 0;
  }

  // Projeta p no segmento i (de coords[i] a coords[i+1]) em plano local.
  _projectOnSegment(p, i) {
    const a = this.coords[i];
    const b = this.coords[i + 1];
    const kx = Math.cos(toRad(p[1])) * (Math.PI / 180) * R;
    const ky = (Math.PI / 180) * R;
    const ax = (a[0] - p[0]) * kx, ay = (a[1] - p[1]) * ky;
    const bx = (b[0] - p[0]) * kx, by = (b[1] - p[1]) * ky;
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let t = len2 > 0 ? -(ax * dx + ay * dy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    const px = ax + t * dx, py = ay + t * dy;
    const segLen = this.cum[i + 1] - this.cum[i];
    return {
      dist: Math.hypot(px, py),
      along: this.cum[i] + t * segLen,
      index: i,
      point: [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])],
    };
  }

  // Projecao mais proxima. `hint` limita a busca a uma janela a partir do ultimo
  // indice conhecido, para nao pular para outro trecho da rota que passa perto.
  project(p, hint = null, back = 10, ahead = 400) {
    const n = this.coords.length;
    if (n < 2) return { dist: n ? haversine(p, this.coords[0]) : Infinity, along: 0, index: 0, point: this.coords[0] };
    let from = 0, to = n - 2;
    if (hint !== null) {
      from = Math.max(0, hint - back);
      to = Math.min(n - 2, hint + ahead);
    }
    let best = null;
    for (let i = from; i <= to; i++) {
      const r = this._projectOnSegment(p, i);
      if (!best || r.dist < best.dist) best = r;
    }
    if (hint !== null && best.dist > 60) {
      const global = this.project(p, null);
      if (global.dist < best.dist) best = global;
    }
    return best;
  }

  pointAt(along) {
    const n = this.coords.length;
    if (along <= 0) return this.coords[0];
    if (along >= this.length) return this.coords[n - 1];
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (this.cum[mid] <= along) lo = mid; else hi = mid;
    }
    const seg = this.cum[hi] - this.cum[lo];
    const t = seg > 0 ? (along - this.cum[lo]) / seg : 0;
    const a = this.coords[lo], b = this.coords[hi];
    return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
  }

  bearingAt(along, lookahead = 15) {
    const a = this.pointAt(Math.max(0, along - 2));
    const b = this.pointAt(Math.min(this.length, along + lookahead));
    return bearing(a, b);
  }

  bbox(padMeters = 0) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const [x, y] of this.coords) {
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
    const dLat = padMeters / 111320;
    const dLon = padMeters / (111320 * Math.cos(toRad((minY + maxY) / 2)));
    return [minX - dLon, minY - dLat, maxX + dLon, maxY + dLat];
  }
}

export function bboxAround(p, meters) {
  const dLat = meters / 111320;
  const dLon = meters / (111320 * Math.cos(toRad(p[1])));
  return [p[0] - dLon, p[1] - dLat, p[0] + dLon, p[1] + dLat];
}
