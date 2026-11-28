// 编辑器交互测试：用真实鼠标 / 键盘 / 拖放驱动时间线与素材库
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errs = [];
window.addEventListener('error', (e) => errs.push('ERR ' + e.message));
window.addEventListener('unhandledrejection', (e) => errs.push('REJ ' + ((e.reason && e.reason.stack) || e.reason)));
const log = (...a) => console.log('[drag]', ...a);
const results = [];
const rec = (name, ok, detail) => { results.push({ name, ok, detail }); log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ' — ' + detail : '')); };

for (let i = 0; i < 80 && !window.__app; i++) await sleep(250);
const A = window.__app;
if (!A) { await window.pov.invoke('test:done', { error: 'app did not boot', errs }); return; }
await sleep(1000);
await A.openProject('D:/POV片头/成片/POV片头_青岛公交.povproj');
await sleep(3500);

const S = () => A.store.shotsSorted();
const dur0 = A.store.duration;
// 结构不变量：镜头首尾相接、总长=影片时长、有且只有首镜头是“从黑起”
const invariants = () => {
  const a = S(); const why = [];
  for (let i = 1; i < a.length; i++) if (Math.abs(a[i].cut - (a[i - 1].cut + a[i - 1].dur)) > 1e-3) why.push('gap/overlap@' + i);
  const end = a.length ? a[a.length - 1].cut + a[a.length - 1].dur : 0; if (Math.abs(end - dur0) > 0.02) why.push('end=' + end.toFixed(3) + ' vs ' + dur0);
  const fb = a.filter((s) => s.trans && s.trans.fromBlack).length; if (fb !== 1 || !(a[0].trans && a[0].trans.fromBlack)) why.push('fromBlack=' + fb);
  if (a.some((s) => !(s.dur > 0.05))) why.push('non-positive dur');
  return why;
};
const nodeOf = (id) => document.querySelector(`.shot[data-id="${id}"]`);
const rect = (el) => { const r = el.getBoundingClientRect(); return { cx: r.left + r.width / 2, cy: r.top + r.height / 2, x1: r.right, y: r.top + r.height / 2, left: r.left, w: r.width }; };
const mouse = (seq) => window.pov.invoke('test:mouse', seq);
const drag = async (x0, y0, x1, y1, steps = 14) => {
  const seq = [{ type: 'mouseMove', x: x0, y: y0 }, { type: 'mouseDown', x: x0, y: y0, delay: 40 }];
  for (let i = 1; i <= steps; i++) seq.push({ type: 'mouseMove', x: x0 + ((x1 - x0) * i) / steps, y: y0 + ((y1 - y0) * i) / steps, held: true, delay: 24 });
  seq.push({ type: 'mouseUp', x: x1, y: y1 });
  await mouse(seq); await sleep(350);
};

rec('open project', S().length === 20 && invariants().length === 0, `${S().length} shots, invariants: ${invariants().join(',') || 'ok'}`);

// 1) 点击选中镜头
{
  const id = S()[3].id; const r = rect(nodeOf(id));
  await drag(r.cx, r.cy, r.cx, r.cy, 0);
  rec('click selects shot', A.store.ui.selShot === id && document.querySelector('.tab.on').dataset.id === 'shot', `selShot=${A.store.ui.selShot === id}, tab=${document.querySelector('.tab.on').dataset.id}`);
}

