// Simulador de direcao: anda pela rota e gera leituras no formato do GPS.
// Serve para testar a navegacao sem sair de casa.

export class Simulator {
  constructor(route, onFix, opts = {}) {
    this.route = route;
    this.onFix = onFix;
    this.cruiseKmh = opts.cruiseKmh ?? 55;
    this.rate = opts.rate ?? 1; // multiplicador de tempo
    this.along = opts.startAlong ?? 0;
    this.speed = 0; // m/s
    this.timer = null;
  }

  start() {
    this.stop();
    const tickMs = 500;
    this.timer = setInterval(() => this._tick(tickMs / 1000), tickMs);
    this._tick(0);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  _targetSpeed() {
    const r = this.route;
    const cruise = this.cruiseKmh / 3.6;
    // Reduz antes das manobras.
    let next = r.stepStart.find((s) => s > this.along + 1);
    if (next == null) next = r.line.length;
    const d = next - this.along;
    if (d < 40) return Math.min(cruise, 6);
    if (d < 120) return Math.min(cruise, 10);
    return cruise;
  }

  _tick(dt) {
    const target = this._targetSpeed();
    const accel = target > this.speed ? 2.2 : -3.5;
    this.speed += accel * dt * this.rate;
    if ((accel > 0 && this.speed > target) || (accel < 0 && this.speed < target)) this.speed = target;
    this.along = Math.min(this.route.line.length, this.along + this.speed * dt * this.rate);
    const p = this.route.line.pointAt(this.along);
    this.onFix({
      coords: {
        longitude: p[0],
        latitude: p[1],
        speed: this.speed,
        heading: this.route.line.bearingAt(this.along),
        accuracy: 5,
      },
      timestamp: Date.now(),
      simulated: true,
    });
    if (this.along >= this.route.line.length) this.stop();
  }
}
