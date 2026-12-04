'use strict';
// Pruebas de la lógica pura del cliente: se extrae el bloque entre los marcadores de index.html.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

// El index.html no vive en este repo (se despliega a mano en Netlify). Uso: INDEX_HTML=ruta/al/index.html npm test
// Sin ese archivo, estas pruebas se omiten (no fallan) para no romper el flujo de «Calcular tabla».
const archivo = process.env.INDEX_HTML || path.join(__dirname, '..', 'index.html');
if (!fs.existsSync(archivo)) {
  test('cliente: index.html no disponible, pruebas omitidas (define INDEX_HTML)', { skip: true }, () => {});
  return;
}
const html = fs.readFileSync(archivo, 'utf8');
const a = html.indexOf('// ===== LOGICA PURA: INICIO'), b = html.indexOf('// ===== LOGICA PURA: FIN');
assert.ok(a > 0 && b > a, 'no se encontraron los marcadores');
const bloque = html.slice(a, b);
const nombres = [...bloque.matchAll(/^(?:function|const)\s+([A-Za-z_$][\w$]*)/gm)].map((m) => m[1]);
const C = vm.runInNewContext(bloque + '\n;({' + nombres.join(',') + '})', { URLSearchParams, atob, encodeURIComponent });

/* ---------- fixture: 10 clubes, todos contra todos una vez; el club i le gana a j si i<j (1-0) ---------- */
const clubes = Array.from({ length: 10 }, (_, i) => 'T' + (i + 1));
function fixture(extra) {
  const partidos = {}, resultados = {};
  let id = 1;
  for (let i = 0; i < 10; i++) for (let j = i + 1; j < 10; j++) {
    partidos[id] = { local: clubes[i], visitante: clubes[j], kickoff: 1800000000000 + id * 3600000, fase: 'regular', jornada: 1 + (id % 5) };
    resultados[id] = { gl: 1, gv: 0 };
    id++;
  }
  return Object.assign({ partidos, resultados }, extra || {});
}
const LIG = (id, ronda, extra) => [String(id), Object.assign({ local: 'Por definir', visitante: 'Por definir', kickoff: 1900000000000 + id * 3600000, fase: 'liguilla', ronda }, extra || {})];
function conLiguilla(f) {
  Object.assign(f.partidos, Object.fromEntries([
    ...[101, 102, 103, 104, 105, 106, 107, 108].map((i) => LIG(i, 'Cuartos de Final')),
    ...[109, 110, 111, 112].map((i) => LIG(i, 'Semifinal')),
    LIG(113, 'Final'), LIG(114, 'Final')
  ]));
  return f;
}
const R = (gl, gv) => ({ gl, gv });

test('claveRonda: acentos, mayúsculas; Semifinal y Cuartos no son Final', () => {
  assert.equal(C.claveRonda('Cuartos de Final'), 'cuartos');
  assert.equal(C.claveRonda(' CUARTOS DE FINAL '), 'cuartos');
  assert.equal(C.claveRonda('Semifinal'), 'semifinal');
  assert.equal(C.claveRonda('Final'), 'final');
  assert.equal(C.claveRonda('Gran Final'), null);
  assert.equal(C.claveRonda('Semis'), null);
  assert.equal(C.claveRonda(null), null);
});

test('esPartidoRegular / esPartidoLiguilla', () => {
  const f = conLiguilla(fixture());
  assert.equal(C.esPartidoRegular(f.partidos[1]), true);
  assert.equal(C.esPartidoLiguilla(f.partidos[1]), false);
  assert.equal(C.esPartidoLiguilla(f.partidos[101]), true);
  assert.equal(C.esPartidoRegular(f.partidos[101]), false);
  assert.equal(C.esPartidoLiguilla(Object.assign({}, f.partidos[101], { jornada: 3 })), false); // la Jornada manda
});

test('tablaClubes: orden por puntos; desempate dif, gf, gfV, nombre', () => {
  const f = fixture();
  const t = C.tablaClubes(f.partidos, f.resultados);
  assert.deepEqual(t.map((x) => x.nombre), clubes);
  assert.equal(t[0].pts, 27);
  assert.equal(t[9].pts, 0);
  // empate en pts: A gana 3-0 a C; B gana 1-0 a C → A mejor por dif
  const p = { 1: { local: 'A', visitante: 'C', kickoff: 1, jornada: 1 }, 2: { local: 'B', visitante: 'C', kickoff: 2, jornada: 1 } };
  const t2 = C.tablaClubes(p, { 1: R(3, 0), 2: R(1, 0) });
  assert.deepEqual(t2.map((x) => x.nombre), ['A', 'B', 'C']);
  // mismo pts, dif y gf: gana el de más goles de visitante
  const p3 = { 1: { local: 'X', visitante: 'Y', kickoff: 1, jornada: 1 }, 2: { local: 'Y', visitante: 'X', kickoff: 2, jornada: 1 } };
  const t3 = C.tablaClubes(p3, { 1: R(1, 1), 2: R(1, 1) });
  assert.equal(t3[0].nombre, 'X'); // empate total → alfabético
  const p4 = { 1: { local: 'M', visitante: 'N', kickoff: 1, jornada: 1 }, 2: { local: 'N', visitante: 'M', kickoff: 2, jornada: 1 } };
  const t4 = C.tablaClubes(p4, { 1: R(2, 1), 2: R(2, 1) }); // M: 1-0 local... N: igual → ambos 3 pts; M gf 2+1=3, N gf 1+2=3; dif 0; gfV: N=1+... M visita 1, N visita 1
  assert.equal(t4.length, 2);
  assert.equal(C.tablaClubes({ 1: { local: 'A', visitante: 'B', kickoff: 1, jornada: 1 } }, {})[0].jj, 0); // sin resultados no cuenta
});

test('regularCompleta: exige todos los partidos regulares con resultado', () => {
  const f = conLiguilla(fixture());
  assert.equal(C.regularCompleta(f.partidos, f.resultados), true);   // los de Liguilla no cuentan
  delete f.resultados[7];
  assert.equal(C.regularCompleta(f.partidos, f.resultados), false);
  assert.equal(C.regularCompleta({}, {}), false);
});

test('ganadorSerie: global sin penales; empate → mejor posición; incompleta → null', () => {
  const pos = { A: 2, B: 7 };
  assert.equal(C.ganadorSerie(R(0, 1), R(0, 0), 'A', 'B', pos), 'A');   // ida: B local 0, A visita 1
  assert.equal(C.ganadorSerie(R(3, 0), R(1, 0), 'A', 'B', pos), 'B');   // B 3+0, A 0+1
  assert.equal(C.ganadorSerie(R(1, 1), R(2, 2), 'A', 'B', pos), 'A');   // empate 3-3 → A (pos 2)
  assert.equal(C.ganadorSerie(R(1, 1), R(2, 2), 'B', 'A', pos), 'A');   // el orden de los argumentos no cambia al ganador por posición
  assert.equal(C.ganadorSerie(R(1, 0), null, 'A', 'B', pos), null);
});

