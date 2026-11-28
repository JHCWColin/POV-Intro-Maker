// 时间线编辑操作（纯函数，直接修改传入的 project；不依赖 DOM，可在 Node 里做性质测试）。
//
// 约定（invariants）：
//   1. 镜头首尾相接：shot[i].cut + dur == shot[i+1].cut
//   2. 最后一个镜头的结尾 == 影片时长 music.duration
//   3. 第一个镜头可以早于第一拍开始（“前导” lead：黑场地平线 + 开幕），其余切点都落在节拍上
//   4. 有且只有第一个镜头的转场是 fromBlack
//   5. 没有短于 MIN_DUR 的“碎片”镜头（碎片会被并入相邻镜头，而不是被放大成 MIN_DUR）
//   6. 第一个镜头必须越过第一拍至少 MIN_DUR（否则它整个落在前导里、没有“整拍”长度，无法参与换序；这种镜头会被并入下一个镜头）
// 编辑原则：尽量不动“别的”切点 —— 删除由相邻镜头补位，拖入素材是“覆盖”，拖右缘是“滚动编辑”，
//           只有换序必须重排，此时以“整拍”为单位重排并把前导留给新的第一个镜头。
// grid = { t0, spb }（节拍网格）；sg = { t0, spb, div?, snap? }（吸附参数：snap === false 时只用 t0 做约束，不吸附）。
import { newShotId } from '../project.js';

export const MIN_DUR = 0.1;
export const SNAP_TOL = 0.005;          // 5 ms（约 1/3 帧）：落在节拍这个范围内的切点视为“本来就在节拍上”
const r5 = (x) => +x.toFixed(5);
const clone = (o) => JSON.parse(JSON.stringify(o));
export const sorted = (p) => [...p.shots].sort((a, b) => a.cut - b.cut);

/** 依序重算 cut（从 first 起）；并入“只在前导里”的首镜头与碎片；把最后一个镜头补齐 / 截断到影片时长；保证开场转场 */
export function normalize(p, first, grid) {
  const arr = sorted(p);
  if (!arr.length) { p.shots = arr; return; }
  const D = p.music.duration;
  // 0) 首镜头整个落在前导里 → 并入下一个镜头（与删除首镜头同样处理：画面时间不滑动）
  while (grid && arr.length > 1 && arr[0].cut + arr[0].dur <= grid.t0 + MIN_DUR - 1e-9) {
    const del = arr.shift(); const n = arr[0];
    n.srcIn = r5(Math.max(0, n.srcIn - del.dur * (n.speed || 1))); n.dur = r5(n.dur + del.dur); n.cut = del.cut;
  }
  const t0 = first !== undefined ? Math.min(first, arr[0].cut) : arr[0].cut;
  // 1) 吸收碎片：并入前一个镜头；首个镜头过短则并入下一个
  const keep = [];
  for (let i = 0; i < arr.length; i++) {
    const s = arr[i];
    if (s.dur < MIN_DUR - 1e-6 && arr.length > 1) {
      if (keep.length) keep[keep.length - 1].dur += s.dur;
      else { const n = arr[i + 1]; n.dur += s.dur; n.srcIn = Math.max(0, n.srcIn - s.dur * (n.speed || 1)); }
      continue;
    }
    keep.push(s);
  }
  // 2) 依序排布，越界的丢弃。切点落在节拍 ±SNAP_TOL 内时“吸”到节拍上：
  //    否则每次编辑都会把 4 位小数的取整误差累加进后续切点（随机游走），反复编辑后会越漂越远。
  let t = t0; const out = [];
  for (const s of keep) {
    if (out.length && t >= D - MIN_DUR + 1e-6) break;
    if (grid && out.length) {
      const b = (t - grid.t0) / grid.spb; const nb = Math.round(b);
      if (Math.abs(b - nb) * grid.spb < SNAP_TOL) { t = grid.t0 + nb * grid.spb; const prev = out[out.length - 1]; prev.dur = r5(t - prev.cut); }
    }
    s.cut = r5(t); s.dur = r5(s.dur); t += s.dur; out.push(s);
  }
  // 3) 末尾补齐 / 截断到影片时长
  let last = out[out.length - 1]; last.dur = r5(D - last.cut);
  if (last.dur < MIN_DUR - 1e-6 && out.length > 1) { out.pop(); last = out[out.length - 1]; last.dur = r5(D - last.cut); }
  // 4) 开场转场
  out.forEach((s, i) => { if (s.trans && s.trans.fromBlack && i > 0) s.trans = { type: 'flash', dur: 0.26 }; });
  if (!(out[0].trans && out[0].trans.fromBlack)) out[0].trans = { type: 'lineopen', dur: 0.6, fromBlack: true };
  p.shots = out;
}

/**
 * 拖动镜头右缘（滚动编辑）：移动它与下一个镜头之间的切点；其余切点不变；
 * 下一个镜头的入点同步后移，画面不“滑”。第一个镜头的右缘不能越过第一拍之前。
 */
