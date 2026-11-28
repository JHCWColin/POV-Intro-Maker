// 节拍检测精度测试：合成 click 序列（已知 BPM / 首拍） + 默认音乐的前 40 秒
import fs from 'node:fs';
import { analyzeAudio } from '../src/renderer/js/engine/audio.js';

const sr = 22050;

function clicks(bpm, t0, dur, accentEvery = 4) {
  const n = Math.floor(dur * sr); const x = new Float32Array(n); const spb = 60 / bpm;
  for (let k = 0; t0 + k * spb < dur; k++) {
    const i0 = Math.round((t0 + k * spb) * sr); const amp = k % accentEvery === 0 ? 0.9 : 0.55; const f = k % accentEvery === 0 ? 90 : 1800;
    for (let i = 0; i < 1500 && i0 + i < n; i++) x[i0 + i] += amp * Math.sin((2 * Math.PI * f * i) / sr) * Math.exp(-i / 380);
  }
  return x;
}

let worst = 0;
for (const [bpm, t0] of [[170, 1.498], [128, 0.8], [140, 2.35], [120, 0.0123], [150, 3.1]]) {
  const pcm = clicks(bpm, t0, 40);
  const a = analyzeAudio(pcm, sr);
  // t0 的真值允许差整数个小节（强拍判定）：折算到拍内相位
  const spb = 60 / bpm; const d = ((a.t0 - t0) % spb + spb * 1.5) % spb - spb / 2;
  worst = Math.max(worst, Math.abs(d));
  console.log(`synthetic ${bpm} BPM t0=${t0}: detected ${a.bpm.toFixed(2)} BPM, t0=${a.t0.toFixed(4)}  phase error ${(d * 1000).toFixed(1)} ms`);
}
console.log('worst synthetic phase error: ' + (worst * 1000).toFixed(1) + ' ms');

const buf = fs.readFileSync(new URL('../../_work/audio/intro_mono.f32', import.meta.url));
const real = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
const r = analyzeAudio(real, sr);
console.log(`default music: ${r.bpm.toFixed(3)} BPM, t0=${r.t0.toFixed(4)}`);

// 独立指标：最强起音（对数能量 2ms 窗口的最陡上升沿的局部极大）相对网格的偏差
function strongOnsets(x) {
  const hop = 11; const win = 44; const n = Math.floor((x.length - win) / hop); const e = new Float32Array(n);
  for (let j = 0; j < n; j++) { let s = 0; for (let i = 0; i < win; i++) { const v = x[j * hop + i]; s += v * v; } e[j] = Math.log(s / win + 1e-9); }
  const out = []; for (let j = 3; j < n - 3; j++) { const rj = e[j] - e[j - 1]; if (rj < 1.3) continue; let ok = true; for (let q = -3; q <= 3; q++) if (q && e[j + q] - e[j + q - 1] > rj) ok = false; if (ok) out.push((j * hop + win) / sr); }
  return out;
}
const on = strongOnsets(real).filter((t) => t > 2.0 && t < 26.3); const spb = 60 / r.bpm;
const dev = on.map((t) => { let p = (t - r.t0) / spb; p = (p - Math.round(p)) * spb * 1000; return p; }).filter((d) => Math.abs(d) < 60).sort((a, b) => a - b);
const med = dev[dev.length >> 1]; const q1 = dev[Math.floor(dev.length * 0.25)]; const q3 = dev[Math.floor(dev.length * 0.75)];
const chance = Math.round(100 * (120 / (spb * 1000)));
console.log(`real song (informational, LOW POWER): ${dev.length}/${on.length} strong transients fall within ±60ms of a beat (chance level ≈ ${chance}%); offset median ${med === undefined ? 'n/a' : med.toFixed(1)} ms. Too few on-beat hits in this track to validate the grid — do not read this as proof of accuracy.`);
// 只有合成信号（有已知真值）才作为通过/失败的依据
if (worst * 1000 > 3) { console.log('FAIL: synthetic phase error above 3 ms'); process.exitCode = 1; }