test('resolverLiguilla: sin fase regular completa no hay equipos', () => {
  const f = conLiguilla(fixture());
  delete f.resultados[3];
  const l = C.resolverLiguilla(f.partidos, f.resultados);
  assert.equal(l.completa, false);
  assert.deepEqual(l.top8, []);
  assert.deepEqual(Object.keys(l.equiposPorPartido), []);
  const v = C.aplicarEquipos(f.partidos, l.equiposPorPartido);
  assert.equal(v['101'].porDefinir, true);
  assert.equal(v['101'].local, 'Por definir');
});

test('resolverLiguilla: Cuartos de Final 1v8, 2v7, 3v6, 4v5; B local en la ida, A local en la vuelta', () => {
  const f = conLiguilla(fixture());
  const l = C.resolverLiguilla(f.partidos, f.resultados);
  assert.equal(l.completa, true);
  assert.deepEqual(l.top8, clubes.slice(0, 8));
  assert.deepEqual(l.equiposPorPartido['101'], { local: 'T8', visitante: 'T1', serie: 'QF1' });
  assert.deepEqual(l.equiposPorPartido['102'], { local: 'T1', visitante: 'T8', serie: 'QF1' });
  assert.deepEqual(l.equiposPorPartido['107'], { local: 'T5', visitante: 'T4', serie: 'QF4' });
  assert.equal(l.equiposPorPartido['109'], undefined);  // Semifinal aún sin definir
  const v = C.aplicarEquipos(f.partidos, l.equiposPorPartido);
  assert.equal(v['101'].local, 'T8'); assert.equal(v['101'].porDefinir, false);
  assert.equal(v['109'].porDefinir, true);
  assert.equal(v['1'], f.partidos['1']);                // fase regular intacta
});

test('resolverLiguilla: re-siembra en Semifinal y Final, campeón', () => {
  const f = conLiguilla(fixture());
  // Cuartos: gana T8 (a T1), T2 (a T7), T3 (a T6), T5 (a T4 por global)
  Object.assign(f.resultados, {
    101: R(2, 0), 102: R(0, 0),   // T8 local ida 2-0 a T1 → T8 pasa
    103: R(0, 1), 104: R(0, 0),   // T7 local 0-1 T2 → T2
    105: R(0, 2), 106: R(0, 0),   // T6 0-2 T3 → T3
    107: R(1, 1), 108: R(1, 1)    // T5 vs T4: ida 1-1, vuelta T4 local 1-1 → 2-2 → mejor pos (T4) pasa
  });
  let l = C.resolverLiguilla(f.partidos, f.resultados);
  assert.deepEqual(l.cuartos.map((c) => c.ganador), ['T8', 'T2', 'T3', 'T4']);
  assert.deepEqual(l.semifinal.map((s) => [s.equipoA, s.equipoB]), [['T2', 'T8'], ['T3', 'T4']]); // mejor vs peor
  assert.deepEqual(l.equiposPorPartido['109'], { local: 'T8', visitante: 'T2', serie: 'SF1' });
  assert.deepEqual(l.equiposPorPartido['111'], { local: 'T4', visitante: 'T3', serie: 'SF2' });
  assert.equal(l.final, null);
  // Semifinal: gana T2 y T4 (T4 por global 3-1 contra T3, T3 es mejor pos pero pierde)
  Object.assign(f.resultados, { 109: R(0, 1), 110: R(0, 0), 111: R(2, 0), 112: R(0, 1) });
  l = C.resolverLiguilla(f.partidos, f.resultados);
  assert.deepEqual(l.semifinal.map((s) => s.ganador), ['T2', 'T4']);
  assert.deepEqual([l.final.equipoA, l.final.equipoB], ['T2', 'T4']);
  assert.deepEqual(l.equiposPorPartido['113'], { local: 'T4', visitante: 'T2', serie: 'Final' });
  assert.equal(l.campeon, null);
  Object.assign(f.resultados, { 113: R(0, 1), 114: R(1, 1) });
  l = C.resolverLiguilla(f.partidos, f.resultados);
  assert.equal(l.campeon, 'T2');
  // empate global en la Final → mejor posición de la fase regular (T2)
  Object.assign(f.resultados, { 113: R(1, 1), 114: R(1, 1) });
  assert.equal(C.resolverLiguilla(f.partidos, f.resultados).campeon, 'T2');
});

test('seriesDeRonda: por `serie` si todos la traen; si no, ids consecutivos', () => {
  const f = conLiguilla(fixture());
  assert.deepEqual(C.seriesDeRonda(f.partidos, 'cuartos').map((s) => [s.idaId, s.vueltaId]), [['101', '102'], ['103', '104'], ['105', '106'], ['107', '108']]);
  // idas primero (101-104), vueltas después (105-108), con campo serie
  const g = conLiguilla(fixture());
  [101, 102, 103, 104].forEach((id, i) => { g.partidos[id].serie = 'QF' + (i + 1); g.partidos[id].kickoff = 1900000000000 + i; });
  [105, 106, 107, 108].forEach((id, i) => { g.partidos[id].serie = 'QF' + (i + 1); g.partidos[id].kickoff = 1900000100000 + i; });
  assert.deepEqual(C.seriesDeRonda(g.partidos, 'cuartos').map((s) => [s.idaId, s.vueltaId]), [['101', '105'], ['102', '106'], ['103', '107'], ['104', '108']]);
  // número impar de partidos: el suelto se ignora
  const h = conLiguilla(fixture()); delete h.partidos[108];
  assert.equal(C.seriesDeRonda(h.partidos, 'cuartos').length, 3);
  const l = C.resolverLiguilla(h.partidos, h.resultados);
  assert.equal(l.equiposPorPartido['107'], undefined);
});

test('cambiosPendientes: ignora partidos de Liguilla con equipos por definir', () => {
  const ahora = 1;
  const ps = [{ id: 'a', kickoff: 10 * 3600000, porDefinir: true }, { id: 'b', kickoff: 10 * 3600000 }];
  const bor = { a: { gl: '1', gv: '0' }, b: { gl: '1', gv: '0' } };
  assert.deepEqual(C.cambiosPendientes(ps, {}, bor, ahora, {}), ['b']);
});

