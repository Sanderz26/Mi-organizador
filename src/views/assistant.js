// Chat con el asistente de IA
import { state, commit, upsert, activeSubjects, subjectName, SUBJECT_COLORS } from '../store.js';
import { icon } from '../icons.js';
import { DAYS, esc, toast, todayKey, norm, weekKey, parseKey, fmtMoney } from '../util.js';
import { isAuto, aiConfig, aiReady, complete, buildContext, thinkLevel, SYSTEM, completeVision, parseJsonReply, PROVIDERS, claimsDone } from '../ai.js';
import { award, RULES } from '../xp.js';
import { awardStudy } from '../timer.js';
import { toggleTask } from './tasks.js';
import { isSpeaking, canDictate, listen, speak, stopSpeaking, transcribeB64 } from '../voice.js';
import { pauseWake, resumeWake, setWakeBusy } from '../wakeword.js';
import { printerIp, pollPrinter } from '../printer.js';
import { sound } from '../sound.js';
import { faceEvent, onFaceRequest, faceOpen, faceSession, faceMini } from '../face.js';
import { AriesNative } from '../wakeword.js';
import { addMemory, findMemory } from '../memory.js';
import { oneOffDate, DEFAULT_TONE } from '../alarms.js';
import { openApp, quickOpen } from '../launcher.js';
import { searchDocs, openDoc, readDocText, docsSupported, listFolders } from '../docs.js';
import { searchMail, gmailReady } from '../gmail.js';
import { calculate } from '../calc.js';
import { prepareEdit, applyEdit, undoEdit, kindName } from '../edits.js';
import { planWeek } from '../planner.js';
import { holoSupported, holoState } from '../holo.js';
import { natural, vary } from '../natural.js';
import { materialBrief, lookupMaterials, newsNote, markTold, addNews, refreshNews } from '../materials.js';
import { openMaterials } from './materials.js';
import { usageNote } from '../aiuse.js';
import { holoTalk, holoAsking, holoFocus, holoFromAI, holoTable, holoBrief, findPieces, noteMention } from '../holodata.js';
import { openOral, oralDialog } from './oral.js';
import { pickPhoto, shrink, readPhoto } from '../photo.js';
import { closeFace } from '../face.js';
import { asksNotes, readNotes, fileText } from '../noteread.js';
import { asksScreen, lookScreen, screenHelp, SCREEN_RULES } from '../screen.js';

const LS = 'organizador-ia-chat';
let chat = (() => { try { return JSON.parse(localStorage.getItem(LS) || '[]'); } catch { return []; } })();
let busy = false;
let mic = null; // grabación en curso
let micState = 'idle'; // idle | listening | transcribing
let voicePending = false;
/** Lo llama la palabra "Aries": abre el asistente y empieza a escuchar */
// Aries solo deja de escuchar mientras de verdad se está dictando, pensando o hablando
setWakeBusy(() => micState !== 'idle' || busy || isSpeaking());
export function requestVoiceStart() { voicePending = true; }
let currentEl = null;
// La carita pide escuchar (botón de micrófono o seguir la conversación) o se cierra
onFaceRequest((kind) => {
  if (kind === 'listen' && currentEl?.isConnected && faceOpen()) { if (micState === 'idle' && !busy) toggleMic(currentEl, { fromWake: true }); }
  else if (kind === 'close') { if (micState !== 'idle') mic?.stop(); stopSpeaking(); }
});
// Si la app pasa al fondo o se apaga la pantalla (más de 2,5 s, no un parpadeo), nunca queda el micrófono abierto
let hiddenSince = 0, hideStop = 0;
document.addEventListener('visibilitychange', () => {
  clearTimeout(hideStop);
  if (document.visibilityState === 'hidden') {
    hiddenSince = Date.now();
    hideStop = setTimeout(() => { if (document.visibilityState === 'hidden' && !faceMini()) { if (micState !== 'idle') mic?.stop(); stopSpeaking(); } }, 2500);
  } else hiddenSince = 0;
});
const reallyHidden = () => !faceMini() && document.visibilityState === 'hidden' && hiddenSince && Date.now() - hiddenSince > 2500;
/** Espera a que la app se vea (al despertar la tableta tarda un momento). false si no aparece. */
async function waitVisible(ms = 5000) {
  const t0 = Date.now();
  while (document.visibilityState === 'hidden' && Date.now() - t0 < ms) await new Promise((r) => setTimeout(r, 150));
  return document.visibilityState !== 'hidden';
}
const VOICE_LS = 'organizador-ia-voz';
const VOICE_MODES = { dictado: 'Voz al dictar', siempre: 'Voz siempre', apagada: 'Sin voz' };
let voiceMode = (() => { try { return localStorage.getItem(VOICE_LS) || 'dictado'; } catch { return 'dictado'; } })();
const saveChat = () => { try { localStorage.setItem(LS, JSON.stringify(chat.slice(-40))); } catch { /* */ } };

const SUGGEST = ['¿Qué tengo esta semana?', 'Hazme un plan de estudio para los próximos 3 días', '¿En qué materia voy más atrasado?', 'Organízame la semana', 'Hazme un examen oral', 'Almorcé arroz con pollo y ensalada, regístralo', '¿Cómo va el negocio este mes?'];

/** Texto simple a HTML seguro: **negrita**, listas con - y saltos de línea */
function md(text) {
  const lines = esc(text).split('\n');
  let html = '', inList = false;
  for (const raw of lines) {
    const l = raw.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');
    if (/^\s*[-•*]\s+/.test(l)) { if (!inList) { html += '<ul>'; inList = true; } html += `<li>${l.replace(/^\s*[-•*]\s+/, '')}</li>`; }
    else { if (inList) { html += '</ul>'; inList = false; } html += l.trim() ? `<p>${l}</p>` : ''; }
  }
  return html + (inList ? '</ul>' : '');
}

const findSubject = (name) => {
  if (!name) return '';
  const n = norm(name);
  const subs = activeSubjects().length ? activeSubjects() : state.subjects;
  return (subs.find((s) => norm(s.name) === n) || subs.find((s) => norm(s.name).includes(n) || n.includes(norm(s.name))))?.id || '';
};

const DAYMAP = { domingo: 0, lunes: 1, martes: 2, miercoles: 3, jueves: 4, viernes: 5, sabado: 6 };
const dayNum = (d) => (typeof d === 'number' ? d : DAYMAP[norm(d).replace(/[^a-z]/g, '')]);
const isDate = (x) => /^\d{4}-\d{2}-\d{2}$/.test(x || '');
const isTime = (x) => /^\d{2}:\d{2}$/.test(x || '');
const findPendingTask = (title) => { const n = norm(title); const open = state.tasks.filter((t) => !t.done); return open.find((t) => norm(t.title) === n) || open.find((t) => norm(t.title).includes(n) || n.includes(norm(t.title))); };

