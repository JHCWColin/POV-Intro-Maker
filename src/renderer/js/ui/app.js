// 应用入口：把 Store / Player / Bin / Timeline / Inspector 装配到一起
import { $, h, toast, modal, button, basename, dirname } from '../dom.js';
import { Store, serializeProject } from './store.js';
import { Player } from './player.js';
import { Bin, isVideo, VIDEO_EXT } from './bin.js';
import { Timeline } from './timeline.js';
import { Inspector } from './inspector.js';
import { runExport } from './exporter-ui.js';
import { planFilm, getSeries } from './planner.js';
import * as E from './edit.js';
import { parseLrc } from '../engine/audio.js';
import { defaultProject, newShotId } from '../project.js';
import { initAppearance } from './appearance.js';
import { setIcon } from '../icons.js';

const api = window.pov;
const store = new Store();
const rt = new Map(); // 运行期素材状态（代理路径 / 海报 / 序列），不入工程文件
window.__store = store; window.__rt = rt;

let sys = null; let player = null; let bin = null; let timeline = null; let inspector = null; let defaultMusicPath = '';
const setStatus = (m) => { $('#statusLine').textContent = m || ''; };
function timecode(seconds) {
  const cs = Math.round(seconds * 100);
  const minutes = String(Math.floor(cs / 6000)).padStart(2, '0');
  const wholeSeconds = String(Math.floor(cs / 100) % 60).padStart(2, '0');
  return minutes + ':' + wholeSeconds + '.' + String(cs % 100).padStart(2, '0');
}
initAppearance(() => {
  timeline?.redrawTracks();
  inspector?.shotS?.run();
});

/* ---------------- 默认音乐 ---------------- */
async function loadDefaultMusic(applyToProject = true) {
  const dir = sys.musicDir.replace(/\\/g, '/'); const mp3 = dir + '/default-music.mp3'; const lrc = dir + '/default-music.lrc'; defaultMusicPath = mp3;
  if (!applyToProject) return;
  let introEnd = null; let lrcText = ''; let fileDuration = 0;
  try { fileDuration = (await api.invoke('media:probe', mp3)).duration; } catch (_) { /* noop */ }
  try { lrcText = await api.invoke('fs:readText', lrc); const l = parseLrc(lrcText); introEnd = l.firstLyricTime; store.p.info.vocal = ''; } catch (_) { /* 无歌词 */ }
  store.update((p) => {
    p.music = { ...p.music, path: mp3, name: 'メル,初音ミク - さようなら、花泥棒さん.mp3', fileDuration, start: 0, duration: introEnd ? +introEnd.toFixed(2) : 26.88, lrc: lrcText, introEnd, gridLocked: false, bpm: null, t0: null, coverPath: '' };
    p.info.songTitle = 'さようなら、花泥棒さん'; p.info.songArtist = 'メル / 初音ミク'; p.info.vocal = '初音ミク'; p.info.composer = 'メル'; p.info.lyricist = 'メル'; p.info.arranger = 'メル'; p.info.album = '';
  }, { structure: true, noUndo: true });
}

/* ---------------- 工程文件 ---------------- */
async function newProject() {
  if (store.dirty && !confirm('当前工程有未保存的修改，仍要新建吗？')) return;
  rt.clear(); store.load(defaultProject()); await loadDefaultMusic(); store.dirty = false; player.refresh({ force: true }); updateTitle();
}
async function saveProject(as = false) {
  let file = store.file;
  if (!file || as) { file = await api.invoke('dialog:saveFile', { title: '保存工程', defaultPath: (store.p.name || 'POV工程') + '.povproj', filters: [{ name: 'POV 工程', extensions: ['povproj'] }] }); if (!file) return; }
  await api.invoke('fs:writeText', file, serializeProject(store.p)); store.file = file; store.dirty = false; updateTitle(); toast('工程已保存', 'ok', 1800);
}
async function openProject(file) {
  if (!file) { const r = await api.invoke('dialog:openFiles', { title: '打开工程', filters: [{ name: 'POV 工程', extensions: ['povproj', 'json'] }] }); file = r[0]; }
  if (!file) return;
  try {
    const text = await api.invoke('fs:readText', file); rt.clear(); store.load(JSON.parse(text), file); store.dirty = false; updateTitle();
    const missing = []; for (const c of store.p.clips) { if (!(await api.invoke('fs:exists', c.path))) missing.push(c.name); }
    if (missing.length) toast('以下素材文件已找不到：' + missing.slice(0, 3).join('、') + (missing.length > 3 ? '…' : ''), 'warn', 6000);
    bin.prepareAll(); player.refresh({ force: true });
  } catch (e) { toast('打开失败：' + (e.message || e), 'err'); }
}
function updateTitle() { document.title = `${store.p.name || '未命名'}${store.dirty ? ' •' : ''} — POV 片头制作器`; $('#projName').value = store.p.name || ''; }

