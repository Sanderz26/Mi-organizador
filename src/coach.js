// Aries habla primero: máximo dos sugerencias al día, con tus datos y sin IA (no gasta nada).
import { state, upsert, commit, activeSubjects, find } from './store.js';
import { todayKey, toKey, addDays, parseKey, weekKey, sum, fmtMin, fmtMoney, DAYS, dateTime, toast, hasModal } from './util.js';
import { gymWeeks } from './xp.js';
import { slotToday } from './planner.js';
import { isAndroid, showNotification } from './platform.js';
import { sound } from './sound.js';
import { weeklyNews, setTold } from './materials.js';

const SLOTS = ['10:00', '17:30'];
const MODE = 'organizador-consejos', LOG = 'organizador-consejos-dia';
export const COACH_MODES = [['voz', 'Con voz si la app está abierta; si no, notificación'], ['aviso', 'Solo notificación'], ['no', 'Apagado']];
export const coachMode = () => { try { return localStorage.getItem(MODE) || 'voz'; } catch { return 'voz'; } };
export const setCoachMode = (m) => { try { localStorage.setItem(MODE, m); } catch { /* */ } };
const log = () => { try { const l = JSON.parse(localStorage.getItem(LOG) || '{}'); return l.d === todayKey() ? l : { d: todayKey(), shown: {}, gone: [] }; } catch { return { d: todayKey(), shown: {}, gone: [] }; } };
const saveLog = (l) => { try { localStorage.setItem(LOG, JSON.stringify(l)); } catch { /* */ } };

const lower = (s) => (s || '').charAt(0).toLowerCase() + (s || '').slice(1);
const when = (d, k) => (d === 0 ? 'hoy' : d === 1 ? 'mañana' : `el ${DAYS[parseKey(k).getDay()].toLowerCase()}`);

