// 开发工具：探测一个文件夹里的素材，输出 clips.json（与应用内 media:probe 字段一致）
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const FFPROBE = path.join(__dirname, '..', 'resources', 'ffmpeg', 'ffprobe.exe');

function probe(file) {
  const j = JSON.parse(execFileSync(FFPROBE, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file], { maxBuffer: 1 << 26 }).toString('utf8'));
  const v = j.streams.find((s) => s.codec_type === 'video' && !(s.disposition && s.disposition.attached_pic));
  const a = j.streams.find((s) => s.codec_type === 'audio');
  const f = j.format || {};
  let [n, d] = String(v.avg_frame_rate && v.avg_frame_rate !== '0/0' ? v.avg_frame_rate : v.r_frame_rate).split('/').map(Number);
  if (!d) d = 1;
  const sd = (v.side_data_list || []).find((s) => s.rotation !== undefined);
  const rot = sd ? Number(sd.rotation) : 0;
  const swap = Math.abs(rot) === 90;
  return {
    path: file, name: path.basename(file), size: Number(f.size), duration: Number(f.duration), bitRate: Number(f.bit_rate),
    hasVideo: true, hasAudio: !!a, tags: f.tags || {},
    width: swap ? v.height : v.width, height: swap ? v.width : v.height, rotation: rot,
    fpsNum: n, fpsDen: d, fps: n / d, codec: v.codec_name, profile: v.profile, pixFmt: v.pix_fmt,
    bitDepth: /10/.test(v.pix_fmt) ? 10 : 8, colorSpace: v.color_space, colorTransfer: v.color_transfer,
    colorPrimaries: v.color_primaries, colorRange: v.color_range,
    hdr: /smpte2084|arib-std-b67/.test(v.color_transfer || ''),
    nbFrames: Number(v.nb_frames || 0) || Math.round((Number(f.duration) * n) / d), startTime: Number(v.start_time || 0),
    audio: a ? { codec: a.codec_name, sampleRate: Number(a.sample_rate), channels: a.channels } : undefined,
  };
}

const dir = process.argv[2];
const out = process.argv[3];
const files = fs.readdirSync(dir).filter((f) => /\.(mp4|mov|mkv|m4v|avi|webm)$/i.test(f)).sort();
const clips = files.map((f, i) => {
  const p = path.join(dir, f);
  return { id: 'c' + String(i + 1).padStart(2, '0'), path: p.split(path.sep).join('/'), name: f, info: probe(p) };
});
fs.writeFileSync(out, JSON.stringify(clips, null, 1));
console.log('clips:', clips.length, '->', out);
