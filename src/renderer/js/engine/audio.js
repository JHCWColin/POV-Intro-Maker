// 音频分析：节拍 / BPM / 强拍 / 频段能量 / 波形，以及 LRC 歌词解析
import { clamp } from './util.js';

function fftInPlace(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len; const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = i + k + len / 2;
        const xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
        const ncr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = ncr;
      }
    }
  }
}

/** 节拍网格：由 BPM 与任一强拍时间生成 */
export class BeatGrid {
  constructor({ bpm = 120, t0 = 0, beatsPerBar = 4 } = {}) { this.set(bpm, t0, beatsPerBar); }
  set(bpm, t0, beatsPerBar = 4) { this.bpm = bpm; this.spb = 60 / bpm; this.t0 = t0; this.bpbar = beatsPerBar; this.barDur = this.spb * beatsPerBar; }
  /** 第 n 拍（n 可为小数，0 = t0 所在的强拍） */
  beatTime(n) { return this.t0 + n * this.spb; }
  /** 第 b 小节第 k 拍（从 1 开始计数，bar 1 beat 1 = t0） */
  at(bar, beat = 1, sub = 0) { return this.t0 + ((bar - 1) * this.bpbar + (beat - 1) + sub) * this.spb; }
  beatAt(t) { return (t - this.t0) / this.spb; }
  barAt(t) { return Math.floor(this.beatAt(t) / this.bpbar) + 1; }
  /** 当前拍内相位 0..1 */
  phase(t) { const b = this.beatAt(t); return b - Math.floor(b); }
  /** 以拍为单位的吸附 */
  snap(t, div = 1) { const b = this.beatAt(t) * div; return this.beatTime(Math.round(b) / div); }
  /** 踩点包络：拍点处 = 1，随后指数衰减 */
  kick(t, decay = 5) { if (t < this.t0 - this.spb) return 0; const ph = this.phase(t); return Math.exp(-ph * decay); }
  /** 强拍包络 */
  downbeat(t, decay = 3) { if (t < this.t0) return 0; const b = this.beatAt(t); const ph = (b / this.bpbar) - Math.floor(b / this.bpbar); return Math.exp(-ph * this.bpbar * decay * 0.5); }
  toJSON() { return { bpm: this.bpm, t0: this.t0, beatsPerBar: this.bpbar }; }
}

/** 频段特征（等间隔采样），用于音频响应式视觉 */
export class AudioFeatures {
  constructor(rate, bass, mid, high, rms) { this.rate = rate; this.bass = bass; this.mid = mid; this.high = high; this.rms = rms; }
  _s(arr, t) {
    const x = clamp(t * this.rate, 0, arr.length - 1.001); const i = Math.floor(x); const f = x - i;
    return arr[i] * (1 - f) + arr[i + 1] * f;
  }
  get(t) { return { bass: this._s(this.bass, t), mid: this._s(this.mid, t), high: this._s(this.high, t), rms: this._s(this.rms, t) }; }
}

/**
 * 时间域精修：用 ~1ms 对数能量包络量出拍点附近真实的“起音”时刻，再用稳健回归拟合 BPM 与首拍。
 * 只用「最强的那批起音」（鼓点 / 重音）拟合：弱起音（拟声词、镲片、幽灵音）会把网格拉偏。
 * 两遍：第一遍 ±45ms 粗收敛，第二遍 ±22ms 精修。
 */
