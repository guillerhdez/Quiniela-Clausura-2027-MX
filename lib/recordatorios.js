'use strict';
// Lógica pura de los avisos push (Fase F). Sin red ni base: recibe datos y devuelve qué enviar.
// Reglas (aprobadas por Guillermo, 17-nov-2026; la Liguilla se agregó el mismo día, ver más abajo):
//  - Un recordatorio por Jornada, a todos los usuarios con suscripción, MARGEN_AVISO_MS antes del primer
//    partido de la Jornada (el cierre de pronósticos es 30 min antes de cada partido, así que el aviso llega
//    cuando aún se puede pronosticar toda la Jornada). Se envía una sola vez (notificado/j{N}).
//  - Aviso al admin cuando hay algo nuevo o cambiado en pendientes / pendientesPartidos.
const MARGEN_AVISO_MS = 2 * 3600 * 1000;   // aviso 2 h antes del primer partido
const CIERRE_MS = 30 * 60 * 1000;          // los pronósticos cierran 30 min antes del kickoff
const CDMX_MS = -6 * 3600 * 1000;          // UTC-6 fijo, sin horario de verano

// Hora «HH:MM» de CDMX para un instante en ms UTC.
function horaCdmx(ms) {
  const d = new Date(Number(ms) + CDMX_MS);
  const p = (n) => String(n).padStart(2, '0');
  return p(d.getUTCHours()) + ':' + p(d.getUTCMinutes());
}

// Día de la semana y fecha corta de CDMX, p. ej. «sáb 21».
function diaCdmx(ms) {
  const d = new Date(Number(ms) + CDMX_MS);
  const dias = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
  return dias[d.getUTCDay()] + ' ' + d.getUTCDate();
}

// Primer kickoff de cada Jornada regular: { [jornada]: kickoffMs }. Ignora la Liguilla (sin `jornada`) y datos malos.
function primerosPorJornada(partidos) {
  const out = {};
  for (const p of Object.values(partidos || {})) {
    if (!p || !Number.isInteger(p.jornada) || p.jornada < 1) continue;
    if (!Number.isFinite(p.kickoff) || p.kickoff <= 0) continue;
    if (out[p.jornada] === undefined || p.kickoff < out[p.jornada]) out[p.jornada] = p.kickoff;
  }
  return out;
}

// Mensaje de recordatorio de una Jornada.
function mensajeJornada(jornada, primerKickoff) {
  const cierre = primerKickoff - CIERRE_MS;
  return {
    titulo: 'Jornada ' + jornada + ': ¡haz tus pronósticos!',
    cuerpo: 'El primer partido cierra el ' + diaCdmx(cierre) + ' a las ' + horaCdmx(cierre) + ' (hora CDMX).',
    url: './',
    tag: 'jornada-' + jornada,
  };
}

// Jornadas a avisar ahora: ya entró la ventana (kickoff − margen ≤ ahora), todavía no cierra el primer partido
// (ahora < kickoff − 30 min) y no se avisó antes. Una sola por corrida, la más próxima.
function jornadasPorAvisar(partidos, notificado, ahora, margen) {
  const m = Number.isFinite(margen) ? margen : MARGEN_AVISO_MS;
  const hechos = notificado || {};
  const lista = [];
  const prim = primerosPorJornada(partidos);
  for (const j of Object.keys(prim)) {
    const k = prim[j];
    if (hechos['j' + j]) continue;
    if (ahora >= k - m && ahora < k - CIERRE_MS) lista.push({ jornada: Number(j), kickoff: k });
  }
  lista.sort((a, b) => a.kickoff - b.kickoff);
  return lista.slice(0, 1);
}

// ---- Liguilla (rev. 17, aprobado por Guillermo el 17-nov-2026) ----
// Un aviso por cada día (fecha CDMX) con partidos de ida o de vuelta de cada ronda, MARGEN_AVISO_MS antes del primer
// partido de ese día (cambio aprobado por Guillermo, 3-dic-2026: antes era uno por etapa y la otra llave quedaba sin aviso).
// Solo se avisa cuando la ronda anterior ya tiene todos sus resultados (así los equipos ya están definidos):
// Cuartos de Final exige la fase regular completa; Semifinal, los Cuartos; Final, la Semifinal.
const RONDAS = [
  { clave: 'cuartos', nombre: 'Cuartos de Final' },
  { clave: 'semifinal', nombre: 'Semifinal' },
  { clave: 'final', nombre: 'Final' },
];

function claveRonda(r) {
  if (typeof r !== 'string') return null;
  const t = r.trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ');
  if (t === 'cuartos de final' || t === 'cuartos') return 'cuartos';
  if (t === 'semifinal') return 'semifinal';
  if (t === 'final') return 'final';
  return null;
}

const conKickoff = (p) => !!p && typeof p === 'object' && Number.isFinite(p.kickoff) && p.kickoff > 0;
const esRegular = (p) => conKickoff(p) && Number.isInteger(p.jornada) && p.jornada > 0;
const esLiguilla = (p) => conKickoff(p) && !esRegular(p) && claveRonda(p.ronda) !== null;
const hayResultado = (r) => !!r && Number.isInteger(r.gl) && Number.isInteger(r.gv);

