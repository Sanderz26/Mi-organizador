// Cliente del canal local con la Pantalla Holográfica (tubería con nombre: solo la ven programas de este PC, no páginas web)
const net = require('net'), fs = require('fs'), path = require('path');
const PIPE = process.env.HOLO_PIPE || (process.platform === 'win32' ? '\\\\.\\pipe\\pantalla-holografica-aries' : '/tmp/pantalla-holografica-aries.sock');
let n = 0;
// Solo pasa lo que dice el acuerdo, con tipos y tamaños revisados
const str = (x, k) => String(x ?? '').slice(0, k), num = (x) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : null);
const list = (x, k, l) => (Array.isArray(x) ? x : []).slice(0, k).map((y) => str(y, l));
// Medidas: {ancho, fondo, alto} o [x, y, z]
const dims = (m) => { const l = Array.isArray(m) ? m : m && typeof m === 'object' ? [m.ancho, m.fondo, m.alto] : []; return l.length === 3 && l.every((x) => num(x) !== null) ? l : null; };
const piece = (d) => ({
  nombre: str(d?.nombre, 80), cantidad: Math.max(1, Math.round(num(d?.cantidad) || 1)), material: str(d?.material, 60),
  medidas: dims(d?.medidas), nota: str(d?.nota, 300), masa_conocida: num(d?.masa_conocida), sin_material: num(d?.sin_material),
  volumen: num(d?.volumen), area: num(d?.area), densidad: num(d?.densidad), masa: num(d?.masa), confiable: d?.confiable !== false,
  origen: Object.fromEntries(['material', 'densidad', 'masa', 'volumen'].map((k) => [k, str(d?.origen?.[k], 12)])),
});
// Una pieza llega como su ficha; el modelo o varias piezas, como totales con `piezas` adentro
const data = (d) => (!Array.isArray(d.piezas) ? { modelo: null, piezas: d.nombre ? [piece(d)] : [] } : { modelo: piece(d), piezas: d.piezas.slice(0, 2000).filter((x) => x?.nombre).map(piece) });
const shape = (r) => ({
  ok: r.ok === true, codigo: str(r.codigo, 40), dice: str(r.dice, 300),
  estado: r.estado && typeof r.estado === 'object' ? { resaltada: str(r.estado.resaltada, 80), modelo: str(r.estado.modelo, 120), piezas: list(r.estado.piezas, 2000, 80), modelos: list(r.estado.modelos, 200, 120) } : undefined,
  datos: r.datos && typeof r.datos === 'object' ? data(r.datos) : undefined,
});
function ask(m, ms) {
  return new Promise((resolve) => {
    let buf = '', over = false;
    const id = ++n, s = net.connect(PIPE);
    const end = (r) => { if (over) return; over = true; clearTimeout(t); s.destroy(); resolve(r); };
    const t = setTimeout(() => end({ ok: false, codigo: 'tarde' }), ms);
    s.setEncoding('utf8');
    s.on('connect', () => s.write(JSON.stringify({ v: 1, id, ...m }) + '\n'));
    s.on('data', (d) => {
      buf += d;
      if (buf.length > 4e6) return end({ ok: false, codigo: 'error' });
      const i = buf.indexOf('\n');
      if (i < 0) return;
      try { const r = JSON.parse(buf.slice(0, i)); end(shape(r)); }
      catch { end({ ok: false, codigo: 'error' }); }
    });
    s.on('error', (e) => end({ ok: false, codigo: /EACCES|EPERM/.test(e.code) ? 'permiso' : 'cerrada' }));
    s.on('close', () => end({ ok: false, codigo: 'cerrada' }));
  });
}
function register({ ipcMain, app, shell }) {
  ipcMain.handle('holo', (_e, m = {}) => { const o = {}; for (const k of ['orden', 'pieza', 'nombre', 'valor']) o[k] = String(m[k] || '').slice(0, 200); return ask(o, o.orden === 'estado' ? 700 : 8000); });
  // La app del holograma es portátil: ella misma deja anotado dónde está
  ipcMain.handle('holo:start', async () => {
    try {
      const { exe } = JSON.parse(await fs.promises.readFile(path.join(app.getPath('appData'), 'Pantalla Holografica', 'aries.json'), 'utf8'));
      if (!path.isAbsolute(exe) || path.basename(exe).toLowerCase() !== 'pantalla holografica.exe' || !fs.existsSync(exe)) return { ok: false };
      return { ok: !(await shell.openPath(exe)) };
    } catch { return { ok: false }; }
  });
}
module.exports = { register, ask };
