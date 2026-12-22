// Levantarse de verdad: misión matemática para apagar, "¿sigues despierto?" y arranque del día.
import { state, upsert, commit } from './store.js';
import { icon } from './icons.js';
import { esc, norm, todayKey } from './util.js';
import { sound } from './sound.js';
import { listen, speak, stopSpeaking, canDictate } from './voice.js';
import { pauseWake, resumeWake } from './wakeword.js';

const TOTAL = 3;
const IDLE = 25000; // sin tocar nada, vuelve a todo volumen
const rnd = (a, b) => a + Math.floor(Math.random() * (b - a + 1));

/** Operación de dificultad media: { text, ans } */
export function problem() {
  const k = rnd(0, 2);
  if (k === 0) { const a = rnd(13, 49), b = rnd(4, 9); return { text: `${a} × ${b}`, ans: a * b }; }
  if (k === 1) { const a = rnd(210, 690), b = rnd(67, 198); return { text: `${a} − ${b}`, ans: a - b }; }
  const a = rnd(148, 589), b = rnd(127, 398);
  return { text: `${a} + ${b}`, ans: a + b };
}

/** Pone la misión en la pantalla de la alarma. level(k): volumen de la alarma (0 a 1) */
export function startMission(el, { level, alive, onDone }) {
  const mid = el.querySelector('.face-mid'), bar = el.querySelector('.alarm-btns');
  if (el.dataset.mission) return;
  el.dataset.mission = '1';
  let done = 0, val = '', p = problem(), idle = 0, locked = false;
  const quiet = () => { level(0.15); clearTimeout(idle); idle = setTimeout(() => { if (alive()) level(1); }, IDLE); };
  mid.innerHTML = `<div class="small muted" data-mstep></div><div class="mission-q num" data-mq></div><div class="mission-a num" data-ma></div><div class="small" data-mmsg style="min-height:22px"></div>
    <div class="mission-pad">${['1', '2', '3', '4', '5', '6', '7', '8', '9', '⌫', '0', 'ok'].map((k) => `<button class="btn ${k === 'ok' ? 'primary' : ''}" data-k="${k}" aria-label="${k === 'ok' ? 'Responder' : k === '⌫' ? 'Borrar' : k}">${k === 'ok' ? icon('check', 24) : k}</button>`).join('')}</div>`;
  bar.style.display = 'none';
  const draw = () => {
    mid.querySelector('[data-mstep]').textContent = `Para apagarla, resuelve ${TOTAL} operaciones · ${done} de ${TOTAL}`;
    mid.querySelector('[data-mq]').textContent = p.text;
    mid.querySelector('[data-ma]').textContent = val || '…';
  };
  const msg = (t, bad) => { const m = mid.querySelector('[data-mmsg]'); m.textContent = t; m.style.color = bad ? 'var(--bad)' : 'var(--good, var(--accent))'; };
  const finish = () => { clearTimeout(idle); document.removeEventListener('keydown', onKey, true); };
  const press = (k) => {
    if (!alive()) { finish(); return; }
    if (locked) return;
    if (k === '⌫') val = val.slice(0, -1);
    else if (k === 'ok') {
      if (!val) return;
      if (Number(val) === p.ans) {
        done++; val = '';
        if (done >= TOTAL) { finish(); bar.style.display = ''; onDone(); return; }
        p = problem(); msg('Bien, sigue.'); quiet(); draw(); return;
      }
      // Fallaste: a todo volumen un momento y otra operación
      val = ''; p = problem(); msg('No era. Va otra.', true); clearTimeout(idle); level(1); locked = true; sound('error');
      setTimeout(() => { locked = false; }, 1500);
      draw(); return;
    } else if (val.length < 5) val += k;
    quiet(); draw();
  };
  const onKey = (e) => {
    if (!alive()) { finish(); return; }
    const k = /^[0-9]$/.test(e.key) ? e.key : e.key === 'Backspace' ? '⌫' : e.key === 'Enter' ? 'ok' : '';
    if (k) { e.preventDefault(); e.stopPropagation(); press(k); }
  };
  document.addEventListener('keydown', onKey, true);
  mid.querySelector('.mission-pad').onclick = (e) => { const b = e.target.closest('[data-k]'); if (b) { b.blur(); press(b.dataset.k); } };
  quiet();
  draw();
}

