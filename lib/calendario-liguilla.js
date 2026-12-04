'use strict';
// E2c. Sincronización automática de la Liguilla (lógica pura, sin red ni base).
// Reglas aprobadas por Guillermo (3-dic-2026):
//  1. Si TheSportsDB no lista un partido, se carga con la hora de ESPN. Si lo lista y difiere > 15 min: pendiente.
//  2. Los pendientes llevan `base` {ronda, serie, partido} para cargarlos desde el panel con un toque.
//  3. Si los pronósticos de un partido ya cerraron, su hora no se cambia sola: pendiente.
// Un partido con resultado no se toca. La ronda sale del `season.slug` de ESPN (por sufijo) y la serie, de la llave calculada.
const L = require('./liguilla');
const { TOL_HORARIO_MS, HORIZONTE_MS, PASADO_MS, equipoDe, norm, normalizarSdb, normalizarEspn } = require('./calendario');

const CIERRE_MS = 30 * 60 * 1000;
const VENTANA_SDB_MS = 30 * 24 * 3600 * 1000;   // descarta la Liguilla del otro torneo, que comparte temporada y rondas
// Rondas de TheSportsDB vistas en los sondeos: 125 = Cuartos, 150 = Semifinal, 200 = Final. La 175 se consulta sin asignarla.
const RONDAS_SDB = { 125: 'cuartos', 150: 'semifinal', 200: 'final' };
const RONDAS_SDB_CONSULTA = [125, 150, 175, 200];
const SLUG_ESPN = { quarterfinals: 'cuartos', semifinals: 'semifinal', finals: 'final' };

const esObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

function normalizarSdbLiguilla(e) {
  const n = normalizarSdb(e);
  if (!n || !RONDAS_SDB[n.jornada]) return null;
  return { ronda: RONDAS_SDB[n.jornada], local: n.local, visitante: n.visitante, kickoff: n.kickoff, pospuesto: n.pospuesto };
}

// ESPN: season.slug «apertura---semifinals»; nota «1st Leg» / «2nd Leg». El resto del texto de la nota no es confiable.
function normalizarEspnLiguilla(v) {
  const m = /---(quarterfinals|semifinals|finals)$/.exec(String((v && v.season && v.season.slug) || ''));
  const n = m ? normalizarEspn(v) : null;
  if (!n) return null;
  const c = (v.competitions && v.competitions[0]) || {};
  const notas = [].concat(c.notes || [], v.notes || []).map((x) => (x && (x.headline || x.text)) || '').join(' ');
  const ida = /\b1st leg\b/i.test(notas), vuelta = /\b2nd leg\b/i.test(notas);
  const estado = (v.status && v.status.type && v.status.type.name) || (c.status && c.status.type && c.status.type.name) || '';
  return { ronda: SLUG_ESPN[m[1]], pierna: ida !== vuelta ? (ida ? 'ida' : 'vuelta') : null, local: n.local, visitante: n.visitante, kickoff: n.kickoff, programado: estado === 'STATUS_SCHEDULED' };
}

function seriesDeLlave(liga, ronda) {
  const l = ronda === 'cuartos' ? liga.cuartos : ronda === 'semifinal' ? liga.semifinal : liga.final ? [liga.final] : [];
  return l.filter((s) => s.equipoA && s.equipoB);
}

// Ubica una pareja en la llave. → { serie, piernaPorLocalia } | { motivo }
function ubicar(series, ev) {
  const l = equipoDe(ev.local), v = equipoDe(ev.visitante);
  if (!l || !v) return { motivo: 'equipo-desconocido' };
  for (const s of series) {
    const a = equipoDe(s.equipoA), b = equipoDe(s.equipoB);
    if (l === b && v === a) return { serie: s.serie, piernaPorLocalia: 'ida', l, v };
    if (l === a && v === b) return { serie: s.serie, piernaPorLocalia: 'vuelta', l, v };
  }
  return { motivo: 'llave-distinta' };
}

const idCrudo = (ronda, ev) => 'liga_' + ronda + '_' + norm(ev.local).replace(/ /g, '-') + '_' + norm(ev.visitante).replace(/ /g, '-');
const info = (x) => ({ local: x.local, visitante: x.visitante, kickoff: x.kickoff });

