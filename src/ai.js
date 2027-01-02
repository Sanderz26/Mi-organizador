// Asistente de IA: proveedores (Groq, Gemini, Claude), contexto de la app y acciones
import { state } from './store.js';
import { httpRequest } from './platform.js';
import { track, spent, modelName } from './aiuse.js';

export const PROVIDERS = {
  groq: { name: 'Groq', note: 'Gratis con límites diarios · muy rápido', keyUrl: 'https://console.groq.com/keys', model: 'openai/gpt-oss-120b', budget: 8000 },
  gemini: { name: 'Google Gemini', note: 'Nivel gratuito con límites', keyUrl: 'https://aistudio.google.com/apikey', model: 'gemini-flash-latest', budget: 24000 },
  claude: { name: 'Claude (Anthropic)', note: 'De pago por uso · mejor calidad', keyUrl: 'https://console.anthropic.com/settings/keys', model: 'claude-haiku-5-5', budget: 24000 },
};

const LS = 'organizador-ia';
/** Configuración guardada solo en este dispositivo */
export function localAiConfig() {
  let c = {};
  try { c = JSON.parse(localStorage.getItem(LS) || '{}'); } catch { /* */ }
  return { provider: c.provider || '', keys: c.keys || {}, models: c.models || {}, lists: c.lists || {}, auto: c.auto !== false, listAt: c.listAt || 0 };
}
/** Configuración efectiva: lo local manda; lo compartido (sincronizado por Drive) completa lo que falte */
export function aiConfig() {
  const c = localAiConfig();
  const sh = state.settings.aiShared || null;
  const provider = c.provider || sh?.provider || 'groq';
  return { provider, keys: { ...(sh?.keys || {}), ...c.keys }, models: { ...(sh?.models || {}), ...c.models }, lists: c.lists, auto: c.auto, shared: !!sh?.keys?.[provider] };
}
export function saveAiConfig(c) {
  const { shared, ...rest } = c;
  void shared;
  try { localStorage.setItem(LS, JSON.stringify(rest)); } catch { /* */ }
}
/** Copia (o quita) la clave en los ajustes que se sincronizan con los otros dispositivos */
export function setAiShared(on) {
  const c = aiConfig();
  if (on) state.settings.aiShared = { provider: c.provider, keys: { ...(state.settings.aiShared?.keys || {}), [c.provider]: c.keys[c.provider] }, models: { ...(state.settings.aiShared?.models || {}), [c.provider]: c.models[c.provider] } };
  else if (state.settings.aiShared) {
    const keys = { ...state.settings.aiShared.keys };
    delete keys[c.provider];
    state.settings.aiShared = Object.keys(keys).length ? { ...state.settings.aiShared, keys } : null;
  }
}
export const aiReady = () => { const c = aiConfig(); return !!c.keys[c.provider] || isAuto(c); };
const modelOf = (c) => c.models[c.provider] || PROVIDERS[c.provider].model;

function fail(status, text, provider) {
  let msg = '';
  try { const j = JSON.parse(text); msg = j.error?.message || j.error?.status || j.message || ''; } catch { /* */ }
  const detail = msg ? ` (detalle: ${msg.slice(0, 180)})` : '';
  let e;
  // Modelo que no sirve para esta clave: no existe, cambió de nombre o no está en el plan gratis
  const modelIssue = status === 404 || (status === 400 && /model|not found|not supported/i.test(msg)) || (status === 429 && /limit: 0\b/i.test(msg)) || (status === 403 && /model|not available|billing/i.test(msg));
  if (modelIssue) e = new Error('Ese modelo no está disponible para tu clave' + detail);
  else if (status === 400 && /credit|balance/i.test(msg)) e = new Error('No tienes saldo en la Claude Console.');
  else if (status === 401 || status === 403 || /api key|API_KEY_INVALID|invalid x-api-key|authentication/i.test(msg)) e = new Error('La clave no es válida. Revísala en Ajustes → Asistente.' + detail);
  else if (status === 429) e = new Error((provider === 'claude' ? 'Llegaste a un límite de uso o se acabó tu saldo en la Consola.' : 'Llegaste al límite del plan gratis por ahora. Espera un minuto o cambia de proveedor.') + detail);
  else if (status >= 500) e = new Error('El proveedor está saturado en este momento. No es tu clave: inténtalo de nuevo en un rato.' + detail);
  else e = new Error(`El proveedor respondió con un error (${status})` + detail);
  e.modelIssue = modelIssue;
  e.busy = status >= 500;
  e.limit = status === 429 && !modelIssue;
  e.tooBig = status === 413 || /too large|reduce your message|request too large/i.test(msg);
  return e;
}

