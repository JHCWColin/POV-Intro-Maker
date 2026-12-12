import { createBasic } from './basic.js';
import { createSignature } from './signature.js';
import { createTransit } from './transit.js';

export const TEMPLATES = [
  { id: 'signature', name: '浅蓝电影片头（旗舰）', create: createSignature },
  { id: 'basic', name: '极简字幕', create: createBasic },
  { id: 'transit', name: '循线 · 动态排版', create: createTransit },
];
export function createTemplate(id, ctx) {
  const t = TEMPLATES.find((x) => x.id === id) || TEMPLATES[0];
  return t.create(ctx);
}
