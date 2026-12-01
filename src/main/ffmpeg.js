'use strict';
// FFmpeg / FFprobe 封装：探测、代理、缩略图、取样、音频解码、编码器检测
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const P = require('./paths');

function run(bin, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const out = [];
    const err = [];
    child.stdout.on('data', (d) => out.push(d));
    child.stderr.on('data', (d) => {
      err.push(d);
      if (opts.onStderr) opts.onStderr(d.toString());
    });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout: Buffer.concat(out), stderr: Buffer.concat(err).toString('utf8') }));
    if (opts.onChild) opts.onChild(child);
    if (opts.timeout) setTimeout(() => { try { child.kill(); } catch (_) { /* noop */ } }, opts.timeout);
  });
}

function fileKey(file) {
  const st = fs.statSync(file);
  return crypto.createHash('sha1').update(`${path.resolve(file)}|${st.size}|${Math.round(st.mtimeMs)}`).digest('hex').slice(0, 16);
}

const even = (n) => Math.max(2, Math.round(n / 2) * 2);

async function probe(file) {
  const r = await run(P.ffprobe, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file]);
  if (r.code !== 0) throw new Error('ffprobe 失败: ' + r.stderr.split('\n').slice(0, 3).join(' '));
  const j = JSON.parse(r.stdout.toString('utf8'));
  const v = (j.streams || []).find((s) => s.codec_type === 'video' && !(s.disposition && s.disposition.attached_pic));
  const a = (j.streams || []).find((s) => s.codec_type === 'audio');
  const fmt = j.format || {};
  const info = {
    path: file,
    name: path.basename(file),
    size: Number(fmt.size || 0),
    duration: Number(fmt.duration || (v && v.duration) || (a && a.duration) || 0),
    bitRate: Number(fmt.bit_rate || 0),
    hasVideo: !!v,
    hasAudio: !!a,
    tags: fmt.tags || {},
  };
  if (v) {
    let [n, d] = String(v.avg_frame_rate && v.avg_frame_rate !== '0/0' ? v.avg_frame_rate : v.r_frame_rate || '30/1').split('/').map(Number);
    if (!d) d = 1;
    const sd = (v.side_data_list || []).find((s) => s.rotation !== undefined);
    const rot = sd ? Number(sd.rotation) : Number((v.tags && v.tags.rotate) || 0);
    const swap = Math.abs(rot) === 90 || Math.abs(rot) === 270;
    info.width = swap ? v.height : v.width;
    info.height = swap ? v.width : v.height;
    info.rotation = rot;
    info.fpsNum = n;
    info.fpsDen = d;
    info.fps = n / d;
    info.codec = v.codec_name;
    info.profile = v.profile;
    info.pixFmt = v.pix_fmt;
    info.bitDepth = /10|12/.test(v.pix_fmt || '') ? (/12/.test(v.pix_fmt) ? 12 : 10) : 8;
    info.colorSpace = v.color_space;
    info.colorTransfer = v.color_transfer;
    info.colorPrimaries = v.color_primaries;
    info.colorRange = v.color_range;
    info.hdr = /smpte2084|arib-std-b67/.test(v.color_transfer || '');
    info.nbFrames = Number(v.nb_frames || 0) || Math.round(info.duration * info.fps);
    info.startTime = Number(v.start_time || 0);
  }
  if (a) {
    info.audio = { codec: a.codec_name, sampleRate: Number(a.sample_rate), channels: a.channels };
  }
  return info;
}

async function prepareMusic(file) {
  const info = await probe(file).catch(() => null);
  if (!info) throw new Error('无法读取所选文件。');
  if (!info.hasAudio) throw new Error('所选文件没有音轨。');
  if (!info.hasVideo) {
    if (!Number.isFinite(info.duration) || info.duration <= 0) throw new Error('无法读取音频时长。');
    return { path: file, info, extracted: false };
  }

  const dir = path.join(P.userMusicDir(), 'Extracted Audio');
  const stem = Array.from(path.parse(file).name).slice(0, 60).join('').trim();
  const dest = path.join(dir, `${stem} - ${fileKey(file)}.flac`);
  const temp = path.join(dir, `.${crypto.randomUUID()}.part.flac`);
  const result = (audio) => ({ path: dest, info: { ...audio, path: dest, name: info.name }, extracted: true });
  try {
    await fs.promises.mkdir(dir, { recursive: true });
    if (fs.existsSync(dest)) {
      const saved = await probe(dest).catch(() => null);
      if (saved?.hasAudio && !saved.hasVideo && Number.isFinite(saved.duration) && saved.duration > 0) return result(saved);
    }
    const runResult = await run(P.ffmpeg, ['-hide_banner', '-nostdin', '-v', 'error', '-i', file,
      '-map', '0:a:0', '-map_metadata', '0', '-c:a', 'flac', temp]);
    if (runResult.code !== 0) throw new Error(runResult.stderr.trim());
    const audio = await probe(temp);
    if (!audio.hasAudio || !Number.isFinite(audio.duration) || audio.duration <= 0) throw new Error('无法读取提取后的音频。');
    await fs.promises.rename(temp, dest);
    return result(audio);
  } catch (error) {
    throw new Error('提取音轨失败，请检查文件及音乐文件夹后重试。', { cause: error });
  } finally {
    await fs.promises.rm(temp, { force: true }).catch(() => {});
  }
}

