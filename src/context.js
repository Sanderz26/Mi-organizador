// Qué datos tuyos se le mandan a la IA: completo lo que tiene que ver con la pregunta, y del resto solo una línea.
import { state, activeSubjects, currentSemester, subjectName } from './store.js';
import { levelInfo, xpOf, streakFor, gymWeeks, dietStreak } from './xp.js';
import { agendaFor } from './agenda.js';
import { printerContext } from './printer.js';
import { memoryContext } from './memory.js';
import { todayKey, toKey, addDays, parseKey, sum, weekKey, fmtMin, DAYS, MONTHS, nowHM, norm } from './util.js';

const fechaLarga = (k) => { const d = parseKey(k); return `${DAYS[d.getDay()].toLowerCase()} ${d.getDate()} de ${MONTHS[d.getMonth()]} de ${d.getFullYear()}`; };
const corta = (k) => { const d = parseKey(k); return `${DAYS[d.getDay()].slice(0, 3).toLowerCase()} ${k}`; };

const AREAS = {
  estudio: /estudi|materia|clase|parcial|examen|quiz|nota[s]? de|tema|profesor|semestre|universidad|repas|taller|promedio|atrasad/,
  agenda: /agenda|semana|hoy|manana|calendario|evento|reunion|cumple|cita|cuando|horario|libre|ocupad|lunes|martes|miercoles|jueves|viernes|sabado|domingo|planea|organiza|festivo|\bmes\b|tengo que hacer|que tengo/,
  tareas: /tarea|pendiente|entregar|entrega|por hacer|atrasad|taller|que tengo|prioridad|semana|hoy|manana/,
  dieta: /comi|comer|comida|calori|proteina|dieta|desayun|almuerz|almorc|cena|cene|merienda|snack|kcal|hambre|receta/,
  gimnasio: /gym|gimnas|entren|ejercicio|pesas|musculo|pierna|pecho|espalda|brazo|hombro|rutina|sentadilla|peso|kilos|\bkg\b|cardio/,
  negocio: /negocio|venta|vendi|cliente|pedido|gasto|gaste|ganancia|precio|cobrar|pagar|pago|filamento|cotiz|plata|dinero|produccion|producto|factura/,
  impresora: /impres|printer|filamento|boquilla|\bcama\b/,
  alarmas: /alarma|despiert|despert|levant|posponer/,
  apuntes: /apunte|nota\b|notas\b|resum|explica|explic|formula|definicion|que es|tema/,
};
const wordsOf = (t) => norm(t).split(/[^a-z0-9ñ]+/).filter((w) => w.length > 3);

/** Materias que se nombran en el texto */
export function subjectsIn(text) {
  const t = norm(text);
  const subs = activeSubjects();
  const full = subs.filter((s) => s.name && t.includes(norm(s.name)));
  if (full.length) return full;
  const w = new Set(wordsOf(text));
  return subs.filter((s) => norm(s.name).split(/\s+/).some((x) => x.length > 4 && w.has(x)));
}

/** Áreas que toca la pregunta. Si es una continuación corta ("¿y el viernes?"), se mira también lo anterior. */
export function areasFor(question, recent = '') {
  const pick = (text) => { const t = norm(text); return Object.keys(AREAS).filter((k) => AREAS[k].test(t)); };
  const out = new Set(pick(question));
  if (subjectsIn(question).length) { out.add('estudio'); out.add('apuntes'); }
  if (recent && (!out.size || wordsOf(question).length < 5)) { for (const a of pick(recent)) out.add(a); if (subjectsIn(recent).length) out.add('estudio'); }
  if (out.has('impresora')) out.add('negocio');
  return out;
}