export function refineGrid(pcm, sr, bpm, t0, { from = 0, to = 40 } = {}) {
  const hop = Math.max(1, Math.round(sr / 1000)); const win = hop * 3; const n = Math.floor(pcm.length / hop) - 4;
  if (n < 200) return { bpm, t0, used: 0 };
  const env = new Float32Array(n);
  for (let j = 0; j < n; j++) { let e = 0; const a = j * hop; for (let i = 0; i < win; i++) { const v = pcm[a + i] || 0; e += v * v; } env[j] = Math.log(1e-9 + e / win); }
  const rise = new Float32Array(n); for (let j = 1; j < n; j++) rise[j] = env[j] - env[j - 1];
  const jr = sr / hop;                                    // 每秒包络点数（hop 取整后并非恰好 1000）
  const tOf = (j) => (j * hop + win) / sr;                // 窗口右缘 ≈ 起音时刻

  const pass = (bpm0, t00, half, quant, minV) => {
    const spb = 60 / bpm0; const pts = [];
    for (let k = Math.ceil((from - t00) / spb); ; k++) {
      const tb = t00 + k * spb; if (tb > to) break; if (tb < half + 0.01) continue;
      const a = Math.max(1, Math.floor((tb - half) * jr)); const b = Math.min(n - 1, Math.ceil((tb + half) * jr));
      let bj = a; let bv = -1e9; for (let j = a; j <= b; j++) if (rise[j] > bv) { bv = rise[j]; bj = j; }
      pts.push({ k, tau: tOf(bj), v: bv });
    }
    if (pts.length < 6) return null;
    const sv = pts.map((q) => q.v).sort((x, y) => x - y); const thr = Math.max(minV, sv[Math.floor(sv.length * quant)]);
    const strong = pts.filter((q) => q.v >= thr);
    if (strong.length < 6) return null;
    const slopes = []; for (let i = 0; i < strong.length; i++) for (let j = i + 1; j < strong.length; j++) { const dk = strong[j].k - strong[i].k; if (dk >= 8) slopes.push((strong[j].tau - strong[i].tau) / dk); }
    let spb2 = spb; if (slopes.length >= 5) { slopes.sort((x, y) => x - y); const m = slopes[slopes.length >> 1]; if (Math.abs(m - spb) / spb < 0.01) spb2 = m; }
    const offs = strong.map((q) => q.tau - q.k * spb2).sort((x, y) => x - y); const off = offs[offs.length >> 1];
    const kRef = Math.round((t00 - off) / spb2);
    return { bpm: 60 / spb2, t0: off + kRef * spb2, used: strong.length };
  };

  const first = pass(bpm, t0, Math.min(0.045, (60 / bpm) * 0.2), 0.5, 0.9);
  if (!first) return { bpm, t0, used: 0 };
  const second = pass(first.bpm, first.t0, Math.min(0.022, (60 / first.bpm) * 0.1), 0.6, 1.0);
  return second || first;
}

/**
 * 分析 PCM (mono f32)。返回 { bpm, t0, firstSound, grid, features, peaks, duration }
 */
