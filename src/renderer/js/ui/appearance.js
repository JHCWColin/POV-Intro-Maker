import { $, h } from '../dom.js';
import { icon, iconButton, setIcon } from '../icons.js';

const STORAGE_KEY = 'pov.app.appearance';
const MODES = [['light', '浅色', 'sun'], ['dark', '深色', 'moon']];
const PALETTES = [
  ['monochrome', '极简黑白'],
  ['tech', '经典科技'],
  ['forest', '松林绿'],
  ['plum', '暮紫'],
  ['sand', '暖砂'],
];
const DEFAULT = { mode: 'dark', palette: 'monochrome' };
const root = document.documentElement;

function readAppearance() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    return {
      mode: MODES.some(([id]) => id === saved?.mode) ? saved.mode : DEFAULT.mode,
      palette: PALETTES.some(([id]) => id === saved?.palette) ? saved.palette : DEFAULT.palette,
    };
  } catch {
    return { ...DEFAULT };
  }
}

let appearance = readAppearance();
Object.assign(root.dataset, appearance);

function appearanceOption(name, value, label, preview) {
  return h('label', { class: 'appearance-option' },
    h('input', { type: 'radio', name, value }),
    h('span', { class: 'appearance-option-face' }, preview, h('span', null, label)));
}

export function initAppearance(onChange) {
  const settings = $('#btn-app-settings');
  const toggle = $('#btn-theme-toggle');
  const close = iconButton('close', '关闭应用设置', () => dialog.close(), 'tbtn ghost');
  const modes = MODES.map(([id, label, symbol]) => appearanceOption('app-mode', id, label, icon(symbol)));
  const palettes = PALETTES.map(([id, label]) => {
    const preview = h('span', { class: 'palette-preview', dataset: { palette: id }, 'aria-hidden': 'true' },
      h('span', null), h('span', null), h('span', null));
    return appearanceOption('app-palette', id, label, preview);
  });
  const form = h('form', { class: 'mb appearance-form' },
    h('fieldset', null, h('legend', null, '亮暗模式'), h('div', { class: 'mode-options' }, modes)),
    h('fieldset', null, h('legend', null, '配色方案'), h('div', { class: 'palette-options' }, palettes)));
  const dialog = h('dialog', { id: 'app-settings', class: 'modal', 'aria-labelledby': 'app-settings-title' },
    h('div', { class: 'mh' }, h('h2', { id: 'app-settings-title' }, '应用设置'), close), form);
  document.body.append(dialog);

  function syncControls() {
    const light = appearance.mode === 'light';
    const label = light ? '切换到深色模式' : '切换到浅色模式';
    setIcon(toggle, light ? 'moon' : 'sun', label);
    form.elements['app-mode'].value = appearance.mode;
    form.elements['app-palette'].value = appearance.palette;
  }

  function save(next) {
    appearance = next;
    Object.assign(root.dataset, appearance);
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(appearance)); } catch { /* 仍可在当前窗口切换 */ }
    syncControls();
    onChange();
  }

  syncControls();
  settings.addEventListener('click', () => dialog.showModal());
  dialog.addEventListener('close', () => settings.focus());
  toggle.addEventListener('click', () => save({ ...appearance, mode: appearance.mode === 'light' ? 'dark' : 'light' }));
  form.addEventListener('change', () => save({ mode: form.elements['app-mode'].value, palette: form.elements['app-palette'].value }));
}