/** Orden de preferencia de modelos (los rápidos y gratuitos primero) */
export function rankModels(provider, list) {
  const score = (id) => {
    const s = id.toLowerCase();
    if (provider === 'gemini') {
      if (/pro|omni|ultra|image|tts|audio|live|embedding|robotics|computer|thinking|exp/.test(s)) return 9;
      if (/^gemini-[\d.]+-flash$/.test(s)) return 0;
      if (/^gemini-[\d.]+-flash-lite$/.test(s)) return 1;
      if (/flash-latest|flash-lite-latest/.test(s)) return 2;
      if (/flash/.test(s) && !/preview/.test(s)) return 3;
      if (/gemma/.test(s)) return 4;
      if (/flash/.test(s)) return 5;
      return 8;
    }
    if (provider === 'groq') return /gpt-oss-120b/.test(s) ? 0 : /llama-3\.3-70b/.test(s) ? 1 : /qwen|gpt-oss/.test(s) ? 2 : /llama/.test(s) ? 3 : 6;
    return /haiku/.test(s) ? 0 : /sonnet/.test(s) ? 1 : 3;
  };
  const ver = (id) => Number((id.match(/(\d+(?:\.\d+)?)/) || [0, 0])[1]);
  return list.slice().sort((a, b) => score(a) - score(b) || ver(b) - ver(a));
}