function actionLabel(a) {
  const sub = a.materia ? (findSubject(a.materia) ? subjectName(findSubject(a.materia)) : a.materia + ' (nueva)') : '';
  const when = [a.fecha, a.hora].filter(Boolean).join(' ');
  switch (a.tipo) {
    case 'tarea': return { ic: 'checklist', t: `Tarea: ${a.titulo || ''}`, s: [when, sub].filter(Boolean).join(' · ') };
    case 'completar_tarea': { const t = findPendingTask(a.titulo || ''); return { ic: 'circle-check', t: `Completar: ${t?.title || a.titulo || ''}`, s: t ? 'Tarea pendiente' : 'No encontré esa tarea pendiente' }; }
    case 'evento': return { ic: a.subtipo === 'cumpleanos' ? 'cake' : 'calendar-event', t: `${a.subtipo === 'cumpleanos' ? 'Cumpleaños' : a.subtipo === 'reunion' ? 'Reunión' : 'Evento'}: ${a.titulo || ''}`, s: [when + (a.hora && a.hora_fin ? '-' + a.hora_fin : ''), a.lugar].filter(Boolean).join(' · ') };
    case 'examen': return { ic: 'school', t: `Examen: ${a.titulo || ''}`, s: [when, sub, (a.temas || []).join(', ')].filter(Boolean).join(' · ') };
    case 'materia': return { ic: 'book', t: `Materia: ${a.nombre || ''}`, s: [a.profesor, a.creditos ? a.creditos + ' créditos' : '', (a.horario || []).map((h) => `${h.dia} ${h.inicio}-${h.fin}`).join(', ')].filter(Boolean).join(' · ') };
    case 'tema': return { ic: 'list-details', t: `Tema: ${a.nombre || ''}`, s: [sub, a.fecha_examen ? 'examen ' + a.fecha_examen : ''].filter(Boolean).join(' · ') };
    case 'estudio': return { ic: 'stopwatch', t: `Sesión de estudio: ${Math.round(a.minutos || 0)} min`, s: [sub, a.tema, a.fecha].filter(Boolean).join(' · ') };
    case 'nota': return { ic: 'notes', t: `Apunte: ${a.titulo || ''}`, s: [sub, String(a.contenido || '').slice(0, 60)].filter(Boolean).join(' · ') };
    case 'comida': return { ic: 'salad', t: `${a.comida || 'Comida'}: ${a.descripcion || ''}`, s: `${Math.round(a.kcal || 0)} kcal${a.proteina ? ` · ${Math.round(a.proteina)} g proteína` : ''}${a.fecha && a.fecha !== todayKey() ? ' · ' + a.fecha : ''}` };
    case 'peso': return { ic: 'scale', t: `Peso: ${a.kg} kg`, s: a.fecha || 'Hoy' };
    case 'entrenamiento': return { ic: 'barbell', t: `Entrenamiento: ${a.grupo || ''}`, s: [(a.ejercicios || []).map((e) => `${e.nombre} ${e.series || ''}x${e.reps || ''}${e.peso ? ' ' + e.peso + ' kg' : ''}`).join(', '), a.fecha].filter(Boolean).join(' · ') };
    case 'cliente': return { ic: 'user', t: `Cliente: ${a.nombre || ''}`, s: [a.telefono, a.ciudad].filter(Boolean).join(' · ') };
    case 'pedido': return { ic: 'receipt', t: `Pedido: ${a.descripcion || ''}`, s: [a.cliente, a.precio ? fmtMoney(a.precio) : '', a.estado].filter(Boolean).join(' · ') };
    case 'ver_materiales': return { ic: 'package', t: 'Tabla de materiales', s: '' };
    case 'agregar_material': return { ic: 'plus', t: `Agregar a materiales: ${a.nombre || ''}`, s: '' };
    case 'holograma': return { ic: 'sparkles', t: `Holograma: ${String(a.orden || '').replace(/_/g, ' ')}${a.pieza || a.nombre ? ' ' + (a.pieza || a.nombre) : ''}`, s: '' };
    case 'abrir_app': return { ic: 'external-link', t: `Abrir ${a.app || 'app'}`, s: '' };
    case 'abrir': return { ic: 'external-link', t: { youtube: 'YouTube', spotify: 'Spotify', maps: 'Mapa', ruta: 'Ruta', whatsapp: 'WhatsApp', llamar: 'Llamar', web: 'Buscar en internet' }[a.destino] || 'Abrir', s: a.consulta || a.texto || a.telefono || '' };
    case 'abrir_documento': return { ic: 'file', t: `Abrir documento: ${a.nombre || ''}`, s: '' };
    case 'calcular': case 'buscar_correos': case 'buscar_documentos': case 'leer_documento': case 'datos_holograma': case 'buscar_material': return { ic: 'search', t: 'Consulta', s: '' };
    case 'recordar': return { ic: 'star', t: `Recordar: ${a.texto || ''}`, s: 'Memoria del asistente' };
    case 'olvidar': { const m = findMemory(a.texto || ''); return { ic: 'trash', t: `Olvidar: ${m?.text || a.texto || ''}`, s: m ? 'Se borra de la memoria del asistente' : 'No encontré ese recuerdo' }; }
    case 'alarma': return { ic: 'alarm', t: `Alarma ${a.hora || ''}${a.titulo ? ' · ' + a.titulo : ''}`, s: [(a.dias || []).length ? a.dias.join(', ') : a.fecha ? 'una vez · ' + a.fecha : 'una vez', { tablet: 'tableta', pc: 'PC', ambos: 'tableta y PC' }[a.dispositivo || 'tablet']].filter(Boolean).join(' · ') };
    case 'quitar_alarma': { const m = matchAlarm(a); return { ic: 'alarm-off', t: `Apagar alarma ${m ? m.time + (m.label ? ' · ' + m.label : '') : a.hora || a.titulo || ''}`, s: m ? '' : 'No encontré esa alarma' }; }
    case 'editar': return { ic: a._err ? 'alert-triangle' : 'edit', t: `Cambiar ${kindName(a.que).toLowerCase()}: ${a._title || a.buscar || ''}`, s: a._err || a._diff || '' };
    case 'borrar': return { ic: a._err ? 'alert-triangle' : 'trash', t: `Borrar ${kindName(a.que).toLowerCase()}: ${a._title || a.buscar || ''}`, s: a._err || a._date || '' };
    case 'plan_semana': return { ic: 'calendar', t: 'Plan de la semana', s: '' };
    case 'examen_oral': return { ic: 'school', t: `Examen oral${a.materia ? ': ' + a.materia : ''}`, s: a.tema || '' };
    case 'gasto': return { ic: 'cash', t: `${a.inversion ? 'Inversión' : 'Gasto'}: ${a.concepto || ''}`, s: [a.valor ? fmtMoney(a.valor) : '', a.categoria].filter(Boolean).join(' · ') };
    default: return null;
  }
}

