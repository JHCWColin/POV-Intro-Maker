// 场景模型：把“工程(project)”编译为可按时间查询的镜头时间线
import { clamp, clamp01, lerp, ease, noise1, fbm1 } from './util.js';

export const TRANSITIONS = [
  { id: 'dissolve', n: 0, name: '叠化', dur: 0.30 },
  { id: 'flash', n: 1, name: '闪白光爆', dur: 0.26 },
  { id: 'whip', n: 2, name: '甩镜', dur: 0.30 },
  { id: 'zoom', n: 3, name: '穿越推拉', dur: 0.34 },
  { id: 'glitch', n: 4, name: '数码故障', dur: 0.26 },
  { id: 'ring', n: 5, name: '光环扩散', dur: 0.46 },
  { id: 'sweep', n: 6, name: '光剑斜扫', dur: 0.42 },
  { id: 'blinds', n: 7, name: '百叶窗', dur: 0.46 },
  { id: 'halftone', n: 8, name: '网点溶解', dur: 0.52 },
  { id: 'noise', n: 9, name: '流光溶解', dur: 0.56 },
  { id: 'split', n: 10, name: '分屏滑出', dur: 0.40 },
  { id: 'blur', n: 11, name: '模糊叠化', dur: 0.40 },
  { id: 'lineopen', n: 12, name: '光线开幕', dur: 0.60 },
  { id: 'spin', n: 13, name: '旋转甩入', dur: 0.40 },
];
export const TRANS_BY_ID = Object.fromEntries(TRANSITIONS.map((t) => [t.id, t]));

export const CAM_MOVES = [
  { id: 'push', name: '缓推' }, { id: 'pull', name: '缓拉' }, { id: 'panL', name: '左摇' }, { id: 'panR', name: '右摇' },
  { id: 'rise', name: '上升' }, { id: 'drift', name: '漂移' }, { id: 'hold', name: '固定' }, { id: 'punch', name: '节拍冲击' },
];

/** 镜头镜头运动：返回相机 {zoom, rot, pan:[x,y], pivot:[x,y]}，local = 镜头内部时间(秒)，len = 镜头长度 */
export function cameraAt(shot, local, len) {
  const c = shot.cam || {}; const u = clamp01(len > 0 ? local / len : 0); const e = ease.inOutSine(u);
  const amt = c.amount === undefined ? 1 : c.amount;
  let zoom = c.zoom || 1; let rot = 0; let px = 0; let py = 0;
  switch (c.move || 'push') {
    case 'push': zoom *= 1 + 0.10 * amt * u; break;
    case 'pull': zoom *= 1 + 0.10 * amt * (1 - u); break;
    case 'panL': zoom *= 1.08; px = lerp(0.03, -0.03, e) * amt; break;
    case 'panR': zoom *= 1.08; px = lerp(-0.03, 0.03, e) * amt; break;
    case 'rise': zoom *= 1.08; py = lerp(-0.03, 0.03, e) * amt; break;
    case 'drift': zoom *= 1.06 + 0.04 * u * amt; rot = Math.sin(u * 2.4) * 0.012 * amt; px = Math.sin(u * 1.7) * 0.015 * amt; break;
    case 'punch': zoom *= 1.04 + 0.06 * amt * (1 - u); break;
    default: break;
  }
  // 手持抖动（连续噪声）
  const sh = (c.shake === undefined ? 0.35 : c.shake);
  if (sh > 0) {
    const tt = local * 1.3 + (shot.seed || 0) * 17.7;
    px += fbm1(tt * 1.6, 1) * 0.0045 * sh; py += fbm1(tt * 1.6, 2) * 0.0045 * sh; rot += fbm1(tt * 1.1, 3) * 0.0042 * sh;
  }
  // 画面构图偏移：焦点 focus = [x, y] (0..1, 图像坐标，y 向下)；以焦点为轴放大
  const f = shot.focus || [0.5, 0.5];
  return { zoom, rot, pan: [px + (c.panX || 0), py + (c.panY || 0)], pivot: [f[0], 1 - f[1]] };
}

