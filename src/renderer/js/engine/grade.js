// 调色系统：参数模型、色彩风格预设（含深绿滤镜等）、自动校正统计、3D LUT
import { hexToRgb, clamp, lerp, deepMerge } from './util.js';

export const defaultAdjust = () => ({
  ev: 0, temp: 0, tint: 0, contrast: 0, saturation: 0, vibrance: 0, hue: 0,
  highlights: 0, shadows: 0, whites: 0, blacks: 0, fade: 0, sharpen: 0,
  lift: [0, 0, 0], gamma: [0, 0, 0], gain: [0, 0, 0],
  split: { shadow: '#3b6cff', highlight: '#ffd7a0', amount: 0, balance: 0 },
  filter: { color: '#1f7a4d', amount: 0, mode: 'tint' },
  haze: { color: '#d9efff', amount: 0 },
  bands: [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]],
  // 画面级（合成阶段）
  vignette: null, grain: null, bloom: null, aberration: null,
});

export const FILTER_MODES = [
  { id: 'tint', label: '染色（保亮度）', n: 5 },
  { id: 'softlight', label: '柔光', n: 0 },
  { id: 'multiply', label: '正片叠底', n: 1 },
  { id: 'screen', label: '滤色', n: 2 },
  { id: 'color', label: '颜色', n: 3 },
  { id: 'overlay', label: '叠加', n: 4 },
  { id: 'normal', label: '普通混合', n: 6 },
];

const P = (o) => deepMerge(defaultAdjust(), o);

