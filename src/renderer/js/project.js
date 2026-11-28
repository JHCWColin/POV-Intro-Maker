// 工程数据模型（JSON 可序列化）：默认值 / 迁移 / 资源索引
import { deepMerge, uid } from './engine/util.js';

export const SCHEMA_VERSION = 1;

export const defaultInfo = () => ({
  busNumber: '', routeSuffix: '路', applyToUntagged: true, routeFrom: '', routeTo: '', via: '', routeTag: '',
  model: '', plate: '', fleetNo: '', company: '', city: '',
  shooter: '', date: '', location: '', series: 'POV', tagline: '',
  songTitle: '', songArtist: '', vocal: '', composer: '', lyricist: '', arranger: '', album: '',
  extra: [],
});

export const defaultTheme = () => ({
  accent: '#8fd3ff',
  fonts: { number: 'Barlow Condensed', numberWeight: 900, numberItalic: true, cn: 'Noto Sans SC', jp: 'Shippori Mincho', label: 'Barlow Condensed' },
  glow: 1, grain: 0.3, vignette: 0.4, aberration: 0.5,
  particles: { petal: 1, bokeh: 1, sparkle: 1, dust: 1 },
  hud: true, scrim: 0.45, coverTint: true,
});

export const defaultMusic = () => ({
  path: '', name: '', start: 0, duration: 26.88, volume: 1, fadeIn: 0, fadeOut: 0,
  bpm: null, t0: null, gridLocked: false, lrc: '', introEnd: null, coverPath: '',
});

export const defaultGrade = () => ({
  look: 'sky', intensity: 1, adjust: {}, auto: { enabled: true, strength: 0.8, match: true }, lutPath: '', lutAmount: 1,
});

export const defaultRender = () => ({
  width: 2688, height: 1512, followSource: true, fps: 60, codec: 'h264', quality: 16, preset: 'medium', hw: true,
  keepOriginalAudio: false, originalVolume: 0.6, duckMusic: 0.5, audioBitrate: '320k', outPath: '',
});

export function defaultProject() {
  return {
    version: SCHEMA_VERSION, name: '未命名 POV 片头',
    info: defaultInfo(), theme: defaultTheme(), music: defaultMusic(), grade: defaultGrade(), render: defaultRender(),
    template: { id: 'signature', options: {} },
    clips: [], shots: [],
  };
}

/** 载入（并补全）工程 */
export function normalizeProject(p) {
  const base = defaultProject();
  const out = deepMerge(base, p || {});
  out.clips = (p && p.clips) || []; out.shots = (p && p.shots) || [];
  if (p && p.render && p.render.followSource === undefined) out.render.followSource = false;   // 旧工程保持其显式分辨率
  out.version = SCHEMA_VERSION;
  return out;
}

export const newShotId = () => uid('shot');
export const newClipId = () => uid('clip');

/** 文本是否含有可显示内容 */
export const has = (s) => typeof s === 'string' && s.trim().length > 0;
