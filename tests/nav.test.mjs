import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { haversine, bearing, angleDiff, destination, Polyline } from '../js/geo.js';
import { buildRoute, Navigator, instructionText, formatDistance, parseCameras, cameraAheadOnRoute, cameraAheadFree } from '../js/nav.js';

const osrm = JSON.parse(readFileSync(new URL('./fixtures/osrm-se-paulista.json', import.meta.url)));

test('haversine: 1 grau de latitude ~111,2 km', () => {
  const d = haversine([0, 0], [0, 1]);
  assert.ok(Math.abs(d - 111195) < 50, String(d));
});

test('bearing e angleDiff', () => {
  assert.ok(Math.abs(bearing([0, 0], [0, 1]) - 0) < 1e-6);
  assert.ok(Math.abs(bearing([0, 0], [1, 0]) - 90) < 1e-6);
  assert.equal(angleDiff(350, 10), 20);
  assert.equal(angleDiff(10, 350), -20);
});

test('destination ida e volta', () => {
  const p = [-46.63, -23.55];
  const q = destination(p, 45, 1000);
  assert.ok(Math.abs(haversine(p, q) - 1000) < 0.5);
  assert.ok(Math.abs(bearing(p, q) - 45) < 0.1);
});

test('Polyline project e pointAt', () => {
  const line = new Polyline([[0, 0], [0, 0.01], [0.01, 0.01]]);
  const p = line.project([0.0001, 0.005]);
  assert.ok(Math.abs(p.along - haversine([0, 0], [0, 0.005])) < 1);
  assert.ok(p.dist > 10 && p.dist < 12);
  const mid = line.pointAt(line.cum[1]);
  assert.ok(haversine(mid, [0, 0.01]) < 0.01);
});

test('buildRoute: comprimento bate com a distancia do OSRM', () => {
  const r = buildRoute(osrm.routes[0]);
  const diff = Math.abs(r.line.length - r.distance) / r.distance;
  assert.ok(diff < 0.02, `diferenca ${diff}`);
  assert.equal(r.steps.length, r.stepStart.length);
  for (let i = 1; i < r.stepStart.length; i++) assert.ok(r.stepStart[i] >= r.stepStart[i - 1]);
});

test('Navigator: progresso ao longo da rota e chegada', () => {
  const r = buildRoute(osrm.routes[0]);
  const nav = new Navigator(r);
  let last = -1;
  let s;
  for (let a = 0; a <= r.line.length; a += 20) {
    s = nav.update(r.line.pointAt(a), 5);
    assert.ok(s.along >= last - 0.5);
    assert.ok(s.distFromRoute < 1, `fora da rota em ${a}: ${s.distFromRoute}`);
    assert.equal(s.offRoute, false);
    last = s.along;
  }
  s = nav.update(r.line.pointAt(r.line.length), 5);
  assert.equal(s.arrived, true);
  assert.ok(s.remainingSec < 5);
});

test('Navigator: detecta saida de rota apos 3 leituras', () => {
  const r = buildRoute(osrm.routes[0]);
  const nav = new Navigator(r);
  const p = r.line.pointAt(500);
  const far = destination(p, (r.line.bearingAt(500) + 90) % 360, 150);
  nav.update(p, 5);
  assert.equal(nav.update(far, 5).offRoute, false);
  assert.equal(nav.update(far, 5).offRoute, false);
  assert.equal(nav.update(far, 5).offRoute, true);
});

test('Navigator: anuncia cada manobra uma vez', () => {
  const r = buildRoute(osrm.routes[0]);
  const nav = new Navigator(r);
  const said = [];
  for (let a = 0; a <= r.line.length; a += 5) {
    const st = nav.update(r.line.pointAt(a), 5);
    const t = nav.announcement(st, 10);
    if (t) said.push(t);
  }
  assert.ok(said.length >= r.steps.length - 2, said.join(' | '));
  assert.equal(new Set(said).size, said.length);
});

test('instrucoes em portugues', () => {
  assert.equal(instructionText({ name: 'Rua A', maneuver: { type: 'turn', modifier: 'left' } }), 'Vire à esquerda na Rua A');
  assert.equal(instructionText({ name: '', maneuver: { type: 'roundabout', exit: 2 } }), 'Na rotatória, pegue a segunda saída');
  assert.equal(instructionText({ name: '', maneuver: { type: 'arrive', modifier: 'right' } }), 'Destino à direita');
  assert.equal(instructionText({ name: 'Av. B', maneuver: { type: 'fork', modifier: 'slight right' } }), 'Mantenha-se à direita na Av. B');
});

test('formatDistance', () => {
  assert.deepEqual(formatDistance(1234), { value: '1,2', unit: 'km' });
  assert.deepEqual(formatDistance(347), { value: '350', unit: 'm' });
  assert.deepEqual(formatDistance(42), { value: '40', unit: 'm' });
});

test('radares: parse, na rota e livre', () => {
  const r = buildRoute(osrm.routes[0]);
  const camPos = r.line.pointAt(800);
  const json = { elements: [
    { type: 'node', id: 1, lat: camPos[1], lon: camPos[0], tags: { highway: 'speed_camera', maxspeed: '50' } },
    { type: 'node', id: 2, lat: -23.6, lon: -46.7, tags: {} },
    { type: 'relation', id: 9, tags: { type: 'enforcement', enforcement: 'traffic_signals' }, members: [{ type: 'node', ref: 2, role: 'device' }] },
  ] };
  const cams = parseCameras(json);
  assert.equal(cams.length, 2);
  assert.equal(cams.find((c) => c.id === 1).maxspeed, 50);
  assert.equal(cams.find((c) => c.id === 2).kind, 'traffic_signals');
  const hit = cameraAheadOnRoute(cams, r, 500);
  assert.ok(hit && hit.camera.id === 1 && Math.abs(hit.distance - 300) < 2);
  assert.equal(cameraAheadOnRoute(cams, r, 900), null);
  const from = r.line.pointAt(600);
  const free = cameraAheadFree(cams, from, bearing(from, camPos));
  assert.ok(free && free.camera.id === 1);
  assert.equal(cameraAheadFree(cams, from, (bearing(from, camPos) + 180) % 360), null);
});

test('preposicao conforme o tipo da via', () => {
  assert.equal(instructionText({ name: 'Parque Anhangabaú', maneuver: { type: 'continue', modifier: 'left' } }), 'Continue à esquerda no Parque Anhangabaú');
  assert.equal(instructionText({ name: 'Viaduto do Chá', maneuver: { type: 'turn', modifier: 'right' } }), 'Vire à direita no Viaduto do Chá');
  assert.equal(instructionText({ name: 'Avenida Paulista', maneuver: { type: 'turn', modifier: 'right' } }), 'Vire à direita na Avenida Paulista');
});
