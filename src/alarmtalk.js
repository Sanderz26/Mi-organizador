// Qué dice Aries al apagar una alarma: lo deduce del nombre y de lo que tienes ese día (sin IA, no gasta nada).
import { state, activeSubjects, subjectName } from './store.js';
import { norm, todayKey, toKey, addDays } from './util.js';
import { nextTime } from './alarms.js';
import { upcomingExams, daysUntil } from './views/exams.js';
import { streakFor } from './xp.js';
import { printerLive, printerIp } from './printer.js';
import { agendaFor } from './agenda.js';
import { listJoin, lower, atTime, sayDate, sayTime, describeTask } from './spoken.js';

export const KINDS = [
  ['despertar', 'Levantarse: resumen del día', /\b(levant|despert|despiert|madrug|buenos dias|arriba|wake|alistar)/],
  ['agua', 'Tomar agua', /\b(agua|hidrat)/],
  ['medicina', 'Medicina', /\b(pastill|medicin|medicament|remedio|vitamin|pildora|anticonceptiv|inyecc|suplement|creatina|proteina)/],
  ['comida', 'Comida: calorías del día', /\b(desayun|almuerz|almorz|comer\b|comida|cena\b|cenar|merienda|onces\b|snack|lonch)/],
  ['gimnasio', 'Gimnasio: qué entrenar', /\b(gym|gimnas|entren|ejercicio|pesas|correr|cardio|rutina)/],
  ['impresora', 'Impresora 3D', /\b(impres|filamento)/],
  ['salir', 'Salir: a dónde vas', /\b(salir|salida|irme|bus\b|viaje|vuelo|transporte|camino a)/],
  ['estudio', 'Estudio: exámenes y tareas', /\b(estudi|repas|tarea|parcial|quiz|examen|clase|leer\b|taller|universidad|u\b)/],
  ['negocio', 'Negocio: pedidos', /\b(entreg|pedido|cliente|enviar|envio|despach|cobrar|cotiz)/],
  ['dormir', 'Dormir: lo de mañana', /\b(dormir|acost|sueno|a la cama|apagar pantalla)/],
  ['pausa', 'Pausa', /\b(pausa|descans|estirar|estiramiento|ojos|respirar|meditar)/],
  ['llamar', 'Llamar a alguien', /\b(llamar|llamada|llamale|telefon)/],
  ['casa', 'Cosas de la casa', /\b(lavar|lavadora|ropa|limpi|basura|barrer|trapear|platos|cocina|aseo|mercado|compras|regar|perro|gato|mascota)/],
  ['pagar', 'Pagos', /\b(pagar|pago|recibo|factura|arriendo|cuota)/],
];

/** Tipo de alarma según el nombre ('' si no se reconoce) */
export function alarmKind(label) {
  const t = norm(label || '');
  for (const [k, , re] of KINDS) if (re.test(t)) return k;
  return '';
}

