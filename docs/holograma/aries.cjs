// Lado de la Pantalla Holográfica: recibe órdenes de Aries (Organizador). Va en app/aries.cjs
// En main.js, cuando la app esté lista:  require('./aries.cjs').iniciar(o => pedirALaVentana(o))
// atender(o) recibe { orden, pieza, nombre, valor } y devuelve (o promete) { ok, dice?, codigo?, estado? }
const { app } = require('electron');
const net = require('net'), fs = require('fs'), path = require('path');
const CANAL = process.env.HOLO_PIPE || (process.platform === 'win32' ? '\\\\.\\pipe\\pantalla-holografica-aries' : '/tmp/pantalla-holografica-aries.sock');
let srv = null;
function iniciar(atender) {
  // Anota dónde está la app, para que Aries pueda abrirla
  if (app.isPackaged) fs.promises.writeFile(path.join(app.getPath('userData'), 'aries.json'), JSON.stringify({ exe: process.execPath })).catch(() => {});
  if (process.platform !== 'win32') fs.rmSync(CANAL, { force: true });
  srv = net.createServer((s) => {
    let resto = ''; s.setEncoding('utf8'); s.on('error', () => {});
    s.on('data', async (d) => {
      resto += d; if (resto.length > 1e5) return s.destroy();
      const l = resto.split('\n'); resto = l.pop();
      for (const x of l) {
        let m = {}, r;
        try { m = JSON.parse(x); r = await atender({ orden: String(m.orden || ''), pieza: String(m.pieza || ''), nombre: String(m.nombre || ''), valor: String(m.valor || '') }); }
        catch (e) { r = { ok: false, codigo: 'error' }; }
        if (!s.destroyed) s.write(JSON.stringify({ v: 1, id: m.id, ...(r || { ok: false, codigo: 'desconocida' }) }) + '\n');
      }
    });
  });
  srv.on('error', (e) => console.warn('Aries no se puede conectar:', e.message));
  srv.listen(CANAL);
  app.on('will-quit', () => srv?.close());
}
module.exports = { iniciar };
