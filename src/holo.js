// Pantalla Holográfica (solo PC): Aries le da órdenes por un canal local. El acuerdo está en docs/holograma/LEEME.md
import { norm } from './util.js';

const send = (m) => (window.native?.holo ? window.native.holo(m).catch(() => ({ ok: false, codigo: 'cerrada' })) : Promise.resolve({ ok: false, codigo: 'cerrada' }));
export const holoSupported = () => !!window.native?.holo;
/** { modelo, piezas, modelos } si la app está abierta; si no, null */
export async function holoState() { if (!holoSupported()) return null; const r = await send({ orden: 'estado' }); return r.ok ? r.estado || {} : null; }

export const ORDERS = {
  desarmar: 'Desarmado.', armar: 'Armado.', corte: 'Corte activado.', quitar_corte: 'Quité el corte.', invertir_corte: 'Corte invertido.',
  girar: 'Girando.', detener_giro: 'Giro detenido.', acercar: 'Más cerca.', alejar: 'Más lejos.', centrar: 'Vista centrada.',
  ocultar: 'Oculta.', mostrar: 'Visible.', mostrar_todo: 'Todas las piezas visibles.', senalar: 'Ahí está.', estilo: 'Estilo cambiado.',
  siguiente: 'Siguiente modelo.', anterior: 'Modelo anterior.', abrir: 'Abierto.', quitar_resaltado: 'Quité el resaltado.', material: 'Material asignado.', traer_solidworks: 'Trayendo lo que tienes en SolidWorks.',
};

export async function runHolo({ orden, pieza = '', nombre = '', valor = '' }) {
  if (!holoSupported()) throw new Error('El holograma solo se maneja desde el PC.');
  if (orden === 'iniciar') {
    if (await holoState()) return 'La Pantalla Holográfica ya está abierta.';
    const r = await window.native.holoStart();
    if (!r?.ok) throw new Error('No sé dónde está la Pantalla Holográfica. Ábrela tú esta vez y después ya la encuentro.');
    return 'Abriendo la Pantalla Holográfica.';
  }
  if (!ORDERS[orden]) throw new Error('Esa orden del holograma no la conozco.');
  const r = await send({ orden, pieza, nombre, valor });
  if (r.ok) return r.dice || ORDERS[orden];
  throw fail(r);
}
/** Datos de una pieza, o de todas si no se dice cuál: { modelo, piezas: [...] } */
export async function holoData(pieza = '') {
  let r = await send({ orden: 'datos', pieza });
  if (r.codigo === 'calculando') { await new Promise((k) => setTimeout(k, 1500)); r = await send({ orden: 'datos', pieza }); }
  if (r.ok && r.datos) return r.datos;
  throw r.ok || r.codigo === 'desconocida' ? new Error('Tu versión de la Pantalla Holográfica todavía no me da los datos de las piezas. Hay que actualizarla.') : fail(r);
}
function fail(r) {
  return Object.assign(new Error(r.dice || { cerrada: 'La Pantalla Holográfica no está abierta, o es una versión que todavía no se conecta conmigo.', tarde: 'La Pantalla Holográfica no me respondió.', permiso: 'No pude conectarme. Abre la Pantalla Holográfica sin "Ejecutar como administrador".', desconocida: 'Esa versión de la Pantalla Holográfica todavía no sabe hacer eso.' }[r.codigo] || 'La Pantalla Holográfica no pudo hacerlo.'), { codigo: r.codigo });
}

