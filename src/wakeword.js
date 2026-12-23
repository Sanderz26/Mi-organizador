// Activación por voz con la palabra "Aries".
// La detección es 100 % local (modelo Vosk en español): el audio no sale del dispositivo
// hasta que se reconoce la palabra; ahí empieza el dictado normal del asistente.
import { registerPlugin } from '@capacitor/core';
import { isWindows, isAndroid } from './platform.js';

// En la tableta, "Aries" lo escucha un servicio nativo de Android (funciona con la app cerrada y la pantalla apagada)
export const AriesNative = isAndroid ? registerPlugin('Aries') : null;
let nativeBound = false;

const LS = 'organizador-aries';
const MODEL_URL = 'https://raw.githubusercontent.com/ccoreilly/vosk-browser/gh-pages/models/vosk-model-small-es-0.3.tar.gz';
const DB = 'organizador-voz', STORE = 'modelos', KEY = 'vosk-es-0.3';

const WDEF = { on: false, sens: 0.8, mode: 'siempre', from: '07:00', to: '23:00' };
export function wakePrefs() { try { return { ...WDEF, ...JSON.parse(localStorage.getItem(LS) || '{}') }; } catch { return { ...WDEF }; } }
export function setWakePrefs(p) {
  try { localStorage.setItem(LS, JSON.stringify({ ...wakePrefs(), ...p })); } catch { /* */ }
  if ('sens' in p) restartMic('sensibilidad');
  if (AriesNative && wakePrefs().on && ('sens' in p || 'mode' in p || 'from' in p || 'to' in p)) { const w = wakePrefs(); AriesNative.configure({ sens: w.sens, mode: w.mode, from: w.from, to: w.to }).catch(() => {}); }
}

let status = { state: 'off' }; // off | downloading | loading | listening | paused | error
const listeners = new Set();
export const onWakeStatus = (fn) => listeners.add(fn);
export const wakeStatus = () => status;
const set = (s) => { status = s; listeners.forEach((fn) => fn(s)); };

// ---------- Modelo guardado en el dispositivo (IndexedDB) ----------
function idb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function idbGet() { const db = await idb(); return new Promise((res) => { const t = db.transaction(STORE).objectStore(STORE).get(KEY); t.onsuccess = () => res(t.result || null); t.onerror = () => res(null); }); }
async function idbPut(blob) { const db = await idb(); return new Promise((res, rej) => { const t = db.transaction(STORE, 'readwrite'); t.objectStore(STORE).put(blob, KEY); t.oncomplete = res; t.onerror = () => rej(t.error); }); }
export async function deleteWakeModel() { const db = await idb(); return new Promise((res) => { const t = db.transaction(STORE, 'readwrite'); t.objectStore(STORE).delete(KEY); t.oncomplete = res; t.onerror = res; }); }

async function getModelBlob() {
  const cached = await idbGet();
  if (cached && cached.size > 1e6) return cached;
  set({ state: 'downloading', pct: 0 });
  const r = await fetch(MODEL_URL);
  if (!r.ok || !r.body) throw new Error('No se pudo descargar el modelo de voz (' + r.status + ').');
  const total = Number(r.headers.get('content-length')) || 34455485;
  const reader = r.body.getReader();
  const parts = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.length;
    set({ state: 'downloading', pct: Math.min(99, Math.round((got / total) * 100)) });
  }
  const blob = new Blob(parts, { type: 'application/gzip' });
  await idbPut(blob);
  return blob;
}

// ---------- Escucha continua ----------
let model = null, stream = null, ctx = null, proc = null, rec = null;
let onWake = null;
let lastWake = 0;
let wantRunning = false;

async function ensureModel() {
  if (model) return model;
  const blob = await getModelBlob();
  set({ state: 'loading' });
  const Vosk = await import('vosk-browser');
  const url = URL.createObjectURL(blob);
  model = await (Vosk.createModel || Vosk.default.createModel)(url);
  return model;
}