test('agruparPorJornada con Liguilla resuelta: títulos "Cuartos de Final", "Semifinal", "Final"', () => {
  const f = conLiguilla(fixture());
  const l = C.resolverLiguilla(f.partidos, f.resultados);
  const g = C.agruparPorJornada(C.aplicarEquipos(f.partidos, l.equiposPorPartido));
  const t = g.map((x) => x.titulo);
  assert.deepEqual(t.slice(-3), ['Cuartos de Final', 'Semifinal', 'Final']);
  assert.equal(g[g.length - 3].partidos.length, 8);
});

test('lógica anterior intacta: puntos, cierre, tabla', () => {
  assert.deepEqual(C.calcPts({ gl: 2, gv: 1 }, { gl: 2, gv: 1 }), { p: 3, g: 3 });
  assert.deepEqual(C.calcPts({ gl: 1, gv: 0 }, { gl: 2, gv: 0 }), { p: 1, g: 0 });
  assert.equal(C.estadoPartido(1000000 + 1800000, 1000000 - 1, false), 'abierto');
  assert.equal(C.estadoPartido(1000000 + 1800000, 1000000, false), 'cerrado'); // borde exacto: kickoff − 30 min ya está cerrado
  assert.deepEqual(C.opcionesTabla({ jornada: 2 }), ['G', 1, 2]);
});

/* ---------- Fase D3: fases de la tabla y podio ---------- */
test('opcionesTabla: L y C solo con la Fase Regular terminada; meta sin fases se tolera', () => {
  assert.deepEqual(C.opcionesTabla(null), ['G']);
  assert.deepEqual(C.opcionesTabla({ jornada: 2 }), ['G', 1, 2]);
  assert.deepEqual(C.opcionesTabla({ jornada: 2, fases: { regular: false, liguilla: false, campeon: false } }), ['G', 1, 2]);
  assert.deepEqual(C.opcionesTabla({ jornada: 2, fases: { regular: true } }), ['G', 1, 2, 'L', 'C']);
});

test('rutaTabla / tituloTabla / tamPagina / esSelJornada', () => {
  assert.equal(C.rutaTabla('G'), 'tabla');
  assert.equal(C.rutaTabla('L'), 'tablaJornada/liguilla');
  assert.equal(C.rutaTabla('C'), 'tablaJornada/final');
  assert.equal(C.rutaTabla(5), 'tablaJornada/5');
  assert.equal(C.tituloTabla('L'), 'Liguilla');
  assert.equal(C.tituloTabla('C'), 'Campeón de Campeones');
  assert.equal(C.tituloTabla(5), 'Jornada 5');
  assert.equal(C.tamPagina('G'), 50); assert.equal(C.tamPagina('L'), 50); assert.equal(C.tamPagina('C'), 50); assert.equal(C.tamPagina(3), 10);
  assert.equal(C.esSelJornada(3), true); assert.equal(C.esSelJornada('L'), false);
});

test('chipsTabla / chipActivo', () => {
  const sinNada = C.chipsTabla(null);
  assert.deepEqual(sinNada.map((c) => c.ok), [true, false, false, false, true]);   // Clubes siempre está
  const c = C.chipsTabla({ jornada: 4, fases: { regular: true } });
  assert.deepEqual(c.map((x) => x.ok), [true, true, true, true, true]);
  assert.deepEqual(c.map((x) => x.sel), ['G', 4, 'L', 'C', 'K']);
  assert.equal(C.chipActivo('G'), 'regular'); assert.equal(C.chipActivo(7), 'jornada');
  assert.equal(C.chipActivo('L'), 'liguilla'); assert.equal(C.chipActivo('C'), 'campeon');
});

test('faseTerminada: cada tabla mira su propia bandera; las Jornadas nunca', () => {
  const m = { fases: { regular: true, liguilla: false, campeon: false } };
  assert.equal(C.faseTerminada(m, 'G'), true);
  assert.equal(C.faseTerminada(m, 'L'), false);
  assert.equal(C.faseTerminada(m, 'C'), false);
  assert.equal(C.faseTerminada({ fases: { regular: true, liguilla: true, campeon: true } }, 'C'), true);
  assert.equal(C.faseTerminada(m, 3), false);
  assert.equal(C.faseTerminada(null, 'G'), false);
});

test('agruparPodio: columnas 2.º-1.º-3.º, empates compartidos, sin 2.º con 1,1,3', () => {
  const f = (pos, uid) => ({ pos, uid, nick: uid, pts: 10 - pos });
  assert.deepEqual(C.agruparPodio([f(1, 'a'), f(2, 'b'), f(3, 'c'), f(4, 'd')]).map((g) => g.pos), [2, 1, 3]);
  const emp = C.agruparPodio([f(1, 'a'), f(1, 'b'), f(3, 'c'), f(4, 'd')]);
  assert.deepEqual(emp.map((g) => g.pos), [1, 3]);
  assert.deepEqual(emp[0].filas.map((x) => x.uid), ['a', 'b']);
  const todos = C.agruparPodio([f(1, 'a'), f(1, 'b'), f(1, 'c'), f(1, 'd')]);
  assert.equal(todos.length, 1); assert.equal(todos[0].filas.length, 4);   // podio compartido por empate total
  assert.deepEqual(C.agruparPodio([f(1, 'a'), f(2, 'b'), f(2, 'c'), f(4, 'd')]).map((g) => g.pos), [2, 1]); // 1,2,2,4: no hay 3.º
  assert.deepEqual(C.agruparPodio([]), []);
  assert.deepEqual(C.agruparPodio(null), []);
});

test('textos de fase: terminología sin «Gran Final» ni «Semis»', () => {
  ['G', 'L', 'C', 3].forEach((s) => {
    [C.mensajeVacioTabla(s), C.textoEnCurso(s), C.notaTabla(s), C.tituloTabla(s), C.tituloPodio(s)].forEach((t) => {
      assert.ok(!/gran final|semis\b/i.test(t), t);
    });
  });
  assert.match(C.notaTabla(3), /Top 3 de la Jornada/);
  assert.match(C.notaTabla('C'), /Fase Regular y la Liguilla/);
});

/* ---------- Fase D4: orden fijo y secciones en Pronósticos ---------- */
test('agruparPorJornada: orden fijo (no depende de kickoff) y secciones J/L', () => {
  const f = conLiguilla(fixture());
  // Fechas desordenadas a propósito: la Semifinal "antes" que la Jornada 5
  Object.keys(f.partidos).forEach((id) => { const p = f.partidos[id]; if (p.ronda === 'Semifinal') p.kickoff = 1; });
  const l = C.resolverLiguilla(f.partidos, f.resultados);
  const g = C.agruparPorJornada(C.aplicarEquipos(f.partidos, l.equiposPorPartido));
  assert.deepEqual(g.map((x) => x.titulo), ['Jornada 1', 'Jornada 2', 'Jornada 3', 'Jornada 4', 'Jornada 5', 'Cuartos de Final', 'Semifinal', 'Final']);
  assert.deepEqual(g.map((x) => x.seccion), ['J', 'J', 'J', 'J', 'J', 'L', 'L', 'L']);
});

