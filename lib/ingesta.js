'use strict';
// Lógica pura de la ingesta automática de resultados (sin red ni Firebase). Jornadas y Liguilla (E2d).
// Regla (opción A): un resultado se publica solo si TheSportsDB y ESPN coinciden en el marcador
// y ESPN marca el partido como terminado. Cualquier otra cosa → pendiente (nunca una sola fuente).

const { claveRonda, piernaDeId, resolverLiguilla } = require('./liguilla');
const { RONDAS_SDB } = require('./calendario-liguilla');

// En TheSportsDB el Apertura y el Clausura comparten temporada y códigos de ronda: en Liguilla también se exige la fecha.
const TOL_FECHA_SDB_MS = 3 * 24 * 3600 * 1000;
const ESTADO_90_MIN = 'STATUS_FULL_TIME';   // estado de ESPN cuando el partido termina en tiempo regular

const MARGEN_FIN_MS = 125 * 60 * 1000;      // kickoff + 125 min: antes de eso no se consulta
const MARGEN_ALERTA_MS = 6 * 3600 * 1000;   // kickoff + 6 h sin resultado ni coincidencia → pendiente visible
const TOL_FECHA_MS = 24 * 3600 * 1000;      // ESPN: el partido debe caer a ±24 h del kickoff

const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ');
const STOP = new Set(['cd', 'fc', 'club', 'de', 'del', 'la', 'el', 'cf', 'ac']);
const tokens = (s) => norm(s).split(/\s+/).filter((t) => t.length >= 3 && !STOP.has(t));
// Mismo equipo si comparten al menos un token distintivo.
function mismo(a, b) { const tb = new Set(tokens(b)); return tokens(a).some((t) => tb.has(t)); }

const esObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const entero = (v) => { if (v === null || v === undefined || v === '') return null; const n = Number(v); return Number.isInteger(n) && n >= 0 ? n : null; };
const PORDEFINIR = /por definir/i;

// Partidos de Jornada o de Liguilla, ya pasado su margen, sin resultado y con equipos definidos.
// En Liguilla la base guarda «Por definir»: los equipos se calculan con la llave, igual que en el cliente.
function partidosPorIngerir(partidos, resultados, ahora) {
  const res = esObj(resultados) ? resultados : {};
  const out = [];
  if (!esObj(partidos)) return out;
  const llave = resolverLiguilla(partidos, res).equiposPorPartido;
  for (const id of Object.keys(partidos)) {
    const p = partidos[id];
    if (!esObj(p) || res[id] !== undefined && res[id] !== null) continue;   // un resultado existente (manual) nunca se pisa
    const liguilla = !Number.isInteger(p.jornada) && claveRonda(p.ronda) !== null;
    if (!liguilla && (!Number.isInteger(p.jornada) || p.ronda)) continue;
    if (!Number.isFinite(p.kickoff) || ahora < p.kickoff + MARGEN_FIN_MS) continue;
    const eq = liguilla ? llave[id] : p;
    if (!eq || !eq.local || !eq.visitante || PORDEFINIR.test(eq.local) || PORDEFINIR.test(eq.visitante)) continue;
    out.push({ id, ...p, local: eq.local, visitante: eq.visitante });
  }
  return out.sort((a, b) => a.kickoff - b.kickoff || (a.id < b.id ? -1 : 1));
}

// Código de ronda de TheSportsDB: la Jornada, o 125 / 150 / 200 en Liguilla.
function rondaSdb(p) {
  if (Number.isInteger(p.jornada)) return p.jornada;
  const clave = claveRonda(p.ronda);
  return Number(Object.keys(RONDAS_SDB).find((n) => RONDAS_SDB[n] === clave));
}

// strTimestamp viene en UTC sin zona.
function cercaDe(x, kickoff) {
  const ts = String(x.strTimestamp || '');
  const t = Date.parse(ts + (/[zZ]|[+-]\d\d:?\d\d$/.test(ts) ? '' : 'Z'));
  return Math.abs(t - kickoff) <= TOL_FECHA_SDB_MS;                        // sin fecha (NaN) no empareja
}

