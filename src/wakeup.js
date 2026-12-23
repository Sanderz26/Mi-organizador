// Levantarse de verdad: misión matemática para apagar, "¿sigues despierto?" y arranque del día.
import { state, upsert, commit } from './store.js';
import { icon } from './icons.js';
import { esc, norm, todayKey } from './util.js';
import { sound } from './sound.js';
import { listen, speak, stopSpeaking, canDictate } from './voice.js';
import { pauseWake, resumeWake } from './wakeword.js';
import { describeTask, lower } from './spoken.js';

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

// Solo se anota si lo pides: "anótalo", "ponlo en tareas", "agrégalo", "recuérdamelo"…
const ORDER = /[,.;]?\s*(?:y\s+)?(?:por favor\s+)?\b(?:an[oó]ta(?:lo|la|me(?:lo|la)?)?|ap[uú]nta(?:lo|la|me(?:lo|la)?)|agr[eé]ga(?:lo|la|me(?:lo|la)?)?|gu[aá]rda(?:lo|la|me(?:lo|la)?)|recu[eé]rda(?:me(?:lo|la)?)|(?:p[oó]n(?:lo|la|me(?:lo|la)?)?|cr[eé]a(?:lo|la|me)?|m[eé]te(?:lo|la)?)(?=[^.]*\btareas?\b))(?![a-záéíóúñ])(?:\s+(?:eso|esto))?(?:\s+(?:en|a|como)\s+(?:mis\s+|las\s+|una\s+|la\s+)?tareas?)?(?:\s+por favor)?[:,]?\s*/i;
export const asksToSave = (t) => ORDER.test(String(t || ''));
export const withoutOrder = (t) => String(t || '').replace(ORDER, ' ').replace(/^\s*(?:que\s+)/i, '').replace(/\s+/g, ' ').trim();

/** Tarea pendiente que ya habla de eso */
export function sameTask(title) {
  const w = norm(title).split(/\W+/).filter((x) => x.length > 3);
  return state.tasks.find((t) => !t.done && (norm(t.title) === norm(title) || (w.length > 1 && w.every((x) => norm(t.title).includes(x)))));
}
/** Lo guarda como tarea de hoy (si ya existía, la pasa para hoy) */
export function saveFirst(text) {
  const title = cleanFirst(withoutOrder(text));
  if (!title) return '';
  const same = sameTask(title);
  if (same) { same.due = todayKey(); same.priority = 'alta'; }
  else upsert('tasks', { title, due: todayKey(), dueTime: '', subjectId: '', category: 'general', priority: 'alta', reminderMins: null, done: false, created: todayKey(), subtasks: [] });
  commit();
  return same ? same.title : title;
}

/** ¿Dice que se va ya? "voy a salir", "ya me voy", "voy para la universidad" (no "voy a salir mañana") */
export function isLeaving(t) {
  const s = norm(t);
  if (/\b(dormir|acostar\w*|siesta|cama)\b/.test(s) || /\bno (voy|me voy|salgo|pienso|quiero)\b/.test(s) || /\b(manana|mas tarde|luego|despues|esta (tarde|noche)|por la (tarde|noche)|al rato|a las? \d)/.test(s)) return false;
  return /\b((voy|vamos) (ya )?(a salir|saliendo|de salida|para|pal?|al? (la )?(u|universidad|clases?|calle|tienda|trabajo|gym|gimnasio|parque|medico|centro|supermercado|mercado|playa|biblioteca|correr|trotar|caminar)\b)|(me voy|nos vamos)(?! a (?!salir|la |clase))|salgo|estoy saliendo|estoy por salir|tengo que (salir|irme)|me toca (salir|irme)|ya (sali|estoy (afuera|en la calle)))\b/.test(s);
}

