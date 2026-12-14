'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const I = require('../lib/ingesta');

const K = 1800000000000, H = 3600000;
const P = (id, o = {}) => ({ [id]: { local: 'Atlético de San Luis', visitante: 'Atlas', kickoff: K, fase: 'regular', jornada: 15, ...o } });
const sdb = (h, a, gl, gv) => ({ strHomeTeam: h, strAwayTeam: a, intHomeScore: gl, intAwayScore: gv });
const esp = (l, v, gl, gv, terminado = true, fecha = new Date(K).toISOString()) => ({ fecha, local: l, visita: v, gl, gv, terminado });

test('mismo: alias frecuentes entre fuentes', () => {
  assert.ok(I.mismo('CD Guadalajara', 'Guadalajara'));
  assert.ok(I.mismo('Santos Laguna', 'Santos'));
  assert.ok(I.mismo('Juárez', 'FC Juárez'));
  assert.ok(I.mismo('Pumas UNAM', 'UNAM'));
  assert.ok(!I.mismo('Atlas', 'Atlante'));
  assert.ok(!I.mismo('Atlético de San Luis', 'Atlas'));
  assert.ok(!I.mismo('Cruz Azul', 'León'));
});

test('partidosPorIngerir: respeta margen, resultados existentes, Liguilla sin llave y equipos por definir', () => {
  const partidos = { ...P('a'), ...P('b'), ...P('c', { jornada: undefined, ronda: 'Semifinal' }), ...P('d', { local: 'Por definir' }), ...P('e', { kickoff: K + 5 * H }) };
  const ahora = K + 3 * H;
  assert.deepEqual(I.partidosPorIngerir(partidos, {}, ahora).map((x) => x.id), ['a', 'b']);
  assert.deepEqual(I.partidosPorIngerir(partidos, { a: { gl: 1, gv: 0 } }, ahora).map((x) => x.id), ['b']);
  assert.deepEqual(I.partidosPorIngerir(partidos, {}, K + 100 * 60000), []);       // antes de kickoff + 125 min
  assert.deepEqual(I.partidosPorIngerir(null, null, ahora), []);
});

test('decidir: coinciden y ESPN terminado → publicar', () => {
  const p = P('a').a;
  const r = I.decidir(p, [sdb('Atletico San Luis', 'Atlas', '0', '1')], [esp('Atlético de San Luis', 'Atlas', '0', '1')], K + 3 * H);
  assert.deepEqual(r, { estado: 'publicar', gl: 0, gv: 1 });
});

test('decidir: marcadores distintos → pendiente por discrepancia con ambos valores', () => {
  const p = P('a').a;
  const r = I.decidir(p, [sdb('Atletico San Luis', 'Atlas', 0, 1)], [esp('Atlético de San Luis', 'Atlas', 1, 1)], K + 3 * H);
  assert.equal(r.estado, 'pendiente'); assert.equal(r.motivo, 'discrepancia');
  assert.deepEqual(r.sdb, { gl: 0, gv: 1 }); assert.deepEqual(r.espn, { gl: 1, gv: 1 });
});

test('decidir: ESPN sin terminar o una sola fuente → espera; tras 6 h → pendiente con motivo', () => {
  const p = P('a').a;
  const vivo = [esp('Atlético de San Luis', 'Atlas', 0, 1, false)];
  const conSdb = [sdb('Atletico San Luis', 'Atlas', 0, 1)];
  assert.equal(I.decidir(p, conSdb, vivo, K + 3 * H).estado, 'espera');
  assert.equal(I.decidir(p, conSdb, [], K + 3 * H).estado, 'espera');
  assert.equal(I.decidir(p, conSdb, [], K + 7 * H).motivo, 'solo-thesportsdb');
  assert.equal(I.decidir(p, [], [esp('Atlético de San Luis', 'Atlas', 0, 1)], K + 7 * H).motivo, 'solo-espn');
  assert.equal(I.decidir(p, [], [], K + 7 * H).motivo, 'sin-contraparte');
  assert.equal(I.decidir(p, conSdb, vivo, K + 7 * H).motivo, 'solo-thesportsdb');
});