export function analyzeAudio(pcm, sr, { maxSeconds = 100, bpmRange = [90, 185] } = {}) {
  const N = Math.min(pcm.length, Math.floor(maxSeconds * sr));
  const nfft = 1024; const hop = 256; const nFrames = Math.max(0, Math.floor((N - nfft) / hop));
  const win = new Float32Array(nfft); for (let i = 0; i < nfft; i++) win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (nfft - 1));
  const re = new Float32Array(nfft), im = new Float32Array(nfft);
  const bins = nfft / 2; const binHz = sr / nfft;
  const bLow = [Math.floor(30 / binHz), Math.floor(150 / binHz)];
  const bMid = [Math.floor(150 / binHz), Math.floor(2000 / binHz)];
  const bHigh = [Math.floor(2000 / binHz), Math.min(bins, Math.floor(9000 / binHz))];
  const flux = new Float32Array(nFrames); const low = new Float32Array(nFrames), mid = new Float32Array(nFrames), high = new Float32Array(nFrames), rms = new Float32Array(nFrames);
  let prev = new Float32Array(bins);
  for (let f = 0; f < nFrames; f++) {
    const o = f * hop; let e = 0;
    for (let i = 0; i < nfft; i++) { const v = pcm[o + i] * win[i]; re[i] = v; im[i] = 0; e += pcm[o + i] * pcm[o + i]; }
    rms[f] = Math.sqrt(e / nfft);
    fftInPlace(re, im);
    let fl = 0; const cur = new Float32Array(bins);
    let sl = 0, sm = 0, sh = 0;
    for (let k = 1; k < bins; k++) {
      const m = Math.sqrt(re[k] * re[k] + im[k] * im[k]); const lm = Math.log1p(m * 10); cur[k] = lm;
      const d = lm - prev[k]; if (d > 0) fl += d;
      if (k >= bLow[0] && k < bLow[1]) sl += m; else if (k >= bMid[0] && k < bMid[1]) sm += m; else if (k >= bHigh[0] && k < bHigh[1]) sh += m;
    }
    prev = cur; flux[f] = fl; low[f] = sl; mid[f] = sm; high[f] = sh;
  }
  const fps = sr / hop;
  const lag = nfft / 2 / sr; // 帧起点 → 窗口中心
  // 归一化
  const norm = (a) => { let mx = 1e-9; for (let i = 0; i < a.length; i++) if (a[i] > mx) mx = a[i]; const o = new Float32Array(a.length); for (let i = 0; i < a.length; i++) o[i] = a[i] / mx; return o; };
  // 去中值
  const sorted = Float32Array.from(flux).sort(); const med = sorted[Math.floor(sorted.length / 2)] || 0;
  const fl = new Float32Array(nFrames); for (let i = 0; i < nFrames; i++) fl[i] = Math.max(0, flux[i] - med);
  const flN = norm(fl);
  // 首个有声时刻
  let firstSound = 0;
  for (let i = 0; i < nFrames; i++) if (rms[i] > 0.004) { firstSound = (i * hop) / sr; break; }
  // 分析窗口：从 firstSound 起 40 秒
  const i0 = Math.floor(firstSound * fps) + 2; const i1 = Math.min(nFrames, i0 + Math.floor(40 * fps));
  // 自相关估计 BPM
  const len = Math.max(8, i1 - i0); const w = new Float32Array(len); let mean = 0;
  for (let i = 0; i < len; i++) { w[i] = flN[i0 + i] || 0; mean += w[i]; } mean /= len; for (let i = 0; i < len; i++) w[i] -= mean;
  const maxLag = Math.floor((fps * 60) / 60); const ac = new Float32Array(maxLag * 4 + 8);
  for (let lag = 1; lag < ac.length && lag < len; lag++) { let s = 0; for (let i = 0; i + lag < len; i++) s += w[i] * w[i + lag]; ac[lag] = s; }
  const ac0 = ac[1] > 0 ? Math.max(1e-9, w.reduce((a, b) => a + b * b, 0)) : 1;
  let best = { bpm: 120, score: -1e9 };
  for (let bpm = 70; bpm <= 200; bpm += 0.25) {
    const lag = (fps * 60) / bpm; let v = 0;
    for (const m of [1, 2, 4]) { const x = lag * m; const i = Math.floor(x); if (i + 1 < ac.length) { const fr = x - i; v += (ac[i] * (1 - fr) + ac[i + 1] * fr) / ac0 / Math.sqrt(m); } }
    // 偏好范围
    const pref = bpm >= bpmRange[0] && bpm <= bpmRange[1] ? 1 : 0.55;
    if (v * pref > best.score) best = { bpm, score: v * pref };
  }
  // 精细化：网格搜索 BPM + 相位
  const scoreGrid = (bpm, off) => {
    const spb = 60 / bpm; let s = 0, c = 0;
    const kStart = Math.ceil((firstSound + 0.05 - off) / spb); const kEnd = Math.floor((firstSound + 30 - off) / spb);
    for (let k = kStart; k <= kEnd; k++) {
      const idx = Math.round((off + k * spb) * fps); if (idx < 1 || idx >= nFrames - 1) continue;
      s += Math.max(flN[idx - 1], flN[idx], flN[idx + 1]); c++;
    }
    return c ? s / c : 0;
  };
  let bg = { s: -1, bpm: best.bpm, off: 0 };
  for (let bpm = best.bpm - 1.5; bpm <= best.bpm + 1.5; bpm += 0.05) {
    const spb = 60 / bpm;
    for (let off = 0; off < spb; off += 0.004) { const s = scoreGrid(bpm, off); if (s > bg.s) bg = { s, bpm, off }; }
  }
  const spb = 60 / bg.bpm;
  // 强拍：4 个相位中低频/起音最强者
  const phaseScore = [0, 0, 0, 0]; const phaseCnt = [0, 0, 0, 0];
  const kFirst = Math.ceil((firstSound - 0.08 - bg.off) / spb);
  const lowN = norm(low);
  for (let k = kFirst; k < kFirst + 60; k++) {
    const idx = Math.round((bg.off + k * spb) * fps); if (idx >= nFrames - 1) break;
    const ph = ((k - kFirst) % 4 + 4) % 4;
    phaseScore[ph] += Math.max(flN[idx], flN[idx + 1] || 0) * 0.6 + lowN[idx] * 0.4; phaseCnt[ph]++;
  }
  let bestPh = 0; let bestV = -1;
  for (let p = 0; p < 4; p++) { const v = phaseScore[p] / Math.max(1, phaseCnt[p]) + (p === 0 ? 0.08 : 0); if (v > bestV) { bestV = v; bestPh = p; } }
  const t0Coarse = bg.off + (kFirst + bestPh) * spb;
  const ref = refineGrid(pcm, sr, bg.bpm, t0Coarse, { from: Math.max(0, firstSound - 0.1), to: firstSound + 34 });
  const t0 = ref.t0; bg = { ...bg, bpm: ref.bpm };
  // 特征：重采样到 60Hz
  const rate = 60; const nOut = Math.floor((N / sr) * rate);
  const mk = () => new Float32Array(nOut + 2);
  const fb = mk(), fm = mk(), fh = mk(), fr = mk();
  const lowS = norm(low), midS = norm(mid), highS = norm(high), rmsS = norm(rms);
  for (let i = 0; i < nOut; i++) {
    const fi = Math.min(nFrames - 1, Math.max(0, Math.floor((i / rate - lag) * fps)));
    fb[i] = lowS[fi]; fm[i] = midS[fi]; fh[i] = highS[fi]; fr[i] = rmsS[fi];
  }
  // 波形峰值（每 10ms 一个）
  const pkStep = Math.floor(sr / 100); const peaks = new Float32Array(Math.floor(N / pkStep));
  for (let i = 0; i < peaks.length; i++) { let m = 0; for (let j = 0; j < pkStep; j++) { const a = Math.abs(pcm[i * pkStep + j]); if (a > m) m = a; } peaks[i] = m; }
  return {
    bpm: bg.bpm, t0, firstSound: firstSound + lag, gridOffset: bg.off + lag, refined: ref.used, confidence: bg.s, duration: pcm.length / sr,
    features: new AudioFeatures(rate, fb, fm, fh, fr), peaks, peakRate: 100,
  };
}