// Palabras parecidas: el motor las separa de "Aries" en vez de confundirlas
const SIMPLE = ['aries', 'oye aries', 'hola aries', '[unk]']; // sensibilidad alta: prefiere no perderse ninguna
const GRAMMAR = ['aries', 'oye aries', 'hola aries', 'varias', 'varias cosas', 'arias', 'harías', 'serías', 'países', 'materias', 'aire', 'lunes', 'ir al', 'a diez', 'a veces', '[unk]'];

/** Sube el volumen de la voz cuando llega bajita (de lejos), sin subir el ruido de fondo */
export function makeBoost() {
  let g = 1, noise = 0.003, env = 0;
  return (b) => {
    let pk = 0, sum = 0;
    for (let i = 0; i < b.length; i++) { const v = Math.abs(b[i]); if (v > pk) pk = v; sum += v * v; }
    const rms = Math.sqrt(sum / b.length);
    noise = Math.max(1e-4, rms < noise ? rms : Math.min(noise * 1.02, rms));
    const voice = pk > Math.max(0.008, noise * 7);
    let ng;
    if (voice) { env = Math.max(pk, env * 0.9); ng = Math.min(12, Math.max(1, 0.4 / env), Math.max(1, 0.012 / noise)); }
    else { env *= 0.97; ng = 1 + (g - 1) * 0.97; }
    if (pk * ng > 0.95) ng = 0.95 / pk;
    const from = voice ? ng : g, out = new Float32Array(b.length);
    for (let i = 0; i < b.length; i++) out[i] = Math.max(-1, Math.min(1, b[i] * (from + ((ng - from) * i) / b.length)));
    g = ng;
    return { out, pk, voice, heard: pk > Math.max(0.004, noise * 5) };
  };
}

let starting = null;
function startMic() {
  if (stream) return Promise.resolve();
  starting ||= openMic().finally(() => { starting = null; });
  return starting;
}
async function openMic() {
  // Sin supresión de ruido (se "come" palabras cortas como "Aries") y con ganancia automática (para hablar de lejos)
  let s;
  try { s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: true, channelCount: 1 } }); }
  catch { throw new Error('No hay permiso para usar el micrófono.'); }
  // Mientras se abría, empezó un dictado o se apagó Aries: no se deja abierto
  if (held || !wantRunning) { s.getTracks().forEach((t) => t.stop()); return; }
  stream = s;
  ctx = new (window.AudioContext || window.webkitAudioContext)();
  try { await ctx.resume(); } catch { /* */ }
  rec = new model.KaldiRecognizer(ctx.sampleRate, JSON.stringify(wakePrefs().sens <= 0.7 ? SIMPLE : GRAMMAR));
  rec.setWords(true);
  // Detección rápida con resultados parciales (como en la tableta)
  let partialHits = 0;
  rec.on('partialresult', (m) => {
    answered();
    const sens = wakePrefs().sens;
    if (sens >= 0.9) return;
    const has = ` ${m?.result?.partial || ''} `.includes(' aries ');
    partialHits = has ? partialHits + 1 : 0;
    if (partialHits >= (sens <= 0.85 ? 1 : 2) && Date.now() - lastWake > 3000) { partialHits = 0; lastWake = Date.now(); onWake?.(); }
  });
  rec.on('result', (m) => {
    answered();
    partialHits = 0;
    const words = m?.result?.result || [];
    const hit = words.find((w) => w.word === 'aries' && (w.conf ?? 1) >= wakePrefs().sens);
    if (hit && Date.now() - lastWake > 3000) { lastWake = Date.now(); onWake?.(); }
  });
  const src = ctx.createMediaStreamSource(stream);
  proc = ctx.createScriptProcessor(4096, 1, 1);
  const boost = makeBoost(), rate = ctx.sampleRate, mine = rec;
  // Solo se analiza cuando hay sonido (más medio segundo antes y segundo y medio después), y nunca se acumula trabajo:
  // si el PC está ocupado y el motor se atrasa, se salta audio en vez de hacer fila
  waiting = 0;
  let open = 0, before = [];
  const send = (b) => { if (waiting >= 12) return; waiting++; if (waiting === 1) sentAt = Date.now(); try { mine.acceptWaveformFloat(b, rate); } catch { waiting--; } };
  proc.onaudioprocess = (e) => {
    lastAudio = Date.now();
    const { out, pk, heard } = boost(e.inputBuffer.getChannelData(0));
    if (pk > 0) { lastSound = lastAudio; muteTries = 0; }
    if (heard) { if (lastAudio > open) { for (const b of before) send(b); } before = []; open = lastAudio + 1500; }
    if (lastAudio <= open) send(out);
    else { before.push(out); if (before.length > 6) before.shift(); }
  };
  lastAudio = lastSound = Date.now();
  // Si Windows corta el micrófono (suspensión, cambio de audífonos…), se vuelve a abrir solo
  stream.getAudioTracks().forEach((t) => { t.onended = () => restartMic('el micrófono se desconectó'); });
  src.connect(proc);
  proc.connect(ctx.destination);
  set({ state: 'listening' });
}

