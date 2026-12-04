'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs'), vm = require('node:vm');
const path = require('node:path');
const archivo = process.env.INDEX_HTML || path.join(__dirname, '..', 'index.html');
if (!fs.existsSync(archivo)) {
  test('cliente E2c: index.html no disponible, pruebas omitidas (define INDEX_HTML)', { skip: true }, () => {});
  return;
}
const html = fs.readFileSync(archivo, 'utf8');
const bloque = html.slice(html.indexOf('// ===== LOGICA PURA: INICIO'), html.indexOf('// ===== LOGICA PURA: FIN'));
const nombres = [...bloque.matchAll(/^(?:function|const)\s+([A-Za-z_$][\w$]*)/gm)].map((m) => m[1]);
const C = vm.runInNewContext(bloque + '\n;({' + nombres.join(',') + '})', { URLSearchParams, atob, encodeURIComponent });
const j = (x) => JSON.parse(JSON.stringify(x));
const CL = ['Toluca','Cruz Azul','Monterrey','Guadalajara','América','Pumas UNAM','Tigres UANL','León','Pachuca','Atlas'];
function base() {
  const partidos = {}, resultados = {};
  let n = 1;
  for (let a = 0; a < 10; a++) for (let b = a + 1; b < 10; b++) { partidos[n] = { local: CL[a], visitante: CL[b], kickoff: 1790000000000 + n * 3600000, fase: 'regular', jornada: 1 + n % 5 }; resultados[n] = { gl: 1, gv: 0 }; n++; }
  return { partidos, resultados };
}
const K = (t) => C.fechaCdmxAMs(t);
const L = (ronda, serie, fecha) => ({ local: 'Por definir', visitante: 'Por definir', kickoff: K(fecha), fase: 'liguilla', ronda, serie });
function conCuartos(f) {
  [1,2,3,4].forEach((i) => {
    f.partidos['l_cuartos_' + i + '_ida'] = L('Cuartos de Final', 'QF' + i, '2026-11-25 20:00');
    f.partidos['l_cuartos_' + i + '_vuelta'] = L('Cuartos de Final', 'QF' + i, '2026-11-28 20:00');
    f.resultados['l_cuartos_' + i + '_ida'] = { gl: 0, gv: 0 }; f.resultados['l_cuartos_' + i + '_vuelta'] = { gl: 0, gv: 0 };
  });
  return f;
}
const AHORA = K('2026-11-30 12:00');

