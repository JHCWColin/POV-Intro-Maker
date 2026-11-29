// 导出对话框：进度 / 速度 / 剩余时间 / 取消 / 完成后操作
import { h, modal, button, progressBar, toast, fmtBytes, dirname } from '../dom.js';
import { iconButton } from '../icons.js';

export async function runExport({ api, store, outPath, range }) {
  const p = store.p; const R = p.render;
  const total = Math.round((range ? range[1] - range[0] : store.duration) * R.fps);
  const bar = progressBar(); const line = h('div', { class: 'kv' }); const note = h('div', { class: 'note' }, '导出时请保持程序打开。渲染使用独立的隐藏窗口，不影响编辑。');
  const cancelBtn = button('取消导出', null, { cls: '' }); const doneBox = h('div', { class: 'btns', style: { display: 'none' } });
  const body = h('div', null, h('div', { class: 'kv' }, h('b', null, '输出'), h('span', null, outPath)), h('div', { class: 'kv' }, h('b', null, '规格'), h('span', null, `${R.width}×${R.height} · ${R.fps}fps · ${total} 帧 · ${R.codec}${R.keepOriginalAudio ? ' · 含素材原声' : ' · 仅背景音乐'}`)), bar, line, note, h('div', { class: 'btns' }, cancelBtn), doneBox);
  const m = modal('正在导出…', body, { width: 560, closable: false });
  const fmt = (s) => { s = Math.max(0, Math.round(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
  let gotProgress = false;
  const offStatus = api.on('render:status', (msg) => { if (gotProgress) return; line.replaceChildren(h('b', null, '状态'), h('span', null, String(msg).replace(/^任务开始.*/, '正在启动渲染…'))); });
  const off0 = api.on('render:progress', (pr) => {
    gotProgress = true;
    bar.set(pr.frame / pr.total);
    line.replaceChildren(...[['进度', `${pr.frame} / ${pr.total}（${Math.round((pr.frame / pr.total) * 100)}%）`], ['速度', `${(pr.fps || 0).toFixed(1)} 帧/秒 · ${((pr.fps || 0) / R.fps).toFixed(2)}× 实时`], ['已用 / 剩余', `${fmt(pr.elapsed || 0)} / ${fmt(pr.eta || 0)}`]].flatMap(([a, b]) => [h('b', null, a), h('span', null, b)]));
  });
  cancelBtn.addEventListener('click', async () => { cancelBtn.disabled = true; cancelBtn.textContent = '正在取消…'; await api.invoke('render:cancel'); });
  const finish = (title) => {
    const header = m.el.querySelector('.mh');
    header.querySelector('span').textContent = title;
    cancelBtn.remove();
    header.append(iconButton('close', '关闭', m.close, 'x'));
  };
  try {
    const job = { mode: 'video', project: JSON.parse(JSON.stringify(p)), settings: { outPath, range: range || null, width: R.width, height: R.height, fps: R.fps, codec: R.codec, quality: R.quality, preset: R.preset, hw: R.hw !== false } };
    const res = await api.invoke('render:start', job); off0(); offStatus();
    if (res && res.cancelled) { finish('已取消'); bar.set(0); note.textContent = '导出已取消，未保留半成品文件。'; return null; }
    bar.set(1); finish('导出完成 ✓');
    note.innerHTML = `用时 <b>${fmt(res.seconds || 0)}</b> · 文件大小 <b>${fmtBytes(res.size || 0)}</b>`;
    doneBox.style.display = 'flex'; doneBox.append(button('打开文件', () => api.invoke('sys:openPath', outPath), { cls: 'pri' }), button('显示所在文件夹', () => api.invoke('sys:showItem', outPath)), button('关闭', () => m.close()));
    return res;
  } catch (e) {
    off0(); offStatus(); finish('导出失败'); note.className = 'note bad'; note.textContent = String(e.message || e).slice(0, 900); doneBox.style.display = 'flex'; doneBox.append(button('关闭', () => m.close())); toast('导出失败', 'err'); return null;
  }
}
