// 渲染窗口：接收主进程投递的任务，逐帧渲染并推送给 FFmpeg 编码（或输出静帧 PNG）
import { Engine } from './engine/engine.js';
import { buildScene } from './engine/scene.js';
import { StreamSource } from './engine/sources.js';
import { createTemplate } from './engine/templates/index.js';
import { normalizeProject } from './project.js';
import { loadAssets } from './assets.js';

const api = window.pov;
const log = (m) => { try { api.send('render:log', String(m)); } catch (_) { /* noop */ } };

/** 由场景生成“素材原声”片段列表（仅当用户开启保留原音轨时使用） */
export function buildClipAudio(scene, project, t0 = 0, t1 = scene.duration) {
  const out = []; const vol = project.render.originalVolume === undefined ? 1 : project.render.originalVolume;
  for (const s of scene.shots) {
    if (!s.clip || !s.clip.info || !s.clip.info.hasAudio) continue;
    const start = s.tw ? s.tw.start : s.cut; const next = scene.shots[s.index + 1];
    const endT = next && next.tw ? next.tw.start + next.tw.dur : s.end;
    let at = Math.max(start, t0); const endAt = Math.min(endT, t1); if (endAt - at < 0.05) continue;
    let srcStart = scene.srcTimeAt(s, at - s.cut); const srcEnd = scene.srcTimeAt(s, endAt - s.cut);
    if (srcStart < 0) { at += -srcStart / (s.speed || 1); srcStart = 0; }
    const srcDur = Math.min(srcEnd, s.clip.info.duration) - srcStart; if (srcDur < 0.05) continue;
    const speed = srcDur / (endAt - at);
    out.push({
      path: s.clip.path, start: srcStart, srcDur, at: at - t0, speed, volume: vol,
      fadeIn: s.tw ? Math.min(s.tw.dur, 0.3) : 0.02, fadeOut: next && next.tw ? Math.min(next.tw.dur, 0.3) : 0.02,
    });
  }
  return out;
}

async function runJob(job) {
  const project = normalizeProject(job.project);
  const S = job.settings || {};
  const W = S.width || project.render.width; const H = S.height || project.render.height; const fps = S.fps || project.render.fps;
  project.render.width = W; project.render.height = H; project.render.fps = fps;   // 目标规格（HUD 等读取）
  log(`任务开始: ${job.mode} ${W}x${H}@${fps}`);
  const assets = await loadAssets(api, project, { onStatus: (m) => log(m) });
  const canvas = document.getElementById('c');
  const engine = new Engine(canvas, { width: W, height: H, preserve: true });
  const scene = buildScene(project, assets, { fps });
  const template = createTemplate(project.template.id, { project, assets, engine, scene });
  await template.init({ project, assets, engine, scene });
  engine.setScene(scene, project, template, assets);
  const source = new StreamSource(engine.gl, api, { outW: W, outH: H, hw: S.hw !== false && project.render.hw !== false, decodeScale: S.decodeScale || 1.25 });
  window.__engine = engine; window.__scene = scene; window.__source = source;
  if (project.grade.lutPath) { try { await engine.setLut(await api.invoke('fs:readText', project.grade.lutPath), project.grade.lutAmount); } catch (e) { log('LUT 载入失败: ' + e.message); } }

  if (job.mode === 'stills') {
    const out = [];
    const baseGrade = JSON.parse(JSON.stringify(project.grade));
    for (const st of job.stills) {
      project.grade = { ...baseGrade, ...(st.grade || {}) };                       // 调色预览：逐帧覆盖
      if (st.lutPath !== undefined) await engine.setLut(st.lutPath ? await api.invoke('fs:readText', st.lutPath) : null, st.lutAmount === undefined ? 1 : st.lutAmount);
      source.release(new Set());
      await engine.renderFrame(st.t, source, { target: 'rt', warmAhead: 0 });
      const buf = engine.readback();
      const p = `${job.outDir}/${st.name}.png`;
      await api.invoke('export:savePng', p, buf, W, H);
      out.push(p); log('still ' + p);
    }
    source.dispose(); engine.dispose();
    return { stills: out };
  }

  // ---- 视频 ----
  const range = S.range || [0, scene.duration];
  const t0 = range[0]; const t1 = Math.min(range[1], scene.duration);
  const i0 = Math.round(t0 * fps); const total = Math.max(1, Math.round((t1 - t0) * fps));
  const music = project.music;
  const R = project.render;
  const job2 = {
    width: W, height: H, fps, frames: total, outPath: S.outPath || R.outPath, codec: S.codec || R.codec, quality: S.quality ?? R.quality, preset: S.preset || R.preset,
    bitrateMbps: S.bitrateMbps || 0,
    audio: music.path ? { path: music.path, start: (music.start || 0) + t0, duration: total / fps, fadeIn: t0 === 0 ? (music.fadeIn || 0) : 0, fadeOut: t1 >= scene.duration - 1e-6 ? (music.fadeOut || 0) : 0, volume: music.volume === undefined ? 1 : music.volume, bitrate: R.audioBitrate } : null,
    clipAudio: R.keepOriginalAudio ? buildClipAudio(scene, project, t0, t1) : [],
    duck: R.keepOriginalAudio ? (R.duckMusic || 0) : 0,
  };
  if (job.dryRun) { log(JSON.stringify(job2).slice(0, 2000)); return { dryRun: true }; }
  const enc = await api.invoke('export:start', job2);
  const tStart = performance.now(); let prev = null; let cancelled = false;
  try {
    for (let k = 0; k < total; k++) {
      const t = (i0 + k) / fps;
      await engine.renderFrame(t, source, { target: 'rt' });
      const buf = engine.readback();
      if (prev) { const r = await prev; if (r && r.cancel) { cancelled = true; break; } }
      prev = api.invoke('export:push', enc, buf);
      if (k % 6 === 0 || k === total - 1) {
        const el = (performance.now() - tStart) / 1000; const f = (k + 1) / Math.max(0.001, el);
        api.send('render:progress', { frame: k + 1, total, fps: f, eta: (total - k - 1) / Math.max(0.01, f), elapsed: el, t });
      }
    }
    if (prev && !cancelled) { const r = await prev; if (r && r.cancel) cancelled = true; }
  } catch (e) {
    await api.invoke('export:cancel', enc).catch(() => {}); throw e;
  } finally { source.dispose(); }
  if (cancelled) { await api.invoke('export:cancel', enc); engine.dispose(); return { cancelled: true }; }
  const res = await api.invoke('export:finish', enc);
  api.send('render:progress', { frame: total, total, fps: total / ((performance.now() - tStart) / 1000), eta: 0, elapsed: (performance.now() - tStart) / 1000, done: true });
  engine.dispose();
  return { ...res, seconds: (performance.now() - tStart) / 1000, frames: total };
}

api.on('render:job', async (job) => {
  try { const r = await runJob(job); api.send('render:done', r); } catch (e) { log('ERROR ' + (e && e.stack ? e.stack : e)); api.send('render:error', e && e.stack ? e.stack : String(e)); }
});
api.send('render:ready');