/** 色彩风格库（覆盖浅色清透 / 深色滤镜 / 电影 / 暖调 / 冷调 / 单色 等常见需求） */
export const LOOKS = [
  { id: 'none', name: '原片', cat: '基础', p: P({}) },
  // —— 清透 / 天空 ——
  { id: 'sky', name: '浅蓝天空', cat: '清透', p: P({ ev: 0.08, temp: -0.10, tint: -0.03, contrast: 0.10, vibrance: 0.34, saturation: 0.08, shadows: 0.08, highlights: -0.10, fade: 0.04, sharpen: 0.12,
    split: { shadow: '#2f6cff', highlight: '#fff4e0', amount: 0.20, balance: 0.1 }, filter: { color: '#8fd3ff', amount: 0.12, mode: 'softlight' }, haze: { color: '#e4f4ff', amount: 0.02 },
    bands: [[0, 0, 0], [0, 0, 0], [0, 0, 0], [-0.03, 0, 0], [0.01, 0.1, 0], [0.01, 0.2, 0.05], [0, 0, 0], [0, 0, 0]] }) },
  { id: 'airy', name: '日系通透', cat: '清透', p: P({ ev: 0.26, temp: -0.06, contrast: -0.16, saturation: -0.08, vibrance: 0.22, shadows: 0.3, highlights: -0.12, fade: 0.34,
    haze: { color: '#f2f8ff', amount: 0.14 }, filter: { color: '#a9d8ff', amount: 0.10, mode: 'softlight' } }) },
  { id: 'mint', name: '薄荷海盐', cat: '清透', p: P({ ev: 0.12, temp: -0.18, tint: -0.22, contrast: -0.04, vibrance: 0.3, fade: 0.2,
    filter: { color: '#7fe5d2', amount: 0.20, mode: 'softlight' }, bands: [[0, 0, 0], [0, 0, 0], [0.02, 0, 0], [0.06, 0.1, 0], [0, 0.15, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]] }) },
  { id: 'fresh', name: '小清新', cat: '清透', p: P({ ev: 0.18, temp: 0.02, tint: -0.06, contrast: -0.08, vibrance: 0.35, saturation: 0.05, fade: 0.2, haze: { color: '#ffffff', amount: 0.08 } }) },
  // —— 深色滤镜 ——
  { id: 'deepgreen', name: '深绿滤镜', cat: '深色滤镜', p: P({ ev: 0.02, contrast: 0.16, saturation: -0.25, shadows: -0.04,
    filter: { color: '#0d5a34', amount: 0.82, mode: 'tint' }, split: { shadow: '#06301f', highlight: '#c8f0a8', amount: 0.22, balance: 0 } }) },
  { id: 'forest', name: '森林系', cat: '深色滤镜', p: P({ ev: -0.04, temp: 0.04, tint: -0.14, contrast: 0.08, vibrance: 0.28, shadows: 0.05,
    filter: { color: '#2f7d3b', amount: 0.30, mode: 'softlight' }, bands: [[0, 0, 0], [0, 0, 0], [0.05, 0.1, 0], [0.02, 0.25, 0], [0, 0, 0], [0, -0.1, 0], [0, 0, 0], [0, 0, 0]] }) },
  { id: 'deepblue', name: '深海蓝', cat: '深色滤镜', p: P({ ev: 0.02, contrast: 0.16, saturation: -0.15,
    filter: { color: '#0b3a85', amount: 0.70, mode: 'tint' }, split: { shadow: '#06285e', highlight: '#9fd8ff', amount: 0.28, balance: 0 } }) },
  { id: 'midnight', name: '午夜蓝紫', cat: '深色滤镜', p: P({ ev: -0.10, contrast: 0.20, saturation: -0.10,
    filter: { color: '#2b2f9e', amount: 0.62, mode: 'tint' }, split: { shadow: '#150a4d', highlight: '#9ab8ff', amount: 0.32, balance: 0 } }) },
  { id: 'wine', name: '酒红暗调', cat: '深色滤镜', p: P({ ev: 0.0, contrast: 0.20, saturation: -0.20,
    filter: { color: '#6a1030', amount: 0.60, mode: 'tint' }, split: { shadow: '#2a0614', highlight: '#ffcfb0', amount: 0.26, balance: 0 } }) },
  // —— 电影 ——
  { id: 'tealorange', name: '青橙电影', cat: '电影', p: P({ contrast: 0.16, saturation: 0.08, vibrance: 0.12,
    split: { shadow: '#1fa3b8', highlight: '#ffae66', amount: 0.55, balance: 0 }, shadows: 0.04 }) },
  { id: 'cinematic', name: '电影胶片', cat: '电影', p: P({ contrast: 0.20, saturation: -0.04, fade: 0.18, highlights: -0.14, shadows: 0.1,
    split: { shadow: '#27506f', highlight: '#efcfa0', amount: 0.38, balance: 0.05 } }) },
  { id: 'bleach', name: '漂白旁路', cat: '电影', p: P({ contrast: 0.30, saturation: -0.35, highlights: -0.05, shadows: -0.05, sharpen: 0.15 }) },
  { id: 'vintage', name: '复古胶片', cat: '电影', p: P({ ev: 0.04, temp: 0.2, tint: 0.04, contrast: -0.02, saturation: -0.16, fade: 0.40,
    split: { shadow: '#4a6f7c', highlight: '#f6dca8', amount: 0.40, balance: 0 } }) },
  // —— 暖调 ——
  { id: 'sunset', name: '落日暖橘', cat: '暖调', p: P({ ev: 0.04, temp: 0.36, tint: 0.05, contrast: 0.06, vibrance: 0.2,
    filter: { color: '#ff8a3d', amount: 0.24, mode: 'softlight' }, split: { shadow: '#5a2a58', highlight: '#ffcc88', amount: 0.3, balance: 0.1 } }) },
  { id: 'golden', name: '金色时刻', cat: '暖调', p: P({ ev: 0.08, temp: 0.28, contrast: 0.04, highlights: -0.1, vibrance: 0.22,
    split: { shadow: '#6b4a2a', highlight: '#ffd27a', amount: 0.34, balance: 0.1 } }) },
  { id: 'sakura', name: '樱粉', cat: '暖调', p: P({ ev: 0.16, temp: 0.06, tint: 0.14, contrast: -0.08, vibrance: 0.25, fade: 0.24,
    filter: { color: '#ffb3cf', amount: 0.26, mode: 'softlight' }, haze: { color: '#ffe8f0', amount: 0.08 } }) },
  { id: 'peach', name: '蜜桃', cat: '暖调', p: P({ ev: 0.12, temp: 0.2, tint: 0.06, contrast: -0.05, vibrance: 0.2, fade: 0.2,
    filter: { color: '#ffb48a', amount: 0.2, mode: 'softlight' } }) },
  // —— 冷调 / 赛博 ——
  { id: 'cyber', name: '赛博霓虹', cat: '冷调', p: P({ contrast: 0.22, saturation: 0.22, vibrance: 0.2, temp: -0.08,
    split: { shadow: '#5a2bff', highlight: '#00e0ff', amount: 0.62, balance: 0 } }) },
  { id: 'ice', name: '冰蓝', cat: '冷调', p: P({ ev: 0.08, temp: -0.36, saturation: -0.10, contrast: 0.04,
    filter: { color: '#bfe6ff', amount: 0.22, mode: 'softlight' }, haze: { color: '#e8f6ff', amount: 0.06 } }) },
  { id: 'violet', name: '紫罗兰', cat: '冷调', p: P({ temp: -0.1, tint: 0.2, contrast: 0.05, vibrance: 0.2, filter: { color: '#8a5cff', amount: 0.30, mode: 'softlight' } }) },
  // —— 单色 ——
  { id: 'noir', name: '黑白高反差', cat: '单色', p: P({ saturation: -1, contrast: 0.36, blacks: -0.1, whites: 0.1 }) },
  { id: 'mono_blue', name: '蓝调单色', cat: '单色', p: P({ saturation: -0.9, contrast: 0.1, filter: { color: '#4aa3ff', amount: 0.75, mode: 'tint' } }) },
  { id: 'sepia', name: '棕褐老照片', cat: '单色', p: P({ saturation: -0.8, contrast: 0.05, fade: 0.2, filter: { color: '#b8854e', amount: 0.8, mode: 'tint' } }) },
  // —— 质感 ——
  { id: 'hdr', name: '高动态质感', cat: '质感', p: P({ highlights: -0.35, shadows: 0.35, contrast: 0.14, vibrance: 0.34, saturation: 0.06, sharpen: 0.35 }) },
  { id: 'soft', name: '柔光朦胧', cat: '质感', p: P({ ev: 0.1, contrast: -0.2, fade: 0.2, haze: { color: '#fff6ee', amount: 0.16 }, bloom: 1.5 }) },
];
export const LOOK_CATS = ['基础', '清透', '深色滤镜', '电影', '暖调', '冷调', '单色', '质感'];
export const getLook = (id) => LOOKS.find((l) => l.id === id) || LOOKS[0];