/** 构建把任意素材规范化为 BT.709 / 有限范围 / yuv420p 的滤镜链 */
function normalizeFilter(info, w, h) {
  const parts = [];
  if (info && info.hdr) {
    parts.push('zscale=t=linear:npl=100', 'format=gbrpf32le', 'zscale=p=bt709', 'tonemap=tonemap=hable:desat=0', 'zscale=t=bt709:m=bt709:r=tv');
  }
  parts.push(`scale=${w}:${h}:flags=bicubic+accurate_rnd+full_chroma_int:in_range=auto:out_range=tv:in_color_matrix=auto:out_color_matrix=bt709`);
  parts.push('format=yuv420p');
  return parts.join(',');
}

const HW_DEC = ['-hwaccel', 'd3d11va'];

function parseProgress(chunk, state, onProgress, durationUs) {
  state.buf += chunk;
  let idx;
  while ((idx = state.buf.indexOf('\n')) >= 0) {
    const line = state.buf.slice(0, idx).trim();
    state.buf = state.buf.slice(idx + 1);
    const m = /^out_time_(?:us|ms)=(\d+)/.exec(line);
    if (m && onProgress && durationUs > 0) onProgress(Math.min(1, Number(m[1]) / durationUs));
  }
}

/** 生成预览代理（H.264 / 720p / 短 GOP，保证 Chromium 一定能解码并可快速 seek） */
async function makeProxy(info, opts = {}) {
  const height = opts.height || 720;
  const key = fileKey(info.path);
  const out = path.join(P.cacheDir(), `proxy_${key}_${height}.mp4`);
  if (fs.existsSync(out) && fs.statSync(out).size > 1024) return { path: out, cached: true };
  const w = even((info.width * height) / info.height);
  const tmp = out + '.part.mp4';
  const vf = normalizeFilter(info, w, height);
  const durUs = info.duration * 1e6;
  const attempt = async (hw) => {
    const args = ['-hide_banner', '-nostdin', '-y', '-v', 'error', '-progress', 'pipe:1', ...(hw ? HW_DEC : []), '-i', info.path,
      '-map', '0:v:0', '-map', '0:a:0?', '-sn', '-dn', '-vf', vf, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-profile:v', 'high',
      '-g', '30', '-keyint_min', '30', '-sc_threshold', '0', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '96k', '-ac', '2',
      '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
      '-movflags', '+faststart', tmp];
    const state = { buf: '' };
    const child = spawn(P.ffmpeg, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    if (opts.onChild) opts.onChild(child);
    child.stdout.on('data', (d) => parseProgress(d.toString(), state, opts.onProgress, durUs));
    let err = '';
    child.stderr.on('data', (d) => { err += d.toString(); });
    return await new Promise((resolve) => child.on('close', (code) => resolve({ code, err })));
  };
  let r = await attempt(true);
  if (r.code !== 0) { try { fs.unlinkSync(tmp); } catch (_) { /* noop */ } r = await attempt(false); }
  if (r.code !== 0) { try { fs.unlinkSync(tmp); } catch (_) { /* noop */ } throw new Error('代理生成失败: ' + r.err.slice(-400)); }
  fs.renameSync(tmp, out);
  return { path: out, cached: false };
}

/** 生成缩略图精灵图（用于素材裁剪条） */
async function makeThumbs(info, proxyPath, opts = {}) {
  const key = fileKey(info.path);
  const tileH = opts.tileH || 72;
  const tileW = even((info.width * tileH) / info.height);
  const maxCount = opts.maxCount || 48;
  const step = Math.max(0.5, info.duration / maxCount);
  const count = Math.max(1, Math.floor(info.duration / step));
  const out = path.join(P.cacheDir(), `thumbs_${key}_${tileH}.jpg`);
  const meta = { path: out, tileW, tileH, count, step };
  if (fs.existsSync(out)) return meta;
  const args = ['-hide_banner', '-nostdin', '-y', '-v', 'error', '-i', proxyPath || info.path, '-vf',
    `fps=1/${step},scale=${tileW}:${tileH},tile=${count}x1`, '-frames:v', '1', '-q:v', '5', out];
  const r = await run(P.ffmpeg, args);
  if (r.code !== 0) throw new Error('缩略图生成失败: ' + r.stderr.slice(-300));
  return meta;
}

/** 单帧导出（JPEG/PNG），用于缩略图 / 封面预览 */
async function extractFrame(file, t, outFile, width = 640) {
  const r = await run(P.ffmpeg, ['-hide_banner', '-nostdin', '-y', '-v', 'error', '-ss', String(Math.max(0, t)), '-i', file,
    '-frames:v', '1', '-vf', `scale=${width}:-2`, '-q:v', '3', outFile]);
  if (r.code !== 0) throw new Error(r.stderr.slice(-300));
  return outFile;
}

/** 低分辨率取样帧（RGB24），用于自动调色统计 */
async function sampleFrames(file, opts = {}) {
  const w = opts.w || 96;
  const h = opts.h || 54;
  const fps = opts.fps || 1;
  const args = ['-hide_banner', '-nostdin', '-v', 'error'];
  if (opts.hw !== false) args.push(...HW_DEC);
  if (opts.ss) args.push('-ss', String(opts.ss));
  args.push('-i', file);
  if (opts.t) args.push('-t', String(opts.t));
  args.push('-an', '-vf', `fps=${fps},scale=${w}:${h}:flags=area,format=rgb24`, '-f', 'rawvideo', 'pipe:1');
  let r = await run(P.ffmpeg, args);
  if (r.code !== 0 && opts.hw !== false) r = await sampleFrames(file, { ...opts, hw: false }).then((b) => ({ code: 0, stdout: b.data }));
  const buf = r.stdout;
  return { w, h, count: Math.floor(buf.length / (w * h * 3)), data: buf };
}

/** 解码音频为 f32le 单声道 PCM（用于节拍分析与波形） */
async function audioPcm(file, opts = {}) {
  const sr = opts.sampleRate || 22050;
  const args = ['-hide_banner', '-nostdin', '-v', 'error', '-i', file, '-vn', '-ac', '1', '-ar', String(sr)];
  if (opts.duration) args.push('-t', String(opts.duration));
  args.push('-f', 'f32le', 'pipe:1');
  const r = await run(P.ffmpeg, args);
  if (r.code !== 0) throw new Error('音频解码失败: ' + r.stderr.slice(-300));
  return { sampleRate: sr, data: r.stdout };
}

/** 提取音乐封面（内嵌图片） */
async function extractCover(file) {
  const key = fileKey(file);
  const out = path.join(P.cacheDir(), `cover_${key}.png`);
  if (fs.existsSync(out) && fs.statSync(out).size > 100) return out;
  const r = await run(P.ffmpeg, ['-hide_banner', '-nostdin', '-y', '-v', 'error', '-i', file, '-an', '-map', '0:v:0', '-frames:v', '1', out]);
  if (r.code !== 0 || !fs.existsSync(out)) return null;
  return out;
}

let _encoderCache = null;
/** 检测可用的编码器（含硬件编码器是否能真正工作） */
async function detectEncoders() {
  if (_encoderCache) return _encoderCache;
  const list = await run(P.ffmpeg, ['-hide_banner', '-encoders']);
  const text = list.stdout.toString('utf8');
  const has = (n) => new RegExp('\\s' + n + '\\s').test(text);
  const result = {
    libx264: has('libx264'), libx265: has('libx265'), prores_ks: has('prores_ks'), libvpx_vp9: has('libvpx-vp9'),
    hw: {},
  };
  const hwNames = ['h264_qsv', 'hevc_qsv', 'h264_nvenc', 'hevc_nvenc', 'h264_amf', 'hevc_amf'];
  await Promise.all(hwNames.map(async (n) => {
    if (!has(n)) { result.hw[n] = false; return; }
    try {
      const r = await run(P.ffmpeg, ['-hide_banner', '-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=1280x720:r=30:d=0.2',
        '-c:v', n, '-f', 'null', '-'], { timeout: 12000 });
      result.hw[n] = r.code === 0;
    } catch (_) { result.hw[n] = false; }
  }));
  _encoderCache = result;
  return result;
}

async function version() {
  const r = await run(P.ffmpeg, ['-hide_banner', '-version']);
  return (r.stdout.toString('utf8').split('\n')[0] || '').trim();
}

module.exports = { run, probe, prepareMusic, makeProxy, makeThumbs, extractFrame, sampleFrames, audioPcm, extractCover, detectEncoders, version, normalizeFilter, fileKey, HW_DEC, even };
