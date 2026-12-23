// Plan de la semana: busca tus huecos libres y reparte estudio, tareas, gimnasio y pedidos (sin IA, no gasta nada).
import { state, activeSubjects } from './store.js';
import { agendaFor } from './agenda.js';
import { gymWeeks } from './xp.js';
import { toKey, addDays, parseKey, weekKey, sum, norm, pad, todayKey } from './util.js';

const DN = { domingo: 0, lunes: 1, martes: 2, miercoles: 3, jueves: 4, viernes: 5, sabado: 6 };
const min = (hm) => { const [h, m] = String(hm).split(':').map(Number); return h * 60 + (m || 0); };
const hm = (m) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
const dayset = (l) => new Set((Array.isArray(l) ? l : []).map((d) => DN[norm(String(d)).trim()]).filter((d) => d !== undefined));
const GAP = 15;

/** Huecos libres de un día, en minutos: [[inicio, fin], …] */
export function freeSlots(key, from = 480, to = 1260, extra = []) {
  const now = new Date();
  if (key === toKey(now)) from = Math.max(from, Math.ceil((now.getHours() * 60 + now.getMinutes() + GAP) / 15) * 15);
  const busy = [[750, 810], ...extra]; // almuerzo
  for (const x of agendaFor(key)) {
    if (!x.time || x.done) continue;
    const s = min(x.time);
    if (x.kind === 'task') continue;
    busy.push([s - GAP, (x.end ? Math.max(min(x.end), s + 15) : s + 60) + GAP]);
  }
  busy.sort((a, b) => a[0] - b[0]);
  const out = [];
  let t = from;
  for (const [a, b] of busy) { if (a > t) out.push([t, Math.min(a, to)]); t = Math.max(t, b); if (t >= to) break; }
  if (t < to) out.push([t, to]);
  return out.filter(([a, b]) => b - a >= 30);
}

/** Hora a la que suele entrenar (o 6 de la tarde) */
function gymHour() {
  const h = state.gymSessions.filter((g) => g.start).slice(-10).map((g) => min(g.start)).sort((a, b) => a - b);
  return h.length ? h[Math.floor(h.length / 2)] : 1080;
}

