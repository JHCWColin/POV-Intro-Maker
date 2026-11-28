// 极简 DOM 工具与表单控件（无框架）
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k === 'html') el.innerHTML = v;
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k in el && k !== 'list' && k !== 'type' && k !== 'form') { try { el[k] = v; } catch (_) { el.setAttribute(k, v); } }
      else el.setAttribute(k, v === true ? '' : v);
    }
  }
  for (const c of kids.flat(Infinity)) { if (c === null || c === undefined || c === false) continue; el.append(c.nodeType ? c : document.createTextNode(String(c))); }
  return el;
}
export const clear = (el) => { while (el.firstChild) el.removeChild(el.firstChild); return el; };

export function toast(msg, kind = 'info', ms = 3200) {
  let box = document.getElementById('toasts');
  if (!box) { box = h('div', { id: 'toasts' }); document.body.append(box); }
  const t = h('div', { class: 'toast ' + kind }, msg); box.append(t);
  requestAnimationFrame(() => t.classList.add('in'));
  setTimeout(() => { t.classList.remove('in'); setTimeout(() => t.remove(), 300); }, ms);
}

/** 面板同步器：控件创建时登记 sync 回调，工程变化时统一刷新（不重建 DOM，避免拖动被打断） */
export function makeSync() {
  const fns = [];
  return { add(f) { fns.push(f); return f; }, run() { for (const f of fns) { try { f(); } catch (e) { console.error(e); } } } };
}

export function section(title, body, { open = true, hint = '' } = {}) {
  const d = h('details', { class: 'sec', open }, h('summary', null, h('span', { class: 'st' }, title), hint ? h('span', { class: 'sh' }, hint) : null), h('div', { class: 'sb' }, body));
  return d;
}

export function row(label, control, hint) {
  return h('div', { class: 'row' }, h('label', { class: 'rl' }, label), h('div', { class: 'rc' }, control), hint ? h('div', { class: 'hint' }, hint) : null);
}

export function slider(S, { label, min, max, step = 0.01, get, set, def = 0, fmt = (v) => v.toFixed(2), commit }) {
  const out = h('span', { class: 'val' });
  const input = h('input', { type: 'range', min, max, step });
  const lab = h('span', { class: 'lab', title: '双击重置' }, label);
  const el = h('div', { class: 'sl' }, h('div', { class: 'slh' }, lab, out), input);
  const show = (v) => { out.textContent = fmt(v); };
  input.addEventListener('input', () => { const v = parseFloat(input.value); show(v); set(v, false); });
  input.addEventListener('change', () => { const v = parseFloat(input.value); set(v, true); if (commit) commit(v); });
  lab.addEventListener('dblclick', () => { input.value = def; show(def); set(def, false); set(def, true); });
  const sync = () => { const v = get(); if (v === undefined || v === null || Number.isNaN(v)) return; if (document.activeElement !== input) input.value = v; show(Number(v)); };
  if (S) S.add(sync); sync();
  el.sync = sync; return el;
}

export function textInput(S, { get, set, placeholder = '', cls = '', mono = false, maxLength }) {
  const input = h('input', { type: 'text', class: 'tx ' + cls + (mono ? ' mono' : ''), placeholder, maxLength });
  input.addEventListener('input', () => set(input.value, false));
  input.addEventListener('change', () => set(input.value, true));
  const sync = () => { const v = get(); if (document.activeElement !== input) input.value = v === undefined || v === null ? '' : v; };
  if (S) S.add(sync); sync(); return input;
}

export function numInput(S, { get, set, min, max, step = 1, w = 80, fmt }) {
  const input = h('input', { type: 'number', class: 'tx num', min, max, step, style: { width: w + 'px' } });
  const apply = (fire) => { let v = parseFloat(input.value); if (Number.isNaN(v)) return; if (min !== undefined) v = Math.max(min, v); if (max !== undefined) v = Math.min(max, v); set(v, fire); };
  input.addEventListener('input', () => apply(false)); input.addEventListener('change', () => apply(true));
  const sync = () => { const v = get(); if (document.activeElement !== input && v !== undefined && v !== null) input.value = fmt ? fmt(v) : v; };
  if (S) S.add(sync); sync(); return input;
}

