// 开发工具：用成片工程在不同画幅 / 分辨率下渲染静帧，检查引擎与模板在非默认规格下是否正常
const fs = require('fs');
const project = JSON.parse(fs.readFileSync('D:/POV片头/_work/film.povproj', 'utf8'));
const sizes = [['4k', 3840, 2160], ['portrait', 1080, 1920], ['square', 1080, 1080], ['ultrawide', 2560, 1080]];
const times = [5.6, 16.5];
const jobs = [];
for (const [name, w, h] of sizes) {
  const proj = JSON.parse(JSON.stringify(project)); proj.render.width = w; proj.render.height = h;
  const job = { mode: 'stills', project: proj, settings: { width: w, height: h, fps: 60 }, stills: times.map((t) => ({ t, name: `asp_${name}_${String(t).replace('.', '_')}` })), outDir: 'D:/POV片头/_work/aspect_out' };
  fs.writeFileSync(`D:/POV片头/_work/aspect_${name}.json`, JSON.stringify(job)); jobs.push(name);
}
console.log('aspect jobs:', jobs.join(', '));
