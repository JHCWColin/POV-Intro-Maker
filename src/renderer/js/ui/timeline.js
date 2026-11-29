// 时间线：节拍刻度尺 · 镜头轨（拖动换序 / 拖右缘改时长 / 从素材库拖入）· 音乐波形 · 播放头
import { h, toast, trackPointer } from '../dom.js';
import { TRANS_BY_ID } from '../engine/scene.js';
import { getSeries } from './planner.js';
import * as E from './edit.js';
import { bestWindow } from '../engine/motion.js';
import { newShotId } from '../project.js';

export class Timeline {
  constructor({ store, api, rt, player, els, snapEl, onSelect }) {
    Object.assign(this, { store, api, rt, player, els, snapEl, onSelect });
    this.pps = 60; this.fit = true; this.zoom = 0; this.drag = null;
    this.ruler = els.ruler; this.shotsEl = els.shots; this.wave = els.wave; this.inner = els.inner; this.scroll = els.scroll; this.playhead = els.playhead;
    this.bind();
    store.on((kind, d) => { if (kind === 'load' || (kind === 'change' && (d.structure || d.key === 'music' || d.key === 'duration'))) this.render(); this.drawLabels(); });
    let raf = 0; new ResizeObserver(() => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => this.layout()); }).observe(this.scroll);
  }

  get grid() { return this.player.assets ? this.player.assets.grid : null; }
  get dur() { return this.store.duration; }

  layout() {
    const w = this.scroll.clientWidth - 40; const fitPps = Math.max(8, w / Math.max(1, this.dur));
    this.pps = fitPps * (1 + this.zoom * 7);
    this.render();
  }
  setZoom(z) { const t = this.player.t; this.zoom = z; this.layout(); this.scroll.scrollLeft = Math.max(0, t * this.pps - this.scroll.clientWidth / 2); }

  x(t) { return 12 + t * this.pps; }
  tOf(x) { return Math.max(0, (x - 12) / this.pps); }

  snapT(t, alt) {
    if (!this.snapEl.checked || alt || !this.grid) return t;
    const g = this.grid; const step = this.pps > 200 ? 0.5 : 1; return Math.max(0, g.snap(t, 1 / step));
  }

  // ---------- 绘制 ----------
  render() {
    const dpr = window.devicePixelRatio || 1;
    const W = Math.ceil(this.dur * this.pps) + 40;
    this.inner.style.width = W + 'px';
    this.drawTracks(W, dpr); this.drawShots();
    this.movePlayhead(this.player.t);
  }

  redrawTracks() {
    this.drawTracks(Math.ceil(this.dur * this.pps) + 40, window.devicePixelRatio || 1);
  }

  drawTracks(W, dpr) {
    const style = getComputedStyle(this.ruler);
    const color = (name) => style.getPropertyValue('--' + name).trim();
    const colors = {
      track: color('track'), line: color('line'), tick: color('line2'), label: color('tx3'),
      accent: color('acc'), accent2: color('acc2'), beat: color('beat'), marker: color('warn'),
    };
    this.drawRuler(W, dpr, colors);
    this.drawWave(W, dpr, colors);
  }

  drawRuler(W, dpr, colors) {
    const c = this.ruler; c.width = W * dpr; c.height = 30 * dpr; c.style.width = W + 'px'; c.style.height = '30px';
    const g = c.getContext('2d'); g.scale(dpr, dpr); g.clearRect(0, 0, W, 30);
    g.fillStyle = colors.track; g.fillRect(0, 0, W, 30);
    g.font = '600 10px "Barlow Condensed", sans-serif'; g.textBaseline = 'top';
    const grid = this.grid;
    // 秒刻度
    const stepS = this.pps > 140 ? 0.5 : this.pps > 50 ? 1 : 2;
    for (let s = 0; s <= this.dur + 1e-6; s += stepS) {
      const x = this.x(s); const major = Math.abs(s - Math.round(s)) < 1e-6;
      g.strokeStyle = major ? colors.tick : colors.line; g.beginPath(); g.moveTo(x + 0.5, major ? 16 : 22); g.lineTo(x + 0.5, 30); g.stroke();
      if (major) { g.fillStyle = colors.label; g.fillText(s.toFixed(0) + 's', x + 3, 17); }
    }
    if (grid) {
      const nb = Math.floor((this.dur - grid.t0) / grid.spb);
      for (let i = 0; i <= nb; i++) {
        const t = grid.beatTime(i); const x = this.x(t); const bar = i % grid.bpbar === 0;
        g.strokeStyle = bar ? colors.accent : colors.beat; g.lineWidth = 1;
        g.beginPath(); g.moveTo(x + 0.5, bar ? 3 : 8); g.lineTo(x + 0.5, bar ? 15 : 13); g.stroke();
        if (bar && this.pps * grid.barDur > 38) { g.fillStyle = colors.accent; g.fillText(String(i / grid.bpbar + 1), x + 3, 2); }
      }
    }
  }

  drawWave(W, dpr, colors) {
    const c = this.wave; const H = 84; c.width = W * dpr; c.height = H * dpr; c.style.width = W + 'px'; c.style.height = H + 'px';
    const g = c.getContext('2d'); g.scale(dpr, dpr); g.clearRect(0, 0, W, H);
    g.fillStyle = colors.track; g.fillRect(this.x(0), 0, this.dur * this.pps, H);
    const an = this.player.assets && this.player.assets.analysis; const m = this.store.p.music; const grid = this.grid;
    if (an && an.peaks) {
      const pk = an.peaks; const rate = an.peakRate; const mid = H / 2; const off = m.start || 0;
      const col = g.createLinearGradient(0, 0, 0, H); col.addColorStop(0, colors.accent); col.addColorStop(0.5, colors.accent2); col.addColorStop(1, colors.accent);
      g.fillStyle = col; const x0 = Math.floor(this.x(0)); const x1 = Math.ceil(this.x(this.dur));
      for (let x = x0; x < x1; x += 1) {
        const t = (x - 12) / this.pps; const a = Math.floor((t + off) * rate); const b = Math.max(a + 1, Math.floor((t + off + 1 / this.pps) * rate)); let mx = 0;
        for (let i = a; i < b && i < pk.length; i++) if (pk[i] > mx) mx = pk[i];
        const hh = Math.min(1, Math.pow(mx, 0.7) * 1.15) * (mid - 3); g.globalAlpha = 0.92; g.fillRect(x, mid - hh, 1, Math.max(1, hh * 2));
      }
      g.globalAlpha = 1;
    } else { g.fillStyle = colors.label; g.font = '12px sans-serif'; g.fillText(m.path ? '正在分析音乐…' : '未选择音乐', this.x(0) + 8, 24); }
    if (grid) {
      const nb = Math.floor((this.dur - grid.t0) / grid.spb);
      for (let i = 0; i <= nb; i++) { const x = this.x(grid.beatTime(i)); g.strokeStyle = i % grid.bpbar === 0 ? colors.beat : colors.line; g.beginPath(); g.moveTo(x + 0.5, 0); g.lineTo(x + 0.5, H); g.stroke(); }
    }
    // 歌词：前奏结束
    if (m.introEnd) { const x = this.x(m.introEnd - (m.start || 0)); if (x < W) { g.strokeStyle = colors.marker; g.setLineDash([4, 3]); g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke(); g.setLineDash([]); g.fillStyle = colors.marker; g.font = '11px sans-serif'; g.fillText('歌词开始', x - 50, 12); } }
  }

  drawShots() {
    const el = this.shotsEl; el.replaceChildren(); const shots = this.store.shotsSorted(); const cl = this.store.clipsById();
    if (!shots.length) {
      el.append(h('div', { class: 'tl-empty', style: { width: Math.max(0, this.scroll.clientWidth - 40) + 'px' } },
        '将素材拖到时间线，或使用「一键编排」'));
    }
    for (const s of shots) {
      const clip = cl.get(s.clipId); const r = clip ? this.rt.get(clip.id) : null; const x = this.x(s.cut); const w = Math.max(6, s.dur * this.pps);
      const tr = s.trans && TRANS_BY_ID[s.trans.type];
      const node = h('div', { class: 'shot' + (this.store.ui.selShot === s.id ? ' sel' : ''), dataset: { id: s.id }, style: { left: x + 'px', width: Math.max(4, w - 2) + 'px' } },
        s.trans ? h('div', { class: 'tr-badge', title: '转场：' + (tr ? tr.name : s.trans.type) }) : null,
        h('div', { class: 'sl2' }, `${(s.dur).toFixed(2)}s${s.speed && s.speed !== 1 ? ' · ' + s.speed + '×' : ''}${tr ? ' · ' + tr.name : ''}`),
        h('div', { class: 'sl1' }, (clip ? (clip.tag && clip.tag.number ? clip.tag.number + '路 · ' : '') + clip.name.replace(/^微信影片/, '') : '（素材丢失）')),
        h('div', { class: 'handle', title: '拖动调整时长' }));
      if (r && r.poster) { node.style.backgroundImage = `url("${this.api.mediaUrl(r.poster)}")`; node.style.backgroundSize = 'auto 100%'; }
      el.append(node);
    }
  }
  drawLabels() { const n = this.store.p.shots.length; this.els.info.textContent = `${n} 个镜头 · ${this.dur.toFixed(2)}s${this.grid ? ' · ' + this.grid.bpm.toFixed(1) + ' BPM' : ''}`; }
  movePlayhead(t) { this.playhead.style.left = this.x(t) + 'px'; }

  follow(t) {
    this.movePlayhead(t); if (!this.player.playing) return;
    const x = this.x(t); const sl = this.scroll.scrollLeft; const w = this.scroll.clientWidth;
    if (x > sl + w - 60 || x < sl) this.scroll.scrollLeft = Math.max(0, x - 80);
  }

  // ---------- 交互 ----------
  /** 节拍网格（换序时用于处理“前导”）；snapGrid 仅在吸附开启（且未按 Alt）时给出 */
  beatGrid() { return this.grid ? { t0: this.grid.t0, spb: this.grid.spb } : null; }
  snapGrid(altKey) { return this.grid ? { t0: this.grid.t0, spb: this.grid.spb, div: this.pps > 200 ? 2 : 1, snap: !!(this.snapEl.checked && !altKey) } : null; }

  /** 先在副本上试运行；成功才真正提交（不会产生空的撤销步骤） */
  edit(fn, opts) {
    const probe = { shots: JSON.parse(JSON.stringify(this.store.p.shots)), music: this.store.p.music };
    if (!fn(probe)) return false;
    this.store.update((p) => { fn(p); }, opts);
    return true;
  }

  bind() {
    const seekFromEvent = (e) => { const r = this.inner.getBoundingClientRect(); this.player.seek(Math.max(0, Math.min(this.dur, this.tOf(e.clientX - r.left)))); };
    this.ruler.addEventListener('pointerdown', (e) => { seekFromEvent(e); trackPointer(e, { move: seekFromEvent }); });
    this.wave.addEventListener('pointerdown', (e) => { seekFromEvent(e); trackPointer(e, { move: seekFromEvent }); });
    this.scroll.addEventListener('wheel', (e) => { if (e.ctrlKey) { e.preventDefault(); const z = Math.max(0, Math.min(1, this.zoom - e.deltaY * 0.0012)); this.els.zoomInput.value = z; this.setZoom(z); } else if (!e.shiftKey && Math.abs(e.deltaY) > Math.abs(e.deltaX)) { this.scroll.scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });

    this.shotsEl.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const node = e.target.closest('.shot'); if (!node) return; const id = node.dataset.id; if (!this.store.shot(id)) return;
      const handle = !!e.target.closest('.handle'); const rect = this.inner.getBoundingClientRect();
      this.drag = { id, handle, startX: e.clientX, moved: false };
      this.select(id);                       // 会重建镜头节点；拖动监听挂在 window 上，不依赖被按下的节点
      trackPointer(e, { target: this.shotsEl, move: (ev) => this.onDrag(ev, rect), up: () => this.endDrag() });
    });

    // 从素材库拖入
    const over = (e) => { if ([...e.dataTransfer.types].includes('application/x-pov-clip')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } };
    this.scroll.addEventListener('dragover', over);
    this.scroll.addEventListener('drop', async (e) => {
      const id = e.dataTransfer.getData('application/x-pov-clip'); if (!id) return; e.preventDefault();
      const r = this.inner.getBoundingClientRect(); const t = this.snapT(this.tOf(e.clientX - r.left), e.altKey); await this.insertClip(id, t);
    });
  }

  select(id) { this.store.ui.selShot = id; this.drawShots(); if (this.onSelect) this.onSelect(id); const s = this.store.shot(id); if (s) this.player.seek(Math.min(this.dur, s.cut + Math.min(0.2, s.dur / 2))); }

  onDrag(ev, rect) {
    const d = this.drag; if (!d) return; if (Math.abs(ev.clientX - d.startX) > 3) d.moved = true; if (!d.moved) return;
    const t = this.tOf(ev.clientX - rect.left);
    if (d.handle) { const sg = this.snapGrid(ev.altKey); this.edit((p) => E.trimEdge(p, d.id, t, sg), { key: 'trim:' + d.id, structure: true }); return; }
    // 重新排序：指针时间落在哪个镜头上，就换到那个位置
    const shots = this.store.shotsSorted(); const target = shots.find((q) => t >= q.cut && t < q.cut + q.dur);
    if (target && target.id !== d.id) { const ti = shots.findIndex((q) => q.id === target.id); const g = this.beatGrid(); this.edit((p) => E.reorder(p, d.id, ti, g), { key: 'move', structure: true }); }
  }
  endDrag() { this.drag = null; this.render(); }

  // ---------- 操作 ----------
  async insertClip(clipId, t) {
    const clip = this.store.clip(clipId); if (!clip) return; const grid = this.grid; const spb = grid ? grid.spb : 0.5; const len = spb * 4;
    let srcIn = Math.min(clip.info.duration * 0.3, Math.max(0, clip.info.duration - len - 0.2));
    const cached = !!(this.rt.get(clip.id) && this.rt.get(clip.id).series);
    if (!cached) toast('正在分析这段素材里公交占屏最大的位置…（首次拖入需要几秒到十几秒）', 'info', 4500);
    try { const ser = await getSeries(this.api, this.rt, clip); const w = bestWindow(ser, len + 0.2, { from: 0 }); if (w) srcIn = w.start; } catch (_) { /* 使用默认入点 */ }
    const id = newShotId(); const g = this.beatGrid();
    const shot = { id, clipId, srcIn: +srcIn.toFixed(3), dur: +len.toFixed(4), speed: 1, cam: { move: 'push', amount: 1, shake: 0.32 }, focus: [0.5, 0.55], trans: { type: 'flash', dur: 0.26 } };
    if (!this.edit((p) => E.overwriteInsert(p, JSON.parse(JSON.stringify(shot)), t, g), { structure: true })) { toast('这个位置放不下新镜头（太靠近片尾）', 'warn'); return; }
    if (this.store.shot(id)) { this.store.ui.selShot = id; this.drawShots(); this.onSelect && this.onSelect(id); }
  }

  splitAtPlayhead() {
    const t = this.player.t; const s = this.store.shotsSorted().find((q) => t > q.cut + 0.1 && t < q.cut + q.dur - 0.1); if (!s) return false;
    const tt = this.snapEl.checked && this.grid ? this.grid.snap(t, 1) : t;
    return this.edit((p) => E.splitAt(p, s.id, tt, this.beatGrid()), { structure: true });
  }

  deleteSelected() {
    const id = this.store.ui.selShot; if (!id) return false;
    if (!this.edit((p) => E.removeShot(p, id, this.beatGrid()), { structure: true })) return false;
    this.store.ui.selShot = null; this.drawShots(); this.onSelect && this.onSelect(null); return true;
  }

  moveSelected(dir) {
    const id = this.store.ui.selShot; if (!id) return false; const g = this.beatGrid();
    return this.edit((p) => E.moveBy(p, id, dir, g), { structure: true });
  }
}
