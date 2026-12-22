// Examen oral: Aries pregunta con tus apuntes, escucha (o lees y escribes), corrige y anota lo que hay que repasar.
import { state, commit, upsert, activeSubjects, find, subjectName } from '../store.js';
import { icon } from '../icons.js';
import { esc, openModal, formModal, toast, norm, todayKey } from '../util.js';
import { aiReady, complete, parseJsonReply } from '../ai.js';
import { matchNotes } from '../context.js';
import { readDocText } from '../docs.js';
import { listen, speak, stopSpeaking, canDictate } from '../voice.js';
import { pauseWake, resumeWake } from '../wakeword.js';
import { awardStudy } from '../timer.js';
import { sound } from '../sound.js';

const ROOM = 7000;
/** Reúne el material: apuntes de la materia (y el texto de sus archivos) */
async function material(subjectId, topic) {
  let notes = state.notes.filter((n) => n.subjectId === subjectId);
  if (topic) { const m = matchNotes(topic, []).map((x) => x.n).filter((n) => n.subjectId === subjectId); if (m.length) notes = m; }
  notes.sort((a, b) => (b.updated || b.date || '').localeCompare(a.updated || a.date || ''));
  let text = '';
  for (const n of notes) {
    if (text.length >= ROOM) break;
    if ((n.body || '').trim()) text += `\n## ${n.title}\n${n.body}`;
    for (const id of n.fileIds || []) {
      if (text.length >= ROOM) break;
      const f = find('files', id);
      if (!f || !/\.(pdf|docx|pptx|txt|md)$/i.test(f.name || '')) continue;
      try { text += `\n## ${f.name}\n${await readDocText({ src: 'app', meta: f, name: f.name, mime: f.mime }, 5000)}`; } catch { /* archivo ilegible */ }
    }
  }
  return text.slice(0, ROOM).trim();
}

export async function oralDialog(preset = {}) {
  if (!aiReady()) { toast('Primero configura el asistente en Ajustes → Asistente.'); return; }
  const subs = activeSubjects().length ? activeSubjects() : state.subjects;
  if (!subs.length) { toast('Primero agrega una materia en Estudio.'); return; }
  const v = await formModal({
    title: 'Examen oral', submitLabel: 'Empezar',
    fields: [
      { name: 'subjectId', label: 'Materia', type: 'select', value: preset.subjectId || subs[0].id, options: subs.map((s) => ({ v: s.id, l: s.name })) },
      { name: 'topic', label: 'Tema (opcional)', type: 'text', value: preset.topic || '', placeholder: 'Todo lo que hay en mis apuntes' },
      { name: 'n', label: 'Preguntas', type: 'select', value: 5, options: [3, 5, 8, 10] },
    ],
  });
  if (v) openOral({ subjectId: v.subjectId, topic: v.topic, n: Number(v.n) });
}

