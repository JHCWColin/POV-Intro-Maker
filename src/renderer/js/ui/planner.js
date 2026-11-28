// 智能编排：按节拍网格分配镜头长度，为每个镜头挑选「公交占屏最大」的素材窗口，并分配转场与运镜
import { foregroundSeries, bestWindow } from '../engine/motion.js';
import { newShotId } from '../project.js';

const toU8 = (x) => (x instanceof Uint8Array ? x : new Uint8Array(x.buffer ? x.buffer.slice(x.byteOffset, x.byteOffset + x.byteLength) : x));

/** 取（并缓存）某素材的“前景占比”时间序列 */
export async function getSeries(api, rt, clip) {
  let r = rt.get(clip.id); if (!r) { r = {}; rt.set(clip.id, r); }
  if (r.series) return r.series;
  if (!r.seriesPromise) {
    r.seriesPromise = (async () => {
      const w = 96; const h = 54; const fps = 4;
      const smp = await api.invoke('media:sampleFrames', clip.path, { fps, w, h });
      const series = foregroundSeries({ w, h, count: smp.count, data: toU8(smp.data) }, fps);
      r.series = series; return series;
    })();
  }
  return r.seriesPromise;
}

/** 节拍长度序列（以拍为单位），总和 = totalBeats */
export function beatPattern(totalBeats, density = 1) {
  const head = totalBeats >= 24 ? [4, 4, 4, 2, 2, 4] : totalBeats >= 12 ? [4, 2, 2] : [2];
  const tail = totalBeats >= 40 ? [4, 4, 2, 2, 4] : totalBeats >= 20 ? [2, 2, 4] : [2];
  const mid = [];
  let used = head.reduce((a, b) => a + b, 0) + tail.reduce((a, b) => a + b, 0);
  const unit = density > 1.4 ? 2 : 4;
  while (totalBeats - used >= unit) { mid.push(unit); used += unit; }
  while (totalBeats - used >= 2) { mid.push(2); used += 2; }
  const out = [...head, ...mid, ...tail];
  let rest = totalBeats - out.reduce((a, b) => a + b, 0);
  while (rest > 0) { out.push(1); rest--; }
  if (rest < 0) { while (out.reduce((a, b) => a + b, 0) > totalBeats) out.pop(); }
  return out;
}

const FAST = ['flash', 'whip', 'zoom', 'glitch', 'spin', 'ring'];
const SLOW = ['ring', 'sweep', 'noise', 'blinds', 'halftone', 'split', 'blur', 'zoom'];
const MOVES = ['push', 'panR', 'pull', 'rise', 'panL', 'drift'];

/**
 * @returns {Array} 镜头列表（cut 为绝对时间）
 */