/** Ejecuta una acción propuesta por la IA (tras la confirmación del usuario) */
function runAction(a) {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(a.fecha || '') ? a.fecha : '';
  const time = /^\d{2}:\d{2}$/.test(a.hora || '') ? a.hora : '';
  if (a.tipo === 'editar' || a.tipo === 'borrar') { applyEdit(a); return; }
  if (a.tipo === 'tarea') {
    const subjectId = findSubject(a.materia);
    upsert('tasks', { title: a.titulo || 'Tarea', due: date, dueTime: time, subjectId, category: subjectId ? 'estudio' : 'general', priority: ['alta', 'media', 'baja'].includes(a.prioridad) ? a.prioridad : 'media', reminderMins: Number.isFinite(a.recordatorio_min) ? a.recordatorio_min : state.settings.defaultReminderMins, done: false, created: todayKey(), subtasks: [] });
  } else if (a.tipo === 'evento') {
    const type = ['evento', 'reunion', 'cumpleanos', 'fecha'].includes(a.subtipo) ? a.subtipo : 'evento';
    upsert('events', { type, title: a.titulo || 'Evento', date: date || todayKey(), time, endTime: isTime(a.hora_fin) ? a.hora_fin : '', ...(a.plan ? { plan: true, planKind: a.planKind || '', subjectId: a.subjectId || '', taskId: a.taskId || '', saleId: a.saleId || '' } : {}), place: a.lugar || '', repeat: type === 'cumpleanos' ? 'yearly' : '', reminderMins: Number.isFinite(a.recordatorio_min) ? a.recordatorio_min : type === 'cumpleanos' ? 1440 : state.settings.defaultReminderMins });
  } else if (a.tipo === 'examen') {
    const subjectId = findSubject(a.materia);
    const topicIds = [];
    for (const name of a.temas || []) {
      let t = state.topics.find((x) => x.subjectId === subjectId && norm(x.name) === norm(name));
      if (!t && subjectId) t = upsert('topics', { subjectId, name, status: 'pendiente', created: todayKey() });
      if (t) topicIds.push(t.id);
    }
    upsert('events', { type: 'examen', title: a.titulo || 'Examen', subjectId, date: date || todayKey(), time, topicIds, reminderMins: 1440, maxGrade: 5, repeat: '' });
  } else if (a.tipo === 'completar_tarea') {
    const t = findPendingTask(a.titulo || '');
    if (!t) throw new Error('No encontré la tarea');
    toggleTask(t.id);
  } else if (a.tipo === 'materia') {
    if (!a.nombre) throw new Error('Falta el nombre');
    const schedule = (a.horario || []).map((h) => ({ day: dayNum(h.dia), start: isTime(h.inicio) ? h.inicio : '', end: isTime(h.fin) ? h.fin : '', room: h.salon || '' })).filter((h) => h.day !== undefined && h.start);
    // Si la materia ya existe (por ejemplo, al leer la foto del horario) se actualiza en vez de duplicarla
    const same = activeSubjects().find((s) => norm(s.name) === norm(a.nombre));
    if (same) { upsert('subjects', { ...same, ...(schedule.length ? { schedule } : {}), ...(a.profesor ? { teacher: a.profesor } : {}), ...(Number(a.creditos) ? { credits: Number(a.creditos) } : {}), ...(Number(a.meta_horas) ? { goalHours: Number(a.meta_horas) } : {}) }); return; }
    upsert('subjects', { name: a.nombre, teacher: a.profesor || '', credits: Number(a.creditos) || '', goalHours: Number(a.meta_horas) || '', color: SUBJECT_COLORS[state.subjects.length % SUBJECT_COLORS.length], semesterId: state.settings.currentSemester, schedule });
  } else if (a.tipo === 'tema') {
    const subjectId = findSubject(a.materia);
    if (!subjectId) throw new Error('Primero crea la materia');
    upsert('topics', { subjectId, name: a.nombre || 'Tema', status: 'pendiente', examDate: isDate(a.fecha_examen) ? a.fecha_examen : '', created: todayKey() });
  } else if (a.tipo === 'estudio') {
    const subjectId = findSubject(a.materia);
    if (!subjectId) throw new Error('No encontré la materia');
    const topic = a.tema ? state.topics.find((t) => t.subjectId === subjectId && norm(t.name) === norm(a.tema)) : null;
    const ses = upsert('studySessions', { subjectId, topicId: topic?.id || '', date: date || todayKey(), minutes: Math.max(1, Math.round(Number(a.minutos) || 0)), note: 'Registrado con el asistente' });
    awardStudy(ses);
  } else if (a.tipo === 'nota') {
    upsert('notes', { title: a.titulo || 'Apunte', body: a.contenido || '', subjectId: findSubject(a.materia), date: todayKey(), updated: todayKey(), fileIds: [] });
  } else if (a.tipo === 'peso') {
    const kg = Number(a.kg);
    if (!kg) throw new Error('Falta el peso');
    const d = date || todayKey();
    const same = state.weights.find((w) => w.date === d);
    upsert('weights', { ...(same || { date: d }), kg });
  } else if (a.tipo === 'entrenamiento') {
    const g = upsert('gymSessions', { date: date || todayKey(), muscle: a.grupo || '', start: '', end: '', notes: '', exercises: (a.ejercicios || []).map((e) => ({ name: e.nombre || '', sets: Number(e.series) || 0, reps: Number(e.reps) || 0, weight: Number(e.peso) || 0 })).filter((e) => e.name) });
    award('gym', RULES.gymSession, `Entreno ${g.muscle}`.trim(), 'gym:' + g.id, { date: g.date });
    const wk = weekKey(parseKey(g.date));
    if (state.gymSessions.filter((x) => weekKey(parseKey(x.date)) === wk).length >= state.settings.gymWeeklyGoal && !state.xpLog.some((x) => x.ref === 'gymweek:' + wk)) award('gym', RULES.gymWeekGoal, 'Meta semanal de gimnasio cumplida', 'gymweek:' + wk, { date: g.date });
  } else if (a.tipo === 'cliente') {
    upsert('clients', { name: a.nombre || 'Cliente', phone: a.telefono || '', city: a.ciudad || '', since: todayKey() });
  } else if (a.tipo === 'pedido') {
    let client = a.cliente ? state.clients.find((c) => norm(c.name) === norm(a.cliente)) || state.clients.find((c) => norm(c.name).includes(norm(a.cliente))) : null;
    if (!client && a.cliente) client = upsert('clients', { name: a.cliente, since: todayKey() });
    const st = state.settings;
    upsert('sales', { date: date || todayKey(), clientId: client?.id || '', kind: 'impresion', desc: a.descripcion || 'Pedido', qty: Number(a.cantidad) || 1, price: Number(a.precio) || 0, material: a.material || 'PLA', grams: Number(a.gramos) || 0, hours: Number(a.horas) || 0, filamentCostKg: st.filamentCostKg, watts: st.printerWatts, kwhCost: st.kwhCost, status: ['cotizado', 'produccion', 'entregado', 'pagado'].includes(a.estado) ? a.estado : 'produccion' });
  } else if (a.tipo === 'gasto') {
    upsert('expenses', { date: date || todayKey(), concept: a.concepto || 'Gasto', amount: Number(a.valor) || 0, category: a.categoria || 'Otro', investment: !!a.inversion });
  } else if (a.tipo === 'alarma') {
    if (!/^\d{1,2}:\d{2}$/.test(a.hora || '')) throw new Error('Falta la hora');
    const time = a.hora.padStart(5, '0');
    const DN = { domingo: 0, lunes: 1, martes: 2, miercoles: 3, jueves: 4, viernes: 5, sabado: 6 };
    const days = [...new Set((a.dias || []).map((d) => DN[norm(String(d)).trim()]).filter((d) => d !== undefined))];
    upsert('alarms', { time, label: a.titulo || '', days, date: days.length ? '' : a.fecha && a.fecha >= todayKey() ? a.fecha : oneOffDate(time), where: ['tablet', 'pc', 'ambos'].includes(a.dispositivo) ? a.dispositivo : 'tablet', snooze: 10, enabled: true, volume: 80, ramp: true, vibrate: true, tone: DEFAULT_TONE, speech: a.mensaje ? 'mensaje' : 'auto', message: a.mensaje || '' });
  } else if (a.tipo === 'quitar_alarma') {
    const m = matchAlarm(a);
    if (!m) throw new Error('No encontré esa alarma');
    m.enabled = false;
  } else if (a.tipo === 'recordar') {
    addMemory(a.texto);
  } else if (a.tipo === 'olvidar') {
    const m = findMemory(a.texto || '');
    if (!m) throw new Error('No encontré ese recuerdo');
    state.memories = state.memories.filter((x) => x.id !== m.id);
  } else if (a.tipo === 'comida') {
    const types = ['Desayuno', 'Media mañana', 'Almuerzo', 'Algo', 'Cena', 'Snack'];
    upsert('meals', { date: date || todayKey(), type: types.includes(a.comida) ? a.comida : 'Almuerzo', desc: a.descripcion || 'Comida', kcal: Math.round(Number(a.kcal) || 0), protein: Math.round(Number(a.proteina) || 0) });
  }
}

function matchAlarm(a) {
  const al = state.alarms.filter((x) => x.enabled !== false);
  return al.find((x) => a.hora && x.time === String(a.hora).padStart(5, '0')) || al.find((x) => a.titulo && norm(x.label || '').includes(norm(a.titulo))) || null;
}

// ---------- Acciones inmediatas y consultas ----------
const INSTANT = new Set(['ver_materiales', 'agregar_material', 'holograma', 'abrir_app', 'abrir', 'abrir_documento', 'examen_oral']);
const LOOKUPS = new Set(['calcular', 'buscar_correos', 'buscar_documentos', 'leer_documento', 'datos_holograma', 'buscar_material', 'leer_notas', 'ver_pantalla']);