export function trimEdge(p, id, newEnd, sg) {
  const arr = sorted(p); const i = arr.findIndex((s) => s.id === id);
  if (i < 0 || i === arr.length - 1) return false;                         // 最后一个镜头的结尾就是影片结尾
  const a = arr[i]; const b = arr[i + 1]; const bEnd = b.cut + b.dur;
  let lo = a.cut + MIN_DUR; const hi = bEnd - MIN_DUR;
  if (i === 0 && sg) lo = Math.max(lo, sg.t0 + MIN_DUR);                   // 不变量 6
  if (hi < lo) return false;
  let end = Math.max(lo, Math.min(hi, newEnd));
  if (sg && sg.snap !== false) {
    const q = sg.spb / (sg.div || 1);
    const kLo = Math.ceil((lo - sg.t0) / q - 1e-6); const kHi = Math.floor((hi - sg.t0) / q + 1e-6);
    if (kLo <= kHi) end = sg.t0 + Math.max(kLo, Math.min(kHi, Math.round((newEnd - sg.t0) / q))) * q;
  }
  const delta = end - (a.cut + a.dur);
  if (Math.abs(delta) < 1e-6) return false;
  a.dur = r5(end - a.cut); b.srcIn = r5(Math.max(0, b.srcIn + delta * (b.speed || 1))); b.cut = r5(end); b.dur = r5(bEnd - end);
  p.shots = arr; return true;
}

/** 设定某镜头时长（滚动编辑）：最后一个镜头改的是它与前一个镜头之间的切点 */
export function setDur(p, id, dur, sg) {
  const arr = sorted(p); const i = arr.findIndex((s) => s.id === id); if (i < 0) return false;
  dur = Math.max(MIN_DUR, dur);
  if (i < arr.length - 1) return trimEdge(p, id, arr[i].cut + dur, sg);
  if (i === 0) return false;
  return trimEdge(p, arr[i - 1].id, p.music.duration - dur, sg);
}

/**
 * 换序 / 移动：先去掉第一个镜头的“前导”，使所有长度都是整拍；被影片结尾截断的最后一个镜头按整拍计；
 * 重排后把前导交给新的第一个镜头。
 */
function permute(p, grid, fn) {
  normalize(p, undefined, grid);
  const arr = sorted(p); if (arr.length < 2) return false;
  const D = p.music.duration; const first0 = arr[0].cut; const f = arr[0];
  const save = arr.map((s) => [s.cut, s.dur]);
  const lead = grid ? Math.max(0, grid.t0 - first0) : 0; const useLead = lead > 1e-3 && f.dur - lead >= MIN_DUR;
  if (useLead) { f.cut = r5(grid.t0); f.dur = r5(f.dur - lead); }
  const last = arr[arr.length - 1];
  if (grid && Math.abs(last.cut + last.dur - D) < 1e-3) {                  // 结尾被截断的镜头：若只差不到 1/4 拍就补满整拍
    const frac = last.dur / grid.spb; const up = Math.ceil(frac - 1e-6);
    if (up - frac < 0.25 && up - frac > 1e-6) last.dur = r5(up * grid.spb);
  }
  const res = fn(arr);
  if (!res) { arr.forEach((s, i) => { s.cut = save[i][0]; s.dur = save[i][1]; }); return false; }
  let t = useLead ? grid.t0 : first0; for (const s of res) { s.cut = r5(t); t += s.dur; }
  if (useLead) { res[0].cut = r5(first0); res[0].dur = r5(res[0].dur + lead); }
  p.shots = res; normalize(p, first0, grid); return true;
}
export function reorder(p, id, toIndex, grid) {
  return permute(p, grid, (arr) => {
    const i = arr.findIndex((s) => s.id === id); const j = Math.max(0, Math.min(arr.length - 1, toIndex));
    if (i < 0 || i === j) return null; const [m] = arr.splice(i, 1); arr.splice(j, 0, m); return arr;
  });
}
export function moveBy(p, id, dir, grid) {
  return permute(p, grid, (arr) => {
    const i = arr.findIndex((s) => s.id === id); const j = i + dir; if (i < 0 || j < 0 || j >= arr.length) return null;
    [arr[i], arr[j]] = [arr[j], arr[i]]; return arr;
  });
}

/** 删除镜头：由相邻镜头补位，其余切点保持不变（仍在节拍上） */
export function removeShot(p, id, grid) {
  const arr = sorted(p); const i = arr.findIndex((s) => s.id === id); if (i < 0) return false;
  if (arr.length === 1) { p.shots = []; return true; }
  const del = arr[i];
  if (i === 0) { const n = arr[1]; n.srcIn = r5(Math.max(0, n.srcIn - del.dur * (n.speed || 1))); n.cut = del.cut; n.dur = r5(n.dur + del.dur); }
  else { const pr = arr[i - 1]; pr.dur = r5(pr.dur + del.dur); }
  arr.splice(i, 1); p.shots = arr; normalize(p, undefined, grid); return true;
}