test('seriesDeGrupo: ida y vuelta juntas en orden 1v8…4v5, con encabezado; null fuera de Liguilla', () => {
  const f = conLiguilla(fixture());
  const l = C.resolverLiguilla(f.partidos, f.resultados);
  const g = C.agruparPorJornada(C.aplicarEquipos(f.partidos, l.equiposPorPartido));
  assert.equal(C.seriesDeGrupo(g[0], f.partidos), null);
  const cuartos = C.seriesDeGrupo(g.find((x) => x.titulo === 'Cuartos de Final'), f.partidos);
  assert.equal(cuartos.length, 4);
  assert.deepEqual(cuartos.map((s) => s.partidos.map((p) => p.id)), [['101', '102'], ['103', '104'], ['105', '106'], ['107', '108']]);
  assert.equal(cuartos[0].titulo, 'Serie 1 · T1 vs T8');
  assert.equal(cuartos[3].titulo, 'Serie 4 · T4 vs T5');
  // vuelta: el mejor sembrado es local
  assert.equal(cuartos[0].partidos[1].local, 'T1');
  // Final sin equipos definidos → Por definir
  const fin = C.seriesDeGrupo(g.find((x) => x.titulo === 'Final'), f.partidos);
  assert.ok(fin.every((s) => /Por definir/.test(s.titulo)));
});

/* ---------- Fase E1: panel admin ---------- */
test('E1: marcadorAdminValido y enteroDeTexto (0–30, solo dígitos)', () => {
  assert.equal(C.marcadorAdminValido(0, 0), true);
  assert.equal(C.marcadorAdminValido(30, 30), true);
  assert.equal(C.marcadorAdminValido(31, 0), false);
  assert.equal(C.marcadorAdminValido(-1, 0), false);
  assert.equal(C.marcadorAdminValido(1.5, 0), false);
  assert.equal(C.marcadorAdminValido('1', 0), false);
  assert.equal(C.enteroDeTexto(' 3 '), 3);
  assert.equal(C.enteroDeTexto('12'), 12);
  assert.equal(C.enteroDeTexto(''), null);
  assert.equal(C.enteroDeTexto('-1'), null);
  assert.equal(C.enteroDeTexto('1.5'), null);
  assert.equal(C.enteroDeTexto('abc'), null);
  assert.equal(C.enteroDeTexto('123'), null);
  assert.equal(C.enteroDeTexto(null), null);
  assert.deepEqual(C.cuerpoResultado(2, 1), { gl: 2, gv: 1 });
});

test('E1: opcionesPendiente solo con marcadores válidos y filasPendientes ordena por kickoff', () => {
  assert.deepEqual(C.opcionesPendiente({ sdb: { gl: 0, gv: 1 }, espn: { gl: 1, gv: 1 } }), [{ fuente: 'TheSportsDB', gl: 0, gv: 1 }, { fuente: 'ESPN', gl: 1, gv: 1 }]);
  assert.deepEqual(C.opcionesPendiente({ sdb: null, espn: { gl: 2, gv: 0 } }), [{ fuente: 'ESPN', gl: 2, gv: 0 }]);
  assert.deepEqual(C.opcionesPendiente({ sdb: { gl: 99, gv: 0 } }), []);
  assert.deepEqual(C.opcionesPendiente(null), []);
  const partidos = {
    a: { local: 'A', visitante: 'B', kickoff: 2000, fase: 'regular', jornada: 3 },
    b: { local: 'C', visitante: 'D', kickoff: 1000, fase: 'regular', jornada: 2 }
  };
  const f = C.filasPendientes({ a: { motivo: 'discrepancia', sdb: { gl: 1, gv: 0 }, espn: { gl: 2, gv: 0 }, hora: 5 }, b: { motivo: 'solo-espn', espn: { gl: 1, gv: 1 } }, z: { motivo: 'sin-contraparte' }, x: null }, partidos);
  assert.deepEqual(f.map((x) => x.id), ['b', 'a', 'z']);
  assert.equal(f[0].titulo, 'C vs D'); assert.equal(f[0].grupo, 'Jornada 2'); assert.equal(f[0].etiqueta, 'Solo ESPN tiene el marcador');
  assert.equal(f[1].opciones.length, 2); assert.equal(f[1].hora, 5);
  assert.equal(f[2].titulo, 'Partido z'); assert.equal(f[2].kickoff, null); assert.equal(f[2].etiqueta, 'No se encontró el partido en las fuentes');
  assert.deepEqual(C.filasPendientes(null, null), []);
});

test('E1: ultimosResultados (recientes primero, límite) y sinResultado (solo kickoff pasado)', () => {
  const partidos = {
    1: { local: 'A', visitante: 'B', kickoff: 1000, fase: 'regular', jornada: 1 },
    2: { local: 'C', visitante: 'D', kickoff: 3000, fase: 'regular', jornada: 1 },
    3: { local: 'E', visitante: 'F', kickoff: 2000, fase: 'regular', jornada: 1 },
    4: { local: 'G', visitante: 'H', kickoff: 9000, fase: 'regular', jornada: 2 }
  };
  const res = { 1: { gl: 1, gv: 0 }, 2: { gl: 2, gv: 2 }, 3: { gl: 99, gv: 0 }, 7: { gl: 0, gv: 0 } };
  const u = C.ultimosResultados(partidos, res, 5);
  assert.deepEqual(u.map((x) => x.id), ['2', '1']);                 // el 3 es inválido y el 7 no tiene partido
  assert.equal(C.ultimosResultados(partidos, res, 1).length, 1);
  assert.equal(C.sinResultado(partidos, res, 5000), 1);              // el 3 (marcador inválido) cuenta como sin resultado; el 4 aún no se juega
  assert.equal(C.sinResultado(partidos, res, 10000), 2);
  assert.equal(C.sinResultado(null, null, 1), 0);
});

/* ---------- Fase E2a: calendario por revisar ---------- */
test('E2a: opcionesCalendario exige base canónica y horarios válidos', () => {
  const base = { local: 'Tijuana', visitante: 'Atlante', jornada: 17 };
  const pend = { motivo: 'horario-distinto', base, sdb: { kickoff: 1795000000000 }, espn: { kickoff: 1795001800000 } };
  assert.deepEqual(C.opcionesCalendario(pend), [{ fuente: 'TheSportsDB', kickoff: 1795000000000 }, { fuente: 'ESPN', kickoff: 1795001800000 }]);
  assert.deepEqual(C.opcionesCalendario({ base, sdb: { kickoff: 1795000000000 }, espn: null }), [{ fuente: 'TheSportsDB', kickoff: 1795000000000 }]);
  assert.deepEqual(C.opcionesCalendario({ sdb: { kickoff: 1795000000000 } }), []);                       // sin base
  assert.deepEqual(C.opcionesCalendario({ base: { local: 'A', visitante: 'A', jornada: 1 }, sdb: { kickoff: 1795000000000 } }), []);
  assert.deepEqual(C.opcionesCalendario({ base, sdb: { kickoff: 5 } }), []);                             // horario inválido
  assert.deepEqual(C.opcionesCalendario(null), []);
});

