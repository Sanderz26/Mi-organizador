// Frases para decir en voz alta: fechas y horas naturales, y la información completa de tareas, eventos y propuestas.
import { state, subjectName } from './store.js';
import { norm, todayKey, parseKey, DAYS, MONTHS, fmtMoney } from './util.js';

export const listJoin = (xs) => (xs.length <= 1 ? xs.join('') : xs.slice(0, -1).join(', ') + ' y ' + xs.at(-1));
export const lower = (s) => { const t = String(s || ''); return /^[A-ZÁÉÍÓÚÑ]{2}/.test(t) ? t : t.charAt(0).toLowerCase() + t.slice(1); };
export const upper = (s) => String(s || '').charAt(0).toUpperCase() + String(s || '').slice(1);

/** "15:30" → "3 y 30 de la tarde" */
export function sayTime(hm) {
  const [h, m] = String(hm || '').split(':').map(Number);
  if (!Number.isFinite(h)) return '';
  const part = h < 1 ? 'de la noche' : h < 12 ? 'de la mañana' : h === 12 ? 'del mediodía' : h < 19 ? 'de la tarde' : 'de la noche';
  const h12 = h % 12 || 12;
  return `${h12}${m === 30 ? ' y media' : m ? ` y ${m}` : ''} ${part}`;
}
export const atTime = (hm) => (hm ? `a la${Number(hm.split(':')[0]) % 12 === 1 ? '' : 's'} ${sayTime(hm)}` : '');
/** "2026-12-25" → "el viernes 25" (con el mes si no es el actual) */
export function sayDate(k) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(k || '')) return '';
  const d = parseKey(k), diff = Math.round((d - parseKey(todayKey())) / 864e5);
  if (diff === 0) return 'hoy';
  if (diff === 1) return 'mañana';
  if (diff === -1) return 'ayer';
  const far = Math.abs(diff) > 6;
  return `el ${DAYS[d.getDay()].toLowerCase()} ${d.getDate()}${far || d.getMonth() !== new Date().getMonth() ? ` de ${MONTHS[d.getMonth()].toLowerCase()}` : ''}`;
}
const when = (d, t) => [sayDate(d), atTime(t)].filter(Boolean).join(' ');
const forWhen = (d, t) => { const w = when(d, t); return !w ? '' : /^el /.test(w) ? `para ${w}` : /^a la/.test(w) ? w : `para ${w}`; };

/** Cambia fechas y horas escritas por como se dicen */
export const speakable = (t) => String(t || '')
  .replace(/([^·:]+): ([^·→]+?)\s*→\s*/g, (_, k, x) => `${k} pasa de ${x} a `)
  .replace(/\b(?:dom|lun|mar|mié|jue|vie|sáb)\s+(?=\d{4}-\d{2}-\d{2})/g, '')
  .replace(/\d{4}-\d{2}-\d{2}/g, (k) => sayDate(k))
  .replace(/\b(\d{1,2}:\d{2})-(\d{1,2}:\d{2})\b/g, (_, a, b) => `de ${sayTime(a)} a ${sayTime(b)}`)
  .replace(/\b\d{1,2}:\d{2}\b/g, (h) => sayTime(h))
  .replace(/\s*·\s*/g, ', ');

/** Todo lo que se sabe de una tarea guardada */
export function describeTask(t, { title = true } = {}) {
  const p = [];
  const late = t.due && t.due < todayKey();
  if (t.due) p.push(late ? `se venció ${sayDate(t.due)}` : `es ${forWhen(t.due, t.dueTime)}`);
  if (t.subjectId) p.push(`de ${subjectName(t.subjectId)}`);
  if (t.priority === 'alta') p.push('con prioridad alta');
  const open = (t.subtasks || []).filter((s) => !s.done);
  let out = [title ? upper(t.title) : '', p.join(', ')].filter(Boolean).join(': ');
  out = out ? upper(out) + '.' : '';
  if (open.length) out += ` ${open.length === 1 ? 'Te falta' : 'Te faltan'} ${listJoin(open.slice(0, 5).map((s) => lower(s.text)))}${open.length > 5 ? ` y ${open.length - 5} más` : ''}.`;
  if ((t.notes || '').trim()) out += ` Nota: ${t.notes.trim().replace(/\s+/g, ' ').slice(0, 160)}.`;
  return out.replace(/\.\.$/, '.').trim();
}

const sub = (name) => { const n = norm(name || ''); const s = n && state.subjects.find((x) => norm(x.name) === n); return s ? s.name : name || ''; };
const some = (xs) => xs.filter(Boolean).join(', ');
const num = (x) => Math.round(Number(x) || 0).toLocaleString('es-CO');

