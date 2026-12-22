// Aries cambia o borra cosas que ya existen: encuentra el registro, muestra qué va a cambiar y permite deshacer.
import { state, upsert, remove, activeSubjects, subjectName } from './store.js';
import { norm, todayKey, parseKey, fmtMoney } from './util.js';
import { removeRef } from './xp.js';
import { oneOffDate, nextTime } from './alarms.js';

const isDate = (x) => /^\d{4}-\d{2}-\d{2}$/.test(x || '');
const time = (x) => (/^\d{1,2}:\d{2}$/.test(x || '') ? x.padStart(5, '0') : undefined);
const num = (x) => (x === '' || x === null || x === undefined || !Number.isFinite(Number(x)) ? undefined : Number(x));
const DN = { domingo: 0, lunes: 1, martes: 2, miercoles: 3, jueves: 4, viernes: 5, sabado: 6 };
const subj = (name) => { const n = norm(name || ''); if (!n) return undefined; const l = [...activeSubjects(), ...state.subjects]; return (l.find((s) => norm(s.name) === n) || l.find((s) => norm(s.name).includes(n) || n.includes(norm(s.name))))?.id; };
const clientName = (id) => state.clients.find((c) => c.id === id)?.name || '';
const one = (list) => (xs) => (xs === undefined ? undefined : list.includes(xs) ? xs : undefined);
const dateF = (v) => (isDate(v) ? v : undefined);