// ---------- Secciones ----------
function secEstudio(named, full) {
  const sem = currentSemester();
  const L = [`## Estudio (semestre ${sem?.name || ''})`];
  const subs = activeSubjects();
  for (const sub of subs) {
    const mine = state.studySessions.filter((x) => x.subjectId === sub.id);
    const week = sum(mine.filter((x) => weekKey(parseKey(x.date)) === weekKey(new Date())), (x) => x.minutes);
    const goal = sub.goalHours ? ` (meta ${sub.goalHours} h)` : '';
    if (named.length && !named.includes(sub)) { L.push(`- ${sub.name}: ${fmtMin(week)} esta semana${goal}.`); continue; }
    const topics = state.topics.filter((t) => t.subjectId === sub.id).map((t) => `${t.name} [${t.status || 'pendiente'}${t.examDate ? ', examen ' + t.examDate : ''}]`).join('; ');
    const sched = (sub.schedule || []).map((c) => `${DAYS[c.day]} ${c.start}-${c.end}${c.room ? ' en ' + c.room : ''}`).join(', ');
    L.push(`- ${sub.name}: nivel ${levelInfo(xpOf('sub:' + sub.id)).level}, ${fmtMin(week)} esta semana${goal}, ${fmtMin(sum(mine, (x) => x.minutes))} en total, racha ${streakFor('sub:' + sub.id).value} días${sub.teacher ? `, profesor ${sub.teacher}` : ''}. Clases: ${sched || 'sin horario'}. Temas: ${topics || 'ninguno'}.`);
    if (named.length && full) for (const s of mine.slice().sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5)) L.push(`  · estudió ${fmtMin(s.minutes)} el ${s.date}`);
  }
  if (!subs.length) L.push('- (sin materias registradas)');
  return L.join('\n');
}
function secExamenes(named) {
  const today = todayKey();
  const ok = (sid) => !named.length || named.some((s) => s.id === sid);
  const exams = state.events.filter((e) => e.type === 'examen' && e.date >= toKey(addDays(new Date(), -30)) && ok(e.subjectId)).sort((a, b) => a.date.localeCompare(b.date));
  const L = exams.map((e) => `- ${corta(e.date)}${e.time ? ' ' + e.time : ''}: ${e.title} (${subjectName(e.subjectId)})${(e.topicIds || []).length ? ', temas: ' + e.topicIds.map((id) => state.topics.find((t) => t.id === id)?.name).filter(Boolean).join(', ') : ''}${e.grade !== undefined && e.grade !== null && e.grade !== '' ? `, nota ${e.grade}/${e.maxGrade || 5}` : ''}`);
  for (const t of state.topics.filter((x) => x.examDate && x.examDate >= today && ok(x.subjectId))) L.push(`- ${corta(t.examDate)}: examen del tema ${t.name} (${subjectName(t.subjectId)})`);
  return L.length ? '## Exámenes\n' + L.join('\n') : '';
}
function secTareas(max) {
  const today = todayKey();
  const all = state.tasks.filter((t) => !t.done).sort((a, b) => (a.due || '9999').localeCompare(b.due || '9999'));
  const L = all.slice(0, max).map((t) => `- ${t.due ? `[${t.due}${t.dueTime ? ' ' + t.dueTime : ''}${t.due < today ? ' VENCIDA' : ''}] ` : '[sin fecha] '}${t.title}${t.subjectId ? ` (${subjectName(t.subjectId)})` : ''}${t.priority === 'alta' ? ' · prioridad alta' : ''}${(t.subtasks || []).some((s) => !s.done) ? ' · falta: ' + t.subtasks.filter((s) => !s.done).map((s) => s.text).join(', ').slice(0, 120) : ''}${(t.notes || '').trim() ? ' · nota: ' + t.notes.trim().replace(/\s+/g, ' ').slice(0, 100) : ''}`);
  if (all.length > max) L.push(`- (y ${all.length - max} más)`);
  const doneWeek = state.tasks.filter((t) => t.done && t.doneAt && t.doneAt >= toKey(addDays(new Date(), -7))).length;
  return `## Tareas pendientes\n${L.join('\n') || '- (ninguna)'}\nCompletadas en los últimos 7 días: ${doneWeek}.`;
}
function secAgenda(days) {
  const L = [];
  for (let i = 0; i < days; i++) {
    const k = toKey(addDays(new Date(), i));
    const items = agendaFor(k).filter((x) => x.kind !== 'task');
    if (items.length) L.push(`- ${corta(k)}: ${items.map((x) => `${x.time ? x.time + (x.end ? '-' + x.end : '') + ' ' : ''}${x.title}`).join('; ')}`);
  }
  // Lo que viene después, para poder moverlo o preguntarlo
  const limit = toKey(addDays(new Date(), days));
  const later = state.events.filter((e) => e.date >= limit && !e.repeat).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 12);
  if (later.length) L.push('- Más adelante: ' + later.map((e) => `${e.date} ${e.title}`).join('; '));
  return `## Agenda de los próximos ${days} días\n${L.join('\n') || '- (nada)'}`;
}
function secDieta(full) {
  const s = state.settings, today = todayKey();
  const meals = state.meals.filter((m) => m.date === today);
  let t = `## Dieta\nMeta: ${s.calorieGoal} kcal${s.dietMode === 'max' ? ' (máximo)' : ` (±${s.calorieMargin}%)`}${s.proteinGoal ? `, proteína ${s.proteinGoal} g` : ''}. Hoy: ${sum(meals, (m) => m.kcal)} kcal y ${sum(meals, (m) => m.protein)} g de proteína (${meals.map((m) => `${m.type}: ${m.desc} ${m.kcal} kcal`).join('; ') || 'nada registrado'}). Racha: ${dietStreak()} días.`;
  if (full) {
    for (let i = 1; i <= 7; i++) {
      const k = toKey(addDays(new Date(), -i));
      const ms = state.meals.filter((m) => m.date === k);
      if (ms.length) t += `\n- ${corta(k)}: ${sum(ms, (m) => m.kcal)} kcal${state.dietDays[k] === 'ok' ? ' ✓' : state.dietDays[k] === 'fail' ? ' ✗' : ''} (${ms.map((m) => `${m.type}: ${m.desc} ${m.kcal}`).join('; ')})`;
    }
  }
  return t;
}
function secGym(full) {
  const s = state.settings, gw = gymWeeks();
  const ws = state.weights.slice().sort((a, b) => a.date.localeCompare(b.date));
  const L = [`## Gimnasio y cuerpo\nMeta ${gw.goal} entrenos por semana; esta semana ${gw.thisWeek}; racha ${gw.streak} semanas. Peso: ${ws.length ? ws.slice(full ? -8 : -2).map((w) => `${w.date} ${w.kg} kg`).join(', ') : 'sin registros'}${s.targetWeight ? `; meta ${s.targetWeight} kg` : ''}. Objetivo: ${s.goal || 'mantener'}.`];
  for (const g of state.gymSessions.slice().sort((a, b) => b.date.localeCompare(a.date)).slice(0, full ? 10 : 2)) L.push(`- ${corta(g.date)} ${g.muscle || ''}: ${(g.exercises || []).map((e) => `${e.name} ${e.sets}x${e.reps} ${e.weight} kg`).join(', ')}`);
  return L.join('\n');
}
function secNegocio(full) {
  const mk = todayKey().slice(0, 7);
  const cl = (id) => state.clients.find((c) => c.id === id)?.name || '';
  const sales = state.sales.filter((x) => x.date.startsWith(mk) && x.status !== 'cotizado');
  const L = [`## Negocio de impresión 3D (este mes)\nVentas: ${sum(sales, (x) => x.price)} COP en ${sales.length} pedidos. Gastos: ${sum(state.expenses.filter((x) => x.date.startsWith(mk) && !x.investment), (x) => x.amount)} COP. Clientes: ${state.clients.length}. Entregados sin pagar: ${state.sales.filter((x) => x.status === 'entregado').map((x) => `${x.desc} ${x.price}`).join(', ') || 'ninguno'}.`];
  if (full) {
    const open = state.sales.filter((x) => x.status !== 'pagado');
    const paid = state.sales.filter((x) => x.status === 'pagado').sort((a, b) => b.date.localeCompare(a.date)).slice(0, 8);
    for (const x of [...open, ...paid].slice(0, 25)) L.push(`- Pedido ${x.date} "${x.desc}"${cl(x.clientId) ? ' de ' + cl(x.clientId) : ''}: ${x.price} COP, ${x.status}`);
    for (const x of state.expenses.slice().sort((a, b) => b.date.localeCompare(a.date)).slice(0, 8)) L.push(`- Gasto ${x.date} "${x.concept}": ${x.amount} COP (${x.category})`);
  }
  return L.join('\n');
}
function secAlarmas() {
  if (!state.alarms.length) return '## Alarmas\n- (ninguna)';
  const dn = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
  return '## Alarmas\n' + state.alarms.map((a) => `- ${a.time} ${a.label || 'Alarma'} · ${(a.days || []).length ? a.days.map((d) => dn[d]).join(',') : 'una vez ' + (a.date || '')} · ${a.where || 'tablet'} · ${a.enabled === false ? 'apagada' : 'activa'}`).join('\n');
}

