// 帧来源：导出 / 静帧使用 FFmpeg 顺序解码流（YUV 三平面）；预览使用 <video> 代理
import { makeTexture } from './gl.js';

/** ---------- 导出 / 静帧：FFmpeg 解码流 ---------- */
export class StreamSource {
  constructor(gl, api, { outW, outH, hw = true, decodeScale = 1.25, maxDecodeWidth = 99999 } = {}) {
    this.gl = gl; this.api = api; this.streams = new Map(); this.outW = outW; this.outH = outH; this.hw = hw;
    this.decodeScale = decodeScale; this.maxDecodeWidth = maxDecodeWidth; this.pending = new Map();
    this.mode = 'stream';
  }

  _alloc(w, h) {
    const gl = this.gl; const mk = (tw, th) => {
      const t = makeTexture(gl); gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, tw, th, 0, gl.RED, gl.UNSIGNED_BYTE, null); return t;
    };
    return [mk(w, h), mk(w >> 1, h >> 1), mk(w >> 1, h >> 1)];
  }

  _upload(texs, buf, w, h) {
    const gl = this.gl; gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf.buffer || buf, buf.byteOffset || 0, buf.byteLength);
    const ySz = w * h; const cSz = (w >> 1) * (h >> 1);
    gl.bindTexture(gl.TEXTURE_2D, texs[0]); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RED, gl.UNSIGNED_BYTE, u8.subarray(0, ySz));
    gl.bindTexture(gl.TEXTURE_2D, texs[1]); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w >> 1, h >> 1, gl.RED, gl.UNSIGNED_BYTE, u8.subarray(ySz, ySz + cSz));
    gl.bindTexture(gl.TEXTURE_2D, texs[2]); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w >> 1, h >> 1, gl.RED, gl.UNSIGNED_BYTE, u8.subarray(ySz + cSz, ySz + 2 * cSz));
  }

  _decodeSize(clip) {
    const cw = clip.info.width, ch = clip.info.height;
    let w = Math.min(cw, this.maxDecodeWidth, Math.round(this.outW * this.decodeScale));
    if (w > cw) w = cw;
    let h = Math.round((w * ch) / cw);
    w = Math.max(2, Math.round(w / 2) * 2); h = Math.max(2, Math.round(h / 2) * 2);
    return [w, h];
  }

  async _open(key, clip, j0) {
    const fd = clip.info.fpsDen / clip.info.fpsNum;
    const [w, h] = this._decodeSize(clip);
    const ss = Math.max(0, (j0 - 0.5) * fd);
    const id = await this.api.invoke('decoder:open', { file: clip.path, info: clip.info, ss, width: w, height: h, hw: this.hw, maxQueue: 5 });
    const st = { id, j0, w, h, fd, cur: this._alloc(w, h), nxt: this._alloc(w, h), curIdx: -1, nxtIdx: -1, clipId: clip.id };
    this.streams.set(key, st);
    return st;
  }

  async _fetch(st, idx, into) {
    const buf = await this.api.invoke('decoder:frame', st.id, Math.max(0, idx - st.j0));
    this._upload(into, buf, st.w, st.h);
  }

  /** reqs: [{key, clip, srcTime, blend}] */
  async prepare(reqs) {
    await Promise.all(reqs.map((r) => this._prep(r)));
  }

  async _prep(r) {
    const { key, clip } = r; const fdc = clip.info.fpsDen / clip.info.fpsNum;
    const maxIdx = Math.max(0, Math.floor(clip.info.duration / fdc) - 1);
    const jf = Math.min(maxIdx, Math.max(0, r.srcTime / fdc));
    const wantBlend = r.blend && jf < maxIdx;
    const idx = wantBlend ? Math.floor(jf) : Math.min(maxIdx, Math.round(jf));
    const frac = wantBlend ? jf - idx : 0;
    let st = this.streams.get(key);
    if (!st) {
      // 并发保护：同一个 key 只打开一次
      let pr = this.pending.get(key);
      if (!pr) { pr = this._open(key, clip, idx); this.pending.set(key, pr); }
      st = await pr; this.pending.delete(key);
    }
    if (st.busy) await st.busy;
    const work = (async () => {
      // 当前帧
      if (st.curIdx !== idx) {
        if (st.nxtIdx === idx) { const t = st.cur; st.cur = st.nxt; st.nxt = t; st.curIdx = idx; st.nxtIdx = -1; }
        else { await this._fetch(st, idx, st.cur); st.curIdx = idx; if (st.nxtIdx <= idx) st.nxtIdx = -1; }
      }
      st.blend = 0;
      if (wantBlend && frac > 0.02) {
        if (st.nxtIdx !== idx + 1) { await this._fetch(st, idx + 1, st.nxt); st.nxtIdx = idx + 1; }
        st.blend = frac;
      }
    })();
    st.busy = work; await work; st.busy = null;
  }

  get(key) {
    const st = this.streams.get(key); if (!st) return null;
    return { mode: 1, tex: st.cur, tex2: st.blend > 0 ? st.nxt : null, blend: st.blend, w: st.w, h: st.h };
  }

  /** 预热：提前打开即将用到的镜头流（隐藏 FFmpeg 启动延迟） */
  warm(reqs) {
    for (const r of reqs) {
      if (this.streams.has(r.key) || this.pending.has(r.key)) continue;
      const fdc = r.clip.info.fpsDen / r.clip.info.fpsNum;
      const idx = Math.max(0, Math.round(r.srcTime / fdc));
      const pr = this._open(r.key, r.clip, idx).then((s) => { this.pending.delete(r.key); return s; });
      this.pending.set(r.key, pr);
      pr.catch(() => {});
    }
  }

  release(keep) {
    for (const [key, st] of this.streams) {
      if (keep.has(key)) continue;
      this.api.invoke('decoder:close', st.id).catch(() => {});
      for (const t of st.cur) this.gl.deleteTexture(t);
      for (const t of st.nxt) this.gl.deleteTexture(t);
      this.streams.delete(key);
    }
  }

  dispose() { this.release(new Set()); }
}

