'use strict';
const { app, BrowserWindow, protocol, Menu, ipcMain, screen, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const { Readable } = require('stream');

protocol.registerSchemesAsPrivileged([
  { scheme: 'pov', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } },
]);

// ---- GPU / 性能开关：保证隐藏窗口也能全速渲染 ----
if (process.argv.includes('--software') || process.env.POV_SOFTWARE_GL === '1') {
  // 兜底：用 SwiftShader 软件渲染 WebGL（很慢，但在没有可用 GPU 的环境里仍可运行）
  require('electron').app.commandLine.appendSwitch('use-angle', 'swiftshader');
  require('electron').app.commandLine.appendSwitch('enable-unsafe-swiftshader');
}
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('enable-zero-copy');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');

const P = require('./paths');
const IPC = require('./ipc');

const argv = process.argv.slice(app.isPackaged ? 1 : 2);
const argOf = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : null; };
const hasArg = (name) => argv.includes(name);
const cliJob = argOf('--render');
const uiTest = argOf('--ui-test');

const MIME = { '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.mkv': 'video/x-matroska', '.webm': 'video/webm', '.avi': 'video/x-msvideo',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.flac': 'audio/flac', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.ogg': 'audio/ogg',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.cube': 'text/plain', '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };

/** 本地文件流式响应（支持 Range，保证 <video>/<audio> 可以拖动与快速定位） */
function serveFile(abs, request) {
  const st = fs.statSync(abs); const size = st.size; const type = MIME[path.extname(abs).toLowerCase()] || 'application/octet-stream';
  const range = request.headers.get('range'); const m = range && /bytes=(\d*)-(\d*)/.exec(range);
  if (m && size > 0) {
    let start = m[1] ? parseInt(m[1], 10) : 0; let end = m[2] ? parseInt(m[2], 10) : size - 1;
    if (!m[1] && m[2]) { start = Math.max(0, size - parseInt(m[2], 10)); end = size - 1; }
    end = Math.min(end, size - 1); if (start > end) return new Response('range', { status: 416 });
    return new Response(Readable.toWeb(fs.createReadStream(abs, { start, end })), { status: 206, headers: { 'Content-Type': type, 'Content-Length': String(end - start + 1), 'Content-Range': `bytes ${start}-${end}/${size}`, 'Accept-Ranges': 'bytes' } });
  }
  return new Response(Readable.toWeb(fs.createReadStream(abs)), { status: 200, headers: { 'Content-Type': type, 'Content-Length': String(size), 'Accept-Ranges': 'bytes' } });
}

function registerProtocol() {
  protocol.handle('pov', async (request) => {
    try {
      const u = new URL(request.url);
      const p = decodeURIComponent(u.pathname);
      if (p.startsWith('/m/')) {
        // 本地媒体文件： /m/<base64url(绝对路径)>.<ext>
        const b64 = p.slice(3).split('.')[0];
        return serveFile(Buffer.from(b64, 'base64url').toString('utf8'), request);
      }
      const rel = p === '/' ? '/index.html' : p;
      const file = path.normalize(path.join(P.rendererRoot, rel));
      if (!file.startsWith(P.rendererRoot)) return new Response('forbidden', { status: 403 });
      return serveFile(file, request);
    } catch (e) {
      return new Response(String(e && e.message ? e.message : e), { status: 404 });
    }
  });
}