/** 把预设向“无调色”按强度插值（k=0 原片，k=1 完整，k>1 加强） */
export function scaleAdjust(a, k) {
  const n = defaultAdjust(); const out = deepMerge(n, {});
  const sc = (v) => v * k;
  for (const key of ['ev', 'temp', 'tint', 'contrast', 'saturation', 'vibrance', 'hue', 'highlights', 'shadows', 'whites', 'blacks', 'fade', 'sharpen']) out[key] = sc(a[key] || 0);
  out.lift = a.lift.map(sc); out.gamma = a.gamma.map(sc); out.gain = a.gain.map(sc);
  out.split = { ...a.split, amount: clamp((a.split.amount || 0) * k, 0, 1) };
  out.filter = { ...a.filter, amount: clamp((a.filter.amount || 0) * k, 0, 1) };
  out.haze = { ...a.haze, amount: clamp((a.haze.amount || 0) * k, 0, 1) };
  out.bands = a.bands.map((b) => b.map(sc));
  out.vignette = a.vignette; out.grain = a.grain; out.bloom = a.bloom; out.aberration = a.aberration;
  return out;
}

/** 叠加：把用户微调(adjust)叠加到风格预设上 */
export function addAdjust(base, add) {
  const out = deepMerge(defaultAdjust(), base);
  for (const key of ['ev', 'temp', 'tint', 'contrast', 'saturation', 'vibrance', 'hue', 'highlights', 'shadows', 'whites', 'blacks', 'fade', 'sharpen']) out[key] = (out[key] || 0) + ((add && add[key]) || 0);
  if (add) {
    for (const w of ['lift', 'gamma', 'gain']) if (add[w]) out[w] = out[w].map((v, i) => v + (add[w][i] || 0));
    if (add.bands) out.bands = out.bands.map((b, i) => b.map((v, j) => v + ((add.bands[i] && add.bands[i][j]) || 0)));
    if (add.filter && add.filter.amount > 0.001) out.filter = { ...add.filter };
    if (add.split && add.split.amount > 0.001) out.split = { ...add.split };
    if (add.haze && add.haze.amount > 0.001) out.haze = { ...add.haze };
  }
  return out;
}