/** 构建场景。assets: { clips: Map(id → {id,path,info,...}) } */
export function buildScene(project, assets, opts = {}) {
  const fps = (opts.fps || project.render.fps || 60);
  const shots = []; let nextCut = 0;
  const duration = project.music.duration || 20;
  const list = project.shots || [];
  list.forEach((s, i) => {
    const clip = assets.clips.get(s.clipId);
    const cut = s.cut !== undefined ? s.cut : nextCut;
    const sh = {
      id: s.id, index: i, clipId: s.clipId, clip, cut, srcIn: s.srcIn || 0, speed: s.speed || 1, ramp: s.ramp || null,
      cam: s.cam || { move: 'push', amount: 1, shake: 0.35 }, focus: s.focus || [0.5, 0.5], trans: s.trans || null, seed: (i + 1) * 0.37,
      grade: s.grade || null, blend: s.blend !== false, label: s.label || '', info: s.info || null, card: s.card || 'auto',
    };
    shots.push(sh); nextCut = cut + (s.dur || 1);
  });
  shots.sort((a, b) => a.cut - b.cut);
  while (shots.length > 1 && shots[shots.length - 1].cut >= duration - 0.02) shots.pop();
  shots.forEach((q, k) => { q.index = k; });
  for (let i = 0; i < shots.length; i++) { shots[i].end = i + 1 < shots.length ? shots[i + 1].cut : duration; shots[i].len = shots[i].end - shots[i].cut; }
  // 转场窗口（以切点为中心）
  for (let i = 0; i < shots.length; i++) {
    const s = shots[i]; const tr = s.trans;
    if (tr && (i > 0 || tr.fromBlack)) {
      const d = Math.min(tr.dur || (TRANS_BY_ID[tr.type] ? TRANS_BY_ID[tr.type].dur : 0.3), (i > 0 ? Math.min(shots[i - 1].len, s.len) * 0.9 : s.len * 0.9));
      s.tw = { dur: d, start: s.cut - (i > 0 || tr.fromBlack ? d / 2 : 0), n: TRANS_BY_ID[tr.type] ? TRANS_BY_ID[tr.type].n : 0 };
      if (i === 0 && tr.fromBlack) s.tw.start = s.cut; // 首镜头从黑起：窗口起点=切点
    }
  }
  const scene = { fps, duration, shots, project };

  const srcTimeAt = (s, local) => {
    if (!s.ramp || !s.ramp.length) return s.srcIn + local * s.speed;
    // 分段线性速度积分
    const pts = s.ramp; let t = 0; let acc = 0; let sp = pts[0].s;
    if (local <= 0) return s.srcIn + local * pts[0].s;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i]; const b = pts[i + 1];
      const tEnd = b ? b.t : Infinity; const sEnd = b ? b.s : a.s;
      const seg = Math.min(local, tEnd) - Math.max(t, a.t);
      if (seg > 0) {
        const s0 = lerp(a.s, sEnd, (Math.max(t, a.t) - a.t) / Math.max(1e-6, (b ? b.t - a.t : 1)));
        const s1 = lerp(a.s, sEnd, (Math.min(local, tEnd) - a.t) / Math.max(1e-6, (b ? b.t - a.t : 1)));
        acc += seg * (s0 + s1) / 2; sp = s1;
      }
      t = Math.max(t, Math.min(local, tEnd)); if (local <= tEnd) break;
    }
    return s.srcIn + acc;
  };
  scene.srcTimeAt = srcTimeAt;
  scene.speedAt = (s, local) => {
    if (!s.ramp || !s.ramp.length) return s.speed;
    const pts = s.ramp; if (local <= pts[0].t) return pts[0].s;
    for (let i = 0; i < pts.length - 1; i++) { if (local <= pts[i + 1].t) return lerp(pts[i].s, pts[i + 1].s, (local - pts[i].t) / Math.max(1e-6, pts[i + 1].t - pts[i].t)); }
    return pts[pts.length - 1].s;
  };

  /** 查询时间 t 的画面状态：当前镜头 / 转场双镜头 */
  scene.stateAt = (t) => {
    if (!shots.length) return { A: null, B: null, trans: null };
    // 首镜头从黑起：窗口开始前为纯黑
    if (shots[0].trans && shots[0].trans.fromBlack && shots[0].tw && t < shots[0].tw.start) return { A: null, B: null, trans: null };
    // 转场窗口
    for (let i = 0; i < shots.length; i++) {
      const s = shots[i];
      if (s.tw && t >= s.tw.start && t < s.tw.start + s.tw.dur) {
        const p = (t - s.tw.start) / s.tw.dur;
        return { A: i > 0 ? mk(shots[i - 1], t) : null, B: mk(s, t), trans: { type: s.trans.type, n: s.tw.n, p, dir: s.trans.dir || [1, 0], center: s.trans.center || [0, 0], seed: s.trans.seed || (i * 0.31 + 0.2), power: s.trans.power === undefined ? 1 : s.trans.power, shot: s } };
      }
    }
    let k = 0; for (let i = 0; i < shots.length; i++) if (shots[i].cut <= t) k = i;
    return { A: mk(shots[k], t), B: null, trans: null };
  };
  function mk(s, t) {
    const local = t - s.cut; const speed = scene.speedAt(s, local);
    return { shot: s, local, srcTime: Math.max(0, srcTimeAt(s, local)), speed, cam: cameraAt(s, Math.max(0, local), s.len) };
  }
  /** 本帧需要的解码请求 */
  scene.requestsAt = (t) => {
    const st = scene.stateAt(t); const out = [];
    for (const e of [st.A, st.B]) {
      if (!e || !e.shot.clip) continue;
      out.push({ key: e.shot.id, clip: e.shot.clip, srcTime: e.srcTime, speed: e.speed, blend: e.shot.blend && e.speed < 0.97 });
    }
    return out;
  };
  /** 近期将用到的镜头（用于预热） */
  scene.upcoming = (t, ahead = 1.2) => {
    const out = [];
    for (const s of shots) {
      const start = s.tw ? s.tw.start : s.cut;
      if (start > t && start < t + ahead && s.clip) {
        const local = start - s.cut; out.push({ key: s.id, clip: s.clip, srcTime: Math.max(0, srcTimeAt(s, local)), speed: s.speed });
      }
    }
    return out;
  };
  return scene;
}