/* ---------------- 音乐 ---------------- */
async function chooseMusic() {
  const project = store.p;
  const originalMusic = project.music;
  try {
    const [file] = await api.invoke('dialog:openFiles', {
      title: '选择背景音乐', filters: [{ name: '音频或视频', extensions: [
        'mp3', 'wav', 'flac', 'm4a', 'aac', 'ogg', 'opus', ...VIDEO_EXT.map((ext) => ext.slice(1)),
      ] }],
    });
    if (!file) return;
    const { path, info, extracted } = await api.invoke('media:prepareMusic', file);
    const lrcGuess = file.replace(/(\.[^.\\/]+)?$/, '.lrc');
    const lrcText = await api.invoke('fs:exists', lrcGuess) ? await api.invoke('fs:readText', lrcGuess).catch(() => '') : '';
    if (project !== store.p || originalMusic !== project.music) return;
    inspector.musicSearch.stopPreview();
    player.pause();
    applyMusic(path.replace(/\\/g, '/'), info, lrcText);
    toast(extracted ? '已提取视频音轨并用作背景音乐，正在分析节拍…' : '已载入音乐，正在分析节拍…');
  } catch (error) {
    toast((error.message || String(error)).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, ''), 'err');
  }
}

function applyMusic(path, info, lrcText, song) {
  const { firstLyricTime: introEnd, credits } = parseLrc(lrcText);
  const tags = Object.fromEntries(Object.entries(info?.tags || {}).map(([key, value]) => [key.toLowerCase(), value]));
  store.update((p) => {
    const duration = song
      ? Math.min(p.music.duration, info.duration)
      : Math.min(introEnd ? +introEnd.toFixed(2) : 30, info.duration);
    const durationChanged = duration !== p.music.duration;
    p.music = {
      ...p.music, path, name: info.name || basename(path), fileDuration: info.duration, start: 0, lrc: lrcText,
      introEnd, gridLocked: false, bpm: null, t0: null, coverPath: '', duration,
    };
    if (song) {
      const credit = (pattern) => credits.find(({ role }) => pattern.test(role))?.name;
      p.info.songTitle = song.title;
      p.info.songArtist = song.artist || tags.artist || '';
      p.info.vocal = credit(/演唱|主唱|歌手/) || tags.vocal || tags.performer || '';
      p.info.composer = credit(/作曲|词曲/) || tags.composer || '';
      p.info.lyricist = credit(/作词|词曲/) || tags.lyricist || tags.textwriter || '';
      p.info.arranger = credit(/编曲/) || tags.arranger || '';
      p.info.album = song.album || tags.album || '';
    } else {
      if (tags.title) p.info.songTitle = tags.title;
      if (tags.artist) p.info.songArtist = tags.artist;
      p.info.album = tags.album || '';
    }
    if (durationChanged) E.normalize(p, Math.max(0, duration - E.MIN_DUR));
  }, { structure: true });
}
async function resetMusic() { await loadDefaultMusic(); toast('已恢复默认音乐', 'ok', 1500); }
async function importLrc() {
  const f = await api.invoke('dialog:openFiles', { title: '选择歌词文件', filters: [{ name: 'LRC', extensions: ['lrc', 'txt'] }] }); if (!f[0]) return;
  const text = await api.invoke('fs:readText', f[0]); const l = parseLrc(text);
  store.update((p) => { p.music.lrc = text; p.music.introEnd = l.firstLyricTime; for (const c of l.credits) { if (/作曲/.test(c.role)) p.info.composer = c.name; else if (/作词/.test(c.role)) p.info.lyricist = c.name; else if (/编曲/.test(c.role)) p.info.arranger = c.name; } }, { structure: true });
  toast(l.firstLyricTime ? `歌词已导入，前奏约 ${l.firstLyricTime.toFixed(2)}s` : '歌词已导入', 'ok');
}
function readMusicInfo() {
  const m = store.p.music; const l = m.lrc ? parseLrc(m.lrc) : { credits: [] }; let n = 0;
  store.update((p) => { for (const c of l.credits) { if (/作曲/.test(c.role)) { p.info.composer = c.name; n++; } else if (/作词/.test(c.role)) { p.info.lyricist = c.name; n++; } else if (/编曲/.test(c.role)) { p.info.arranger = c.name; n++; } } });
  toast(n ? `已从歌词读取 ${n} 项` : '没有可读取的信息（请先导入含作者信息的歌词）', n ? 'ok' : 'warn');
}
function fitToIntro() {
  const m = store.p.music; if (!m.introEnd) { toast('当前音乐没有歌词前奏信息，可手动输入时长', 'warn'); return; }
  store.update((p) => { p.music.duration = +p.music.introEnd.toFixed(2); retime(p); }, { structure: true }); toast('已按前奏长度设定', 'ok', 1500);
}
function snapToBars() {
  const g = player.assets && player.assets.grid; if (!g) return; const m = store.p.music;
  const bars = Math.max(1, Math.round((m.duration - g.t0) / g.barDur)); const d = +(g.t0 + bars * g.barDur).toFixed(3);
  store.update((p) => { p.music.duration = d; retime(p); }, { structure: true }); toast(`已对齐为 ${bars} 个整小节：${d}s`, 'ok', 1800);
}
/** 影片总长变化后，把镜头铺满新总长 */
function retime(p) { const g = player.assets && player.assets.grid; E.normalize(p, undefined, g ? { t0: g.t0, spb: g.spb } : undefined); }

