// 开发工具：对一个文件夹里的素材运行「智能选段」，输出每个素材占屏最大的窗口。
// 用法: node tools/best-windows.js <素材目录> <输出.json> [窗口秒数=2.5]
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const FFMPEG = path.join(__dirname, '..', 'resources', 'ffmpeg', 'ffmpeg.exe');
const dir = process.argv[2];
const out = process.argv[3];
const len = Number(process.argv[4] || 2.5);

(async () => {
  const { foregroundSeries, bestWindow } = await import('../src/renderer/js/engine/motion.js');
  const clips = JSON.parse(fs.readFileSync(path.join(path.dirname(out), 'clips.json'), 'utf8'));
  const res = {};
  for (const c of clips) {
    const w = 96; const h = 54; const fps = 4;
    const buf = execFileSync(FFMPEG, ['-v', 'error', '-hwaccel', 'd3d11va', '-i', c.path, '-an', '-vf', `fps=${fps},scale=${w}:${h}:flags=area,format=rgb24`, '-f', 'rawvideo', 'pipe:1'], { maxBuffer: 1 << 28 });
    const count = Math.floor(buf.length / (w * h * 3));
    const series = foregroundSeries({ w, h, count, data: new Uint8Array(buf.buffer, buf.byteOffset, count * w * h * 3) }, fps);
    const wins = [];
    let from = 0;
    for (let k = 0; k < 3; k++) {
      const b = bestWindow(series, len, { from: 0 });
      if (!b) break;
      wins.push({ start: +b.start.toFixed(2), score: +b.score.toFixed(3), mean: +b.mean.toFixed(3), peak: +b.peak.toFixed(3), focus: b.focus.map((v) => +v.toFixed(2)) });
      // 屏蔽已选窗口，找下一个
      const a = Math.max(0, Math.floor((b.start - len / 2) * fps)); const e = Math.min(count, Math.ceil((b.start + len * 1.5) * fps));
      for (let i = a; i < e; i++) series.frac[i] = 0;
    }
    res[c.id] = { dur: +(count / fps).toFixed(2), windows: wins };
    console.log(c.id, 'dur', (count / fps).toFixed(1), wins.map((x) => `${x.start}s mean=${x.mean} peak=${x.peak}`).join(' | '));
  }
  fs.writeFileSync(out, JSON.stringify(res, null, 1));
})();