/** 默认的节拍吸附镜头规划（按节拍栅格生成镜头长度与转场） */
export function planShots(project, clips, grid, opts = {}) {
  const dur = project.music.duration; const spb = grid.spb; const bars = Math.max(2, Math.floor((dur - grid.t0) / grid.barDur));
  const out = []; if (!clips.length) return out;
  // 节奏型：以“拍”为单位的镜头长度序列，随进程加速
  const pattern = opts.pattern || [8, 4, 4, 2, 2, 2, 2, 4, 4, 2, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1, 1];
  let beat = 0; let ci = 0; const totalBeats = bars * grid.bpbar; const types = ['flash', 'whip', 'zoom', 'glitch', 'ring', 'sweep', 'blinds', 'halftone', 'noise', 'split', 'blur', 'spin'];
  let pi = 0;
  while (beat < totalBeats - 0.01) {
    const len = Math.min(pattern[Math.min(pi, pattern.length - 1)] || 2, totalBeats - beat); pi++;
    const clip = clips[ci % clips.length]; ci++;
    const cut = beat === 0 ? Math.max(0, grid.t0 - 0.0) : grid.beatTime(beat);
    const span = clip.info.duration;
    out.push({
      id: 'shot_' + out.length, clipId: clip.id, cut: out.length === 0 ? 0 : cut, dur: len * spb, srcIn: Math.max(0, Math.min(span - len * spb - 0.1, span * 0.3)), speed: 1,
      cam: { move: ['push', 'pull', 'panL', 'panR', 'rise', 'drift'][out.length % 6], amount: 1, shake: 0.35 }, focus: [0.5, 0.5],
      trans: out.length === 0 ? { type: 'lineopen', dur: 0.6, fromBlack: true } : { type: types[(out.length - 1) % types.length], dur: len <= 1 ? 0.2 : 0.3 },
    });
    beat += len;
  }
  return out;
}
