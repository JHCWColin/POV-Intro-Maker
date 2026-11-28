'use strict';
// 导出编码会话：渲染进程逐帧推送 RGBA → FFmpeg 编码 + 混入音乐
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const P = require('./paths');

const sessions = new Map();
let nextId = 1;

function num(v, d) { const n = Number(v); return Number.isFinite(n) ? n : d; }

/** atempo 单级范围 0.5~2（链式拼接以支持更大范围） */
function atempoChain(speed) {
  if (!speed || Math.abs(speed - 1) < 0.002) return '';
  const parts = []; let s = speed;
  while (s > 2) { parts.push('atempo=2'); s /= 2; }
  while (s < 0.5) { parts.push('atempo=0.5'); s /= 0.5; }
  parts.push(`atempo=${s.toFixed(5)}`);
  return parts.join(',') + ',';
}

/**
 * 构建音频输入与滤镜图。
 * job.audio      : { path, start, duration, fadeIn, fadeOut, volume }   背景音乐
 * job.clipAudio  : [{ path, start, srcDur, at, speed, volume, fadeIn, fadeOut }]  素材原声（仅在用户开启“保留原音轨”时才会传入）
 * job.duck       : 0..1  有原声时压低音乐的程度（0 = 不压低）
 * 返回 { graph, dur } 或 null（无任何音频）
 */
function buildAudioInputs(job, args) {
  const hasMusic = !!(job.audio && job.audio.path && fs.existsSync(job.audio.path));
  const segs = (job.clipAudio || []).filter((s) => s && s.path && fs.existsSync(s.path) && s.srcDur > 0.02);
  if (!hasMusic && !segs.length) return null;
  const dur = (job.audio && job.audio.duration) || job.frames / job.fps;
  const f = []; let idx = 1;
  const fmt = 'aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo';
  if (hasMusic) {
    if (job.audio.start > 0) args.push('-ss', String(job.audio.start));
    args.push('-t', (dur + 0.25).toFixed(4), '-i', job.audio.path);
    let g = `[${idx}:a]${fmt}`;
    if (job.audio.fadeIn > 0) g += `,afade=t=in:st=0:d=${job.audio.fadeIn}`;
    if (job.audio.fadeOut > 0) g += `,afade=t=out:st=${Math.max(0, dur - job.audio.fadeOut).toFixed(4)}:d=${job.audio.fadeOut}`;
    if (job.audio.volume !== undefined && job.audio.volume !== 1) g += `,volume=${job.audio.volume}`;
    f.push(`${g}[mus]`); idx++;
  }
  const labels = [];
  segs.forEach((s, i) => {
    args.push('-ss', Math.max(0, s.start).toFixed(4), '-t', s.srcDur.toFixed(4), '-i', s.path);
    const outDur = s.srcDur / (s.speed || 1); const fi = Math.min(s.fadeIn ?? 0.012, outDur / 2); const fo = Math.min(s.fadeOut ?? 0.012, outDur / 2);
    const ms = Math.max(0, Math.round(s.at * 1000));
    let g = `[${idx}:a]${fmt},${atempoChain(s.speed)}volume=${s.volume === undefined ? 1 : s.volume}`;
    g += `,afade=t=in:st=0:d=${fi.toFixed(4)},afade=t=out:st=${Math.max(0, outDur - fo).toFixed(4)}:d=${fo.toFixed(4)}`;
    g += `,adelay=${ms}|${ms}`;
    f.push(`${g}[c${i}]`); labels.push(`[c${i}]`); idx++;
  });
  if (labels.length) f.push(`${labels.join('')}amix=inputs=${labels.length}:normalize=0:dropout_transition=0[orig]`);
  if (hasMusic && labels.length) {
    if (job.duck > 0) {
      f.push('[orig]asplit=2[o1][o2]');
      // 柔和闪避：只在原声明显突出（鸣笛 / 报站 / 近距离引擎声）时压低音乐，最大约 -9 dB；duck=0.5 时约 -5 dB
      const ratio = (1 + job.duck * 5).toFixed(2);
      f.push(`[mus][o1]sidechaincompress=threshold=0.14:ratio=${ratio}:attack=40:release=600:knee=6:makeup=1[musd]`);
      f.push('[musd][o2]amix=inputs=2:normalize=0:dropout_transition=0[aout]');
    } else f.push('[mus][orig]amix=inputs=2:normalize=0:dropout_transition=0[aout]');
  } else if (hasMusic) f.push('[mus]anull[aout]');
  else f.push('[orig]anull[aout]');
  return { graph: f.join(';'), dur };
}