test('E2a: filasCalendario ordena por horario, muestra lo ya cargado y tolera pendientes sin base', () => {
  const base = { local: 'Tijuana', visitante: 'Atlante', jornada: 17 };
  const pc = {
    j17_b: { motivo: 'horario-distinto', base, sdb: { kickoff: 1795100000000 }, espn: { kickoff: 1795101800000 } },
    j17_a: { motivo: 'solo-thesportsdb', base: { local: 'Puebla', visitante: 'León', jornada: 17 }, sdb: { kickoff: 1795000000000 }, espn: null },
    j17_z: { motivo: 'equipo-desconocido', sdb: { local: 'Mazatlán', visitante: 'Toluca', kickoff: 1795200000000 } },
    x: null
  };
  const partidos = { j17_b: { local: 'Tijuana', visitante: 'Atlante', kickoff: 1795100000000, fase: 'regular', jornada: 17 } };
  const f = C.filasCalendario(pc, partidos);
  assert.deepEqual(f.map((x) => x.id), ['j17_a', 'j17_b', 'j17_z']);
  assert.equal(f[1].titulo, 'Tijuana vs Atlante'); assert.equal(f[1].grupo, 'Jornada 17'); assert.equal(f[1].cargadoKickoff, 1795100000000);
  assert.equal(f[0].cargadoKickoff, null); assert.equal(f[0].etiqueta, 'Solo TheSportsDB lista este partido');
  assert.equal(f[2].titulo, 'Mazatlán vs Toluca'); assert.deepEqual(f[2].opciones, []);
  assert.deepEqual(C.filasCalendario(null, null), []);
});

test('E2a: cuerpoPartidoCalendario arma el partido canónico y conserva sede', () => {
  const pend = { base: { local: 'Tijuana', visitante: 'Atlante', jornada: 17 } };
  assert.deepEqual(C.cuerpoPartidoCalendario(pend, 1795000000000, null), { local: 'Tijuana', visitante: 'Atlante', kickoff: 1795000000000, fase: 'regular', jornada: 17 });
  const c = C.cuerpoPartidoCalendario(pend, 1795000000000, { local: 'X', visitante: 'Y', kickoff: 1, fase: 'regular', jornada: 3, sede: 'Caliente' });
  assert.equal(c.sede, 'Caliente'); assert.equal(c.local, 'Tijuana'); assert.equal(c.jornada, 17);
  assert.equal(C.cuerpoPartidoCalendario({}, 1795000000000, null), null);
  assert.equal(C.cuerpoPartidoCalendario(pend, 12.5, null), null);
  assert.equal(C.cuerpoPartidoCalendario(pend, 100, null), null);
});

/* ---------- Fase E2b: cargador manual de calendario ---------- */
test('E2b: fechaCdmxAMs (CDMX = UTC-6) y fechas inválidas', () => {
  assert.equal(C.fechaCdmxAMs('2026-11-20 21:00'), Date.parse('2026-11-21T03:00:00Z'));
  assert.equal(C.fechaCdmxAMs('2026-11-20T21:00'), Date.parse('2026-11-21T03:00:00Z'));
  assert.equal(C.fechaCdmxAMs('2027-01-10 00:00'), Date.parse('2027-01-10T06:00:00Z'));
  assert.equal(C.fechaCdmxAMs('2026-12-31 20:30'), Date.parse('2027-01-01T02:30:00Z'));
  ['2026-02-30 10:00', '2026-13-01 10:00', '2026-11-20 24:00', '2026-11-20 21:60', '20/11/2026 21:00', '', null, undefined, '2026-11-20', '2001-01-01 10:00'].forEach((x) => assert.equal(C.fechaCdmxAMs(x), null, String(x)));
});

const J17C = [['Tijuana', 'Atlante', '2026-11-20 21:00'], ['Puebla', 'Atlético de San Luis', '2026-11-20 19:00'], ['Juárez', 'Atlas', '2026-11-20 21:00'],
  ['Santos Laguna', 'León', '2026-11-21 17:00'], ['Pachuca', 'Toluca', '2026-11-21 16:50'], ['Pumas UNAM', 'Monterrey', '2026-11-21 19:00'],
  ['Tigres UANL', 'América', '2026-11-21 21:00'], ['Guadalajara', 'Cruz Azul', '2026-11-22 17:07'], ['Querétaro', 'Necaxa', '2026-11-22 19:00']];
const cargaJ17 = () => JSON.stringify(J17C.map((r) => ({ jornada: 17, local: r[0], visitante: r[1], fecha: r[2] })));
const AHORA_C = Date.parse('2026-11-13T18:00:00Z');

test('E2b: Jornada 17 completa → 9 nuevos, sin errores ni avisos, ids y kickoff UTC correctos', () => {
  const r = C.analizarCarga(cargaJ17(), {}, {}, AHORA_C);
  assert.equal(r.errorGlobal, ''); assert.equal(r.resumen.nuevos, 9); assert.equal(r.resumen.errores, 0);
  assert.equal(r.puedeCargar, true); assert.deepEqual(r.avisos, []);
  assert.equal(r.filas[0].id, 'j17_tijuana_atlante');
  assert.deepEqual(r.filas[0].partido, { local: 'Tijuana', visitante: 'Atlante', kickoff: Date.parse('2026-11-21T03:00:00Z'), fase: 'regular', jornada: 17 });
  assert.equal(r.filas[4].partido.kickoff, Date.parse('2026-11-21T22:50:00Z'));
});

test('E2b: errores de formato bloquean y no escriben nada', () => {
  assert.match(C.analizarCarga('no json', {}, {}, AHORA_C).errorGlobal, /JSON válido/);
  assert.match(C.analizarCarga('{}', {}, {}, AHORA_C).errorGlobal, /lista/);
  assert.match(C.analizarCarga('[]', {}, {}, AHORA_C).errorGlobal, /vacía/);
  assert.match(C.analizarCarga(JSON.stringify(new Array(201).fill({})), {}, {}, AHORA_C).errorGlobal, /Máximo/);
  const mala = [{ jornada: 18, local: 'Mazatlán', visitante: 'Tijuana', fecha: '2026-02-30 10:00' }, { jornada: 5, local: 'Tijuana', visitante: 'Tijuana', fecha: '2026-11-20 21:00' }, 7, { jornada: 5, local: 'Toluca', visitante: 'León', fecha: '2026-11-20 21:00', sede: 5 }];
  const r = C.analizarCarga(JSON.stringify(mala), {}, {}, AHORA_C);
  assert.equal(r.puedeCargar, false); assert.equal(r.resumen.errores, 4);
  assert.ok(r.filas[0].errores.length >= 3); assert.match(r.filas[1].errores[0], /mismo equipo/); assert.match(r.filas[3].errores[0], /Sede/);
});