async function runInstant(a) {
  if (a.tipo === 'abrir_app') return `Abrí ${await openApp(a.app || '')}.`;
  if (a.tipo === 'ver_materiales') { openMaterials(); return ''; }
  if (a.tipo === 'agregar_material') return addNews(a.nombre || '');
  if (a.tipo === 'holograma') return holoFromAI(a);
  if (a.tipo === 'abrir') return quickOpen(a);
  if (a.tipo === 'examen_oral') {
    if (faceMini() && AriesNative) throw new Error('Para el examen oral, abre la app y pídemelo ahí.');
    window.native?.showWindow?.();
    const subjectId = findSubject(a.materia);
    // Se abre cuando termine de dibujarse la respuesta
    setTimeout(() => { if (faceOpen()) closeFace(); if (subjectId) openOral({ subjectId, topic: a.tema || '', n: a.preguntas }); else oralDialog({ topic: a.tema || '' }); }, 50);
    return 'Abrí el examen oral.';
  }
  if (a.tipo === 'abrir_documento') {
    const [d] = await searchDocs(a.nombre || '', 1);
    if (!d) throw new Error(`No encontré un documento llamado "${a.nombre}".`);
    await openDoc(d);
    return `Abrí ${d.name}.`;
  }
  return '';
}

const mailDate = (d) => { const t = new Date(d); return isNaN(t) ? d : t.toLocaleString('es-CO', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }); };

const readSay = (r) => (r.n ? `Leí ${r.n} ${r.n === 1 ? 'apunte' : 'apuntes'}${r.files ? ` y ${r.files} ${r.files === 1 ? 'archivo' : 'archivos'}` : ''}` : '');
/** Hace una consulta (cuenta, correos o documentos) y devuelve el texto con el resultado para la IA */
async function runLookup(a) {
  try {
    if (a.tipo === 'leer_notas') { const r = await readNotes(a); return { content: r.content, did: readSay(r) }; }
    if (a.tipo === 'ver_pantalla') { const s = await lookScreen(); return { content: () => `${s.text}\n${SCREEN_RULES}`, images: s.images, did: s.what, screen: true }; }
    if (a.tipo === 'datos_holograma') return holoSupported() ? 'Datos de las piezas:\n' + (await holoTable(a.pieza || '')) : 'El holograma solo se maneja desde el PC.';
    if (a.tipo === 'buscar_material') return 'Tabla de materiales:\n' + lookupMaterials(a);
    if (a.tipo === 'calcular') return 'Calculadora: ' + (await calculate(a));
    if (a.tipo === 'buscar_correos') {
      if (!gmailReady()) return 'Gmail no está conectado: dile al usuario que lo conecte en Ajustes → Asistente de IA → Correos.';
      const mails = await searchMail(a.consulta || 'in:inbox', Math.max(1, Math.min(10, Number(a.cantidad) || 5)), { full: !!a.completo });
      if (!mails.length) return `Gmail: no hay correos para "${a.consulta || 'in:inbox'}".`;
      return `Correos (${a.consulta || 'in:inbox'}):\n` + mails.map((m, i) => `${i + 1}. De: ${m.from} · Asunto: ${m.subject} · ${mailDate(m.date)}${m.unread ? ' · sin leer' : ''}\n${m.body ? 'Texto: ' + m.body : 'Vista previa: ' + m.snippet}`).join('\n\n');
    }
    const docs = await searchDocs(a.nombre || '', a.tipo === 'leer_documento' ? 3 : 10);
    if (!docs.length) { const f = await listFolders().catch(() => []); return `No encontré documentos con "${a.nombre}".${f.length ? '' : ' (El usuario no ha elegido carpetas de documentos en Ajustes; solo se buscó en sus apuntes.)'}`; }
    if (a.tipo === 'buscar_documentos') return 'Documentos encontrados:\n' + docs.map((d, i) => `${i + 1}. ${d.name} (${d.where || ''})`).join('\n');
    const d = docs[0];
    return `Documento "${d.name}" (${d.where || ''}):\n${(await fileText(d)).slice(0, 12000)}`;
  } catch (e) { return `Error (${a.tipo}): ` + (e.message || e); }
}

// ---------- Confirmar por voz o chat ----------
const CONFIRM_WINDOW = 2 * 60000; // la confirmación vale para la propuesta de los últimos 2 minutos
const DANGER = new Set(['borrar', 'impresora']); // tipos que siempre piden una segunda confirmación
const YES = /^(si+|sip|sisas|claro|dale|de una|hazlo|hagale|hagalo|confirm\w*|ok|okay|listo|perfecto|adelante|vale|correcto|agregal\w*|agrega\w*|crealo\w*|guardal\w*|eso es|esta bien|todo bien|aprobado)\b/;
const NO = /^(no+|nop|nel|cancela\w*|dejalo|deja asi|olvidalo|olvida\w*|mejor no|ninguna?|descarta\w*|borra eso)\b/;
const PARTIAL = /\b(solo|solamente|menos|excepto|sin|primer\w*|segund\w*|tercer\w*|cuart\w*|ultim\w*|unicamente|cambia|pero)\b/;

/** Propuestas que siguen pendientes: las de la última respuesta del asistente, si es reciente */
function pendingProposal() {
  for (let i = chat.length - 1; i >= 0; i--) {
    const m = chat[i];
    if (m.role !== 'assistant') continue;
    if (m.error || !(m.actions || []).length) return null;
    if (!m.at || Date.now() - m.at > CONFIRM_WINDOW) return null;
    const open = m.actions.filter((a) => !a._done && !a._dropped);
    return open.length ? { m, open } : null;
  }
  return null;
}

/** ¿Es una respuesta corta de sí o no? Devuelve 'yes', 'no' o null (si es otra cosa o elige solo algunas) */
function quickAnswer(text) {
  const t = norm(text).replace(/[^a-z0-9ñ ]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t || t.split(' ').length > 8 || PARTIAL.test(t)) return null;
  if (NO.test(t)) return 'no';
  if (YES.test(t)) return 'yes';
  return null;
}

import { pendingCheck, cancelCheck } from '../alarms.js';
import { isLeaving } from '../wakeup.js';
import { listJoin, readProposals, dropFiller, speakable } from '../spoken.js';

/** Ejecuta propuestas; devuelve la frase de resumen */
function runProposals(list, { force = false } = {}) {
  const done = [], failed = [], risky = [];
  for (const a of list) {
    if (DANGER.has(a.tipo) && !force) { risky.push(a); continue; }
    try { runAction(a); a._done = true; done.push(a.tipo === 'editar' ? `cambié ${a._title}: ${speakable(a._diff)}` : actionLabel(a)?.t || a.tipo); }
    catch (err) { failed.push(`${actionLabel(a)?.t || a.tipo}${err?.message ? ' (' + err.message + ')' : ''}`); }
  }
  if (done.length) { sound('complete'); commit(); }
  const parts = [];
  const changed = list.some((a) => a._done && a.tipo === 'editar');
  if (done.length > 4) parts.push(`Listo, quedaron ${done.length} cosas ${changed ? 'actualizadas' : 'agregadas'}.`);
  else if (done.length) parts.push(changed ? `Listo: ${listJoin(done)}.` : `Listo, ${done.length === 1 ? 'quedó agregado' : 'quedaron agregados'}: ${listJoin(done)}.`);
  if (failed.length) parts.push(`No pude con: ${listJoin(failed)}.`);
  if (risky.length) parts.push(`${listJoin(risky.map((a) => actionLabel(a)?.t || a.tipo))} necesita que lo confirmes con el botón, por seguridad.`);
  return parts.join(' ') || 'No había nada pendiente por agregar.';
}

