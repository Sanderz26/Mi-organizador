// Tabla de materiales: Aries busca aquí antes de recomendar, en vez de responder de memoria
import base from './data/materiales.json';
import { USES } from './data/usos.js';
import { norm } from './util.js';
import { state, commit } from './store.js';
import { httpRequest } from './platform.js';

const NEWS_URL = 'https://raw.githubusercontent.com/Sanderz26/Mi-organizador/main/docs/materiales/novedades.json';
const LEVEL = { alta: 3, media: 2, baja: 1 };
export const SOURCES = base.fuentes;
export const confOf = (r) => (r.s === 'nuevo' ? 'nuevo' : SOURCES[r.s]?.[3] || 'media');
const mine = () => (state.settings.matAdded || []).map((x) => ({ n: x.nombre, c: x.categoria || 'nuevo', s: 'nuevo', w: x.url, u: x.para_que, d: x.densidad, Su: x.resistencia, T: x.temp_max, E: x.modulo }));
export const allMaterials = () => [...mine(), ...base.materiales];

// Palabras de Roa → palabras de las tablas (muchas están en inglés)
const SYN = { acero: 'acero|steel|aisi', inoxidable: 'stainless|inox|aisi 3|aisi 4', aluminio: 'alumin', cobre: 'copper|cobre', laton: 'brass|laton', bronce: 'bronze|bronce', hierro: 'fundicion|iron|gjl|gjs', fundicion: 'fundicion|iron|gjl|gjs', titanio: 'titan', niquel: 'nickel|niquel|inconel', magnesio: 'magnes', carbono: 'carbon', kevlar: 'kevlar|aramid', nylon: 'nylon|poliamida|pa6|pa12', acrilico: 'pmma|acryl', policarbonato: 'policarbonato|pc', silicona: 'silicon', corcho: 'cork|corcho', espuma: 'foam|espuma', vidrio: 'glass|vidrio', caucho: 'rubber|caucho', madera: 'madera', triplex: 'triplex', teca: 'teca|teak', concreto: 'concret', cemento: 'concret' };
const STOP = new Set('para que cual como una uno los las del con por mas material materiales mejor bueno buena adecuado seria podria puedo usar pieza esa ese eso esta este quiero hacer fabricar tiene cuanto resistencia densidad recomienda dime dame algo sobre entonces'.split(' '));
const words = (t) => norm(t).split(/[^a-z0-9]+/).filter((w) => w && !STOP.has(w) && (w.length > 2 || /\d/.test(w)));
const hay = new WeakMap();
const text = (r) => { if (!hay.has(r)) hay.set(r, norm(`${r.n} ${r.a || ''} ${r.c}`)); return hay.get(r); };
const hi = (v) => (Array.isArray(v) ? v[1] : v), lo = (v) => (Array.isArray(v) ? v[0] : v);

/** Busca por nombre, familia y límites. Primero lo que mejor coincide y tiene mejor fuente */
export function findMaterials({ q = '', categoria = '', resistencia_min, densidad_max, temperatura_min, orden = '', todo = false } = {}, max = 8) {
  const w = words(q), cat = norm(categoria);
  let l = allMaterials().map((r) => {
    const t = text(r);
    let sc = 0, n = 0;
    for (const x of w) { const re = SYN[x]; if (re ? new RegExp(re).test(t) : /\d/.test(x) ? new RegExp(`(^|[^0-9])${x}([^0-9]|$)`).test(t) : t.includes(x)) { sc += /\d/.test(x) ? 4 : 1; n++; } }
    return { r, sc, n };
  }).filter((x) => !w.length || (todo ? x.n === w.length : x.sc > 0));
  if (w.some((x) => /\d{3}/.test(x)) && l.some((x) => x.sc >= 4)) l = l.filter((x) => x.sc >= 4);
  if (cat) l = l.filter((x) => norm(x.r.c).includes(cat) || cat.includes(norm(x.r.c)));
  if (resistencia_min) l = l.filter((x) => lo(x.r.Su ?? x.r.Sy ?? x.r.Sf) >= resistencia_min);
  if (densidad_max) l = l.filter((x) => x.r.d !== undefined && hi(x.r.d) <= densidad_max);
  if (temperatura_min) l = l.filter((x) => hi(x.r.T) >= temperatura_min);
  const full = (r) => ['d', 'E', 'Sy', 'Su', 'k', 'T'].filter((k) => r[k] !== undefined).length;
  const by = { ligero: (r) => -(hi(r.d) ?? 99), resistente: (r) => lo(r.Su ?? r.Sf) ?? 0, especifica: (r) => (lo(r.Su ?? r.Sf) ?? 0) / (hi(r.d) || 99), temperatura: (r) => hi(r.T) ?? -999 }[orden];
  l.sort((a, b) => (by ? by(b.r) - by(a.r) : 0) || b.sc - a.sc || (LEVEL[confOf(b.r)] || 1) - (LEVEL[confOf(a.r)] || 1) || full(b.r) - full(a.r));
  const seen = new Set();
  return l.filter(({ r }) => { const k = norm(r.n) + r.s; return !seen.has(k) && seen.add(k); }).slice(0, max).map((x) => x.r);
}