test('decidir: TheSportsDB sin marcador (null/vacío) no cuenta; ESPN de otra fecha no empareja', () => {
  const p = P('a').a;
  assert.equal(I.decidir(p, [sdb('Atletico San Luis', 'Atlas', null, null)], [esp('Atlético de San Luis', 'Atlas', 0, 1)], K + 3 * H).estado, 'espera');
  const lejano = esp('Atlético de San Luis', 'Atlas', 0, 1, true, new Date(K + 7 * 24 * H).toISOString());
  assert.equal(I.decidir(p, [sdb('Atletico San Luis', 'Atlas', 0, 1)], [lejano], K + 3 * H).estado, 'espera');
});

test('decidir: local y visitante invertidos no empareja (evita cruzar marcadores)', () => {
  const p = P('a').a;
  const r = I.decidir(p, [sdb('Atlas', 'Atletico San Luis', 3, 0)], [esp('Atlas', 'Atlético de San Luis', 3, 0)], K + 3 * H);
  assert.equal(r.estado, 'espera');
});

test('planPendientes: nuevo avisa; igual no se reescribe ni avisa; cambio de motivo o marcador vuelve a avisar', () => {
  const dec = { a: { motivo: 'discrepancia', sdb: { gl: 0, gv: 1 }, espn: { gl: 1, gv: 1 } } };
  const p1 = I.planPendientes(null, dec, 111);
  assert.deepEqual(p1.nuevos, ['a']);
  assert.deepEqual(p1.escribir.a, { motivo: 'discrepancia', sdb: { gl: 0, gv: 1 }, espn: { gl: 1, gv: 1 }, hora: 111 });
  const p2 = I.planPendientes({ a: p1.escribir.a }, dec, 222);
  assert.deepEqual(p2.nuevos, []); assert.deepEqual(p2.escribir, {});
  const p3 = I.planPendientes({ a: p1.escribir.a }, { a: { motivo: 'discrepancia', sdb: { gl: 0, gv: 1 }, espn: { gl: 2, gv: 1 } } }, 333);
  assert.deepEqual(p3.nuevos, ['a']); assert.equal(p3.escribir.a.hora, 333);
  const p4 = I.planPendientes({ a: p1.escribir.a }, { a: { motivo: 'solo-espn', sdb: null, espn: { gl: 1, gv: 1 } } }, 444);
  assert.deepEqual(p4.nuevos, ['a']);
  assert.deepEqual(I.planPendientes({}, {}, 1), { escribir: {}, nuevos: [] });
});

test('planPendientes: conserva `base` y un cambio de `base` cuenta como nuevo', () => {
  const dec = { a: { motivo: 'horario-distinto', sdb: { kickoff: 1 }, espn: { kickoff: 2 }, base: { local: 'A', visitante: 'B', jornada: 3 } } };
  const p1 = I.planPendientes(null, dec, 9);
  assert.deepEqual(p1.escribir.a.base, { local: 'A', visitante: 'B', jornada: 3 });
  assert.deepEqual(I.planPendientes({ a: p1.escribir.a }, dec, 10).nuevos, []);
  const dec2 = { a: Object.assign({}, dec.a, { base: { local: 'A', visitante: 'C', jornada: 3 } }) };
  assert.deepEqual(I.planPendientes({ a: p1.escribir.a }, dec2, 11).nuevos, ['a']);
});

// ----- E2d: Liguilla -----
const CL = ['Toluca', 'Cruz Azul', 'Monterrey', 'Guadalajara', 'América', 'Pumas UNAM', 'Tigres UANL', 'León', 'Pachuca', 'Atlas'];
function conLiguilla() {
  const partidos = {}, resultados = {};
  let n = 1;
  for (let a = 0; a < 10; a++) for (let b = a + 1; b < 10; b++) {
    partidos[n] = { local: CL[a], visitante: CL[b], kickoff: K - 100 * 24 * H, fase: 'regular', jornada: 1 + (n % 5) };
    resultados[n] = { gl: 1, gv: 0 }; n++;
  }
  partidos.l_cuartos_1_ida = { local: 'Por definir', visitante: 'Por definir', kickoff: K, fase: 'liguilla', ronda: 'Cuartos de Final', serie: 'QF1' };
  return { partidos, resultados };
}
const conFecha = (h, a, gl, gv, ms) => ({ ...sdb(h, a, gl, gv), strTimestamp: new Date(ms).toISOString().slice(0, 19) });