/* ---------------- 素材 / 一键编排 ---------------- */
async function importClips(paths) {
  const added = await bin.importPaths(paths);
  if (added.length && store.p.render.followSource) { const s = sourceResolution(); store.update((p) => { p.render.width = s.w; p.render.height = s.h; }, { key: 'render.res', structure: true }); }
  if (added.length && !store.p.shots.length) toast(`已导入 ${added.length} 个素材。点击「一键编排」自动生成片头`, 'ok', 4200);
}
async function pickClips() { const f = await api.invoke('dialog:openFiles', { title: '导入视频素材', multi: true, filters: [{ name: '视频', extensions: ['mp4', 'mov', 'mkv', 'm4v', 'avi', 'webm', 'mts', 'm2ts', 'wmv'] }] }); if (f.length) await importClips(f); }

async function autoArrange() {
  const clips = store.p.clips; if (!clips.length) { toast('请先导入视频素材', 'warn'); return; }
  const btn = $('#btnAuto'); btn.disabled = true; setStatus('智能编排：分析各素材中公交占屏最大的片段…');
  try {
    if (!player.assets) await player.refresh();
    const seriesById = new Map(); let i = 0;
    for (const c of clips) { setStatus(`智能编排：分析素材 ${++i}/${clips.length}  ${c.name}`); try { seriesById.set(c.id, await getSeries(api, rt, c)); } catch (e) { console.warn(e); } }
    const grid = player.assets.grid; const shots = planFilm({ clips, seriesById, grid, duration: store.duration, density: 1, maxPerClip: 2, seed: store.p.shots.length ? (Math.floor(performance.now()) % 7) + 1 : 1 });
    if (!shots.length) { toast('无法编排：素材太短或分析失败', 'err'); return; }
    store.update((p) => { p.shots = shots; }, { structure: true });
    store.ui.selShot = shots[0].id; player.seek(grid.t0 + 1); toast(`已生成 ${shots.length} 个镜头，全部吸附到节拍上`, 'ok', 3000);
  } catch (e) { console.error(e); toast('编排失败：' + (e.message || e), 'err'); } finally { btn.disabled = false; setStatus(''); }
}

