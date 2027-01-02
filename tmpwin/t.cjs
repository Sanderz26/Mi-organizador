const { app, BrowserWindow, ipcMain, screen, desktopCapturer } = require('electron');
const fs = require('fs'), path = require('path');
app.whenReady().then(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const mk = async (c, o) => { const w = new BrowserWindow({ ...o, show: true }); await w.loadURL(`data:text/html,<body style="background:${c};font-size:60px">${c}`); return w; };
  const back = await mk('lime', { x: 0, y: 0, width: 700, height: 600 });
  const win = await mk('red', { x: 0, y: 0, width: 600, height: 500 });
  const src = fs.readFileSync(path.join(__dirname, '../electron/main.cjs'), 'utf8');
  const body = src.slice(src.indexOf("ipcMain.handle('screen:grab'"));
  let fn; const fake = { handle: (_n, f) => { fn = f; } };
  new Function('ipcMain', 'require', 'win', 'bubbleWin', body)(fake, require, win, null);
  win.focus(); await wait(1500);
  for (const hideSelf of [false, true]) {
    const r = await fn(null, { hideSelf });
    if (r.error) { console.log('RES', hideSelf, r.error); continue; }
    const b = Buffer.from(r.b64, 'base64'); fs.writeFileSync(path.join(__dirname, `cap_${hideSelf}.jpg`), b);
    const img = require('electron').nativeImage.createFromBuffer(b), s = img.getSize(), px = img.toBitmap(), i = (Math.round(300) * s.width + 300) * 4;
    console.log('RES', hideSelf, JSON.stringify(s), 'bgr', px[i], px[i + 1], px[i + 2]);
  }
  app.exit(0);
});