test('solo SF2 ida: ocupa la casilla SF2 y no se corre a SF1', () => {
  const f = conCuartos(base());
  f.partidos.l_semifinal_2_ida = L('Semifinal', 'SF2', '2026-12-02 20:00');
  const l = C.resolverLiguilla(f.partidos, f.resultados);
  assert.deepEqual(j(l.equiposPorPartido.l_semifinal_2_ida), { local: 'Monterrey', visitante: 'Cruz Azul', serie: 'SF2' });
  const g = C.agruparPorJornada(C.aplicarEquipos(f.partidos, l.equiposPorPartido)).find((x) => x.titulo === 'Semifinal');
  assert.deepEqual(j(C.seriesDeGrupo(g, f.partidos).map((s) => s.titulo)), ['Serie 2 · Cruz Azul vs Monterrey']);
  assert.equal(l.final, null);
});
test('solo la vuelta: localía correcta; sufijo manda sobre el horario', () => {
  const f = conCuartos(base());
  f.partidos.l_semifinal_1_vuelta = L('Semifinal', 'SF1', '2026-12-06 20:07');
  let l = C.resolverLiguilla(f.partidos, f.resultados);
  assert.equal(l.equiposPorPartido.l_semifinal_1_vuelta.local, 'Toluca');
  f.partidos.l_semifinal_1_ida = L('Semifinal', 'SF1', '2026-12-09 20:00');
  assert.deepEqual(j(C.seriesDeRonda(f.partidos, 'semifinal')), [{ idaId: 'l_semifinal_1_ida', vueltaId: 'l_semifinal_1_vuelta', serie: 'SF1' }]);
});
test('Final solo con ida: se muestra, sin campeón', () => {
  const f = conCuartos(base());
  ['1','2'].forEach((i) => { f.partidos['l_semifinal_' + i + '_ida'] = L('Semifinal','SF' + i,'2026-12-02 20:00'); f.partidos['l_semifinal_' + i + '_vuelta'] = L('Semifinal','SF' + i,'2026-12-05 20:00');
    f.resultados['l_semifinal_' + i + '_ida'] = { gl: 0, gv: 0 }; f.resultados['l_semifinal_' + i + '_vuelta'] = { gl: 0, gv: 0 }; });
  f.partidos.l_final_ida = L('Final', 'Final', '2026-12-10 20:00'); f.resultados.l_final_ida = { gl: 2, gv: 0 };
  const l = C.resolverLiguilla(f.partidos, f.resultados);
  assert.equal(l.equiposPorPartido.l_final_ida.visitante, 'Toluca'); assert.equal(l.campeon, null);
});
test('cargador: Liguilla válida, ids y cuerpo; idempotente', () => {
  const f = conCuartos(base());
  const t = JSON.stringify([{ ronda: 'Semifinal', serie: 'SF2', partido: 'ida', fecha: '2026-12-02 20:00', local: 'Monterrey', visitante: 'Cruz Azul' }]);
  const r = C.analizarCarga(t, f.partidos, f.resultados, AHORA);
  assert.equal(r.puedeCargar, true); assert.equal(r.filas[0].id, 'l_semifinal_2_ida');
  assert.deepEqual(j(r.filas[0].partido), j(L('Semifinal', 'SF2', '2026-12-02 20:00')));
  assert.equal(r.filas[0].etiqueta, 'Semifinal · SF2 · ida · Monterrey vs Cruz Azul');
  assert.deepEqual(j(r.filas[0].avisos), []);
  assert.deepEqual(j(r.avisos), ['Semifinal: quedaría con 1 partido(s), se esperan 4.']);
  f.partidos.l_semifinal_2_ida = j(r.filas[0].partido);
  assert.equal(C.analizarCarga(t, f.partidos, f.resultados, AHORA).resumen.iguales, 1);
});
test('cargador: errores bloqueantes y aviso de llave', () => {
  const f = conCuartos(base());
  const una = (o, p, r) => C.analizarCarga(JSON.stringify([Object.assign({ ronda: 'Semifinal', serie: 'SF1', partido: 'ida', fecha: '2026-12-03 21:00' }, o)]), p || f.partidos, r || f.resultados, AHORA);
  assert.match(una({ jornada: 3 }).filas[0].errores[0], /no ambos/);
  assert.match(una({ serie: 'SF3' }).filas[0].errores[0], /Serie inválida/);
  assert.match(una({ serie: undefined }).filas[0].errores[0], /Serie inválida/);
  assert.match(una({ ronda: 'Repechaje' }).filas[0].errores[0], /Ronda debe/);
  assert.match(una({ partido: 'Ida' }).filas[0].errores[0], /ida/);
  assert.match(una({ local: 'Atlas', visitante: 'León' }).filas[0].avisos.join(), /no coinciden con la llave/);
  const p = Object.assign({}, f.partidos, { l_semifinal_1_ida: L('Semifinal','SF1','2026-12-03 21:00') });
  assert.match(una({ fecha: '2026-12-04 21:00' }, p, Object.assign({}, f.resultados, { l_semifinal_1_ida: { gl: 1, gv: 1 } })).filas[0].errores[0], /resultado/);
  assert.match(una({ partido: 'vuelta', fecha: '2026-12-01 21:00' }, p).filas[0].errores[0], /posterior/);
  assert.match(una({}, Object.assign({}, f.partidos, { 900: L('Semifinal','SF1','2026-12-03 21:00') })).filas[0].errores[0], /otro id/);
  const dos = C.analizarCarga(JSON.stringify([{ ronda:'Final',serie:'Final',partido:'ida',fecha:'2026-12-13 20:00'},{ ronda:'Final',serie:'Final',partido:'vuelta',fecha:'2026-12-10 20:00'}]), f.partidos, f.resultados, AHORA);
  assert.equal(dos.resumen.errores, 2); assert.equal(dos.puedeCargar, false);
});
test('pendientes de calendario de Liguilla: opciones, cuerpo y bloqueos', () => {
  const f = conCuartos(base());
  const pend = { motivo: 'horario-distinto', base: { ronda: 'Semifinal', serie: 'SF1', partido: 'vuelta' }, sdb: { kickoff: K('2026-12-06 20:07') }, espn: { kickoff: K('2026-12-06 19:00') } };
  const fil = C.filasCalendario({ l_semifinal_1_vuelta: pend }, f.partidos, f.resultados)[0];
  assert.equal(fil.titulo, 'Toluca vs Guadalajara'); assert.equal(fil.grupo, 'Semifinal · SF1 · vuelta'); assert.equal(fil.opciones.length, 2);
  assert.deepEqual(j(C.cuerpoPartidoCalendario(pend, fil.opciones[0].kickoff, { sede: 'X', jornada: 4 })), Object.assign({ sede: 'X' }, j(L('Semifinal','SF1','2026-12-06 20:07'))));
  assert.equal(C.bloqueoCargaCalendario(pend, 'l_semifinal_1_vuelta', fil.opciones[0].kickoff, f.partidos, f.resultados), null);
  assert.match(C.bloqueoCargaCalendario(pend, 'l_semifinal_2_vuelta', 1, f.partidos, f.resultados), /id/);
  assert.match(C.bloqueoCargaCalendario(pend, 'l_semifinal_1_vuelta', 1, f.partidos, { l_semifinal_1_vuelta: { gl: 0, gv: 0 } }), /resultado/);
  assert.equal(C.baseCalendarioValida({ ronda: 'Semifinal', serie: 'QF1', partido: 'ida' }), false);
  assert.equal(C.etiquetaCalendario('predicciones-cerradas').startsWith('Los pronósticos'), true);
});
test('compatibilidad: nodos actuales de Semifinal y Cuartos con ids numéricos', () => {
  const f = conCuartos(base());
  Object.assign(f.partidos, { l_semifinal_2_ida: L('Semifinal','SF2','2026-12-02 20:00'), l_semifinal_1_ida: L('Semifinal','SF1','2026-12-03 21:00'), l_semifinal_2_vuelta: L('Semifinal','SF2','2026-12-05 21:00'), l_semifinal_1_vuelta: L('Semifinal','SF1','2026-12-06 20:07') });
  const l = C.resolverLiguilla(f.partidos, f.resultados);
  assert.deepEqual(['l_semifinal_1_ida','l_semifinal_1_vuelta','l_semifinal_2_ida','l_semifinal_2_vuelta'].map((i) => l.equiposPorPartido[i].local), ['Guadalajara','Toluca','Monterrey','Cruz Azul']);
  const n = base(); [1,2,3,4,5,6,7,8].forEach((i) => { n.partidos[200+i] = L('Cuartos de Final', 'A' + Math.ceil(i/2), '2026-11-2' + (i%2?5:8) + ' 20:00'); });
  assert.equal(Object.keys(C.resolverLiguilla(n.partidos, n.resultados).equiposPorPartido).length, 8);
});