/** Sugerencias para un día, de la más a la menos importante: { key, text, act, ok } */
export function suggestions(day = todayKey()) {
  const out = [];
  const diff = (k) => Math.round((parseKey(k) - parseKey(day)) / 864e5);
  const wk = weekKey(parseKey(day));
  const studied = (sid) => sum(state.studySessions.filter((x) => x.subjectId === sid && weekKey(parseKey(x.date)) === wk), (x) => x.minutes);
  const hasBlock = (sid) => state.events.some((e) => e.plan && e.subjectId === sid && e.date === day);
  // 1. Examen cerca y poco estudio
  const exams = [...state.events.filter((e) => e.type === 'examen').map((e) => ({ date: e.date, title: e.title, sid: e.subjectId })), ...state.topics.filter((t) => t.examDate).map((t) => ({ date: t.examDate, title: `examen de ${t.name}`, sid: t.subjectId }))].filter((e) => { const d = diff(e.date); return d >= 1 && d <= 6; }).sort((a, b) => a.date.localeCompare(b.date));
  for (const e of exams) {
    const s = find('subjects', e.sid);
    if (!s || hasBlock(s.id)) continue;
    const m = studied(s.id);
    if (m < 120) out.push({ key: 'exam:' + e.sid + e.date, text: `Tienes ${lower(e.title)} de ${s.name} ${when(diff(e.date), e.date)} y esta semana ${m ? `solo has estudiado ${fmtMin(m)}` : 'no has estudiado esa materia'}. ¿Te separo una hora hoy?`, ok: 'Separar una hora', act: { t: 'study', sid: s.id } });
  }
  // 2. Tareas que se vencen o se vencieron
  const due = state.tasks.filter((t) => !t.done && t.due && diff(t.due) <= 1).sort((a, b) => a.due.localeCompare(b.due));
  const old = due.filter((t) => diff(t.due) < 0), soon = due.filter((t) => diff(t.due) >= 0);
  if (soon.length) out.push({ key: 'due:' + soon[0].id, text: `Para ${when(diff(soon[0].due), soon[0].due)} tienes ${soon.length === 1 ? `pendiente ${lower(soon[0].title)}` : `${soon.length} tareas pendientes, empezando por ${lower(soon[0].title)}`}. ¿Te separo una hora hoy?`, ok: 'Separar una hora', act: { t: 'task', id: soon[0].id } });
  if (old.length) out.push({ key: 'old:' + old.length, text: `Tienes ${old.length === 1 ? `una tarea vencida: ${lower(old[0].title)}` : `${old.length} tareas vencidas`}. ¿${old.length === 1 ? 'La paso' : 'Las paso'} para hoy?`, ok: 'Pasar para hoy', act: { t: 'move', ids: old.map((t) => t.id) } });
  // 3. Gimnasio: ya no alcanza si se deja para después
  const gw = gymWeeks();
  const thisWeek = wk === weekKey(new Date());
  const leftDays = 7 - ((parseKey(day).getDay() + 6) % 7);
  const missing = gw.goal - (thisWeek ? gw.thisWeek : 0);
  if (thisWeek && state.gymSessions.length && missing > 0 && missing >= leftDays - 1 && missing <= leftDays && !state.gymSessions.some((g) => g.date === day) && !state.events.some((e) => e.date === day && (e.planKind === 'gym' || /gym|gimnas/i.test(e.title)))) out.push({ key: 'gym:' + day, text: `Te ${missing === 1 ? 'falta un entreno' : `faltan ${missing} entrenos`} para cumplir la meta y ${leftDays === 1 ? 'hoy es el último día de la semana' : `quedan ${leftDays} días`}. ¿Te separo el gimnasio hoy?`, ok: 'Separar gimnasio', act: { t: 'gym' } });
  // 4. Materia con meta y casi sin estudiar, de jueves en adelante
  if (leftDays <= 4) for (const s of activeSubjects()) {
    const goal = (Number(s.goalHours) || 0) * 60, m = studied(s.id);
    if (goal && m < goal * 0.3 && !hasBlock(s.id) && !out.some((x) => x.act?.sid === s.id)) out.push({ key: 'goal:' + s.id + wk, text: `Llevas ${fmtMin(m)} de ${fmtMin(goal)} en ${s.name} esta semana. ¿Te separo una hora hoy?`, ok: 'Separar una hora', act: { t: 'study', sid: s.id } });
  }
  // 5. Pedidos entregados hace días sin pagar
  const owe = state.sales.filter((x) => x.status === 'entregado' && diff(x.date) <= -5);
  if (owe.length) out.push({ key: 'owe:' + owe.map((x) => x.id).join().slice(0, 40), text: `Tienes ${owe.length === 1 ? `un pedido entregado sin cobrar: ${lower(owe[0].desc)}` : `${owe.length} pedidos entregados sin cobrar`}, por ${fmtMoney(sum(owe, (x) => x.price))}. ¿Te lo anoto como tarea para hoy?`, ok: 'Anotar tarea', act: { t: 'todo', title: owe.length === 1 ? `Cobrar: ${owe[0].desc}` : `Cobrar ${owe.length} pedidos entregados` } });
  return out;
}

/** Hace lo que propone la sugerencia; devuelve qué pasó */
export function acceptSuggestion(s) {
  const a = s.act, today = todayKey();
  const block = (title, more) => {
    const len = more.planKind === 'gym' ? 75 : 60;
    const t = slotToday(len);
    if (!t) throw new Error('Hoy ya no te queda un hueco libre');
    upsert('events', { type: 'evento', title, date: today, ...t, place: '', repeat: '', reminderMins: 10, plan: true, ...more });
    return `Listo: ${title}, hoy a las ${t.time}.`;
  };
  let msg = '';
  if (a.t === 'study') msg = block(`Estudiar ${find('subjects', a.sid)?.name || ''}`, { subjectId: a.sid, planKind: 'estudio' });
  else if (a.t === 'task') { const t = find('tasks', a.id); if (!t) throw new Error('Esa tarea ya no está'); msg = block(`Hacer: ${t.title}`, { taskId: t.id, subjectId: t.subjectId || '', planKind: 'tarea' }); }
  else if (a.t === 'gym') msg = block('Gimnasio', { planKind: 'gym' });
  else if (a.t === 'move') { let n = 0; for (const id of a.ids) { const t = find('tasks', id); if (t && !t.done) { t.due = today; n++; } } msg = n === 1 ? 'Listo, la pasé para hoy.' : `Listo, pasé ${n} tareas para hoy.`; }
  else if (a.t === 'todo') { upsert('tasks', { title: a.title, due: today, dueTime: '', subjectId: '', category: 'negocio', priority: 'media', reminderMins: null, done: false, created: today, subtasks: [] }); msg = 'Listo, quedó en tus tareas de hoy.'; }
  dismissSuggestion(s.key);
  commit();
  return msg;
}
export function dismissSuggestion(key) { const l = log(); l.gone.push(key); saveLog(l); }

