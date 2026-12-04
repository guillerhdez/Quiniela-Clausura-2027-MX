'use strict';
// E2c. Llave de la Liguilla en el servidor (lógica pura, sin red ni base).
// COPIA LITERAL de las funciones del bloque «LOGICA PURA» del index.html: no editar aquí sin cambiar el cliente.
// La paridad se comprueba en tests/liguilla.test.js (con INDEX_HTML).

function partidoValido(p) {
  return !!p && typeof p === 'object' && typeof p.local === 'string' && typeof p.visitante === 'string'
    && typeof p.kickoff === 'number' && isFinite(p.kickoff);
}

// Los partidos de Liguilla viven en /partidos con `ronda` ("Cuartos de Final", "Semifinal", "Final") y equipos
// "Por definir"; el cliente calcula quién juega con la tabla de clubes de la fase regular (decisión rev. 5).
const POR_DEFINIR = 'Por definir';

const LLAVES_CUARTOS = [[1, 8], [2, 7], [3, 6], [4, 5]]; // 1.º v 8.º, 2.º v 7.º, 3.º v 6.º, 4.º v 5.º

// 'cuartos' | 'semifinal' | 'final' | null. Sin acentos ni mayúsculas; "Cuartos de Final" y "Semifinal" no son la Final.
function claveRonda(r) {
  if (typeof r !== 'string') return null;
  const t = r.trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ');
  if (t === 'cuartos de final' || t === 'cuartos') return 'cuartos';
  if (t === 'semifinal') return 'semifinal';
  if (t === 'final') return 'final';
  return null;
}

// Fase regular = tiene `jornada` válida (igual que el servidor). Liguilla = sin Jornada y con `ronda` reconocida.
function esPartidoRegular(p) { return partidoValido(p) && Number.isInteger(p.jornada) && p.jornada > 0; }

function esPartidoLiguilla(p) { return partidoValido(p) && !esPartidoRegular(p) && claveRonda(p.ronda) !== null; }

function cmpId(a, b) {
  const na = Number(a), nb = Number(b);
  if (isFinite(na) && isFinite(nb) && na !== nb) return na - nb;
  return a < b ? -1 : a > b ? 1 : 0;
}

function marcadorValido(r) { return !!r && Number.isInteger(r.gl) && Number.isInteger(r.gv); }

// Tabla de clubes de la fase regular: pts, dif. de goles, goles a favor, goles de visitante, nombre.
// [VERIFICAR] los criterios oficiales de desempate del Clausura 2027 (el Apertura no usa cabeza a cabeza).
function tablaClubes(partidos, resultados) {
  const eq = {};
  const r = resultados || {};
  Object.keys(partidos || {}).sort(cmpId).forEach((id) => {
    const p = partidos[id];
    if (!esPartidoRegular(p)) return;
    [p.local, p.visitante].forEach((n) => { if (!eq[n]) eq[n] = { nombre: n, jj: 0, g: 0, e: 0, pe: 0, gf: 0, gc: 0, gfV: 0, pts: 0 }; });
    if (!marcadorValido(r[id])) return;
    const gl = r[id].gl, gv = r[id].gv, L = eq[p.local], V = eq[p.visitante];
    L.jj++; V.jj++; L.gf += gl; L.gc += gv; V.gf += gv; V.gc += gl; V.gfV += gv;
    if (gl > gv) { L.g++; L.pts += 3; V.pe++; } else if (gl < gv) { V.g++; V.pts += 3; L.pe++; } else { L.e++; L.pts++; V.e++; V.pts++; }
  });
  return Object.keys(eq).map((k) => eq[k]).sort((a, b) =>
    b.pts - a.pts || (b.gf - b.gc) - (a.gf - a.gc) || b.gf - a.gf || b.gfV - a.gfV || (a.nombre < b.nombre ? -1 : a.nombre > b.nombre ? 1 : 0));
}

// La Liguilla solo se arma cuando TODOS los partidos de fase regular tienen resultado.
function regularCompleta(partidos, resultados) {
  const ids = Object.keys(partidos || {}).filter((id) => esPartidoRegular(partidos[id]));
  return ids.length > 0 && ids.every((id) => marcadorValido((resultados || {})[id]));
}