// 2) 拖右缘调整时长（滚动编辑：只移动与下一个镜头之间的切点；之后的切点不动；增长量受下一个镜头限制，并吸附到拍）
{
  const a = S(); const idx = 4; const id = a[idx].id; const before = a[idx].dur; const n0 = a.length;
  const laterBefore = a.slice(idx + 2).map((q) => q.cut.toFixed(4)).join(); const nextBefore = a[idx + 1].dur;
  const h = rect(nodeOf(id).querySelector('.handle'));
  await drag(h.cx, h.cy, h.cx + 2.0 * A.timeline.pps, h.cy, 16);               // 向右拖约 2 秒：远超下一个镜头的长度 → 应被限制在“下一个镜头剩 0.1s”之内并吸附到拍
  const b = S(); const after = b[idx].dur; const inv = invariants(); const laterAfter = b.slice(idx + 2).map((q) => q.cut.toFixed(4)).join();
  const spb = A.player.assets.grid.spb; const beats = (b[idx].cut + after - A.player.assets.grid.t0) / spb;
  rec('trim handle: rolling edit, clamped by neighbour, on beat', after - before > 0.9 && after - before <= nextBefore - 0.1 + 1e-3 && Math.abs(beats - Math.round(beats)) < 0.01 && laterBefore === laterAfter && b.length === n0 && inv.length === 0,
    `dur ${before.toFixed(2)} -> ${after.toFixed(2)} (+${(after - before).toFixed(2)}s; neighbour was ${nextBefore.toFixed(2)}s), end on beat ${beats.toFixed(3)}, later cuts unchanged: ${laterBefore === laterAfter}, shots ${n0} -> ${b.length}, invariants: ${inv.join(',') || 'ok'}`);
  A.store.undo(); await sleep(200);
  rec('undo after trim', Math.abs(A.store.shot(id).dur - before) < 1e-3, `dur back to ${A.store.shot(id).dur.toFixed(3)}`);
}

// 3) 拖动换序
{
  const a = S(); const from = 2; const to = 7; const id = a[from].id; const idsBefore = a.map((s) => s.id).join();
  const r0 = rect(nodeOf(id)); const r1 = rect(nodeOf(a[to].id));
  await drag(r0.cx, r0.cy, r1.cx, r1.cy, 22);
  const b = S(); const newIdx = b.findIndex((s) => s.id === id); const sameSet = [...b.map((s) => s.id)].sort().join() === [...a.map((s) => s.id)].sort().join(); const inv = invariants();
  rec('drag to reorder', newIdx > from + 2 && sameSet && inv.length === 0, `index ${from} -> ${newIdx}, same shot set: ${sameSet}, order changed: ${b.map((s) => s.id).join() !== idsBefore}, invariants: ${inv.join(',') || 'ok'}`);
  A.store.undo(); await sleep(200);
  rec('undo after reorder', S().map((s) => s.id).join() === idsBefore, 'order restored');
}

// 4) 素材库 → 时间线（HTML5 拖放，用真实 DataTransfer 事件）
{
  const clip = A.store.p.clips[5]; const scroll = document.getElementById('tlScroll'); const ir = document.getElementById('tlInner').getBoundingClientRect();
  const t = 9.0; const x = ir.left + A.timeline.x(t); const y = ir.top + 90; const nBefore = S().length;
  const dt = new DataTransfer(); dt.setData('application/x-pov-clip', clip.id);
  const mk = (type) => new DragEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, dataTransfer: dt });
  const tDrop = performance.now(); scroll.dispatchEvent(mk('dragover')); scroll.dispatchEvent(mk('drop'));
  let ins = null; for (let i = 0; i < 60 && !ins; i++) { await sleep(250); ins = S().find((s) => s.clipId === clip.id && Math.abs(s.cut - t) < 0.8 && s.id === A.store.ui.selShot); }
  log('drop → inserted after', Math.round(performance.now() - tDrop), 'ms (first drop analyses the clip)'); const inv = invariants();
  rec('drop clip from bin onto timeline', !!ins && inv.length === 0, `inserted at ${ins ? ins.cut.toFixed(2) : 'n/a'}s (dropped at ${t}s), shots ${nBefore} -> ${S().length}, invariants: ${inv.join(',') || 'ok'}`);
}

