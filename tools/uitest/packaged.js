// 打包版验收：在“系统里没有 FFmpeg”的环境下运行 —— 内置 FFmpeg / 音乐 / 字体 / 解码 / 编码 / 导出
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errs = [];
window.addEventListener('error', (e) => errs.push('ERR ' + e.message));
window.addEventListener('unhandledrejection', (e) => errs.push('REJ ' + ((e.reason && e.reason.stack) || e.reason)));
const out = {}; const log = (...a) => console.log('[packaged]', ...a);

for (let i = 0; i < 120 && !window.__app; i++) await sleep(250);
const A = window.__app;
if (!A) { await window.pov.invoke('test:done', { error: 'app did not boot', errs }); return; }
await sleep(1500);

await A.api.invoke('sys:clearCache');   // 强制重新生成代理，证明内置 FFmpeg 的解码/编码链路真实可用
const sys = await A.api.invoke('sys:info');
const norm = (p) => String(p).split('\\').join('/');
out.sys = { packaged: sys.packaged, electron: sys.electron, ffmpeg: sys.ffmpeg.slice(0, 40), ffmpegPath: norm(sys.ffmpegPath), musicDir: norm(sys.musicDir) };
out.ffmpegExists = await A.api.invoke('fs:exists', sys.ffmpegPath);
out.musicExists = await A.api.invoke('fs:exists', sys.musicDir + '/default-music.mp3');
out.lrcExists = await A.api.invoke('fs:exists', sys.musicDir + '/default-music.lrc');
const enc = await A.api.invoke('sys:encoders'); out.encoders = { x264: enc.libx264, x265: enc.libx265, prores: enc.prores_ks, hw: Object.entries(enc.hw).filter(([, v]) => v).map(([k]) => k) };
out.fontsLoaded = ['Barlow Condensed', 'Shippori Mincho', 'Noto Sans SC'].map((f) => document.fonts.check('700 40px "' + f + '"'));
out.defaultMusic = { name: A.store.p.music.name, duration: A.store.p.music.duration, bpm: A.player.assets && A.player.assets.grid ? +A.player.assets.grid.bpm.toFixed(2) : null };
log(JSON.stringify(out));

// 导入两段素材 → 代理（用到内置 ffmpeg 解码/编码）→ 一键编排 → 导出 2 秒
const files = ['微信影片2026-11-28_214352_897.mp4', '微信影片2026-11-28_214408_897.mp4', '微信影片2026-11-28_214035_911.mp4', '微信影片2026-11-28_214025_613.mp4'].map((f) => 'D:/POV片头/' + f);
const t0 = performance.now(); await A.importClips(files);
for (let i = 0; i < 400; i++) { const st = A.store.p.clips.map((c) => (A.rt.get(c.id) || {}).status); if (st.length && st.every((s) => s === 'ready' || s === 'error')) break; await sleep(500); }
out.proxies = { ready: A.store.p.clips.filter((c) => (A.rt.get(c.id) || {}).status === 'ready').length, of: A.store.p.clips.length, seconds: +((performance.now() - t0) / 1000).toFixed(1) };
await A.autoArrange(); await sleep(800);
out.arranged = { shots: A.store.p.shots.length };
A.player.seek(5.5); await sleep(2200); await window.pov.invoke('test:capture', 'pk_preview');
A.store.update((p) => { p.render.width = 1344; p.render.height = 756; p.render.followSource = false; p.render.quality = 22; p.render.preset = 'veryfast'; }, { structure: true });
const exp = await A.runExport({ api: A.api, store: A.store, outPath: 'D:/POV片头/_work/test_out/packaged_export.mp4', range: [0, 2.5] });
out.export = exp ? { frames: exp.frames, size: exp.size } : null;
document.querySelectorAll('.modal-back').forEach((e) => e.remove());
log(JSON.stringify({ proxies: out.proxies, arranged: out.arranged, export: out.export }));
await window.pov.invoke('test:done', { ok: true, errs, out });