// Ganador por marcador global (sin penales). equipoA = mejor posición (local en la vuelta); equipoB local en la ida.
// Empate global → mejor posición en la tabla de clubes. Devuelve null si falta algún partido.
function ganadorSerie(ida, vuelta, equipoA, equipoB, posPorEquipo) {
  if (!marcadorValido(ida) || !marcadorValido(vuelta)) return null;
  const golesA = ida.gv + vuelta.gl, golesB = ida.gl + vuelta.gv;
  if (golesA > golesB) return equipoA;
  if (golesB > golesA) return equipoB;
  return posPorEquipo[equipoA] < posPorEquipo[equipoB] ? equipoA : equipoB;
}

// Nombres canónicos de ronda y etiquetas `serie` válidas, en orden de casilla.
const NOMBRE_RONDA = { cuartos: 'Cuartos de Final', semifinal: 'Semifinal', final: 'Final' };

const SERIES_RONDA = { cuartos: ['QF1', 'QF2', 'QF3', 'QF4'], semifinal: ['SF1', 'SF2'], final: ['Final'] };

function piernaDeId(id) { const m = /_(ida|vuelta)$/.exec(String(id)); return m ? m[1] : null; }

function idLiguilla(clave, serie, pierna) {
  return clave === 'final' ? 'l_final_' + pierna : 'l_' + clave + '_' + (SERIES_RONDA[clave].indexOf(serie) + 1) + '_' + pierna;
}

function idsDeRonda(partidos, clave) {
  return Object.keys(partidos || {}).filter((id) => esPartidoLiguilla(partidos[id]) && claveRonda(partidos[id].ronda) === clave).sort(cmpId);
}

function todosConSerie(partidos, ids) { return ids.length > 0 && ids.every((id) => typeof partidos[id].serie === 'string' && partidos[id].serie !== ''); }

// ¿La ronda usa las etiquetas canónicas (QF1…, SF1/SF2, Final)? Entonces cada serie ocupa la casilla de su etiqueta.
function rondaPorEtiqueta(partidos, clave) {
  const ids = idsDeRonda(partidos, clave);
  return todosConSerie(partidos, ids) && ids.every((id) => SERIES_RONDA[clave].indexOf(partidos[id].serie) !== -1);
}

// Series de una ronda como {idaId, vueltaId, serie}. Si todos los partidos traen `serie` se agrupa por ella; la pierna sale del
// sufijo del id (_ida / _vuelta) y, sin sufijo, del orden de kickoff/id. Con sufijo, una serie puede tener una sola pierna
// (la otra queda en null). Sin `serie`, se emparejan los ids consecutivos (ida, vuelta) como en el Apertura.
function seriesDeRonda(partidos, clave) {
  const ms = idsDeRonda(partidos, clave);
  if (todosConSerie(partidos, ms)) {
    const g = {};
    ms.forEach((id) => { (g[partidos[id].serie] = g[partidos[id].serie] || []).push(id); });
    return Object.keys(g).sort().map((k) => {
      const ids = g[k].slice().sort((a, b) => partidos[a].kickoff - partidos[b].kickoff || cmpId(a, b));
      if (ids.length === 1) {
        const pi = piernaDeId(ids[0]);
        return pi ? { idaId: pi === 'ida' ? ids[0] : null, vueltaId: pi === 'vuelta' ? ids[0] : null, serie: k } : null;
      }
      if (ids.length !== 2) return null;
      const a = piernaDeId(ids[0]), b = piernaDeId(ids[1]);
      if (a && b) {
        if (a === b) return null;
        return { idaId: a === 'ida' ? ids[0] : ids[1], vueltaId: a === 'ida' ? ids[1] : ids[0], serie: k };
      }
      return { idaId: ids[0], vueltaId: ids[1], serie: k };
    }).filter(Boolean);
  }
  const out = [];
  for (let i = 0; i + 1 < ms.length; i += 2) out.push({ idaId: ms[i], vueltaId: ms[i + 1], serie: null });
  return out;
}

// Series colocadas en sus casillas (null = sin partidos cargados). Con etiquetas canónicas manda la etiqueta, no la posición.
function casillasDeRonda(partidos, clave) {
  const lista = seriesDeRonda(partidos, clave);
  const porEtiqueta = rondaPorEtiqueta(partidos, clave);
  return SERIES_RONDA[clave].map((etq, i) => (porEtiqueta ? lista.find((s) => s.serie === etq) : lista[i]) || null);
}

