// electron . --ui-test tools/uitest/transit.js ：无需本机素材，也可随打包版运行。
const check = (ok, message) => { if (!ok) throw new Error(message); };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
for (let i = 0; i < 120 && !window.__app; i++) await sleep(250);
const { store, inspector, player } = window.__app;
inspector.show('style');
const panel = inspector.panels.style;
const select = panel.querySelector('select:has(option[value="transit"])');
const particles = [...panel.querySelectorAll('section')].find(el => el.querySelector('h2').textContent === '粒子');
check(select.options[2].value === 'transit' && select.value === 'signature', '模板顺序或默认值改变');
const before = JSON.stringify(store.p.theme.particles);
select.value = 'transit'; select.dispatchEvent(new Event('change'));
for (let i = 0; i < 100 && player.engine.template?.id !== 'transit'; i++) await sleep(50);
check(player.engine.template?.id === 'transit' && particles.hidden, '预览或粒子面板未切换：' + player.lastErr);
store.undo();
check(!particles.hidden && select.value === 'signature' && JSON.stringify(store.p.theme.particles) === before, '撤销后丢失原模板设置');
store.redo();
check(particles.hidden && select.value === 'transit', '重做未切换模板');

const { createTemplate } = await import('pov://app/js/engine/templates/index.js');
const { Gfx } = await import('pov://app/js/engine/gfx.js');
const { BeatGrid } = await import('pov://app/js/engine/audio.js');
const { defaultProject, normalizeProject } = await import('pov://app/js/project.js');
const project = defaultProject(); project.template.id = 'transit';
check(normalizeProject(JSON.parse(JSON.stringify(project))).template.id === 'transit', '重载工程丢失模板');
Object.assign(project.info, { busNumber: '99', applyToUntagged: false, model: 'BUS-1', songTitle: 'Music', composer: 'Alice', lyricist: 'Alice' });
const clip = { tag: { number: '632', from: '汽车东站', to: '汽车东站公交停车场', via: '徐家麦岛海游路', bidir: true } };
const scene = { duration: 24, shots: [ { cut: 0, end: 6, clip }, { cut: 6, end: 10, clip }, { cut: 10, end: 14, clip: {} },
  { cut: 14, end: 24, clip: { tag: { to: '火车站' } } } ] };
const assets = { grid: new BeatGrid({ bpm: 120 }) };
const template = createTemplate('transit', { project, scene, assets });
const g = new Gfx(360, 640); const draw = g.text.bind(g); const strings = [];
g.text = (str, ...args) => { strings.push(str); return draw(str, ...args); };
function frame(t) {
  const f = { g, t, dw: 607.5, dh: 1080, fx: { bloom: 1 }, particles: [], glass: [], pal: player.engine.palette };
  strings.length = 0; g.begin(); template.update(f); g.end();
  check(!f.particles.length && !f.glass.length, `出现装饰层: ${t}`);
  return strings.join('');
}
const hero = frame(4.5);
check(hero.includes('632路') && hero.includes('徐家麦岛海游路'), '线路信息不完整');
check(frame(6) === hero, '相同线路切镜时重播或竖屏站名跳行');
check(frame(11) === 'BUS-1车型', '未标注片段残留线路信息');
check(frame(15).includes('开往  火车站') && !frame(15).includes('路'), '只有终点时显示错误');
check(frame(15).includes('Music') && frame(18).includes('作词·作曲  Alice'), '音乐信息或署名缺失');
frame(5); const image = g.canvas.toDataURL(); frame(20); frame(5);
check(g.canvas.toDataURL() === image, '跳转后同一时间的图层不一致');
setTimeout(() => window.pov.invoke('test:done', { ok: true, template: select.value }), 50);