test('E2b: repetidos y equipo duplicado en la misma Jornada son error', () => {
  const dup = [{ jornada: 3, local: 'Tijuana', visitante: 'Atlante', fecha: '2027-01-10 19:00' }, { jornada: 3, local: 'Tijuana', visitante: 'Atlante', fecha: '2027-01-10 19:00' },
    { jornada: 3, local: 'Atlante', visitante: 'Toluca', fecha: '2027-01-10 21:00' }, { jornada: 4, local: 'Atlante', visitante: 'Toluca', fecha: '2027-01-17 21:00' }];
  const r = C.analizarCarga(JSON.stringify(dup), {}, {}, AHORA_C);
  assert.match(r.filas[1].errores[0], /repetido/); assert.match(r.filas[2].errores[0], /ya juega en la Jornada 3/);
  assert.equal(r.filas[3].estado, 'nuevo'); assert.equal(r.puedeCargar, false);
});

test('E2b: existentes — igual, cambia (con aviso) y con resultado bloquea; solo-pasado avisa', () => {
  const prev = C.analizarCarga(cargaJ17(), {}, {}, AHORA_C).filas;
  const ex = {}; prev.forEach((f) => { ex[f.id] = Object.assign({ sede: 'X' }, f.partido); });
  const igual = C.analizarCarga(cargaJ17(), ex, {}, AHORA_C);
  assert.equal(igual.resumen.iguales, 9); assert.equal(igual.puedeCargar, false);
  const carga = JSON.parse(cargaJ17()); carga[0].fecha = '2026-11-20 22:00';
  const cam = C.analizarCarga(JSON.stringify(carga), ex, {}, AHORA_C);
  assert.equal(cam.resumen.cambian, 1); assert.equal(cam.puedeCargar, true); assert.match(cam.filas[0].avisos[0], /Cambia el horario/);
  const cuerpo = C.cuerpoCarga(cam.filas[0], cam.filas[0].antes);
  assert.equal(cuerpo.sede, 'X'); assert.equal(cuerpo.kickoff, Date.parse('2026-11-21T04:00:00Z'));
  const conRes = C.analizarCarga(JSON.stringify(carga), ex, { j17_tijuana_atlante: { gl: 1, gv: 0 } }, AHORA_C);
  assert.equal(conRes.filas[0].estado, 'error'); assert.match(conRes.filas[0].errores[0], /resultado/); assert.equal(conRes.puedeCargar, false);
  const pasada = C.analizarCarga(cargaJ17(), {}, {}, Date.parse('2026-11-21T12:00:00Z'));
  assert.match(pasada.filas[0].avisos.join(), /ya pasó/);
});

test('E2b: aviso de tamaño de Jornada (≠ 9) considerando partidos ya existentes', () => {
  const carga = JSON.parse(cargaJ17()).slice(0, 8);
  const r = C.analizarCarga(JSON.stringify(carga), {}, {}, AHORA_C);
  assert.deepEqual(r.avisos, ['Jornada 17: quedaría con 8 partido(s), se esperan 9.']); assert.equal(r.puedeCargar, true);
  const ex = { j17_queretaro_necaxa: { local: 'Querétaro', visitante: 'Necaxa', kickoff: Date.parse('2026-11-23T01:00:00Z'), fase: 'regular', jornada: 17 } };
  assert.deepEqual(C.analizarCarga(JSON.stringify(carga), ex, {}, AHORA_C).avisos, []);
});

test('E2b: clubDe resuelve alias y la lista tiene 18 clubes únicos', () => {
  assert.equal(C.CLUBES.length, 18); assert.equal(new Set(C.CLUBES.map((c) => c.clave)).size, 18);
  assert.equal(C.clubDe('FC Juárez').nombre, 'Juárez'); assert.equal(C.clubDe('Chivas').nombre, 'Guadalajara'); assert.equal(C.clubDe('Mazatlán'), null);
});

test('E2b: los clubes y alias del cliente coinciden con lib/calendario.js (misma lista en ambos lados)', () => {
  const L = require('../lib/calendario');
  assert.deepEqual(C.CLUBES, L.EQUIPOS);
});

/* ---------- Fase E3a: moderación de nicks ---------- */
test('E3a: tarjetaUsuario y ultimosUsuarios (recientes primero, inválidos fuera, sin correo)', () => {
  assert.deepEqual(C.tarjetaUsuario('u1', { nick: 'Memo', creado: 5, correo: 'x@y.com' }), { uid: 'u1', nick: 'Memo', creado: 5 });
  assert.equal(C.tarjetaUsuario('u1', { nick: '' }), null); assert.equal(C.tarjetaUsuario('', { nick: 'A' }), null); assert.equal(C.tarjetaUsuario('u', null), null);
  assert.equal(C.tarjetaUsuario('u1', { nick: 'Memo' }).creado, null);
  const u = { a: { nick: 'A', creado: 1 }, b: { nick: 'B', creado: 3 }, c: { nick: 'C', creado: 2 }, d: 7, e: { nick: 5 } };
  assert.deepEqual(C.ultimosUsuarios(u, 2).map((x) => x.nick), ['B', 'C']);
  assert.deepEqual(C.ultimosUsuarios(null, 5), []);
  assert.equal(C.queryUsuariosRecientes(20), 'orderBy=%22creado%22&limitToLast=20');
});

test('E3a: planRenombrarAdmin — igual, inválido, ocupado, solo mayúsculas y cambio normal', () => {
  assert.match(C.planRenombrarAdmin('u1', 'Memo', 'Memo', null).error, /mismo/);
  assert.ok(C.planRenombrarAdmin('u1', 'Memo', 'a b', null).error);               // formato
  assert.ok(C.planRenombrarAdmin('u1', 'Memo', 'ab', null).error);                 // corto
  assert.equal(C.planRenombrarAdmin('u1', 'Memo', 'Jugador_01', 'u2').error, 'Ese nick ya está en uso. Elige otro.');
  assert.deepEqual(C.planRenombrarAdmin('u1', 'Memo', 'MEMO', 'u1').pasos, ['actualizar']);   // solo mayúsculas: nicks no cambia
  assert.deepEqual(C.planRenombrarAdmin('u1', 'Memo', 'Jugador_01', null).pasos, ['reclamar', 'actualizar', 'liberar']);
  assert.deepEqual(C.planRenombrarAdmin('u1', 'Memo', 'Jugador_01', 'u1').pasos, ['reclamar', 'actualizar', 'liberar']);
  assert.equal(C.planRenombrarAdmin('u1', 'Memo', '  Jugador_01  ', null).nick, 'Jugador_01');
});