const f = (v) => (Array.isArray(v) ? `${f(v[0])}-${f(v[1])}` : new Intl.NumberFormat('es-CO', { maximumFractionDigits: 3 }).format(v));
export function rowText(r) {
  const p = [];
  if (r.d !== undefined) p.push(`${f(r.d)} g/cm³`);
  if (r.Su !== undefined) p.push(`tracción ${f(r.Su)} MPa`);
  if (r.Sy !== undefined) p.push(`fluencia ${f(r.Sy)} MPa`);
  if (r.Sf !== undefined) p.push(`flexión ${f(r.Sf)} MPa`);
  if (r.Sc !== undefined) p.push(`compresión ${f(r.Sc)} MPa`);
  if (r.E !== undefined) p.push(`E ${f(r.E)} GPa`);
  if (r.el !== undefined) p.push(`alarga ${f(r.el)} %`);
  if (r.k !== undefined) p.push(`conduce ${f(r.k)} W/m·K`);
  if (r.T !== undefined) p.push(r.Tm !== undefined ? `de ${f(r.Tm)} a ${f(r.T)} °C` : Array.isArray(r.T) ? `temperatura máxima ${f(r.T)} °C según el tipo` : `hasta ${f(r.T)} °C`);
  return p.join(', ');
}
const line = (r) => `- ${r.n}: ${rowText(r)}${r.u ? `. ${r.u}` : ''} [${r.s === 'nuevo' ? 'novedad que él agregó' : SOURCES[r.s][0].split(/[,(]/)[0].trim()}${confOf(r) === 'baja' ? ', POR CONFIRMAR' : ''}]`;

/** Qué se usa para fabricar lo que se nombra */
export function usesFor(t) {
  const x = ` ${norm(t).replace(/[^a-z0-9ñ-]+/g, ' ')} `;
  const has = (w) => new RegExp(` ${w}(s|es)? `).test(x);
  return USES.filter(([k]) => k.split('|').some((w) => w.split(' ').every((y) => /^(de|del|a|la)$/.test(y) || has(y))));
}
const TALK = /material|densidad|aleacion|resistencia|acero|aluminio|titanio|\bcobre|bronce|laton|fundicion|plastico|filamento|\b(pla|petg|abs|asa|tpu|nylon|peek|mdf|triplex)\b|madera|caucho|ceramica|fibra de|de que (lo |la |se )?(hago|hace|fabric|harias)|fabricar|con que (lo |la )?(hago|fabric|pego)|recomiend|conviene|mas adecuad/;
/** Para la IA: lo que dicen las tablas sobre lo que está preguntando. '' si no hablan de materiales */
export function materialBrief(question, recent = '', piece = '') {
  const t = norm(question), r = norm(recent), about = TALK.test(t) || (TALK.test(r) && t.split(' ').length < 12);
  if (!about) return '';
  let uses = usesFor(question); if (!uses.length) uses = usesFor(`${recent} ${piece}`);
  uses = uses.slice(0, 2);
  const want = new Map(), take = (q, n, todo) => { for (const m of findMaterials({ q, todo }, n)) want.set(m.n + m.s, m); };
  const named = words(question).filter((w) => SYN[w] || /\d{3}/.test(w) || /^(pla|petg|abs|asa|tpu|peek|mdf|pvc|hdpe)$/.test(w));
  if (named.length) take(named.join(' '), 5);
  for (const u of uses) for (const g of new Set((u[1].match(/\b(?:[A-Z]{0,4}-?\d{3,4}|PETG|PLA|TPU|ASA|ABS|POM|MDF|EPDM|NBR|PMMA)\b/g) || []).slice(0, 7))) take(g, 1, true);
  const rows = [...want.values()].slice(0, 9);
  if (!uses.length && !rows.length) return '\n\n# Tabla de materiales\nHay una tabla de 700 materiales. Antes de recomendar uno, consúltala con buscar_material; no des propiedades de memoria.';
  return `\n\n# Tabla de materiales\n${uses.map((u) => `Uso habitual para "${u[0].split('|')[0]}": ${u[1]}.${u[2] ? ` Cuidado: ${u[2]}.` : ''}`).join('\n')}${rows.length ? `\nDatos:\n${rows.map(line).join('\n')}` : ''}
Recomienda a partir de esto: tu primera opción, una alternativa y el porqué según carga, temperatura, ambiente, costo y cómo la va a fabricar. Si falta algo que cambia la respuesta, pregúntalo. Copia los números de aquí; si uno no está, usa buscar_material o di que no lo tienes. Avisa si el dato dice POR CONFIRMAR, y si te preguntan la fuente, dila.`;
}
/** Para la IA: buscar en la tabla con límites */
export function lookupMaterials(a) {
  const num = (x) => (Number(x) > 0 ? Number(x) : undefined);
  const l = findMaterials({ q: a.consulta || '', categoria: a.categoria || '', resistencia_min: num(a.resistencia_min), densidad_max: num(a.densidad_max), temperatura_min: num(a.temperatura_min), orden: a.orden || '' }, 12);
  const u = usesFor(a.consulta || '').slice(0, 2).map((x) => `Uso habitual para "${x[0].split('|')[0]}": ${x[1]}.${x[2] ? ` Cuidado: ${x[2]}.` : ''}`);
  return [...u, ...l.map(line)].join('\n') || 'No hay nada en la tabla que cumpla eso. Dilo; no inventes datos.';
}