// Evento de TheSportsDB: { strHomeTeam, strAwayTeam, intHomeScore, intAwayScore, strTimestamp }
function buscarSdb(p, eventosSdb) {
  const e = (eventosSdb || []).find((x) => mismo(x.strHomeTeam, p.local) && mismo(x.strAwayTeam, p.visitante)
    && (Number.isInteger(p.jornada) || cercaDe(x, p.kickoff)));
  if (!e) return null;
  const gl = entero(e.intHomeScore), gv = entero(e.intAwayScore);
  return { gl, gv, completo: gl !== null && gv !== null };
}
// Evento de ESPN normalizado: { fecha(ISO), local, visita, gl, gv, terminado, estado }
function buscarEspn(p, eventosEspn) {
  const e = (eventosEspn || []).find((x) => mismo(x.local, p.local) && mismo(x.visita, p.visitante)
    && Math.abs(Date.parse(x.fecha) - p.kickoff) <= TOL_FECHA_MS);
  if (!e) return null;
  const gl = entero(e.gl), gv = entero(e.gv);
  return { gl, gv, completo: gl !== null && gv !== null, terminado: !!e.terminado, estado: e.estado || '' };
}

// → { estado: 'publicar', gl, gv } | { estado: 'espera' } | { estado: 'pendiente', motivo, sdb, espn }
function decidir(p, eventosSdb, eventosEspn, ahora) {
  const s = buscarSdb(p, eventosSdb), e = buscarEspn(p, eventosEspn);
  // Regla: los pronósticos valen a 90 minutos. En Liguilla, si ESPN da el partido por terminado con otro estado que no sea
  // tiempo regular (tiempos extra, penales), no se publica ni se ofrece marcador: se captura a mano.
  const liguilla = !Number.isInteger(p.jornada);
  if (liguilla && e && e.terminado && e.estado !== ESTADO_90_MIN) {
    return { estado: 'pendiente', motivo: 'revisar-90-minutos', sdb: null, espn: null };
  }
  // En la vuelta de la Final puede haber tiempos extra: sin ESPN que confirme los 90 minutos no se ofrece el de TheSportsDB.
  const dudaExtra = claveRonda(p.ronda) === 'final' && piernaDeId(p.id) === 'vuelta';
  const espn = e && e.completo && e.terminado ? { gl: e.gl, gv: e.gv } : null;
  const sdb = s && s.completo && !(dudaExtra && !espn) ? { gl: s.gl, gv: s.gv } : null;
  if (sdb && espn) {
    if (sdb.gl === espn.gl && sdb.gv === espn.gv) return { estado: 'publicar', gl: sdb.gl, gv: sdb.gv };
    return { estado: 'pendiente', motivo: 'discrepancia', sdb, espn };
  }
  // Una sola fuente (o ninguna): se espera; si pasa el margen de alerta, queda visible como pendiente.
  if (ahora >= p.kickoff + MARGEN_ALERTA_MS) {
    const motivo = !s && !e ? 'sin-contraparte' : sdb && !espn ? 'solo-thesportsdb' : espn && !sdb ? 'solo-espn' : 'sin-marcador-final';
    return { estado: 'pendiente', motivo, sdb, espn };
  }
  return { estado: 'espera' };
}

// Texto comparable sin depender del orden de las claves (la base puede devolverlas en otro orden).
const firma = (v) => JSON.stringify(esObj(v) ? Object.keys(v).sort().map((k) => [k, v[k]]) : v || null);

// Compara los pendientes que decide esta corrida contra los que ya existen en la base.
// Solo se escribe (y se avisa) si el pendiente es nuevo o cambió de motivo/marcadores; así no se reescribe `hora`
// ni se vuelve a avisar en cada corrida del cron mientras Guillermo no lo resuelva.
// decisiones: { pid: { motivo, sdb, espn } } → { escribir: { pid: {…, hora} }, nuevos: [pid] }
function planPendientes(existentes, decisiones, ahora) {
  const ex = esObj(existentes) ? existentes : {};
  const escribir = {}, nuevos = [];
  for (const pid of Object.keys(decisiones || {})) {
    const d = decisiones[pid], e = ex[pid];
    const igual = esObj(e) && e.motivo === d.motivo && firma(e.sdb) === firma(d.sdb) && firma(e.espn) === firma(d.espn) && firma(e.base) === firma(d.base);
    if (igual) continue;
    escribir[pid] = { motivo: d.motivo, sdb: d.sdb || null, espn: d.espn || null, hora: ahora };
    if (d.base) escribir[pid].base = d.base;
    nuevos.push(pid);
  }
  return { escribir, nuevos };
}

module.exports = { planPendientes, MARGEN_FIN_MS, MARGEN_ALERTA_MS, norm, mismo, partidosPorIngerir, rondaSdb, buscarSdb, buscarEspn, decidir };