test('Liguilla: toma los equipos de la llave (1.º v 8.º, ida en casa del 8.º)', () => {
  const f = conLiguilla();
  const [p] = I.partidosPorIngerir(f.partidos, f.resultados, K + 3 * H);
  assert.equal(p.id, 'l_cuartos_1_ida');
  assert.deepEqual([p.local, p.visitante], ['León', 'Toluca']);
  assert.equal(f.partidos.l_cuartos_1_ida.local, 'Por definir');           // la base no se modifica
});

test('Liguilla: sin fase regular completa no se ingiere', () => {
  const f = conLiguilla(); delete f.resultados[1];
  assert.deepEqual(I.partidosPorIngerir(f.partidos, f.resultados, K + 3 * H).filter((x) => x.ronda), []);
});

test('rondaSdb: Jornada o código de Liguilla', () => {
  assert.equal(I.rondaSdb({ jornada: 17 }), 17);
  assert.equal(I.rondaSdb({ ronda: 'Cuartos de Final' }), 125);
  assert.equal(I.rondaSdb({ ronda: 'Semifinal' }), 150);
  assert.equal(I.rondaSdb({ ronda: 'Final' }), 200);
});

test('Liguilla: publica con dos fuentes; con solo ESPN queda pendiente para confirmar', () => {
  const f = conLiguilla();
  const [p] = I.partidosPorIngerir(f.partidos, f.resultados, K + 3 * H);
  const espn = [{ ...esp('León', 'Toluca', '2', '1'), estado: 'STATUS_FULL_TIME' }];
  assert.deepEqual(I.decidir(p, [conFecha('León', 'Toluca', 2, 1, K)], espn, K + 3 * H), { estado: 'publicar', gl: 2, gv: 1 });
  assert.equal(I.decidir(p, [], espn, K + 3 * H).estado, 'espera');
  const q = I.decidir(p, [], espn, K + 7 * H);
  assert.equal(q.motivo, 'solo-espn'); assert.deepEqual(q.espn, { gl: 2, gv: 1 });
});

test('Liguilla: el partido del otro torneo en TheSportsDB (otra fecha o sin fecha) no cuenta', () => {
  const f = conLiguilla();
  const [p] = I.partidosPorIngerir(f.partidos, f.resultados, K + 3 * H);
  const espn = [{ ...esp('León', 'Toluca', 2, 1), estado: 'STATUS_FULL_TIME' }];
  assert.equal(I.decidir(p, [conFecha('León', 'Toluca', 2, 1, K - 150 * 24 * H)], espn, K + 3 * H).estado, 'espera');
  assert.equal(I.decidir(p, [sdb('León', 'Toluca', 2, 1)], espn, K + 3 * H).estado, 'espera');
});

test('90 minutos: en Liguilla con tiempos extra o penales no se publica ni se ofrece marcador', () => {
  const p = { id: 'l_final_vuelta', local: 'León', visitante: 'Toluca', kickoff: K, ronda: 'Final' };
  const sd = [conFecha('León', 'Toluca', 2, 1, K)];
  for (const estado of ['STATUS_FINAL_PEN', 'STATUS_FINAL_AET', '']) {
    const r = I.decidir(p, sd, [{ ...esp('León', 'Toluca', 2, 1), estado }], K + 3 * H);
    assert.deepEqual(r, { estado: 'pendiente', motivo: 'revisar-90-minutos', sdb: null, espn: null });
  }
  assert.equal(I.decidir(p, sd, [{ ...esp('León', 'Toluca', 2, 1), estado: 'STATUS_FULL_TIME' }], K + 3 * H).estado, 'publicar');
});

test('90 minutos: en la vuelta de la Final sin ESPN no se ofrece el marcador de TheSportsDB', () => {
  const p = { id: 'l_final_vuelta', local: 'León', visitante: 'Toluca', kickoff: K, ronda: 'Final' };
  const sd = [conFecha('León', 'Toluca', 2, 1, K)];
  const r = I.decidir(p, sd, [], K + 7 * H);
  assert.equal(r.estado, 'pendiente'); assert.equal(r.sdb, null);
  assert.deepEqual(I.decidir({ ...p, id: 'l_final_ida' }, sd, [], K + 7 * H).sdb, { gl: 2, gv: 1 });
});

test('90 minutos: las Jornadas no cambian (no dependen del estado de ESPN)', () => {
  const p = P('a').a;
  const r = I.decidir(p, [sdb('Atletico San Luis', 'Atlas', 0, 1)], [esp('Atlético de San Luis', 'Atlas', 0, 1)], K + 3 * H);
  assert.equal(r.estado, 'publicar');
});
