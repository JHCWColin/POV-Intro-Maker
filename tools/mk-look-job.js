// 开发工具：同一帧渲染多种调色风格 / 自定义滤镜 / LUT，用来目视验证调色系统（走真实的导出渲染路径）
// 用法: node tools/mk-look-job.js [t=23.6] [scale=0.25]
const fs = require('fs');
const path = require('path');

const t = Number(process.argv[2] || 23.6);
const scale = Number(process.argv[3] || 0.25);
const project = JSON.parse(fs.readFileSync('D:/POV片头/_work/film.povproj', 'utf8'));
const lutDir = 'D:/POV片头/_work/lut';
const auto = { enabled: false, strength: 0, match: false };
const off = (look, extra = {}) => ({ look, intensity: 1, adjust: {}, auto, ...extra });

const cases = [
  ['none', { grade: off('none') }],
  ['sky_default', { grade: { ...project.grade } }],
  ['deepgreen', { grade: off('deepgreen') }],
  ['forest', { grade: off('forest') }],
  ['deepblue', { grade: off('deepblue') }],
  ['midnight', { grade: off('midnight') }],
  ['wine', { grade: off('wine') }],
  ['tealorange', { grade: off('tealorange') }],
  ['noir', { grade: off('noir') }],
  ['sepia', { grade: off('sepia') }],
  ['sunset', { grade: off('sunset') }],
  // 用户自定义“加一层深绿色滤镜”：原片 + 滤镜层 #0d5a34 浓度 55%（染色保亮度）
  ['custom_green_filter', { grade: off('none', { adjust: { filter: { color: '#0d5a34', amount: 0.55, mode: 'tint' } } }) }],
  // 自定义：柔光模式的橙色滤镜 + 轻微去饱和
  ['custom_orange_softlight', { grade: off('none', { adjust: { filter: { color: '#ff8a3d', amount: 0.6, mode: 'softlight' }, saturation: -0.1 } }) }],
  ['lut_identity', { grade: off('none'), lutPath: lutDir + '/identity.cube', lutAmount: 1 }],
  ['lut_swap_rb', { grade: off('none'), lutPath: lutDir + '/swap_rb.cube', lutAmount: 1 }],
  ['lut_swap_rb_half', { grade: off('none'), lutPath: lutDir + '/swap_rb.cube', lutAmount: 0.5 }],
];
const W = Math.round((project.render.width * scale) / 2) * 2; const H = Math.round((project.render.height * scale) / 2) * 2;
const job = { mode: 'stills', project, settings: { width: W, height: H, fps: 60 }, stills: cases.map(([name, o]) => ({ t, name: 'look_' + name, ...o })), outDir: 'D:/POV片头/_work/look_out' };
fs.writeFileSync('D:/POV片头/_work/look_job.json', JSON.stringify(job));
console.log('look job:', cases.length, 'stills at', W + 'x' + H, 't=' + t);
