// Tabla de materiales y novedades, con la fuente de cada dato
import { openModal, esc, toast } from '../util.js';
import { icon } from '../icons.js';
import { findMaterials, allMaterials, rowText, SOURCES, confOf, news, isAdded, addNews, refreshNews, loadSolidworks } from '../materials.js';

const TAG = { alta: ['ok', 'Confiable'], media: ['', 'Valor típico'], baja: ['warn', 'Por confirmar'], nuevo: ['info', 'Novedad que agregaste'] };
export function openMaterials(tab = 'tabla') {
  const cats = [...new Set(allMaterials().map((r) => r.c))].sort((a, b) => a.localeCompare(b, 'es'));
  const ov = openModal({
    title: 'Materiales', wide: true,
    body: `<div class="split mat-tabs"><button class="btn sm" data-t="tabla">Tabla</button><button class="btn sm" data-t="nuevo">Novedades (${news().length})</button><button class="btn sm" data-t="fuentes">Fuentes</button></div><div data-mat></div>`,
  });
  const box = ov.querySelector('[data-mat]');
  const link = (u, t) => !u ? esc(t) : `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(t)}</a>`;
  const views = {
    tabla() {
      box.innerHTML = `<div class="mat-find"><input type="text" data-q placeholder="Busca: 6061, acero 4140, PETG, caoba…" aria-label="Buscar material"><select data-c aria-label="Familia"><option value="">Todas las familias</option>${cats.map((c) => `<option>${esc(c)}</option>`).join('')}</select></div><div data-l></div>`;
      const q = box.querySelector('[data-q]'), c = box.querySelector('[data-c]'), l = box.querySelector('[data-l]');
      const draw = () => {
        const r = findMaterials({ q: q.value, categoria: c.value }, 60);
        l.innerHTML = `<p class="muted small">${r.length === 60 ? 'Se muestran 60. Escribe algo para acotar.' : r.length === 1 ? "1 resultado" : `${r.length} resultados`}</p>` + r.map((m) => { const t = TAG[confOf(m)]; return `<div class="mat-row"><div class="mat-h"><b>${esc(m.n)}${m.eq ? ` <span class="muted">≈ ${esc(m.eq)}</span>` : ''}</b><span class="pill ${t[0]}">${t[1]}</span></div><div>${esc(rowText(m))}</div>${m.u ? `<div class="muted small">${esc(m.u)}</div>` : ''}<div class="small">Fuente: ${m.w ? link(m.w, m.s === 'nuevo' ? 'ver noticia' : SOURCES[m.s][0]) : link(SOURCES[m.s][1], SOURCES[m.s][0])}</div></div>`; }).join('');
      };
      q.oninput = draw; c.onchange = draw; draw();
    },
    nuevo() {
      const l = news();
      box.innerHTML = l.length ? l.map((n) => `<div class="mat-row"><div class="mat-h"><b>${esc(n.nombre)}</b><span class="pill ${n.estado === 'comprable' ? 'ok' : 'warn'}">${n.estado === 'comprable' ? 'Ya se consigue' : 'De laboratorio'}</span></div><div>${esc(n.resumen)}</div>${n.para_que ? `<div class="muted small">${esc(n.para_que)}</div>` : ''}<div class="split small">${link(n.url, `${n.fuente || 'Fuente'} · ${n.fecha}`)}<div class="spacer"></div>${isAdded(n) ? '<span class="muted">En tu tabla</span>' : `<button class="btn sm" data-add="${esc(n.id)}">${icon('plus', 15)} Agregar a mi tabla</button>`}</div></div>`).join('') : '<p class="muted">Todavía no hay novedades. Se buscan una vez por semana.</p>';
      box.querySelectorAll('[data-add]').forEach((b) => { b.onclick = () => { toast(addNews(b.dataset.add)); views.nuevo(); }; });
    },
    fuentes() {
      const all = allMaterials();
      box.innerHTML = `<p class="muted small">Valores típicos para elegir y prediseñar. Para una pieza que cargue peso o de la que dependa la seguridad de alguien, usa la ficha del proveedor y la norma.</p>` + Object.entries(SOURCES).map(([k, s]) => `<div class="mat-row"><div class="mat-h"><b>${link(s[1], s[0])}</b><span class="pill ${TAG[s[3]][0]}">${TAG[s[3]][1]}</span></div><div class="small muted">${all.filter((r) => r.s === k).length} materiales · Licencia: ${esc(s[2])}</div></div>`).join('') + '<p class="muted small">La guía de "qué se usa para cada cosa" la redactó Claude con práctica común de ingeniería: no sale de una fuente, así que úsala como punto de partida.</p>';
    },
  };
  const go = (t) => { ov.querySelectorAll('[data-t]').forEach((b) => b.classList.toggle('primary', b.dataset.t === t)); views[t](); };
  ov.querySelectorAll('[data-t]').forEach((b) => { b.onclick = () => go(b.dataset.t); });
  go(tab);
  loadSolidworks().then(() => { if (ov.isConnected && ov.querySelector('[data-t="tabla"]').classList.contains('primary') && !box.querySelector('[data-q]')?.value) go('tabla'); });
  refreshNews().then(() => { const b = ov.querySelector('[data-t="nuevo"]'); if (b) b.textContent = `Novedades (${news().length})`; });
}
