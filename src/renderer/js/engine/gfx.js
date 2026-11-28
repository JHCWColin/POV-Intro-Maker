// 2D 图形层：文字排版 / 图形 / 装饰（全部以“设计单位”绘制：高度恒为 1080）
import { clamp01, lerp, hash1, mulberry32 } from './util.js';

export class Gfx {
  constructor(W, H) {
    this.canvas = document.createElement('canvas');
    this.ctx = this.canvas.getContext('2d', { alpha: true, desynchronized: false });
    this.layers = new Map();
    this.resize(W, H);
  }
  resize(W, H) { this.W = W; this.H = H; this.u = H / 1080; this.canvas.width = W; this.canvas.height = H; this.layers.clear(); }
  begin() {
    const c = this.ctx; c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, this.W, this.H); c.save(); c.scale(this.u, this.u);
    c.globalAlpha = 1; c.globalCompositeOperation = 'source-over'; c.textBaseline = 'alphabetic'; c.lineJoin = 'round'; c.lineCap = 'round';
    return c;
  }
  end() { this.ctx.restore(); }

  // ---------- 离屏层（用于渐变文字 / 扫光 / 遮罩） ----------
  layer(key, w, h) {
    let L = this.layers.get(key);
    const pw = Math.ceil(w * this.u), ph = Math.ceil(h * this.u);
    if (!L || L.canvas.width !== pw || L.canvas.height !== ph) {
      const canvas = document.createElement('canvas'); canvas.width = pw; canvas.height = ph;
      L = { canvas, ctx: canvas.getContext('2d', { alpha: true }), w, h }; this.layers.set(key, L);
    }
    const c = L.ctx; c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, L.canvas.width, L.canvas.height); c.scale(this.u, this.u);
    c.globalAlpha = 1; c.globalCompositeOperation = 'source-over'; c.textBaseline = 'alphabetic'; c.lineJoin = 'round'; c.lineCap = 'round';
    return L;
  }
  drawLayer(L, x, y, { alpha = 1, scale = 1, rot = 0, ox = 0, oy = 0, blend = 'source-over', sx, sy } = {}) {
    const c = this.ctx; c.save(); c.globalAlpha *= alpha; c.globalCompositeOperation = blend; c.translate(x, y); if (rot) c.rotate(rot);
    c.scale(sx === undefined ? scale : sx, sy === undefined ? scale : sy); c.drawImage(L.canvas, -ox, -oy, L.w, L.h); c.restore();
  }

  // ---------- 文字 ----------
  fontStr(o) { return `${o.italic ? 'italic ' : ''}${o.weight || 400} ${o.size || 32}px "${o.family || 'Noto Sans SC'}", "Noto Sans JP", "Microsoft YaHei UI", sans-serif`; }
  measure(str, o, ctx) {
    const c = ctx || this.ctx; c.save(); c.font = this.fontStr(o); c.letterSpacing = (o.tracking || 0) + 'px';
    const w = c.measureText(str).width - (o.tracking || 0); c.restore(); return w;
  }
  /** 单行文字。fill 可为颜色或 CanvasGradient */
  text(str, x, y, o = {}, ctx) {
    const c = ctx || this.ctx; if (!str) return 0;
    c.save(); c.font = this.fontStr(o); c.letterSpacing = (o.tracking || 0) + 'px'; c.textBaseline = o.baseline || 'alphabetic'; c.textAlign = 'left';
    const w = c.measureText(str).width - (o.tracking || 0);
    let x0 = x; if (o.align === 'center') x0 = x - w / 2; else if (o.align === 'right') x0 = x - w;
    c.translate(x, y); if (o.rot) c.rotate(o.rot);
    if (o.skew) c.transform(1, 0, -o.skew, 1, 0, 0);
    c.scale(o.sx === undefined ? (o.scale || 1) : o.sx, o.sy === undefined ? (o.scale || 1) : o.sy);
    c.translate(-x, -y);
    c.globalAlpha *= (o.alpha === undefined ? 1 : o.alpha);
    if (o.shadow) { c.shadowColor = o.shadow.c; c.shadowBlur = o.shadow.b * this.u; c.shadowOffsetX = (o.shadow.x || 0) * this.u; c.shadowOffsetY = (o.shadow.y || 0) * this.u; }
    if (o.stroke) { c.lineWidth = o.strokeW || 2; c.strokeStyle = o.stroke; c.strokeText(str, x0, y); }
    if (o.fill !== null && o.fill !== undefined || !o.stroke) { c.fillStyle = o.fill === undefined ? '#fff' : o.fill; if (o.fill !== null) c.fillText(str, x0, y); }
    c.restore(); return w;
  }
  /** 逐字排版：返回每个字的左边界与宽度（相对于起点），用于逐字入场动画 */
  glyphs(str, o) {
    const c = this.ctx; c.save(); c.font = this.fontStr(o); c.letterSpacing = '0px';
    const out = []; const tr = o.tracking || 0; let x = 0;
    const chars = Array.from(str);
    for (let i = 0; i < chars.length; i++) { const w = c.measureText(chars[i]).width; out.push({ ch: chars[i], x, w }); x += w + tr; }
    c.restore(); return { list: out, width: x - tr };
  }
  glyph(ch, x, y, o, ctx) { return this.text(ch, x, y, { ...o, align: 'left', tracking: 0 }, ctx); }

  lin(x0, y0, x1, y1, stops, ctx) { const g = (ctx || this.ctx).createLinearGradient(x0, y0, x1, y1); for (const [p, col] of stops) g.addColorStop(clamp01(p), col); return g; }
  rad(x, y, r0, r1, stops, ctx) { const g = (ctx || this.ctx).createRadialGradient(x, y, r0, x, y, r1); for (const [p, col] of stops) g.addColorStop(clamp01(p), col); return g; }

  // ---------- 形状 ----------
  rr(x, y, w, h, r, ctx) {
    const c = ctx || this.ctx; r = Math.max(0, Math.min(r, w / 2, h / 2));
    c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
  }
  fillRR(x, y, w, h, r, fill, ctx) { const c = ctx || this.ctx; this.rr(x, y, w, h, r, c); c.fillStyle = fill; c.fill(); }
  strokeRR(x, y, w, h, r, stroke, lw = 2, ctx) { const c = ctx || this.ctx; this.rr(x, y, w, h, r, c); c.strokeStyle = stroke; c.lineWidth = lw; c.stroke(); }
  line(x1, y1, x2, y2, color, lw = 2, ctx) { const c = ctx || this.ctx; c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.strokeStyle = color; c.lineWidth = lw; c.stroke(); }
  circle(x, y, r, fill, ctx) { const c = ctx || this.ctx; c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fillStyle = fill; c.fill(); }
  ring(x, y, r, color, lw = 2, a0 = 0, a1 = Math.PI * 2, ctx) { const c = ctx || this.ctx; c.beginPath(); c.arc(x, y, r, a0, a1); c.strokeStyle = color; c.lineWidth = lw; c.stroke(); }

  /** 取景框角标 */
  brackets(x, y, w, h, len, color, lw = 3, prog = 1) {
    const c = this.ctx; c.save(); c.strokeStyle = color; c.lineWidth = lw; c.lineCap = 'square'; const l = len * prog;
    c.beginPath();
    c.moveTo(x, y + l); c.lineTo(x, y); c.lineTo(x + l, y);
    c.moveTo(x + w - l, y); c.lineTo(x + w, y); c.lineTo(x + w, y + l);
    c.moveTo(x + w, y + h - l); c.lineTo(x + w, y + h); c.lineTo(x + w - l, y + h);
    c.moveTo(x + l, y + h); c.lineTo(x, y + h); c.lineTo(x, y + h - l);
    c.stroke(); c.restore();
  }

  /** 四芒星 */
  star4(x, y, r, color, rot = 0, pinch = 0.18) {
    const c = this.ctx; c.save(); c.translate(x, y); c.rotate(rot); c.beginPath();
    for (let i = 0; i < 8; i++) { const a = (i * Math.PI) / 4; const rr = i % 2 === 0 ? r : r * pinch; c.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); }
    c.closePath(); c.fillStyle = color; c.fill(); c.restore();
  }

  /** 侧视公交图标（简洁线性风格），s = 宽度 */
  busIcon(x, y, s, color, { wheelRot = 0, fill = null, lw = 3 } = {}) {
    const c = this.ctx; const h = s * 0.46; c.save(); c.translate(x, y); c.strokeStyle = color; c.lineWidth = lw; c.lineJoin = 'round';
    this.rr(0, 0, s, h * 0.86, s * 0.07, c); if (fill) { c.fillStyle = fill; c.fill(); } c.stroke();
    const wy = h * 0.14, wh = h * 0.36; const n = 4; const gap = s * 0.035; const ww = (s * 0.84 - gap * (n - 1)) / n;
    for (let i = 0; i < n; i++) { this.rr(s * 0.08 + i * (ww + gap), wy, ww, wh, s * 0.02, c); c.stroke(); }
    c.beginPath(); c.moveTo(0, h * 0.62); c.lineTo(s, h * 0.62); c.stroke();
    for (const wx of [s * 0.22, s * 0.74]) {
      c.beginPath(); c.arc(wx, h * 0.86, s * 0.075, 0, Math.PI * 2); c.fillStyle = '#0b1b2e'; c.fill(); c.stroke();
      c.save(); c.translate(wx, h * 0.86); c.rotate(wheelRot); c.beginPath(); c.moveTo(-s * 0.04, 0); c.lineTo(s * 0.04, 0); c.moveTo(0, -s * 0.04); c.lineTo(0, s * 0.04); c.lineWidth = lw * 0.6; c.stroke(); c.restore();
    }
    c.restore();
  }

  /** 蓬松云朵轮廓：由若干圆弧构成的 cumulus，平底；用作数字背后的“祥云”装饰 */
  cloudPath(cx, cy, w, h, seed = 1, ctx) {
    const c = ctx || this.ctx; const r = mulberry32(Math.floor(seed * 1000) + 11); const n = 6 + Math.floor(r() * 2);
    const circles = [];
    for (let i = 0; i < n; i++) {
      const fx = i / (n - 1); const bump = Math.sin(fx * Math.PI);
      const rad = h * (0.22 + 0.30 * bump * (0.7 + 0.5 * r())) ; const x = cx - w / 2 + fx * w; const y = cy + h * 0.5 - rad;
      circles.push([x, y, rad]);
    }
    c.beginPath();
    for (const [x, y, rad] of circles) { c.moveTo(x + rad, y); c.arc(x, y, rad, 0, Math.PI * 2); }
    // 平底
    c.rect(cx - w / 2 + circles[0][2] * 0.4, cy + h * 0.5 - h * 0.3, w - circles[0][2] * 0.8, h * 0.3);
  }
  cloud(cx, cy, w, h, { seed = 1, fill = '#fff', alpha = 1, stroke = null, lw = 2, ctx } = {}) {
    const c = ctx || this.ctx; c.save(); c.globalAlpha *= alpha; this.cloudPath(cx, cy, w, h, seed, c); c.fillStyle = fill; c.fill('nonzero');
    if (stroke) { c.strokeStyle = stroke; c.lineWidth = lw; c.stroke(); } c.restore();
  }

  /** 流动波浪线 */
  wave(x0, x1, y, amp, freq, phase, color, lw = 2, prog = 1) {
    const c = this.ctx; c.save(); c.beginPath(); const n = 60; const end = lerp(x0, x1, prog);
    for (let i = 0; i <= n; i++) { const x = lerp(x0, end, i / n); const yy = y + Math.sin((x - x0) * freq + phase) * amp; if (i === 0) c.moveTo(x, yy); else c.lineTo(x, yy); }
    c.strokeStyle = color; c.lineWidth = lw; c.stroke(); c.restore();
  }

  /** 虚线 */
  dashed(x1, y1, x2, y2, color, lw, dash, gap, offset = 0) {
    const c = this.ctx; c.save(); c.setLineDash([dash, gap]); c.lineDashOffset = offset; this.line(x1, y1, x2, y2, color, lw); c.restore();
  }
}