/** Respuesta local (sin IA) y lectura en voz alta si corresponde */
/** Lo que Aries dijo por su cuenta queda en la conversación, para poder responderle */
export function rememberSaid(text) { chat.push({ role: 'assistant', content: text }); saveChat(); }
function localReply(el, content, spoken, pending = 0) {
  chat.push({ role: 'assistant', content, at: Date.now() });
  saveChat();
  draw(el);
  if (spoken) { faceEvent('speaking', { text: content }); pauseWake(); speak(content, () => { faceEvent('spoke', { pending }); resumeWake(); }); }
  else { faceEvent('idle', { text: content }); resumeWake(); }
}

// Si llega otra orden mientras hace la primera, espera su turno en vez de perderse
const waiting = [];
async function send(el, text, opts = {}) {
  if (!text.trim()) return;
  if (busy) { if (waiting.length < 5) { waiting.push([text, opts]); toast('La hago apenas termine con la anterior.'); } return; }
  await sendOne(el, text, opts);
  if (waiting.length && !busy) { const [t, o] = waiting.shift(); await send(currentEl?.isConnected ? currentEl : el, t, o); }
}

async function sendOne(el, text, { byVoice = false } = {}) {
  stopSpeaking();
  const pend = pendingProposal();
  const spokenNow = (byVoice && voiceMode !== 'apagada') || voiceMode === 'siempre';
  chat.push({ role: 'user', content: text.trim() });
  saveChat();
  faceEvent('heard', { text: text.trim() });
  // Atajo: "confirmo" / "no" sobre la propuesta pendiente, sin preguntarle a la IA
  // "Ya me voy": cancela la pregunta "¿sigues despierto?" que esté pendiente
  if (pendingCheck() && isLeaving(text) && cancelCheck() && text.trim().split(/\s+/).length <= 9) { localReply(el, 'Listo, que te vaya bien. Hoy ya no te pregunto si sigues despierto.', spokenNow); return; }
  const quick = pend ? quickAnswer(text) : null;
  if (quick === 'yes') {
    let say = runProposals(pend.open);
    if (!/No pude|con el botón/.test(say)) { busy = true; say = await natural(text, say, chat.slice(0, -1)); busy = false; }
    localReply(el, say, spokenNow);
    return;
  }
  if (quick === 'no') {
    for (const a of pend.open) a._dropped = true;
    busy = true;
    const say = await natural(text, pend.open.length === 1 ? 'Descarté la propuesta.' : 'Descarté las propuestas.', chat.slice(0, -1));
    busy = false;
    localReply(el, say, spokenNow);
    return;
  }
  busy = true;
  draw(el);
  faceEvent('thinking');
  try {
    // Si pregunta por la impresora, se consulta en ese momento (máximo 3 s)
    if (/impres|impresora|printer/i.test(text) && printerIp()) await Promise.race([pollPrinter(), new Promise((r) => setTimeout(r, 3000))]);
    const spoken = (byVoice && voiceMode !== 'apagada') || voiceMode === 'siempre';
    const pendNote = pend ? `\n\n# Propuestas pendientes de confirmar\nEn tu respuesta anterior propusiste esto y el usuario aún no lo ha confirmado:\n${pend.open.map((a, i) => `${i + 1}. ${actionLabel(a)?.t}${actionLabel(a)?.s ? ' (' + actionLabel(a).s + ')' : ''}`).join('\n')}\nSi el usuario acepta o rechaza algunas (por ejemplo "solo la primera" o "todas menos el examen"), agrega al JSON "confirmar": [números] con las que acepta y "descartar": [números] con las que rechaza, y en "respuesta" dile en una frase qué se agregó. No las repitas en "acciones". Si pide cambiar algo de una propuesta, descártala y propón la versión corregida en "acciones".` : '';
    const holo = holoSupported() ? await holoState() : null;
    const recentText = chat.slice(-5).map((m) => String(m.content)).join(' ');
    const model3d = holo ? await holoBrief(holo, text, recentText) : '';
    const caps = `\n\n# Este dispositivo\nGmail conectado: ${gmailReady() ? 'sí' : 'no'}. Puede abrir apps y documentos: ${docsSupported() ? 'sí' : 'no (solo en la app instalada)'}. Puede ver la pantalla: ${screenHelp()}.${holo ? '' : holoSupported() ? ' La Pantalla Holográfica está cerrada (se abre con holograma, orden iniciar).' : ' El holograma solo se maneja desde el PC.'}${model3d}${materialBrief(text, chat.slice(-5, -1).map((m) => String(m.content)).join(' '), holo ? holoFocus(holo) : '')}${newsNote(text)}${usageNote(text)}`;
    const prev = chat.slice(0, -1).filter((m) => m.role === 'user').at(-1)?.content || '';
    const effort = thinkLevel(text);
    const makeSystem = (budget) => SYSTEM + pendNote + caps + (spoken ? '\n\n# Respuesta hablada\nEsta respuesta se va a leer en voz alta. Escribe "respuesta" como hablaría una persona: frases cortas y naturales, sin listas, viñetas, negritas, emojis ni símbolos. Casi siempre bastan 1 a 3 frases; alárgate solo si el tema lo pide o te lo piden.' : '') + '\n\n# Datos del usuario\n' + buildContext(text, budget, { recent: prev });
    let system = makeSystem; // se arma según lo que admita la IA que responda
    const history = chatHistory(chat);
    // Si ya se sabe que hay que mirar la pantalla o leer apuntes, se hace antes de preguntar (ahorra un mensaje)
    const did = [];
    let usedScreen = false;
    const first = [];
    if (asksScreen(text)) first.push(await runLookup({ tipo: 'ver_pantalla' }));
    else { const q = asksNotes(text); if (q && state.notes.length) first.push(await runLookup({ tipo: 'leer_notas', ...q })); }
    const pack = (rs, end) => {
      for (const r of rs) if (r?.did) did.push(r.did);
      usedScreen ||= rs.some((r) => r?.screen);
      const txt = (b) => '[Resultados de la app]\n' + rs.map((r) => (typeof r === 'string' ? r : r.content(b))).join('\n\n') + end;
      const images = rs.flatMap((r) => r?.images || []);
      return { role: 'user', content: rs.some((r) => typeof r !== 'string') ? txt : txt(0), ...(images.length ? { images } : {}) };
    };
    if (first.length) { const m = pack(first, `\n\nCon esto, responde a lo que pidió: ${text.trim()}`); history[history.length - 1] = m; }
    // Si la pregunta no cabe en el límite del proveedor, se intenta con menos datos y sin pensar de más
    const ask = async (messages) => {
      const see = messages.some((m) => m.images?.length), go = see ? completeVision : complete;
      try { return parseJsonReply(await go({ system, messages, effort, temperature: 0.6 })); }
      catch (e) { if (!e.tooBig) throw e; system = makeSystem(3500); return parseJsonReply(await go({ system, messages: messages.slice(-3), temperature: 0.6, tight: true })); }
    };
    let reply;
    try { reply = await ask(history); }
    catch (e) {
      // Sin IA (límite o sin internet): las órdenes claras del holograma se siguen haciendo
      let say = null;
      if (holo) { try { say = await holoTalk(text, chat.slice(0, -1)); } catch (e2) { say = e2.message; } }
      if (!say) throw e;
      busy = false;
      localReply(el, vary(say), spokenNow, holoAsking() ? 1 : 0);
      return;
    }
    let actions = (Array.isArray(reply.acciones) ? reply.acciones : []).filter((a) => actionLabel(a));
    if (!actions.length && asksChange(text) && claimsDone(reply.respuesta)) {
      // El modelo dijo que lo hizo pero no mandó acciones: se le pide corregir una vez
      reply = await ask([...history, { role: 'assistant', content: JSON.stringify(reply) }, { role: 'user', content: 'No incluiste ninguna acción en "acciones", así que no se creó nada en la app. Responde de nuevo con el mismo JSON pero incluyendo las acciones necesarias según los tipos disponibles, o explica que no es posible.' }]);
      actions = (Array.isArray(reply.acciones) ? reply.acciones : []).filter((a) => actionLabel(a));
      if (!actions.length && asksChange(text) && claimsDone(reply.respuesta)) reply.respuesta = String(reply.respuesta) + '\n\n**Ojo:** no se agregó nada en la app. Intenta pedírmelo con más detalle.';
    }
    // Consultas (cuentas, correos, documentos): se hacen y se le devuelven los resultados a la IA (máx. 3 vueltas)
    let convo = [...history];
    for (let round = 0; round < 3; round++) {
      const looks = (Array.isArray(reply.acciones) ? reply.acciones : []).filter((a) => LOOKUPS.has(a.tipo));
      if (!looks.length) break;
      faceEvent('thinking');
      const results = [];
      for (const a of looks) results.push(await runLookup(a));
      convo = [...convo, { role: 'assistant', content: JSON.stringify(reply) }, pack(results, '\n\nCon esto, responde ahora al usuario (usa exactamente los números que dio la calculadora). No repitas las mismas consultas.')];
      reply = await ask(convo);
    }
    actions = (Array.isArray(reply.acciones) ? reply.acciones : []).filter((a) => actionLabel(a) && !LOOKUPS.has(a.tipo));
    if (holo) actions = actions.map((a) => pieceAction(a, holo));
    actions = expandActions(actions, reply);
    // Con la pantalla de por medio, solo se abre o se recuerda algo si él lo pidió con sus palabras
    if (usedScreen && !/\b(abr|busc|pon|llev|llam|mand|envi|escrib|recuerd|olvid|muestr|agreg|anad)/.test(norm(text))) actions = actions.filter((a) => !INSTANT.has(a.tipo) && !['recordar', 'olvidar'].includes(a.tipo));
    // Abrir apps, enlaces y documentos: de inmediato
    const instantNotes = [];
    for (const a of actions.filter((x) => INSTANT.has(x.tipo))) {
      try { a._msg = await runInstant(a); } catch (err) { a._err = err.message || String(err); instantNotes.push(a._err); }
    }
    // Confirmaciones parciales que decidió la IA
    let extra = instantNotes.join(' ');
    if (pend) {
      const pick = (arr) => (Array.isArray(arr) ? arr : []).map(Number).filter((n) => n >= 1 && n <= pend.open.length).map((n) => pend.open[n - 1]);
      const yes = pick(reply.confirmar), no = pick(reply.descartar);
      for (const a of no) a._dropped = true;
      if (yes.length) { const r = runProposals(yes); if (!/listo/i.test(String(reply.respuesta || ''))) extra = r; }
    }
    markTold(String(reply.respuesta || ''));
    refreshNews();
    if (holo) noteMention(String(reply.respuesta || ''), holo);
    // Lo que está por confirmar se lee con todos sus datos (así no hay que abrir la app para verlo)
    const open = actions.filter((a) => !INSTANT.has(a.tipo) && a.tipo !== 'recordar');
    // Si la IA ya dijo todos los datos de lo que propone, se deja con sus palabras
    const told = open.length && open.every((a) => saysAll(a, reply.respuesta));
    const read = !open.length ? '' : told ? (/\?\s*$/.test(reply.respuesta) ? '' : '¿Va así?') : readProposals(open, actionLabel);
    // Si lo único que había que hacer falló, no se dice que se hizo
    const inst = actions.filter((a) => INSTANT.has(a.tipo));
    if (inst.length && inst.every((a) => a._err) && inst.length === actions.length) reply.respuesta = '', extra = await natural(text, extra, chat.slice(0, -1));
    const content = [open.length && !told ? dropFiller(reply.respuesta) : String(reply.respuesta || '').trim(), extra, read].filter(Boolean).join(' ') || (actions.length ? 'Te propongo esto:' : 'No tengo una respuesta para eso.');
    const acts = actions.map((a) => ({ ...a, _id: Math.random().toString(36).slice(2), _done: false }));
    // "recordar" se guarda solo (se puede borrar en Ajustes); lo demás espera confirmación
    let remembered = 0;
    for (const a of acts) if (a.tipo === 'recordar') { try { runAction(a); a._done = true; remembered++; } catch { /* */ } }
    for (const a of acts) if (INSTANT.has(a.tipo)) { a._done = !a._err; a._dropped = !!a._err; }
    if (remembered) commit();
    chat.push({ role: 'assistant', content, at: Date.now(), actions: acts, ...(did.length ? { did: [...new Set(did)].join(' · ') } : {}) });
    actions = acts.filter((a) => !a._done);
    if (spoken) {
      pauseWake();
      const say = content;
      faceEvent('speaking', { text: content, pending: actions.length });
      speak(say, () => { faceEvent('spoke', { pending: actions.length }); resumeWake(); });
    } else { sound('xp'); faceEvent('idle', { text: content }); resumeWake(); }
  } catch (e) {
    chat.push({ role: 'assistant', content: e.message || 'No se pudo responder.', error: true });
    sound('error');
    faceEvent('error', { text: e.message || 'No se pudo responder.' });
    resumeWake();
  }
  busy = false;
  saveChat();
  draw(el);
}

