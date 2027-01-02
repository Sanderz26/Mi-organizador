// Cuánto se ha usado de cada IA: lo cuenta este dispositivo y, en Groq, lo que informa la propia cuenta
const LS = 'organizador-uso-ia', HOUR = 3600e3, DAY = 24 * HOUR;
// Topes del plan gratis publicados (se corrigen solos con lo que responde cada proveedor)
const FREE = { groq: { req: 100, tok: 200000 }, dictado: { req: 100 } };
// Dólares por millón de tokens: entrada, salida, entrada en caché
const PRICE = [[/haiku-5/, 0.1, 0.5, 0.01], [/sonnet-5/, 2, 10, 0.2], [/opus-5/, 4, 20, 0.4]];
const month = (t = Date.now()) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
const load = () => { try { const u = JSON.parse(localStorage.getItem(LS) || '{}'); return { m: u.m || {}, usd: u.usd?.month === month() ? u.usd : { month: month(), v: 0, n: 0, sin: 0 } }; } catch { return { m: {}, usd: { month: month(), v: 0, n: 0, sin: 0 } }; } };
const save = (u) => { try { localStorage.setItem(LS, JSON.stringify(u)); } catch { /* */ } };
/** "2m59.56s", "1h2m3s", "340ms" → milisegundos */
export function span(s) {
  const t = String(s || ''), ms = /([\d.]+)ms/.exec(t);
  const g = (u) => Number((new RegExp(`([\\d.]+)${u}(?![a-z])`).exec(t) || [])[1] || 0);
  return ms ? Number(ms[1]) : (g('d') * 86400 + g('h') * 3600 + g('m') * 60 + g('s')) * 1000;
}
/** Guarda una llamada. kind: 'groq' | 'gemini' | 'claude' | 'dictado' */
export function track(kind, model, r) {
  try {
    const u = load(), id = `${kind}|${model}`, x = (u.m[id] ||= { h: [] }), now = Date.now(), h = r.headers || {};
    let b = {};
    try { b = JSON.parse(r.text || '{}'); } catch { /* */ }
    const us = b.usage || {}, g = b.usageMetadata || {};
    const cached = us.prompt_tokens_details?.cached_tokens || us.cache_read_input_tokens || 0;
    // Claude informa aparte lo que leyó o guardó en caché
    const extra = (us.cache_read_input_tokens || 0) + (us.cache_creation_input_tokens || 0);
    const inp = us.prompt_tokens ?? us.input_tokens ?? g.promptTokenCount ?? 0;
    const out = us.completion_tokens ?? us.output_tokens ?? (g.candidatesTokenCount || 0) + (g.thoughtsTokenCount || 0);
    const ok = r.status === 200;
    const slot = Math.floor(now / HOUR), last = x.h.at(-1);
    const e = last?.t === slot ? last : (x.h.push({ t: slot, n: 0, k: 0, f: 0 }), x.h.at(-1));
    // Lo que el proveedor tenía en caché no cuenta para el tope de Groq
    if (ok) { e.n++; e.k += Math.max(0, inp - (kind === 'groq' ? cached : 0)) + extra + out; } else e.f++;
    x.h = x.h.filter((y) => y.t * HOUR > now - 2 * DAY);
    x.at = now;
    const lim = Number(h['x-ratelimit-limit-requests']), rem = Number(h['x-ratelimit-remaining-requests']);
    if (lim > 0 && h['x-ratelimit-remaining-requests'] !== undefined && rem >= 0) x.acc = { lim, rem, at: now, full: now + span(h['x-ratelimit-reset-requests']) };
    if (r.status === 429) {
      const m = b.error?.message || '';
      const day = /per day|PerDay|\bRPD\b|\bTPD\b/i.test(r.text || '');
      const w = /try again in ([\dhms.]+)/i.exec(m) || /retry in ([\d.]+s)/i.exec(m);
      const wait = w ? span(w[1].replace(/\.$/, '')) : Number(h['retry-after']) * 1000 || 0;
      x.full = { at: now, day, until: kind === 'gemini' && day ? pacific() + DAY : wait ? now + wait : 0 };
      const q = (b.error?.details || []).flatMap((d) => d.violations || []).find((v) => /PerDay/i.test(v.quotaId || '') && /request/i.test(v.quotaMetric || v.quotaId || ''));
      if (Number(q?.quotaValue) > 0) x.req = Number(q.quotaValue);
      const tl = /tokens per day[^:]*: Limit (\d+)/i.exec(m);
      if (tl) x.tok = Number(tl[1]);
      // Groq dice cuánto lleva toda la cuenta justo cuando se agota
      const us2 = tl && /Used (\d+)/i.exec(m);
      if (us2) x.used = { v: Number(us2[1]), at: now };
    } else if (ok) delete x.full;
    if (kind === 'claude' && ok) {
      const p = PRICE.find(([re]) => re.test(model));
      // Lo que se ahorró por leer de la caché (menos lo que costó guardarla)
      if (p) u.usd.ah = (u.usd.ah || 0) + ((us.cache_read_input_tokens || 0) * (p[1] - p[3]) - (us.cache_creation_input_tokens || 0) * p[1] * 0.25) / 1e6;
      u.usd.n++;
      if (p) u.usd.v += ((inp * p[1]) + (out * p[2]) + (us.cache_read_input_tokens || 0) * p[3] + (us.cache_creation_input_tokens || 0) * p[1] * 1.25) / 1e6; else u.usd.sin++;
    }
    save(u);
    window.dispatchEvent(new Event('uso-ia'));
  } catch { /* el contador nunca debe dañar una respuesta */ }
}
// Google reinicia su cupo diario a medianoche del Pacífico; Groq parece liberarlo 24 horas después de cada uso
const pacific = () => { const p = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(new Date()); const v = (k) => Number(p.find((x) => x.type === k).value); return Date.now() - (v('hour') * 60 + v('minute')) * 60e3; };
const ORDER = ['groq', 'dictado', 'gemini', 'claude'];
/** Filas para mostrar: lo usado en el día de cada modelo */
export function usageRows() {
  const u = load(), now = Date.now();
  return Object.entries(u.m).map(([id, x]) => {
    const [kind, model] = id.split('|'), from = kind === 'gemini' ? pacific() : now - DAY;
    const l = x.h.filter((e) => (e.t + 1) * HOUR > from), sum = (k) => l.reduce((a, e) => a + (e[k] || 0), 0);
    const f = FREE[kind] || {}, acc = x.acc && x.acc.full > now ? x.acc : null;
    const reqMax = x.acc?.lim || x.req || f.req || 0, mine = sum('n');
    return { kind, model, req: acc ? Math.max(mine, acc.lim - acc.rem) : mine, reqMax, tok: Math.max(sum('k'), x.full && x.used?.at === x.full.at ? x.used.v : 0), tokMax: x.tok || f.tok || 0, fails: sum('f'), account: !!acc, tokAll: !!(x.full && x.used?.at === x.full.at), at: x.at || 0, full: x.full && (x.full.until ? x.full.until > now : now - x.full.at < (x.full.day ? HOUR : 60e3)) ? x.full : null };
  }).filter((r) => r.req || r.full).sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || b.req - a.req);
}
/** ¿Ese modelo está sin cupo en este momento? */
export function spent(kind, model) { const f = load().m[`${kind}|${model}`]?.full, now = Date.now(); return !!f && (f.until ? f.until > now : now - f.at < (f.day ? HOUR : 60e3)); }
export const claudeSpend = () => load().usd;
export const part = (r) => Math.min(1, Math.max(r.reqMax ? r.req / r.reqMax : 0, r.tokMax ? r.tok / r.tokMax : 0, r.full ? 1 : 0));
export function resetUsage() { save({ m: {}, usd: { month: month(), v: 0, n: 0, sin: 0 } }); }
const NAME = { 'openai/gpt-oss-120b': 'GPT-OSS 120B', 'openai/gpt-oss-20b': 'GPT-OSS 20B', 'qwen/qwen3.8-27b': 'Qwen 3.8 27B', 'whisper-large-v3': 'Dictado por voz', 'whisper-large-v3-turbo': 'Dictado de repuesto' };
export const modelName = (r) => NAME[r.model] || (/^(gemini|claude)-/.test(r.model) ? r.model.replace(/^claude-(\w+)-(\d+)-(\d+).*$/, 'claude-$1-$2.$3').split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ') : r.model.replace(/^.*\//, ''));
export const provName = (r) => ({ groq: 'Groq', dictado: 'Groq', gemini: 'Gemini', claude: 'Claude' }[r.kind]);
export const fullName = (r) => (modelName(r).startsWith(provName(r)) ? modelName(r) : `${provName(r)} · ${modelName(r)}`);
export const usd = (v) => `${new Intl.NumberFormat('es-CO', { minimumFractionDigits: 2, maximumFractionDigits: v < 0.1 ? 4 : 2 }).format(v)} dólares`;
const hm = (t) => new Date(t).toLocaleTimeString('es-CO', { hour: 'numeric', minute: '2-digit' });
export function fullText(r) { return !r.full ? '' : r.full.until ? `Agotado. Se libera cerca de las ${hm(r.full.until)}` : 'Agotado por ahora'; }
/** Para Aries: "¿cuánto cupo me queda?" */
export function usageNote(question) {
  const t = String(question).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (!/\bcupo|\btokens?\b|\bapis?\b|limite (?:gratis|diario|de (?:groq|gemini|uso|mensajes))|cuantos mensajes (?:me )?(?:quedan|llevo)|uso de (?:la |las )?(?:ia|api)|cuanto (?:he|llevo) gasta\w* en (?:la )?(?:ia|claude|api)/.test(t)) return '';
  const c = claudeSpend(), l = usageRows().map((r) => `- ${fullName(r)}: ${r.req}${r.reqMax ? ` de ${r.reqMax}` : ''} mensajes${r.tok ? ` y ${r.tok}${r.tokMax ? ` de ${r.tokMax}` : ''} tokens` : ''} en el día${r.full ? '. ' + fullText(r) : ''}`);
  return `\n\n# Uso de la IA\n${l.join('\n') || 'Hoy no se ha usado.'}${c.n ? `\nClaude este mes: ${usd(c.v)} en ${c.n} mensajes.` : ''}\nEs lo contado en este dispositivo; los mensajes de Groq incluyen toda la cuenta si él lo informó. El detalle está en Ajustes, Asistente.`;
}