test('E3a: textoErrorAdmin añade el detalle del servidor solo si existe', () => {
  assert.equal(C.textoErrorAdmin({ mensaje: 'Falló (400).', detalle: 'Index not defined' }, 'x'), 'Falló (400). Detalle: Index not defined');
  assert.equal(C.textoErrorAdmin({ mensaje: 'Falló (400).' }, 'x'), 'Falló (400).');
  assert.equal(C.textoErrorAdmin(null, 'por defecto'), 'por defecto');
});

test('E3a: la leyenda del nick avisa de espacios y coincide con la regla real', () => {
  assert.equal(C.leyendaNickCoincide(), true);
  assert.match(C.AYUDA_NICK, /Sin espacios/);
  assert.equal(C.validarNick('Juan Perez') === null, false);   // con espacio: inválido
  assert.equal(C.validarNick('Juan_Perez'), null);
});

/* ---------- Fase E3b: acciones del admin (cola adminAcciones) ---------- */
const AHORA = 1800000000000;
test('E3b: cuerpoAccion trae exactamente tipo, uid, estado y ts (lo que exigen las reglas)', () => {
  assert.deepEqual(C.cuerpoAccion('reset', 'u1', 123), { tipo: 'reset', uid: 'u1', estado: 'pendiente', ts: 123 });
  assert.deepEqual(Object.keys(C.cuerpoAccion('eliminar', 'u1', 5)).sort(), ['estado', 'tipo', 'ts', 'uid']);
});

test('E3b: idAccion es alfanumérico, empieza con a y limpia el sufijo', () => {
  const id = C.idAccion(AHORA, 'k3-9_x!zz12345');
  assert.match(id, /^a[a-z0-9]+$/);
  assert.equal(C.idAccion(1, ''), 'a1');
  assert.notEqual(C.idAccion(AHORA, 'aaa'), C.idAccion(AHORA, 'bbb'));
});

test('E3b: hayAccionPendiente — solo pendientes vigentes del mismo tipo y uid', () => {
  const ac = {
    a1: { tipo: 'reset', uid: 'u1', estado: 'pendiente', ts: AHORA - 1000 },
    a2: { tipo: 'eliminar', uid: 'u2', estado: 'ok', ts: AHORA - 1000 },
    a3: { tipo: 'eliminar', uid: 'u3', estado: 'pendiente', ts: AHORA - 25 * 3600 * 1000 },   // caducada
    a4: { tipo: 'raro', uid: 'u4', estado: 'pendiente', ts: AHORA }
  };
  assert.equal(C.hayAccionPendiente(ac, 'reset', 'u1', AHORA), true);
  assert.equal(C.hayAccionPendiente(ac, 'eliminar', 'u1', AHORA), false);   // otro tipo
  assert.equal(C.hayAccionPendiente(ac, 'eliminar', 'u2', AHORA), false);   // ya resuelta
  assert.equal(C.hayAccionPendiente(ac, 'eliminar', 'u3', AHORA), false);   // caducó: ya no bloquea
  assert.equal(C.hayAccionPendiente(null, 'reset', 'u1', AHORA), false);
});

test('E3b: filasAcciones — recientes primero, inválidas fuera, nick o final del uid, tope n', () => {
  const ac = {
    a1: { tipo: 'reset', uid: 'uidAAAA1111', estado: 'ok', ts: 100 },
    a2: { tipo: 'eliminar', uid: 'uidBBBB2222', estado: 'error', ts: 300, detalle: 'Caducada' },
    a3: { tipo: 'x', uid: 'u', estado: 'ok', ts: 400 },
    a4: { tipo: 'eliminar', uid: 'uidAAAA1111', estado: 'pendiente', ts: 200 }
  };
  const f = C.filasAcciones(ac, { uidAAAA1111: 'Memo' }, 10);
  assert.deepEqual(f.map((x) => x.id), ['a2', 'a4', 'a1']);
  assert.equal(f[0].quien, 'uid …2222');
  assert.equal(f[0].detalle, 'Caducada');
  assert.equal(f[1].quien, 'Memo');
  assert.equal(f[1].estadoEtq, 'En cola');
  assert.equal(f[2].etiqueta, 'Restablecer contraseña');
  assert.equal(C.filasAcciones(ac, {}, 1).length, 1);
  assert.deepEqual(C.filasAcciones(null, null, 5), []);
});

test('E3b: uidsEliminados solo incluye «eliminar» ya hechos', () => {
  const ac = {
    a1: { tipo: 'eliminar', uid: 'u1', estado: 'ok', ts: 1 },
    a2: { tipo: 'eliminar', uid: 'u2', estado: 'pendiente', ts: 2 },
    a3: { tipo: 'eliminar', uid: 'u3', estado: 'error', ts: 3 },
    a4: { tipo: 'reset', uid: 'u4', estado: 'ok', ts: 4 }
  };
  assert.deepEqual(Object.keys(C.uidsEliminados(ac)), ['u1']);
});

test('E3b: puedeEliminarUsuario — nunca la propia cuenta ni un uid vacío', () => {
  assert.equal(C.puedeEliminarUsuario('u1', 'yo'), true);
  assert.equal(C.puedeEliminarUsuario('yo', 'yo'), false);
  assert.equal(C.puedeEliminarUsuario('', 'yo'), false);
});

test('E3b: accionConfirmada — eliminar exige el nick (sin distinguir mayúsculas); reset no', () => {
  assert.equal(C.accionConfirmada('eliminar', 'Memo_10', ''), false);
  assert.equal(C.accionConfirmada('eliminar', 'Memo_10', 'otro'), false);
  assert.equal(C.accionConfirmada('eliminar', 'Memo_10', '  memo_10 '), true);
  assert.equal(C.accionConfirmada('reset', 'Memo_10', ''), true);
});

test('E3b: textos de confirmación nombran al usuario y avisan que eliminar no se deshace', () => {
  assert.match(C.textoConfirmaAccion('eliminar', 'Memo'), /Memo.*No se puede deshacer/);
  assert.match(C.textoConfirmaAccion('reset', 'Memo'), /correo para restablecer/);
  assert.equal(C.etiquetaAccion('eliminar'), 'Eliminar usuario');
  assert.equal(C.etiquetaEstadoAccion('ok'), 'Hecho');
  assert.equal(C.etiquetaEstadoAccion('error'), 'Error');
});

