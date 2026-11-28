// UI 全流程测试 2：打开成片工程 → 逐个标签截图 → 播放帧率 → 撤销/重做 → 保存/打开往返 → 导出对话框 + 取消
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errs = [];
window.addEventListener('error', (e) => errs.push('ERR ' + e.message));
window.addEventListener('unhandledrejection', (e) => errs.push('REJ ' + ((e.reason && e.reason.stack) || e.reason)));
const out = {}; const log = (...a) => console.log('[flow2]', ...a);
const cap = (n) => window.pov.invoke('test:capture', n);

for (let i = 0; i < 80 && !window.__app; i++) await sleep(250);
const A = window.__app;
if (!A) { await window.pov.invoke('test:done', { error: 'app did not boot', errs }); return; }
await sleep(1200);

// 1) 打开成片工程
await A.openProject('D:/POV片头/成片/POV片头_青岛公交.povproj');
for (let i = 0; i < 240; i++) {
  const st = A.store.p.clips.map((c) => (A.rt.get(c.id) || {}).status);
  if (st.length && st.every((s) => s === 'ready')) break; await sleep(500);
}
await sleep(1500);
out.opened = { clips: A.store.p.clips.length, shots: A.store.p.shots.length, name: A.store.p.name };
log('opened', JSON.stringify(out.opened));

// 2) 预览若干时间点 + 各标签截图
A.player.seek(5.2); await sleep(2000); await cap('f2_preview_5_2');
A.store.ui.selShot = A.store.shotsSorted()[2].id; A.timeline.drawShots(); A.inspector.buildShot();
for (const id of ['info', 'music', 'style', 'grade', 'shot', 'export']) { A.inspector.show(id); await sleep(500); await cap('f2_tab_' + id); }
A.player.seek(17.0); await sleep(1800); await cap('f2_preview_17');

// 3) 播放：实际预览帧率（720p 代理）
A.player.seek(0); await sleep(800);
const f0 = A.player.engine.stats.frames; const t0 = performance.now(); const tp0 = A.player.t;
A.player.play(); await sleep(3000); const f1 = A.player.engine.stats.frames; const tp1 = A.player.t; const t1 = performance.now(); A.player.pause();
out.playback = { seconds: +((t1 - t0) / 1000).toFixed(2), timelineAdvance: +(tp1 - tp0).toFixed(2), previewFps: +((f1 - f0) / ((t1 - t0) / 1000)).toFixed(1) };
log('playback', JSON.stringify(out.playback));

// 4) 撤销 / 重做
const acc0 = A.store.p.theme.accent;
A.store.update((p) => { p.theme.accent = '#ff8a3d'; }, { key: 'theme.accent' });
const changed = A.store.p.theme.accent; A.store.undo(); const afterUndo = A.store.p.theme.accent; A.store.redo(); const afterRedo = A.store.p.theme.accent; A.store.undo();
out.undo = { ok: changed === '#ff8a3d' && afterUndo === acc0 && afterRedo === '#ff8a3d' && A.store.p.theme.accent === acc0 };
log('undo/redo', JSON.stringify(out.undo));

// 5) 保存 / 打开往返
const rp = 'D:/POV片头/_work/test_out/roundtrip.povproj';
A.store.update((p) => { p.name = '往返测试 ✓'; p.info.busNumber = '123'; }, {});
A.store.file = rp; await A.saveProject();
const shotsBefore = A.store.p.shots.length;
await A.openProject(rp); await sleep(800);
out.roundtrip = { name: A.store.p.name, bus: A.store.p.info.busNumber, shots: A.store.p.shots.length, same: A.store.p.shots.length === shotsBefore && A.store.p.name === '往返测试 ✓' };
log('roundtrip', JSON.stringify(out.roundtrip));
// 恢复成片工程，避免后面的导出使用测试信息
await A.openProject('D:/POV片头/成片/POV片头_青岛公交.povproj'); await sleep(1000);

// 6) 导出对话框（短区间）
const o1 = 'D:/POV片头/_work/test_out/ui_export.mp4';
const pr = A.runExport({ api: A.api, store: A.store, outPath: o1, range: [0, 3] });
await sleep(4500); await cap('f2_export_modal');
const res = await pr; out.export = { size: res && res.size, frames: res && res.frames };
await sleep(400); await cap('f2_export_done');
log('export', JSON.stringify(out.export));
document.querySelectorAll('.modal-back').forEach((e) => e.remove());

// 7) 取消导出
const o2 = 'D:/POV片头/_work/test_out/ui_cancel.mp4';
const pc = A.runExport({ api: A.api, store: A.store, outPath: o2, range: null });
await sleep(7000); await A.api.invoke('render:cancel'); const cres = await pc;
await sleep(500); const exists = await A.api.invoke('fs:exists', o2);
out.cancel = { returned: cres === null ? 'null (cancelled)' : JSON.stringify(cres), partialFileLeft: exists };
log('cancel', JSON.stringify(out.cancel));
await cap('f2_after_cancel');
document.querySelectorAll('.modal-back').forEach((e) => e.remove());

await window.pov.invoke('test:done', { ok: true, errs, out });
