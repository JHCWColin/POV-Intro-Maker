// 数学 / 缓动 / 噪声 / 颜色 小工具（全部为纯函数，保证渲染结果只由时间决定）
export const clamp = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
export const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
export const lerp = (a, b, t) => a + (b - a) * t;
export const invLerp = (a, b, v) => (b === a ? 0 : (v - a) / (b - a));
export const remap = (v, a, b, c, d) => lerp(c, d, clamp01(invLerp(a, b, v)));
export const smoothstep = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const smootherstep = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * t * (t * (t * 6 - 15) + 10); };
export const fract = (x) => x - Math.floor(x);
export const mix = lerp;
export const TAU = Math.PI * 2;

// ---- 缓动 ----
export const ease = {
  linear: (t) => t,
  inQuad: (t) => t * t,
  outQuad: (t) => 1 - (1 - t) * (1 - t),
  inOutQuad: (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2),
  inCubic: (t) => t * t * t,
  outCubic: (t) => 1 - Math.pow(1 - t, 3),
  inOutCubic: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  outQuart: (t) => 1 - Math.pow(1 - t, 4),
  inOutQuart: (t) => (t < 0.5 ? 8 * t * t * t * t : 1 - Math.pow(-2 * t + 2, 4) / 2),
  outQuint: (t) => 1 - Math.pow(1 - t, 5),
  outExpo: (t) => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t)),
  inExpo: (t) => (t <= 0 ? 0 : Math.pow(2, 10 * t - 10)),
  inOutExpo: (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t < 0.5 ? Math.pow(2, 20 * t - 10) / 2 : (2 - Math.pow(2, -20 * t + 10)) / 2),
  outBack: (t, s = 1.70158) => 1 + (s + 1) * Math.pow(t - 1, 3) + s * Math.pow(t - 1, 2),
  inBack: (t, s = 1.70158) => (s + 1) * t * t * t - s * t * t,
  outElastic: (t, p = 0.4) => (t <= 0 ? 0 : t >= 1 ? 1 : Math.pow(2, -10 * t) * Math.sin(((t - p / 4) * TAU) / p) + 1),
  outCirc: (t) => Math.sqrt(1 - Math.pow(t - 1, 2)),
  inOutSine: (t) => -(Math.cos(Math.PI * t) - 1) / 2,
  outSine: (t) => Math.sin((t * Math.PI) / 2),
};
/** 带 clamp 的区间动画：t 在 [t0, t0+dur] 内由 0→1，并经过缓动 */
export const anim = (t, t0, dur, fn = ease.outCubic) => fn(clamp01((t - t0) / dur));
/** 钟形包络：在 [a,b] 内先升后降 */
export const bell = (t, a, b) => { const x = clamp01((t - a) / (b - a)); return Math.sin(x * Math.PI); };
/** 指数衰减脉冲：在 t0 瞬间到 1，随后衰减 */
export const pulse = (t, t0, decay = 6) => (t < t0 ? 0 : Math.exp(-(t - t0) * decay));
/** 带阻尼的弹簧响应 0→1 */
export const spring = (t, t0, k = 9, d = 0.55) => {
  const x = t - t0; if (x <= 0) return 0;
  return 1 - Math.exp(-d * k * x * 0.5) * Math.cos(k * x * Math.sqrt(Math.max(0, 1 - d * d * 0.25)));
};

// ---- 伪随机 / 噪声 ----
export function hash1(n) { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123; return s - Math.floor(s); }
export function hash2(x, y) { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123; return s - Math.floor(s); }
export function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** 1D 值噪声（平滑），范围 -1..1 */
export function noise1(x, seed = 0) {
  const i = Math.floor(x); const f = x - i; const u = f * f * (3 - 2 * f);
  return lerp(hash1(i + seed * 17.13) * 2 - 1, hash1(i + 1 + seed * 17.13) * 2 - 1, u);
}
export function fbm1(x, seed = 0, oct = 3) {
  let a = 0.5; let s = 0; let f = 1;
  for (let i = 0; i < oct; i++) { s += a * noise1(x * f, seed + i * 3.1); a *= 0.5; f *= 2.03; }
  return s;
}

// ---- 颜色 ----
export function hexToRgb(hex) {
  let h = String(hex || '#ffffff').replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const n = parseInt(h, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}
export function rgbToHex([r, g, b]) {
  const c = (v) => Math.round(clamp01(v) * 255).toString(16).padStart(2, '0');
  return '#' + c(r) + c(g) + c(b);
}
export function rgbToHsl([r, g, b]) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b); let h = 0, s = 0; const l = (mx + mn) / 2;
  if (mx !== mn) {
    const d = mx - mn; s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    if (mx === r) h = (g - b) / d + (g < b ? 6 : 0); else if (mx === g) h = (b - r) / d + 2; else h = (r - g) / d + 4;
    h /= 6;
  }
  return [h, s, l];
}
export function hslToRgb([h, s, l]) {
  if (s === 0) return [l, l, l];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s; const p = 2 * l - q;
  const f = (t) => { if (t < 0) t += 1; if (t > 1) t -= 1; if (t < 1 / 6) return p + (q - p) * 6 * t; if (t < 1 / 2) return q; if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6; return p; };
  return [f(h + 1 / 3), f(h), f(h - 1 / 3)];
}
/** 由主题色派生配色：亮、深、淡 */
export function derivePalette(accentHex) {
  const rgb = hexToRgb(accentHex); const [h, s, l] = rgbToHsl(rgb);
  const mk = (hh, ss, ll) => rgbToHex(hslToRgb([((hh % 1) + 1) % 1, clamp01(ss), clamp01(ll)]));
  return {
    accent: accentHex,
    light: mk(h, s * 0.75, Math.min(0.95, l + 0.22)),
    pale: mk(h, s * 0.5, 0.94),
    deep: mk(h, Math.min(1, s * 1.1), Math.max(0.12, l * 0.32)),
    mid: mk(h, s, l * 0.7),
    glow: mk(h, Math.min(1, s * 1.2), Math.min(0.8, l + 0.08)),
    warm: mk(h + 0.5, 0.35, 0.92),
  };
}
export const rgba = (hex, a = 1) => { const [r, g, b] = hexToRgb(hex); return `rgba(${Math.round(r * 255)},${Math.round(g * 255)},${Math.round(b * 255)},${a})`; };

export function deepMerge(base, over) {
  if (over === undefined || over === null) return base;
  if (typeof base !== 'object' || base === null || Array.isArray(base)) return over;
  const out = { ...base };
  for (const k of Object.keys(over)) out[k] = (typeof over[k] === 'object' && over[k] !== null && !Array.isArray(over[k]) && typeof base[k] === 'object') ? deepMerge(base[k], over[k]) : over[k];
  return out;
}
export const uid = (p = 'id') => p + '_' + Math.random().toString(36).slice(2, 9);
export const fmtTime = (s, fps = 60) => {
  s = Math.max(0, s); const m = Math.floor(s / 60); const sec = Math.floor(s % 60); const f = Math.floor((s - Math.floor(s)) * fps);
  return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}:${String(f).padStart(2, '0')}`;
};