/** ¿Pidió crear o cambiar algo? (para no corregir a la IA cuando solo están conversando) */
const asksChange = (t) => /\b(crea|agreg|anad|anot|apunt|pon|registr|guard|recuerd|borr|elimin|cambi|muev|pas[ae]|marc|complet|program|despiert|avis|tengo que|recordar|compr|gast|almorc|comi|cene|desayun|entren|vend|pes[eo])/.test(norm(t));
/** ¿La frase de la IA incluye el nombre, la fecha y la hora de lo que propone? */
function saysAll(a, text) {
  if (!text || DANGER.has(a.tipo) || ['editar', 'borrar', 'materia', 'entrenamiento', 'pedido', 'comida', 'gasto'].includes(a.tipo) || a.planKind) return false;
  const t = norm(text), title = norm(a.titulo || a.nombre || a.concepto || a.descripcion || '').split(/[^a-z0-9ñ]+/).filter((w) => w.length > 3);
  if (title.length && title.filter((w) => t.includes(w)).length < title.length / 2) return false;
  if (a.hora) { const h = Number(a.hora.slice(0, 2)), m = Number(a.hora.slice(3, 5)); if (!new RegExp(`\\b0?(${h}|${h % 12 || 12})\\b`).test(t) || (m && !t.includes(String(m)) && !/media|cuarto/.test(t))) return false; }
  if (a.fecha) { const d = parseKey(a.fecha), n = Math.round((d - parseKey(todayKey())) / 864e5); if (!t.includes(norm(DAYS[d.getDay()])) && !new RegExp(`\\b${d.getDate()}\\b`).test(t) && !(n === 0 && /hoy|noche|tarde/.test(t)) && !(n === 1 && /manana/.test(t))) return false; }
  return true;
}
/** La conversación que ve la IA: lo reciente completo, lo viejo resumido, y qué acciones se hicieron */
function chatHistory(list) {
  const h = list.slice(-14).filter((m) => !m.error && String(m.content || '').trim());
  return h.map((m, i) => {
    const c = String(m.content).slice(0, i >= h.length - 5 ? 1500 : 350);
    if (m.role !== 'assistant') return { role: m.role, content: c };
    const acts = (m.actions || []).slice(0, 5).map((a) => { const o = {}; for (const [k, v] of Object.entries(a)) if (!k.startsWith('_') && v !== '' && v != null && JSON.stringify(v).length < 200) o[k] = v; o.estado = a._done ? 'hecho' : a._err ? 'falló' : a._dropped ? 'descartado' : 'sin confirmar'; return o; });
    return { role: 'assistant', content: JSON.stringify({ respuesta: c, acciones: acts }) };
  });
}
/** Si la IA intenta "editar" una pieza del modelo como si fuera una comida o una tarea, se manda al holograma */
function pieceAction(a, holo) {
  if (a.tipo !== 'editar' || !a.cambios) return a;
  const mat = a.cambios.material, c = findPieces(holo.piezas, a.buscar || '');
  return mat && c.length === 1 && a.que !== 'pedido' ? { tipo: 'holograma', orden: 'material', pieza: c[0], valor: String(mat) } : a;
}
/** Arma el plan de la semana y resuelve qué registro se va a cambiar o borrar */
function expandActions(actions, reply) {
  const out = [];
  for (const a of actions) {
    if (a.tipo === 'plan_semana') {
      const evs = planWeek(a);
      if (evs.length) reply.respuesta = `Te armé ${evs.length === 1 ? 'un bloque' : `${evs.length} bloques`} en tus huecos libres: ${planSummary(evs)}.`;
      else reply.respuesta = 'Revisé tu semana y no encontré huecos libres o cosas por planear. Si quieres, dime entre qué horas puedes.';
      out.push(...evs);
    } else if (a.tipo === 'editar' || a.tipo === 'borrar') out.push(prepareEdit(a));
    else out.push(a);
  }
  // Si no se encontró lo que hay que cambiar, se dice en voz alta en vez de pedir confirmar algo imposible
  const bad = out.filter((a) => a._err && (a.tipo === 'editar' || a.tipo === 'borrar'));
  if (bad.length) reply.respuesta = [bad.length === out.length ? '' : String(reply.respuesta || ''), bad.map((a) => a._err + '.').join(' ')].filter(Boolean).join(' ');
  return out.filter((a) => !bad.includes(a));
}
function planSummary(evs) {
  const c = {};
  for (const e of evs) { const k = { gym: 'de gimnasio', estudio: 'de estudio', tarea: 'para tareas', pedido: 'para pedidos' }[e.planKind] || 'más'; c[k] = (c[k] || 0) + 1; }
  return listJoin(Object.entries(c).map(([k, n]) => `${n} ${k}`));
}