/** Una propuesta de Aries, con todos sus datos, para no tener que mirar la pantalla */
export function describeAction(a, label) {
  switch (a.tipo) {
    case 'tarea': return some([`Tarea: ${a.titulo || 'sin nombre'}`, forWhen(a.fecha, a.hora) || 'sin fecha', a.materia && `de ${sub(a.materia)}`, a.prioridad && a.prioridad !== 'media' && `prioridad ${a.prioridad}`, Number(a.recordatorio_min) > 0 && `te aviso ${mins(a.recordatorio_min)} antes`]);
    case 'evento': return some([`${a.subtipo === 'cumpleanos' ? 'Cumpleaños de' : a.subtipo === 'reunion' ? 'Reunión:' : 'Evento:'} ${a.titulo || ''}`, a.hora_fin && a.hora ? `${sayDate(a.fecha)} ${atTime(a.hora)}, hasta ${atTime(a.hora_fin).slice(2)}` : when(a.fecha, a.hora), a.lugar && `en ${a.lugar}`, Number(a.recordatorio_min) > 0 && !a.plan && `te aviso ${mins(a.recordatorio_min)} antes`]);
    case 'examen': return some([`Examen: ${a.titulo || ''}`, a.materia && `de ${sub(a.materia)}`, when(a.fecha, a.hora), (a.temas || []).length && `temas ${listJoin(a.temas)}`]);
    case 'alarma': return some([`Alarma${a.titulo ? ' ' + a.titulo : ''}`, atTime(a.hora), (a.dias || []).length ? (a.dias.length === 7 ? 'todos los días' : `cada ${listJoin(a.dias)}`) : a.fecha ? sayDate(a.fecha) : 'una sola vez', a.dispositivo === 'pc' ? 'en el PC' : a.dispositivo === 'ambos' ? 'en la tableta y el PC' : '']);
    case 'comida': return some([`${a.comida || 'Comida'}: ${a.descripcion || ''}`, `${num(a.kcal)} calorías`, a.proteina && `${num(a.proteina)} gramos de proteína`, a.fecha && a.fecha !== todayKey() && sayDate(a.fecha)]);
    case 'gasto': return some([`${a.inversion ? 'Inversión' : 'Gasto'}: ${a.concepto || ''}`, a.valor && fmtMoney(a.valor), a.categoria && `en ${lower(a.categoria)}`, a.fecha && a.fecha !== todayKey() && sayDate(a.fecha)]);
    case 'pedido': return some([`Pedido: ${a.descripcion || ''}`, a.cliente && `de ${a.cliente}`, a.cantidad > 1 && `${a.cantidad} unidades`, a.precio && fmtMoney(a.precio), a.material && `en ${a.material}`, a.estado && `estado ${a.estado === 'produccion' ? 'en producción' : a.estado}`]);
    case 'estudio': return some([`Sesión de estudio de ${sub(a.materia)}`, a.tema, `${num(a.minutos)} minutos`, a.fecha && sayDate(a.fecha)]);
    case 'nota': return some([`Apunte: ${a.titulo || ''}`, a.materia && `de ${sub(a.materia)}`]) + (a.contenido ? `. Dice: ${String(a.contenido).replace(/\s+/g, ' ').slice(0, 220)}` : '');
    case 'completar_tarea': return speakable(label?.t || '');
    case 'editar': return `${speakable(label?.t)}, ${speakable(label?.s)}`;
    case 'borrar': return some([speakable(label?.t), label?.s && speakable(label.s)]);
    default: return some([speakable(label?.t), speakable(label?.s)]);
  }
}
const mins = (m) => { m = Number(m); return m % 1440 === 0 ? `${m / 1440} día${m === 1440 ? '' : 's'}` : m % 60 === 0 ? `${m / 60} hora${m === 60 ? '' : 's'}` : `${m} minutos`; };

/** Lee las propuestas (máximo 6 seguidas) y pregunta si las confirma */
export function readProposals(acts, labelOf, max = 6) {
  if (!acts.length) return '';
  const items = acts.slice(0, max).map((a) => describeAction(a, labelOf(a)).replace(/[.\s]+$/, '') + '.');
  const rest = acts.length - items.length;
  const onlyDelete = acts.every((a) => a.tipo === 'borrar');
  const ask = onlyDelete ? 'Para borrar, toca el botón en la pantalla.' : rest ? `Y ${rest} más. ¿Confirmo todo, o te leo lo que falta?` : acts.length === 1 ? '¿Lo confirmo?' : '¿Los confirmo?';
  return `${items.join(' ')} ${ask}`;
}
/** Quita el relleno: "Te dejo esto para que lo confirmes", "¿Lo confirmas?" */
export const dropFiller = (t) => String(t || '').split(/(?<=[.!?…:])\s+|\n+/).filter((s) => s.trim() && !/confirm|^¿(lo|la|los|las) (borro|elimino|cambio|agrego|creo|anoto|guardo)|te (lo |la |los |las )?dejo|te propongo|aqu[ií] (est[aá]|tienes) la propuesta|revisa la (tarjeta|propuesta)|est[aá]s? de acuerdo/i.test(s)).join(' ').trim();