/** 解析最终调色（风格 × 强度 + 微调 + 自动校正） */
export function resolveGrade(grade, auto) {
  const g = grade || {};
  const look = getLook(g.look || 'none');
  let p = scaleAdjust(look.p, g.intensity === undefined ? 1 : g.intensity);
  p = addAdjust(p, g.adjust);
  if (auto) {
    p.ev += auto.ev || 0; p.temp += auto.temp || 0; p.tint += auto.tint || 0; p.contrast += auto.contrast || 0;
    p.shadows += auto.shadows || 0; p.highlights += auto.highlights || 0;
  }
  return p;
}

// ---------- 自动校正：统计 ----------
export function analyzeFrames(sample) {
  const { w, h, count, data } = sample; const n = w * h; const lum = [];
  let sr = 0, sg = 0, sb = 0, ss = 0, cnt = 0;
  for (let f = 0; f < count; f++) {
    const off = f * n * 3;
    for (let i = 0; i < n; i += 3) {
      const r = data[off + i * 3] / 255, g = data[off + i * 3 + 1] / 255, b = data[off + i * 3 + 2] / 255;
      const l = 0.2126 * r + 0.7152 * g + 0.0722 * b; lum.push(l);
      sr += r; sg += g; sb += b; cnt++;
      ss += Math.max(r, g, b) - Math.min(r, g, b);
    }
  }
  lum.sort((a, b) => a - b); const q = (p) => lum[Math.min(lum.length - 1, Math.floor(p * lum.length))] || 0;
  return { p05: q(0.05), p25: q(0.25), p50: q(0.5), p75: q(0.75), p95: q(0.95), mean: lum.reduce((a, b) => a + b, 0) / Math.max(1, lum.length),
    r: sr / cnt, g: sg / cnt, b: sb / cnt, sat: ss / cnt, frames: count };
}

/** 根据统计得出单镜头校正量；strength 0..1；target 为项目整体基准（统一镜头色调） */
export function autoCorrection(stats, target, strength = 1, opts = {}) {
  if (!stats) return null;
  const tgt = target || { p50: 0.46, r: 0.45, g: 0.47, b: 0.5, p05: 0.06, p95: 0.9 };
  const evRaw = Math.log2(clamp(tgt.p50, 0.15, 0.8) / Math.max(0.05, stats.p50)) * 0.6;
  const ev = clamp(evRaw, -0.7, 0.7) * strength;
  const rb = Math.log((stats.r + 1e-3) / (stats.b + 1e-3)); const rbT = Math.log((tgt.r + 1e-3) / (tgt.b + 1e-3));
  const temp = clamp((rbT - rb) * 0.55, -0.22, 0.22) * strength * (opts.wb === false ? 0 : 1);
  const gr = Math.log((stats.g + 1e-3) / ((stats.r + stats.b) / 2 + 1e-3)); const grT = Math.log((tgt.g + 1e-3) / ((tgt.r + tgt.b) / 2 + 1e-3));
  const tint = clamp((gr - grT) * 0.5, -0.12, 0.12) * strength * (opts.wb === false ? 0 : 1);
  const range = stats.p95 - stats.p05; const rangeT = (tgt.p95 || 0.9) - (tgt.p05 || 0.06);
  const contrast = clamp((rangeT - range) * 0.45, -0.12, 0.16) * strength;
  const highlights = stats.p95 > 0.97 ? -0.12 * strength : 0; const shadows = stats.p05 < 0.03 ? 0.1 * strength : 0;
  return { ev, temp, tint, contrast, highlights, shadows };
}
export function averageStats(list) {
  const l = list.filter(Boolean); if (!l.length) return null; const avg = (k) => l.reduce((a, s) => a + s[k], 0) / l.length;
  return { p05: avg('p05'), p25: avg('p25'), p50: avg('p50'), p75: avg('p75'), p95: avg('p95'), r: avg('r'), g: avg('g'), b: avg('b'), mean: avg('mean'), sat: avg('sat') };
}