export async function openOral({ subjectId, topic = '', n = 5 }) {
  n = Math.max(1, Math.min(10, Number(n) || 5));
  const name = subjectName(subjectId);
  let alive = true, mic = null, recording = false, step = 0;
  const started = Date.now();
  const results = [];
  let questions = [];
  await pauseWake();
  const ov = openModal({ title: `Examen oral · ${name}`, wide: true, body: `<div class="oral" data-oral></div>` });
  ov.addEventListener('closed', () => { alive = false; mic?.stop(); stopSpeaking(); if (results.length && results.length < questions.length) save(false); resumeWake(); });
  const box = ov.querySelector('[data-oral]');
  const wait = (t) => { box.innerHTML = `<div class="empty">${icon('sparkles', 28)}<div>${esc(t)}</div></div>`; };
  const fail = (m, retry) => { box.innerHTML = `<div class="empty">${icon('alert-triangle', 28)}<div>${esc(m)}</div><button class="btn primary" data-retry>Intentar de nuevo</button></div>`; box.querySelector('[data-retry]').onclick = retry; };
  const say = (t) => new Promise((r) => { speak(t, r).catch(r); });

  async function prepare() {
    wait('Preparando las preguntas con tus apuntes…');
    try {
      const mat = await material(subjectId, topic);
      const topics = state.topics.filter((t) => t.subjectId === subjectId).map((t) => t.name).join(', ');
      if (!mat && !topics && !topic) { box.innerHTML = `<div class="empty">${icon('notes', 28)}<div>No tienes apuntes ni temas de ${esc(name)}. Agrega alguno y te hago el examen.</div></div>`; return; }
      const r = parseJsonReply(await complete({
        system: `Eres un profesor universitario que hace exámenes orales en español. Haz ${n} preguntas variadas que se puedan responder hablando en 1 a 3 frases (conceptos, porqués, cuándo se usa algo, qué pasa si…), de fácil a difícil. No pidas desarrollar cálculos largos ni leer fórmulas complicadas.${mat ? ' Usa SOLO lo que está en los apuntes.' : ' No hay apuntes: usa conocimiento general de los temas.'} Responde solo JSON: {"preguntas":[{"pregunta":"...","respuesta":"respuesta correcta corta","tema":"tema en 2 a 5 palabras"}]}`,
        messages: [{ role: 'user', content: `Materia: ${name}.${topic ? ` Tema: ${topic}.` : ''} Temas de la materia: ${topics || 'no hay lista'}.\n\n${mat ? 'Apuntes:\n' + mat : ''}` }], maxTokens: 1600, effort: 'medium',
      }));
      questions = (r.preguntas || []).filter((q) => q?.pregunta).slice(0, n);
      if (!questions.length) throw new Error('No pude armar las preguntas.');
      if (!alive) return;
      if (!mat) toast('No hay apuntes con texto de esta materia: las preguntas son de conocimiento general.', { ms: 6000 });
      ask();
    } catch (e) { if (alive) fail(e.message || 'No se pudo preparar el examen.', prepare); }
  }

  function ask() {
    const q = questions[step];
    box.innerHTML = `<div class="small muted">Pregunta ${step + 1} de ${questions.length} · ${esc(q.tema || '')}</div>
      <div class="oral-q">${esc(q.pregunta)}</div>
      <textarea data-ans rows="3" placeholder="Toca el micrófono y responde, o escribe aquí"></textarea>
      <div class="split" style="margin-top:10px;gap:8px"><button class="btn" data-omic>${icon('microphone', 17)} <span>Responder hablando</span></button><button class="btn ghost" data-again>${icon('volume', 16)} Repetir</button><div class="spacer"></div><button class="btn ghost" data-skip>No sé</button><button class="btn primary" data-ok>Responder</button></div>`;
    const ans = box.querySelector('[data-ans]');
    box.querySelector('[data-ok]').onclick = () => { if (ans.value.trim()) grade(ans.value.trim()); };
    box.querySelector('[data-skip]').onclick = () => grade('');
    box.querySelector('[data-again]').onclick = () => say(q.pregunta);
    box.querySelector('[data-omic]').onclick = hear;
    const mine = step;
    say(q.pregunta).then(() => { if (alive && step === mine && box.contains(ans) && !ans.value && document.activeElement !== ans) hear(); });
  }

  async function hear() {
    if (recording) { mic?.stop(); return; }
    const ans = box.querySelector('[data-ans]'), b = box.querySelector('[data-omic]');
    if (!ans) return;
    const ok = await canDictate();
    if (!ok.ok) { toast(ok.why, { ms: 5000 }); return; }
    recording = true;
    await stopSpeaking();
    const label = (t) => { if (b?.isConnected) b.querySelector('span').textContent = t; };
    try {
      mic = await listen({ onLevel: () => {}, onStopped: () => label('Entendiendo…') });
      if (!alive) { mic.stop(); return; }
      b.classList.add('primary'); label('Te escucho… (toca al terminar)');
      const text = await mic.done;
      if (alive && ans.isConnected && text) { ans.value = text; grade(text); }
      else if (alive && !text) toast('No te escuché. Toca el micrófono para intentar otra vez.');
    } catch (e) { if (alive) toast(e.message || 'No se pudo usar el micrófono'); }
    finally { recording = false; mic = null; b?.classList.remove('primary'); label('Responder hablando'); }
  }

  let grading = false;
  async function grade(text) {
    if (grading) return;
    grading = true;
    mic?.stop();
    stopSpeaking();
    const q = questions[step];
    try {
      let g = { puntaje: 0, comentario: `La respuesta es: ${q.respuesta}` };
      if (text) {
        wait('Revisando tu respuesta…');
        g = parseJsonReply(await complete({ system: 'Calificas respuestas orales de un estudiante. Sé justo: valora la idea, no las palabras exactas, y ten en cuenta que el texto viene de dictado y puede tener errores de transcripción. Responde solo JSON: {"puntaje": 0 a 1 (0, 0.5 o 1), "comentario": "una o dos frases habladas y cercanas: di si estuvo bien y qué faltó o cuál era la respuesta"}', messages: [{ role: 'user', content: `Pregunta: ${q.pregunta}\nRespuesta esperada: ${q.respuesta}\nRespuesta del estudiante: ${text}` }], maxTokens: 300 }));
      }
      if (!alive) return;
      const p = Math.max(0, Math.min(1, Number(g.puntaje) || 0));
      results.push({ q, text, p, c: String(g.comentario || q.respuesta) });
      sound(p >= 0.75 ? 'complete' : 'tap');
      const lastOne = step + 1 >= questions.length;
      box.innerHTML = `<div class="small muted">Pregunta ${step + 1} de ${questions.length}</div><div class="oral-q">${esc(q.pregunta)}</div>
        <span class="pill ${p >= 0.75 ? 'ok' : p >= 0.4 ? 'warn' : 'bad'}">${p >= 0.75 ? 'Bien' : p >= 0.4 ? 'A medias' : 'Por repasar'}</span>
        ${text ? `<p class="small muted" style="margin-top:10px">Tú: ${esc(text)}</p>` : ''}<p style="margin-top:8px">${esc(results.at(-1).c)}</p>
        <div class="split" style="margin-top:12px"><div class="spacer"></div><button class="btn primary" data-next>${lastOne ? 'Ver resultado' : 'Siguiente'}</button></div>`;
      let moved = false;
      const next = () => { if (moved || !alive) return; moved = true; stopSpeaking(); step++; if (lastOne) end(); else ask(); };
      box.querySelector('[data-next]').onclick = next;
      say(results.at(-1).c).then(() => setTimeout(next, 1200));
    } catch (e) { if (alive) fail(e.message || 'No se pudo calificar.', () => grade(text)); }
    finally { grading = false; }
  }

  /** Guarda el resultado como apunte y el tiempo como estudio */
  function save(full) {
    const total = results.reduce((a, r) => a + r.p, 0);
    const weak = [...new Set(results.filter((r) => r.p < 0.75).map((r) => r.q.tema || r.q.pregunta))];
    upsert('notes', { title: `Examen oral de ${name} (${todayKey()})`, subjectId, date: todayKey(), updated: todayKey(), fileIds: [],
      body: `Resultado: ${total.toLocaleString('es-CO')} de ${results.length}${full ? '' : ' (sin terminar)'}\n${weak.length ? 'Por repasar: ' + weak.join(', ') : 'Todo bien.'}\n\n` + results.map((r, i) => `${i + 1}. ${r.q.pregunta}\nTu respuesta: ${r.text || '(no sé)'}\n${r.p >= 0.75 ? 'Bien' : 'Respuesta correcta: ' + r.q.respuesta}`).join('\n\n') });
    const minutes = Math.min(120, Math.round((Date.now() - started) / 60000));
    if (minutes >= 3) awardStudy(upsert('studySessions', { subjectId, topicId: state.topics.find((t) => t.subjectId === subjectId && topic && norm(t.name) === norm(topic))?.id || '', date: todayKey(), minutes, note: 'Examen oral' }));
    commit();
    return { total, weak };
  }
  function end() {
    const { total, weak } = save(true);
    const pct = Math.round((total / results.length) * 100);
    box.innerHTML = `<div class="empty">${icon('school', 30)}<h2>${total.toLocaleString('es-CO')} de ${results.length}</h2><div>${weak.length ? 'Para repasar: ' + esc(weak.join(', ')) : 'Todo bien, dominas estos temas.'}</div><p class="tiny muted">Quedó guardado en tus apuntes de ${esc(name)}.</p></div>
      <div class="split">${weak.length ? `<button class="btn" data-task>${icon('plus', 15)} Crear tarea de repaso</button>` : ''}<div class="spacer"></div><button class="btn primary" data-end>Listo</button></div>`;
    box.querySelector('[data-end]').onclick = () => ov.close();
    const tb = box.querySelector('[data-task]');
    if (tb) tb.onclick = () => { const d = new Date(Date.now() + 864e5); upsert('tasks', { title: `Repasar ${name}: ${weak.slice(0, 4).join(', ')}`, due: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`, dueTime: '', subjectId, category: 'estudio', priority: 'media', reminderMins: null, done: false, created: todayKey(), subtasks: [] }); commit(); tb.disabled = true; tb.textContent = 'Tarea creada para mañana'; };
    say(`Terminamos. Sacaste ${pct} por ciento. ${weak.length ? 'Te falta repasar ' + weak.slice(0, 3).join(', ') + '.' : 'Muy bien, dominas estos temas.'}`);
  }
  prepare();
}
