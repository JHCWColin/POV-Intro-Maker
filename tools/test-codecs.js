// 开发工具：逐个导出编码器做 1.2 秒短片并用 ffprobe 校验（确保导出页下拉框里的每一项都真的可用）
// 用法: node tools/test-codecs.js [工程文件.povproj]
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const electron = path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe');
const ffprobe = path.join(root, 'resources', 'ffmpeg', 'ffprobe.exe');
const projFile = process.argv[2] || 'D:/POV片头/成片/POV片头_青岛公交.povproj';
const outDir = 'D:/POV片头/_work/codec_test';
fs.mkdirSync(outDir, { recursive: true });
const project = JSON.parse(fs.readFileSync(projFile, 'utf8'));

const CASES = [
  ['h264', 'mp4'], ['h265', 'mp4'], ['h265-8', 'mp4'], ['prores', 'mov'], ['h264_qsv', 'mp4'], ['hevc_qsv', 'mp4'],
  ['h264_nvenc', 'mp4'], ['hevc_nvenc', 'mp4'], ['h264_amf', 'mp4'], ['hevc_amf', 'mp4'],
];
const only = (process.env.CODECS || '').split(',').filter(Boolean);
let failed = 0;
for (const [codec, ext] of CASES) {
  if (only.length && !only.includes(codec)) continue;
  const out = `${outDir}/t_${codec}.${ext}`;
  try { fs.unlinkSync(out); } catch (_) { /* noop */ }
  const job = { mode: 'video', project: { ...project, render: { ...project.render, keepOriginalAudio: false } },
    settings: { width: 960, height: 540, fps: 60, codec, quality: 22, preset: 'veryfast', hw: true, outPath: out, range: [1.5, 2.7] } };
  const jf = `${outDir}/job_${codec}.json`; fs.writeFileSync(jf, JSON.stringify(job));
  const r = spawnSync(electron, ['.', '--render', jf], { cwd: root, encoding: 'utf8', timeout: 240000 });
  const log = (r.stdout || '') + (r.stderr || '');
  const ok = fs.existsSync(out) && fs.statSync(out).size > 2000;
  let info = '';
  if (ok) {
    const p = spawnSync(ffprobe, ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name,pix_fmt,width,height,nb_frames', '-of', 'csv=p=0', out], { encoding: 'utf8' });
    info = p.stdout.trim().split(/\r?\n/).join(' | ');
  }
  if (!ok) failed++;
  const reason = ok ? '' : ((log.split(/\r?\n/).filter((l) => /FFmpeg|Error|error|Unknown|Cannot|fail/i.test(l))[0]) || 'no output').slice(0, 160);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${codec.padEnd(11)} ${ok ? (fs.statSync(out).size / 1024).toFixed(0) + ' KB  ' + info : reason}`);
}
process.exit(failed ? 1 : 0);
