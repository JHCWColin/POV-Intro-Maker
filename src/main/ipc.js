'use strict';
// 主进程 IPC：对话框、文件、媒体处理、解码流、导出编码、渲染任务调度
const { ipcMain, dialog, shell, BrowserWindow, app, nativeImage } = require('electron');
const fs = require('fs');
const path = require('path');
const P = require('./paths');
const FF = require('./ffmpeg');
const Decoder = require('./decoder');
const Exporter = require('./exporter');
const Netease = require('./netease');

const state = { uiWin: null, renderWin: null, job: null, cancel: false, logger: null };

function log(...a) { const line = a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' '); if (state.logger) state.logger(line); else console.log(line); }

function setUiWindow(w) { state.uiWin = w; }
function sendUi(ch, payload) { if (state.uiWin && !state.uiWin.isDestroyed()) state.uiWin.webContents.send(ch, payload); }

function toBuffer(x) {
  if (Buffer.isBuffer(x)) return x;
  if (x instanceof ArrayBuffer) return Buffer.from(x);
  if (ArrayBuffer.isView(x)) return Buffer.from(x.buffer, x.byteOffset, x.byteLength);
  return Buffer.from(x);
}

/** 创建隐藏的渲染窗口（导出 / 静帧渲染） */
function createRenderWindow() {
  const win = new BrowserWindow({
    show: false, width: 1280, height: 720, backgroundColor: '#000000',
    webPreferences: { preload: P.preload, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, webSecurity: true },
  });
  win.webContents.on('console-message', (e, level, message) => { log('[render]', e && e.message !== undefined ? e.message : message); });
  return win;
}

