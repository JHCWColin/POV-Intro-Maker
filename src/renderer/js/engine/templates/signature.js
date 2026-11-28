// 旗舰模板「浅蓝电影片头」：取景框 HUD · 动能线路号 · 线路图 · 车辆信息卡 · 日文竖排曲名 · 光斑/花瓣/星芒/冲击波
// 全部动画只依赖时间 t 与节拍网格，保证预览与导出完全一致。
import { clamp01, lerp, ease, bell, spring, smoothstep, hash1, mulberry32, TAU, rgba, derivePalette, hexToRgb } from '../util.js';
import { has } from '../../project.js';

export function createSignature(ctx) {
  const { project, assets, scene } = ctx;
  const info = project.info; const th = project.theme; const F = th.fonts;
  const grid = assets.grid; const feat = assets.features;
  const D = project.music.duration;
  const pal = derivePalette(th.accent);
  const rgb = Object.fromEntries(Object.entries(pal).map(([k, v]) => [k, hexToRgb(v)]));
  const INK = 'rgba(4,20,44,0.62)';
  const t0 = grid.t0; const spb = grid.spb;
  const bars = Math.max(2, Math.floor((D - t0) / grid.barDur + 0.02));
  const totalBeats = (D - t0) / spb;
  const B = (n) => t0 + n * spb;                                 // 第 n 拍（自 t0 起）
  // ---- 乐段（以拍为单位，随总小节数自适应；18 小节时为 8/12/16/24/40/56…）----
  const sc = bars / 18;
  const snapBar = (x) => Math.max(0, Math.round(x / 4) * 4);
  const S = {
    drop: bars >= 8 ? 8 : 4,
    dock: 0, route: 0, chips: 0, accent: 0, credit: 0, finale: 0, last: 0,
  };
  S.dock = S.drop + 4; S.route = bars >= 12 ? snapBar(16 * sc) : S.drop + 4; S.chips = bars >= 12 ? snapBar(24 * sc) : S.route + 4;
  S.accent = bars >= 12 ? snapBar(32 * sc) : S.chips + 4; S.credit = bars >= 12 ? snapBar(40 * sc) : S.accent + 4;
  S.finale = Math.max(S.credit + 8, snapBar(56 * sc)); S.last = Math.max(S.finale + 4, Math.round(totalBeats - 4));
  if (S.chips >= S.credit) S.chips = S.credit - 4; if (S.accent >= S.credit) S.accent = S.chips + 2;
  const chantBeat = (3.78 - t0) / spb;                           // “ばっば ばらば…” 人声采样（约 3.78s）

  const env = (t, a, b, ein = 0.25, eout = 0.25) => clamp01((t - a) / ein) * (1 - clamp01((t - (b - eout)) / eout));
  const E = (t, a, d, fn = ease.outCubic) => fn(clamp01((t - a) / d));
  const num = String(info.busNumber || '').trim(); const suffix = has(info.routeSuffix) ? info.routeSuffix : '';
  const jpTitle = (info.songTitle || '').trim();
  const chantEnabled = chantBeat > 3 && chantBeat < S.drop - 0.5;

  // 要显示的车辆信息卡
  const chips = [];
  if (has(info.plate)) chips.push({ k: 'PLATE', zh: '车牌', v: info.plate, kind: 'plate' });
  if (has(info.model)) chips.push({ k: 'MODEL', zh: '车型', v: info.model, kind: 'mono' });
  if (has(info.fleetNo)) chips.push({ k: 'FLEET NO.', zh: '车号', v: info.fleetNo, kind: 'mono' });
  if (has(info.company)) chips.push({ k: 'OPERATOR', zh: '运营', v: info.company, kind: 'text' });
  if (has(info.location) || has(info.city)) chips.push({ k: 'LOCATION', zh: '拍摄地', v: [info.city, info.location].filter(has).join(' · '), kind: 'text' });
  if (has(info.date)) chips.push({ k: 'DATE', zh: '日期', v: info.date, kind: 'mono' });
  for (const ex of (info.extra || [])) if (ex && has(ex.v)) chips.push({ k: String(ex.k || '').toUpperCase(), zh: ex.zh || ex.k, v: ex.v, kind: 'text' });
  const chipList = chips.slice(0, 5);

  // ---- 线路标注：每个镜头可以有自己的线路信息（来自素材标注）；没有标注 → 该段不显示线路文字 ----
  const tagOf = (clip) => {
    const tg = clip && clip.tag;
    if (tg && (has(tg.number) || has(tg.from) || has(tg.to))) return { number: String(tg.number || '').trim(), suffix, from: String(tg.from || '').trim(), to: String(tg.to || '').trim(), via: String(tg.via || '').trim(), bidir: !!tg.bidir };
    if (info.applyToUntagged !== false && (has(info.busNumber) || has(info.routeFrom) || has(info.routeTo))) return { number: num, suffix, from: info.routeFrom || '', to: info.routeTo || '', via: info.via || '', bidir: false };
    return null;
  };
  const tagKey = (tg) => (tg ? [tg.number, tg.from, tg.to, tg.via, tg.bidir].join('|') : '');
  const segs = [];
  for (const sh of (scene ? scene.shots : [])) {
    const tg = tagOf(sh.clip); const key = tagKey(tg); const last = segs[segs.length - 1];
    if (last && last.key === key) last.t1 = sh.end; else segs.push({ key, tag: tg, t0: sh.cut, t1: sh.end });
  }
  // 太短读不清 → 不显示；落点之前是“蓄力段”，只保留取景框与预热描边，不放线路牌（让落点那一下更有冲击力）
  for (const q of segs) q.show = !!q.tag && (q.t1 - q.t0) >= spb * 2.4 && q.t1 > B(S.drop) + spb * 1.5;
  const shown = segs.filter((q) => q.show);
  const heroSeg = shown.find((q) => q.t0 <= B(S.drop) + 0.06 && q.t1 > B(S.drop) + spb * 2) || shown.find((q) => q.t0 >= B(S.drop) - 0.4) || shown[0] || null;
  const firstShot = scene && scene.shots[0];
  const leadIn = firstShot && firstShot.trans && firstShot.trans.fromBlack && firstShot.tw ? (firstShot.tw.start + firstShot.tw.dur - firstShot.cut) : 0;
  if (shown[0] && firstShot && shown[0].t0 <= firstShot.cut + 0.01) shown[0].lead = leadIn;
  if (heroSeg) heroSeg.hero = true;
  const lastSeg = shown[shown.length - 1];
  if (lastSeg && lastSeg !== heroSeg && lastSeg.t1 >= D - 0.02 && lastSeg.t0 >= B(S.finale + 2) - 0.05) lastSeg.finale = true;   // 收尾镜头：线路牌居中

  // 曲名竖排：日文竖排特殊字符
  const VERT_ROT = new Set(['ー', '—', '―', '…', '〜', '～', '(', ')', '（', '）', '「', '」', '『', '』', '【', '】', '[', ']', '-', '~']);
  const VERT_CORNER = new Set(['、', '。', '，', '．', ',', '.']);

  /** 逐字竖排 */
  function drawVertical(g, str, cx, y0, size, step, o, reveal, c) {
    const chars = Array.from(str); const n = chars.length;
    for (let i = 0; i < n; i++) {
      const p = clamp01(reveal * (n + 4) - i); if (p <= 0) continue;
      const e = ease.outBack(clamp01(p * 1.4), 1.2); const a = clamp01(p * 3);
      let ch = chars[i]; let x = cx; let y = y0 + i * step + (1 - e) * -40;
      const base = { ...o, size, alpha: (o.alpha === undefined ? 1 : o.alpha) * a, align: 'center', baseline: 'middle', tracking: 0 };
      if (VERT_CORNER.has(ch)) { g.text(ch, x + size * 0.52, y - size * 0.45, base, c); continue; }
      if (VERT_ROT.has(ch)) { g.text(ch, x, y, { ...base, rot: Math.PI / 2 }, c); continue; }
      g.text(ch, x, y, base, c);
    }
  }

  const rand = mulberry32(777);
  const eqPhase = Array.from({ length: 64 }, () => rand() * TAU);
  const eqWeight = Array.from({ length: 64 }, () => rand());

  return {
    id: 'signature',
    async init() { /* 字体由 assets.loadFonts 预载 */ },

    update(f) {
      const { g, t, dw, dh, fx } = f; const c = g.ctx;
      const M = 96; // 安全边距
      const lay = Math.min(1, dw / 1500); // 窄画幅缩放
      const kick = grid.kick(t, 6.5); const down = grid.downbeat(t, 2.4);
      const au = feat ? feat.get(t) : { bass: 0.5, mid: 0.5, high: 0.5, rms: 0.5 };
      const beatN = grid.beatAt(t);                              // 自 t0 起的拍数（可为负）
      const intro = t < t0;                                       // 前奏静默段
      const tEnd = D;
      const outFade = 1 - clamp01((t - (tEnd - 0.18)) / 0.18);

      // ================= 全局 FX（踩点 / 闪白 / 暗角 / 漏光） =================
      const dropT = B(S.drop);
      const sinceDrop = t - dropT;
      let camPunch = 0.010 * kick * clamp01(beatN / 2) + 0.018 * down;
      if (sinceDrop > 0) camPunch += 0.05 * Math.exp(-sinceDrop * 7);
      fx.camPunch = camPunch;
      const shakeAmp = sinceDrop > 0 ? 0.012 * Math.exp(-sinceDrop * 9) : 0;
      fx.shake = [Math.sin(t * 91) * shakeAmp, Math.cos(t * 77) * shakeAmp, Math.sin(t * 61) * shakeAmp * 0.4];
      fx.bloomTint = [rgb.light[0] * 0.8 + 0.2, rgb.light[1] * 0.8 + 0.2, rgb.light[2] * 0.8 + 0.2];
      fx.streakTint = [rgb.accent[0] * 0.9, rgb.accent[1] * 0.95, rgb.accent[2]];
      fx.bloom *= 1 + 0.35 * kick * clamp01(beatN) + 0.2 * au.bass; fx.aberr = 0.45 * (th.aberration === undefined ? 0.5 : th.aberration) + 0.40 * kick * clamp01(beatN / 2) + (sinceDrop > 0 ? 1.2 * Math.exp(-sinceDrop * 8) : 0);
      // 闪白：落点 + 重拍
      let flash = 0; let flashCol = rgb.pale;
      const flashAt = (tb, amp, decay) => { const d = t - tb; if (d >= 0) flash = Math.max(flash, amp * Math.exp(-d * decay)); };
      flashAt(dropT, 0.85, 13);
      flashAt(B(S.accent), 0.28, 11); flashAt(B(S.credit), 0.35, 11); flashAt(B(S.finale), 0.3, 11); flashAt(B(S.last), 0.55, 10);
      const endRamp = smoothstep(tEnd - 0.42, tEnd - 0.02, t); flash = Math.max(flash, endRamp * 1.0);
      fx.flash = flash; fx.flashColor = [rgb.pale[0] * 0.6 + 0.4, rgb.pale[1] * 0.6 + 0.4, rgb.pale[2] * 0.6 + 0.4];
      // 漏光（强拍脉冲 + 缓慢漂移）
      fx.leak = (0.10 + 0.45 * down) * smoothstep(t0 - 0.1, t0 + 1, t); fx.leakColor = [rgb.accent[0] * 1.1, rgb.accent[1] * 1.1, rgb.accent[2] * 1.2];
      fx.leakPos = [0.5 + 0.45 * Math.sin(t * 0.35), 0.25 + 0.15 * Math.cos(t * 0.5)];
      fx.vignette = 0.38 + 0.12 * (1 - env(t, t0, tEnd, 1, 1));
      fx.gfxGlow = 0.45 + 0.25 * kick;
      fx.exposure = 0.0 + 0.06 * kick * clamp01(beatN / 2);
      fx.fade = 0; // 起始黑场由镜头实现

      // ================= 粒子 =================
      const pw = th.particles || { petal: 1, bokeh: 1, sparkle: 1, dust: 1 };
      const vis = smoothstep(t0 - 0.2, t0 + 0.6, t);
      const P = f.particles;
      if (pw.dust > 0) P.push({ kind: 'dust', count: Math.round(260 * pw.dust), alpha: 0.55 * vis, size: 1, speed: 1, color: rgb.pale, seedOff: 1.3 });
      if (pw.bokeh > 0) {
        const boost = 1 + 0.9 * smoothstep(B(S.credit - 2), B(S.credit + 2), t);
        P.push({ kind: 'bokeh', count: Math.round(34 * pw.bokeh * boost), alpha: (0.5 + 0.5 * down) * vis * (0.7 + 0.3 * au.mid), size: 1.0, speed: 1, color: rgb.light, color2: [1, 1, 1], seedOff: 2.7 });
      }
      if (pw.sparkle > 0) P.push({ kind: 'sparkle', count: Math.round(70 * pw.sparkle), alpha: 1.3 * vis * (0.7 + 0.5 * au.high), size: 1.0, speed: 1.0, color: [1, 1, 1], color2: rgb.light, gate: 0.85, seedOff: 4.1 });
      if (pw.petal > 0) {
        const pa = smoothstep(dropT - 0.1, dropT + 0.6, t) * (0.55 + 0.45 * smoothstep(B(S.credit - 4), B(S.credit), t)) * (1 - smoothstep(tEnd - 1.4, tEnd - 0.2, t) * 0.7);
        P.push({ kind: 'petal', count: Math.round(70 * pw.petal), alpha: pa, size: 1.5, speed: 1.0, color: [1, 1, 1], color2: rgb.light, p0: [1.0, -0.42, 0, 0], seedOff: 6.3 });
      }
      const burst = (tb, count, scale = 1, cx = 0.5, cy = 0.5, col = rgb.light) => {
        if (t >= tb && t - tb < 1.7) P.push({ kind: 'burst', count, alpha: 1.5, size: 1.1, p0: [cx, cy, tb, 0], p1: [scale, 1, 0, 0], color: [1, 1, 1], color2: col, seedOff: tb * 3.7 });
      };
      burst(dropT, 260, 1.4, 0.3, 0.62); burst(B(S.accent), 120, 1.0, 0.5, 0.5); burst(B(S.credit), 160, 1.1, 0.82, 0.5); burst(B(S.last), 280, 1.5, 0.5, 0.55);
      if (chantEnabled) burst(B(chantBeat), 90, 0.8, 0.62, 0.42);
      // 速度线（甩镜 / 穿越转场时）
      const tr = f.st.trans;
      if (tr && (tr.type === 'whip' || tr.type === 'zoom' || tr.type === 'spin')) {
        const k = bell(tr.p, 0, 1);
        P.push({ kind: 'streak', count: 120, alpha: 1.1 * k, size: 1, speed: 2.4, p0: [tr.dir ? Math.sign(tr.dir[0] || 1) : 1, 0, 0, 0], color: rgb.pale, seedOff: 9.9 });
      }

      // ================= 2D 图形层 =================
      g.ctx.save();
      const bigA = outFade;
      // —— 暗角渐变（保证文字可读）——
      const scr = (th.scrim === undefined ? 0.5 : th.scrim) * smoothstep(t0, t0 + 1.2, t);
      if (scr > 0.001) {
        const gr = c.createLinearGradient(0, dh * 0.6, 0, dh); gr.addColorStop(0, 'rgba(4,22,46,0)'); gr.addColorStop(1, rgba('#041a36', 0.52 * scr));
        c.fillStyle = gr; c.fillRect(0, dh * 0.6, dw, dh * 0.4);
        const gt = c.createLinearGradient(0, 0, 0, dh * 0.2); gt.addColorStop(0, rgba('#041a36', 0.28 * scr)); gt.addColorStop(1, 'rgba(4,22,46,0)');
        c.fillStyle = gt; c.fillRect(0, 0, dw, dh * 0.22);
      }

      // —— 前奏静默段：地平线光 ——
      if (t < t0 + 0.7) drawPreroll(f, g, c, t, dw, dh, bigA);

      // —— 取景框 HUD ——
      if (th.hud !== false) hud(f, g, c, t, dw, dh, M, kick, bigA);

      // —— 背景大字（预热）——
      numberTease(f, g, c, t, dw, dh, M);

      // —— 冲击波 / 光环 ——
      rings(f, g, c, t, dw, dh);

      // —— 线路号 ——
      drawCards(f, g, c, t, dw, dh, M, kick, bigA);

      // —— 线路图 ——
      

      // —— 车辆信息卡 ——
      drawChips(f, g, c, t, dw, dh, M, bigA);

      // —— 曲目信息 ——
      drawCredit(f, g, c, t, dw, dh, M, au, bigA);

      // —— 终幕 ——
      drawFinale(f, g, c, t, dw, dh, M, kick, bigA);
      g.ctx.restore();
    },
  };

  // ---------------------------------------------------------------- 前奏地平线
  function drawPreroll(f, g, c, t, dw, dh, a) {
    const cx = dw / 2; const cy = dh / 2;
    const grow = ease.outExpo(clamp01(t / 1.15));
    const accel = ease.inExpo(clamp01((t - (t0 - 0.38)) / 0.38));
    const half = 420 * grow + accel * (dw / 2 + 120 - 420);
    const fade = 1 - smoothstep(t0 + 0.05, t0 + 0.35, t);
    const th2 = lerp(1.5, 3.2, grow) * (1 + accel);
    if (half > 1 && fade > 0.01) {
      const gr = c.createLinearGradient(cx - half, 0, cx + half, 0);
      gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.15, rgba(pal.light, 0.9)); gr.addColorStop(0.5, 'rgba(255,255,255,1)'); gr.addColorStop(0.85, rgba(pal.light, 0.9)); gr.addColorStop(1, 'rgba(255,255,255,0)');
      c.save(); c.globalAlpha = fade; c.fillStyle = gr; c.fillRect(cx - half, cy - th2 / 2, half * 2, th2);
      // 中心光点
      const r = 60 + 30 * accel; const rg = c.createRadialGradient(cx, cy, 0, cx, cy, r);
      rg.addColorStop(0, 'rgba(255,255,255,0.95)'); rg.addColorStop(0.3, rgba(pal.light, 0.4)); rg.addColorStop(1, rgba(pal.accent, 0));
      c.fillStyle = rg; c.fillRect(cx - r, cy - r, r * 2, r * 2); c.restore();
      // 端点星芒
      for (const sx of [-1, 1]) g.star4(cx + sx * half, cy, 14 + 18 * grow, rgba('#ffffff', 0.9 * fade), t * 1.5 * sx, 0.12);
    }
    // 极简标记：POV
    const la = E(t, 0.45, 0.5) * (1 - smoothstep(t0 - 0.28, t0 - 0.05, t));
    if (la > 0.01) {
      const label = (has(info.series) ? info.series : 'POV').toUpperCase();
      g.text(label.split('').join(' '), cx, cy - 36, { family: F.label, weight: 600, size: 22, tracking: 10 + 14 * (1 - la), fill: rgba(pal.pale, 0.9), align: 'center', alpha: la });
    }
  }

  // ---------------------------------------------------------------- HUD
  function hud(f, g, c, t, dw, dh, M, kick, a) {
    const inA = E(t, t0 + 0.1, 0.55, ease.outCubic);
    if (inA <= 0.001) return;
    const closing = smoothstep(B(S.finale + 8), B(S.last), t) * 0.5;        // 终幕前取景框收紧
    const mm = 54 + closing * 22 - 5 * kick * 0;
    const len = 52 + 6 * kick;
    c.save(); c.globalAlpha = a * inA;
    c.shadowColor = rgba(pal.accent, 0.6); c.shadowBlur = 12 * g.u;
    g.brackets(mm, mm, dw - mm * 2, dh - mm * 2, len, 'rgba(255,255,255,0.92)', 3, ease.outCubic(inA));
    c.restore();
    // 中心十字
    c.save(); c.globalAlpha = a * inA * 0.5; c.strokeStyle = 'rgba(255,255,255,0.8)'; c.lineWidth = 2; const cx = dw / 2, cy = dh / 2;
    c.beginPath(); c.moveTo(cx - 16, cy); c.lineTo(cx - 5, cy); c.moveTo(cx + 5, cy); c.lineTo(cx + 16, cy); c.moveTo(cx, cy - 16); c.lineTo(cx, cy - 5); c.moveTo(cx, cy + 5); c.lineTo(cx, cy + 16); c.stroke(); c.restore();
    // REC + 时码
    const recOn = (grid.phase(t) < 0.62) ? 1 : 0.25; const tx = mm + 26; const ty = mm + 52;
    const tcA = E(t, t0 + 1.0, 0.4) * a;
    if (tcA > 0.01) {
      g.circle(tx, ty - 8, 7, rgba('#ff5a6a', 0.95 * recOn * tcA));
      g.text('REC', tx + 18, ty, { family: F.label, weight: 700, size: 24, tracking: 4, fill: rgba('#ffffff', 0.95), alpha: tcA, shadow: { c: INK, b: 10, y: 2 } });
      const el = Math.max(0, t - t0); const mmn = Math.floor(el / 60); const ss = Math.floor(el % 60); const ff = Math.floor((el % 1) * 60);
      const tc = `${String(mmn).padStart(2, '0')}:${String(ss).padStart(2, '0')}:${String(ff).padStart(2, '0')}`;
      let px = tx + 90;
      for (const chh of tc) { const isCol = chh === ':'; g.text(chh, px + (isCol ? 4 : 8), ty, { family: F.label, weight: 600, size: 24, fill: rgba('#fff', 0.92), align: 'center', alpha: tcA, shadow: { c: INK, b: 10, y: 2 } }); px += isCol ? 10 : 16; }
    }
    // 右上：规格标签
    const spec = `${project.render.width}×${project.render.height} · ${Math.round(project.render.fps)}P`;
    const sa = E(t, t0 + 1.2, 0.4) * a;
    if (sa > 0.01) {
      const bx = dw - mm - 26 - 40; const by = mm + 34;
      g.text(spec, bx - 16, mm + 52, { family: F.label, weight: 600, size: 22, tracking: 3, fill: rgba('#fff', 0.9), align: 'right', alpha: sa, shadow: { c: INK, b: 10, y: 2 } });
      // 电池 c.save(); c.globalAlpha = sa * 0.9; g.strokeRR(bx, by, 34, 18, 4, 'rgba(255,255,255,.9)', 2); g.fillRR(bx + 4, by + 4, 20, 10, 2, 'rgba(255,255,255,.9)'); g.fillRR(bx + 35, by + 6, 3, 6, 1, 'rgba(255,255,255,.9)'); c.restore();
    }
    // 底部：节拍进度条
    const barY = dh - mm - 8; const bx0 = mm + 26; const bx1 = dw - mm - 26; const pa2 = E(t, t0 + 0.5, 0.8) * a;
    if (pa2 > 0.01) {
      c.save(); c.globalAlpha = pa2 * 0.9;
      g.line(bx0, barY, bx1, barY, 'rgba(255,255,255,0.28)', 2);
      const prog = clamp01((t - t0) / (tEnd() - t0)); g.line(bx0, barY, lerp(bx0, bx1, prog), barY, rgba(pal.light, 0.95), 3);
      const nb = Math.floor(totalBeats);
      for (let i = 0; i <= nb; i += 1) {
        const x = lerp(bx0, bx1, (i * spb) / (tEnd() - t0)); const strong = i % 4 === 0;
        g.line(x, barY - (strong ? 9 : 4), x, barY + (strong ? 9 : 4), i <= beatNow(t) ? 'rgba(255,255,255,.95)' : 'rgba(255,255,255,.35)', strong ? 2 : 1);
      }
      const hx = lerp(bx0, bx1, prog); g.circle(hx, barY, 6 + 2 * kick, 'rgba(255,255,255,1)');
      c.restore();
      const barNo = Math.min(bars, Math.max(1, grid.barAt(t) )); const lbl = `BAR ${String(Math.max(1, barNo - 0)).padStart(2, '0')} / ${String(bars).padStart(2, '0')}`;
      g.text(lbl, bx1, barY - 18, { family: F.label, weight: 600, size: 18, tracking: 4, fill: rgba('#fff', 0.85), align: 'right', alpha: pa2, shadow: { c: INK, b: 8, y: 2 } });
    }
  }
  function beatNow(t) { return Math.floor(grid.beatAt(t)); }
  function S_lastBeat() { return B(S.last); }
  function tEnd() { return D; }

  // ---------------------------------------------------------------- 背景大字（预热）
  function numberTease(f, g, c, t, dw, dh, M) {
    const hn = heroSeg && heroSeg.tag.number; if (!hn) return;
    const a0 = Math.max(B(4.5), heroSeg.t0 - spb * 3.5); const a1 = heroSeg.t0;
    if (t < a0 || t > a1 + 0.12) return;
    const p = clamp01((t - a0) / (a1 - a0)); const alpha = ease.inQuad(p) * 0.9 * (1 - smoothstep(a1 - 0.02, a1 + 0.1, t));
    const size = 760 * (1.25 - 0.25 * ease.outCubic(p));
    c.save(); c.globalAlpha = alpha * 0.55;
    c.font = `italic ${F.numberWeight || 900} ${size}px "${F.number}"`; c.textAlign = 'center'; c.textBaseline = 'alphabetic'; c.lineWidth = 4; c.strokeStyle = rgba(pal.light, 0.9); c.letterSpacing = '8px';
    c.strokeText(hn, dw * 0.46, dh * 0.72); c.restore();
  }

  // ---------------------------------------------------------------- 冲击波
  function rings(f, g, c, t, dw, dh) {
    const list = [[B(S.drop), dw * 0.3, dh * 0.62, 1.0], [B(S.accent), dw / 2, dh / 2, 0.7], [B(S.credit), dw * 0.82, dh / 2, 0.8], [B(S.last), dw / 2, dh * 0.55, 1.15]];
    for (const [tb, x, y, sc2] of list) {
      const d = t - tb; if (d < 0 || d > 1.1) continue;
      const k = ease.outExpo(clamp01(d / 0.95)); const r = 40 + 1500 * k * sc2; const a = (1 - clamp01(d / 1.0)) ;
      c.save(); c.globalAlpha = a * 0.9; g.ring(x, y, r, rgba('#ffffff', 1), 5 * (1 - k) + 1.5); c.globalAlpha = a * 0.55; g.ring(x, y, r * 0.92, rgba(pal.light, 1), 10 * (1 - k) + 2); c.restore();
    }
  }

  // ---------------------------------------------------------------- 线路号（核心）
  function numberLayer(g, L, tg, echo, shineP) {
    const c = L.ctx; const size = 300; const fam = F.number; const wgt = F.numberWeight || 900; const it = F.numberItalic !== false;
    const o = { family: fam, weight: wgt, italic: it, size, tracking: 6 }; const nm = tg.number; const sf = tg.suffix;
    const w = g.measure(nm, o, c); const x = 60; const y = 380;
    const sufSize = 150; const so = { family: F.cn, weight: 900, size: sufSize, tracking: 0 };
    for (let i = 14; i >= 1; i--) g.text(nm, x + i * 1.15, y + i * 1.25, { ...o, fill: i > 8 ? 'rgba(4,28,60,0.55)' : 'rgba(6,40,88,0.95)' }, c);
    for (let k = 3; k >= 1; k--) g.text(nm, x - k * 20 * echo, y - k * 11 * echo, { ...o, fill: null, stroke: rgba(pal.light, 0.55 / k), strokeW: 3 }, c);
    g.text(nm, x, y, { ...o, fill: null, stroke: 'rgba(255,255,255,0.95)', strokeW: 9 }, c);
    const grd = g.lin(0, y - 215, 0, y, [[0, '#ffffff'], [0.42, '#eef9ff'], [0.75, pal.light], [1, pal.accent]], c);
    g.text(nm, x, y, { ...o, fill: grd }, c);
    c.save(); c.globalCompositeOperation = 'source-atop';
    const hl = g.lin(0, y - 215, 0, y - 80, [[0, 'rgba(255,255,255,0.7)'], [1, 'rgba(255,255,255,0)']], c); c.fillStyle = hl; c.fillRect(0, y - 230, w + 140, 150);
    if (shineP > 0 && shineP < 1) {
      const sx = lerp(-120, w + 160, shineP); const sg = c.createLinearGradient(sx - 90, 0, sx + 90, 0); sg.addColorStop(0, 'rgba(255,255,255,0)'); sg.addColorStop(0.5, 'rgba(255,255,255,0.95)'); sg.addColorStop(1, 'rgba(255,255,255,0)');
      c.save(); c.translate(sx, y - 110); c.transform(1, 0, -0.35, 1, 0, 0); c.translate(-sx, -(y - 110)); c.fillStyle = sg; c.fillRect(sx - 90, y - 260, 180, 320); c.restore();
    }
    c.restore();
    if (sf) {
      const sx2 = x + w + 18; const sy = y - 2;
      for (let i = 8; i >= 1; i--) g.text(sf, sx2 + i * 1.0, sy + i * 1.1, { ...so, fill: 'rgba(6,40,88,0.9)' }, c);
      g.text(sf, sx2, sy, { ...so, fill: null, stroke: 'rgba(255,255,255,0.95)', strokeW: 7 }, c);
      g.text(sf, sx2, sy, { ...so, fill: g.lin(0, sy - 130, 0, sy, [[0, '#ffffff'], [1, pal.light]], c) }, c);
    }
    return { w: w + (sf ? sufSize + 30 : 0) };
  }

  // 注意：以下均为 function 声明（return 之后只有声明会被提升）
  function finPos(dh) { const baseline = dh * 0.6; return { baseline, route: baseline + 126 }; }
  function dockRouteY(dh) { return dh - 166; }
  function creditDim(t, pFin) { const on = E(t, B(S.credit - 1), spb * 2, ease.inCubic); const off = E(t, B(S.finale + 0.5), spb * 1.2, ease.outCubic); return 1 - 0.45 * on * (1 - off) * (1 - pFin); }
  function exitOf(q, t) { return q.t1 >= D - 0.02 ? 0 : ease.inCubic(clamp01((t - (q.t1 - 0.16)) / 0.16)); }
  function pFinOf(q, t) {
    if (q.finale) return 1;
    if (q.t1 >= D - 0.02) return ease.inOutCubic(clamp01((t - B(S.finale + 4)) / (spb * 2)));
    return 0;
  }

  function drawCards(f, g, c, t, dw, dh, M, kick, a) {
    for (let i = 0; i < segs.length; i++) {
      const q = segs[i]; if (!q.show || t < q.t0 - 0.02 || t > q.t1 + 0.02) continue;
      drawNumberCard(f, g, c, t, dw, dh, M, kick, a, q, i); drawRouteCard(f, g, c, t, dw, dh, M, a, q);
    }
  }

  function drawNumberCard(f, g, c, t, dw, dh, M, kick, a, q, idx) {
    const tg = q.tag; if (!has(tg.number)) return;
    const inT = t - q.t0 - (q.lead || 0); if (inT < 0) return; const segBeats = (q.t1 - q.t0) / spb; const bigBeats = q.hero ? Math.max(1.2, Math.min(4, segBeats * 0.42)) : 0; const dockBeats = Math.max(0.8, Math.min(2.4, segBeats - bigBeats - 0.5)); const pFin = pFinOf(q, t);
    const lay = Math.min(1, dw / 1500); const sDock = 0.60 * lay; const sCenter = 1.30 * lay; const sFin = 1.12 * lay;
    const slam = clamp01(inT / 0.34); const slamScale = lerp(1.9, 1, ease.outBack(slam, 1.1));
    const pDock = bigBeats ? ease.inOutCubic(clamp01((inT - bigBeats * spb) / (spb * dockBeats))) : 1;
    const dockX = M + 6; const dockTop = dh - 296 - 380 * sDock; const cenX = dw * 0.12; const cenY = dh * 0.20;
    const echo = 0.4 + 1.2 * (inT < 0.6 ? 1 - inT / 0.6 : 0) + 0.5 * kick;
    const barPos = grid.beatAt(t) / 4; const sh = clamp01(barPos - Math.floor(barPos)) / 0.34; const shineOn = inT > 0.55 ? (sh < 1 ? sh : 0) : clamp01((inT - 0.1) / 0.45);
    const L = g.layer('num' + (idx % 2), 1100, 520); const wTot = numberLayer(g, L, tg, echo, shineOn).w;
    let scale = lerp(sCenter, sDock, pDock); let x = lerp(cenX, dockX, pDock); let y = lerp(cenY, dockTop, pDock);
    if (pFin > 0) { const fb = finPos(dh).baseline; const fx = dw / 2 - (60 + wTot / 2) * sFin; const fy = fb - 380 * sFin; scale = lerp(scale, sFin, pFin); x = lerp(x, fx, pFin); y = lerp(y, fy, pFin); }
    scale *= slamScale * (1 + 0.012 * kick * (pDock > 0.5 ? 1 : 0.4));
    const dim = creditDim(t, pFin);
    const pOut = exitOf(q, t); x -= 60 * pOut;
    const showA = a * ease.outCubic(clamp01(inT / 0.06)) * (1 - pOut) * dim;
    c.save(); if (slam < 1) c.filter = `blur(${(1 - slam) * 14 * g.u}px)`;
    c.shadowColor = INK; c.shadowBlur = 36 * g.u; c.shadowOffsetY = 10 * g.u;
    g.drawLayer(L, x, y, { alpha: showA, scale, rot: pFin > 0 ? 0 : (1 - slam) * -0.04 });
    c.restore();
  }

  // ---------------------------------------------------------------- 线路图
  function drawRouteCard(f, g, c, t, dw, dh, M, a, q) {
    const tg = q.tag; const hasFrom = has(tg.from); const hasTo = has(tg.to); if (!hasFrom && !hasTo) return;
    const len = q.t1 - q.t0; const k = Math.max(0.4, Math.min(1, len / (7 * spb)));
    const segB = len / spb; const heroBig = q.hero ? Math.max(1.2, Math.min(4, segB * 0.42)) : 0;
    const base = q.t0 + (q.lead || 0) + (q.hero ? heroBig + 0.4 : 0.8 * k) * spb; const B2 = (n) => base + n * spb * k;
    const inA = E(t, base, spb * 2.5 * k, ease.outCubic); if (inA <= 0.001) return;
    const pFin = pFinOf(q, t);
    const outA = creditDim(t, pFin) * (1 - exitOf(q, t));
    const aa = a * inA * outA;
    const w = Math.min(680, dw - M * 2); const fp = finPos(dh);
    const baseX = lerp(M + 8, dw / 2 - w / 2, pFin); const baseY = lerp(dockRouteY(dh), fp.route, pFin);
    const lx0 = baseX; const lx1 = baseX + w; const ly = baseY - 56; const cx = (lx0 + lx1) / 2;
    const draw = ease.outCubic(clamp01((t - base) / (spb * 3 * k)));
    c.save(); c.globalAlpha = aa;
    const lab = { family: F.label, weight: 600, size: 18, tracking: 6, fill: rgba(pal.light, 1), shadow: { c: INK, b: 8, y: 2 } };
    if (hasFrom) g.text(tg.bidir ? 'TERMINAL' : 'FROM', lx0, ly - 26, { ...lab, alpha: E(t, B2(1), 0.3) });
    if (hasTo) g.text(tg.bidir ? 'TERMINAL' : 'TO', lx1, ly - 26, { ...lab, align: 'right', alpha: E(t, B2(1.5), 0.3) });
    c.save(); c.shadowColor = rgba(pal.accent, 0.8); c.shadowBlur = 14 * g.u;
    const lg = g.lin(lx0, 0, lx1, 0, [[0, hasFrom ? 'rgba(255,255,255,1)' : 'rgba(255,255,255,0)'], [1, rgba(pal.light, 1)]], c);
    g.line(lx0, ly, lerp(lx0, lx1, draw), ly, lg, 4); c.restore();
    const drawn = lerp(lx0, lx1, draw);
    if (tg.bidir) {                                   // 双向线路：箭头由中心向两端流动
      for (let x = lx0 + 36; x < drawn - 28; x += 28) {
        const left = x < cx; const ph = Math.abs(x - cx) / 46 - t * 7; const al = 0.30 + 0.70 * Math.pow(Math.max(0, Math.sin(ph * 1.2)), 2);
        c.beginPath(); if (left) { c.moveTo(x + 4, ly - 6); c.lineTo(x - 3, ly); c.lineTo(x + 4, ly + 6); } else { c.moveTo(x - 4, ly - 6); c.lineTo(x + 3, ly); c.lineTo(x - 4, ly + 6); }
        c.strokeStyle = `rgba(255,255,255,${al.toFixed(3)})`; c.lineWidth = 2; c.stroke();
      }
    } else {
      const off = (t * 70) % 28; c.save(); c.globalAlpha = aa * 0.9;
      for (let x = lx0 + 40 + off; x < drawn - 30; x += 28) { c.beginPath(); c.moveTo(x - 4, ly - 6); c.lineTo(x + 3, ly); c.lineTo(x - 4, ly + 6); c.strokeStyle = 'rgba(255,255,255,.85)'; c.lineWidth = 2; c.stroke(); }
      c.restore();
    }
    const nodeA = ease.outBack(clamp01((t - B2(0.3)) / 0.35), 1.4); const nodeB = ease.outBack(clamp01((t - B2(2.6)) / 0.35), 1.4);
    const nodes = []; if (hasFrom) nodes.push([lx0, nodeA]); if (hasTo) nodes.push([lx1, nodeB]);
    for (const [nx, na] of nodes) { if (na <= 0) continue; g.circle(nx, ly, 13 * na, 'rgba(255,255,255,1)'); g.ring(nx, ly, 20 * na, rgba(pal.light, 0.9), 3); }
    const travel = clamp01((t - B2(1.0)) / (spb * k * 8)); const loop = travel < 1 ? ease.inOutSine(travel) : 0.5 + 0.5 * Math.sin((t - base) * 0.9);
    const bxp = lerp(lx0 + 56, lx1 - 100, loop); c.save(); c.shadowColor = INK; c.shadowBlur = 10 * g.u; g.busIcon(bxp, ly - 40, 64, 'rgba(255,255,255,0.98)', { wheelRot: t * 10, fill: rgba(pal.deep, 0.35), lw: 2.5 }); c.restore();
    const maxNameW = w * (hasFrom && hasTo ? 0.48 : 0.9);
    const nameFit = (s2) => { let size = 46; const wv = g.measure(s2, { family: F.cn, weight: 800, size, tracking: 2 }); if (wv > maxNameW) size = Math.max(24, size * maxNameW / wv); return size; };
    const rev = (s2, tt, align, x) => {
      const p = E(t, tt, 0.5, ease.outCubic); if (p <= 0) return; const sl = (1 - p) * 26;
      g.text(s2, x + (align === 'right' ? sl : -sl), ly + 60, { family: F.cn, weight: 800, size: nameFit(s2), tracking: 2, fill: '#ffffff', shadow: { c: INK, b: 18, y: 4 }, align, alpha: p });
    };
    if (hasFrom) rev(tg.from, B2(1.2), 'left', lx0);
    if (hasTo) rev(tg.to, B2(2.0), 'right', lx1);
    if (has(tg.via)) { const p = E(t, B2(3), 0.5); g.text('VIA  ' + tg.via, cx, ly + 104, { family: F.cn, weight: 500, size: 24, tracking: 3, fill: rgba(pal.pale, 0.95), align: 'center', alpha: p * 0.9, shadow: { c: INK, b: 10, y: 2 } }); }
    c.restore();
  }

  // ---------------------------------------------------------------- 车辆信息卡
  function drawChips(f, g, c, t, dw, dh, M, a) {
    if (!chipList.length) return;
    const a0 = B(S.chips); const a1 = B(S.credit - 0.5);
    if (t < a0 || t > a1 + 0.4) return;
    const cw = 470; const ch = 88; const gap = 16; const x = dw - M - cw; const y0 = 150;
    chipList.forEach((cp, i) => {
      const ti = a0 + i * spb * 0.5; const p = E(t, ti, 0.5, ease.outCubic); const q = 1 - E(t, a1 - 0.35 + i * 0.04, 0.35, ease.inCubic);
      const k = p * q; if (k <= 0.001) return;
      const y = y0 + i * (ch + gap); const slide = (1 - p) * 120 + (1 - q) * 60;
      const gx = x + slide;
      f.glass.push({ x: gx, y, w: cw, h: ch, r: 18, tint: [0.03, 0.10, 0.20, 0.34], edge: 0.9, strength: k * a });
      c.save(); c.globalAlpha = a * k;
      g.strokeRR(gx, y, cw, ch, 18, 'rgba(255,255,255,0.28)', 1.5); g.fillRR(gx + 12, y + 20, 4, ch - 40, 2, rgba(pal.light, 1));
      g.text(cp.k, gx + 32, y + 34, { family: F.label, weight: 600, size: 17, tracking: 5, fill: rgba(pal.light, 1), shadow: { c: INK, b: 6, y: 1 } });
      g.text(cp.zh, gx + cw - 22, y + 34, { family: F.cn, weight: 500, size: 17, tracking: 2, fill: rgba('#fff', 0.6), align: 'right' });
      if (cp.kind === 'plate') {
        const pw = Math.min(cw - 64, 250); g.fillRR(gx + 32, y + 42, pw, 36, 7, g.lin(gx, y, gx, y + 80, [[0, '#d6f2e0'], [1, '#79d6a0']], c));
        g.strokeRR(gx + 32, y + 42, pw, 36, 7, 'rgba(8,60,40,0.8)', 2);
        g.text(cp.v, gx + 32 + pw / 2, y + 70, { family: F.number, weight: 700, size: 33, tracking: 3, fill: '#0b3a28', align: 'center' });
      } else {
        const fam = cp.kind === 'mono' ? F.number : F.cn; const sz = cp.kind === 'mono' ? 38 : 31;
        let size = sz; const maxW = cw - 64; let wv = g.measure(cp.v, { family: fam, weight: 700, size, tracking: 2 }); if (wv > maxW) size = Math.max(18, size * maxW / wv);
        g.text(cp.v, gx + 32, y + 72, { family: fam, weight: cp.kind === 'mono' ? 700 : 600, size, tracking: 2, fill: '#fff', shadow: { c: INK, b: 12, y: 2 } });
      }
      c.restore();
    });
  }

  // ---------------------------------------------------------------- 曲目信息
  function drawCredit(f, g, c, t, dw, dh, M, au, a) {
    if (!jpTitle) return;
    const a0 = B(S.credit); const a1 = B(S.finale + 0.5);
    if (t < a0 - 0.1 || t > a1 + 0.5) return;
    const inP = E(t, a0, spb * 1.5, ease.outCubic); const outP = 1 - E(t, a1 - 0.4, 0.4, ease.inCubic);
    const k = inP * outP * a; if (k <= 0.001) return;
    const Mx = dw < 900 ? 56 : M; const narrow = dw < 1500;   // 竖屏 / 方形：面板与唱片按可用宽度收缩（16:9 及更宽时与原先完全一致）
    const pw = narrow ? Math.round(Math.max(210, Math.min(340, dw * 0.34))) : 340; const ph = 790; const px = dw - Mx - pw + (1 - inP) * 160; const py = 150;
    f.glass.push({ x: px, y: py, w: pw, h: ph, r: 26, tint: [0.03, 0.10, 0.20, 0.30], edge: 0.95, strength: k });
    c.save(); c.globalAlpha = k; g.strokeRR(px, py, pw, ph, 26, 'rgba(255,255,255,0.26)', 1.5);
    g.text('NOW PLAYING', px + pw / 2, py + 50, { family: F.label, weight: 600, size: 20, tracking: 6, fill: rgba(pal.light, 1), align: 'center', shadow: { c: INK, b: 8, y: 1 } });
    g.line(px + 40, py + 70, px + pw - 40, py + 70, 'rgba(255,255,255,0.3)', 1.5);
    // 竖排曲名
    const chars = Array.from(jpTitle).length; const step = Math.min(64, (ph - 190) / chars); const size = step * 0.86;
    const reveal = E(t, a0 + spb * 0.8, spb * 5, ease.outCubic);
    const grd = g.lin(0, py + 100, 0, py + 100 + chars * step, [[0, '#ffffff'], [1, pal.light]]);
    drawVertical(g, jpTitle, px + pw - 78, py + 120, size, step, { family: F.jp, weight: 800, fill: grd, shadow: { c: INK, b: 16, y: 3 }, alpha: 1 }, reveal, c);
    // 作者：相同姓名合并（作词·作曲·编曲 メル）
    const roles = []; const add = (r, n) => { if (has(n)) roles.push([r, String(n).trim()]); };
    add('作词', info.lyricist); add('作曲', info.composer); add('编曲', info.arranger); add('演唱', has(info.vocal) ? info.vocal : info.songArtist);
    const groups = []; for (const [r, n] of roles) { const g1 = groups.find((x) => x.n === n); if (g1) g1.r.push(r); else groups.push({ n, r: [r] }); }
    const maxG = groups.slice(0, narrow ? Math.max(1, Math.floor((pw - 200) / 78) + 1) : 3);
    maxG.forEach((gp, i) => {
      const p = E(t, a0 + spb * (3 + i * 0.8), 0.5); if (p <= 0) return; const cx2 = px + pw - 78 - 82 - i * 78;
      const label = gp.r.join('·'); const nameSize = Math.min(34, (ph - 300) / Math.max(2, Array.from(gp.n).length + 1) / 1.05);
      drawVertical(g, label, cx2 + 26, py + 120, 21, 25, { family: F.cn, weight: 600, fill: rgba(pal.light, 1), shadow: { c: INK, b: 6, y: 1 } }, p, c);
      drawVertical(g, gp.n, cx2 - 12, py + 120, nameSize, nameSize * 1.1, { family: F.jp, weight: 700, fill: '#fff', shadow: { c: INK, b: 10, y: 1 } }, p, c);
    });
    const artist = has(info.songArtist) ? info.songArtist : '';
    if (artist) g.text(artist, px + pw / 2, py + ph - 36, { family: F.jp, weight: 600, size: 24, tracking: 2, fill: rgba('#fff', 0.92), align: 'center', alpha: E(t, a0 + spb * 4, 0.5), shadow: { c: INK, b: 10, y: 2 } });
    c.restore();
    drawDisc(f, g, c, t, M, a0, a1, au, a, dw);
  }

  function drawDisc(f, g, c, t, M, a0, a1, au, a, dw) {
    const cover = assets.cover; const inP = E(t, a0 + spb * 1.0, spb * 1.6, ease.outBack); const outP = 1 - E(t, a1 - 0.4, 0.4, ease.inCubic);
    const k = inP * outP * a; if (k <= 0.001) return;
    const cy = 330; let cx = M + 150; let r = 112; let availText = Infinity;
    if (dw < 1500) {                                   // 竖屏 / 方形：唱片按“面板左侧的可用宽度”缩小；放不下就不画
      const Mx = dw < 900 ? 56 : M; const pwN = Math.round(Math.max(210, Math.min(340, dw * 0.34))); const pxN = dw - Mx - pwN;
      r = Math.min(112, ((pxN - 24 - Mx) - 92) / 2); if (r < 44) return;
      cx = Mx + r + 46; availText = pxN - 24 - (cx + r + 52);
    }
    c.save(); c.globalAlpha = k;
    // EQ 圆环
    const n = 56; for (let i = 0; i < n; i++) {
      const ang = (i / n) * TAU - Math.PI / 2; const w = eqWeight[i]; const band = w < 0.34 ? au.bass : w < 0.7 ? au.mid : au.high;
      const hgt = 6 + 34 * (0.25 + 0.75 * band) * (0.45 + 0.55 * Math.abs(Math.sin(t * (2 + w * 6) + eqPhase[i])));
      const x0 = cx + Math.cos(ang) * (r + 12); const y0 = cy + Math.sin(ang) * (r + 12); const x1 = cx + Math.cos(ang) * (r + 12 + hgt); const y1 = cy + Math.sin(ang) * (r + 12 + hgt);
      g.line(x0, y0, x1, y1, rgba(pal.light, 0.9), 3);
    }
    // 唱片
    c.save(); c.translate(cx, cy); c.rotate(t * 0.9); c.beginPath(); c.arc(0, 0, r, 0, TAU); c.clip();
    c.fillStyle = '#071a30'; c.fillRect(-r, -r, r * 2, r * 2);
    if (cover) {
      const cw = cover.width, chh = cover.height; const crop = Math.min(cw, chh * 0.9); const sx = (cw - crop) / 2; const sy = (chh - crop) / 2 + chh * 0.02;
      c.drawImage(cover, sx, sy, crop, crop * 0.9, -r, -r, r * 2, r * 2);
      if (th.coverTint !== false) { c.globalCompositeOperation = 'color'; c.fillStyle = rgba(pal.accent, 0.85); c.fillRect(-r, -r, r * 2, r * 2); c.globalCompositeOperation = 'source-over'; }
    }
    for (let i = 1; i < 7; i++) g.ring(0, 0, r * (0.35 + i * 0.1), 'rgba(255,255,255,0.10)', 1);
    const sh = c.createLinearGradient(-r, -r, r, r); sh.addColorStop(0, 'rgba(255,255,255,0.45)'); sh.addColorStop(0.35, 'rgba(255,255,255,0)'); sh.addColorStop(0.7, 'rgba(255,255,255,0)'); sh.addColorStop(1, 'rgba(255,255,255,0.25)'); c.fillStyle = sh; c.fillRect(-r, -r, r * 2, r * 2);
    c.restore();
    g.ring(cx, cy, r, 'rgba(255,255,255,0.8)', 3); g.circle(cx, cy, 14, '#0a1f38'); g.ring(cx, cy, 14, 'rgba(255,255,255,0.9)', 2); g.circle(cx, cy, 4, 'rgba(255,255,255,0.9)');
    // 标签文字（右侧空间不足 240 时省略：竖排面板里已经有同样的信息）
    if (availText >= 240) {
      g.text('♪  BGM', cx + r + 52, cy - 20, { family: F.label, weight: 700, size: 24, tracking: 6, fill: rgba(pal.light, 1), shadow: { c: INK, b: 8, y: 1 } });
      const title = jpTitle; const sz = Math.min(34, 330 / Math.max(6, Array.from(title).length) * 1.25 + 4);
      const to = { family: F.jp, weight: 700, size: Math.max(22, Math.min(34, sz)) }; const tw = g.measure(title, to); if (tw > availText) to.size = to.size * availText / tw;
      g.text(title, cx + r + 52, cy + 24, { ...to, fill: '#fff', shadow: { c: INK, b: 12, y: 2 } });
      if (has(info.songArtist)) { const ao = { family: F.jp, weight: 500, size: 22, tracking: 1 }; const aw = g.measure(info.songArtist, ao); if (aw > availText) ao.size = ao.size * availText / aw; g.text(info.songArtist, cx + r + 52, cy + 62, { ...ao, fill: rgba('#fff', 0.88), shadow: { c: INK, b: 10, y: 1 } }); }
    }
    c.restore();
  }

  // ---------------------------------------------------------------- 终幕
  function drawFinale(f, g, c, t, dw, dh, M, kick, a) {
    const a0 = B(S.finale + 4); if (t < a0) return;
    // 终幕标签：POV 系列名 + 歌名/日期
    const p = E(t, a0 + spb, 0.6); const label = (has(info.series) ? info.series : 'POV').toUpperCase();
    const q = 1 - smoothstep(tEnd() - 0.5, tEnd() - 0.1, t);
    const k = p * q * a; if (k <= 0.001) return;
    const cx = dw / 2; const ty = dh * 0.30;
    c.save(); c.globalAlpha = k;
    g.text(label.split('').join(' '), cx, ty, { family: F.label, weight: 700, size: 30, tracking: 14, fill: rgba(pal.pale, 1), align: 'center', shadow: { c: INK, b: 12, y: 2 } });
    g.line(cx - 160 * p, ty + 22, cx + 160 * p, ty + 22, 'rgba(255,255,255,0.6)', 2);
    if (has(info.tagline)) g.text(info.tagline, cx, dh * 0.88, { family: F.cn, weight: 600, size: 28, tracking: 6, fill: rgba('#fff', 0.92), align: 'center', alpha: E(t, a0 + spb * 3, 0.6), shadow: { c: INK, b: 12, y: 2 } });
    c.restore();
  }
}
