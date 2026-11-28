// 合成引擎：WebGL2 多通道渲染（镜头 → 转场 → 粒子 → 辉光 → 2D 图形层 → 合成）
import { createContext, Program, RenderTarget, makeTexture } from './gl.js';
import * as S from './shaders.js';
import { resolveGrade, setGradeUniforms, parseCube, createLutTexture } from './grade.js';
import { hexToRgb, mulberry32, clamp, derivePalette } from './util.js';
import { Gfx } from './gfx.js';

const KIND = { bokeh: 0, sparkle: 1, petal: 2, dust: 3, streak: 4, burst: 5 };
const MAX_PARTICLES = 4096;

export class Engine {
  constructor(canvas, { width, height, preserve = false } = {}) {
    this.canvas = canvas; this.W = width || canvas.width; this.H = height || canvas.height;
    canvas.width = this.W; canvas.height = this.H;
    const { gl, ext } = createContext(canvas, { preserve });
    this.gl = gl; this.ext = ext;
    this.programs = {};
    this.build();
    this.allocTargets();
    this.gfx = new Gfx(this.W, this.H);
    this.gfxTex = makeTexture(gl);
    gl.bindTexture(gl.TEXTURE_2D, this.gfxTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 0]));
    this.scene = null; this.template = null; this.project = null; this.assets = null;
    this.lut = null; this.lutTex = null;
    this.quality = 'full';
    this.stats = { frames: 0 };
    this.readBuf = null;
    this.blackTex = makeTexture(gl);
    gl.bindTexture(gl.TEXTURE_2D, this.blackTex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
  }

  build() {
    const gl = this.gl; const mk = (n, fs, vs = S.VS_FULL) => { this.programs[n] = new Program(gl, vs, fs, n); };
    mk('shot', S.FS_SHOT); mk('trans', S.FS_TRANS); mk('blit', S.FS_BLIT); mk('gfxglow', S.FS_GFXGLOW);
    mk('pre', S.FS_PRE); mk('thresh', S.FS_THRESH); mk('down', S.FS_DOWN); mk('up', S.FS_UP); mk('streak', S.FS_STREAK);
    mk('comp', S.FS_COMP); mk('solid', S.FS_SOLID); mk('part', S.FS_PART, S.VS_PART);
    this.vao = gl.createVertexArray();
    // 粒子种子
    const rnd = mulberry32(20260428); const seeds = new Float32Array(MAX_PARTICLES * 4);
    for (let i = 0; i < seeds.length; i++) seeds[i] = rnd();
    this.partVao = gl.createVertexArray(); gl.bindVertexArray(this.partVao);
    this.seedBuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.seedBuf); gl.bufferData(gl.ARRAY_BUFFER, seeds, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0); gl.vertexAttribDivisor(0, 1);
    gl.bindVertexArray(null);
  }

  allocTargets() {
    const gl = this.gl; const { W, H } = this;
    this.free();
    const mk = (w, h, f) => new RenderTarget(gl, Math.max(2, Math.round(w)), Math.max(2, Math.round(h)), { format: f || 'rgba16f' });
    this.rtA = mk(W, H); this.rtB = mk(W, H); this.rtScene = mk(W, H);
    this.rtOut = new RenderTarget(gl, W, H, { format: 'rgba8' });
    this.rtGate = mk(192, 108);
    const hw = Math.ceil(W / 2), hh = Math.ceil(H / 2);
    this.rtH = mk(hw, hh);
    this.bloomB = []; this.bloomU = [];
    for (let i = 0; i < 6; i++) { const d = Math.pow(2, i + 1); this.bloomB.push(mk(W / d, H / d)); if (i < 5) this.bloomU.push(mk(W / d, H / d)); }
    this.streakS = [mk(W / 8, H / 8), mk(W / 16, H / 16)];
    this.glass = [mk(W / 4, H / 4), mk(W / 8, H / 8)];
  }

  free() {
    for (const k of ['rtA', 'rtB', 'rtScene', 'rtOut', 'rtGate', 'rtH']) if (this[k]) this[k].dispose();
    for (const arr of [this.bloomB, this.bloomU, this.streakS, this.glass]) if (arr) arr.forEach((r) => r.dispose());
  }

  resize(w, h) {
    if (w === this.W && h === this.H) return;
    this.W = w; this.H = h; this.canvas.width = w; this.canvas.height = h;
    this.allocTargets(); this.gfx.resize(w, h); this.readBuf = null;
  }

  setScene(scene, project, template, assets) {
    this.scene = scene; this.project = project; this.template = template; this.assets = assets || this.assets;
    this.palette = derivePalette(project.theme.accent);
    this.rgb = Object.fromEntries(Object.entries(this.palette).map(([k, v]) => [k, hexToRgb(v)]));
  }

  async setLut(text, amount = 1) {
    const gl = this.gl;
    if (this.lutTex) { gl.deleteTexture(this.lutTex); this.lutTex = null; }
    if (!text) { this.lut = null; return; }
    const parsed = parseCube(text); this.lutTex = createLutTexture(gl, parsed); this.lut = { size: parsed.size, amount };
  }

  // ---------- 基础绘制 ----------
  full() { const gl = this.gl; gl.bindVertexArray(this.vao); gl.drawArrays(gl.TRIANGLES, 0, 3); }

  pass(prog, target, setup) {
    const gl = this.gl; prog.use(); if (target) target.bind(); else { gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, this.W, this.H); }
    gl.disable(gl.BLEND); setup && setup(prog); this.full();
  }

  // ---------- 镜头 ----------
  renderShot(entry, target, fx, source) {
    const gl = this.gl; const p = this.programs.shot;
    if (!entry) { target.bind(); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); return; }
    const fr = source ? source.get(entry.shot.id) : null;
    if (!fr) { target.bind(); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); return; }
    p.use(); target.bind(); gl.disable(gl.BLEND);
    p.i('uMode', fr.mode);
    const bindSet = (names, texs, base) => names.forEach((n, i) => p.tex(n, base + i, texs ? texs[Math.min(i, texs.length - 1)] : this.blackTex));
    bindSet(['uT0', 'uT1', 'uT2'], fr.tex, 0);
    bindSet(['uU0', 'uU1', 'uU2'], fr.tex2 || fr.tex, 3);
    p.f('uBlend', fr.tex2 ? fr.blend : 0);
    const ao = this.W / this.H; const as = fr.w / fr.h;
    p.f('uAspectOut', ao); p.v2('uCover', ao > as ? [1, as / ao] : [ao / as, 1]);
    const cam = entry.cam; const sh = fx.shake || [0, 0, 0];
    p.v2('uPivot', cam.pivot[0], cam.pivot[1]); p.f('uZoom', Math.max(1, cam.zoom * (1 + (fx.camPunch || 0))));
    p.f('uRot', cam.rot + sh[2]); p.v2('uPan', cam.pan[0] + sh[0], cam.pan[1] + sh[1]); p.f('uLens', fx.lens || 0);
    const auto = this.assets && this.assets.autoCorr ? this.assets.autoCorr.get(entry.shot.clipId) : null;
    const gp = entry.shot.grade ? { ...this.project.grade, ...entry.shot.grade } : this.project.grade;
    const g = resolveGrade(gp, this.project.grade && this.project.grade.auto && this.project.grade.auto.enabled ? auto : null);
    this._lastGrade = g;
    setGradeUniforms(p, g, this.lutTex, this.lut);
    this.full();
  }

  // ---------- 粒子 ----------
  drawParticles(layers, t, gateTex) {
    const gl = this.gl; const p = this.programs.part; if (!layers || !layers.length) return;
    p.use(); this.rtScene.bind(); gl.enable(gl.BLEND);
    gl.bindVertexArray(this.partVao);
    p.f('uTime', t); p.v2('uRes', this.W, this.H); p.tex('uGateTex', 6, gateTex);
    for (const L of layers) {
      if (!L || L.alpha <= 0.001 || L.count <= 0) continue;
      const kind = KIND[L.kind]; if (kind === undefined) continue;
      if (kind === 2) gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); else gl.blendFunc(gl.ONE, gl.ONE);
      p.f('uKind', kind); p.f('uSize', L.size || 1); p.f('uSpeed', L.speed === undefined ? 1 : L.speed); p.f('uSeedOff', L.seedOff || 0); p.f('uGate', L.gate || 0);
      const p0 = L.p0 ? [...L.p0] : [0, 0, 0, 0]; const p1 = L.p1 || [1, 1, 0, 0];
      if (kind === 5) p0[1] = 1 - p0[1];
      p.v4('uP0', p0[0], p0[1], p0[2], p0[3] || 0); p.v4('uP1', p1[0], p1[1], p1[2] || 0, p1[3] || 0);
      p.v3('uColor', L.color || [1, 1, 1]); p.v3('uColor2', L.color2 || L.color || [1, 1, 1]); p.f('uAlpha', L.alpha);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, Math.min(MAX_PARTICLES, L.count));
    }
    gl.bindVertexArray(null); gl.disable(gl.BLEND);
  }

  // ---------- 辉光 ----------
  bloomPass(fx, needGlass) {
    const gl = this.gl; const P = this.programs; const src = this.rtScene;
    const px = (rt) => [1 / rt.w, 1 / rt.h];
    this.pass(P.pre, this.rtH, (p) => { p.tex('uSrc', 0, src.tex); p.v2('uTexel', px(src)); });
    this.pass(P.thresh, this.bloomB[0], (p) => { p.tex('uSrc', 0, this.rtH.tex); p.f('uThresh', fx.bloomThresh); p.f('uKnee', 0.5); });
    const levels = this.quality === 'fast' ? 4 : 6;
    for (let i = 1; i < levels; i++) this.pass(P.down, this.bloomB[i], (p) => { p.tex('uSrc', 0, this.bloomB[i - 1].tex); p.v2('uTexel', px(this.bloomB[i - 1])); });
    let cur = this.bloomB[levels - 1];
    for (let i = levels - 2; i >= 0; i--) {
      const dst = this.bloomU[i]; const base = this.bloomB[i]; const from = cur;
      this.pass(P.up, dst, (p) => { p.tex('uSrc', 0, from.tex); p.tex('uBase', 1, base.tex); p.v2('uTexel', [0.5 / from.w, 0.5 / from.h]); p.f('uW', 0.85); });
      cur = dst;
    }
    this.bloomOut = cur;
    if (fx.streak > 0.001 && this.quality !== 'fast') {
      this.pass(P.streak, this.streakS[0], (p) => { p.tex('uSrc', 0, this.bloomB[2].tex); p.v2('uTexel', px(this.bloomB[2])); p.f('uSpacing', 2.4); p.f('uFall', 0.14); });
      this.pass(P.streak, this.streakS[1], (p) => { p.tex('uSrc', 0, this.bloomB[3].tex); p.v2('uTexel', px(this.bloomB[3])); p.f('uSpacing', 2.8); p.f('uFall', 0.10); });
      this.streakOn = true;
    } else this.streakOn = false;
    if (needGlass) {
      this.pass(P.down, this.glass[0], (p) => { p.tex('uSrc', 0, this.rtH.tex); p.v2('uTexel', px(this.rtH)); });
      this.pass(P.down, this.glass[1], (p) => { p.tex('uSrc', 0, this.glass[0].tex); p.v2('uTexel', px(this.glass[0])); });
    }
  }

  // ---------- 主流程 ----------
  async renderFrame(t, source, opts = {}) {
    if (source && source.prepare) {
      const reqs = this.scene.requestsAt(t);
      await source.prepare(reqs, opts);
      if (source.warm) source.warm(this.scene.upcoming(t, opts.warmAhead || 1.5));
      if (source.release) source.release(new Set([...reqs.map((r) => r.key), ...this.scene.upcoming(t, 1.5).map((r) => r.key)]));
    }
    return this.draw(t, source, opts);
  }

  draw(t, source, opts = {}) {
    const gl = this.gl; const sc = this.scene; const P = this.programs; const proj = this.project;
    const st = sc.stateAt(t);
    const th = proj.theme;
    const gr = this._lastGrade || {};
    // —— 默认 FX（模板可修改）——
    const fx = {
      bloom: 1.0 * (th.glow === undefined ? 1 : th.glow), bloomThresh: 0.84, bloomTint: [1, 1, 1], streak: 0.5 * (th.glow === undefined ? 1 : th.glow), streakTint: [0.7, 0.88, 1],
      aberr: (th.aberration === undefined ? 0.5 : th.aberration), vignette: (th.vignette === undefined ? 0.4 : th.vignette), grain: (th.grain === undefined ? 0.3 : th.grain),
      flash: 0, flashColor: [1, 1, 1], exposure: 0, leak: 0, leakColor: [0.5, 0.8, 1], leakPos: [0.2, 0.3], fade: 0, fadeColor: [0, 0, 0],
      camPunch: 0, shake: [0, 0, 0], lens: 0, gfxGlow: 0.55, saturation: 0, contrast: 0, gfxOn: 1,
    };
    const ctx = this.gfx.begin(t);
    const frame = { t, W: this.W, H: this.H, u: this.H / 1080, dw: this.W / (this.H / 1080), dh: 1080, g: this.gfx, scene: sc, st, fx, project: proj, assets: this.assets, particles: [], glass: [], pal: this.palette, rgb: this.rgb };
    if (this.template) this.template.update(frame);
    this.gfx.end();

    // —— 镜头 ——
    const trans = st.trans; let sceneTex;
    if (trans) {
      this.renderShot(st.A, this.rtA, fx, source);
      this.renderShot(st.B, this.rtB, fx, source);
      const p = P.trans; p.use(); this.rtScene.bind(); gl.disable(gl.BLEND);
      p.tex('uA', 0, this.rtA.tex); p.tex('uB', 1, this.rtB.tex);
      p.i('uType', trans.n); p.f('uP', trans.p); p.f('uAsp', this.W / this.H); p.f('uSeed', trans.seed); p.f('uPower', trans.power);
      p.v2('uDir', trans.dir[0], trans.dir[1]); p.v2('uCenter', trans.center[0], -trans.center[1]); p.v2('uRes', this.W, this.H);
      p.v3('uAccent', this.rgb.glow);
      this.full();
    } else {
      this.renderShot(st.A, this.rtScene, fx, source);
    }
    sceneTex = this.rtScene;
    // 后处理的粒子 / 图形发光
    this.pass(P.blit, this.rtGate, (p) => { p.tex('uSrc', 0, this.rtScene.tex); p.f('uGain', 1); });
    this.drawParticles(frame.particles, t, this.rtGate.tex);

    // 2D 图形层 → 纹理
    gl.bindTexture(gl.TEXTURE_2D, this.gfxTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.gfx.canvas);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    if (fx.gfxGlow > 0.001 && fx.gfxOn > 0) {
      const p = P.gfxglow; p.use(); this.rtScene.bind(); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
      p.tex('uGfx', 0, this.gfxTex); p.f('uGain', fx.gfxGlow * fx.gfxOn); this.full(); gl.disable(gl.BLEND);
    }

    // 辉光
    const glassList = frame.glass || [];
    this.bloomPass(fx, glassList.length > 0);

    // 合成
    const toRt = opts.target === 'rt';
    const c = P.comp; c.use();
    if (toRt) this.rtOut.bind(); else { gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, this.W, this.H); }
    gl.disable(gl.BLEND);
    c.tex('uScene', 0, this.rtScene.tex); c.tex('uBloom', 1, this.bloomOut.tex);
    c.tex('uStreak', 2, this.streakOn ? this.streakS[0].tex : this.blackTex); c.tex('uStreak2', 3, this.streakOn ? this.streakS[1].tex : this.blackTex);
    c.tex('uGfx', 4, this.gfxTex); c.tex('uBlurBg', 5, glassList.length ? this.glass[1].tex : this.blackTex);
    const bloomOverride = (gr && gr.bloom !== null && gr.bloom !== undefined) ? gr.bloom : 1;
    c.f('uAsp', this.W / this.H); c.f('uFlip', toRt ? 1 : 0); c.f('uBloomI', 0.24 * fx.bloom * bloomOverride); c.f('uStreakI', 0.55 * fx.streak); c.v3('uBloomTint', fx.bloomTint); c.v3('uStreakTint', fx.streakTint);
    c.f('uAberr', gr.aberration !== null && gr.aberration !== undefined ? gr.aberration : fx.aberr); c.f('uVig', gr.vignette !== null && gr.vignette !== undefined ? gr.vignette : fx.vignette); c.f('uGrain', gr.grain !== null && gr.grain !== undefined ? gr.grain : fx.grain);
    c.f('uTime', t); c.f('uExposure', fx.exposure); c.f('uFlash', fx.flash); c.v3('uFlashColor', fx.flashColor); c.f('uFadeA', fx.fade); c.v3('uFadeColor', fx.fadeColor);
    c.f('uGfxOn', fx.gfxOn); c.f('uSat', fx.saturation); c.f('uContrast', fx.contrast); c.f('uLeak', fx.leak); c.v3('uLeakColor', fx.leakColor); c.v2('uLeakPos', fx.leakPos[0], 1 - fx.leakPos[1]); c.v2('uRes', this.W, this.H);
    const n = Math.min(8, glassList.length); c.i('uGlassN', n);
    if (n) {
      const rect = new Float32Array(32), tint = new Float32Array(32), prm = new Float32Array(32); const u = frame.u;
      for (let i = 0; i < n; i++) {
        const gl_ = glassList[i]; const cx = (gl_.x + gl_.w / 2) * u / this.W; const cy = (gl_.y + gl_.h / 2) * u / this.H;
        rect.set([cx, cy, (gl_.w / 2) * u / this.W, (gl_.h / 2) * u / this.H], i * 4);
        const tc = gl_.tint || [0.05, 0.12, 0.22, 0.35]; tint.set(tc, i * 4);
        prm.set([(gl_.r || 18) * u / this.H, gl_.edge === undefined ? 0.9 : gl_.edge, gl_.strength === undefined ? 1 : gl_.strength, 0], i * 4);
      }
      c.v4a('uGlassRect', rect); c.v4a('uGlassTint', tint); c.v4a('uGlassP', prm);
    }
    this.full();
    this.stats.frames++;
    return st;
  }

  /** 读取 RGBA（自上而下） */
  readback() {
    const gl = this.gl; const n = this.W * this.H * 4;
    if (!this.readBuf || this.readBuf.length !== n) this.readBuf = new Uint8Array(n);
    this.rtOut.bind(); gl.readPixels(0, 0, this.W, this.H, gl.RGBA, gl.UNSIGNED_BYTE, this.readBuf);
    return this.readBuf;
  }

  dispose() { this.free(); }
}