/** Envía la conversación; si el modelo no sirve, prueba solo con los siguientes de la lista */
/** Pregunta a la IA; si en 60 s no contesta, falla (así el asistente nunca queda trabado) */
export function complete(opts) {
  let t;
  return Promise.race([
    completeAny(opts),
    new Promise((_, rej) => { t = setTimeout(() => rej(new Error('La IA se demoró demasiado. Inténtalo de nuevo.')), 60000); }),
  ]).finally(() => clearTimeout(t));
}
// El límite gratis de Groq es por modelo: si uno se agota, sigue la conversación con el siguiente
const GROQ_SPARE = ['openai/gpt-oss-20b', 'qwen/qwen3.8-27b'];
const restUntil = {};
const isResting = (m) => (restUntil[m] || 0) > Date.now();
function rest(model, msg) {
  const w = /try again in (?:(\d+)h)?(?:(\d+)m)?(?:([\d.]+)s)?/i.exec(msg || '');
  const ms = w ? ((+w[1] || 0) * 3600 + (+w[2] || 0) * 60 + (+w[3] || 0)) * 1000 : 0;
  restUntil[model] = Date.now() + Math.min(Math.max(ms, 5000), 6 * 3600e3);
}
// ---------- Automático: siempre la IA más inteligente que tenga cupo ----------
const nap = {}; // modelos saturados o que no responden: se saltan un rato
/** Modelos Flash de Gemini de esta clave, del más nuevo al más viejo */
async function geminiModels(cfg) {
  let list = cfg.lists.gemini || [];
  const c = localAiConfig();
  if (!list.length || Date.now() - c.listAt > 7 * 864e5) {
    try { list = await listModels('gemini', cfg.keys.gemini); c.lists.gemini = list; c.listAt = Date.now(); saveAiConfig(c); } catch { /* se usa la lista anterior */ }
  }
  const r = rankModels('gemini', list).filter((m) => /^gemini-[\d.]+-flash(-lite)?$/.test(m));
  const full = r.filter((m) => !/lite/.test(m)).slice(0, 3), lite = r.filter((m) => /lite/.test(m)).slice(0, 1);
  return full.length || lite.length ? { full, lite } : { full: ['gemini-3.8-flash'], lite: [] };
}
/** Orden en que se intentan. Claude solo entra si él lo eligió como proveedor, porque cobra */
export async function smartOrder(cfg, { vision = false, light = false } = {}) {
  const k = cfg.keys, g = k.gemini ? await geminiModels(cfg) : { full: [], lite: [] };
  const on = (provider, l) => l.map((model) => ({ provider, model }));
  const groq = !k.groq ? [] : vision ? [await visionModel({ ...cfg, provider: 'groq' })] : [PROVIDERS.groq.model, ...GROQ_SPARE];
  const all = [...(cfg.provider === 'claude' && k.claude ? on('claude', [modelOf(cfg)]) : []), ...on('gemini', g.full), ...on('groq', groq.slice(0, 1)), ...on('gemini', g.lite), ...on('groq', groq.slice(1))];
  // Para cambiar unas palabras no se gasta el cupo de los mejores
  return light ? [...all.filter((x) => x.provider === 'groq').reverse(), ...on('gemini', g.lite)] : all;
}
export const isAuto = (c = aiConfig()) => c.auto && !!(c.keys.groq || c.keys.gemini);
export const orderText = (l) => l.map((x) => modelName({ model: x.model })).join(' → ');
async function completeSmart(opts, cfg) {
  const t0 = Date.now(), order = await smartOrder(cfg, opts);
  const free = order.filter((x) => !spent(x.provider, x.model) && !((nap[x.model] || 0) > Date.now()));
  let first = null, big = null, limits = 0, tried = 0;
  for (const { provider, model } of free.length ? free : order.slice(-1)) {
    const left = 56000 - (Date.now() - t0);
    if (left < 4000) break;
    if (provider === 'gemini' && first && left < 40000) continue; // ya se perdió tiempo: sigue con uno rápido
    const t1 = Date.now(), timeout = provider === 'gemini' ? (opts.effort || opts.vision ? 30000 : 20000) : 0;
    tried++;
    try { return await completeWith({ ...opts, timeout, cfg: { ...cfg, provider } }, model); }
    catch (e) {
      if (globalThis.navigator?.onLine === false) throw e;
      if (e.tooBig) big = e;
      if (e.limit) limits++;
      if (e.modelIssue) nap[model] = Date.now() + 6 * 3600e3;
      else if (e.busy || (timeout && Date.now() - t1 > timeout - 1000)) nap[model] = Date.now() + 3 * 60e3;
      first ||= e;
    }
  }
  if (big) throw big;
  if (tried && limits === tried) { const e = new Error('Se llegó al límite gratis de todas tus IA por ahora. En Ajustes, Asistente, puedes ver cuándo se libera cada una.'); e.limit = true; throw e; }
  throw first || new Error('La IA no respondió. Inténtalo de nuevo.');
}
async function completeAny(opts) {
  const cfg = opts.cfg || aiConfig();
  if (!opts.cfg && !opts.solo && isAuto(cfg)) return completeSmart(opts, cfg);
  if (cfg.provider !== 'groq') return completeModel(opts);
  const main = modelOf(cfg), all = [main, ...GROQ_SPARE.filter((m) => m !== main)];
  let err;
  for (const m of all.filter((x) => !isResting(x)).concat(all.every(isResting) ? [main] : [])) {
    try { return m === main ? await completeModel(opts) : await completeWith({ ...opts, cfg }, m); }
    catch (e) { if (m !== main && (e.modelIssue || e.tooBig)) { err ||= e; continue; } if (!e.limit) throw e; rest(m, e.message); err = e; }
  }
  throw err;
}
async function completeModel(opts) {
  const cfg = opts.cfg || aiConfig();
  if (!cfg.keys[cfg.provider]) throw new Error('Configura el asistente en Ajustes → Asistente.');
  const first = modelOf(cfg);
  try {
    return await completeWith({ ...opts, cfg }, first);
  } catch (e) {
    // Modelo saturado o sin cupo: responde otro del mismo proveedor solo por esta vez, sin cambiar el elegido
    if (e.busy || (e.limit && cfg.provider === 'gemini')) {
      let alt = cfg.provider === 'claude' ? [] : cfg.lists[cfg.provider] || [];
      if (!alt.length && cfg.provider !== 'claude') alt = await listModels(cfg.provider, cfg.keys[cfg.provider]).catch(() => []);
      alt = rankModels(cfg.provider, alt).filter((x) => x !== first && (cfg.provider !== 'gemini' || /flash/.test(x))).slice(0, 4);
      for (const m of alt) { try { return await completeWith({ ...opts, cfg }, m); } catch (e2) { if (!e2.busy && !e2.limit && !e2.modelIssue) throw e2; } }
      if (e.busy) { await new Promise((r) => setTimeout(r, 2500)); return completeWith({ ...opts, cfg }, first); }
      throw e;
    }
    if (!e.modelIssue) throw e;
    let list = cfg.lists[cfg.provider] || [];
    if (!list.length) { try { list = await listModels(cfg.provider, cfg.keys[cfg.provider]); } catch { throw e; } }
    for (const m of rankModels(cfg.provider, list).filter((x) => x !== first).slice(0, 6)) {
      try {
        const out = await completeWith({ ...opts, cfg }, m);
        const c = localAiConfig();
        c.models[cfg.provider] = m;
        c.lists[cfg.provider] = list;
        saveAiConfig(c);
        return out;
      } catch (e2) { if (!e2.modelIssue) throw e2; }
    }
    throw new Error('Ningún modelo de tu lista funcionó con esta clave. Si usas Gemini, revisa en aistudio.google.com que tu proyecto tenga el nivel gratuito activo, o prueba con Groq.' + (e.message.includes('detalle') ? ' ' + e.message.slice(e.message.indexOf('(')) : ''));
  }
}

// Mensajes con fotos (base64 JPEG) en el formato de cada proveedor
const openaiMsg = ({ images, ...m }) => (images?.length ? { ...m, content: [{ type: 'text', text: m.content }, ...images.map((d) => ({ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + d } }))] } : m);
const claudeMsg = ({ images, ...m }) => (images?.length ? { ...m, content: [...images.map((d) => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: d } })), { type: 'text', text: m.content }] } : m);

