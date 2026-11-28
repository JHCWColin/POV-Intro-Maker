// 开发工具：LUT / 滤镜的“干净”数值验证 —— 用 basic 模板、关闭辉光/颗粒/暗角/色散/文字，只留下调色后的素材画面
const fs = require('fs');

const project = JSON.parse(fs.readFileSync('D:/POV片头/_work/film.povproj', 'utf8'));
project.template = { id: 'basic', options: {} };
project.theme = { ...project.theme, glow: 0, grain: 0, vignette: 0, aberration: 0, hud: false, scrim: 0, particles: { petal: 0, bokeh: 0, sparkle: 0, dust: 0 } };
project.info = { ...project.info, busNumber: '', routeSuffix: '', routeFrom: '', routeTo: '', via: '', songTitle: '', songArtist: '', extra: [] };
const auto = { enabled: false, strength: 0, match: false };
const base = { look: 'none', intensity: 1, adjust: {}, auto };
const lut = 'D:/POV片头/_work/lut';
const cases = [
  ['none', {}],
  ['identity', { lutPath: lut + '/identity.cube', lutAmount: 1 }],
  ['swap', { lutPath: lut + '/swap_rb.cube', lutAmount: 1 }],
  ['swap_half', { lutPath: lut + '/swap_rb.cube', lutAmount: 0.5 }],
  ['green_filter', { grade: { ...base, adjust: { filter: { color: '#0d5a34', amount: 0.55, mode: 'tint' } } } }],
];
const t = 23.6; const W = 672; const H = 378;
const job = { mode: 'stills', project, settings: { width: W, height: H, fps: 60 }, stills: cases.map(([name, o]) => ({ t, name: 'clean_' + name, grade: base, ...o })), outDir: 'D:/POV片头/_work/look_out' };
fs.writeFileSync('D:/POV片头/_work/lutcheck_job.json', JSON.stringify(job));
console.log('lut-check job written:', cases.length, 'stills');