// Por tipo: lista, texto con el que se busca, fecha, y campos (nombre que usa la IA → [campo, convertir, etiqueta])
const T = {
  tarea: { list: 'tasks', name: 'Tarea', title: (x) => x.title, text: (x) => `${x.title} ${x.subjectId ? subjectName(x.subjectId) : ''}`, date: (x) => x.due, prefer: (x) => !x.done, del: (x) => removeRef('task:' + x.id),
    f: { titulo: ['title', String, 'título'], fecha: ['due', dateF, 'fecha'], hora: ['dueTime', time, 'hora'], prioridad: ['priority', one(['alta', 'media', 'baja']), 'prioridad'], materia: ['subjectId', subj, 'materia'], recordatorio_min: ['reminderMins', num, 'aviso'] } },
  evento: { list: 'events', filter: (x) => x.type !== 'examen', name: 'Evento', title: (x) => x.title, text: (x) => `${x.title} ${x.place || ''}`, date: (x) => x.date, prefer: (x) => x.date >= todayKey() || x.repeat,
    f: { titulo: ['title', String, 'título'], fecha: ['date', dateF, 'fecha'], hora: ['time', time, 'hora'], hora_fin: ['endTime', time, 'hasta'], lugar: ['place', String, 'lugar'], recordatorio_min: ['reminderMins', num, 'aviso'] } },
  examen: { list: 'events', filter: (x) => x.type === 'examen', name: 'Examen', title: (x) => x.title, text: (x) => `${x.title} examen parcial ${subjectName(x.subjectId)}`, date: (x) => x.date, prefer: (x) => x.date >= todayKey(), del: (x) => removeRef('exam:' + x.id),
    f: { titulo: ['title', String, 'nombre'], fecha: ['date', dateF, 'fecha'], hora: ['time', time, 'hora'], lugar: ['place', String, 'salón'], materia: ['subjectId', subj, 'materia'] } },
  alarma: { list: 'alarms', name: 'Alarma', title: (x) => `${x.time}${x.label ? ' · ' + x.label : ''}`, text: (x) => `${x.time} ${x.label || ''}`, date: () => '', prefer: (x) => x.enabled !== false,
    f: { hora: ['time', time, 'hora'], titulo: ['label', String, 'nombre'], dias: ['days', (v) => (Array.isArray(v) ? [...new Set(v.map((d) => DN[norm(String(d)).trim()]).filter((d) => d !== undefined))] : undefined), 'días'], fecha: ['date', dateF, 'fecha'], activa: ['enabled', (v) => (typeof v === 'boolean' ? v : undefined), 'activa'], volumen: ['volume', (v) => { const n = num(v); return n === undefined ? undefined : Math.max(0, Math.min(100, n)); }, 'volumen'], dispositivo: ['where', one(['tablet', 'pc', 'ambos']), 'dispositivo'] } },
  pedido: { list: 'sales', name: 'Pedido', title: (x) => x.desc, text: (x) => `${x.desc} ${clientName(x.clientId)}`, date: (x) => x.date, prefer: (x) => x.status !== 'pagado',
    del: (x) => { if (x.kind === 'producto' && x.productId) { const p = state.products.find((y) => y.id === x.productId); if (p) p.stock = (Number(p.stock) || 0) + (Number(x.qty) || 0); } },
    undel: (x) => { if (x.kind === 'producto' && x.productId) { const p = state.products.find((y) => y.id === x.productId); if (p) p.stock = (Number(p.stock) || 0) - (Number(x.qty) || 0); } },
    f: { descripcion: ['desc', String, 'descripción'], precio: ['price', num, 'precio'], estado: ['status', one(['cotizado', 'produccion', 'entregado', 'pagado']), 'estado'], material: ['material', String, 'material'], gramos: ['grams', num, 'gramos'], horas: ['hours', num, 'horas'], fecha: ['date', dateF, 'fecha'] } },
  gasto: { list: 'expenses', name: 'Gasto', title: (x) => x.concept, text: (x) => `${x.concept} ${x.category || ''}`, date: (x) => x.date,
    f: { concepto: ['concept', String, 'concepto'], valor: ['amount', num, 'valor'], categoria: ['category', String, 'categoría'], fecha: ['date', dateF, 'fecha'] } },
  comida: { list: 'meals', name: 'Comida', title: (x) => `${x.type}: ${x.desc}`, text: (x) => `${x.type} ${x.desc}`, date: (x) => x.date, latest: true,
    f: { descripcion: ['desc', String, 'descripción'], comida: ['type', one(['Desayuno', 'Media mañana', 'Almuerzo', 'Algo', 'Cena', 'Snack']), 'tipo'], kcal: ['kcal', num, 'kcal'], proteina: ['protein', num, 'proteína'], fecha: ['date', dateF, 'fecha'] } },
  nota: { list: 'notes', name: 'Apunte', title: (x) => x.title, text: (x) => `${x.title} ${x.subjectId ? subjectName(x.subjectId) : ''}`, date: (x) => x.date, noDelete: (x) => (x.fileIds || []).length && 'Ese apunte tiene archivos: bórralo desde Notas.',
    f: { titulo: ['title', String, 'título'], contenido: ['body', String, 'contenido'], agregar: ['body', String, 'texto agregado'], materia: ['subjectId', subj, 'materia'] } },
  materia: { list: 'subjects', name: 'Materia', title: (x) => x.name, text: (x) => `${x.name} ${x.teacher || ''}`, date: () => '', noDelete: () => 'Una materia se lleva su historial: bórrala desde Estudio.',
    f: { nombre: ['name', String, 'nombre'], profesor: ['teacher', String, 'profesor'], creditos: ['credits', num, 'créditos'], meta_horas: ['goalHours', num, 'meta de horas'] } },
  tema: { list: 'topics', name: 'Tema', title: (x) => x.name, text: (x) => `${x.name} ${subjectName(x.subjectId)}`, date: () => '', noDelete: () => 'Borra los temas desde Estudio, porque ahí se ve su historial.',
    f: { nombre: ['name', String, 'nombre'], fecha_examen: ['examDate', dateF, 'examen'] } },
  cliente: { list: 'clients', name: 'Cliente', title: (x) => x.name, text: (x) => `${x.name} ${x.city || ''}`, date: () => '', noDelete: () => 'Borra los clientes desde Negocio.',
    f: { nombre: ['name', String, 'nombre'], telefono: ['phone', String, 'teléfono'], ciudad: ['city', String, 'ciudad'] } },
};
export const EDIT_KINDS = Object.keys(T);
const kindOf = (q) => { const k = norm(q || ''); return T[k] ? k : { apunte: 'nota', reunion: 'evento', cumpleanos: 'evento', parcial: 'examen', venta: 'pedido' }[k] || ''; };

const STOP = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'mi', 'un', 'una', 'con', 'para', 'por', 'y', 'a', 'en']);
const toks = (t) => norm(t).split(/[^a-z0-9ñ:]+/).filter((w) => w && !STOP.has(w));