/** "¿Sigues despierto?" durante 60 s. Devuelve una función para cerrarla. */
export function startCheck(a, { onAwake, onTimeout }) {
  const el = document.createElement('div');
  el.className = 'face-ov alarm-ov';
  el.innerHTML = `<div class="face-mid"><div class="alarm-ic">${icon('sun', 44)}</div><div class="alarm-label" style="font-size:28px;color:var(--ink)">¿Sigues despierto?</div>
    <div class="face-reply">Toca el botón o dime que sí. Si no, la alarma vuelve a sonar en <b class="num" data-left>60</b> segundos.</div></div>
    <div class="alarm-btns"><button class="btn primary lg" data-awake>${icon('check', 20)} Sí, estoy despierto</button></div>`;
  document.body.appendChild(el);
  document.body.classList.add('face-on');
  let open = true, mic = null;
  const end = Date.now() + 60000;
  const close = () => {
    if (!open) return;
    open = false;
    clearInterval(timer);
    mic?.stop();
    stopSpeaking();
    resumeWake();
    el.classList.add('closing');
    setTimeout(() => el.remove(), 220);
    if (!document.querySelector('.face-ov:not(.closing)')) document.body.classList.remove('face-on');
  };
  const awake = () => { if (!open) return; close(); sound('complete'); onAwake(); };
  const timer = setInterval(() => {
    const left = Math.max(0, Math.ceil((end - Date.now()) / 1000));
    const n = el.querySelector('[data-left]');
    if (n) n.textContent = left;
    if (!left) { clearInterval(timer); onTimeout(); setTimeout(close, 4000); }
  }, 500);
  el.querySelector('[data-awake]').onclick = awake;
  // Pregunta y escucha: cualquier respuesta que no sea un "no" cuenta
  (async () => {
    await pauseWake();
    for (let i = 0; i < 2 && open && end - Date.now() > 15000; i++) {
      await new Promise((r) => { setTimeout(() => (open ? speak(i ? '¿Me oyes? ¿Sigues despierto?' : '¿Sigues despierto?', r).catch(r) : r()), i ? 0 : 1500); });
      if (!open || !(await canDictate()).ok || !open) return;
      try {
        mic = await listen({ onLevel: () => {}, onStopped: () => {} });
        if (!open) { mic.stop(); return; }
        const t = norm(await mic.done);
        mic = null;
        if (open && t && !/^no\b/.test(t.trim())) { awake(); return; }
      } catch { return; } // sin micrófono: queda el botón
    }
  })();
  return close;
}

/** Limpia lo que dijo: "voy a estudiar cálculo" → "Estudiar cálculo" */
export function cleanFirst(t) {
  const s = String(t || '').trim().replace(/[.!]+$/, '').replace(/^(?:(?:bueno|pues|eh+|mmm+|ah|a ver|creo que|yo|hoy|primero|lo primero(?: que (?:voy a hacer|har[eé]))?(?: es)?|voy a(?: ir a)?|quiero|tengo que|me toca|empezar (?:con|por)|empiezo (?:con|por))[,:]?\s+)+/i, '').trim();
  return s ? s[0].toUpperCase() + s.slice(1, 120) : '';
}

/** Guarda lo primero del día: si ya era una tarea pendiente la pone para hoy; si no, la crea */
export function saveFirst(text) {
  const title = cleanFirst(text);
  if (!title) return '';
  const w = norm(title).split(/\W+/).filter((x) => x.length > 3);
  const same = state.tasks.find((t) => !t.done && (norm(t.title) === norm(title) || (w.length > 1 && w.every((x) => norm(t.title).includes(x)))));
  if (same) { same.due = todayKey(); same.priority = 'alta'; }
  else upsert('tasks', { title, due: todayKey(), dueTime: '', subjectId: '', category: 'personal', priority: 'alta', reminderMins: null, done: false, created: todayKey(), subtasks: [] });
  commit();
  return same ? same.title : title;
}

/** Resumen del día y "¿qué vas a hacer primero?" */
export function askFirstTask(el, text, { alive, onDone }) {
  const mid = el.querySelector('.face-mid'), bar = el.querySelector('.alarm-btns');
  mid.innerHTML = `<div class="alarm-ic">${icon('sun', 40)}</div><div class="face-reply">${esc(text)}</div><div class="alarm-label" style="color:var(--ink);font-weight:500">¿Qué vas a hacer primero?</div>
    <form class="mission-first" data-ff><button type="button" class="btn icon" data-fm aria-label="Hablar">${icon('microphone', 20)}</button><input data-fi placeholder="Dímelo o escríbelo" autocomplete="off"><button class="btn primary">Listo</button></form><div class="small muted" data-fs style="min-height:20px"></div>`;
  bar.style.display = '';
  bar.innerHTML = '<button class="btn ghost" data-fskip>Ahora no</button>';
  const input = mid.querySelector('[data-fi]'), st = mid.querySelector('[data-fs]');
  let mic = null, over = false;
  const finish = () => { if (over) return; over = true; mic?.stop(); resumeWake(); onDone(); };
  const save = (v) => {
    if (over) return;
    const t = saveFirst(v);
    if (!t) return;
    mic?.stop();
    sound('complete');
    st.textContent = `Quedó como tu primera tarea: ${t}`;
    mid.querySelector('[data-ff]').style.display = 'none';
    bar.innerHTML = '';
    speak('Listo, empieza por eso. ¡Que tengas buen día!', () => setTimeout(finish, 1200)).catch(finish);
  };
  const hear = async () => {
    if (mic) { mic.stop(); return; }
    if (!(await canDictate()).ok) return;
    try {
      await stopSpeaking();
      mic = await listen({ onLevel: () => {}, onStopped: () => { st.textContent = 'Entendiendo…'; } });
      if (over || !alive()) { mic.stop(); return; }
      st.textContent = 'Te escucho…';
      const t = await mic.done;
      mic = null;
      if (over || !alive()) return;
      if (t) { input.value = t; save(t); } else st.textContent = 'No te escuché. Toca el micrófono o escríbelo.';
    } catch { mic = null; if (!over) st.textContent = 'No pude usar el micrófono. Escríbelo.'; }
  };
  mid.querySelector('[data-ff]').onsubmit = (e) => { e.preventDefault(); if (input.value.trim()) save(input.value); };
  mid.querySelector('[data-fm]').onclick = hear;
  bar.querySelector('[data-fskip]').onclick = finish;
  (async () => {
    await pauseWake();
    speak(`${text} ¿Qué vas a hacer primero?`, () => { if (!over && alive() && !input.value && document.activeElement !== input) hear(); }).catch(() => {});
  })();
}