let waiting = 0, sentAt = 0, muteTries = 0, reloads = 0;
const answered = () => { waiting = Math.max(0, waiting - 1); sentAt = Date.now(); };
let lastAudio = 0, lastSound = 0, isBusy = null, freeSince = 0;
/** El asistente dice si de verdad está ocupado (dictando, pensando o hablando) */
export const setWakeBusy = (fn) => { isBusy = fn; };
let held = false, heldAt = 0, restarting = false;
async function restartMic(why) {
  if (restarting || !wantRunning || held || AriesNative) return;
  restarting = true;
  try { await stopMic('loading'); await new Promise((r) => setTimeout(r, 400)); if (wantRunning && !held) await startMic(); }
  catch (e) { set({ state: 'error', message: e.message }); }
  finally { restarting = false; }
}

// Pausa olvidada (PC): si el asistente ya terminó y nadie devolvió el micrófono, Aries vuelve solo en 3 s
setInterval(() => {
  if (AriesNative || !held || !isBusy || isBusy()) { freeSince = 0; return; }
  freeSince ||= Date.now();
  if (Date.now() - freeSince >= 3000 && Date.now() - heldAt >= 3000) { freeSince = 0; resumeWake(); }
}, 500);

// Vigilante (PC): revisa cada 8 s que Aries siga escuchando de verdad
setInterval(() => {
  if (AriesNative || !wantRunning || !model || restarting) return;
  if (held) { if (Date.now() - heldAt > 60000 && !isBusy?.()) { held = false; resumeWake(); } return; } // una pausa olvidada
  if (isAndroid && document.visibilityState !== 'visible') return;
  if (!stream) { startMic().catch((e) => set({ state: 'error', message: e.message })); return; }
  if (ctx?.state === 'suspended') ctx.resume().catch(() => {});
  const dead = stream.getAudioTracks().every((t) => t.readyState === 'ended') || Date.now() - lastAudio > 6000;
  if (dead) { restartMic('sin audio'); return; }
  // Micrófono mudo (Windows entrega puro silencio): se vuelve a abrir
  // (cada vez más espaciado: si está silenciado a propósito, no se insiste cada 30 s)
  if (Date.now() - lastSound > Math.min(30 * 60000, 30000 * 4 ** muteTries)) { const n = muteTries + 1; restartMic('micrófono mudo').then(() => { muteTries = n; }); return; }
  // El motor de voz se trabó (llega audio pero no responde): se carga de nuevo
  if (waiting > 0 && Date.now() - sentAt > 30000 && reloads < 3) { reloads++; const old = model; model = null; stopMic('loading'); try { old.terminate(); } catch { /* */ } startWake(); }
}, 8000);
window.native?.onSystemResume?.(() => { if (!AriesNative && wantRunning) setTimeout(() => restartMic('volvió de suspensión'), 1500); });
navigator.mediaDevices?.addEventListener?.('devicechange', () => { if (stream && !held) setTimeout(() => restartMic('cambio de micrófono'), 800); });