/** Apuntes que mejor coinciden con la pregunta (los de la materia nombrada van primero) */
export function matchNotes(question, named = subjectsIn(question)) {
  const w = [...new Set(wordsOf(question))];
  return state.notes.map((n) => {
    const title = norm(n.title), body = norm(n.body);
    let sc = 0;
    for (const x of w) sc += title.includes(x) ? 3 : body.includes(x) ? 1 : 0;
    if (named.some((s) => s.id === n.subjectId)) sc += 2;
    return { n, sc };
  }).filter((x) => x.sc > 0).sort((a, b) => b.sc - a.sc);
}
/** Del apunte se manda el pedazo que habla de la pregunta, no solo el comienzo */
export function excerpt(body, question, room) {
  const text = String(body || '');
  if (text.length <= room) return text;
  const w = wordsOf(question);
  const size = 500;
  const parts = [];
  for (let i = 0; i < text.length; i += size) { const p = text.slice(i, i + size), n = norm(p); parts.push({ i, p, sc: w.filter((x) => n.includes(x)).length }); }
  const keep = parts.slice().sort((a, b) => b.sc - a.sc || a.i - b.i).slice(0, Math.max(1, Math.floor(room / size))).sort((a, b) => a.i - b.i);
  return keep.map((x) => x.p.trim()).join(' (…) ');
}