/** 歌词解析：支持 [mm:ss.xx] 行与网易云风格的 JSON 元信息行 */
export function parseLrc(text) {
  const credits = []; const lines = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim(); if (!line) continue;
    if (line[0] === '{') {
      try {
        const j = JSON.parse(line); const s = (j.c || []).map((x) => x.tx).join('');
        const m = /^\s*([^:：]+)[:：]\s*(.+)$/.exec(s); if (m) credits.push({ role: m[1].trim(), name: m[2].trim() });
      } catch (_) { /* noop */ }
      continue;
    }
    const m = /^\[(\d+):(\d+(?:\.\d+)?)\](.*)$/.exec(line);
    if (m) {
      const t = parseInt(m[1], 10) * 60 + parseFloat(m[2]);
      const tx = m[3].trim();
      const credit = /^((?:词曲|作词|作曲|编曲|演唱|主唱|歌手|制作人|和声|吉他|贝斯|鼓|混音|录音|母带)(?:\s*[/／、&]\s*(?:作词|作曲|编曲))*)\s*[:：]\s*(.+)$/.exec(tx);
      if (credit) {
        credits.push({ role: credit[1], name: credit[2].trim() });
        continue;
      }
      if (!/^(?:纯音乐[，,\s]*请欣赏|此歌曲为没有填词的纯音乐[，,\s]*请您欣赏)[。！!]*$/.test(tx)) lines.push({ t, text: tx });
    }
    else {
      const meta = /^\[(ti|ar|al|by|au|offset):(.*)\]$/i.exec(line); if (meta) credits.push({ role: meta[1].toLowerCase(), name: meta[2].trim() });
    }
  }
  lines.sort((a, b) => a.t - b.t);
  // 前奏结束：第一句“有实际歌词”的时间。忽略拟声/和声行（ばっば ばらば…）与纯省略号
  const isChant = (s) => /^[ばっぱらはーー\s…\.・]+$/.test(s) || /^[…\.\s]+$/.test(s);
  const first = lines.find((l) => l.text && !isChant(l.text));
  return { credits, lines, firstLyricTime: first ? first.t : null };
}
