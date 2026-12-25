// Cliente del canal local con la Pantalla Holográfica (tubería con nombre: solo la ven programas de este PC, no páginas web)
const net = require('net'), fs = require('fs'), path = require('path');
const PIPE = process.env.HOLO_PIPE || (process.platform === 'win32' ? '\\\\.\\pipe\\pantalla-holografica-aries' : '/tmp/pantalla-holografica-aries.sock');
let n = 0;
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
      if (buf.length > 1e6) return end({ ok: false, codigo: 'error' });
      const i = buf.indexOf('\n');
      if (i < 0) return;
      try { const r = JSON.parse(buf.slice(0, i)); end({ ok: r.ok === true, codigo: String(r.codigo || ''), dice: String(r.dice || '').slice(0, 300), estado: r.estado && typeof r.estado === 'object' ? { modelo: String(r.estado.modelo || '').slice(0, 120), piezas: (Array.isArray(r.estado.piezas) ? r.estado.piezas : []).slice(0, 300).map((x) => String(x).slice(0, 80)), modelos: (Array.isArray(r.estado.modelos) ? r.estado.modelos : []).slice(0, 200).map((x) => String(x).slice(0, 120)) } : undefined }); }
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
