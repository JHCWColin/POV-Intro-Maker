// 预览播放器：同一套 Engine / Template 在编辑窗口里实时运行（代理视频 + 音乐时钟）
import { Engine } from '../engine/engine.js';
import { buildScene } from '../engine/scene.js';
import { VideoSource } from '../engine/sources.js';
import { createTemplate } from '../engine/templates/index.js';
import { loadAudioAssets, loadFonts, computeAutoCorrection } from '../assets.js';
const toastErr = (e) => console.warn('LUT', e);

export class Player {
  constructor({ store, api, canvas, audio, rt, onTime, onBusy, onReady }) {
    this.store = store; this.api = api; this.canvas = canvas; this.audio = audio; this.rt = rt;
    this.onTime = onTime || (() => {}); this.onBusy = onBusy || (() => {}); this.onReady = onReady || (() => {});
    this.t = 0; this.playing = false; this.loop = false; this.engine = null; this.source = null; this.assets = null; this.scene = null;
    this.previewH = 720; this.msig = ''; this.fsig = ''; this.asig = ''; this.lsig = ''; this.want = null; this.rendering = false; this.token = 0; this.lastErr = '';
    this.audioSrc = ''; this.audioOk = false;
  }

  get project() { return this.store.p; }
  get duration() { return this.project.music.duration || 20; }

  ensureEngine() {
    const p = this.project; const aspect = p.render.width / p.render.height;
    const H = this.previewH; const W = Math.max(2, Math.round((H * aspect) / 2) * 2);
    if (!this.engine) {
      this.engine = new Engine(this.canvas, { width: W, height: H, preserve: false });
      this.source = new VideoSource(this.engine.gl, (clip) => { const r = this.rt.get(clip.id); return r && r.proxy ? this.api.mediaUrl(r.proxy) : null; });
      window.__pe = this.engine;
    } else if (this.engine.W !== W || this.engine.H !== H) this.engine.resize(W, H);
  }

  setPreviewHeight(h) { this.previewH = h; if (this.engine) { this.ensureEngine(); this.invalidate(); } }

  musicSig() { const p = this.project; return JSON.stringify([p.music.path, p.music.start, p.music.bpm, p.music.t0, p.music.gridLocked, p.music.coverPath]); }
  fontSig() { const p = this.project; const i = p.info; return JSON.stringify([p.theme.fonts, i.busNumber, i.routeFrom, i.routeTo, i.via, i.songTitle, i.songArtist, i.composer, i.lyricist, i.arranger, i.model, i.plate, i.company, i.location, i.city, i.tagline, i.extra, p.clips.map((c) => c.tag)]); }
  autoSig() { const p = this.project; return JSON.stringify([p.grade.auto, p.clips.map((c) => c.id + c.path), p.shots.map((s) => [s.clipId, Math.round(s.srcIn * 2), Math.round((s.srcIn + s.dur * (s.speed || 1)) * 2)])]); }

  /** 重新构建场景与模板（轻量）；音乐 / 字体 / 调色统计按需重算 */
  async refresh({ force = false } = {}) {
    const my = ++this.token; const p = this.project;
    try {
      this.ensureEngine();
      const clips = new Map(p.clips.map((c) => [c.id, c]));
      const ms = this.musicSig(); const fs = this.fontSig();
      if (force || !this.assets || ms !== this.msig) {
        this.onBusy('正在准备预览…');
        const au = await loadAudioAssets(this.api, p, { onStatus: (m) => this.onBusy(m) });
        if (my !== this.token) return;
        this.assets = { ...(this.assets || { autoCorr: new Map() }), ...au, clips }; this.msig = ms; this.syncAudio();
      }
      if (force || fs !== this.fsig) { await loadFonts(p); if (my !== this.token) return; this.fsig = fs; }
      this.assets.clips = clips;
      const lp = p.grade.lutPath + '|' + p.grade.lutAmount;
      if (lp !== this.lsig) { this.lsig = lp; if (p.grade.lutPath) { try { await this.engine.setLut(await this.api.invoke('fs:readText', p.grade.lutPath), p.grade.lutAmount); } catch (e) { toastErr(e); } } else await this.engine.setLut(null); }
      else if (this.engine.lut) this.engine.lut.amount = p.grade.lutAmount;
      const scene = buildScene(p, this.assets, { fps: p.render.fps || 60 });
      const template = createTemplate(p.template.id, { project: p, assets: this.assets, engine: this.engine, scene });
      await template.init({ project: p, assets: this.assets, engine: this.engine, scene });
      if (my !== this.token) return;
      this.scene = scene; this.engine.setScene(scene, p, template, this.assets);
      this.source.setAudible(!!p.render.keepOriginalAudio, p.render.originalVolume === undefined ? 1 : Math.min(1, p.render.originalVolume));
      this.onBusy(''); this.lastErr = '';
      if (this.t > this.duration) this.t = this.duration;
      this.onReady(this); this.invalidate();
      const as = this.autoSig();
      if (as !== this.asig) {
        this.asig = as;
        computeAutoCorrection(this.api, p, clips, null).then((m) => { if (this.asig === as && this.assets) { this.assets.autoCorr = m; this.invalidate(); } }).catch(() => {});
      }
    } catch (e) {
      console.error(e); this.lastErr = String(e && e.message ? e.message : e); this.onBusy('预览出错：\n' + this.lastErr.split('\n')[0]);
    }
  }