/** Órdenes cortas que se entienden sin la IA, para que respondan al instante. null si no es una. */
export function quickHolo(text) {
  const t = norm(text).replace(/[.,;:!?¡¿]/g, ' ').replace(/\b(aries|por favor|porfa|oye|ahora|ya)\b/g, ' ').replace(/\s+/g, ' ').trim();
  if (t.split(' ').length > 8) return null;
  const obj = '(?: (?:el|la|lo|los|las|mi))?(?: (?:modelo|motor|holograma|ensamblaje|pieza|conjunto|todo))?(?: en el holograma)?';
  const is = (re) => new RegExp(`^(?:${re})${obj}$`).test(t);
  if (/^(abre|abreme|inicia|enciende|prende|muestrame) (el holograma|la pantalla holografica)$/.test(t)) return { orden: 'iniciar' };
  // Corte con dirección: "córtalo de lado", "muéstrame el corte por arriba"
  const c = t.match(/^(?:corta(?:lo|la)?(?: (?:el|la) (?:modelo|motor|pieza|ensamblaje))?|(?:haz(?:le)? |activa |pon |muestra(?:me)? )?(?:un |el )?corte) (?:de |por |desde |visto de |visto desde )?(?:el |la |un )?(lado|costado|lateral|arriba|encima|horizontal|frente|adelante|delante|frontal)$/);
  if (c) return { orden: 'corte', valor: /lado|costado|lateral/.test(c[1]) ? 'lado' : /arriba|encima|horizontal/.test(c[1]) ? 'arriba' : 'frente' };
  if (/^(cambia (el |la direccion del )?corte|otro corte|siguiente corte)$/.test(t)) return { orden: 'corte' };
  if (is('desarma(?:lo|la|me)?|desarmar|explota(?:lo|la)?|separa las piezas')) return { orden: 'desarmar' };
  if (is('arma(?:lo|la|me)?|armar|vuelve(?:lo|la)? a armar(?:lo|la)?')) return { orden: 'armar' };
  if (/^(quita|cierra|apaga|desactiva)(me)? (el )?corte$/.test(t)) return { orden: 'quitar_corte' };
  if (/^(invierte|voltea) (el )?corte$/.test(t)) return { orden: 'invertir_corte' };
  if (/^(corta(lo|la)?|haz(le)? un corte|(activa|muestrame|muestra|pon) (el |un )?corte|(muestrame|muestra)(lo|la)? por dentro)$/.test(t) || is('corta')) return { orden: 'corte' };
  if (/^((para|deten|quita) (el giro|de girar)|detenlo|no gires|deja de girar)$/.test(t)) return { orden: 'detener_giro' };
  if (is('gira(?:lo|la)?|ponlo a girar|rota(?:lo|la)?')) return { orden: 'girar' };
  if (is('acerca(?:lo|la|te)?|mas cerca|agranda(?:lo|la)?|hazlo mas grande')) return { orden: 'acercar' };
  if (is('aleja(?:lo|la|te)?|mas lejos|achica(?:lo|la)?|hazlo mas pequeno')) return { orden: 'alejar' };
  if (is('centra(?:lo|la)?')) return { orden: 'centrar' };
  if (/^(muestra|muestrame|ensena|ensename) todas las piezas$/.test(t)) return { orden: 'mostrar_todo' };
  if (/^(siguiente|el siguiente|otro) modelo$/.test(t)) return { orden: 'siguiente' };
  if (/^(modelo anterior|el modelo anterior|anterior modelo)$/.test(t)) return { orden: 'anterior' };
  if (/^(trae|traeme|muestra|muestrame|carga) (lo|lo que tengo|lo que esta)( abierto)? (de|en) solid ?works$/.test(t)) return { orden: 'traer_solidworks' };
  const many = /\b(los|las|todos|todas)\b/.test(t);
  let m = t.match(/^(oculta|esconde|quita)(?:me)? (?:la|el|las|los) (.+)$/);
  if (m) return { orden: 'ocultar', pieza: m[2], needsPiece: true, many };
  m = t.match(/^(senala|resalta|donde esta|cual es)(?:me)? (?:la|el|las|los) (.+)$/);
  if (m) return { orden: 'senalar', pieza: m[2], needsPiece: true, many };
  m = t.match(/^(muestra|muestrame|aparece)(?:me)? (?:la|el|las|los) (.+)$/);
  if (m) return { orden: 'mostrar', pieza: m[2], needsPiece: true, many };
  m = t.match(/^(?:abre|abreme|carga|ponme|pon) (?:(?:la|el|las|los|mi) )?(?:modelo (?:de |del )?)?(.+?)(?: en el holograma)?$/);
  if (m) return { orden: 'abrir', nombre: m[1], needsModel: true };
  return null;
}
/** ¿Esa pieza existe en el modelo abierto? (para no confundir "muéstrame las tareas" con una pieza) */
export const hasModel = (st, name) => hasPiece({ piezas: st?.modelos }, name);
export function hasPiece(st, name) {
  const w = norm(name).split(/[^a-z0-9]+/).filter((x) => x.length > 2).map((x) => x.replace(/e?s$/, ''));
  return !!w.length && (st?.piezas || []).some((p) => { const n = norm(p); return w.every((x) => n.includes(x)); });
}
