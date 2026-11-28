// 开发工具：同一帧上对比“预设 + 自定义滤镜”（走真实导出渲染路径）。预设用 look id；自定义用 adjust 叠加到“原片”。
const fs = require('fs');

const project = JSON.parse(fs.readFileSync('D:/POV片头/_work/film.povproj', 'utf8'));
const auto = { enabled: false, strength: 0, match: false };
const L = (look) => ({ look, intensity: 1, adjust: {}, auto });
const G = (adjust) => ({ look: 'none', intensity: 1, adjust, auto });
const V = {
  none: G({}),
  deepgreen: L('deepgreen'),
  deepblue: L('deepblue'),
  midnight: L('midnight'),
  wine: L('wine'),
  mono_blue: L('mono_blue'),
  sepia: L('sepia'),
  sky_default: { ...project.grade },
  // 用户自定义：任意颜色 + 浓度 + 混合模式
  custom_green_tint_60: G({ filter: { color: '#0d5a34', amount: 0.60, mode: 'tint' } }),
  custom_green_color_70: G({ filter: { color: '#0d5a34', amount: 0.70, mode: 'color' } }),
  custom_orange_tint: G({ filter: { color: '#ff8a3d', amount: 0.55, mode: 'tint' } }),
  custom_purple_softlight: G({ filter: { color: '#8a5cff', amount: 0.60, mode: 'softlight' } }),
};
const t = Number(process.argv[2] || 23.6);
const names = Object.keys(V);
const W = 672; const H = 378;
const job = { mode: 'stills', project, settings: { width: W, height: H, fps: 60 }, stills: names.map((n) => ({ t, name: 'var_' + n, grade: V[n] })), outDir: 'D:/POV片头/_work/look_out' };
fs.writeFileSync('D:/POV片头/_work/var_job.json', JSON.stringify(job));
fs.writeFileSync('D:/POV片头/_work/var_names.json', JSON.stringify(names));
console.log('variants:', names.join(', '));