/** Foto → datos: la IA lee la imagen y propone lo que hay que agregar */
async function sendPhoto(el) {
  if (busy) return;
  const file = await pickPhoto();
  if (!file || busy) return;
  const input = el.querySelector('[data-in]');
  const text = input?.value.trim() || '';
  if (input) input.value = '';
  stopSpeaking();
  chat.push({ role: 'user', content: `[Foto] ${text || 'Conviértela en datos'}` });
  busy = true;
  draw(el);
  try {
    const reply = await readPhoto(await shrink(file), text);
    const list = (Array.isArray(reply.acciones) ? reply.acciones : []).filter((a) => PHOTO_OK.has(a?.tipo) && actionLabel(a));
    chat.push({ role: 'assistant', content: String(reply.respuesta || '').trim() || (list.length ? 'Encontré esto. ¿Lo confirmo?' : 'No encontré datos para agregar en esa foto.'), at: Date.now(), actions: list.map((a) => ({ ...a, _id: Math.random().toString(36).slice(2), _done: false })) });
    sound('xp');
  } catch (e) {
    chat.push({ role: 'assistant', content: e.message || 'No se pudo leer la foto.', error: true });
    sound('error');
  }
  busy = false;
  saveChat();
  draw(currentEl?.isConnected ? currentEl : el);
}
const PHOTO_OK = new Set(['materia', 'examen', 'evento', 'tarea', 'gasto', 'nota', 'comida']);

/** ¿Aries puede hablar sin interrumpir? */
export const assistantFree = () => micState === 'idle' && !busy && !isSpeaking() && !faceOpen();
/** Abre el chat con una pregunta ya hecha */
export function askAssistant(text) { queued = text; if (location.hash === '#asistente') window.dispatchEvent(new Event('hashchange')); else window.go('asistente'); }
let queued = '';

function setMic(el, st, level = 0) {
  micState = st;
  const b = el.querySelector('[data-mic]');
  const input = el.querySelector('[data-in]');
  if (!b) return;
  b.className = `btn icon mic ${st}`;
  b.style.setProperty('--lvl', level);
  if (input) input.placeholder = st === 'listening' ? 'Escuchando… habla y haz una pausa al terminar' : st === 'transcribing' ? 'Entendiendo lo que dijiste…' : 'Escribe o toca el micrófono para hablar';
}

async function toggleMic(el, { fromWake = false, fresh = false } = {}) {
  if (micState === 'listening') { mic?.stop(); return; }
  if (micState === 'transcribing' || busy) return;
  const ok = await canDictate();
  if (!ok.ok) { toast(ok.why, { ms: 5000 }); sound('error'); resumeWake(); return; }
  stopSpeaking();
  const fromFace = faceOpen();
  const sess = faceSession();
  const faceGone = () => fromFace && (!faceOpen() || faceSession() !== sess);
  await pauseWake({ fresh });
  // Al despertar la tableta la app tarda un momento en verse: se espera antes de escuchar
  const visibleNow = faceMini() ? true : await waitVisible();
  // La carita se cerró mientras se preparaba el micrófono, o la pantalla sigue apagada: no se empieza a escuchar
  if (faceGone() || !visibleNow) { resumeWake(); return; }
  try {
    if (!fromWake) sound('start'); // con "Aries" ya sonó al activarse
    // Carita chiquita sobre otra app: escucha la tableta (dictado de Android o grabación + Whisper)
    if (faceMini() && AriesNative) {
      const done = AriesNative.bubbleListen().then(async (r) => (r.audio ? transcribeB64(r.audio) : String(r.text || '').trim()));
      mic = { done, stop: () => AriesNative.bubbleStopListen().catch(() => {}) };
    } else mic = await listen({ onLevel: (l) => { if (micState === 'listening') { setMic(el, 'listening', l); faceEvent('listening', { level: l }); } }, onStopped: () => { setMic(el, 'transcribing'); faceEvent('transcribing'); } });
    if (faceGone()) { mic.stop(); }
    setMic(el, 'listening');
    faceEvent('listening', { level: 0 });
    mic.done.then(() => {}, () => {});
    // Vigilante: se cierra el micrófono si cambia la pantalla, se cerró la carita o pasa el tiempo máximo
    const started = Date.now();
    const maxMs = fromFace ? 25000 : 65000;
    const watch = setInterval(() => { if (micState === 'listening' && (!el.isConnected || faceGone() || reallyHidden() || Date.now() - started > maxMs)) mic?.stop(); }, 500);
    const doneP = mic.done;
    // cuando termina de grabar (silencio o toque), pasa a transcribir
    let hung = false;
    const text = await Promise.race([doneP, new Promise((r) => setTimeout(() => { hung = true; r(''); }, maxMs + 8000))]).finally(() => clearInterval(watch));
    if (hung) mic?.stop(); // el reconocedor no respondió: se apaga a la fuerza
    if (faceGone()) { setMic(el, 'idle'); mic = null; resumeWake(); return; }
    setMic(el, 'idle');
    mic = null;
    if (!text) { if (faceOpen()) faceEvent('nothing'); else toast('No te escuché. Intenta de nuevo.'); resumeWake(); return; }
    const input = el.querySelector('[data-in]');
    if (input) input.value = '';
    send(el, text, { byVoice: true });
  } catch (e) {
    setMic(el, 'idle');
    mic = null;
    resumeWake();
    toast(e.message || 'No se pudo usar el micrófono', { ms: 5000 });
    faceEvent('error', { text: e.message || 'No se pudo usar el micrófono' });
    sound('error');
  }
}