export function planFilm({ clips, seriesById, grid, duration, density = 1, maxPerClip = 3, seed = 1, windowMin = 0.12 }) {
  const spb = grid.spb; const t0 = grid.t0;
  const totalBeats = Math.max(2, Math.floor((duration - t0) / spb + 0.25));   // 容忍片头末端比整小节略短（≤ 1/4 拍）
  const pattern = beatPattern(totalBeats, density);
  const starts = []; let acc = 0; for (const b of pattern) { starts.push(acc); acc += b; }
  const lead = Math.min(t0, 0.45);
  const cutOf = (i) => (i === 0 ? Math.max(0, t0 - lead) : t0 + starts[i] * spb);
  const usable = clips.filter((c) => seriesById.get(c.id));
  if (!usable.length) return [];

  // 每个槽位的重要度：落点（第 2~3 个镜头）、尾声最重要
  const n = pattern.length;
  const heroSlot = totalBeats >= 24 ? 2 : -1;      // 第 3 个镜头 = 音乐落点（第 3 小节第 1 拍）
  const importance = pattern.map((b, i) => (i === 0 ? 1.0 : i === 2 || i === 3 ? 1.25 : i >= n - 3 ? 1.15 : 1) + b * 0.02);
  const order = [...pattern.keys()].sort((a, b) => importance[b] - importance[a]);

  const used = new Map(); const taken = []; // taken[i] = { clip, win }
  const occupied = new Map(); // clipId -> [[s,e],...]
  const overlap = (cid, s, e) => (occupied.get(cid) || []).some(([a, b]) => s < b + 0.15 && e > a - 0.15);
  const prevClip = new Map(); const nextClip = new Map();

  for (const i of order) {
    const lenSec = pattern[i] * spb + 0.28;
    let best = null;
    for (const clip of usable) {
      if ((used.get(clip.id) || 0) >= maxPerClip) continue;
      const ser = seriesById.get(clip.id); if (clip.info.duration < lenSec + 0.3) continue;
      // 同一素材多个候选窗口
      const tried = []; let s2 = { ...ser, frac: Float32Array.from(ser.frac) };
      for (let k = 0; k < 3; k++) {
        const w = bestWindow(s2, lenSec, { from: 0 }); if (!w) break;
        const e = w.start + lenSec; tried.push(w);
        const a = Math.max(0, Math.floor((w.start - lenSec * 0.5) * ser.fps)); const b2 = Math.min(s2.count, Math.ceil((e + lenSec * 0.5) * ser.fps));
        for (let q = a; q < b2; q++) s2.frac[q] = 0;
        if (overlap(clip.id, w.start, e)) continue;
        // 相邻镜头不用同一素材
        const nb = [taken[i - 1], taken[i + 1]].filter(Boolean).some((x) => x.clip.id === clip.id);
        const tagged = !!(clip.tag && (clip.tag.number || clip.tag.from || clip.tag.to));
        const heroId = taken[heroSlot] ? taken[heroSlot].clip.id : null;
        let score = w.score - (nb ? 0.25 : 0) - (used.get(clip.id) || 0) * 0.06 + (tagged && pattern[i] >= 4 ? 0.12 : 0) + (tagged && i === heroSlot ? 0.45 : 0) + (tagged && i === n - 1 ? 0.45 : 0) - (i === n - 1 && clip.id === heroId ? 0.6 : 0) + ((seed * 9301 + i * 49297 + clip.id.length * 233280) % 1000) / 1000 * 0.02;
        if (!best || score > best.score) best = { clip, win: w, score, len: lenSec };
        break;
      }
    }
    if (!best) {
      // 退而求其次：任意素材任意位置
      const clip = usable[i % usable.length]; best = { clip, win: { start: Math.max(0, Math.min(clip.info.duration - lenSec - 0.1, clip.info.duration * 0.3)), mean: 0, focus: [0.5, 0.55] }, score: 0, len: lenSec };
    }
    taken[i] = best; used.set(best.clip.id, (used.get(best.clip.id) || 0) + 1);
    const list = occupied.get(best.clip.id) || []; list.push([best.win.start, best.win.start + best.len]); occupied.set(best.clip.id, list);
  }

  const shots = []; let lastType = '';
  for (let i = 0; i < n; i++) {
    const { clip, win } = taken[i]; const cut = cutOf(i); const end = i + 1 < n ? cutOf(i + 1) : duration; const beats = pattern[i];
    const pool = beats <= 2 ? FAST : SLOW; let type = pool[(i * 5 + seed) % pool.length]; if (type === lastType) type = pool[(i * 5 + seed + 1) % pool.length]; lastType = type;
    if (i === 2) type = 'flash';                  // 落点：闪白光爆
    if (i === n - 1) type = 'whip';
    const fx = Math.min(0.68, Math.max(0.32, win.focus ? win.focus[0] : 0.5)); const fy = Math.min(0.66, Math.max(0.36, win.focus ? win.focus[1] : 0.55));
    const hero = i === 0 || i === 2;
    const sh = {
      id: newShotId(), clipId: clip.id, srcIn: Math.max(0, +(win.start + 0.04).toFixed(3)), dur: Math.max(0.1, +(end - cut).toFixed(4)), speed: 1,
      cam: { move: hero ? 'push' : MOVES[(i + seed) % MOVES.length], amount: hero ? 1.25 : 1, shake: 0.32, zoom: (win.mean && win.mean < 0.42) ? 1.12 : 1 },
      focus: [fx, fy],
      trans: i === 0 ? { type: 'lineopen', dur: 0.6, fromBlack: true } : { type, dur: beats <= 1 ? 0.16 : beats <= 2 ? 0.24 : 0.36, dir: [i % 2 ? -1 : 1, 0], power: type === 'flash' && i === 2 ? 1.4 : 1 },
    };
    if (i === 0) sh.cut = cut;
    shots.push(sh);
  }
  relayout(shots);
  return shots;
}

/** 依序重算 cut（首个镜头保留其 cut） */
export function relayout(shots, firstCut) {
  if (!shots.length) return shots;
  let t = firstCut !== undefined ? firstCut : (shots[0].cut || 0);
  for (const s of shots) { s.cut = +t.toFixed(5); t += s.dur; }
  return shots;
}