const nowKey = () => { const d = new Date(); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const hora = () => `${Number(nowKey().split(':')[0]) % 12 === 1 ? 'Es la' : 'Son las'} ${sayTime(nowKey())}`;
const n0 = (x) => Math.round(Number(x) || 0).toLocaleString('es-CO');
const daysWord = (d) => (d === 0 ? 'hoy' : d === 1 ? 'mañana' : `en ${d} días`);

/** Cambia de frase cada día (y entre alarmas), sin repetir la de ayer */
let seed = '';
function vary(...xs) {
  const day = Math.floor((Date.now() - new Date().getTimezoneOffset() * 60000) / 864e5);
  let h = 0;
  for (const c of seed) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return xs[(day + h) % xs.length];
}

// ---------- ¿La alarma habla de algo que ya está en la app? ----------
const SKIP = new Set(['para', 'alarma', 'hora', 'hacer', 'tarea', 'evento', 'recordar', 'recordatorio', 'esta', 'este', 'tengo', 'estudiar', 'estudio', 'entregar', 'clase', 'clases', 'levantarme', 'despertar', 'despertarme', 'temprano', 'comer', 'tomar', 'sobre', 'desde', 'hasta']);
const words = (t) => norm(t).split(/[^a-z0-9ñ]+/).filter((w) => w.length > 3 && !SKIP.has(w));
const near = (a, b) => a === b || (a.length > 4 && b.length > 4 && (a.startsWith(b.slice(0, 5)) && b.startsWith(a.slice(0, 5))));
/** Tarea, evento, clase o pedido que coincide con el nombre: { type, x } */
export function linked(label) {
  const q = words(label);
  if (!q.length) return null;
  const today = todayKey();
  const score = (text) => { const w = words(text); return q.filter((a) => w.some((b) => near(a, b))).length / q.length; };
  const c = [];
  for (const t of state.tasks) if (!t.done) c.push({ type: 'task', x: t, sc: score(`${t.title} ${t.subjectId ? subjectName(t.subjectId) : ''}`) + score(t.title) * 0.2 + (t.due && t.due <= today ? 0.1 : 0) });
  for (const e of agendaFor(today)) if (e.kind === 'event' || e.kind === 'class') c.push({ type: e.kind, x: e, sc: score(`${e.title} ${e.sub || ''}`) + 0.15 });
  for (const o of state.sales) if (['cotizado', 'produccion', 'entregado'].includes(o.status)) c.push({ type: 'order', x: o, sc: score(`${o.desc} ${state.clients.find((y) => y.id === o.clientId)?.name || ''}`) });
  c.sort((a, b) => b.sc - a.sc);
  return c[0]?.sc >= 0.6 ? c[0] : null;
}
function sayLinked({ type, x }) {
  if (type === 'task') return `${vary('Es hora de esto', 'Te toca esto', 'Lo que sigue')}: ${describeTask(x)}`;
  if (type === 'order') { const cl = state.clients.find((y) => y.id === x.clientId)?.name; return `${x.status === 'entregado' ? 'Falta cobrar el pedido' : 'Pedido por entregar'}: ${lower(x.desc)}${cl ? `, de ${cl}` : ''}${x.price ? `, por ${n0(x.price)} pesos` : ''}.`; }
  const place = type === 'class' ? (x.sub ? `, en ${x.sub}` : '') : x.ref?.place ? `, en ${x.ref.place}` : '';
  const notes = (x.ref?.notes || '').trim();
  return `${type === 'class' ? `Tienes clase de ${x.short}` : `Tienes ${lower(x.short || x.title)}`}${x.time ? ` ${atTime(x.time)}` : ' hoy'}${x.end && type === 'class' ? `, hasta las ${sayTime(x.end)}` : ''}${place}${leftFor(x.time)}.${notes ? ` Nota: ${notes.replace(/\s+/g, ' ').slice(0, 160)}.` : ''}`;
}
const toMin = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
function leftFor(t) { if (!t) return ''; const m = toMin(t) - toMin(nowKey()); return m > 4 && m <= 180 ? `; te ${m === 60 ? 'queda 1 hora' : m < 60 ? `quedan ${m} minutos` : `quedan ${Math.floor(m / 60)} ${m < 120 ? 'hora' : 'horas'}${m % 60 ? ` y ${m % 60} minutos` : ''}`}` : ''; }

/** Lo próximo que tienes hoy: "Después tienes Física a las 2 de la tarde" */
function nextUp(maxMin = 1440, not = '') {
  const n = agendaFor(todayKey()).find((x) => x.time && x.time > nowKey() && !x.done && x.kind !== 'gym' && x.id !== not && toMin(x.time) - toMin(nowKey()) <= maxMin);
  return n ? ` ${vary('Después tienes', 'Lo que sigue hoy es', 'Más tarde tienes')} ${n.kind === 'class' ? n.short : lower(n.short || n.title)} ${atTime(n.time)}.` : '';
}

/** Resumen del día: cambia según lo cargado que esté y según el nombre de la alarma */
export function dayBrief(label = '') {
  const h = new Date().getHours(), today = todayKey();
  const name = state.settings.name ? `, ${state.settings.name.split(' ')[0]}` : '';
  const hi = h < 12 ? 'Buenos días' : h < 19 ? 'Buenas tardes' : 'Buenas noches';
  const all = agendaFor(today);
  const hol = all.find((x) => x.kind === 'holiday');
  const items = all.filter((x) => !['holiday', 'task', 'gym'].includes(x.kind) && !(x.time && x.time < nowKey()));
  const due = state.tasks.filter((t) => !t.done && t.due && t.due <= today).sort((a, b) => (a.priority === 'alta' ? 0 : 1) - (b.priority === 'alta' ? 0 : 1) || a.due.localeCompare(b.due));
  const late = due.filter((t) => t.due < today), now = due.filter((t) => t.due === today);
  const p = [`${hi}${name}. ${hora()}.`];
  if (hol) p.push(`Hoy es festivo: ${hol.title}.`);
  const link = linked(label);
  if (link) p.push(sayLinked(link));
  const rest = items.filter((x) => x.id !== link?.x.id);
  const fmt = (x) => `${x.kind === 'class' ? x.short : lower(x.short || x.title)}${x.time ? ` ${atTime(x.time)}` : ''}${x.kind === 'event' && x.ref?.place ? ` en ${x.ref.place}` : ''}`;
  if (rest.length === 1) p.push(`${vary('Hoy solo tienes', 'En la agenda hay una cosa:', 'Lo único fijo de hoy es')} ${fmt(rest[0])}.`);
  else if (rest.length) p.push(`${rest.length >= 5 ? vary('Hoy viene cargado', 'Día movido') + ': tienes' : vary('Hoy tienes', 'Tu día va así:', 'Esto es lo de hoy:')} ${listJoin(rest.slice(0, 6).map(fmt))}${rest.length > 6 ? `, y ${rest.length - 6} cosas más` : ''}.`);
  else if (!link) p.push(vary('No tienes nada fijo en la agenda.', 'La agenda está libre hoy.', 'Hoy no tienes compromisos con hora.'));
  const mine = now.filter((t) => t.id !== link?.x.id);
  if (mine.length) p.push(`${mine.length === 1 ? 'Para hoy está' : `Para hoy hay ${mine.length} tareas:`} ${listJoin(mine.slice(0, 3).map((t) => lower(t.title) + (t.dueTime ? ` ${atTime(t.dueTime)}` : '')))}${mine.length > 3 ? ` y ${mine.length - 3} más` : ''}.`);
  if (late.length) p.push(late.length === 1 ? `Quedó atrasada ${lower(late[0].title)}.` : `Tienes ${late.length} atrasadas; la más vieja es ${lower(late.slice().sort((a, b) => a.due.localeCompare(b.due))[0].title)}.`);
  const ex = upcomingExams(5).find((e) => e.date > today);
  if (ex) p.push(`Ojo: ${lower(ex.title)}${ex.subjectId ? ` de ${subjectName(ex.subjectId)}` : ''} es ${sayDate(ex.date)}.`);
  if (!rest.length && !mine.length && !late.length && !ex && !link) p.push(vary('Buen día para adelantar algo o descansar.', 'Puedes tomártelo con calma.', 'Aprovecha para lo que has dejado pendiente.'));
  return p.join(' ');
}

/** Frase que dice Aries al apagar la alarma, o '' si no debe decir nada */
export function alarmMessage(a) {
  seed = a.id || a.label || '';
  const mode = a.speech || (a.summary === false ? 'nada' : 'auto');
  if (mode === 'nada') return '';
  if (mode === 'mensaje') return (a.message || '').trim() || `Es hora de: ${a.label || 'tu alarma'}.`;
  if (mode === 'resumen') return dayBrief(a.label);
  const label = a.label || '', kind = alarmKind(label);
  if (a.wake === true || kind === 'despertar') return dayBrief(label);
  if (kind === 'agua') return msgAgua(a);
  // Si el nombre habla de una tarea, evento, clase o pedido que ya tienes, te lee esa información
  const link = linked(label);
  if (link) return sayLinked(link) + (link.type === 'task' ? nextUp(240, link.x.id) : '');
  switch (kind) {
    case 'comida': return msgComida(label);
    case 'gimnasio': return msgGym() + nextUp(240);
    case 'medicina': return `${vary('Hora de', 'No se te olvide:', 'Te toca')} ${lower(label)}. ${vary('Hazlo ya, antes de que se te pase.', 'Mejor de una vez.', 'Con un vaso de agua y listo.')}`;
    case 'estudio': return msgEstudio(label);
    case 'dormir': return msgDormir();
    case 'impresora': return msgImpresora();
    case 'negocio': return msgNegocio();
    case 'salir': return `${vary('Hora de salir.', 'Ya es hora de irte.', 'Alístate, toca salir.')}${nextUp(240) || ` ${hora()}.`} ${vary('Revisa que lleves llaves, celular y cartera.', '¿Llevas todo?', 'No olvides lo que necesitas.')}`;
    case 'pausa': return `${vary('Haz una pausa.', 'Toca descansar un momento.', 'Suelta todo unos minutos.')} ${vary('Estírate y mira lejos de la pantalla.', 'Levántate y camina un poco.', 'Respira y toma agua.')}${nextUp(90)}`;
    case 'llamar': case 'casa': case 'pagar': return `${vary('Hora de', 'Acuérdate de', 'Te toca')} ${lower(label)}.${nextUp(180)}`;
    default: return label ? `${vary('Es hora de esto:', 'Tu alarma dice:', 'Recuerda:')} ${lower(label)}.${nextUp(180)}` : `${hora()}.${nextUp()}`;
  }
}

function msgAgua(a) {
  // Si tienes varias alarmas de agua hoy, te dice cuál toma es
  const today = new Date().getDay();
  const water = state.alarms.filter((x) => x.enabled !== false && alarmKind(x.label) === 'agua' && (!(x.days || []).length ? x.date === todayKey() || x.id === a.id : x.days.includes(today))).sort((x, y) => x.time.localeCompare(y.time));
  const i = water.findIndex((x) => x.id === a.id);
  const which = water.length > 1 && i >= 0 ? ` Es la toma ${i + 1} de ${water.length} de hoy.` : '';
  return `${vary('Hora de tomar agua.', 'Agua, por favor.', 'Un vaso de agua y sigues.', 'Pausa para hidratarte.')}${which}${nextUp(60)}`;
}

function msgComida(label) {
  const t = norm(label);
  const meal = /desayun/.test(t) ? 'desayunar' : /almuerz/.test(t) ? 'almorzar' : /cena/.test(t) ? 'cenar' : /merienda|onces|snack/.test(t) ? 'comer algo' : 'comer';
  const goal = Number(state.settings.calorieGoal) || 0;
  const eaten = state.meals.filter((m) => m.date === todayKey()).reduce((s, m) => s + (Number(m.kcal) || 0), 0);
  let extra = '';
  if (goal) {
    const left = goal - eaten;
    extra = eaten ? ` Hoy llevas ${n0(eaten)} de ${n0(goal)} calorías; ${left > 0 ? `te quedan unas ${n0(left)}` : `ya pasaste tu meta por ${n0(-left)}`}.` : ` Tu meta de hoy es ${n0(goal)} calorías.`;
  }
  const streak = streakFor('diet').value;
  return `${vary(`Hora de ${meal}.`, `Ya toca ${meal}.`, `Para un momento: es hora de ${meal}.`)}${extra}${streak >= 2 ? ` Vas ${streak} días seguidos cumpliendo la dieta, no la rompas.` : ''} Cuando comas, dime qué fue y lo anoto.`;
}

function msgGym() {
  const ses = state.gymSessions.slice().sort((a, b) => b.date.localeCompare(a.date));
  const parts = [vary('Hora del gimnasio.', 'A entrenar.', 'Toca gimnasio.')];
  if (ses.length) {
    const last = ses[0];
    const d = -daysUntil(last.date);
    parts.push(`La última vez entrenaste ${last.muscle ? lower(last.muscle) : 'algo'}${d === 0 ? ' hoy' : d === 1 ? ' ayer' : ` hace ${d} días`}.`);
    // Lo que más tiempo llevas sin entrenar (de lo del último mes)
    const lastBy = {};
    for (const s of ses) if (s.muscle && -daysUntil(s.date) <= 35 && !lastBy[s.muscle]) lastBy[s.muscle] = s.date;
    const oldest = Object.entries(lastBy).sort((a, b) => a[1].localeCompare(b[1]))[0];
    if (oldest && oldest[0] !== last.muscle) parts.push(`Hace rato no le das a ${lower(oldest[0])}: puede ser hoy.`);
  }
  const st = streakFor('gym');
  if (st.value >= 1) parts.push(`Llevas ${st.value} ${st.unit} seguidas cumpliendo.`);
  return parts.join(' ');
}

function msgEstudio(label) {
  const t = norm(label);
  const pools = [activeSubjects(), state.subjects];
  let subj = null;
  for (const pool of pools) { subj = pool.find((s) => s.name && t.includes(norm(s.name))) || pool.find((s) => s.name && norm(s.name).split(/\s+/).some((w) => w.length > 3 && t.includes(w))); if (subj) break; }
  const exams = upcomingExams(21).filter((x) => !subj || x.subjectId === subj.id);
  const tasks = state.tasks.filter((x) => !x.done && (!subj || x.subjectId === subj.id) && (!x.due || x.due <= toKey(addDays(new Date(), 7))));
  const parts = [subj ? `Hora de estudiar ${subj.name}.` : `Hora de ${lower(label) || 'estudiar'}.`];
  if (exams.length) { const e = exams[0]; parts.push(`${subj ? 'Tienes' : 'Tu próximo examen es'} ${lower(e.title)} ${daysWord(daysUntil(e.date))}${e.topics?.length ? `: ${e.topics.slice(0, 3).join(', ')}` : ''}.`); }
  tasks.sort((x, y) => (x.due || '9999').localeCompare(y.due || '9999'));
  if (tasks.length) parts.push(`${tasks.length === 1 ? 'Tienes una tarea pendiente' : `Tienes ${tasks.length} tareas pendientes; empieza por esta`}: ${describeTask(tasks[0])}`);
  if (!exams.length && !tasks.length) parts.push('No tienes exámenes ni tareas cerca: buen momento para adelantar.');
  return parts.join(' ');
}

function msgDormir() {
  const tomorrow = toKey(addDays(new Date(), 1));
  const items = agendaFor(tomorrow).filter((x) => x.kind !== 'holiday' && x.time).sort((a, b) => a.time.localeCompare(b.time));
  const wake = state.alarms.filter((x) => x.enabled !== false).map((x) => ({ x, t: nextTime(x) })).filter((o) => o.t && toKey(new Date(o.t)) === tomorrow && new Date(o.t).getHours() < 12).sort((a, b) => a.t - b.t)[0];
  const parts = [vary('Hora de dormir.', 'Ya es hora de acostarte.', 'Por hoy es suficiente, a dormir.')];
  if (items.length) parts.push(`Mañana empiezas con ${items[0].short || items[0].title} ${atTime(items[0].time)}.`);
  if (wake) parts.push(`Tu alarma suena ${atTime(wake.x.time)}.`);
  parts.push(vary('Que descanses.', 'Duerme bien.', 'Deja la tableta cargando y descansa.'));
  return parts.join(' ');
}

function msgImpresora() {
  const s = printerLive();
  if (!printerIp() || s.state !== 'ok') return `${hora()}. Revisa la impresora: no la pude ver en la red.`;
  if (s.ps === 'printing') return `Revisa la impresora: ${s.name} va en ${Math.round(s.progress * 100)}%${s.left ? ` y le faltan unos ${Math.round(s.left / 60)} minutos` : ''}.`;
  if (s.ps === 'complete') return `La impresión de ${s.name} ya terminó. Puedes retirarla.`;
  return 'Revisa la impresora: está lista, sin imprimir.';
}

function msgNegocio() {
  const make = state.sales.filter((x) => x.status === 'produccion' || x.status === 'cotizado');
  const collect = state.sales.filter((x) => x.status === 'entregado');
  if (!make.length && !collect.length) return 'Revisa tus pedidos: no tienes pendientes.';
  const p = [];
  if (make.length) p.push(`${make.length} por entregar, empezando por ${make.sort((a, b) => a.date.localeCompare(b.date))[0].desc}`);
  if (collect.length) p.push(`${collect.length} entregado${collect.length === 1 ? '' : 's'} sin cobrar`);
  return `Revisa tus pedidos: tienes ${p.join(' y ')}.`;
}