/** Encuentra el registro. Devuelve { item } o { error } si no hay o si varios coinciden igual. */
function locate(kind, query, date) {
  const t = T[kind];
  let pool = state[t.list].filter((x) => !t.filter || t.filter(x));
  if (isDate(date)) { const same = pool.filter((x) => t.date(x) === date); if (same.length) pool = same; }
  const q = toks(query);
  const scored = pool.map((x) => {
    const w = toks(t.text(x));
    const hits = q.filter((a) => w.some((b) => a === b || (a.length > 3 && (b.startsWith(a) || a.startsWith(b)) && b.length > 3))).length;
    return { x, sc: q.length ? hits / q.length : isDate(date) ? 1 : 0, exact: norm(t.title(x)) === norm(query) };
  }).filter((s) => s.sc >= 0.5 || s.exact);
  if (!scored.length) return { error: `No encontré ${t.name.toLowerCase()} "${query || date || ''}"` };
  const rank = (s) => (s.exact ? 10 : 0) + s.sc * 5 + (t.prefer?.(s.x) ? 1 : 0);
  scored.sort((a, b) => rank(b) - rank(a) || (t.date(b.x) || '').localeCompare(t.date(a.x) || ''));
  const ties = scored.filter((s) => Math.abs(rank(s) - rank(scored[0])) < 0.01);
  if (ties.length > 1 && !t.latest) return { error: `Hay ${ties.length} que coinciden: ${ties.slice(0, 4).map((s) => t.title(s.x) + (t.date(s.x) ? ` (${t.date(s.x)})` : '')).join(', ')}. Dime cuál` };
  return { item: scored[0].x };
}

const show = (field, v) => {
  if (v === undefined || v === null || v === '') return 'sin definir';
  if (field === 'subjectId') return subjectName(v);
  if (field === 'price' || field === 'amount') return fmtMoney(v);
  if (field === 'days') return v.length ? v.map((d) => ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'][d]).join(', ') : 'una vez';
  if (typeof v === 'boolean') return v ? 'sí' : 'no';
  if (isDate(v)) return `${['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'][parseKey(v).getDay()]} ${v}`;
  const s = String(v);
  return s.length > 40 ? s.slice(0, 40) + '…' : s;
};

/** Resuelve "editar" o "borrar" apenas llega la propuesta: así ves exactamente qué va a pasar */
export function prepareEdit(a) {
  const kind = kindOf(a.que);
  if (!kind) { a._err = `No sé cambiar "${a.que || ''}"`; a._title = String(a.buscar || ''); return a; }
  const t = T[kind];
  a.que = kind;
  a._title = String(a.buscar || '');
  const r = locate(kind, String(a.buscar || ''), a.fecha_actual);
  if (r.error) { a._err = r.error; return a; }
  a._ref = r.item.id;
  a._title = t.title(r.item);
  a._date = t.date(r.item) || '';
  if (a.tipo === 'borrar') { const no = t.noDelete?.(r.item); if (no) a._err = no; return a; }
  const patch = {}, diff = [];
  for (const [k, v] of Object.entries(a.cambios || {})) {
    const f = t.f[k];
    if (!f) continue;
    const [field, conv, label] = f;
    let val = v === null ? '' : conv(v);
    if (val === undefined) continue;
    if (k === 'agregar') { val = `${r.item.body || ''}\n\n${val}`.trim(); patch[field] = val; diff.push(`${label}: ${show('', v)}`); continue; }
    if (JSON.stringify(r.item[field] ?? '') === JSON.stringify(val)) continue;
    patch[field] = val;
    diff.push(`${label}: ${show(field, r.item[field])} → ${show(field, val)}`);
  }
  if (!diff.length) { a._err = 'Ya está así, no hay nada que cambiar'; return a; }
  a._patch = patch;
  a._diff = diff.join(' · ');
  return a;
}

export function applyEdit(a) {
  if (a._err) throw new Error(a._err);
  const t = T[a.que];
  const cur = state[t.list].find((x) => x.id === a._ref);
  if (!cur) throw new Error('Ya no existe');
  a._before = JSON.parse(JSON.stringify(cur));
  if (a.tipo === 'borrar') { a._xp = state.xpLog.filter((e) => [`task:${cur.id}`, `exam:${cur.id}`].includes(e.ref)); t.del?.(cur); remove(t.list, cur.id); return; }
  const next = upsert(t.list, { ...cur, ...a._patch });
  if (a.que === 'alarma') {
    // Una alarma de una sola vez con otra hora o prendida de nuevo necesita fecha válida
    const x = state.alarms.find((y) => y.id === next.id);
    if (a._patch.enabled === undefined && (a._patch.time || a._patch.days || a._patch.date)) x.enabled = true;
    if ((x.days || []).length) x.date = ''; else if (!x.date || !nextTime(x)) x.date = oneOffDate(x.time);
  }
}

export function undoEdit(a) {
  const t = T[a.que];
  if (!a._before) throw new Error('No se puede deshacer');
  if (a.tipo === 'borrar') { t.undel?.(a._before); for (const e of a._xp || []) if (!state.xpLog.some((x) => x.id === e.id)) state.xpLog.push(e); }
  const i = state[t.list].findIndex((x) => x.id === a._before.id);
  if (i >= 0) state[t.list][i] = a._before; else state[t.list].push(a._before);
}
export const kindName = (k) => T[kindOf(k)]?.name || k || '';