/** ---------- 预览：<video> 代理 ---------- */
export class VideoSource {
  constructor(gl, urlFor) {
    this.gl = gl; this.urlFor = urlFor; this.videos = new Map(); this.mode = 'video'; this.playing = false;
  }

  _ensure(key, clip) {
    let e = this.videos.get(key);
    if (e && e.clipId !== clip.id) { this._drop(key); e = null; }
    if (!e) {
      const url = this.urlFor(clip); if (!url) return null;
      const v = document.createElement('video');
      v.muted = true; v.playsInline = true; v.preload = 'auto'; v.crossOrigin = 'anonymous'; v.loop = false;
      v.src = url;
      v.load();
      const tex = makeTexture(this.gl);
      this.gl.bindTexture(this.gl.TEXTURE_2D, tex);
      this.gl.texImage2D(this.gl.TEXTURE_2D, 0, this.gl.RGBA, 1, 1, 0, this.gl.RGBA, this.gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
      e = { v, tex, clipId: clip.id, ready: false, last: -1 };
      v.addEventListener('loadeddata', () => { e.ready = true; });
      this.videos.set(key, e);
    }
    return e;
  }

  _drop(key) {
    const e = this.videos.get(key); if (!e) return;
    try { e.v.pause(); e.v.removeAttribute('src'); e.v.load(); } catch (_) { /* noop */ }
    this.gl.deleteTexture(e.tex); this.videos.delete(key);
  }

  setPlaying(p) { this.playing = p; if (!p) for (const e of this.videos.values()) try { e.v.pause(); e.v.muted = true; } catch (_) { /* noop */ } }
  setAudible(on, volume = 1) { this.audible = on; this.volume = volume; }
  /** 代理就绪后需要重建对应的视频元素 */
  invalidateClip(clipId) { for (const [k, e] of [...this.videos]) if (e.clipId === clipId) this._drop(k); }

  async prepare(reqs, { playing = false } = {}) {
    const waits = [];
    for (const r of reqs) {
      const e = this._ensure(r.key, r.clip); if (!e) continue; const v = e.v; const t = Math.max(0, Math.min(r.srcTime, (r.clip.info.duration || 1e9) - 0.001));
      const wantSound = !!this.audible && playing; if (v.muted === wantSound) v.muted = !wantSound; if (wantSound) v.volume = Math.max(0, Math.min(1, this.volume === undefined ? 1 : this.volume));
      if (!playing) {
        if (!v.paused) v.pause();
        if (e.ready && Math.abs(v.currentTime - t) > 0.004) {
          waits.push(new Promise((res) => { const done = () => { v.removeEventListener('seeked', done); res(); }; v.addEventListener('seeked', done); setTimeout(done, 350); v.currentTime = t; }));
        } else if (!e.ready) {
          waits.push(new Promise((res) => { const done = () => { res(); }; v.addEventListener('loadeddata', () => { v.currentTime = t; setTimeout(res, 60); }, { once: true }); setTimeout(done, 600); }));
        }
      } else {
        const rate = Math.min(8, Math.max(0.0625, r.speed || 1));
        if (v.playbackRate !== rate) v.playbackRate = rate;
        if (e.ready && Math.abs(v.currentTime - t) > 0.18) v.currentTime = t;
        if (v.paused && e.ready) v.play().catch(() => {});
      }
    }
    if (waits.length) await Promise.all(waits);
  }

  warm(reqs) { for (const r of reqs) { const e = this._ensure(r.key, r.clip); if (e && e.ready && e.v.currentTime === 0 && r.srcTime > 0) { try { e.v.currentTime = r.srcTime; } catch (_) { /* noop */ } } } }

  get(key) {
    const e = this.videos.get(key); if (!e) return null;
    const gl = this.gl; const v = e.v;
    if (e.ready && v.readyState >= 2) {
      gl.bindTexture(gl.TEXTURE_2D, e.tex); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      try { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, v); } catch (err) { /* 跨域/未就绪 */ }
    }
    return { mode: 0, tex: [e.tex], tex2: null, blend: 0, w: v.videoWidth || 16, h: v.videoHeight || 9 };
  }

  release(keep, maxExtra = 6) {
    const now = performance.now(); for (const k of keep) { const e = this.videos.get(k); if (e) e.used = now; }
    const extra = [...this.videos.entries()].filter(([k]) => !keep.has(k)).sort((a, b) => (b[1].used || 0) - (a[1].used || 0));
    for (let i = maxExtra; i < extra.length; i++) this._drop(extra[i][0]);
  }
  dispose() { for (const key of [...this.videos.keys()]) this._drop(key); }
}