  syncAudio() {
    const m = this.project.music; const a = this.audio;
    if (!m.path) { a.removeAttribute('src'); this.audioSrc = ''; this.audioOk = false; return; }
    const url = this.api.mediaUrl(m.path);
    if (url !== this.audioSrc) { this.audioSrc = url; a.src = url; a.load(); this.audioOk = true; }
    a.volume = Math.max(0, Math.min(1, m.volume === undefined ? 1 : m.volume));
  }

  /** 请求渲染当前时间（合并连续请求） */
  invalidate() { this.want = this.t; this.pump(); }
  async pump() {
    if (this.rendering || !this.scene) return; this.rendering = true;
    try {
      while (this.want !== null && !this.playing) {
        const t = this.want; this.want = null;
        await this.engine.renderFrame(t, this.source, { playing: false, warmAhead: 1.0 });
      }
    } catch (e) { console.error(e); this.lastErr = String(e); } finally { this.rendering = false; }
  }

  seek(t) {
    t = Math.max(0, Math.min(this.duration, t)); this.t = t; this.onTime(t);
    if (this.playing) { this.tBase = t; this.wall0 = performance.now(); this.audio.currentTime = (this.project.music.start || 0) + t; return; }
    this.want = t; this.pump();
  }

  play() {
    if (this.playing || !this.scene) return;
    if (this.t >= this.duration - 0.05) this.t = 0;
    this.playing = true; this.tBase = this.t; this.wall0 = performance.now(); this.source.setPlaying(true);
    const a = this.audio; if (this.audioOk) { a.currentTime = (this.project.music.start || 0) + this.t; a.play().catch(() => {}); }
    this.onPlayState && this.onPlayState(true);
    const tick = async () => {
      if (!this.playing) return;
      const now = performance.now(); let t = this.tBase + (now - this.wall0) / 1000;
      if (this.audioOk && !a.paused) { const at = a.currentTime - (this.project.music.start || 0); if (Math.abs(at - t) > 0.12) { a.currentTime = (this.project.music.start || 0) + t; } }
      if (t >= this.duration) {
        if (this.loop) { this.tBase = 0; this.wall0 = performance.now(); t = 0; if (this.audioOk) a.currentTime = this.project.music.start || 0; } else { this.pause(); this.t = this.duration; this.onTime(this.duration); this.want = this.duration; this.pump(); return; }
      }
      this.t = t; this.onTime(t);
      if (!this.rendering) {
        this.rendering = true;
        try { await this.engine.renderFrame(t, this.source, { playing: true, warmAhead: 2 }); } catch (e) { console.error(e); } finally { this.rendering = false; }
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  pause() {
    if (!this.playing) return; this.playing = false; this.audio.pause(); this.source.setPlaying(false); this.onPlayState && this.onPlayState(false);
    this.want = this.t; setTimeout(() => this.pump(), 30);
  }
  toggle() { if (this.playing) this.pause(); else this.play(); }

  dispose() { this.pause(); if (this.source) this.source.dispose(); if (this.engine) this.engine.dispose(); }
}