function cmpId(a, b) {
  const na = Number(a), nb = Number(b);
  if (isFinite(na) && isFinite(nb) && na !== nb) return na - nb;
  return a < b ? -1 : a > b ? 1 : 0;
}

function regularCompleta(partidos, resultados) {
  const ids = Object.keys(partidos || {}).filter((id) => esRegular(partidos[id]));
  return ids.length > 0 && ids.every((id) => hayResultado((resultados || {})[id]));
}

// Ids de los partidos de una ronda, ordenados.
function idsDeRonda(partidos, clave) {
  return Object.keys(partidos || {}).filter((id) => esLiguilla(partidos[id]) && claveRonda(partidos[id].ronda) === clave).sort(cmpId);
}

// Con ids canónicos (_ida / _vuelta) una ronda puede estar cargada a medias: exige además todos sus partidos.
const PARTIDOS_POR_RONDA = { cuartos: 8, semifinal: 4, final: 2 };
function rondaCompleta(partidos, resultados, clave) {
  const ids = idsDeRonda(partidos, clave);
  if (ids.some(piernaDeId) && ids.length < PARTIDOS_POR_RONDA[clave]) return false;
  return ids.length > 0 && ids.every((id) => hayResultado((resultados || {})[id]));
}

const piernaDeId = (id) => { const m = /_(ida|vuelta)$/.exec(String(id)); return m ? m[1] : null; };

// Parejas {ida, vuelta} de una ronda: por el campo `serie` si TODOS los partidos lo traen; si no, ids consecutivos.
// En cada pareja la ida es el partido con kickoff más temprano.
function seriesDeRonda(partidos, clave) {
  const ids = idsDeRonda(partidos, clave);
  const pares = [];
  const todosConSerie = ids.length > 0 && ids.every((id) => typeof partidos[id].serie === 'string' && partidos[id].serie);
  if (todosConSerie) {
    const g = {};
    ids.forEach((id) => { (g[partidos[id].serie] = g[partidos[id].serie] || []).push(id); });
    // Con sufijo _ida / _vuelta, una serie puede tener cargada una sola pierna (E2c: cada partido se carga en cuanto aparece).
    Object.keys(g).sort().forEach((k) => { if (g[k].length === 2 || (g[k].length === 1 && piernaDeId(g[k][0]))) pares.push(g[k]); });
  } else {
    for (let i = 0; i + 1 < ids.length; i += 2) pares.push([ids[i], ids[i + 1]]);
  }
  return pares.map((par) => {
    const o = par.slice().sort((x, y) => partidos[x].kickoff - partidos[y].kickoff || cmpId(x, y));
    if (o.length === 1) return piernaDeId(o[0]) === 'ida' ? { ida: o[0], vuelta: null } : { ida: null, vuelta: o[0] };
    if (piernaDeId(o[0]) === 'vuelta' && piernaDeId(o[1]) === 'ida') o.reverse();   // el sufijo manda sobre el horario
    return { ida: o[0], vuelta: o[1] };
  });
}

// Fecha AAAAMMDD de CDMX para un instante en ms UTC.
function fechaCdmx(ms) {
  return new Date(Number(ms) + CDMX_MS).toISOString().slice(0, 10).replace(/-/g, '');
}

// Avisos posibles de la Liguilla: [{ clave, nombre, etapa: 'ida'|'vuelta', fecha, kickoff, marca }], uno por día con partidos.
// `kickoff` = primer partido de ese día; `marca` = clave de `notificado` (p. ej. «l_semifinal_ida_20261203»).
function etapasLiguilla(partidos, resultados) {
  const out = [];
  RONDAS.forEach((r, i) => {
    const previaLista = i === 0 ? regularCompleta(partidos, resultados) : rondaCompleta(partidos, resultados, RONDAS[i - 1].clave);
    if (!previaLista) return;
    const series = seriesDeRonda(partidos, r.clave);
    if (!series.length) return;
    ['ida', 'vuelta'].forEach((etapa) => {
      const dias = {};
      series.forEach((s) => {
        if (!s[etapa]) return;
        const k = partidos[s[etapa]].kickoff;
        const f = fechaCdmx(k);
        if (dias[f] === undefined || k < dias[f]) dias[f] = k;
      });
      Object.keys(dias).sort().forEach((f) => out.push({
        clave: r.clave, nombre: r.nombre, etapa, fecha: f, kickoff: dias[f], marca: 'l_' + r.clave + '_' + etapa + '_' + f,
      }));
    });
  });
  return out;
}

function mensajeEtapa(nombre, etapa, primerKickoff, clave) {
  const cierre = primerKickoff - CIERRE_MS;
  return {
    titulo: nombre + ' · ' + (etapa === 'ida' ? 'Ida' : 'Vuelta') + ': ¡haz tus pronósticos!',
    cuerpo: 'El primer partido del día cierra el ' + diaCdmx(cierre) + ' a las ' + horaCdmx(cierre) + ' (hora CDMX).',
    url: './',
    tag: 'liguilla-' + clave + '-' + etapa + '-' + fechaCdmx(primerKickoff),   // por día: un aviso no reemplaza al del día anterior
  };
}