// opciones: { ahora, horizonteMs, sdbFallidas: [rondas SDB sin respuesta], espnIncompleto: bool }
// → { cargar, pendientes, cambios, sinCambio, ignorados, conservar: [ids cuyo pendiente no debe limpiarse], etiquetas, omitida }
function decidirLiguilla(sdb, espn, partidos, resultados, opciones) {
  const o = opciones || {};
  const ahora = o.ahora, horizonte = o.horizonteMs || HORIZONTE_MS;
  const fallidas = new Set(o.sdbFallidas || []);
  const ex = esObj(partidos) ? partidos : {}, res = esObj(resultados) ? resultados : {};
  const out = { cargar: {}, pendientes: {}, cambios: [], sinCambio: 0, ignorados: 0, conservar: [], etiquetas: {}, omitida: null };
  const sdbL = (Array.isArray(sdb) ? sdb : []).filter(Boolean), espnL = (Array.isArray(espn) ? espn : []).filter(Boolean);
  if (!L.regularCompleta(ex, res)) { out.omitida = 'fase regular incompleta'; out.ignorados = sdbL.length + espnL.length; return out; }
  const liga = L.resolverLiguilla(ex, res);
  const enVentana = (k) => k >= ahora - PASADO_MS && k <= ahora + horizonte;
  const rondaSdbFallo = (ronda) => Object.keys(RONDAS_SDB).some((n) => RONDAS_SDB[n] === ronda && fallidas.has(Number(n)));
  const conResultado = (id) => res[id] !== undefined && res[id] !== null;

  // 1) ESPN, agrupado por casilla (ronda, serie, pierna).
  const casillas = {};
  const listadasEspn = new Set();
  for (const e of espnL) {
    if (!enVentana(e.kickoff)) { out.ignorados++; continue; }
    const series = seriesDeLlave(liga, e.ronda);
    if (!series.length) { out.ignorados++; continue; }   // la llave de esa ronda aún no se puede calcular
    const u = ubicar(series, e);
    if (u.motivo) {
      if (e.programado) out.pendientes[idCrudo(e.ronda, e)] = { motivo: u.motivo, sdb: null, espn: info(e) };
      else out.ignorados++;
      continue;
    }
    const pierna = e.pierna || u.piernaPorLocalia;
    const id = L.idLiguilla(e.ronda, u.serie, pierna);
    listadasEspn.add(id);
    listadasEspn.add(L.idLiguilla(e.ronda, u.serie, u.piernaPorLocalia));
    if (!e.programado) { out.ignorados++; continue; }   // en juego, terminado o reprogramándose: el calendario no se toca
    (casillas[id] = casillas[id] || []).push({ e, u, pierna, ronda: e.ronda });
  }

  for (const id of Object.keys(casillas)) {
    const { e, u, pierna, ronda } = casillas[id][0];
    if (conResultado(id)) { out.ignorados++; continue; }
    const s = sdbL.filter((x) => x.ronda === ronda && equipoDe(x.local) === u.l && equipoDe(x.visitante) === u.v && Math.abs(x.kickoff - e.kickoff) <= VENTANA_SDB_MS)
      .sort((a, b) => Math.abs(a.kickoff - e.kickoff) - Math.abs(b.kickoff - e.kickoff))[0] || null;
    const previo = esObj(ex[id]) ? ex[id] : null;
    const base = { ronda: L.NOMBRE_RONDA[ronda], serie: u.serie, partido: pierna };
    const pendiente = (motivo) => { out.pendientes[id] = { motivo, sdb: s ? info(s) : null, espn: info(e), base }; };
    const cuerpo = (kickoff) => ({ local: L.POR_DEFINIR, visitante: L.POR_DEFINIR, kickoff, fase: 'liguilla', ronda: L.NOMBRE_RONDA[ronda], serie: u.serie });
    // Ya cargado en su casilla con la hora de alguna fuente (p. ej. resuelto a mano): no se vuelve a marcar.
    const resuelto = !!previo && previo.serie === u.serie && L.claveRonda(previo.ronda) === ronda
      && (previo.kickoff === e.kickoff || (!!s && previo.kickoff === s.kickoff));
    const dudaPierna = casillas[id].length > 1 || !e.pierna;
    const dudaLocalia = !!e.pierna && e.pierna !== u.piernaPorLocalia;
    const difieren = !!s && (s.pospuesto || Math.abs(s.kickoff - e.kickoff) > TOL_HORARIO_MS);
    if (resuelto && (dudaPierna || dudaLocalia || difieren)) { out.sinCambio++; continue; }
    if (dudaLocalia) { pendiente('localia-distinta'); continue; }
    if (dudaPierna) { pendiente('pierna-dudosa'); continue; }
    // Sin respuesta de TheSportsDB no se sabe si lo lista: la hora de ESPN sola no basta en esta corrida.
    if (!s && rondaSdbFallo(ronda)) { if (resuelto) out.sinCambio++; else { out.ignorados++; out.conservar.push(id); } continue; }
    const kickoff = s ? Math.min(s.kickoff, e.kickoff) : e.kickoff;
    const otro = L.otroEnCasilla(ex, id, ronda, u.serie, pierna);
    if (otro) { if (ex[otro].kickoff === kickoff) out.sinCambio++; else pendiente('pierna-dudosa'); continue; }
    const nuevo = cuerpo(kickoff);
    const igual = !!previo && ['local', 'visitante', 'kickoff', 'fase', 'ronda', 'serie'].every((k) => previo[k] === nuevo[k]) && previo.jornada === undefined;
    if (igual) { out.sinCambio++; continue; }
    if (previo && previo.kickoff !== kickoff && ahora >= previo.kickoff - CIERRE_MS) { pendiente('predicciones-cerradas'); continue; }
    if (difieren) { pendiente('horario-distinto'); continue; }
    const completo = Object.assign({}, previo || {}, nuevo);   // conserva campos extra (p. ej. sede)
    delete completo.jornada;
    out.cargar[id] = completo;
    out.etiquetas[id] = L.NOMBRE_RONDA[ronda] + ' ' + u.serie + ' ' + pierna + ' · ' + e.local + ' vs ' + e.visitante;
    if (previo) out.cambios.push(id);
  }

  // 2) Lo que solo lista TheSportsDB: nunca se carga solo.
  for (const s of sdbL) {
    if (s.pospuesto || !enVentana(s.kickoff)) { out.ignorados++; continue; }
    const series = seriesDeLlave(liga, s.ronda);
    if (!series.length) { out.ignorados++; continue; }
    const u = ubicar(series, s);
    if (u.motivo) {
      const rid = idCrudo(s.ronda, s);
      if (out.pendientes[rid]) out.pendientes[rid].sdb = info(s);
      else if (o.espnIncompleto) out.conservar.push(rid);
      else out.pendientes[rid] = { motivo: u.motivo, sdb: info(s), espn: null };
      continue;
    }
    const id = L.idLiguilla(s.ronda, u.serie, u.piernaPorLocalia);
    if (listadasEspn.has(id)) continue;
    if (conResultado(id)) { out.ignorados++; continue; }
    if (esObj(ex[id]) && ex[id].kickoff === s.kickoff) { out.sinCambio++; continue; }
    if (o.espnIncompleto) { out.ignorados++; out.conservar.push(id); continue; }
    out.pendientes[id] = { motivo: 'solo-thesportsdb', sdb: info(s), espn: null, base: { ronda: L.NOMBRE_RONDA[s.ronda], serie: u.serie, partido: u.piernaPorLocalia } };
  }

  // 3) La vuelta debe quedar después de la ida (contando lo que se carga en esta misma corrida).
  const junto = Object.assign({}, ex, out.cargar);
  const malas = Object.keys(out.cargar).filter((id) => L.errorOrdenPiernas(junto, L.claveRonda(out.cargar[id].ronda), out.cargar[id].serie, L.piernaDeId(id), out.cargar[id].kickoff));
  for (const id of malas) {
    const { e, pierna, ronda, u } = casillas[id][0];
    out.pendientes[id] = { motivo: 'pierna-dudosa', sdb: null, espn: info(e), base: { ronda: L.NOMBRE_RONDA[ronda], serie: u.serie, partido: pierna } };
    delete out.cargar[id]; delete out.etiquetas[id];
    out.cambios = out.cambios.filter((x) => x !== id);
  }
  return out;
}

// ¿Se puede borrar un pendiente que ya no aparece en esta corrida?
function pendientesResueltos(pendActuales, regular, liguilla, partidos, sinFallos) {
  const todos = Object.assign({}, regular.pendientes, liguilla.pendientes);
  const cargados = Object.assign({}, regular.cargar, liguilla.cargar);
  const conservar = new Set(liguilla.conservar || []);
  return Object.keys(pendActuales || {}).filter((id) => !todos[id] && !conservar.has(id)
    && (!!cargados[id] || !!(partidos || {})[id] || (id.startsWith('liga_') && sinFallos && !liguilla.omitida)));
}

module.exports = { RONDAS_SDB, RONDAS_SDB_CONSULTA, normalizarSdbLiguilla, normalizarEspnLiguilla, decidirLiguilla, pendientesResueltos };