/* ---------------- 导出 ---------------- */
function sourceResolution() { let w = 0; let hh = 0; for (const c of store.p.clips) { if (c.info.width * c.info.height > w * hh) { w = c.info.width; hh = c.info.height; } } return w ? { w: Math.round(w / 2) * 2, h: Math.round(hh / 2) * 2 } : { w: 1920, h: 1080 }; }
async function pickOutput() {
  const R = store.p.render; const ext = R.codec.startsWith('prores') ? 'mov' : 'mp4';
  const def = (store.p.info.busNumber ? store.p.info.busNumber + '路_' : '') + 'POV片头.' + ext;
  const f = await api.invoke('dialog:saveFile', { title: '导出视频', defaultPath: R.outPath || def, filters: [{ name: ext.toUpperCase(), extensions: [ext] }] }); if (!f) return null;
  store.update((p) => { p.render.outPath = f.replace(/\\/g, '/'); }, { key: 'render.out' }); return f;
}
async function startExport() {
  if (!store.p.shots.length) { toast('时间线上还没有镜头', 'warn'); return; }
  if (store.p.render.followSource) { const s = sourceResolution(); store.update((p) => { p.render.width = s.w; p.render.height = s.h; }, { key: 'render.res' }); }
  const out = await pickOutput(); if (!out) return; player.pause();
  await runExport({ api, store, outPath: out.replace(/\\/g, '/'), range: null });
}
async function openOutputDir() { const o = store.p.render.outPath; if (o) api.invoke('sys:showItem', o); else toast('还没有设定导出位置', 'warn'); }
async function importLut() {
  const f = await api.invoke('dialog:openFiles', { title: '导入 3D LUT', filters: [{ name: '.cube LUT', extensions: ['cube'] }] }); if (!f[0]) return;
  store.update((p) => { p.grade.lutPath = f[0].replace(/\\/g, '/'); }, { key: 'grade.lutPath' });
}
function setShotDur(id, v) {
  const g = player.assets && player.assets.grid; const sg = g ? { t0: g.t0, spb: g.spb, snap: false } : null;
  store.update((p) => { E.setDur(p, id, v, sg); }, { key: 'dur:' + id, structure: true });
}

