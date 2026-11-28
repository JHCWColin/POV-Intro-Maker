// 开发工具：用 ffmpeg 的 psnr/ssim 滤镜对比两段视频（逐帧）
// 用法: node tools/compare-video.js a.mp4 b.mp4
const { spawnSync } = require('child_process');
const path = require('path');
const ffmpeg = path.join(__dirname, '..', 'resources', 'ffmpeg', 'ffmpeg.exe');
const [a, b, ssA, ssB, dur] = process.argv.slice(2);   // 可选：对两段视频各自从 ssA / ssB 秒起，比较 dur 秒
const opt = (ss) => (ss !== undefined ? ['-ss', String(ss), ...(dur ? ['-t', String(dur)] : [])] : []);
const r = spawnSync(ffmpeg, ['-hide_banner', '-nostdin', ...opt(ssA), '-i', a, ...opt(ssB), '-i', b, '-lavfi', '[0:v][1:v]psnr=stats_file=-;[0:v][1:v]ssim', '-f', 'null', '-'], { encoding: 'utf8', maxBuffer: 1 << 28 });
const text = (r.stderr || '') + (r.stdout || '');
const psnr = /PSNR.*average:([\d.inf]+)\s+min:([\d.inf]+)/.exec(text); const ssim = /SSIM.*All:([\d.]+)/.exec(text);
console.log('PSNR  avg:', psnr ? psnr[1] : '?', ' min:', psnr ? psnr[2] : '?', ' dB');
console.log('SSIM  all:', ssim ? ssim[1] : '?');
