const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errs = [];
window.addEventListener('error', (e) => errs.push('ERR ' + e.message));
window.addEventListener('unhandledrejection', (e) => errs.push('REJ ' + (e.reason && e.reason.stack || e.reason)));
for (let i = 0; i < 80 && !window.__app; i++) await sleep(250);
if (!window.__app) { await window.pov.invoke('test:done', { error: 'app did not boot', errs }); return; }
await sleep(2500);
await window.pov.invoke('test:capture', 'boot');
const A = window.__app;
await window.pov.invoke('test:done', { ok: true, errs, shots: A.store.p.shots.length, clips: A.store.p.clips.length, duration: A.store.duration, grid: A.player.assets && A.player.assets.grid && A.player.assets.grid.toJSON(), lastErr: A.player.lastErr });