function register() {
  const h = (ch, fn) => ipcMain.handle(ch, async (ev, ...args) => {
    try { return await fn(...args); } catch (e) { log('[ipc error]', ch, e && e.stack ? e.stack : String(e)); throw e; }
  });

  // ---------- 系统 ----------
  h('sys:info', async () => ({
    version: app.getVersion(), electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node,
    ffmpeg: await FF.version(), ffmpegPath: P.ffmpeg, packaged: P.isPackaged, musicDir: P.musicDir, samplesDir: P.samplesDir,
    cacheDir: P.cacheDir(), platform: process.platform, cpus: require('os').cpus().length,
    gpu: await app.getGPUInfo('basic').catch(() => null),
  }));
  h('sys:encoders', () => FF.detectEncoders());
  h('sys:openPath', (p) => shell.openPath(p));
  h('sys:showItem', (p) => shell.showItemInFolder(p));
  h('sys:cacheSize', async () => {
    const d = P.cacheDir(); let n = 0;
    for (const f of fs.readdirSync(d)) { try { n += fs.statSync(path.join(d, f)).size; } catch (_) { /* noop */ } }
    return n;
  });
  h('sys:clearCache', async () => {
    const d = P.cacheDir();
    for (const f of fs.readdirSync(d)) { try { fs.unlinkSync(path.join(d, f)); } catch (_) { /* noop */ } }
    return true;
  });

  // ---------- 对话框 ----------
  h('dialog:openFiles', async (o = {}) => {
    const r = await dialog.showOpenDialog(state.uiWin, {
      title: o.title || '选择文件', properties: ['openFile', ...(o.multi ? ['multiSelections'] : [])], filters: o.filters || [],
      defaultPath: o.defaultPath,
    });
    return r.canceled ? [] : r.filePaths;
  });
  h('dialog:saveFile', async (o = {}) => {
    const r = await dialog.showSaveDialog(state.uiWin, { title: o.title || '保存', defaultPath: o.defaultPath, filters: o.filters || [] });
    return r.canceled ? null : r.filePath;
  });
  h('dialog:openDir', async (o = {}) => {
    const r = await dialog.showOpenDialog(state.uiWin, { title: o.title || '选择文件夹', properties: ['openDirectory', 'createDirectory'], defaultPath: o.defaultPath });
    return r.canceled ? null : r.filePaths[0];
  });

  // ---------- 网易云音乐 ----------
  h('netease:search', Netease.search);
  h('netease:preview', Netease.preview);
  h('netease:download', Netease.download);
  h('netease:openDownloads', Netease.openDownloads);

  // ---------- 文件 ----------
  h('fs:readText', (p) => fs.readFileSync(p, 'utf8'));
  h('fs:writeText', (p, text) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text, 'utf8'); return true; });
  h('fs:exists', (p) => fs.existsSync(p));
  h('fs:stat', (p) => { try { const s = fs.statSync(p); return { size: s.size, mtimeMs: s.mtimeMs, isDir: s.isDirectory() }; } catch (_) { return null; } });
  h('fs:listDir', (p, exts) => {
    try {
      return fs.readdirSync(p).filter((f) => !exts || exts.includes(path.extname(f).toLowerCase())).map((f) => path.join(p, f));
    } catch (_) { return []; }
  });
  h('fs:readBinary', (p) => fs.readFileSync(p));

  // ---------- 媒体 ----------
  h('media:probe', (file) => FF.probe(file));
  h('media:prepareMusic', FF.prepareMusic);
  h('media:proxy', async (file, opts = {}) => {
    const info = await FF.probe(file);
    const r = await FF.makeProxy(info, {
      height: opts.height,
      onProgress: (p) => sendUi('media:progress', { file, kind: 'proxy', progress: p }),
    });
    sendUi('media:progress', { file, kind: 'proxy', progress: 1 });
    return r;
  });
  h('media:thumbs', async (file, proxyPath) => { const info = await FF.probe(file); return FF.makeThumbs(info, proxyPath); });
  h('media:sampleFrames', (file, o) => FF.sampleFrames(file, o).then((r) => ({ w: r.w, h: r.h, count: r.count, data: r.data })));
  h('media:audioPcm', (file, o) => FF.audioPcm(file, o));
  h('media:cover', (file) => FF.extractCover(file));
  h('media:frame', async (file, t, width) => {
    const out = path.join(P.cacheDir(), `frame_${FF.fileKey(file)}_${Math.round(t * 1000)}_${width || 640}.jpg`);
    if (!fs.existsSync(out)) await FF.extractFrame(file, t, out, width || 640);
    return out;
  });

  // ---------- 解码流（导出 / 静帧） ----------
  h('decoder:open', (o) => Decoder.open(o));
  h('decoder:frame', async (id, k) => Decoder.frame(id, k));
  h('decoder:close', (id) => { Decoder.close(id); return true; });

  // ---------- 导出编码 ----------
  h('export:start', (job) => Exporter.start(job));
  h('export:push', async (id, buf) => {
    if (state.cancel) return { cancel: true };
    await Exporter.push(id, toBuffer(buf));
    return { cancel: false };
  });
  h('export:finish', (id) => Exporter.finish(id));
  h('export:cancel', (id) => { Exporter.cancel(id); return true; });
  // RGBA → BGRA（nativeImage 在 Windows 上按 BGRA 解释位图）
  const rgbaToBgra = (buf) => { const b = Buffer.from(toBuffer(buf)); for (let i = 0; i < b.length; i += 4) { const r = b[i]; b[i] = b[i + 2]; b[i + 2] = r; } return b; };
  h('export:savePng', async (p, buf, w, hh) => {
    const img = nativeImage.createFromBitmap(rgbaToBgra(buf), { width: w, height: hh });
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, img.toPNG());
    return true;
  });
  h('export:saveJpg', async (p, buf, w, hh, quality) => {
    const img = nativeImage.createFromBitmap(rgbaToBgra(buf), { width: w, height: hh });
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, img.toJPEG(quality || 92));
    return true;
  });

  // ---------- 渲染任务（主窗口 → 隐藏渲染窗口） ----------
  h('render:start', async (job) => runRenderJob(job));
  h('render:cancel', () => { state.cancel = true; Decoder.closeAll(); return true; });
  ipcMain.on('render:progress', (ev, p) => { sendUi('render:progress', p); if (state.onProgress) state.onProgress(p); });
  ipcMain.on('render:log', (ev, m) => { log('[render]', m); sendUi('render:status', String(m)); });
}

/** 运行渲染任务：创建渲染窗口，等待其就绪，投递任务，等待结束 */
function runRenderJob(job) {
  return new Promise((resolve, reject) => {
    if (state.renderWin && !state.renderWin.isDestroyed()) return reject(new Error('已有渲染任务在运行'));
    state.cancel = false;
    const win = createRenderWindow();
    state.renderWin = win;
    state.job = job;
    const cleanup = () => {
      Decoder.closeAll();
      ipcMain.removeAllListeners('render:ready');
      ipcMain.removeAllListeners('render:done');
      ipcMain.removeAllListeners('render:error');
      if (!win.isDestroyed()) win.destroy();
      state.renderWin = null;
    };
    ipcMain.once('render:ready', () => { win.webContents.send('render:job', job); });
    ipcMain.once('render:done', (ev, result) => { cleanup(); resolve(result); });
    ipcMain.once('render:error', (ev, msg) => { const wasCancel = state.cancel; cleanup(); if (wasCancel) resolve({ cancelled: true }); else reject(new Error(msg)); });
    win.webContents.on('render-process-gone', (e, d) => { const wasCancel = state.cancel; cleanup(); if (wasCancel) resolve({ cancelled: true }); else reject(new Error('渲染进程崩溃: ' + d.reason)); });
    win.loadURL('pov://app/render.html');
  });
}

module.exports = { register, setUiWindow, runRenderJob, log, state };