/** 覆盖式插入：新镜头占据 [t, t+dur)，被覆盖的部分裁掉，其余切点不动。起点落在前导里时，结尾对齐到整拍。 */
export function overwriteInsert(p, shot, t, grid) {
  const arr = sorted(p); const D = p.music.duration; const first0 = arr.length ? arr[0].cut : 0;
  let start = Math.max(first0, t); if (start >= D - MIN_DUR) return false;
  for (const s of arr) if (Math.abs(start - s.cut) < MIN_DUR) { start = s.cut; break; }            // 起点贴近现有切点：对齐，避免产生碎片
  let end = start + shot.dur;
  if (grid && start <= first0 + 1e-6 && first0 < grid.t0) end = grid.t0 + Math.max(1, Math.round(shot.dur / grid.spb)) * grid.spb;
  end = Math.min(end, D); if (end - start < MIN_DUR) return false;
  for (const s of arr) if (Math.abs(end - (s.cut + s.dur)) < MIN_DUR) { end = s.cut + s.dur; break; }   // 终点同理
  if (end - start < MIN_DUR) return false;
  const out = [];
  for (const s of arr) {
    const a = s.cut; const b = s.cut + s.dur; const sp = s.speed || 1;
    if (b <= start + 1e-6 || a >= end - 1e-6) { out.push(s); continue; }          // 不相交
    if (a < start - 1e-6) {                                                         // 保留前半
      const keep = clone(s); keep.dur = r5(start - a); out.push(keep);
      if (b > end + 1e-6) {                                                         // 被新镜头从中间“切开”：同时保留后半
        const tail = clone(s); tail.id = newShotId(); tail.cut = r5(end); tail.dur = r5(b - end); tail.srcIn = r5(s.srcIn + (end - a) * sp); tail.trans = { type: 'flash', dur: 0.2 }; out.push(tail);
      }
    } else if (b > end + 1e-6) {                                                    // 只保留后半
      const tail = clone(s); tail.srcIn = r5(s.srcIn + (end - a) * sp); tail.cut = r5(end); tail.dur = r5(b - end); out.push(tail);
    }                                                                               // 否则完全被覆盖：丢弃
  }
  const ns = clone(shot); ns.cut = r5(start); ns.dur = r5(end - start); if (!ns.trans) ns.trans = { type: 'flash', dur: 0.26 };
  out.push(ns); p.shots = out; normalize(p, Math.min(first0, start), grid); return true;
}

/** 在时间 t 处分割镜头；放不下（两侧都要 ≥ MIN_DUR）或会让首镜头整个落进前导时拒绝，而不是悄悄挪动切点 */
export function splitAt(p, id, t, grid) {
  const arr = sorted(p); const i = arr.findIndex((s) => s.id === id); if (i < 0) return false;
  const s = arr[i]; if (s.dur < MIN_DUR * 2 + 1e-6) return false;
  if (!(t >= s.cut + MIN_DUR - 1e-9 && t <= s.cut + s.dur - MIN_DUR + 1e-9)) return false;
  if (i === 0 && grid && t <= grid.t0 + MIN_DUR - 1e-9) return false;
  const first = r5(t - s.cut);
  const b = clone(s); b.id = newShotId(); b.cut = r5(t); b.dur = r5(s.dur - first); b.srcIn = r5(s.srcIn + first * (s.speed || 1)); b.trans = { type: 'flash', dur: 0.2 };
  s.dur = first; arr.splice(i + 1, 0, b); p.shots = arr; normalize(p, undefined, grid); return true;
}

/** 检查不变量；返回问题列表（空 = 健康）。grid 给出时还检查：首镜头越过第一拍、其余切点都在节拍上 */
export function check(p, grid, { beatTol = 0.002 } = {}) {
  const why = []; const a = sorted(p); const D = p.music.duration; if (!a.length) return why;
  for (let i = 1; i < a.length; i++) if (Math.abs(a[i].cut - (a[i - 1].cut + a[i - 1].dur)) > 1e-3) why.push(`gap@${i}`);
  const end = a[a.length - 1].cut + a[a.length - 1].dur; if (Math.abs(end - D) > 1e-3) why.push(`end ${end.toFixed(3)} != ${D}`);
  const fb = a.filter((s) => s.trans && s.trans.fromBlack).length; if (fb !== 1 || !(a[0].trans && a[0].trans.fromBlack)) why.push(`fromBlack x${fb}`);
  if (a.some((s) => !(s.dur >= MIN_DUR - 1e-6))) why.push('too short');
  if (new Set(a.map((s) => s.id)).size !== a.length) why.push('duplicate id');
  if (grid && a.length > 1 && a[0].cut + a[0].dur <= grid.t0 + MIN_DUR - 1e-9) why.push('first shot lies entirely in the lead');
  if (grid) for (let i = 1; i < a.length; i++) { const b = (a[i].cut - grid.t0) / grid.spb; if (Math.abs(b - Math.round(b)) * grid.spb > beatTol) why.push(`off-beat@${i} (${(Math.abs(b - Math.round(b)) * grid.spb * 1000).toFixed(1)}ms)`); }
  return why;
}