const slotAt = (day, i) => dateTime(day, SLOTS[i]).getTime();
/** Las sugerencias ya dichas hoy que siguen vigentes (para la tarjeta de Inicio) */
export function openSuggestions() {
  if (coachMode() === 'no') return [];
  const l = log();
  const keys = new Set(Object.values(l.shown));
  return suggestions().filter((s) => keys.has(s.key) && !l.gone.includes(s.key));
}
function pick(i) {
  const l = log();
  if (l.shown[i]) return null;
  const used = new Set([...Object.values(l.shown), ...l.gone]);
  return suggestions().find((s) => !used.has(s.key)) || null;
}

/** Android: se programan para que lleguen aunque la app esté cerrada (hoy y mañana) */
export function coachReminders() {
  if (coachMode() === 'no' || !isAndroid) return [];
  const out = [], now = Date.now(), l = log();
  let nw = l.shown[1] ? null : newsSlot();
  for (const d of [0, 1]) {
    const day = toKey(addDays(new Date(), d));
    const used = new Set(d ? [] : [...Object.values(l.shown), ...l.gone]);
    const list = suggestions(day).filter((s) => !used.has(s.key));
    let n = 0;
    SLOTS.forEach((_, i) => { const at = slotAt(day, i); if (at > now && i === 1 && nw) { out.push({ nid: 1900000000 + d * 10 + i, at, title: 'Aries', body: nw.text }); try { localStorage.setItem(NEWS, JSON.stringify({ id: nw.id, at })); } catch { /* */ } nw = null; } else if (at > now && list[n]) { out.push({ nid: 1900000000 + d * 10 + i, at, title: 'Aries', body: list[n].text }); n++; } });
  }
  return out;
}

// La novedad de materiales va en la segunda hora del día (17:30), en vez del consejo de ese momento
const NEWS = 'organizador-novedad';
function newsSlot() {
  const n = weeklyNews();
  if (!n) return null;
  // En la tablet la notificación sale aunque la app esté cerrada: si ya sonó, no se repite
  try { const p = JSON.parse(localStorage.getItem(NEWS) || 'null'); if (p?.id === n.id && p.at < Date.now()) { setTold(n.id); return null; } } catch { /* */ }
  return n;
}
let started = false;
/** canTalk: false si estás dictando, suena una alarma, etc. say: lee en voz alta */
export function startCoach({ canTalk, say, remember }) {
  if (started) return;
  started = true;
  const tick = async () => {
    if (coachMode() === 'no') return;
    const now = Date.now();
    for (let i = SLOTS.length - 1; i >= 0; i--) {
      const at = slotAt(todayKey(), i);
      if (now < at || now - at > 3 * 3600e3) continue;
      const focused = document.visibilityState === 'visible' && (window.native?.windowFocused ? await window.native.windowFocused().catch(() => false) : true);
      if (focused && (hasModal() || !canTalk())) return; // ocupado: se intenta al minuto siguiente
      const nw = i === 1 && !log().shown[1] ? newsSlot() : null;
      const s = nw ? { key: 'news:' + nw.id, text: nw.text } : pick(i);
      if (!s) return;
      if (nw) { setTold(nw.id); remember?.(nw.text); }
      const l = log();
      l.shown[i] = s.key;
      saveLog(l);
      if (focused) {
        toast(s.text, { title: 'Aries', icon: 'sparkles', ms: 9000 });
        sound('start');
        if (coachMode() === 'voz') say(s.text);
      } else if (!isAndroid) showNotification('Aries', s.text);
      commit();
      return;
    }
  };
  setInterval(tick, 60000);
  setTimeout(tick, 8000);
}