// Etapas a avisar ahora: ventana abierta (kickoff − margen ≤ ahora < kickoff − 30 min) y aún sin avisar.
function etapasPorAvisar(partidos, resultados, notificado, ahora, margen) {
  const m = Number.isFinite(margen) ? margen : MARGEN_AVISO_MS;
  const hechos = notificado || {};
  return etapasLiguilla(partidos, resultados)
    .filter((e) => !hechos[e.marca] && ahora >= e.kickoff - m && ahora < e.kickoff - CIERRE_MS)
    .sort((a, b) => a.kickoff - b.kickoff);
}

// El aviso de recordatorio de esta corrida (como mucho uno: el de kickoff más próximo), Jornada o Liguilla.
// Devuelve null o { marca, mensaje, kickoff, etiqueta }.
function proximoAviso(partidos, resultados, notificado, ahora, margen) {
  const lista = [];
  jornadasPorAvisar(partidos, notificado, ahora, margen).forEach((a) => lista.push({
    marca: 'j' + a.jornada, kickoff: a.kickoff, etiqueta: 'Jornada ' + a.jornada, mensaje: mensajeJornada(a.jornada, a.kickoff),
  }));
  etapasPorAvisar(partidos, resultados, notificado, ahora, margen).forEach((e) => lista.push({
    marca: e.marca, kickoff: e.kickoff, etiqueta: e.nombre + ' ' + e.etapa, mensaje: mensajeEtapa(e.nombre, e.etapa, e.kickoff, e.clave),
  }));
  lista.sort((a, b) => a.kickoff - b.kickoff);
  return lista[0] || null;
}

// Clave segura para Firebase (sin . $ # [ ] /) a partir de un id.
function claveSegura(id) {
  return String(id).replace(/[.$#\[\]\/]/g, '_').slice(0, 100);
}

// Huella corta y estable del contenido de un pendiente: si cambia, se vuelve a avisar.
function huellaPendiente(v) {
  const s = JSON.stringify(v == null ? null : v);
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

// Pendientes nuevos o cambiados respecto de lo ya avisado (notificado/admin/{tipo}_{id} = huella).
// tipos: { resultados: pendientes, calendario: pendientesPartidos, solicitudes: solicitudesBorrado (borrado de cuenta pedido por el usuario) }
function pendientesPorAvisar(pendientes, pendientesPartidos, yaAvisado, solicitudes) {
  const hechos = yaAvisado || {};
  const nuevos = [];
  const vistos = {};
  const recorre = (nodo, tipo) => {
    for (const [id, v] of Object.entries(nodo || {})) {
      const clave = tipo + '_' + claveSegura(id);
      const h = huellaPendiente(v);
      vistos[clave] = h;
      if (hechos[clave] !== h) nuevos.push({ clave, tipo, huella: h });
    }
  };
  recorre(pendientes, 'res');
  recorre(pendientesPartidos, 'cal');
  recorre(solicitudes, 'sol');
  return { nuevos, vistos };
}

function mensajeAdmin(nuevos) {
  const res = nuevos.filter((n) => n.tipo === 'res').length;
  const cal = nuevos.filter((n) => n.tipo === 'cal').length;
  const sol = nuevos.filter((n) => n.tipo === 'sol').length;
  const partes = [];
  if (res) partes.push(res + (res === 1 ? ' resultado' : ' resultados'));
  if (cal) partes.push(cal + (cal === 1 ? ' partido del calendario' : ' partidos del calendario'));
  if (sol) partes.push(sol + (sol === 1 ? ' solicitud de eliminación de cuenta' : ' solicitudes de eliminación de cuenta'));
  const unidas = partes.length > 2 ? partes.slice(0, -1).join(', ') + ' y ' + partes[partes.length - 1] : partes.join(' y ');
  return {
    titulo: 'Quiniela: pendientes por revisar',
    cuerpo: unidas + (partes.length ? ' por revisar en Admin.' : ''),
    url: './',
    tag: 'admin-pendientes',
  };
}

// ¿La suscripción guardada tiene la forma mínima que exige web-push?
function suscripcionValida(s) {
  return !!(s && typeof s.endpoint === 'string' && /^https:\/\//.test(s.endpoint) && s.endpoint.length <= 1000
    && s.keys && typeof s.keys.p256dh === 'string' && typeof s.keys.auth === 'string');
}

// Códigos HTTP del servicio push que indican suscripción muerta (se borra de pushSubs).
function esSuscripcionMuerta(statusCode) {
  return statusCode === 404 || statusCode === 410;
}

module.exports = {
  MARGEN_AVISO_MS, CIERRE_MS, horaCdmx, diaCdmx, primerosPorJornada, mensajeJornada, jornadasPorAvisar,
  claveSegura, huellaPendiente, pendientesPorAvisar, mensajeAdmin, suscripcionValida, esSuscripcionMuerta,
  fechaCdmx, claveRonda, regularCompleta, rondaCompleta, seriesDeRonda, etapasLiguilla, mensajeEtapa, etapasPorAvisar, proximoAviso,
};
