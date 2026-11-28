// 极简字幕模板：用于调试 / 极简风格
import { clamp01, ease } from '../util.js';

export function createBasic(ctx) {
  const { project } = ctx;
  return {
    id: 'basic',
    async init() { /* 无需预加载 */ },
    update(f) {
      const g = f.g; const info = project.info; const t = f.t; const th = project.theme;
      const a = ease.outCubic(clamp01((t - 0.3) / 0.6)) * (1 - clamp01((t - (f.scene.duration - 0.6)) / 0.5));
      if (a <= 0) return;
      const c = g.ctx;
      g.text(info.busNumber + (info.routeSuffix || ''), 120, f.dh - 220, { family: th.fonts.number, weight: th.fonts.numberWeight, italic: th.fonts.numberItalic, size: 180, fill: '#fff', alpha: a, shadow: { c: 'rgba(0,20,50,.6)', b: 24, y: 6 } });
      if (info.routeFrom || info.routeTo) g.text(`${info.routeFrom}  →  ${info.routeTo}`, 128, f.dh - 150, { family: th.fonts.cn, weight: 700, size: 52, fill: f.pal.light, alpha: a, shadow: { c: 'rgba(0,20,50,.6)', b: 16, y: 4 } });
      if (info.songTitle) g.text(info.songTitle, f.dw - 120, f.dh - 120, { family: th.fonts.jp, weight: 700, size: 46, align: 'right', fill: '#fff', alpha: a, shadow: { c: 'rgba(0,20,50,.6)', b: 16, y: 4 } });
    },
  };
}