// ---------- Novedades: llegan una vez por semana y no entran a la tabla hasta que él lo diga ----------
const okNews = (x) => x && typeof x.nombre === 'string' && /^https:\/\//.test(x.url || '') && typeof x.resumen === 'string';
const clip = (x) => ({ id: String(x.id || x.nombre).slice(0, 80), nombre: x.nombre.slice(0, 90), fecha: String(x.fecha || '').slice(0, 10), estado: x.estado === 'comprable' ? 'comprable' : 'laboratorio', resumen: x.resumen.slice(0, 400), para_que: String(x.para_que || '').slice(0, 250), categoria: String(x.categoria || '').slice(0, 30), url: x.url.slice(0, 300), fuente: String(x.fuente || '').slice(0, 80), ...Object.fromEntries(['densidad', 'resistencia', 'temp_max', 'modulo'].filter((k) => Number.isFinite(x[k])).map((k) => [k, x[k]])) });
export const news = () => state.settings.matNews || [];
export const isAdded = (n) => (state.settings.matAdded || []).some((x) => x.id === n.id);
export async function refreshNews(force) {
  if (!force && Date.now() - (state.settings.matNewsAt || 0) < 20 * 3600e3) return;
  try {
    const r = await httpRequest({ url: NEWS_URL });
    if (r.status !== 200) return;
    const d = JSON.parse(r.text);
    { const s = state; s.settings.matNewsAt = Date.now(); s.settings.matNews = (Array.isArray(d.novedades) ? d.novedades : []).filter(okNews).slice(0, 40).map(clip); commit(); }
  } catch { /* sin internet: se intenta después */ }
}
export function addNews(q) {
  const t = norm(q), w = words(q), l = news();
  const n = l.find((x) => x.id === q) || l.find((x) => norm(x.nombre) === t) || (w.length ? l.find((x) => w.every((k) => norm(x.nombre).includes(k))) : null) || (!w.length ? l.find((x) => x.id === state.settings.matTold?.at(-1)) : null);
  if (!n) throw new Error('No encontré esa novedad en la lista.');
  if (!isAdded(n)) { const s = state; s.settings.matAdded = [...(s.settings.matAdded || []), n]; commit(); }
  return `${n.nombre} quedó en tu tabla de materiales.`;
}
/** Una novedad que todavía no le ha contado (máximo una cada 2 días) */
export function newsNote(question) {
  const l = news(), told = state.settings.matTold || [];
  if (!l.length) return '';
  const row = (x) => `${x.nombre} (${x.estado === 'comprable' ? 'ya se consigue' : 'todavía de laboratorio'}, ${x.fuente || 'fuente en la app'}, ${x.fecha}): ${x.resumen} ${x.para_que}`;
  if (/novedad|nuevos? material|material(es)? nuevo|descubr/.test(norm(question))) return `\n\n# Novedades de materiales\n${l.slice(0, 5).map((x) => '- ' + row(x)).join('\n')}\nSon noticias, no datos comprobados. Si pide agregar una a su tabla usa agregar_material.`;
  const next = l.find((x) => !told.includes(x.id));
  if (!next || Date.now() - (state.settings.matToldAt || 0) < 48 * 3600e3) return '';
  return `\n\n# Novedad para contarle\n${row(next)}\nSi están hablando de materiales, fabricar o impresión 3D, o apenas saludando, cuéntasela al final en una o dos frases, diciendo si ya se consigue y para qué le serviría a él. Si no viene al caso, no la menciones.`;
}
/** Marca como contada la novedad que la IA mencionó */
export function markTold(reply) {
  const t = norm(reply), n = news().find((x) => !(state.settings.matTold || []).includes(x.id) && t.includes(norm(x.nombre)));
  if (n) { const s = state; s.settings.matTold = [...(s.settings.matTold || []), n.id].slice(-60); s.settings.matToldAt = Date.now(); commit(); }
}
