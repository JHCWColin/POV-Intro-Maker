// 「智能选段」：估计画面中“前景(公交)”占屏比例，找出公交占屏最大的片段。
// 纯 JS、无 DOM 依赖，应用内与命令行工具共用。
// 原理：固定机位/小幅晃动的 POV 素材里，背景在时间轴上的中位数近似“空街景”；与之差异大的像素 ≈ 运动的车辆。

/** sample: { w, h, count, data(Uint8Array RGB24, 逐帧排列) }，fps: 取样帧率 */
export function foregroundSeries(sample, fps = 4, opts = {}) {
  const { w, h, count, data } = sample; const n = w * h; const thr = opts.threshold || 34;
  const med = new Uint8Array(n * 3); const tmp = new Uint8Array(count);
  for (let p = 0; p < n * 3; p++) { for (let f = 0; f < count; f++) tmp[f] = data[f * n * 3 + p]; tmp.sort(); med[p] = tmp[count >> 1]; }
  const frac = new Float32Array(count); const cx = new Float32Array(count); const cy = new Float32Array(count); const edge = new Float32Array(count);
  const mask = new Uint8Array(n);
  for (let f = 0; f < count; f++) {
    const o = f * n * 3; let c = 0; let sx = 0; let sy = 0; let ed = 0;
    for (let i = 0; i < n; i++) {
      const j = i * 3; const d = Math.max(Math.abs(data[o + j] - med[j]), Math.abs(data[o + j + 1] - med[j + 1]), Math.abs(data[o + j + 2] - med[j + 2]));
      mask[i] = d > thr ? 1 : 0;
    }
    // 3x3 多数滤波：去除孤立噪点
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x; if (!mask[i]) continue;
        const nb = mask[i - 1] + mask[i + 1] + mask[i - w] + mask[i + w] + mask[i - w - 1] + mask[i - w + 1] + mask[i + w - 1] + mask[i + w + 1];
        if (nb >= 4) { c++; sx += x; sy += y; if (x < 3 || x > w - 4) ed++; }
      }
    }
    frac[f] = c / n; cx[f] = c ? sx / c / w : 0.5; cy[f] = c ? sy / c / h : 0.5; edge[f] = c ? ed / c : 0;
  }
  return { fps, frac, cx, cy, edge, count };
}

/** 在 [from, to] 秒内寻找长度为 len 秒、平均前景占比最高的窗口 */
export function bestWindow(series, len, { from = 0, to = Infinity, edgePenalty = 0.35, step = 0.25 } = {}) {
  const { fps, frac, cx, cy, edge, count } = series; const dur = count / fps; const hi = Math.min(to, dur) - len;
  let best = null;
  for (let s = Math.max(0, from); s <= hi + 1e-6; s += step) {
    const a = Math.floor(s * fps); const b = Math.min(count, Math.ceil((s + len) * fps)); if (b - a < 1) continue;
    let m = 0; let pk = 0; let e = 0; let x = 0; let y = 0; let wsum = 0;
    for (let i = a; i < b; i++) { m += frac[i]; pk = Math.max(pk, frac[i]); e += edge[i]; x += cx[i] * frac[i]; y += cy[i] * frac[i]; wsum += frac[i]; }
    m /= (b - a); e /= (b - a);
    const score = m * (1 - edgePenalty * e) + 0.15 * pk;
    if (!best || score > best.score) best = { start: s, score, mean: m, peak: pk, focus: [wsum ? x / wsum : 0.5, wsum ? y / wsum : 0.5] };
  }
  return best;
}
