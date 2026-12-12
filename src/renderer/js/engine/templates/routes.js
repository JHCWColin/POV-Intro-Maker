import { has } from '../../project.js';

// 标注优先于全局线路；相邻同线路镜头共用动画，未标注的空段不能跨越。
export function routeSegments(info, scene) {
  const num = String(info.busNumber || '').trim(); const suffix = has(info.routeSuffix) ? info.routeSuffix : '';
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
  return segs;
}
