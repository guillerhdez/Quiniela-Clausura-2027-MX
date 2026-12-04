'use strict';
// E2c. Servidor: llave, sincronización de Liguilla y recordatorios con una sola pierna.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const L = require('../lib/liguilla');
const S = require('../lib/calendario-liguilla');
const { planPendientes } = require('../lib/ingesta');
const R = require('../lib/recordatorios');
const { calcularTablas } = require('../lib/tabla');

const K = (t) => Date.parse(t.replace(' ', 'T') + ':00-06:00');   // hora CDMX
const j = (x) => JSON.parse(JSON.stringify(x));
const CL = ['Toluca', 'Cruz Azul', 'Monterrey', 'Guadalajara', 'América', 'Pumas UNAM', 'Tigres UANL', 'León', 'Pachuca', 'Atlas'];

// Fase regular donde la tabla queda en el orden de CL; Cuartos jugados 0-0 (avanzan 1.º a 4.º).
function base() {
  const partidos = {}, resultados = {};
  let n = 1;
  for (let a = 0; a < 10; a++) for (let b = a + 1; b < 10; b++) { partidos[n] = { local: CL[a], visitante: CL[b], kickoff: K('2026-10-01 20:00') + n * 3600000, fase: 'regular', jornada: 1 + n % 5 }; resultados[n] = { gl: 1, gv: 0 }; n++; }
  for (let i = 1; i <= 4; i++) for (const p of ['ida', 'vuelta']) {
    const id = 'l_cuartos_' + i + '_' + p;
    partidos[id] = { local: 'Por definir', visitante: 'Por definir', kickoff: K(p === 'ida' ? '2026-11-25 20:00' : '2026-11-28 20:00'), fase: 'liguilla', ronda: 'Cuartos de Final', serie: 'QF' + i };
    resultados[id] = { gl: 0, gv: 0 };
  }
  return { partidos, resultados };
}
// SF1: Toluca (1) vs Guadalajara (4); SF2: Cruz Azul (2) vs Monterrey (3). Ida en casa del peor sembrado.
const AHORA = K('2026-11-30 12:00');
const E = (local, visitante, t, pierna, extra) => Object.assign({ ronda: 'semifinal', pierna, local, visitante, kickoff: K(t), programado: true }, extra || {});
const T = (local, visitante, t, extra) => Object.assign({ ronda: 'semifinal', local, visitante, kickoff: K(t), pospuesto: false }, extra || {});
const IDA2 = () => E('Monterrey', 'Cruz Azul', '2026-12-02 20:00', 'ida');
const correr = (sdb, espn, f, o) => S.decidirLiguilla(sdb, espn, f.partidos, f.resultados, Object.assign({ ahora: AHORA }, o || {}));
const cargado = (f, id, serie, t) => { f.partidos[id] = { local: 'Por definir', visitante: 'Por definir', kickoff: K(t), fase: 'liguilla', ronda: 'Semifinal', serie }; return f; };

test('normalizadores: ronda por sufijo del slug, pierna por la nota, ronda de TheSportsDB', () => {
  const ev = (slug, nota, estado) => ({ date: '2026-12-03T02:00Z', season: { slug }, status: { type: { name: estado || 'STATUS_SCHEDULED' } },
    competitions: [{ notes: nota ? [{ headline: nota }] : [], competitors: [{ homeAway: 'home', team: { displayName: 'Monterrey' } }, { homeAway: 'away', team: { displayName: 'Cruz Azul' } }] }] });
  const a = S.normalizarEspnLiguilla(ev('apertura---semifinals', '1st Leg'));
  assert.deepEqual([a.ronda, a.pierna, a.programado], ['semifinal', 'ida', true]);
  assert.equal(S.normalizarEspnLiguilla(ev('clausura---quarterfinals', '2nd Leg - AME win')).pierna, 'vuelta');
  assert.equal(S.normalizarEspnLiguilla(ev('clausura---finals', null, 'STATUS_FULL_TIME')).programado, false);
  assert.equal(S.normalizarEspnLiguilla(ev('torneo-clausura', null)), null);
  const t = (r) => S.normalizarSdbLiguilla({ strTimestamp: '2026-12-03T02:00:00', intRound: r, strHomeTeam: 'A', strAwayTeam: 'B' });
  assert.equal(t('150').ronda, 'semifinal'); assert.equal(t('125').ronda, 'cuartos'); assert.equal(t('200').ronda, 'final');
  assert.equal(t('175'), null); assert.equal(t('17'), null);
});

test('regla 1: sin TheSportsDB se carga la hora de ESPN, con el cuerpo que usa el cliente; idempotente', () => {
  const f = base();
  const r = correr([], [IDA2()], f);
  assert.deepEqual(r.cargar, { l_semifinal_2_ida: { local: 'Por definir', visitante: 'Por definir', kickoff: K('2026-12-02 20:00'), fase: 'liguilla', ronda: 'Semifinal', serie: 'SF2' } });
  assert.deepEqual(r.pendientes, {});
  Object.assign(f.partidos, r.cargar);
  const r2 = correr([], [IDA2()], f);
  assert.deepEqual([Object.keys(r2.cargar).length, r2.sinCambio], [0, 1]);
  assert.equal(L.resolverLiguilla(f.partidos, f.resultados).equiposPorPartido.l_semifinal_2_ida.local, 'Monterrey');
});