/** Resumen del día y "¿qué vas a hacer primero?" */
export function askFirstTask(el, text, { alive, onDone, check }) {
  const mid = el.querySelector('.face-mid'), bar = el.querySelector('.alarm-btns');
  mid.innerHTML = `<div class="alarm-ic">${icon('sun', 40)}</div><div class="face-reply">${esc(text)}</div><div class="alarm-label" style="color:var(--ink);font-weight:500">¿Qué vas a hacer primero?</div>
    <form class="mission-first" data-ff><button type="button" class="btn icon" data-fm aria-label="Hablar">${icon('microphone', 20)}</button><input data-fi placeholder="Dímelo o escríbelo" autocomplete="off"><button class="btn primary">Listo</button></form><div class="small muted" data-fs style="min-height:20px"></div>
    ${check?.pending() ? `<div class="small muted" data-chk>En unos minutos te pregunto si sigues despierto. <button type="button" class="btn sm" data-chkoff>${icon('alarm-off', 15)} Hoy no me preguntes</button></div>` : ''}`;
  const noCheck = () => { if (!check?.cancel()) return false; const c = mid.querySelector('[data-chk]'); if (c) c.textContent = 'Listo, hoy no te pregunto si sigues despierto.'; return true; };
  mid.querySelector('[data-chkoff]')?.addEventListener('click', () => { noCheck(); sound('tap'); });
  bar.style.display = '';
  bar.innerHTML = '<button class="btn ghost" data-fskip>Ahora no</button>';
  const input = mid.querySelector('[data-fi]'), st = mid.querySelector('[data-fs]');
  let mic = null, over = false;
  const finish = () => { if (over) return; over = true; mic?.stop(); resumeWake(); onDone(); };
  const answer = (v) => {
    if (over) return;
    const order = asksToSave(v), title = cleanFirst(withoutOrder(v));
    if (!title) return;
    mic?.stop();
    sound('complete');
    // Si se va, la alarma no vuelve a sonar sola en la casa
    const bye0 = isLeaving(v) && noCheck() ? ' Como vas a salir, ya no te pregunto si sigues despierto.' : '';
    mid.querySelector('[data-ff]').style.display = 'none';
    if (order) {
      const t = saveFirst(v);
      st.textContent = `Anotado en tus tareas de hoy: ${t}`;
      bar.innerHTML = '';
      speak(`Listo, anoté ${lower(t)} en tus tareas de hoy.${bye0} ¡Que tengas buen día!`, () => setTimeout(finish, 1200)).catch(finish);
      return;
    }
    const known = sameTask(title);
    st.textContent = `Primero: ${title}`;
    bar.innerHTML = known ? '' : `<button class="btn" data-fsave>${icon('plus', 17)} Anotar en tareas</button><button class="btn ghost" data-fend>Cerrar</button>`;
    let bye = 0;
    if (!known) {
      bar.querySelector('[data-fend]').onclick = finish;
      bar.querySelector('[data-fsave]').onclick = () => { clearTimeout(bye); saveFirst(title); st.textContent = `Anotado en tus tareas de hoy: ${title}`; bar.innerHTML = ''; stopSpeaking(); setTimeout(finish, 1200); };
    }
    speak(known ? `Buena idea, ya la tienes en tus tareas. ${describeTask(known)}${bye0} ¡Que tengas buen día!` : `Perfecto${bye0 ? '' : `, empieza por ${lower(title)}`}.${bye0} ¡Que tengas buen día!`, () => { bye = setTimeout(finish, known ? 1200 : 5000); }).catch(finish);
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
      if (t) { input.value = t; answer(t); } else st.textContent = 'No te escuché. Toca el micrófono o escríbelo.';
    } catch { mic = null; if (!over) st.textContent = 'No pude usar el micrófono. Escríbelo.'; }
  };
  mid.querySelector('[data-ff]').onsubmit = (e) => { e.preventDefault(); if (input.value.trim()) answer(input.value); };
  mid.querySelector('[data-fm]').onclick = hear;
  bar.querySelector('[data-fskip]').onclick = finish;
  (async () => {
    await pauseWake();
    speak(`${text} ¿Qué vas a hacer primero?`, () => { if (!over && alive() && !input.value && document.activeElement !== input) hear(); }).catch(() => {});
  })();
}