function stopMic(next = 'paused') {
  try { proc?.disconnect(); } catch { /* */ }
  try { rec?.remove?.(); } catch { /* */ }
  stream?.getTracks().forEach((t) => t.stop());
  const closing = ctx?.close().catch(() => {}) || Promise.resolve();
  stream = ctx = proc = rec = null;
  set({ state: next });
  return closing;
}

function bindNative() {
  if (nativeBound) return;
  nativeBound = true;
  AriesNative.addListener('wake', (d) => onWake?.(d || {}));
  AriesNative.addListener('status', (s) => set({ state: s.state, pct: s.pct, message: s.reason }));
}

/** Enciende la escucha (descarga el modelo la primera vez) */
export async function startWake(handler) {
  if (handler) onWake = handler;
  wantRunning = true;
  if (AriesNative) {
    bindNative();
    const w = wakePrefs();
    try {
      const st = await AriesNative.start({ sens: w.sens, mode: w.mode, from: w.from, to: w.to });
      set({ state: st.state === 'off' ? 'loading' : st.state, pct: st.pct, message: st.reason });
      deleteWakeModel().catch(() => {}); // el modelo de la versión web ya no se usa en la tableta
    } catch (e) { set({ state: 'error', message: e.message || 'No se pudo activar' }); }
    return;
  }
  try {
    await ensureModel();
    if (!wantRunning) return;
    if (isAndroid && document.visibilityState !== 'visible') { set({ state: 'paused' }); return; }
    await startMic();
  } catch (e) {
    set({ state: 'error', message: e.message || 'No se pudo activar' });
  }
}
export function stopWake() { wantRunning = false; if (AriesNative) { AriesNative.stop().catch(() => {}); set({ state: 'off' }); return; } stopMic('off'); }
/** Libera el micrófono mientras se dicta o se habla */
export async function pauseWake({ fresh = false } = {}) {
  if (AriesNative) {
    if (!wakePrefs().on) return;
    await AriesNative.hold().catch(() => {});
    // Justo después de oír "Aries" el servicio ya soltó el micrófono: no hay que esperar
    if (!fresh) await new Promise((r) => setTimeout(r, 450));
    return;
  }
  held = true; heldAt = Date.now();
  if (!stream) return;
  await stopMic('paused');
  // En Android el micrófono tarda un momento en quedar libre para el dictado del sistema
  if (isAndroid) await new Promise((r) => setTimeout(r, 600));
}
export function resumeWake() { if (AriesNative) { if (wakePrefs().on) AriesNative.release().catch(() => {}); return; } held = false; if (wantRunning && model && !stream && (!isAndroid || document.visibilityState === 'visible')) startMic().catch((e) => set({ state: 'error', message: e.message })); }

// Navegador: solo con la app en pantalla (en Android lo maneja el servicio nativo)
document.addEventListener('visibilitychange', () => {
  if (!wantRunning || !isAndroid || AriesNative) return;
  if (document.visibilityState === 'visible') resumeWake(); else pauseWake();
});

export const wakeSupportedHere = () => !!AriesNative || !!(navigator.mediaDevices?.getUserMedia && window.indexedDB && (window.AudioContext || window.webkitAudioContext));
export const wakeWhereNote = () => (isWindows ? 'En el PC funciona con la app abierta, minimizada o en la bandeja.' : isAndroid ? 'En la tableta escucha aunque la app esté cerrada o la pantalla apagada; Android muestra un aviso fijo mientras tanto.' : '');

// ---------- Permisos y estado del servicio nativo (tableta) ----------
export const nativePermissions = () => (AriesNative ? AriesNative.permissions() : Promise.resolve(null));
export const openNativeSetting = (which) => AriesNative?.openSetting({ which });