function draw(el) {
  const box = el.querySelector('[data-msgs]');
  if (!box) return;
  box.innerHTML = chat.length ? chat.map((m, i) => m.role === 'user'
    ? `<div class="msg me">${esc(m.content)}</div>`
    : `<div class="msg ai ${m.error ? 'err' : ''}">${md(m.content)}${m.did ? `<div class="tiny faint" style="margin-top:6px">${esc(m.did)}</div>` : ''}${(m.actions || []).length ? `<div class="acts">${m.actions.map((a) => { const L = actionLabel(a); return `<div class="act">${icon(L.ic, 17)}<div class="grow"><div class="title">${esc(L.t)}</div>${L.s ? `<div class="meta">${esc(L.s)}</div>` : ''}</div>${a._done ? `<span class="pill ok">${icon('check', 12)} ${a.tipo === 'recordar' ? 'Recordado' : INSTANT.has(a.tipo) ? 'Hecho' : a.tipo === 'editar' ? 'Cambiado' : a.tipo === 'borrar' ? 'Borrado' : 'Agregado'}</span>${a._before ? `<button class="btn ghost sm" data-undo="${i}:${esc(a._id)}">Deshacer</button>` : ''}` : a._dropped ? '<span class="pill">Descartado</span>' : `<button class="btn sm ${a.tipo === 'borrar' ? 'danger' : 'primary'}" data-act="${i}:${esc(a._id)}">${a.tipo === 'editar' ? 'Cambiar' : a.tipo === 'borrar' ? 'Borrar' : 'Agregar'}</button>`}</div>`; }).join('')}${m.actions.filter((a) => !a._done && !a._dropped && a.tipo !== 'borrar').length > 1 ? `<button class="btn sm" data-actall="${i}" style="align-self:flex-start">Aceptar todo</button>` : ''}</div>` : ''}</div>`).join('')
    + (busy ? `<div class="msg ai typing"><span></span><span></span><span></span></div>` : '')
    : `<div class="empty">${icon('sparkles', 30)}<div>Pregúntame por tu semana, pídeme que agende algo o cuéntame qué comiste.</div></div>`;
  box.scrollTop = box.scrollHeight;
  el.querySelector('[data-send]').disabled = busy;
}

export function render(el) {
  currentEl = el;
  const cfg = aiConfig();
  if (!aiReady()) {
    if (voicePending) { voicePending = false; faceEvent('error', { text: 'Primero configura el asistente en Ajustes → Asistente de IA.' }); }
    el.innerHTML = `<div class="page-head"><div><div class="sub">Con inteligencia artificial</div><h1>Asistente</h1></div></div>
      <div class="card">${`<div class="empty">${icon('sparkles', 34)}<h2>Configura tu asistente</h2><p class="muted" style="max-width:520px">Elige un proveedor de IA y pega tu clave. Groq y Gemini tienen planes gratuitos; Claude se paga por uso. La clave se guarda solo en este dispositivo.</p><button class="btn primary" data-goset>Ir a Ajustes → Asistente</button></div>`}</div>`;
    el.onclick = (e) => { if (e.target.closest('[data-goset]')) { window.go('ajustes'); setTimeout(() => document.querySelector('[data-aicard]')?.scrollIntoView({ behavior: 'smooth' }), 150); } };
    return;
  }
  el.innerHTML = `<div class="page-head"><div><div class="sub">${esc(isAuto(cfg) ? 'La IA más inteligente disponible' : PROVIDERS[cfg.provider].name)} · conoce tus materias, tareas, agenda, dieta, gimnasio y negocio</div><h1>Asistente</h1></div>
    <div class="head-actions"><button class="btn ghost sm" data-vmode title="Cuándo leer las respuestas en voz alta">${icon(voiceMode === 'apagada' ? 'volume-off' : 'volume', 15)} ${VOICE_MODES[voiceMode]}</button><button class="btn ghost sm" data-clear>${icon('trash', 15)} Borrar chat</button></div></div>
    <div class="card chatcard">
      <div class="msgs" data-msgs></div>
      <div class="chips" data-sugg>${SUGGEST.map((s) => `<button class="chip" data-s="${esc(s)}">${esc(s)}</button>`).join('')}</div>
      <form class="chatbar" data-form><button type="button" class="btn icon mic ${micState}" data-mic aria-label="Hablar">${icon('microphone', 20)}</button><button type="button" class="btn icon" data-photo aria-label="Leer una foto" title="Leer una foto: horario, factura, tablero…">${icon('camera', 20)}</button><textarea data-in rows="1" placeholder="Escribe o toca el micrófono para hablar"></textarea><button class="btn primary icon" data-send aria-label="Enviar">${icon('send', 18)}</button></form>
      <p class="tiny faint">Lo que preguntes se envía a ${esc(isAuto(cfg) ? ['gemini', 'groq'].filter((k) => cfg.keys[k]).map((k) => PROVIDERS[k].name).join(' o ') : PROVIDERS[cfg.provider].name)} junto con un resumen de tus datos para poder responder. Revisa las acciones antes de agregarlas.</p>
    </div>`;
  draw(el);
  const input = el.querySelector('[data-in]');
  input.addEventListener('input', () => { input.style.height = 'auto'; input.style.height = Math.min(160, input.scrollHeight) + 'px'; });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); const v = input.value; input.value = ''; input.style.height = 'auto'; send(el, v); } });
  el.querySelector('[data-form]').addEventListener('submit', (e) => { e.preventDefault(); const v = input.value; input.value = ''; send(el, v); });
  el.onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if ('mic' in b.dataset) toggleMic(el);
    else if ('vmode' in b.dataset) {
      const order = ['dictado', 'siempre', 'apagada'];
      voiceMode = order[(order.indexOf(voiceMode) + 1) % 3];
      try { localStorage.setItem(VOICE_LS, voiceMode); } catch { /* */ }
      if (voiceMode === 'apagada') stopSpeaking();
      b.innerHTML = `${icon(voiceMode === 'apagada' ? 'volume-off' : 'volume', 15)} ${VOICE_MODES[voiceMode]}`;
      toast(voiceMode === 'dictado' ? 'Responderé en voz alta cuando me hables' : voiceMode === 'siempre' ? 'Leeré todas las respuestas en voz alta' : 'Respuestas solo en texto');
    }
    else if (b.dataset.s) send(el, b.dataset.s);
    else if ('clear' in b.dataset) { chat = []; saveChat(); draw(el); }
    else if ('photo' in b.dataset) sendPhoto(el);
    else if (b.dataset.undo) {
      const [mi, aid] = b.dataset.undo.split(':');
      const a = chat[Number(mi)]?.actions.find((x) => x._id === aid);
      if (a) { try { undoEdit(a); a._done = false; a._dropped = true; delete a._before; saveChat(); sound('tap'); toast('Listo, quedó como antes'); commit(); } catch (err) { toast(err.message); } }
    }
    else if (b.dataset.act || b.dataset.actall) {
      const [mi, aid] = (b.dataset.act || b.dataset.actall + ':').split(':');
      const m = chat[Number(mi)];
      const list = aid ? m.actions.filter((a) => a._id === aid) : m.actions.filter((a) => !a._done && !a._dropped && a.tipo !== 'borrar');
      let ok = 0;
      for (const a of list) { try { runAction(a); a._done = true; delete a._dropped; ok++; } catch (err) { toast(`No se pudo: ${actionLabel(a)?.t || ''}${err?.message ? ' (' + err.message + ')' : ''}`); } }
      if (ok) { sound('complete'); toast(ok === 1 ? { editar: 'Cambiado', borrar: 'Borrado' }[list[0].tipo] || 'Agregado' : `${ok} elementos listos`, { icon: 'check' }); }
      saveChat();
      commit();
    }
  };
  if (queued) { const q = queued; queued = ''; setTimeout(() => send(el, q), 0); }
  else if (voicePending) { voicePending = false; setTimeout(() => toggleMic(el, { fromWake: true, fresh: true }), 0); }
  else if (window.innerWidth > 860) input.focus();
}
