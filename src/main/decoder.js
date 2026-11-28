'use strict';
// 逐帧顺序解码器：FFmpeg → yuv420p 原始帧（硬解优先，失败自动回退软解）
const { spawn } = require('child_process');
const P = require('./paths');
const FF = require('./ffmpeg');

class FrameStream {
  /**
   * @param {object} o  { file, info, ss, width, height, hw, maxFrames }
   */
  constructor(o) {
    this.o = o;
    this.w = FF.even(o.width);
    this.h = FF.even(o.height);
    this.fsz = (this.w * this.h * 3) / 2;
    this.maxQueue = o.maxQueue || 5;
    this.queue = [];
    this.last = null;
    this.produced = 0;
    this.ended = false;
    this.closed = false;
    this.waiters = [];
    this.cur = null;
    this.curLen = 0;
    this.errText = '';
    this.hw = o.hw !== false;
    this._spawn();
  }

  _args(hw) {
    const o = this.o;
    const a = ['-hide_banner', '-nostdin', '-v', 'error'];
    if (hw) a.push(...FF.HW_DEC);
    if (o.ss > 0) a.push('-ss', o.ss.toFixed(6));
    a.push('-i', o.file, '-an', '-sn', '-dn', '-vf', FF.normalizeFilter(o.info, this.w, this.h),
      '-fps_mode', 'passthrough', '-f', 'rawvideo', '-pix_fmt', 'yuv420p');
    if (o.maxFrames) a.push('-frames:v', String(o.maxFrames));
    a.push('pipe:1');
    return a;
  }

  _spawn() {
    const child = spawn(P.ffmpeg, this._args(this.hw), { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    this.child = child;
    this.cur = Buffer.allocUnsafe(this.fsz);
    this.curLen = 0;
    child.stdout.on('data', (d) => this._onData(d));
    child.stderr.on('data', (d) => { this.errText += d.toString(); if (this.errText.length > 4000) this.errText = this.errText.slice(-4000); });
    child.on('error', (e) => { this.errText += String(e); this._finish(); });
    child.on('close', (code) => {
      if (this.closed || child !== this.child) return;
      if (code !== 0 && this.produced === 0 && this.hw) {
        // 硬解失败 → 回退软解
        this.hw = false;
        this.errText = '';
        this._spawn();
        return;
      }
      this._finish();
    });
  }

  _onData(d) {
    let off = 0;
    while (off < d.length) {
      const n = Math.min(this.fsz - this.curLen, d.length - off);
      d.copy(this.cur, this.curLen, off, off + n);
      this.curLen += n;
      off += n;
      if (this.curLen === this.fsz) {
        this.queue.push({ idx: this.produced++, buf: this.cur });
        this.cur = Buffer.allocUnsafe(this.fsz);
        this.curLen = 0;
      }
    }
    if (this.queue.length >= this.maxQueue) this.child.stdout.pause();
    this._notify();
  }

  _finish() {
    this.ended = true;
    this._notify();
  }

  _notify() {
    const w = this.waiters;
    this.waiters = [];
    for (const r of w) r();
  }

  /** 取第 k 帧（从流起点计数）。k 单调不减；超出末尾则保持最后一帧。 */
  async frame(k) {
    for (;;) {
      if (this.last && this.last.idx === k) return this.last.buf;
      while (this.queue.length && this.queue[0].idx < k) {
        this.last = this.queue.shift();
        if (this.child && this.child.stdout.isPaused && this.child.stdout.isPaused() && this.queue.length < this.maxQueue) this.child.stdout.resume();
      }
      if (this.queue.length && this.queue[0].idx === k) {
        this.last = this.queue.shift();
        if (this.child && this.child.stdout.isPaused && this.child.stdout.isPaused()) this.child.stdout.resume();
        return this.last.buf;
      }
      if (this.last && this.last.idx > k) return this.last.buf; // 不支持回退，返回已有帧
      if (this.ended) {
        if (this.last) return this.last.buf;
        if (this.queue.length) { this.last = this.queue.shift(); return this.last.buf; }
        throw new Error('解码失败：' + (this.errText || '未产生任何帧') + ' [' + this.o.file + ']');
      }
      if (this.child && this.child.stdout.isPaused && this.child.stdout.isPaused()) this.child.stdout.resume();
      await new Promise((res) => this.waiters.push(res));
    }
  }

  close() {
    this.closed = true;
    try { this.child.kill(); } catch (_) { /* noop */ }
    this.queue = [];
    this.last = null;
    this._notify();
  }
}

const streams = new Map();
let nextId = 1;

function open(o) {
  const id = nextId++;
  streams.set(id, new FrameStream(o));
  return id;
}
async function frame(id, k) {
  const s = streams.get(id);
  if (!s) throw new Error('解码流不存在: ' + id);
  return s.frame(k);
}
function close(id) {
  const s = streams.get(id);
  if (s) { s.close(); streams.delete(id); }
}
function closeAll() {
  for (const id of [...streams.keys()]) close(id);
}

module.exports = { open, frame, close, closeAll, FrameStream };
