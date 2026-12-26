// Biblioteca de materiales de SolidWorks: se lee de la instalación de este PC y no sale de aquí
const fs = require('fs'), path = require('path');
const { execFile } = require('child_process');

const reg = (args) => new Promise((ok) => execFile('reg.exe', args, { windowsHide: true, timeout: 6000, maxBuffer: 4e6 }, (_e, out) => ok(String(out || ''))));
const libs = (root) => ['spanish', 'english'].map((l) => path.join(root, 'lang', l, 'sldmaterials')).find((d) => fs.existsSync(path.join(d, 'solidworks materials.sldmat')));
async function findLib(app, shell) {
  const tries = [];
  // El acceso directo guarda la carpeta de instalación
  for (const base of [process.env.ProgramData, app.getPath('appData')].filter(Boolean)) {
    const dir = path.join(base, 'Microsoft', 'Windows', 'Start Menu', 'Programs');
    for (const d of await fs.promises.readdir(dir).catch(() => [])) {
      if (!/solidworks \d{4}/i.test(d)) continue;
      for (const f of await fs.promises.readdir(path.join(dir, d)).catch(() => [])) if (/^solidworks.*\.lnk$/i.test(f)) { try { const l = shell.readShortcutLink(path.join(dir, d, f)); tries.push(l.cwd, l.target && path.dirname(l.target)); } catch { /* */ } }
    }
  }
  for (const c of 'CDBEFGHIJ') tries.push(`${c}:\\Program Files\\SOLIDWORKS Corp\\SOLIDWORKS`, `${c}:\\SOLIDWORKS Corp\\SOLIDWORKS`, `${c}:\\SOLIDWORKS`);
  for (const t of tries) { const d = t && libs(t); if (d) return d; }
  const out = await reg(['query', 'HKLM\\SOFTWARE\\SolidWorks', '/s', '/v', 'SolidWorks Folder']);
  for (const m of out.matchAll(/REG_SZ\s+([^\r\n]+)/g)) { const d = libs(m[1].trim()); if (d) return d; }
  return null;
}
const un = (s) => String(s || '').replace(/&#xA;/gi, ' ').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
function parse(buf) {
  const t = buf[0] === 0xff && buf[1] === 0xfe ? buf.toString('utf16le') : buf.toString('utf8');
  const out = [];
  for (const c of t.split(/<classification /).slice(1)) {
    const cls = un((c.match(/^[^>]*?name="([^"]*)"/) || [])[1]);
    for (const m of c.split(/<material /).slice(1)) {
      const at = (k) => un((m.match(new RegExp(`^[^>]*?\\b${k}="([^"]*)"`)) || [])[1]);
      const v = (k, f) => { const x = m.match(new RegExp(`<${k}\\b[^>]*?\\bvalue="([^"]*)"`)); const n = x ? parseFloat(x[1].replace(',', '.')) : NaN; return n > 0 ? +(n * f).toPrecision(4) : undefined; };
      const pr = m.match(/<prop name="Financial Impact"[^>]*?value="([\d.]+)"/);
      const r = { n: at('name').replace(/\*+$/, ''), cls, d: v('DENS', 1e-3), E: v('EX', 1e-9), Sy: v('SIGYLD', 1e-6), Su: v('SIGXT', 1e-6), Sc: v('SIGXC', 1e-6), k: v('KX', 1), nota: at('propertysource').slice(0, 140), usd: pr ? +pr[1] : undefined };
      if (r.n && (r.d || r.E || r.Su)) out.push(r);
    }
  }
  return out;
}
async function read(dir) {
  const files = (await fs.promises.readdir(dir)).filter((f) => /\.sldmat$/i.test(f)).slice(0, 12), out = [];
  for (const f of files) { const p = path.join(dir, f); if ((await fs.promises.stat(p)).size < 2e7) out.push(...parse(await fs.promises.readFile(p))); }
  return out.slice(0, 5000);
}
function register({ ipcMain, app, shell }) {
  let once = null;
  ipcMain.handle('solidworks:materials', () => (once ||= (async () => { try { const d = await findLib(app, shell); return d ? { dir: d, lista: await read(d) } : { lista: [] }; } catch (e) { once = null; return { lista: [], error: String(e.message || e) }; } })()));
}
module.exports = { register, read, parse };