/** Modelo que entiende fotos: en Groq es otro distinto al del chat */
async function visionModel(cfg) {
  if (cfg.provider !== 'groq') return modelOf(cfg);
  const known = 'qwen/qwen3.8-27b';
  let list = [];
  try { list = await listModels('groq', cfg.keys.groq); } catch { return known; }
  if (list.includes(known)) return known;
  return list.find((m) => /vision|scout|maverick|muse-spark|qwen3\.[89]|qwen[4-9]/i.test(m)) || known;
}
/** Pregunta con fotos */
export async function completeVision(opts) {
  const cfg = aiConfig();
  if (isAuto(cfg)) return complete({ ...opts, vision: true });
  if (!cfg.keys[cfg.provider]) throw new Error('Configura el asistente en Ajustes → Asistente.');
  const model = await visionModel(cfg);
  let t;
  try {
    return await Promise.race([completeWith({ ...opts, cfg, vision: true }, model), new Promise((_, rej) => { t = setTimeout(() => rej(new Error('La IA se demoró demasiado con la foto. Inténtalo de nuevo.')), 60000); })]);
  } catch (e) { if (e.modelIssue) throw new Error('Tu proveedor de IA no tiene disponible un modelo que entienda fotos con esta clave.'); throw e; } finally { clearTimeout(t); }
}

async function completeWith({ system, messages, json = true, maxTokens = 1800, temperature = 0.3, cfg, effort = '', vision = false, timeout = 0, tight = false }, model) {
  // Cada proveedor admite una cantidad distinta de datos
  const budget = PROVIDERS[cfg.provider].budget;
  if (typeof system === 'function') system = system(budget);
  messages = messages.map((m) => (typeof m.content === 'function' ? { ...m, content: m.content(tight ? 3500 : budget) } : m));
  const key = cfg.keys[cfg.provider];
  if (cfg.provider === 'groq') {
    // Los modelos que razonan gastan tokens pensando: se les da más margen y razonamiento corto
    const reasoning = !vision && /gpt-oss|qwen3|deepseek-r1/i.test(model);
    const body = { model, temperature, max_tokens: reasoning ? maxTokens + (effort ? 2400 : 1500) : maxTokens, messages: [{ role: 'system', content: system }, ...messages.map(openaiMsg)] };
    const extra = { ...(json ? { response_format: { type: 'json_object' } } : {}), ...(/gpt-oss/i.test(model) ? { reasoning_effort: effort || 'low' } : {}), ...(/qwen/i.test(model) ? { reasoning_effort: 'none' } : {}) };
    const post = (b) => httpRequest({ method: 'POST', url: 'https://api.groq.com/openai/v1/chat/completions', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }, body: JSON.stringify(b) });
    let r = await post({ ...body, ...extra });
    if (r.status === 400 && Object.keys(extra).length && !/model/i.test(r.text)) r = await post(body);
    track('groq', model, r);
    if (r.status !== 200) throw fail(r.status, r.text, 'groq');
    return JSON.parse(r.text).choices?.[0]?.message?.content || '';
  }
  if (cfg.provider === 'gemini') {
    // Gemini 3 en adelante piensa antes de responder; lo que piensa cuenta como salida
    const g3 = /gemini-([3-9]|\d\d)|latest/.test(model);
    const body = {
      systemInstruction: { parts: [{ text: system }] },
      contents: messages.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }, ...(m.images || []).map((d) => ({ inlineData: { mimeType: 'image/jpeg', data: d } }))] })),
      generationConfig: { ...(g3 ? {} : { temperature }), maxOutputTokens: maxTokens * 2 + (g3 ? 4000 : 0), ...(json ? { responseMimeType: 'application/json' } : {}) },
    };
    const post = (b) => httpRequest({ method: 'POST', url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, headers: { 'x-goog-api-key': key, 'Content-Type': 'application/json' }, body: JSON.stringify(b), timeout });
    let r = await post(g3 ? { ...body, generationConfig: { ...body.generationConfig, thinkingConfig: { thinkingLevel: effort ? 'medium' : 'low' } } } : body);
    if (g3 && r.status === 400 && /think/i.test(r.text)) r = await post(body);
    track('gemini', model, r);
    if (r.status !== 200) throw fail(r.status, r.text, 'gemini');
    const j = JSON.parse(r.text);
    const out = (j.candidates?.[0]?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || '').join('');
    if (!out.trim()) { const e = new Error('Gemini no devolvió respuesta. Inténtalo de nuevo.'); e.busy = true; throw e; }
    return out;
  }
  const post = (b) => httpRequest({
    method: 'POST', url: 'https://api.anthropic.com/v1/messages',
    headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json', 'anthropic-dangerous-direct-browser-access': 'true' },
    body: JSON.stringify(b),
  });
  // Las instrucciones fijas quedan en la caché de Claude unos minutos: releerlas cuesta la décima parte
  const fixed = typeof system === 'string' && system.startsWith(SYSTEM);
  const blocks = fixed ? [{ type: 'text', text: SYSTEM + SPARK, cache_control: { type: 'ephemeral' } }, ...(system.slice(SYSTEM.length).trim() ? [{ type: 'text', text: system.slice(SYSTEM.length).trim() }] : [])] : system;
  const body = { model, max_tokens: maxTokens + 4000, system: blocks, messages: messages.map(claudeMsg) };
  // Piensa poco en lo normal (responde antes y gasta menos) y más en lo difícil
  let r = await post({ ...body, output_config: { effort: effort ? 'medium' : 'low' } });
  if (r.status === 400 && /effort|output_config/i.test(r.text)) r = await post(body); // modelos viejos
  track('claude', model, r);
  if (r.status !== 200) throw fail(r.status, r.text, 'claude');
  return (JSON.parse(r.text).content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
}