let uiWin = null;
function createUiWindow() {
  const wa = screen.getPrimaryDisplay().workAreaSize;
  uiWin = new BrowserWindow({
    width: Math.min(1760, wa.width), height: Math.min(1020, wa.height), minWidth: 1200, minHeight: 720,
    backgroundColor: '#0a0e14', title: 'POV 片头制作器', show: false, autoHideMenuBar: true,
    icon: fs.existsSync(path.join(P.appRoot, 'build', 'icon-256.png')) ? path.join(P.appRoot, 'build', 'icon-256.png') : undefined,
    webPreferences: { preload: P.preload, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, webSecurity: true },
  });
  uiWin.once('ready-to-show', () => { uiWin.show(); if (wa.width <= 1600) uiWin.maximize(); });
  uiWin.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && (input.key === 'F12' || (input.control && input.shift && input.key.toLowerCase() === 'i'))) uiWin.webContents.toggleDevTools();
  });
  uiWin.webContents.on('console-message', (e, level, message) => {
    message = e && e.message !== undefined ? e.message : message;
    if (uiTest || hasArg('--verbose')) console.log('[ui]', message);
  });
  // 渲染进程用 beforeunload 标记“有未保存修改”；Electron 需要主进程来决定是否真的关闭
  uiWin.webContents.on('will-prevent-unload', (event) => {
    const choice = dialog.showMessageBoxSync(uiWin, { type: 'question', buttons: ['不保存，直接退出', '返回编辑'], defaultId: 1, cancelId: 1, title: '未保存的修改', message: '当前工程有未保存的修改。', detail: '现在退出将丢失这些修改。' });
    if (choice === 0) event.preventDefault();
  });
  uiWin.on('closed', () => { uiWin = null; if (!cliJob && !uiTest) { try { IPC.state.cancel = true; require('./decoder').closeAll(); require('./exporter').cancelAll(); } catch (_) { /* noop */ } app.quit(); } });
  IPC.setUiWindow(uiWin);
  uiWin.loadURL('pov://app/index.html');
  return uiWin;
}

async function runCli() {
  const logFile = argOf('--log');
  IPC.state.logger = (line) => {
    console.log(line);
    if (logFile) { try { fs.appendFileSync(logFile, line + '\n'); } catch (_) { /* noop */ } }
  };
  let last = 0;
  IPC.state.onProgress = (p) => {
    const now = Date.now();
    if (now - last > 2000 || p.done) { last = now; IPC.log(`[progress] ${p.frame}/${p.total} ${p.fps ? p.fps.toFixed(1) + 'fps' : ''} eta=${p.eta ? p.eta.toFixed(0) + 's' : '-'}`); }
  };
  try {
    const job = JSON.parse(fs.readFileSync(cliJob, 'utf8'));
    const t0 = Date.now();
    const result = await IPC.runRenderJob(job);
    IPC.log('[done] ' + JSON.stringify(result) + ` in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    app.exit(0);
  } catch (e) {
    IPC.log('[error] ' + (e && e.stack ? e.stack : e));
    app.exit(1);
  }
}

async function runUiTest() {
  const outDir = argOf('--out') || path.join(P.appRoot, '_shots');
  fs.mkdirSync(outDir, { recursive: true });
  ipcMain.handle('test:capture', async (ev, name) => {
    const img = await uiWin.webContents.capturePage();
    const f = path.join(outDir, name + '.png');
    fs.writeFileSync(f, img.toPNG());
    return f;
  });
  ipcMain.handle('test:mouse', async (ev, seq) => {
    for (const e of seq) {
      if (e.type === 'wait') { await new Promise((r) => setTimeout(r, e.ms)); continue; }
      const down = e.type === 'mouseDown' || e.held;
      uiWin.webContents.sendInputEvent({ type: e.type, x: Math.round(e.x), y: Math.round(e.y), button: 'left', clickCount: 1, modifiers: down ? ['leftButtonDown'] : [] });
      await new Promise((r) => setTimeout(r, e.delay === undefined ? 16 : e.delay));
    }
    return true;
  });
  ipcMain.handle('test:done', async (ev, result) => {
    if (result !== undefined) console.log('[ui-test result] ' + JSON.stringify(result));
    app.exit(0);
  });
  const win = createUiWindow();
  win.webContents.once('did-finish-load', async () => {
    const code = fs.readFileSync(uiTest, 'utf8');
    try {
      await win.webContents.executeJavaScript(`(async()=>{ try { ${code} } catch(e){ console.log('TEST ERROR '+(e&&e.stack||e)); await window.pov.invoke('test:done', {error:String(e&&e.stack||e)}); } })()`);
    } catch (e) { console.log('[ui-test exec error]', e); app.exit(2); }
  });
}

app.whenReady().then(() => {
  registerProtocol();
  IPC.register();
  Menu.setApplicationMenu(null);
  if (cliJob) { runCli(); return; }
  if (uiTest) { runUiTest(); return; }
  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) { app.quit(); return; }
  app.on('second-instance', () => { if (uiWin) { if (uiWin.isMinimized()) uiWin.restore(); uiWin.focus(); } });
  createUiWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createUiWindow(); });
});

app.on('window-all-closed', () => { if (!cliJob) app.quit(); });
app.on('will-quit', () => { try { require('./decoder').closeAll(); require('./exporter').cancelAll(); } catch (_) { /* noop */ } });
