// 时间线编辑操作的性质测试：对已认可成片的镜头表执行 3000 次随机编辑，每一步都检查不变量。
// 重点：任何操作之后，所有切点仍然落在节拍上、镜头首尾相接、总长不变。
import fs from 'node:fs';
import * as E from '../src/renderer/js/ui/edit.js';
import { newShotId } from '../src/renderer/js/project.js';

const proj = JSON.parse(fs.readFileSync(new URL('../../_work/film.povproj', import.meta.url), 'utf8'));
const grid = { t0: proj.music.t0, spb: 60 / proj.music.bpm };
let seed = 12345; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
const pick = (n) => Math.floor(rnd() * n);
const snap = (t) => grid.t0 + Math.round((t - grid.t0) / grid.spb) * grid.spb;

const base = () => { const p = JSON.parse(JSON.stringify(proj)); E.normalize(p, undefined, grid); return p; };
let p = base();
const issues0 = E.check(p, grid);
console.log('starting project:', p.shots.length, 'shots,', issues0.length ? 'ISSUES ' + issues0.join(',') : 'healthy (beat-aligned)');

const counts = {}; const fails = [];
const D = p.music.duration; const first0 = E.sorted(p)[0].cut;
for (let step = 0; step < 3000; step++) {
  const a = E.sorted(p); const s = a[pick(a.length)]; let op;
  const r = rnd();
  if (r < 0.22) { op = 'trim'; E.trimEdge(p, s.id, s.cut + s.dur + (rnd() - 0.5) * 3 * grid.spb * 4, { t0: grid.t0, spb: grid.spb, div: 1 }); }
  else if (r < 0.40) { op = 'reorder'; E.reorder(p, s.id, pick(a.length), grid); }
  else if (r < 0.52) { op = 'move'; E.moveBy(p, s.id, rnd() < 0.5 ? -1 : 1, grid); }
  else if (r < 0.66) { op = 'delete'; if (a.length > 4) E.removeShot(p, s.id, grid); }
  else if (r < 0.84) {
    op = 'insert'; const clip = proj.clips[pick(proj.clips.length)];
    const t = rnd() < 0.15 ? 0.2 : snap(first0 + rnd() * (D - first0 - 0.5));            // 15%：落在前导（黑场）里
    E.overwriteInsert(p, { id: newShotId(), clipId: clip.id, srcIn: 1, dur: grid.spb * 4, speed: 1, cam: { move: 'push' }, trans: { type: 'flash', dur: 0.26 } }, t, grid);
  } else { op = 'split'; E.splitAt(p, s.id, snap(s.cut + s.dur * (0.3 + rnd() * 0.4)), grid); }
  counts[op] = (counts[op] || 0) + 1;
  const why = E.check(p, grid);
  if (why.length) { fails.push({ step, op, why }); if (fails.length > 5) break; p = base(); }
  if (p.shots.length > 60) p = base();
  if (p.shots.length < 5) p = base();
}
console.log('operations:', JSON.stringify(counts));
if (fails.length) { console.log('FAIL: invariants broken', JSON.stringify(fails.slice(0, 5))); process.exit(1); }
console.log('PASS: 3000 random edits, every step contiguous, total length constant, first-shot lead preserved, all cuts on beat');

// 具体行为断言
{
  const q = base(); const a = E.sorted(q); const target = a[7]; const before = a.map((s) => [s.id, s.cut]);
  E.removeShot(q, target.id, grid); const after = new Map(E.sorted(q).map((s) => [s.id, s.cut]));
  const moved = before.filter(([id, c]) => id !== target.id && id !== a[6].id && Math.abs((after.get(id) ?? -1) - c) > 1e-4);
  console.log('delete keeps every other cut in place:', moved.length === 0 ? 'PASS' : 'FAIL ' + moved.length);
  if (moved.length) process.exit(1);
}
{
  const q = base(); const a = E.sorted(q); const i = 3; const cutsAfter = a.slice(i + 2).map((s) => s.cut);
  E.trimEdge(q, a[i].id, a[i].cut + a[i].dur + grid.spb, { t0: grid.t0, spb: grid.spb, div: 1 }); const b = E.sorted(q).slice(i + 2).map((s) => s.cut);
  console.log('trim (rolling edit) leaves later cuts untouched:', JSON.stringify(cutsAfter) === JSON.stringify(b) ? 'PASS' : 'FAIL');
  if (JSON.stringify(cutsAfter) !== JSON.stringify(b)) process.exit(1);
}
{
  const q = base(); const a = E.sorted(q); const first0 = a[0].cut; const lead = grid.t0 - first0;   // 先记下，reorder 会原地修改镜头对象
  E.reorder(q, a[5].id, 0, grid); const b = E.sorted(q); const ok = Math.abs(b[0].cut - first0) < 1e-4 && E.check(q, grid).length === 0;
  console.log('reorder to front: new first shot starts at', b[0].cut.toFixed(4), '(original first cut', first0.toFixed(4) + ', lead', lead.toFixed(3) + 's)', ok ? 'PASS' : 'FAIL');
  if (!ok) process.exit(1);
}