/* ---------------- 启动 ---------------- */
async function boot() {
  sys = await api.invoke('sys:info');
  const canvas = $('#pv'); const canvasWrap = $('#canvasWrap'); const audio = new Audio(); audio.preload = 'auto'; audio.crossOrigin = 'anonymous';
  const busyEl = $('#pvBusy');
  const actions = { chooseMusic, resetMusic, importLrc, readMusicInfo, fitToIntro, snapToBars, importLut, pickOutput, startExport, openOutputDir, sourceResolution, setShotDur,
    applyOnlineMusic: ({ path, info, lrc }, song) => applyMusic(path.replace(/\\/g, '/'), info, lrc, song),
    split: () => timeline.splitAtPlayhead(), deleteShot: () => timeline.deleteSelected() };

  player = new Player({ store, api, canvas, audio, rt,
    onTime: (t) => { $('#tcLabel').textContent = timecode(t); timeline?.follow(t); },
    onBusy: (m) => { busyEl.hidden = !m; busyEl.textContent = m || ''; },
    onReady: () => {
      canvasWrap.style.setProperty('--preview-aspect', canvas.width / canvas.height);
      $('#tcTotal').textContent = '/ ' + timecode(store.duration);
      timeline?.render();
      inspector?.refreshDynamic();
    } });
  const playButton = $('#btnPlay');
  player.onPlayState = (on) => {
    if (on) inspector?.musicSearch?.stopPreview();
    setIcon(playButton, on ? 'pause' : 'play', on ? '暂停' : '播放', on ? '暂停 (空格)' : '播放 (空格)');
  };

  bin = new Bin({ store, api, rt, player, onShotsChanged: () => timeline && timeline.render(), listEl: $('#binList'), dropEl: $('#binDrop') });
  timeline = new Timeline({ store, api, rt, player, snapEl: $('#chkSnap'), onSelect: (id) => { if (inspector) { inspector.buildShot(); if (id) inspector.show('shot'); } },
    els: { ruler: $('#tlRuler'), shots: $('#tlShots'), wave: $('#tlWave'), inner: $('#tlInner'), scroll: $('#tlScroll'), playhead: $('#tlPlayhead'), info: $('#tlInfo'), zoomInput: $('#tlZoom') } });
  inspector = new Inspector({ store, api, rt, player, tabsEl: $('#tabs'), bodyEl: $('#tabBody'), actions });
  await inspector.init();

  // 变更 → 刷新预览（合并抖动）
  const undo = $('#btnUndo');
  const redo = $('#btnRedo');
  const syncHistory = () => {
    undo.disabled = !store.undoStack.length;
    redo.disabled = !store.redoStack.length;
  };
  syncHistory();
  let timer = null; let needStructure = false;
  store.on((kind, d) => {
    updateTitle(); syncHistory(); needStructure = needStructure || kind === 'load' || !!d.structure || !!d.history;
    clearTimeout(timer); timer = setTimeout(() => { const s = needStructure; needStructure = false; player.refresh({ force: false }); void s; }, d && d.key && /^(theme\.|grade\.)/.test(d.key) ? 40 : 90);
  });
  const p = player;

  // ---- 顶部 / 控制 ----
  $('#projName').addEventListener('input', (e) => store.update((q) => { q.name = e.target.value; }, { key: 'name' }));
  $('#btnNew').onclick = newProject; $('#btnOpen').onclick = () => openProject(); $('#btnSave').onclick = () => saveProject(); $('#btnUndo').onclick = () => store.undo(); $('#btnRedo').onclick = () => store.redo();
  $('#btnExport').onclick = startExport; $('#btnImport').onclick = pickClips; $('#btnAuto').onclick = autoArrange;
  $('#btnPlay').onclick = () => p.toggle(); $('#btnStart').onclick = () => p.seek(0);
  $('#btnStep').onclick = () => p.seek(p.t + 1 / 60);
  $('#chkLoop').onchange = (e) => { p.loop = e.target.checked; };
  $('#selPrev').onchange = (e) => p.setPreviewHeight(parseInt(e.target.value, 10));
  $('#tlZoom').oninput = (e) => timeline.setZoom(parseFloat(e.target.value));
  $('#tlSplit').onclick = () => { if (!timeline.splitAtPlayhead()) toast('把播放头移到镜头中间再分割', 'warn'); };
  $('#tlDel').onclick = () => timeline.deleteSelected(); $('#tlLeft').onclick = () => timeline.moveSelected(-1); $('#tlRight').onclick = () => timeline.moveSelected(1);
  $('#btnSnap').onclick = async () => {
    const eng = p.engine; if (!eng) return; p.pause(); await eng.renderFrame(p.t, p.source, { playing: false, target: 'rt' }); const buf = eng.readback();
    const f = await api.invoke('dialog:saveFile', { title: '保存当前帧', defaultPath: `帧_${p.t.toFixed(2)}s.png`, filters: [{ name: 'PNG', extensions: ['png'] }] }); if (f) { await api.invoke('export:savePng', f, buf, eng.W, eng.H); toast('已保存', 'ok', 1500); }
    p.invalidate();
  };
  $('#btnAbout').onclick = showAbout;

  // ---- 键盘 ----
  window.addEventListener('keydown', (e) => {
    if (document.querySelector('dialog[open]')) return;
    const tag = (e.target.tagName || '').toLowerCase(); const typing = tag === 'input' || tag === 'textarea' || tag === 'select';
    if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 's') { e.preventDefault(); saveProject(); return; }
    if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 's') { e.preventDefault(); saveProject(true); return; }
    if (e.ctrlKey && e.key.toLowerCase() === 'o') { e.preventDefault(); openProject(); return; }
    if (e.ctrlKey && e.key.toLowerCase() === 'n') { e.preventDefault(); newProject(); return; }
    if (e.ctrlKey && e.key.toLowerCase() === 'e') { e.preventDefault(); startExport(); return; }
    if (tag === 'audio') return;
    if (typing && !(e.ctrlKey && e.key.toLowerCase() === 'z')) return;
    if (e.key === ' ' && e.target.closest?.('button')) return;
    if (e.ctrlKey && e.key.toLowerCase() === 'z' && !e.shiftKey) { if (typing) return; e.preventDefault(); store.undo(); return; }
    if (e.ctrlKey && (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))) { if (typing) return; e.preventDefault(); store.redo(); return; }
    if (e.key === ' ') { e.preventDefault(); p.toggle(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); p.seek(p.t - (e.shiftKey ? 1 : 1 / 60)); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); p.seek(p.t + (e.shiftKey ? 1 : 1 / 60)); }
    else if (e.key === 'Home') p.seek(0); else if (e.key === 'End') p.seek(store.duration);
    else if (e.key.toLowerCase() === 's' && !e.ctrlKey) timeline.splitAtPlayhead();
    else if (e.key === 'Delete' || e.key === 'Backspace') timeline.deleteSelected();
    else if (e.key.toLowerCase() === 'l') { $('#chkLoop').checked = !$('#chkLoop').checked; p.loop = $('#chkLoop').checked; }
  });

  // ---- 拖放导入 ----
  const veil = $('#dropVeil'); let depth = 0;
  window.addEventListener('dragenter', (e) => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) { depth++; veil.hidden = false; } });
  window.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) veil.hidden = true; });
  window.addEventListener('dragover', (e) => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) e.preventDefault(); });
  window.addEventListener('drop', async (e) => {
    depth = 0; veil.hidden = true; const files = [...(e.dataTransfer.files || [])]; if (!files.length) return; e.preventDefault();
    const paths = files.map((f) => api.pathForFile(f)).filter(Boolean);
    const vids = paths.filter(isVideo); const proj = paths.find((q) => /\.povproj$/i.test(q)); const lut = paths.find((q) => /\.cube$/i.test(q)); const aud = paths.find((q) => /\.(mp3|wav|flac|m4a|aac|ogg)$/i.test(q));
    if (proj) return openProject(proj); if (lut) { store.update((q) => { q.grade.lutPath = lut.replace(/\\/g, '/'); }, { key: 'grade.lutPath' }); toast('已载入 LUT', 'ok'); }
    if (aud) { store.update((q) => { q.music.path = aud.replace(/\\/g, '/'); q.music.name = basename(aud); q.music.gridLocked = false; q.music.bpm = null; q.music.t0 = null; q.music.introEnd = null; }, { structure: true }); toast('已载入音乐'); }
    if (vids.length) await importClips(vids);
  });
  $('#binDrop').addEventListener('click', pickClips);
  document.addEventListener('click', (e) => { const b = e.target.closest && e.target.closest('button'); if (e.detail > 0 && b && !b.closest('.modal-back, dialog')) setTimeout(() => b.blur(), 0); });
  window.addEventListener('beforeunload', (e) => { if (store.dirty && store.p.shots.length) { e.preventDefault(); e.returnValue = ''; } });

  // ---- 初始化工程 ----
  await loadDefaultMusic(); store.dirty = false; updateTitle();
  const sr = sourceResolution(); void sr;
  await p.refresh({ force: true }); timeline.layout(); timeline.render();
  window.__app = { store, player, bin, timeline, inspector, autoArrange, importClips, startExport, rt, api, saveProject, openProject, runExport };
}

function showAbout() {
  const b = h('div', { class: 'kv' }, ...[['版本', sys.version], ['Electron', sys.electron], ['Chromium', sys.chrome], ['Node', sys.node], ['FFmpeg', sys.ffmpeg.slice(0, 64)], ['CPU 线程', sys.cpus], ['缓存目录', sys.cacheDir]].flatMap(([a, c]) => [h('b', null, a), h('span', null, String(c))]));
  const m = modal('关于 / 系统信息', [b, h('div', { class: 'note' }, 'FFmpeg（GPL 构建）随程序一同打包，用户电脑无需另行安装。预览使用 720p 代理视频，导出始终从原始素材解码。'),
    h('div', { class: 'btns' }, button('清空预览缓存', async () => { await api.invoke('sys:clearCache'); toast('缓存已清空，重新打开工程会自动重建', 'ok'); }, { cls: 'sm' }), button('打开缓存目录', () => api.invoke('sys:openPath', sys.cacheDir), { cls: 'sm' }))], { width: 560 });
  void m;
}

boot().catch((e) => { console.error(e); document.body.prepend(h('pre', { style: { color: '#ff8a8a', padding: '16px', whiteSpace: 'pre-wrap' } }, 'UI 启动失败：\n' + (e.stack || e))); });