test('fuentes dentro de 15 min: la hora más temprana; fuera: pendiente con base', () => {
  const ok = correr([T('Monterrey', 'Cruz Azul', '2026-12-02 19:50')], [IDA2()], base());
  assert.equal(ok.cargar.l_semifinal_2_ida.kickoff, K('2026-12-02 19:50'));
  const mal = correr([T('Monterrey', 'Cruz Azul', '2026-12-02 15:00')], [IDA2()], base());
  assert.deepEqual(mal.cargar, {});
  assert.equal(mal.pendientes.l_semifinal_2_ida.motivo, 'horario-distinto');
  assert.deepEqual(mal.pendientes.l_semifinal_2_ida.base, { ronda: 'Semifinal', serie: 'SF2', partido: 'ida' });
  const pos = correr([T('Monterrey', 'Cruz Azul', '2026-12-02 20:00', { pospuesto: true })], [IDA2()], base());
  assert.equal(pos.pendientes.l_semifinal_2_ida.motivo, 'horario-distinto');
});

test('resuelto a mano con la hora de una fuente: no se vuelve a marcar', () => {
  const f = cargado(base(), 'l_semifinal_2_vuelta', 'SF2', '2026-12-05 21:00');
  const r = correr([T('Cruz Azul', 'Monterrey', '2026-12-05 15:00')], [E('Cruz Azul', 'Monterrey', '2026-12-05 21:00', 'vuelta')], f);
  assert.deepEqual([Object.keys(r.cargar).length, Object.keys(r.pendientes).length, r.sinCambio], [0, 0, 1]);
});

test('regla 3: con pronósticos cerrados la hora no cambia sola', () => {
  const f = cargado(base(), 'l_semifinal_2_ida', 'SF2', '2026-12-02 20:00');
  const r = correr([], [E('Monterrey', 'Cruz Azul', '2026-12-02 21:00', 'ida')], f, { ahora: K('2026-12-02 19:40') });
  assert.deepEqual(r.cargar, {});
  assert.equal(r.pendientes.l_semifinal_2_ida.motivo, 'predicciones-cerradas');
  const antes = correr([], [E('Monterrey', 'Cruz Azul', '2026-12-02 21:00', 'ida')], f, { ahora: K('2026-12-02 19:00') });
  assert.deepEqual(antes.cambios, ['l_semifinal_2_ida']);
});

test('con resultado no se toca; en juego o terminado tampoco', () => {
  const f = cargado(base(), 'l_semifinal_2_ida', 'SF2', '2026-12-02 20:00');
  f.resultados.l_semifinal_2_ida = { gl: 1, gv: 1 };
  const r = correr([T('Monterrey', 'Cruz Azul', '2026-12-02 15:00')], [E('Monterrey', 'Cruz Azul', '2026-12-02 22:00', 'ida')], f);
  assert.deepEqual([r.cargar, r.pendientes], [{}, {}]);
  const g = correr([T('Monterrey', 'Cruz Azul', '2026-12-02 15:00')], [E('Monterrey', 'Cruz Azul', '2026-12-02 20:00', 'ida', { programado: false })], base());
  assert.deepEqual([g.cargar, g.pendientes], [{}, {}]);
});

test('llave, localía, pierna y equipos dudosos quedan pendientes', () => {
  const llave = correr([], [E('Monterrey', 'Toluca', '2026-12-02 20:00', 'ida')], base());
  const [id] = Object.keys(llave.pendientes);
  assert.match(id, /^liga_semifinal_/); assert.equal(llave.pendientes[id].motivo, 'llave-distinta'); assert.equal(llave.pendientes[id].base, undefined);
  const loc = correr([], [E('Cruz Azul', 'Monterrey', '2026-12-02 20:00', 'ida')], base());
  assert.equal(loc.pendientes.l_semifinal_2_ida.motivo, 'localia-distinta');
  const sin = correr([], [E('Monterrey', 'Cruz Azul', '2026-12-02 20:00', null)], base());
  assert.equal(sin.pendientes.l_semifinal_2_ida.motivo, 'pierna-dudosa');
  const raro = correr([], [E('TBD', 'Cruz Azul', '2026-12-02 20:00', 'ida')], base());
  assert.equal(Object.values(raro.pendientes)[0].motivo, 'equipo-desconocido');
  const orden = correr([], [IDA2(), E('Cruz Azul', 'Monterrey', '2026-12-01 20:00', 'vuelta')], base());
  assert.deepEqual(Object.keys(orden.cargar), []);
  assert.deepEqual(Object.values(orden.pendientes).map((p) => p.motivo), ['pierna-dudosa', 'pierna-dudosa']);
});

