// 用 film.povproj 生成渲染任务（静帧检查 / 成片）。
// 用法:
//   node tools/mk-film-job.js stills "0.8,2.2,4.5,..." [scale=0.5]  -> _work/film_stills_job.json
//   node tools/mk-film-job.js video  <outPath> [start end]         -> _work/film_video_job.json
const fs = require('fs');

const mode = process.argv[2] || 'stills';
const project = JSON.parse(fs.readFileSync('D:/POV片头/_work/film.povproj', 'utf8'));

if (mode === 'stills') {
  const times = (process.argv[3] || '1,3,5').split(',').map(Number);
  const scale = Number(process.argv[4] || 0.5);
  const W = Math.round((project.render.width * scale) / 2) * 2;
  const H = Math.round((project.render.height * scale) / 2) * 2;
  const job = { mode: 'stills', project, settings: { width: W, height: H, fps: 60 }, stills: times.map((t) => ({ t, name: 'f_' + t.toFixed(2).replace('.', '_') })), outDir: 'D:/POV片头/_work/film_stills' };
  fs.writeFileSync('D:/POV片头/_work/film_stills_job.json', JSON.stringify(job));
  console.log('stills job:', times.length, 'frames at', W + 'x' + H);
} else {
  const out = process.argv[3];
  const range = process.argv[4] !== undefined ? [Number(process.argv[4]), Number(process.argv[5])] : null;
  const R = project.render;
  const job = { mode: 'video', project, settings: { width: R.width, height: R.height, fps: R.fps, codec: R.codec, quality: R.quality, preset: R.preset, hw: R.hw, outPath: out, range } };
  fs.writeFileSync('D:/POV片头/_work/film_video_job.json', JSON.stringify(job));
  console.log('video job ->', out, range ? `range ${range}` : 'full');
}