// 5) 分割 / 删除 / 前后移 按钮
{
  const a = S(); const s = a[9]; const n0 = a.length;
  A.player.seek(s.cut + s.dur / 2); await sleep(250); document.getElementById('tlSplit').click(); await sleep(300);
  rec('split at playhead', S().length === n0 + 1 && invariants().length === 0, `shots ${n0} -> ${S().length}, invariants: ${invariants().join(',') || 'ok'}`);
  const victim = S()[6].id; A.store.ui.selShot = victim; A.timeline.drawShots(); document.getElementById('tlDel').click(); await sleep(300);
  rec('delete selected shot', !A.store.shot(victim) && invariants().length === 0, `shots now ${S().length}, invariants: ${invariants().join(',') || 'ok'}`);
  const mv = S()[5].id; A.store.ui.selShot = mv; const pos0 = S().findIndex((q) => q.id === mv); document.getElementById('tlRight').click(); await sleep(250);
  rec('move shot later', S().findIndex((q) => q.id === mv) === pos0 + 1 && invariants().length === 0, `index ${pos0} -> ${S().findIndex((q) => q.id === mv)}`);
}

// 6) 素材标注对话框（双击素材）
{
  const row0 = document.querySelector('.clip'); row0.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
  await sleep(300); const modal = document.querySelector('.modal-back .modal');
  if (!modal) rec('tag dialog opens', false, 'no modal');
  else {
    const inputs = [...modal.querySelectorAll('input.tx')]; const setv = (el, v) => { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); };
    setv(inputs[0], '999'); setv(inputs[1], '甲站'); setv(inputs[2], '乙站');
    [...modal.querySelectorAll('button')].find((b) => b.textContent.trim() === '保存').click(); await sleep(300);
    const tag = A.store.p.clips[0].tag;
    rec('tag dialog saves', !!tag && tag.number === '999' && tag.from === '甲站' && tag.to === '乙站' && !document.querySelector('.modal-back'), JSON.stringify(tag));
  }
}

// 7) 键盘：空格播放 / 暂停，方向键逐帧
{
  A.player.seek(5.0); await sleep(200); const t0 = A.player.t;
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); await sleep(150);
  const stepped = A.player.t - t0;
  window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true })); await sleep(700); const playing = A.player.playing;
  window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true })); await sleep(300);
  rec('keyboard: arrow = 1 frame, space = play/pause', Math.abs(stepped - 1 / 60) < 0.002 && playing && !A.player.playing, `step ${(stepped * 1000).toFixed(1)} ms, playing while toggled: ${playing}, paused after: ${!A.player.playing}`);
}

// 8) 快捷键：S 分割 / Delete 删除 / Ctrl+Z 撤销 / Ctrl+Y 重做（真实 keydown 走 window 级处理器）
{
  const key = (k, o = {}) => window.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, ...o }));
  const n0 = S().length; const s = S()[10]; A.player.seek(s.cut + s.dur / 2); await sleep(300);
  key('s'); await sleep(300); const afterSplit = S().length;
  key('z', { ctrlKey: true }); await sleep(300); const afterUndo = S().length;
  key('y', { ctrlKey: true }); await sleep(300); const afterRedo = S().length;
  const victim = S()[3].id; A.store.ui.selShot = victim; key('Delete'); await sleep(300); const afterDel = S().length; const gone = !A.store.shot(victim);
  key('z', { ctrlKey: true }); await sleep(300); const restored = !!A.store.shot(victim);
  rec('shortcuts: S, Ctrl+Z, Ctrl+Y, Delete', afterSplit === n0 + 1 && afterUndo === n0 && afterRedo === n0 + 1 && afterDel === n0 && gone && restored, `split ${n0}->${afterSplit}, undo ->${afterUndo}, redo ->${afterRedo}, delete ->${afterDel}, undo-delete restored: ${restored}`);
}

await window.pov.invoke('test:capture', 'drag_final');
const failed = results.filter((r) => !r.ok);
await window.pov.invoke('test:done', { summary: `${results.length - failed.length}/${results.length} passed`, failed: failed.map((r) => r.name), errs: errs.filter((e) => !/ResizeObserver/.test(e)) });