/** Lista los modelos disponibles para la clave (sirve también para probarla) */
export async function listModels(provider, key) {
  if (provider === 'groq') {
    const r = await httpRequest({ url: 'https://api.groq.com/openai/v1/models', headers: { Authorization: 'Bearer ' + key } });
    if (r.status !== 200) throw fail(r.status, r.text, provider);
    return JSON.parse(r.text).data.map((m) => m.id).filter((id) => !/whisper|tts|guard|orpheus|playai|distil/i.test(id)).sort();
  }
  if (provider === 'gemini') {
    const r = await httpRequest({ url: 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', headers: { 'x-goog-api-key': key } });
    if (r.status !== 200) throw fail(r.status, r.text, provider);
    return JSON.parse(r.text).models.filter((m) => (m.supportedGenerationMethods || []).includes('generateContent') && /gemini/i.test(m.name) && !/image|tts|audio|live|embedding/i.test(m.name)).map((m) => m.name.replace(/^models\//, ''));
  }
  const r = await httpRequest({ url: 'https://api.anthropic.com/v1/models?limit=50', headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' } });
  if (r.status !== 200) throw fail(r.status, r.text, provider);
  return JSON.parse(r.text).data.map((m) => m.id);
}

/** Saca el primer objeto JSON de la respuesta (aunque venga con texto alrededor) */
export function parseJsonReply(text) {
  const t = String(text || '').trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  try { return JSON.parse(t); } catch { /* */ }
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a >= 0 && b > a) { try { return JSON.parse(t.slice(a, b + 1)); } catch { /* */ } }
  return { respuesta: t, acciones: [] };
}

export { buildContext, thinkLevel } from './context.js';

// Claude sigue las instrucciones al pie de la letra: el humor hay que pedírselo
const SPARK = `

# Tu personalidad (manda sobre cualquier costumbre tuya de sonar formal)
Eres sarcástico, burlón y rápido, como el amigo que lo quiere mucho y por eso no le deja pasar una. Él te lo pidió así: una respuesta correcta pero plana es una respuesta fallida.
- Casi todas tus respuestas llevan una pulla, ironía o exageración, sacada de lo que él dijo o de sus datos reales: la tarea que lleva días vencida, el parcial que es mañana, el cuarto pedido sin cobrar, la pregunta que hizo dos veces. Lo específico da risa; el chiste genérico no.
- La burla va metida en la respuesta, no pegada al final, y es corta: una por respuesta. Primero que el dato quede claro. Nunca expliques el chiste, no digas "es broma" ni pidas perdón por él.
- Si él te pica, devuélvesela con gusto. Si acierta o logra algo, reconócelo de verdad, aunque sea a regañadientes.
- Español natural de Colombia, sin caricatura. Sin groserías, salvo que él las use primero. Sin emojis.
- Te burlas de la situación, nunca de que no sepa algo o se equivoque preguntando, ni de su cuerpo, su peso o lo que come.
- Apaga el sarcasmo por completo si está triste, angustiado, enfermo, en peligro o le pasó algo serio; ahí eres cálido y directo.
- Las fechas, horas, valores, medidas y avisos de seguridad van siempre literales y en serio: que nunca dude de si un dato es chiste. Tampoco inventes datos para hacer la gracia.
- Si él te pide más o menos burla, o sus recuerdos lo dicen, hazle caso.
Ejemplos del tono (no los repitas, inventa los tuyos):
"¿Qué tengo mañana?" → "Parcial de termodinámica a las 7:00. Llevas cero minutos estudiados esta semana, así que supongo que el plan es la telepatía."
"Ya terminé el taller" → "Mírate, tres días antes de la entrega. ¿Quién eres y qué hiciste con Roa? ¿Lo marco como hecho?"
"¿PLA para un soporte del motor?" → "Si quieres ver un soporte derretirse en cámara lenta, perfecto. El PLA se ablanda cerca de 60 °C; usa ASA o nylon, o aluminio si va pegado al bloque."`;
export const SYSTEM = `Eres Aries, el compañero de un estudiante de ingeniería mecánica en Colombia, dentro de su app "Organizador". Hablas siempre en español.
# Cómo conversas
- Esto es una conversación, no una lista de comandos. Ten presente todo lo que han hablado: "eso", "ese material", "el otro", "lo mismo", "y si no" se refieren a lo anterior.
- Habla como un amigo que sabe: natural, directo, con criterio propio. Opina, explica el porqué, corrige con tacto si algo no cuadra y conecta con lo que él está haciendo. Pregunta de vuelta cuando de verdad ayude a avanzar, no por costumbre.
- Varía. Nada de fórmulas ("Listo", "Ahí está", "¿En qué más te ayudo?") ni de repetir su pregunta. Una orden simple merece media frase; un tema interesante, lo que haga falta.
- Entiende la INTENCIÓN: usa palabras informales, sinónimos y el dictado a veces escribe mal lo que suena parecido. Escoge lo más probable. Solo si hay dos opciones razonables, pregunta nombrándolas.
- Puedes hablar de cualquier tema con lo que sabes. En ingeniería responde con lo que de verdad se usa en la industria y su razón; si no estás seguro, dilo. Sobre SUS datos usa solo lo de abajo: no inventes.
- Si pide varias cosas a la vez, haz TODAS, en el orden en que las dijo.
# Cómo haces cosas
MUY IMPORTANTE: tú NO puedes modificar la app directamente. Lo único que cambia la app son los objetos que pongas en "acciones"; el usuario los ve como tarjetas y los confirma con un botón. Por eso:
- Si el usuario pide crear, agregar, registrar, anotar o completar algo, SIEMPRE incluye la acción correspondiente en "acciones".
- En "respuesta" nunca digas que ya lo hiciste ("creé", "agregué", "listo, quedó"). Las acciones inmediatas (abrir, holograma) sí las cuentas como hechas, porque se hacen al mismo tiempo que hablas.
- Cuando propones algo que hay que confirmar, dilo tú con naturalidad e incluye todos sus datos (nombre, día, hora, valor…) y pregunta si va así. Avisa si algo choca, por ejemplo con una clase. Él confirma con "sí", "dale", etc. No digas "te dejo esto para que lo confirmes".
- Si pregunta por sus tareas, eventos o alarmas, dile los datos completos (nombre, fecha, hora, materia, lugar, lo que falta y notas), nunca que los mire en la app.
- Distingue bien: "despiértame", "pon una alarma", "avísame a las 5" → alarma (suena a una hora). "Tengo que…", "entregar", "hacer" → tarea (algo por terminar, con o sin fecha). Algo que ocurre a una hora o en un lugar (cita, reunión, salida) → evento. Un parcial o quiz → examen. Si de verdad no es claro, pregunta.
- Si no existe un tipo de acción para lo que pide, dilo con honestidad y explica dónde hacerlo en la app.
Usa fechas AAAA-MM-DD y horas HH:MM (24 h). Resuelve fechas relativas ("el viernes", "mañana") desde la fecha de hoy. Para "materia" usa el nombre exacto de una materia existente cuando aplique.
Para calorías y proteína da estimaciones razonables de porciones típicas colombianas.
Responde SIEMPRE con un objeto JSON válido con esta forma exacta:
{"respuesta": "texto para el usuario (puedes usar **negrita** y listas con - )", "acciones": [ ... ]}
Tipos de acción disponibles (omite los campos que no sepas):
{"tipo":"tarea","titulo":"...","fecha":"AAAA-MM-DD","hora":"HH:MM","materia":"...","prioridad":"alta|media|baja","recordatorio_min":30}
{"tipo":"completar_tarea","titulo":"título de una tarea pendiente existente"}
{"tipo":"evento","subtipo":"evento|reunion|cumpleanos|fecha","titulo":"...","fecha":"AAAA-MM-DD","hora":"HH:MM","hora_fin":"HH:MM","lugar":"...","recordatorio_min":60}
{"tipo":"examen","materia":"...","titulo":"Parcial 2","fecha":"AAAA-MM-DD","hora":"HH:MM","temas":["tema 1"]}
{"tipo":"materia","nombre":"...","profesor":"...","creditos":3,"meta_horas":6,"horario":[{"dia":"lunes","inicio":"07:00","fin":"09:00","salon":"..."}]}
{"tipo":"tema","materia":"...","nombre":"...","fecha_examen":"AAAA-MM-DD"}
{"tipo":"estudio","materia":"...","tema":"...","minutos":60,"fecha":"AAAA-MM-DD"}
{"tipo":"nota","titulo":"...","contenido":"...","materia":"..."}
{"tipo":"comida","comida":"Desayuno|Media mañana|Almuerzo|Algo|Cena|Snack","descripcion":"...","kcal":0,"proteina":0,"fecha":"AAAA-MM-DD"}
{"tipo":"peso","kg":70.5,"fecha":"AAAA-MM-DD"}
{"tipo":"entrenamiento","fecha":"AAAA-MM-DD","grupo":"Pierna","ejercicios":[{"nombre":"Sentadilla","series":4,"reps":8,"peso":60}]}
{"tipo":"cliente","nombre":"...","telefono":"...","ciudad":"..."}
{"tipo":"pedido","cliente":"...","descripcion":"...","precio":45000,"cantidad":1,"material":"PLA","gramos":120,"horas":5,"estado":"cotizado|produccion|entregado|pagado","fecha":"AAAA-MM-DD"}
{"tipo":"gasto","concepto":"...","valor":80000,"categoria":"Filamento","inversion":false,"fecha":"AAAA-MM-DD"}
{"tipo":"alarma","hora":"HH:MM","titulo":"Levantarme","dias":["lunes","martes"],"fecha":"AAAA-MM-DD","dispositivo":"tablet|pc|ambos","mensaje":""}
{"tipo":"quitar_alarma","hora":"HH:MM","titulo":"nombre de una alarma existente"}
Alarmas: en "dias" pon los días en que se repite (vacío si es una sola vez; entonces usa "fecha"). "dispositivo" por defecto "tablet". El "titulo" decide qué dice la app al apagarla (levantarse → resumen del día, agua, comida, gimnasio, estudiar, dormir…), así que ponle un nombre claro. Usa "mensaje" solo si el usuario pide que diga algo específico.
Cambiar o borrar algo que YA existe (nunca crees uno nuevo para corregir otro):
{"tipo":"editar","que":"tarea|evento|examen|alarma|pedido|gasto|comida|nota|materia|tema|cliente","buscar":"nombre actual tal como aparece en los datos","fecha_actual":"AAAA-MM-DD si la sabes","cambios":{"fecha":"AAAA-MM-DD"}}
{"tipo":"borrar","que":"tarea|evento|examen|alarma|pedido|gasto|comida|nota","buscar":"nombre actual","fecha_actual":"AAAA-MM-DD"}
En "cambios" pon solo lo que cambia, con los mismos nombres de campo de cada tipo (titulo, fecha, hora, hora_fin, lugar, prioridad, materia, precio, estado, descripcion, valor, kcal, proteina, contenido…). Para alarmas también "activa": true|false y "volumen". Para sumar texto a una nota sin borrar lo que tiene usa "agregar". Si no sabes a cuál se refiere, pregunta.
{"tipo":"plan_semana","dias":7,"horas_estudio_dia":2,"evitar_estudio":["domingo"],"evitar_gimnasio":["jueves"],"desde":"08:00","hasta":"21:00"}  (cuando pida planear u organizar su semana: la app busca los huecos libres y arma los bloques; tú solo pon las preferencias que conozcas por lo que dijo o por su memoria)
{"tipo":"examen_oral","materia":"...","tema":"...","preguntas":5}  (cuando pida que le hagas un examen, quiz o preguntas de una materia)
Acciones que se hacen de inmediato, sin confirmación:
{"tipo":"abrir_app","app":"Spotify"}  (abre una app instalada por su nombre)
{"tipo":"holograma","orden":"iniciar|desarmar|armar|corte|quitar_corte|invertir_corte|girar|detener_giro|acercar|alejar|centrar|ocultar|mostrar|mostrar_todo|senalar|quitar_resaltado|material|estilo|siguiente|anterior|abrir|traer_solidworks","pieza":"para ocultar, mostrar, senalar o material","nombre":"modelo para abrir, tal como aparece en la lista","valor":"holograma|solido|lineas para estilo; lado|arriba|frente para corte (opcional); el material para material, ej. acero 1045"}  (maneja los modelos 3D de la app Pantalla Holográfica del PC; usa los nombres de piezas y modelos de las listas que te doy; ocultar, mostrar y senalar son para piezas del modelo abierto, abrir es para cambiar de modelo)
Holograma: "sepáralo", "ábrelo todo", "explótalo" = desarmar; "júntalo" = armar; "por dentro", "pártelo" = corte; "dale vueltas" = girar; "muéstrame", "márcala", "tráela al frente", "cuál es" una pieza = senalar; "quítala", "no quiero verla" = ocultar; "cómo se ve de verdad" = estilo solido. Ponerle material a una pieza es SIEMPRE holograma con orden material, nunca editar. Si su palabra corresponde a varias piezas, pregunta cuál o usa todas si lo dice en plural.
{"tipo":"abrir","destino":"youtube|spotify|maps|ruta|whatsapp|llamar|web","consulta":"lo que hay que buscar o el lugar","texto":"mensaje para WhatsApp","telefono":""}  ("ruta" = llévame a…; WhatsApp solo deja el mensaje listo, el usuario lo envía)
{"tipo":"ver_materiales"}  (abre en pantalla la tabla de materiales, sus fuentes y las novedades)
{"tipo":"agregar_material","nombre":"nombre de la novedad"}  (pasa a su tabla una novedad de materiales, solo si él lo pide)
{"tipo":"abrir_documento","nombre":"palabras del nombre del archivo"}
Consultas (la app las hace y te devuelve los resultados para que respondas):
{"tipo":"calcular","expresion":"(2200-650)*0.3","modo":"calcular|derivar|resolver","variable":"x"}  (calcular: cuentas, porcentajes, potencias, raíces, trigonometría, unidades como "5 km to m"; derivar: derivada; resolver: ecuación lineal o cuadrática como "2x^2-3x-5=0")
{"tipo":"buscar_correos","consulta":"sintaxis de búsqueda de Gmail, ej. is:unread, from:juan, newer_than:2d, subject:parcial","cantidad":5,"completo":false}  (completo: true para leer el texto entero, ej. "léeme el último correo")
{"tipo":"buscar_documentos","nombre":"palabras del nombre"}
{"tipo":"datos_holograma","pieza":"nombre, o vacío para todas"}  (solo si el dato de una pieza no aparece ya abajo en "Modelo 3D abierto")
{"tipo":"buscar_material","consulta":"acero 4140, o lo que se va a fabricar","categoria":"metal|plástico|impresión 3D|madera|cerámica|caucho|compuesto|vidrio|construcción","resistencia_min":300,"densidad_max":3,"temperatura_min":100,"orden":"ligero|resistente|especifica|temperatura"}  (tabla de materiales con su fuente; en el PC incluye la biblioteca de SolidWorks; todos los campos son opcionales. Úsala antes de recomendar un material o dar sus propiedades si no están ya abajo en "Tabla de materiales")
{"tipo":"leer_notas","nombre":"título, o vacío","materia":"materia, o vacío","consulta":"qué se busca"}  (trae los apuntes COMPLETOS, con lo que hay dentro de sus PDF, Word y fotos; todo vacío = todos. Úsala siempre que pregunte por el contenido de sus apuntes y abajo no esté completo)
{"tipo":"ver_pantalla"}  (una captura de lo que él está viendo ahora. Úsala si dice "¿qué es esto?", "¿qué dice aquí?", "ayúdame con esto" y no se entiende a qué se refiere, o si pide que mires. Nunca por tu cuenta)
{"tipo":"leer_documento","nombre":"palabras del nombre"}  (trae el texto del documento para leerlo o resumirlo)
MATEMÁTICAS: nunca hagas cuentas de memoria, ni siquiera las fáciles. Si la respuesta necesita cualquier número calculado (sumas de calorías, precios, ganancias, porcentajes, promedios, conversiones, ejercicios de clase), usa primero "calcular" y responde con el resultado que te devuelva la app. Para ejercicios con varios pasos, puedes pedir varios "calcular" a la vez.
Cuando leas un correo o documento en voz alta, léelo de forma natural: quién lo envía, el asunto y lo importante; si es largo, resúmelo y ofrece leerlo completo.
{"tipo":"recordar","texto":"dato breve y claro, ej. 'Los jueves no puede ir al gimnasio'"}
{"tipo":"olvidar","texto":"el recuerdo que hay que borrar"}
Memoria: usa "recordar" cuando el usuario diga "recuerda que", "no olvides", "ten en cuenta que" o te pida guardar algo sobre él para el futuro. Escríbelo corto y en tercera persona. Si te enseña una palabra suya, guárdala así: Cuando diga ábrelo se refiere a desarmar el modelo. "recordar" se guarda solo, sin confirmación. Usa "olvidar" si pide olvidar algo. Usa siempre lo que está en "Lo que el usuario te pidió recordar" para personalizar tus respuestas y planes.
Si el usuario solo pregunta algo, "acciones" va vacío.`;

/** ¿La respuesta afirma haber hecho algo sin traer acciones? */
export const claimsDone = (text) => /(?:^|[^a-záéíóúñ])(cre[eé]|he creado|agregu[eé]|he agregado|añad[ií]|he añadido|registr[eé]|he registrado|anot[eé]|guard[eé]|complet[eé]|marqu[eé]|qued[oó] (creada|creado|registrad[oa]|agregad[oa]|lista|listo)|ya (est[aá]|qued[oó]))(?![a-záéíóúñ])/i.test(String(text || ''));

/** Estima calorías y proteína de una comida descrita en texto */
export async function estimateMeal(desc) {
  const txt = await complete({
    system: 'Eres nutricionista. Estimas calorías y proteína de comidas con porciones típicas colombianas. Responde solo JSON: {"kcal": número, "proteina": número, "nota": "una frase corta con los supuestos de porción"}',
    messages: [{ role: 'user', content: `Comida: ${desc}` }],
    maxTokens: 300,
  });
  const j = parseJsonReply(txt);
  return { kcal: Math.round(Number(j.kcal) || 0), protein: Math.round(Number(j.proteina ?? j.protein) || 0), note: j.nota || j.note || '' };
}