// ----- Fase F: avisos push y refresco -----
test('F: urlBase64ABytes decodifica la clave VAPID pública a 65 bytes (punto sin comprimir)', () => {
  const k = 'BDMox99ySOIr6Sl_kj-bdTAR4GBBBhfMwP62eHWZsaNtbCo3stk7Q6lhugFDj-xmpxrjI_4hrdsFNnWX9pAvjp8';
  const b = C.urlBase64ABytes(k);
  assert.equal(b.length, 65);
  assert.equal(b[0], 4);
  assert.deepEqual(Array.from(b), Array.from(Buffer.from(k, 'base64url')));
});

test('F: el index.html trae la misma clave pública VAPID que se probó (87 caracteres)', () => {
  const m = /VAPID_PUBLIC:\s*'([^']*)'/.exec(html);
  assert.ok(m, 'falta CFG.VAPID_PUBLIC');
  assert.equal(m[1].length, 87);
  assert.ok(m[1].startsWith('B'));
});

test('F: cuerpoSuscripcion solo deja los campos que permiten las reglas de pushSubs', () => {
  const ok = { endpoint: 'https://push.example/x', expirationTime: null, keys: { p256dh: 'a', auth: 'b', extra: 'z' }, otro: 1 };
  assert.deepEqual(C.cuerpoSuscripcion(ok), { endpoint: 'https://push.example/x', keys: { p256dh: 'a', auth: 'b' } });
  assert.deepEqual(C.cuerpoSuscripcion(Object.assign({}, ok, { expirationTime: 1800000000000 })).expirationTime, 1800000000000);
  assert.equal(C.cuerpoSuscripcion(null), null);
  assert.equal(C.cuerpoSuscripcion({ endpoint: 'https://x' }), null);
  assert.equal(C.cuerpoSuscripcion({ endpoint: 'h'.repeat(1001), keys: { p256dh: 'a', auth: 'b' } }), null);
  assert.equal(C.cuerpoSuscripcion({ endpoint: 'https://x', keys: { p256dh: 'a'.repeat(201), auth: 'b' } }), null);
});

test('F: estadoAvisos combina soporte, permiso y suscripción', () => {
  assert.equal(C.estadoAvisos(false, 'default', false), 'nosoportado');
  assert.equal(C.estadoAvisos(true, 'denied', true), 'bloqueado');
  assert.equal(C.estadoAvisos(true, 'granted', true), 'activado');
  assert.equal(C.estadoAvisos(true, 'granted', false), 'desactivado');
  assert.equal(C.estadoAvisos(true, 'default', true), 'desactivado');
});

test('F: hayAccionEnCola solo con pendientes vigentes (no caducadas ni resueltas)', () => {
  const ahora = 1800000000000;
  const a = (estado, ts) => ({ tipo: 'reset', uid: 'u1', estado, ts });
  assert.equal(C.hayAccionEnCola({ x: a('pendiente', ahora - 1000) }, ahora), true);
  assert.equal(C.hayAccionEnCola({ x: a('ok', ahora - 1000) }, ahora), false);
  assert.equal(C.hayAccionEnCola({ x: a('pendiente', ahora - 25 * 3600 * 1000) }, ahora), false);
  assert.equal(C.hayAccionEnCola({}, ahora), false);
  assert.equal(C.hayAccionEnCola(null, ahora), false);
});

test('F: debeRecargar respeta el intervalo mínimo', () => {
  assert.equal(C.debeRecargar(null, 100000, 60000), true);
  assert.equal(C.debeRecargar(100000, 120000, 60000), false);
  assert.equal(C.debeRecargar(100000, 160000, 60000), true);
});

/* ---------- Fase G: borrado de cuenta pedido por el usuario ---------- */
test('G: cuerpoSolicitudBorrado es exactamente {ts: servidor} y la leyenda cita el plazo', () => {
  assert.deepEqual(C.cuerpoSolicitudBorrado(), { ts: { '.sv': 'timestamp' } });
  assert.equal(C.PLAZO_BORRADO_DIAS, 2);
  assert.ok(C.LEYENDA_BORRADO.includes('2 días'));
  assert.ok(C.LEYENDA_BORRADO.includes('pronósticos'));
  assert.ok(C.LEYENDA_BORRADO.includes('tabla general'));
});

test('G: solicitudBorradoTs solo acepta objeto con ts numérico', () => {
  assert.equal(C.solicitudBorradoTs({ ts: 1800000000000 }), 1800000000000);
  assert.equal(C.solicitudBorradoTs({ ts: '1800000000000' }), null);
  assert.equal(C.solicitudBorradoTs({ ts: NaN }), null);
  assert.equal(C.solicitudBorradoTs({}), null);
  assert.equal(C.solicitudBorradoTs(null), null);
  assert.equal(C.solicitudBorradoTs(5), null);
});

test('G: textoAntiguedad en horas y días', () => {
  const t = 1800000000000, H = 3600000;
  assert.equal(C.textoAntiguedad(t, t + 30 * 60000), 'hace menos de 1 h');
  assert.equal(C.textoAntiguedad(t, t + 5 * H), 'hace 5 h');
  assert.equal(C.textoAntiguedad(t, t + 47 * H), 'hace 47 h');
  assert.equal(C.textoAntiguedad(t, t + 72 * H), 'hace 3 d');
  assert.equal(C.textoAntiguedad(t, t - H), 'hace menos de 1 h'); // reloj adelantado
});

test('G: filasSolicitudesBorrado ordena por antigüedad, marca vencidas y tolera basura', () => {
  const ahora = 1800000000000, H = 3600000;
  const sol = {
    uNueva: { ts: ahora - 2 * H },
    uVieja: { ts: ahora - 60 * H },
    uLimite: { ts: ahora - 48 * H },
    uMala: { ts: 'x' },
    uNula: null
  };
  const f = C.filasSolicitudesBorrado(sol, { uVieja: 'Beto', uNueva: '' }, ahora);
  assert.deepEqual(f.map((x) => x.uid), ['uVieja', 'uLimite', 'uNueva']);
  assert.equal(f[0].nick, 'Beto');
  assert.equal(f[0].vencida, true);
  assert.equal(f[1].vencida, false); // exactamente 48 h aún está en plazo
  assert.equal(f[2].nick, 'uid ueva'); // sin nick: final del uid, sin «…» para poder teclearlo al confirmar
  assert.equal(f[2].vencida, false);
  assert.deepEqual(C.filasSolicitudesBorrado(null, null, ahora), []);
  assert.deepEqual(C.filasSolicitudesBorrado({}, {}, ahora), []);
});
