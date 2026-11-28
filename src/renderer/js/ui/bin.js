// 素材库：导入 / 探测 / 代理生成队列 / 列表 / 拖拽
import { h, clear, toast, fmtDur, basename, modal, button, textInput, row } from '../dom.js';
import { newClipId } from '../project.js';

const VIDEO_EXT = ['.mp4', '.mov', '.mkv', '.m4v', '.avi', '.webm', '.mts', '.m2ts', '.wmv', '.flv', '.ts'];
export const isVideo = (p) => VIDEO_EXT.includes((String(p).match(/\.[^.\\/]+$/) || [''])[0].toLowerCase());

export class Bin {
  constructor({ store, api, rt, player, onShotsChanged, listEl, dropEl }) {
    this.store = store; this.api = api; this.rt = rt; this.player = player; this.listEl = listEl; this.dropEl = dropEl;
    this.queue = []; this.running = 0; this.concurrency = 2; this.onShotsChanged = onShotsChanged;
    api.on('media:progress', (m) => this.onProgress(m));
    store.on((kind, d) => { if (kind === 'load' || (kind === 'change' && d.structure)) this.render(); });
    this.render();
  }

  rtOf(id) { let r = this.rt.get(id); if (!r) { r = {}; this.rt.set(id, r); } return r; }

  onProgress(m) {
    const clip = this.store.p.clips.find((c) => c.path === m.file); if (!clip) return;
    const r = this.rtOf(clip.id); if (m.kind === 'proxy') { r.progress = m.progress; this.updateRow(clip.id); }
  }

  async importPaths(paths) {
    const vids = paths.filter(isVideo);
    if (!vids.length) { toast('没有可导入的视频文件', 'warn'); return []; }
    const added = [];
    for (const raw of vids) {
      const path = raw.replace(/\\/g, '/');
      if (this.store.p.clips.some((c) => c.path === path)) { toast('已在素材库：' + basename(path), 'warn'); continue; }
      try {
        const info = await this.api.invoke('media:probe', raw);
        if (!info.hasVideo) { toast('不是视频：' + basename(raw), 'warn'); continue; }
        const clip = { id: newClipId(), path, name: basename(path), info: this.slim(info) };
        this.store.update((p) => { p.clips.push(clip); }, { structure: true });
        this.rtOf(clip.id).status = 'proxy'; this.rtOf(clip.id).progress = 0; added.push(clip);
        this.enqueue(clip);
      } catch (e) { toast('无法读取：' + basename(raw) + '  ' + (e.message || ''), 'err'); }
    }
    return added;
  }

  slim(i) {
    const o = {}; for (const k of ['duration', 'width', 'height', 'fps', 'fpsNum', 'fpsDen', 'codec', 'pixFmt', 'bitDepth', 'hdr', 'hasAudio', 'rotation', 'colorSpace', 'colorTransfer', 'bitRate', 'size', 'nbFrames']) o[k] = i[k];
    o.path = i.path; o.name = i.name; o.hasVideo = true; o.audio = i.audio; return o;
  }

  enqueue(clip) { this.queue.push(clip); this.pump(); }
  async pump() {
    while (this.running < this.concurrency && this.queue.length) {
      const clip = this.queue.shift(); this.running++;
      this.prepare(clip).catch((e) => { const r = this.rtOf(clip.id); r.status = 'error'; r.error = String(e.message || e); this.updateRow(clip.id); toast('代理生成失败：' + clip.name, 'err'); })
        .finally(() => { this.running--; this.pump(); });
    }
  }
  async prepare(clip) {
    const r = this.rtOf(clip.id); r.status = 'proxy'; this.updateRow(clip.id);
    const px = await this.api.invoke('media:proxy', clip.path, { height: 720 });
    r.proxy = px.path;
    try { r.poster = await this.api.invoke('media:frame', clip.path, Math.min(clip.info.duration * 0.25, clip.info.duration - 0.2), 320); } catch (_) { /* 海报失败可忽略 */ }
    r.status = 'ready'; r.progress = 1; this.updateRow(clip.id);
    if (this.player.source) this.player.source.invalidateClip(clip.id);
    this.player.refresh();
    if (this.onShotsChanged) this.onShotsChanged();
  }

  /** 用于已打开工程：重新为所有素材准备代理 / 海报 */
  async prepareAll() {
    for (const clip of this.store.p.clips) {
      const r = this.rtOf(clip.id);
      if (r.status === 'ready' || r.status === 'proxy') continue;
      try { const ex = await this.api.invoke('fs:exists', clip.path); if (!ex) { r.status = 'missing'; continue; } } catch (_) { /* noop */ }
      r.status = 'proxy'; this.enqueue(clip);
    }
    this.render();
  }

  usedCount(id) { return this.store.p.shots.filter((s) => s.clipId === id).length; }