export function buildContext(question = '', budget = 9000, { recent = '' } = {}) {
  const today = todayKey();
  const areas = areasFor(question, recent);
  let named = subjectsIn(question);
  if (!named.length && areas.has('estudio') && wordsOf(question).length < 5) named = subjectsIn(recent);
  const general = !areas.size;
  const has = (k) => areas.has(k);
  const head = [`Hoy es ${fechaLarga(today)}, son las ${nowHM()}. Usuario: ${state.settings.name || 'sin nombre'}. Moneda: pesos colombianos (COP).`];
  const mem = memoryContext(question, Math.min(1800, Math.round(budget * 0.2)));
  if (mem) head.push(mem.trim());

  // Por orden de importancia: si algo no cabe, se queda por fuera lo último
  const secs = [];
  const add = (cond, fn) => { if (cond) { const t = fn(); if (t) secs.push(t); } };
  add(has('alarmas'), secAlarmas);
  add(has('impresora'), () => printerContext()?.trim());
  add(has('negocio'), () => secNegocio(true));
  add(has('dieta'), () => secDieta(true));
  add(has('gimnasio'), () => secGym(true));
  add(has('estudio') || has('agenda') || general, () => secExamenes(has('estudio') ? named : []));
  add(has('estudio'), () => secEstudio(named, true));
  add(has('tareas') || has('agenda') || has('estudio') || general, () => secTareas(has('tareas') || has('agenda') ? 40 : 12));
  add(has('agenda') || general, () => secAgenda(has('agenda') ? 14 : 7));

  // Apuntes: contenido de los que tienen que ver
  const notes = matchNotes(question, named).slice(0, 3);
  let noteText = '';
  const wantNotes = notes.length && (has('apuntes') || has('estudio') || notes[0].sc >= 3);
  if (wantNotes) {
    const room = Math.round(budget * 0.45);
    const each = Math.floor(room / notes.length);
    noteText = notes.map(({ n }) => `## Apunte "${n.title}" (${n.subjectId ? subjectName(n.subjectId) : 'general'})\n${excerpt(n.body, question, each) || '(sin texto, solo archivos)'}`).join('\n\n');
  }

  // Lo demás, en una línea, para que sepa que existe y pueda pedirlo
  const rest = [];
  const gw = gymWeeks();
  if (!has('estudio')) rest.push(`Materias: ${activeSubjects().map((s) => s.name).join(', ') || 'ninguna'}`);
  if (!has('tareas') && !has('agenda') && !has('estudio') && !general) rest.push(`Tareas pendientes: ${state.tasks.filter((t) => !t.done).length}`);
  if (!has('dieta')) rest.push(`Calorías de hoy: ${sum(state.meals.filter((m) => m.date === today), (m) => m.kcal)} de ${state.settings.calorieGoal}`);
  if (!has('gimnasio')) rest.push(`Entrenos esta semana: ${gw.thisWeek} de ${gw.goal}`);
  if (!has('negocio')) rest.push(`Pedidos abiertos: ${state.sales.filter((x) => x.status !== 'pagado').length}`);
  if (!has('alarmas')) rest.push(`Alarmas activas: ${state.alarms.filter((a) => a.enabled !== false).length}`);
  const many = has('apuntes') || has('estudio') ? 40 : 12;
  rest.push(`Apuntes (${state.notes.length}${state.notes.length > many ? ', los últimos' : ''}): ${state.notes.slice(-many).map((n) => `"${n.title}"`).join(', ') || 'ninguno'}`);
  const tail = `## Resto de la app (resumen)\n${rest.join('. ')}.`;

  let text = head.join('\n');
  let left = budget - text.length - noteText.length - tail.length - 10;
  for (const s of secs) {
    if (left < 80) break;
    const cut = s.length > left ? s.slice(0, Math.max(0, s.lastIndexOf('\n', left - 20))) + '\n(…hay más)' : s;
    if (cut.length < 40) continue;
    text += '\n\n' + cut;
    left -= cut.length + 2;
  }
  if (noteText) text += '\n\n' + noteText;
  return text + '\n\n' + tail;
}

/** ¿Hay que pensarla bien? '' normal, 'medium' pregunta difícil, 'high' si lo pide */
export function thinkLevel(q) {
  const t = norm(q);
  if (/piensa(lo|la)? (bien|mucho|a fondo|con calma)|analiza(lo|la)? (bien|a fondo)|con calma/.test(t)) return 'high';
  if (/explica|por que|analiza|compara|estrategia|resuelve|resolver|demuestra|deriva|integral|ejercicio|plan |planea|planifica|organiza|prioriza|conviene|adecuad|que material|mejor material|deberia|recomiend|aconsej|ayudame a|como puedo|como mejoro|atrasad|resum/.test(t) || q.length > 170) return 'medium';
  return '';
}
