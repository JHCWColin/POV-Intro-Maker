// UI 端到端测试：导入素材 → 等待代理 → 标注线路 → 一键编排 → 截图 → 导出工程文件
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errs = [];
window.addEventListener('error', (e) => errs.push('ERR ' + e.message));
window.addEventListener('unhandledrejection', (e) => errs.push('REJ ' + ((e.reason && e.reason.stack) || e.reason)));
const log = (...a) => console.log('[flow]', ...a);

for (let i = 0; i < 80 && !window.__app; i++) await sleep(250);
const A = window.__app;
if (!A) { await window.pov.invoke('test:done', { error: 'app did not boot', errs }); return; }
await sleep(1500);

// 1) 导入全部素材
const dir = 'D:/POV片头';
const files = (await A.api.invoke('fs:listDir', dir, ['.mp4'])).map((p) => p.replace(/\\/g, '/')).sort();
log('files', files.length);
const t0 = performance.now();
await A.importClips(files);
log('imported', A.store.p.clips.length, 'in', Math.round(performance.now() - t0), 'ms');

// 2) 等待代理全部就绪
for (let i = 0; i < 1200; i++) {
  const st = A.store.p.clips.map((c) => (A.rt.get(c.id) || {}).status);
  if (st.length && st.every((s) => s === 'ready' || s === 'error')) break;
  if (i % 20 === 0) log('proxy status', st.filter((s) => s === 'ready').length + '/' + st.length);
  await sleep(500);
}
log('proxies ready in', Math.round((performance.now() - t0) / 1000), 's', JSON.stringify(A.store.p.clips.map((c) => (A.rt.get(c.id) || {}).status)));
await window.pov.invoke('test:capture', 'flow_1_imported');

// 3) 按用户提供的信息标注线路（其余留空 = 不显示文字）
const TAGS = {
  '微信影片2026-11-28_214025_613.mp4': { number: '672', from: '山东大学公交换乘站', to: '汽车东站', via: '', bidir: true },
  '微信影片2026-11-28_214035_911.mp4': { number: '652', from: '莲塘路盐田路', to: '洛东小区', via: '', bidir: false },
  '微信影片2026-11-28_214352_897.mp4': { number: '375', from: '镇平一路', to: '青岛科技大学', via: '', bidir: false },
  '微信影片2026-11-28_214408_897.mp4': { number: '632', from: '汽车东站', to: '汽车东站公交停车场', via: '徐家麦岛海游路', bidir: false },
};
A.store.update((p) => {
  for (const c of p.clips) if (TAGS[c.name]) c.tag = TAGS[c.name];
  p.info.city = '青岛'; p.info.series = 'POV';
  p.info.extra = [{ k: 'ROUTES', v: '375 · 632 · 652 · 672' }];
  p.name = 'POV 青岛公交 · 片头';
}, { structure: true });

// 4) 一键编排
await A.autoArrange();
await sleep(1500);
log('shots', A.store.p.shots.length);
const names = new Map(A.store.p.clips.map((c) => [c.id, c.name.slice(-12, -4)]));
log('plan', A.store.shotsSorted().map((s) => `${names.get(s.clipId)}@${s.srcIn.toFixed(1)}/${s.dur.toFixed(2)}/${s.trans ? s.trans.type : '-'}`).join(' | '));
await window.pov.invoke('test:capture', 'flow_2_arranged');

// 5) 预览几个时间点
for (const t of [4.6, 9.5, 17.0]) {
  A.player.seek(t); await sleep(1800);
  await window.pov.invoke('test:capture', 'flow_t' + String(t).replace('.', '_'));
}

// 6) 写出工程文件，供命令行渲染成片
const proj = JSON.parse(JSON.stringify(A.store.p));
await A.api.invoke('fs:writeText', 'D:/POV片头/_work/film.povproj', JSON.stringify(proj, null, 1));
await window.pov.invoke('test:done', { ok: true, errs, shots: A.store.p.shots.length, lastErr: A.player.lastErr, seconds: Math.round((performance.now() - t0) / 1000) });