/** Devuelve acciones "evento" para que las confirmes */
export function planWeek(o = {}) {
  const days = Math.max(1, Math.min(14, Number(o.dias) || 7));
  const isHm = (x) => /^\d{1,2}:\d{2}$/.test(x || '');
  const from = isHm(o.desde) ? min(o.desde) : 480, to = isHm(o.hasta) ? min(o.hasta) : 1260;
  const perDay = Math.max(30, Math.min(480, (Number(o.horas_estudio_dia) || 2) * 60));
  const noStudy = dayset(o.evitar_estudio), noGym = dayset(o.evitar_gimnasio);
  const today = todayKey();
  const keys = [...Array(days)].map((_, i) => toKey(addDays(new Date(), i)));
  const last = keys.at(-1);
  const planned = state.events.filter((e) => e.plan && e.date >= today && e.date <= last);
  const mins = (e) => (e.time && e.endTime ? Math.max(0, min(e.endTime) - min(e.time)) : 60);

  // Cuánto falta por materia: meta semanal + exámenes cercanos − lo ya estudiado y lo ya planeado
  const examOf = (sid) => [...state.events.filter((e) => e.type === 'examen' && e.subjectId === sid && e.date >= today).map((e) => e.date), ...state.topics.filter((t) => t.subjectId === sid && t.examDate >= today).map((t) => t.examDate)].sort()[0] || '';
  const need = activeSubjects().map((s) => {
    const exam = examOf(s.id);
    const left = exam ? Math.round((parseKey(exam) - parseKey(today)) / 864e5) : 99;
    const done = sum(state.studySessions.filter((x) => x.subjectId === s.id && weekKey(parseKey(x.date)) === weekKey(new Date())), (x) => x.minutes);
    let m = (Number(s.goalHours) || 0) * 60 * (days / 7) - done * Math.min(1, days / 7);
    if (left <= 7) m = Math.max(m, 60) + 180; else if (left <= 14) m = Math.max(m, 0) + 90;
    m -= sum(planned.filter((e) => e.subjectId === s.id), mins);
    return { s, exam, m, any: !!(Number(s.goalHours) || left <= 14) };
  });
  if (!need.some((n) => n.any)) for (const n of need) n.m = 60;
  const tasks = state.tasks.filter((t) => !t.done && t.due && t.due >= today && t.due <= toKey(addDays(parseKey(last), 1)) && !planned.some((e) => e.taskId === t.id)).sort((a, b) => a.due.localeCompare(b.due) || (a.priority === 'alta' ? -1 : 1)).slice(0, 5);
  const orders = state.sales.filter((x) => x.status === 'produccion' && !planned.some((e) => e.saleId === x.id)).slice(0, 3);
  const gw = gymWeeks();
  const gymCount = { [weekKey(new Date())]: gw.thisWeek };
  for (const e of planned) if (e.planKind === 'gym') gymCount[weekKey(parseKey(e.date))] = (gymCount[weekKey(parseKey(e.date))] || 0) + 1;
  const trained = new Set([...state.gymSessions.map((g) => g.date), ...planned.filter((e) => e.planKind === 'gym').map((e) => e.date)]);

  const out = [];
  for (const [i, key] of keys.entries()) {
    const wd = parseKey(key).getDay(), wk = weekKey(parseKey(key));
    const taken = [];
    const put = (len, near) => {
      let best = null;
      for (const [a, b] of freeSlots(key, from, to, taken)) {
        if (b - a < len) continue;
        const start = near === undefined ? a : Math.max(a, Math.min(near, b - len));
        const cost = near === undefined ? a : Math.abs(start - near);
        if (!best || cost < best.cost) best = { start, cost };
      }
      if (!best) return null;
      taken.push([best.start - GAP, best.start + len + GAP]);
      return { hora: hm(best.start), hora_fin: hm(best.start + len) };
    };
    const ev = (titulo, t, more = {}) => out.push({ tipo: 'evento', subtipo: 'evento', titulo, fecha: key, ...t, recordatorio_min: 10, plan: true, ...more });

    // Gimnasio: repartido, sin quedarse corto al final de la semana
    const sunday = (7 - ((wd + 6) % 7)) - 1; // días que quedan de la semana después de hoy
    const missing = gw.goal - (gymCount[wk] || 0);
    const yesterday = trained.has(toKey(addDays(parseKey(key), -1)));
    if (missing > 0 && !noGym.has(wd) && !trained.has(key) && (!yesterday || missing > sunday)) {
      const t = put(75, gymHour());
      if (t) { ev('Gimnasio', t, { planKind: 'gym' }); gymCount[wk] = (gymCount[wk] || 0) + 1; trained.add(key); }
    }
    if (noStudy.has(wd)) continue;
    let left = perDay - sum(planned.filter((e) => e.date === key && e.planKind !== 'gym'), mins);
    // Tareas: antes de su fecha
    const task = tasks.find((t) => t.due > key) || tasks.find((t) => t.due === key);
    if (task && left >= 60) {
      const t = put(60);
      if (t && !(task.due === key && task.dueTime && t.hora_fin > task.dueTime)) { ev(`Hacer: ${task.title}`, t, { taskId: task.id, subjectId: task.subjectId || '', planKind: 'tarea' }); tasks.splice(tasks.indexOf(task), 1); left -= 60; }
    }
    // Estudio: primero lo más urgente
    const used = new Set();
    while (left >= 45) {
      const c = need.filter((n) => n.m >= 30 && !used.has(n.s.id) && !(n.exam && n.exam <= key && n.exam >= today && !n.s.goalHours)).map((n) => {
        const d = n.exam && n.exam > key ? Math.round((parseKey(n.exam) - parseKey(key)) / 864e5) : 99;
        return { n, sc: n.m * (d <= 1 ? 6 : d <= 3 ? 4 : d <= 7 ? 2 : 1) };
      }).sort((a, b) => b.sc - a.sc)[0];
      if (!c) break;
      used.add(c.n.s.id);
      const len = c.n.m >= 90 && left >= 90 ? 90 : Math.min(60, left);
      const t = put(len) || (len > 60 ? put(60) : null) || put(45);
      if (!t) break;
      const real = min(t.hora_fin) - min(t.hora);
      ev(`Estudiar ${c.n.s.name}`, t, { subjectId: c.n.s.id, planKind: 'estudio' });
      c.n.m -= real; left -= real;
    }
    // Un pedido por día
    if (orders.length && i < days) { const t = put(45); if (t) { const x = orders.shift(); ev(`Pedido: ${x.desc}`, t, { saleId: x.id, planKind: 'pedido' }); } }
  }
  return out.sort((a, b) => (a.fecha + a.hora).localeCompare(b.fecha + b.hora)).slice(0, 40);
}

/** Primer hueco de hoy para un bloque (para "te separo una hora hoy") */
export function slotToday(len = 60) {
  for (const [a, b] of freeSlots(todayKey(), 420, 1320)) if (b - a >= len) return { time: hm(a), endTime: hm(a + len) };
  return null;
}
