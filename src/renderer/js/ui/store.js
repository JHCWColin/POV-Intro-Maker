// 工程状态仓库：撤销/重做、变更广播、自动保存
import { defaultProject, normalizeProject } from '../project.js';

export class Store {
  constructor() {
    this.p = defaultProject();
    this.file = null; this.dirty = false;
    this.undoStack = []; this.redoStack = [];
    this.listeners = new Set(); this._lastKey = null; this._lastAt = 0;
    this.ui = { selShot: null, selClip: null, tab: 'info', t: 0, playing: false };
  }

  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(kind = 'change', detail = {}) { for (const f of this.listeners) { try { f(kind, detail); } catch (e) { console.error(e); } } }

  _snap() { return JSON.stringify(this.p); }

  /**
   * 修改工程。key 相同且间隔 <900ms 的连续修改合并为一次撤销步骤（拖动滑块）。
   * opts.structure=true 表示镜头/素材结构变化（需要重建时间线）。
   */
  update(fn, opts = {}) {
    const now = performance.now(); const key = opts.key || null;
    const coalesce = key && key === this._lastKey && now - this._lastAt < 900;
    if (!coalesce && !opts.noUndo) { this.undoStack.push(this._snap()); if (this.undoStack.length > 120) this.undoStack.shift(); this.redoStack.length = 0; }
    this._lastKey = key; this._lastAt = now;
    fn(this.p); this.dirty = true;
    this.emit('change', { structure: !!opts.structure, key });
  }

  undo() { if (!this.undoStack.length) return false; this.redoStack.push(this._snap()); this.p = JSON.parse(this.undoStack.pop()); this.dirty = true; this._lastKey = null; this.emit('change', { structure: true, history: true }); return true; }
  redo() { if (!this.redoStack.length) return false; this.undoStack.push(this._snap()); this.p = JSON.parse(this.redoStack.pop()); this.dirty = true; this._lastKey = null; this.emit('change', { structure: true, history: true }); return true; }

  load(project, file = null) {
    this.p = normalizeProject(project); this.file = file; this.dirty = false; this.undoStack = []; this.redoStack = []; this._lastKey = null;
    this.ui.selShot = null; this.ui.selClip = null;
    this.emit('load', { structure: true });
  }
  reset() { this.load(defaultProject(), null); }

  // ---- 便捷读取 ----
  clipsById() { return new Map(this.p.clips.map((c) => [c.id, c])); }
  clip(id) { return this.p.clips.find((c) => c.id === id) || null; }
  shotsSorted() { return [...this.p.shots].sort((a, b) => a.cut - b.cut); }
  shot(id) { return this.p.shots.find((s) => s.id === id) || null; }
  get duration() { return this.p.music.duration || 20; }
}

/** 将工程序列化为可保存 JSON（媒体用绝对路径引用） */
export function serializeProject(p) {
  const q = JSON.parse(JSON.stringify(p));
  for (const c of q.clips) { delete c.proxy; delete c.thumb; delete c.analysis; delete c.status; }
  return JSON.stringify(q, null, 1);
}
