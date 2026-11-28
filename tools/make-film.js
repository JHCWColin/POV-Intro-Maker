// 命令行：用应用同一套「智能编排」生成成片工程（与应用内“一键编排”完全相同的算法），写出 film.povproj
// 用法: node tools/make-film.js  (需要先运行 probe-clips.js 与 best-windows.js)
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const work = 'D:/POV片头/_work';
const clips = JSON.parse(fs.readFileSync(work + '/clips.json', 'utf8'));
const wins = JSON.parse(fs.readFileSync(work + '/windows.json', 'utf8'));
const music = path.join(root, 'resources', 'music', 'default-music.mp3').split(path.sep).join('/');

// 用户亲自提供 / 允许的线路信息；其余素材一律不标注（看不清 = 不显示文字）。c04 明确不标。
const TAGS = {
  c02: { number: '672', from: '山东大学公交换乘站', to: '汽车东站', via: '', bidir: true },
  c03: { number: '652', from: '莲塘路盐田路', to: '洛东小区', via: '', bidir: false },
  c11: { number: '375', from: '镇平一路', to: '青岛科技大学', via: '', bidir: false },
  c12: { number: '632', from: '汽车东站', to: '汽车东站公交停车场', via: '徐家麦岛海游路', bidir: false },
};
for (const c of clips) { if (TAGS[c.id]) c.tag = TAGS[c.id]; }

(async () => {
  const { planFilm } = await import('../src/renderer/js/ui/planner.js');
  const { BeatGrid } = await import('../src/renderer/js/engine/audio.js');
  const { foregroundSeries } = await import('../src/renderer/js/engine/motion.js');
  const { execFileSync } = require('child_process');
  const FFMPEG = path.join(root, 'resources', 'ffmpeg', 'ffmpeg.exe');

  const bpm = Number(process.argv[2] || 169.99); const t0 = Number(process.argv[3] || 1.4829);
  const grid = new BeatGrid({ bpm, t0 });
  const seriesById = new Map();
  for (const c of clips) {
    const w = 96; const h = 54; const fps = 4;
    const buf = execFileSync(FFMPEG, ['-v', 'error', '-hwaccel', 'd3d11va', '-i', c.path, '-an', '-vf', `fps=${fps},scale=${w}:${h}:flags=area,format=rgb24`, '-f', 'rawvideo', 'pipe:1'], { maxBuffer: 1 << 28 });
    const count = Math.floor(buf.length / (w * h * 3));
    seriesById.set(c.id, foregroundSeries({ w, h, count, data: new Uint8Array(buf.buffer, buf.byteOffset, count * w * h * 3) }, fps));
  }
  const duration = 26.88;
  const shots = planFilm({ clips, seriesById, grid, duration, density: 1, maxPerClip: 2, seed: 1 });
  const names = new Map(clips.map((c) => [c.id, c.id]));
  console.log(shots.map((s, i) => `${i}:${names.get(s.clipId)}@${s.srcIn.toFixed(1)} ${s.dur.toFixed(2)}s ${s.trans ? s.trans.type : '-'}`).join('\n'));
  const project = {
    version: 1, name: 'POV 青岛公交 · 片头',
    info: { busNumber: '', routeSuffix: '路', applyToUntagged: false, routeFrom: '', routeTo: '', via: '', city: '青岛', series: 'POV', songTitle: 'さようなら、花泥棒さん', songArtist: 'メル / 初音ミク', vocal: '初音ミク', composer: 'メル', lyricist: 'メル', arranger: 'メル', extra: [{ k: 'ROUTES', zh: '线路', v: '375 · 632 · 652 · 672' }] },
    theme: { accent: '#8fd3ff', fonts: { number: 'Barlow Condensed', numberWeight: 900, numberItalic: true, cn: 'Noto Sans SC', jp: 'Shippori Mincho', label: 'Barlow Condensed' }, glow: 1, grain: 0.3, vignette: 0.4, aberration: 0.5, particles: { petal: 1, bokeh: 1, sparkle: 1, dust: 1 }, hud: true, scrim: 0.5, coverTint: true },
    music: { path: music, name: 'default-music.mp3', start: 0, duration, volume: 1, fadeIn: 0, fadeOut: 0.1, bpm, t0, gridLocked: true, introEnd: 26.88 },
    grade: { look: 'sky', intensity: 1, adjust: {}, auto: { enabled: true, strength: 0.8, match: true }, lutPath: '', lutAmount: 1 },
    render: { width: 2688, height: 1512, fps: 60, codec: 'h264', quality: 16, preset: 'slow', hw: true, keepOriginalAudio: false, originalVolume: 1, duckMusic: 0.5, audioBitrate: '320k', outPath: '' },
    template: { id: 'signature', options: {} },
    clips, shots,
  };
  fs.writeFileSync(work + '/film.povproj', JSON.stringify(project, null, 1));
  console.log('written film.povproj with', shots.length, 'shots');
})();
