// 资源装载：素材索引 / 音频分析 / 封面 / 自动调色统计 / 字体预载（预览与导出共用）
import { analyzeAudio, BeatGrid } from './engine/audio.js';
import { analyzeFrames, autoCorrection, averageStats } from './engine/grade.js';

const audioCache = new Map();
const statsCache = new Map();

export async function loadFonts(project, extraTexts = []) {
  const th = project.theme; const info = project.info;
  const text = [info.busNumber, info.routeFrom, info.routeTo, info.via, info.model, info.plate, info.company, info.songTitle, info.songArtist, info.composer, info.lyricist, info.arranger,
    info.shooter, info.location, info.tagline, '0123456789 路 → · ・ 作曲 作词 编曲 POV', ...extraTexts].join('');
  const f = th.fonts; const jobs = [];
  const add = (family, weight, italic, sample) => { if (family) jobs.push(document.fonts.load(`${italic ? 'italic ' : ''}${weight} 64px "${family}"`, sample).catch(() => null)); };
  add(f.number, f.numberWeight || 900, f.numberItalic, '0123456789');
  add(f.number, 600, false, text); add(f.number, 500, false, text); add(f.number, 700, f.numberItalic, text);
  add(f.cn, 400, false, text); add(f.cn, 700, false, text); add(f.cn, 900, false, text);
  add(f.jp, 400, false, text); add(f.jp, 700, false, text); add(f.jp, 800, false, text);
  add(f.label, 500, false, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'); add(f.label, 600, false, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'); add(f.label, 700, false, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789');
  await Promise.all(jobs);
  await document.fonts.ready;
}

async function loadImage(url) {
  const res = await fetch(url); const blob = await res.blob(); return createImageBitmap(blob);
}

/** 解码音乐并分析（带内存缓存） */
export async function analyzeMusic(api, music) {
  if (!music.path) return null;
  const key = music.path;
  if (audioCache.has(key)) return audioCache.get(key);
  const r = await api.invoke('media:audioPcm', music.path, { sampleRate: 22050, duration: 130 });
  const pcm = new Float32Array(r.data.buffer ? r.data.buffer.slice(r.data.byteOffset, r.data.byteOffset + r.data.byteLength) : r.data);
  const a = analyzeAudio(pcm, r.sampleRate);
  audioCache.set(key, a); return a;
}

/** 构建节拍网格：用户锁定则使用其值，否则用分析结果 */
export function gridFor(music, analysis) {
  if (music.gridLocked && music.bpm && music.t0 !== null && music.t0 !== undefined) return new BeatGrid({ bpm: music.bpm, t0: music.t0 });
  if (analysis) return new BeatGrid({ bpm: analysis.bpm, t0: analysis.t0 });
  return new BeatGrid({ bpm: music.bpm || 120, t0: music.t0 || 0 });
}

export async function loadCover(api, project) {
  try {
    let p = project.music.coverPath;
    if (!p && project.music.path) p = await api.invoke('media:cover', project.music.path);
    if (!p) return null;
    return await loadImage(api_url(api, p));
  } catch (e) { return null; }
}
export const api_url = (api, p) => api.mediaUrl(p);

/** 采样各素材被使用的区间，做自动调色统计并求取校正量 */
export async function computeAutoCorrection(api, project, clipsById, onStatus) {
  const auto = project.grade.auto; const out = new Map();
  if (!auto || !auto.enabled) return out;
  const ranges = new Map();
  for (const s of project.shots) {
    const r = ranges.get(s.clipId) || { a: Infinity, b: 0 };
    r.a = Math.min(r.a, s.srcIn); r.b = Math.max(r.b, s.srcIn + (s.dur || 1) * (s.speed || 1)); ranges.set(s.clipId, r);
  }
  const stats = new Map();
  for (const [id, r] of ranges) {
    const clip = clipsById.get(id); if (!clip) continue;
    try {
      if (onStatus) onStatus('分析镜头色彩: ' + clip.name);
      const ck = `${clip.path}|${Math.round(r.a * 2)}|${Math.round(r.b * 2)}`;
      if (statsCache.has(ck)) { stats.set(id, statsCache.get(ck)); continue; }
      const smp = await api.invoke('media:sampleFrames', clip.path, { ss: Math.max(0, r.a), t: Math.max(0.5, Math.min(8, r.b - r.a + 0.2)), fps: 2, w: 96, h: 54 });
      if (smp && smp.count > 0) {
        const st = analyzeFrames({ w: smp.w, h: smp.h, count: smp.count, data: new Uint8Array(smp.data.buffer ? smp.data.buffer.slice(smp.data.byteOffset, smp.data.byteOffset + smp.data.byteLength) : smp.data) });
        statsCache.set(ck, st); stats.set(id, st);
      }
    } catch (e) { /* 忽略单个素材失败 */ }
  }
  const target = auto.match ? averageStats([...stats.values()]) : null;
  for (const [id, st] of stats) out.set(id, autoCorrection(st, target, auto.strength === undefined ? 0.8 : auto.strength));
  return out;
}

/** 音乐相关资产（节拍网格 / 特征 / 封面）：只在音乐或网格设置变化时重新计算 */
export async function loadAudioAssets(api, project, { onStatus } = {}) {
  let analysis = null;
  if (project.music.path) { if (onStatus) onStatus('分析音乐节拍…'); analysis = await analyzeMusic(api, project.music); }
  const grid = gridFor(project.music, analysis);
  const cover = await loadCover(api, project);
  return { analysis, grid, features: analysis ? analysis.features : null, cover };
}

/** 汇总：为导出准备全部资源（一次性、全部就绪） */
export async function loadAssets(api, project, { onStatus, needAudio = true, needAuto = true } = {}) {
  const clips = new Map();
  for (const c of project.clips) clips.set(c.id, c);
  if (onStatus) onStatus('预载字体…');
  await loadFonts(project);
  const au = needAudio ? await loadAudioAssets(api, project, { onStatus }) : { analysis: null, grid: gridFor(project.music, null), features: null, cover: null };
  const autoCorr = needAuto ? await computeAutoCorrection(api, project, clips, onStatus) : new Map();
  return { clips, ...au, autoCorr };
}