export function selectBox(S, { options, get, set, cls = '' }) {
  const sel = h('select', { class: 'sel ' + cls });
  const fill = (opts) => { clear(sel); for (const o of opts) { const op = h('option', { value: o.value }, o.label); if (o.style) op.setAttribute('style', o.style); if (o.disabled) op.disabled = true; sel.append(op); } };
  fill(typeof options === 'function' ? options() : options);
  sel.addEventListener('change', () => set(sel.value));
  const sync = () => { if (typeof options === 'function') { const o = options(); if (o.length !== sel.options.length) fill(o); } const v = String(get()); if (sel.value !== v) sel.value = v; };
  if (S) S.add(sync); sync(); sel.refill = () => { fill(typeof options === 'function' ? options() : options); sync(); }; return sel;
}

export function toggle(S, { label, get, set, hint }) {
  const input = h('input', { type: 'checkbox' });
  const el = h('label', { class: 'tg' }, input, h('span', { class: 'knob' }), h('span', { class: 'tl' }, label), hint ? h('span', { class: 'tgh' }, hint) : null);
  input.addEventListener('change', () => set(input.checked));
  const sync = () => { input.checked = !!get(); };
  if (S) S.add(sync); sync(); return el;
}

export function colorInput(S, { get, set, label }) {
  const input = h('input', { type: 'color', class: 'col' });
  input.addEventListener('input', () => set(input.value, false)); input.addEventListener('change', () => set(input.value, true));
  const sync = () => { const v = get(); if (document.activeElement !== input && /^#[0-9a-f]{6}$/i.test(v || '')) input.value = v; };
  if (S) S.add(sync); sync();
  return label ? h('label', { class: 'colw' }, input, h('span', null, label)) : input;
}

export function segmented(S, { options, get, set }) {
  const el = h('div', { class: 'seg' });
  const btns = options.map((o) => { const b = h('button', { type: 'button', class: 'segb', title: o.title || '' }, o.label); b.addEventListener('click', () => set(o.value)); el.append(b); return [o.value, b]; });
  const sync = () => { const v = get(); for (const [val, b] of btns) b.classList.toggle('on', val === v); };
  if (S) S.add(sync); sync(); return el;
}

export function button(label, onClick, { cls = '', title = '', icon = '' } = {}) {
  const b = h('button', { type: 'button', class: 'btn ' + cls, title }, icon ? h('span', { class: 'ic' }, icon) : null, label);
  if (onClick) b.addEventListener('click', onClick); return b;
}

export function progressBar() {
  const fill = h('div', { class: 'pfill' }); const el = h('div', { class: 'pbar' }, fill);
  el.set = (p) => { fill.style.width = Math.round(Math.max(0, Math.min(1, p)) * 100) + '%'; }; return el;
}

export function modal(title, body, { width = 520, closable = true } = {}) {
  const back = h('div', { class: 'modal-back' });
  const box = h('div', { class: 'modal', style: { width: width + 'px' } }, h('div', { class: 'mh' }, h('span', null, title), closable ? h('button', { class: 'x', onclick: () => close() }, '✕') : null), h('div', { class: 'mb' }, body));
  back.append(box); document.body.append(back);
  const close = () => back.remove();
  return { el: box, close, body: box.querySelector('.mb') };
}

export const fmtDur = (s) => { s = Math.max(0, s); const m = Math.floor(s / 60); const ss = (s % 60).toFixed(1).padStart(4, '0'); return m ? `${m}:${ss}` : `${ss}s`; };
export const fmtBytes = (n) => (n > 1e9 ? (n / 1e9).toFixed(2) + ' GB' : n > 1e6 ? (n / 1e6).toFixed(1) + ' MB' : (n / 1e3).toFixed(0) + ' KB');
export const basename = (p) => String(p || '').split(/[\\/]/).pop();
export const dirname = (p) => String(p || '').replace(/[\\/][^\\/]*$/, '');

/**
 * 指针拖动：move / up 监听挂在 window 上，不依赖被按下的元素是否还在 DOM 里
 * （时间线会在拖动过程中重建 / 移动节点，指针捕获随之失效）。捕获失败不是错误。
 */
export function trackPointer(ev, { move, up, target } = {}) {
  const el = target || ev.target; let captured = false;
  try { el.setPointerCapture(ev.pointerId); captured = true; } catch (_) { /* 元素已脱离文档 / 合成事件：改用 window 监听 */ }
  const mv = (e) => { if (move) move(e); };
  const end = (e) => {
    window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', end); window.removeEventListener('pointercancel', end);
    if (captured) { try { el.releasePointerCapture(ev.pointerId); } catch (_) { /* noop */ } }
    if (up) up(e);
  };
  window.addEventListener('pointermove', mv); window.addEventListener('pointerup', end); window.addEventListener('pointercancel', end);
  return end;
}