  render() {
    clear(this.listEl);
    const clips = this.store.p.clips;
    if (!clips.length) { this.listEl.append(h('div', { class: 'note', style: { padding: '14px 10px' } }, h('b', null, '素材库为空'), h('br'), '点击上方「＋ 导入」，或直接把视频文件拖进窗口。', h('br'), '导入后点「✦ 一键编排」即可自动选段、卡点、配转场。')); return; }
    for (const c of clips) this.listEl.append(this.rowFor(c));
  }

  rowFor(c) {
    const r = this.rtOf(c.id); const used = this.usedCount(c.id); const tag = c.tag;
    const th = h('div', { class: 'th' }, h('span', { class: 'dur' }, fmtDur(c.info.duration)));
    if (r.poster) th.style.backgroundImage = `url("${this.api.mediaUrl(r.poster)}")`;
    const el = h('div', { class: 'clip' + (this.store.ui.selClip === c.id ? ' sel' : ''), draggable: true, dataset: { id: c.id }, title: c.path },
      used ? h('span', { class: 'used' }, '×' + used) : null,
      th,
      h('div', { class: 'info' },
        h('div', { class: 'nm' }, c.name),
        h('div', { class: 'meta' }, `${c.info.width}×${c.info.height} · ${Math.round(c.info.fps)}fps · ${c.info.codec}${c.info.bitDepth > 8 ? ' ' + c.info.bitDepth + 'bit' : ''}`),
        h('div', { class: 'tagline' }, tag && (tag.number || tag.from || tag.to) ? `${tag.number || ''}${tag.number ? '路 ' : ''}${[tag.from, tag.to].filter(Boolean).join(tag.bidir ? ' ⇄ ' : ' → ')}` : '＋ 标注线路（可留空）')),
      h('span', { class: 'st ' + (r.status === 'ready' ? 'ok' : '') }, r.status === 'ready' ? '✓' : r.status === 'error' ? '✗' : r.status === 'missing' ? '丢失' : `${Math.round((r.progress || 0) * 100)}%`),
      h('button', { class: 'x', title: '从素材库移除', onclick: (e) => { e.stopPropagation(); this.remove(c.id); } }, '✕'));
    el.addEventListener('click', () => { this.store.ui.selClip = c.id; this.render(); });
    el.addEventListener('dblclick', () => this.editTag(c));
    el.addEventListener('dragstart', (e) => { e.dataTransfer.setData('application/x-pov-clip', c.id); e.dataTransfer.effectAllowed = 'copy'; });
    return el;
  }

  updateRow(id) { const c = this.store.p.clips.find((x) => x.id === id); if (!c) return; const old = this.listEl.querySelector(`.clip[data-id="${id}"]`); if (old) old.replaceWith(this.rowFor(c)); else this.render(); }

  remove(id) {
    const used = this.usedCount(id);
    if (used && !confirm(`该素材被 ${used} 个镜头使用，移除后这些镜头会被删除。继续？`)) return;
    this.store.update((p) => { p.clips = p.clips.filter((c) => c.id !== id); p.shots = p.shots.filter((s) => s.clipId !== id); }, { structure: true });
    this.rt.delete(id); this.onShotsChanged && this.onShotsChanged();
  }

  editTag(c) {
    const t = { number: '', from: '', to: '', via: '', bidir: false, ...(c.tag || {}) };
    const body = h('div', null,
      h('div', { class: 'note' }, '为这段素材标注线路信息，成片中该镜头会出现路线标签。', h('br'), h('b', null, '看不清就留空'), '——留空的素材不会显示任何文字。'));
    const num = h('input', { class: 'tx mono', value: t.number, placeholder: '如 375' });
    const from = h('input', { class: 'tx', value: t.from, placeholder: '起点站（可留空）' });
    const to = h('input', { class: 'tx', value: t.to, placeholder: '终点站（可留空）' });
    const via = h('input', { class: 'tx', value: t.via, placeholder: '途经（可留空）' });
    const bi = h('input', { type: 'checkbox' }); bi.checked = !!t.bidir;
    body.append(row('线路号', num), row('起点', from), row('终点', to), row('途经', via), h('label', { class: 'tg' }, bi, h('span', { class: 'knob' }), h('span', { class: 'tl' }, '双向线路（用 ⇄ 连接两端）')));
    const m = modal('素材标注 · ' + c.name, body, { width: 460 });
    body.append(h('div', { class: 'btns', style: { justifyContent: 'flex-end' } },
      button('清除标注', () => { this.store.update((p) => { const x = p.clips.find((k) => k.id === c.id); delete x.tag; }, { structure: true }); m.close(); this.render(); }),
      button('保存', () => {
        const tag = { number: num.value.trim(), from: from.value.trim(), to: to.value.trim(), via: via.value.trim(), bidir: bi.checked };
        this.store.update((p) => { const x = p.clips.find((k) => k.id === c.id); if (tag.number || tag.from || tag.to) x.tag = tag; else delete x.tag; }, { structure: true });
        m.close(); this.render();
      }, { cls: 'pri' })));
  }
}