function buildArgs(job) {
  const w = job.width, h = job.height, fps = job.fps;
  const codec = job.codec || 'h264';
  const q = num(job.quality, 16);
  const preset = job.preset || 'medium';
  const frames = job.frames;
  const args = ['-hide_banner', '-nostdin', '-y', '-v', 'error', '-stats_period', '1', '-progress', 'pipe:1',
    '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${w}x${h}`, '-framerate', String(fps), '-i', 'pipe:0'];

  // ---- 音频：音乐 +（可选）素材原声。默认只有音乐，素材原声需由用户显式开启 ----
  const audioPlan = buildAudioInputs(job, args);
  const hasAudio = !!audioPlan;

  const toYuv = 'scale=in_range=full:out_range=tv:out_color_matrix=bt709:flags=accurate_rnd+full_chroma_int+bicubic';
  let container = 'mp4';
  const vcodec = [];
  const hasAlpha = codec === 'prores4444';
  switch (codec) {
    case 'h264':
      vcodec.push('-vf', `${toYuv},format=yuv420p`, '-c:v', 'libx264', '-preset', preset, '-crf', String(q), '-profile:v', 'high', '-pix_fmt', 'yuv420p',
        '-x264-params', 'aq-mode=3:aq-strength=0.9:deblock=0,0:no-fast-pskip=1:colorprim=bt709:transfer=bt709:colormatrix=bt709');
      break;
    case 'h265':
      vcodec.push('-vf', `${toYuv},format=yuv420p10le`, '-c:v', 'libx265', '-preset', preset, '-crf', String(q), '-pix_fmt', 'yuv420p10le', '-tag:v', 'hvc1',
        '-x265-params', 'aq-mode=3:log-level=error:colorprim=bt709:transfer=bt709:colormatrix=bt709');
      break;
    case 'h265-8':
      vcodec.push('-vf', `${toYuv},format=yuv420p`, '-c:v', 'libx265', '-preset', preset, '-crf', String(q), '-pix_fmt', 'yuv420p', '-tag:v', 'hvc1',
        '-x265-params', 'aq-mode=3:log-level=error:colorprim=bt709:transfer=bt709:colormatrix=bt709');
      break;
    case 'prores':
      container = 'mov';
      vcodec.push('-vf', `${toYuv},format=yuv422p10le`, '-c:v', 'prores_ks', '-profile:v', '3', '-vendor', 'apl0', '-pix_fmt', 'yuv422p10le');
      break;
    case 'prores4444':
      container = 'mov';
      vcodec.push('-vf', 'format=yuva444p10le', '-c:v', 'prores_ks', '-profile:v', '4', '-vendor', 'apl0', '-pix_fmt', 'yuva444p10le', '-alpha_bits', '16');
      break;
    case 'h264_qsv':
    case 'hevc_qsv':
      vcodec.push('-vf', `${toYuv},format=nv12`, '-c:v', codec, '-global_quality', String(Math.max(1, Math.min(51, q + 2))), '-preset', 'slow', '-look_ahead', '0');
      if (codec === 'hevc_qsv') vcodec.push('-tag:v', 'hvc1');
      break;
    case 'h264_nvenc':
    case 'hevc_nvenc':
      vcodec.push('-vf', `${toYuv},format=yuv420p`, '-c:v', codec, '-preset', 'p6', '-rc', 'vbr', '-cq', String(q + 2), '-b:v', '0', '-spatial_aq', '1');
      if (codec === 'hevc_nvenc') vcodec.push('-tag:v', 'hvc1');
      break;
    case 'h264_amf':
    case 'hevc_amf':
      vcodec.push('-vf', `${toYuv},format=nv12`, '-c:v', codec, '-quality', 'quality', '-rc', 'cqp', '-qp_i', String(q + 1), '-qp_p', String(q + 3));
      if (codec === 'hevc_amf') vcodec.push('-tag:v', 'hvc1');
      break;
    default:
      throw new Error('未知编码器: ' + codec);
  }
  if (job.bitrateMbps && !hasAlpha && codec !== 'prores') {
    // 指定码率时：使用 VBV 限制
    vcodec.push('-maxrate', `${job.bitrateMbps}M`, '-bufsize', `${job.bitrateMbps * 2}M`);
  }
  args.push('-map', '0:v:0');
  if (hasAudio) args.push('-filter_complex', audioPlan.graph, '-map', '[aout]');
  args.push(...vcodec);
  args.push('-r', String(fps));
  if (frames) args.push('-frames:v', String(frames));
  args.push('-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', hasAlpha ? 'pc' : 'tv');

  if (hasAudio) {
    args.push('-t', audioPlan.dur.toFixed(5));
    if (container === 'mov') args.push('-c:a', 'pcm_s16le'); else args.push('-c:a', 'aac', '-b:a', (job.audio && job.audio.bitrate) || '320k');
  }
  if (container === 'mp4') args.push('-movflags', '+faststart');
  args.push(job.outPath);
  return args;
}

function start(job) {
  const id = nextId++;
  fs.mkdirSync(path.dirname(job.outPath), { recursive: true });
  const args = buildArgs(job);
  const child = spawn(P.ffmpeg, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  const s = { id, child, job, err: '', done: false, failed: null, written: 0, closePromise: null, args };
  child.stderr.on('data', (d) => { s.err += d.toString(); if (s.err.length > 8000) s.err = s.err.slice(-8000); });
  child.stdout.on('data', () => { /* progress 行忽略 */ });
  child.stdin.on('error', (e) => { s.failed = s.failed || new Error('编码器管道中断: ' + e.message + '\n' + s.err.slice(-600)); });
  s.closePromise = new Promise((resolve) => child.on('close', (code) => { s.done = true; s.code = code; resolve(code); }));
  child.on('error', (e) => { s.failed = e; });
  sessions.set(id, s);
  return id;
}

async function push(id, buf) {
  const s = sessions.get(id);
  if (!s) throw new Error('编码会话不存在');
  if (s.failed) throw s.failed;
  if (s.done) throw new Error('编码器已退出: ' + s.err.slice(-800));
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf.buffer ? buf.buffer : buf, buf.byteOffset || 0, buf.byteLength);
  if (!s.child.stdin.write(b)) {
    await new Promise((res, rej) => {
      const onDrain = () => { cleanup(); res(); };
      const onErr = (e) => { cleanup(); rej(e); };
      const onClose = () => { cleanup(); rej(new Error('编码器提前退出: ' + s.err.slice(-800))); };
      const cleanup = () => { s.child.stdin.off('drain', onDrain); s.child.stdin.off('error', onErr); s.child.off('close', onClose); };
      s.child.stdin.once('drain', onDrain);
      s.child.stdin.once('error', onErr);
      s.child.once('close', onClose);
    });
  }
  s.written++;
  if (s.failed) throw s.failed;
}

async function finish(id) {
  const s = sessions.get(id);
  if (!s) throw new Error('编码会话不存在');
  try { s.child.stdin.end(); } catch (_) { /* noop */ }
  const code = await s.closePromise;
  sessions.delete(id);
  if (code !== 0) throw new Error(`FFmpeg 编码失败 (code ${code}):\n${s.err.slice(-1200)}`);
  return { outPath: s.job.outPath, frames: s.written, size: fs.existsSync(s.job.outPath) ? fs.statSync(s.job.outPath).size : 0 };
}

function cancel(id) {
  const s = sessions.get(id);
  if (!s) return;
  try { s.child.stdin.destroy(); } catch (_) { /* noop */ }
  try { s.child.kill(); } catch (_) { /* noop */ }
  sessions.delete(id);
  try { if (fs.existsSync(s.job.outPath)) fs.unlinkSync(s.job.outPath); } catch (_) { /* noop */ }
}

function cancelAll() { for (const id of [...sessions.keys()]) cancel(id); }

module.exports = { start, push, finish, cancel, cancelAll, buildArgs };