// ---------- LUT (.cube) ----------
export function parseCube(text) {
  let size = 0; const vals = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim(); if (!line || line[0] === '#') continue;
    if (/^LUT_3D_SIZE/i.test(line)) { size = parseInt(line.split(/\s+/)[1], 10); continue; }
    if (/^(TITLE|DOMAIN_MIN|DOMAIN_MAX|LUT_1D_SIZE)/i.test(line)) continue;
    const p = line.split(/\s+/).map(Number); if (p.length >= 3 && p.every((x) => Number.isFinite(x))) vals.push(p[0], p[1], p[2]);
  }
  if (!size || vals.length < size * size * size * 3) throw new Error('无效的 .cube 文件（仅支持 3D LUT）');
  const data = new Uint8Array(size * size * size * 4);
  for (let i = 0; i < size * size * size; i++) {
    data[i * 4] = clamp(vals[i * 3], 0, 1) * 255; data[i * 4 + 1] = clamp(vals[i * 3 + 1], 0, 1) * 255; data[i * 4 + 2] = clamp(vals[i * 3 + 2], 0, 1) * 255; data[i * 4 + 3] = 255;
  }
  return { size, data };
}
export function createLutTexture(gl, lut) {
  const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_3D, t);
  gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, lut.size, lut.size, lut.size, 0, gl.RGBA, gl.UNSIGNED_BYTE, lut.data);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
  return t;
}

// ---------- 上传到着色器 ----------
function wbMul(temp, tint) {
  let r = 1 + 0.42 * temp - 0.10 * tint * 0 + 0.06 * tint; let g = 1 - 0.30 * tint; let b = 1 - 0.42 * temp + 0.06 * tint;
  const l = 0.2126 * r + 0.7152 * g + 0.0722 * b; return [r / l, g / l, b / l];
}
const FILTER_N = Object.fromEntries(FILTER_MODES.map((m) => [m.id, m.n]));
export function setGradeUniforms(p, g, lutTex, lutInfo) {
  p.f('uEV', g.ev); p.v3('uWB', wbMul(g.temp, g.tint)); p.f('uContrast', g.contrast); p.f('uSat', g.saturation); p.f('uVib', g.vibrance);
  p.f('uHue', (g.hue * Math.PI) / 180); p.f('uHi', g.highlights); p.f('uSh', g.shadows); p.f('uWh', g.whites); p.f('uBl', g.blacks); p.f('uFade', g.fade); p.f('uSharp', g.sharpen);
  p.v3('uLift', g.lift); p.v3('uGammaC', g.gamma); p.v3('uGain', g.gain);
  p.v3('uSplitS', hexToRgb(g.split.shadow)); p.v3('uSplitH', hexToRgb(g.split.highlight)); p.f('uSplitAmt', g.split.amount); p.f('uSplitBal', g.split.balance);
  p.v3('uFilt', hexToRgb(g.filter.color)); p.f('uFiltAmt', g.filter.amount); p.i('uFiltMode', FILTER_N[g.filter.mode] ?? 5);
  p.v3('uHazeCol', hexToRgb(g.haze.color)); p.f('uHazeAmt', g.haze.amount);
  const flat = new Float32Array(32); let any = 0;
  g.bands.forEach((b, i) => { flat[i * 4] = b[0]; flat[i * 4 + 1] = b[1]; flat[i * 4 + 2] = b[2]; if (b[0] || b[1] || b[2]) any = 1; });
  p.i('uUseBands', any); p.v4a('uBand', flat);
  const gl = p.gl;
  if (lutTex && lutInfo) { p.i('uHasLut', 1); p.f('uLutAmt', lutInfo.amount); p.f('uLutSize', lutInfo.size); gl.activeTexture(gl.TEXTURE7); gl.bindTexture(gl.TEXTURE_3D, lutTex); p.i('uLut', 7); }
  else { p.i('uHasLut', 0); gl.activeTexture(gl.TEXTURE7); gl.bindTexture(gl.TEXTURE_3D, null); p.i('uLut', 7); }
}