// Resuelve Cuartos de Final → Semifinal → Final con re-siembra (mejor vs peor posición restante).
// Devuelve { completa, tabla, top8, cuartos, semifinal, final, campeon, equiposPorPartido }.
function resolverLiguilla(partidos, resultados) {
  const r = resultados || {};
  const completa = regularCompleta(partidos, r);
  const tabla = tablaClubes(partidos, r);
  const pos = {}, porPos = {};
  const top8 = completa ? tabla.slice(0, 8).map((t) => t.nombre) : [];
  top8.forEach((n, i) => { pos[n] = i + 1; porPos[i + 1] = n; });
  const eqp = {};
  const poner = (s, A, B, serie) => {
    if (s.idaId) eqp[s.idaId] = { local: B, visitante: A, serie };
    if (s.vueltaId) eqp[s.vueltaId] = { local: A, visitante: B, serie };
  };
  const resolver = (s, A, B) => (s && s.idaId && s.vueltaId && A && B ? ganadorSerie(r[s.idaId], r[s.vueltaId], A, B, pos) : null);

  const sC = casillasDeRonda(partidos, 'cuartos');
  const cuartos = LLAVES_CUARTOS.map((par, i) => {
    const A = porPos[par[0]] || null, B = porPos[par[1]] || null, s = sC[i] || null;
    if (s && A && B) poner(s, A, B, 'QF' + (i + 1));
    return { serie: 'QF' + (i + 1), equipoA: A, equipoB: B, ganador: resolver(s, A, B) };
  });

  let semifinal = [];
  const gQ = cuartos.filter((c) => c.ganador).map((c) => c.ganador).sort((a, b) => pos[a] - pos[b]);
  if (gQ.length === 4) {
    const sS = casillasDeRonda(partidos, 'semifinal');
    semifinal = [[gQ[0], gQ[3]], [gQ[1], gQ[2]]].map((par, i) => {
      const s = sS[i] || null;
      if (s) poner(s, par[0], par[1], 'SF' + (i + 1));
      return { serie: 'SF' + (i + 1), equipoA: par[0], equipoB: par[1], ganador: resolver(s, par[0], par[1]) };
    });
  }

  let final = null;
  const gS = semifinal.filter((x) => x.ganador).map((x) => x.ganador).sort((a, b) => pos[a] - pos[b]);
  if (gS.length === 2) {
    const sF = casillasDeRonda(partidos, 'final')[0];
    if (sF) poner(sF, gS[0], gS[1], 'Final');
    final = { serie: 'Final', equipoA: gS[0], equipoB: gS[1], ganador: resolver(sF, gS[0], gS[1]) };
  }
  return { completa, tabla, top8, cuartos, semifinal, final, campeon: final ? final.ganador : null, equiposPorPartido: eqp };
}

// Equipos de una casilla según la llave actual; null si todavía no se puede calcular.
function equiposDeCasilla(liga, clave, serie, pierna) {
  const x = clave === 'cuartos' ? liga.cuartos.find((c) => c.serie === serie)
    : clave === 'semifinal' ? liga.semifinal.find((c) => c.serie === serie) : liga.final;
  if (!x || !x.equipoA || !x.equipoB) return null;
  return pierna === 'ida' ? { local: x.equipoB, visitante: x.equipoA } : { local: x.equipoA, visitante: x.equipoB };
}

// Otro partido de la base que ya ocupa la misma casilla con un id distinto (evita series duplicadas). null si no hay.
function otroEnCasilla(partidos, id, clave, serie, pierna) {
  const contraria = pierna === 'ida' ? 'vuelta' : 'ida';
  return idsDeRonda(partidos, clave).find((k) => k !== id && partidos[k].serie === serie && piernaDeId(k) !== contraria) || null;
}

// La vuelta debe jugarse después de la ida. Devuelve el mensaje de error o null.
function errorOrdenPiernas(partidos, clave, serie, pierna, kickoff) {
  const o = (partidos || {})[idLiguilla(clave, serie, pierna === 'ida' ? 'vuelta' : 'ida')];
  if (!partidoValido(o)) return null;
  return (pierna === 'ida' ? kickoff < o.kickoff : kickoff > o.kickoff) ? null : 'La vuelta debe ser posterior a la ida.';
}

module.exports = {
  partidoValido, POR_DEFINIR, LLAVES_CUARTOS, claveRonda, esPartidoRegular, esPartidoLiguilla, cmpId, marcadorValido, tablaClubes, regularCompleta, ganadorSerie, NOMBRE_RONDA, SERIES_RONDA, piernaDeId, idLiguilla, idsDeRonda, todosConSerie, rondaPorEtiqueta, seriesDeRonda, casillasDeRonda, resolverLiguilla, equiposDeCasilla, otroEnCasilla, errorOrdenPiernas,
};
