// "Planear mi semana": propone bloques en tus huecos libres y tú eliges cuáles quedan
import { commit, upsert, state } from '../store.js';
import { esc, formModal, openModal, toast, fmtDateLong } from '../util.js';
import { icon } from '../icons.js';
import { sound } from '../sound.js';
import { planWeek } from '../planner.js';

const DAYS = [['lunes', 'Lun'], ['martes', 'Mar'], ['miercoles', 'Mié'], ['jueves', 'Jue'], ['viernes', 'Vie'], ['sabado', 'Sáb'], ['domingo', 'Dom']].map(([v, l]) => ({ v, l }));
const LS = 'organizador-plan';

export async function planDialog() {
  let p = {};
  try { p = JSON.parse(localStorage.getItem(LS) || '{}'); } catch { /* */ }
  const v = await formModal({
    title: 'Planear mi semana', submitLabel: 'Ver el plan',
    fields: [
      { name: 'horas_estudio_dia', label: 'Horas de estudio al día', type: 'number', step: 0.5, min: 0.5, value: p.horas_estudio_dia || 2 },
      { name: 'dias', label: 'Cuántos días', type: 'select', value: p.dias || 7, options: [3, 5, 7, 14] },
      { name: 'desde', label: 'Desde las', type: 'time', value: p.desde || '08:00' },
      { name: 'hasta', label: 'Hasta las', type: 'time', value: p.hasta || '21:00' },
      { name: 'evitar_estudio', label: 'Días sin estudio', type: 'checks', value: p.evitar_estudio || ['domingo'], options: DAYS },
      { name: 'evitar_gimnasio', label: 'Días sin gimnasio', type: 'checks', value: p.evitar_gimnasio || [], options: DAYS },
    ],
  });
  if (!v) return;
  try { localStorage.setItem(LS, JSON.stringify(v)); } catch { /* */ }
  const evs = planWeek(v);
  if (!evs.length) { toast('No encontré huecos libres o cosas por planear con esas horas.', { ms: 5000 }); return; }
  const days = [...new Set(evs.map((e) => e.fecha))];
  const ov = openModal({
    title: 'Tu plan', wide: true,
    body: `<p class="small muted">Quita lo que no quieras. Lo que aceptes queda en tu calendario y lo puedes mover o borrar cuando quieras.</p>${days.map((d) => `<h3 style="margin-top:12px">${esc(fmtDateLong(d))}</h3>${evs.map((e, i) => (e.fecha === d ? `<label class="checkline" style="margin-top:6px"><input type="checkbox" data-i="${i}" checked> <span class="num">${esc(e.hora)}-${esc(e.hora_fin)}</span> ${esc(e.titulo)}</label>` : '')).join('')}`).join('')}`,
    foot: `<button class="btn ghost" data-no>Cancelar</button><button class="btn primary" data-yes>${icon('check', 16)} Agregar al calendario</button>`,
  });
  ov.querySelector('[data-no]').onclick = () => ov.close();
  ov.querySelector('[data-yes]').onclick = () => {
    const sel = [...ov.querySelectorAll('[data-i]:checked')].map((x) => evs[Number(x.dataset.i)]);
    for (const e of sel) upsert('events', { type: 'evento', title: e.titulo, date: e.fecha, time: e.hora, endTime: e.hora_fin, place: '', repeat: '', reminderMins: 10, plan: true, planKind: e.planKind, subjectId: e.subjectId || '', taskId: e.taskId || '', saleId: e.saleId || '' });
    ov.close();
    if (sel.length) { sound('complete'); commit(); toast(`${sel.length} ${sel.length === 1 ? 'bloque agregado' : 'bloques agregados'}`, { icon: 'check' }); }
  };
  void state;
}