test('fuente caída: no se carga con ESPN sola ni se borra su pendiente', () => {
  const r = correr([], [IDA2()], base(), { sdbFallidas: [150] });
  assert.deepEqual([r.cargar, r.pendientes, r.conservar], [{}, {}, ['l_semifinal_2_ida']]);
  const f = cargado(base(), 'l_semifinal_2_ida', 'SF2', '2026-12-02 21:00');
  const c = correr([], [IDA2()], f, { sdbFallidas: [150] });
  assert.deepEqual(S.pendientesResueltos({ l_semifinal_2_ida: {} }, { pendientes: {}, cargar: {} }, c, f.partidos, false), []);
});

test('solo TheSportsDB: pendiente con base; fase regular incompleta o ronda sin llave: se ignora', () => {
  const r = correr([T('Monterrey', 'Cruz Azul', '2026-12-02 20:00')], [], base());
  assert.equal(r.pendientes.l_semifinal_2_ida.motivo, 'solo-thesportsdb');
  const f = base(); delete f.resultados[1];
  const x = correr([], [IDA2()], f);
  assert.deepEqual([x.omitida, x.cargar, x.pendientes], ['fase regular incompleta', {}, {}]);
  const fin = correr([], [Object.assign(IDA2(), { ronda: 'final' })], base());
  assert.deepEqual([fin.cargar, fin.pendientes], [{}, {}]);
});

test('el mismo pendiente leído con otro orden de claves no cuenta como nuevo', () => {
  const d = correr([T('Monterrey', 'Cruz Azul', '2026-12-02 15:00')], [IDA2()], base()).pendientes;
  const orden = (o) => o && Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));
  const guardado = { l_semifinal_2_ida: { base: orden(d.l_semifinal_2_ida.base), espn: orden(d.l_semifinal_2_ida.espn), motivo: 'horario-distinto', sdb: orden(d.l_semifinal_2_ida.sdb), hora: 1 } };
  assert.deepEqual(planPendientes(guardado, d, AHORA).nuevos, []);
});

test('recordatorios: una sola pierna avisa; ronda previa a medias no habilita la siguiente', () => {
  const f = cargado(base(), 'l_semifinal_2_ida', 'SF2', '2026-12-02 20:00');
  assert.deepEqual(R.etapasLiguilla(f.partidos, f.resultados).filter((e) => e.clave === 'semifinal').map((e) => e.marca), ['l_semifinal_ida_20261202']);
  f.resultados.l_semifinal_2_ida = { gl: 0, gv: 0 };
  cargado(f, 'l_final_ida', 'Final', '2026-12-10 20:00'); f.partidos.l_final_ida.ronda = 'Final';
  assert.equal(R.etapasLiguilla(f.partidos, f.resultados).some((e) => e.clave === 'final'), false);
});

test('tabla del servidor acepta los partidos cargados por la sincronización', () => {
  const f = base();
  Object.assign(f.partidos, correr([], [IDA2()], f).cargar);
  f.resultados.l_semifinal_2_ida = { gl: 2, gv: 1 };
  const t = calcularTablas({ usuarios: { u: { nick: 'a' } }, partidos: f.partidos, resultados: f.resultados, predicciones: { u: { l_semifinal_2_ida: { gl: 2, gv: 1 } } }, referidos: {} });
  assert.equal(t.tablaLiguilla.u.pts, 3);
});

// Paridad con el cliente: mismas funciones y mismo resultado sobre llaves al azar.
const archivo = process.env.INDEX_HTML || path.join(__dirname, '..', 'index.html');
test('paridad con el index.html', { skip: !fs.existsSync(archivo) && 'define INDEX_HTML' }, () => {
  const html = fs.readFileSync(archivo, 'utf8');
  const bloque = html.slice(html.indexOf('// ===== LOGICA PURA: INICIO'), html.indexOf('// ===== LOGICA PURA: FIN'));
  const C = vm.runInNewContext(bloque + '\n;({' + Object.keys(L).join(',') + '})', { URLSearchParams, atob, encodeURIComponent });
  for (const k of Object.keys(L)) if (typeof L[k] === 'function') assert.equal(L[k].toString(), C[k].toString(), k);
  else assert.deepEqual(j(L[k]), j(C[k]), k);
  let semilla = 7;
  const azar = (n) => { semilla = (semilla * 48271) % 2147483647; return semilla % n; };
  for (let v = 0; v < 500; v++) {
    const f = base();
    for (const id of Object.keys(f.resultados)) f.resultados[id] = { gl: azar(4), gv: azar(4) };
    for (const [ronda, series] of [['Semifinal', ['SF1', 'SF2']], ['Final', ['Final']]]) for (const s of series) for (const p of ['ida', 'vuelta']) {
      if (!azar(4)) continue;
      const id = L.idLiguilla(L.claveRonda(ronda), s, p);
      f.partidos[id] = { local: 'Por definir', visitante: 'Por definir', kickoff: AHORA + azar(100) * 3600000, fase: 'liguilla', ronda, serie: s };
      if (azar(2)) f.resultados[id] = { gl: azar(4), gv: azar(4) };
    }
    assert.deepEqual(j(L.resolverLiguilla(f.partidos, f.resultados)), j(C.resolverLiguilla(f.partidos, f.resultados)));
  }
});
