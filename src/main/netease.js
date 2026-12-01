'use strict';

const { net, shell } = require('electron');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { probe } = require('./ffmpeg');
const { userMusicDir } = require('./paths');

const API = 'https://music.163.com/';
const METING = 'https://api.qijieya.cn/meting/';
const PAGE_SIZE = 8;
const FORMATS = new Set(['mp3', 'flac', 'm4a', 'aac', 'wav', 'ogg', 'opus']);
const BITRATES = new Map([['standard', 128], ['higher', 192], ['exhigh', 320], ['lossless', 2000]]);
const MAX_AUDIO_BYTES = 100 * 1024 * 1024;
const downloads = new Map();

async function request(route, params, timeout = 12000) {
  const url = new URL(route, API);
  url.search = new URLSearchParams(params);
  let response;
  try {
    response = await net.fetch(url.href, { redirect: 'error', signal: AbortSignal.timeout(timeout) });
  } catch {
    throw new Error('无法连接网易云音乐，请检查网络后重试。');
  }
  if (!response.ok) throw new Error('网易云音乐服务暂时不可用，请稍后重试。');
  const body = await response.json().catch(() => null);
  if (body?.code !== 200) throw new Error('网易云音乐服务暂时不可用，请稍后重试。');
  return body;
}

async function search(keywords, page = 1) {
  if (typeof keywords !== 'string' || !keywords.trim() || keywords.length > 100 ||
      !Number.isSafeInteger(page) || page < 1 || page > 100) {
    throw new Error('请输入有效的歌名或歌手。');
  }
  const offset = (page - 1) * PAGE_SIZE;
  const { result } = await request('api/cloudsearch/pc', { s: keywords.trim(), type: 1, limit: PAGE_SIZE, offset, total: true });
  if (!result || (!Array.isArray(result.songs) && result.songCount !== 0)) {
    throw new Error('网易云音乐返回的搜索结果异常，请稍后重试。');
  }
  const songs = (result.songs || []).filter((song) =>
    Number.isSafeInteger(song.id) && song.id > 0 && typeof song.name === 'string'
  ).map((song) => ({
    id: song.id,
    downloadId: song.privilege?.id || song.id,
    title: song.name,
    artist: (song.ar || []).map((artist) => artist.name).filter(Boolean).join(' / '),
    album: song.al?.name || '',
    duration: Number(song.dt) / 1000 || 0,
  }));
  return { songs, hasNext: page < 100 && songs.length > 0 && offset + PAGE_SIZE < result.songCount };
}

function validateId(id) {
  if (!Number.isSafeInteger(id) || id < 1) throw new Error('歌曲编号无效。');
}

function cdnUrl(value) {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port ||
      !/^(?:[a-z\d-]+\.)*music\.126\.net$/.test(url.hostname)) {
    throw new Error('网易云返回了无法使用的音频地址。');
  }
  url.protocol = 'https:';
  return url.href;
}

async function resolveAudio(id, bitrate) {
  validateId(id);
  const url = new URL(METING);
  url.search = new URLSearchParams({ server: 'netease', type: 'url', id, br: bitrate });
  const { status, location } = await new Promise((resolve, reject) => {
    const req = net.request({ url: url.href, method: 'HEAD', redirect: 'manual' });
    const timeout = setTimeout(() => {
      reject(new Error('连接祈杰 Meting 超时，请稍后重试。'));
      req.abort();
    }, 12000);
    req.on('redirect', (status, method, location) => {
      clearTimeout(timeout);
      resolve({ status, location });
      req.abort();
    });
    req.on('response', (response) => {
      clearTimeout(timeout);
      response.resume();
      resolve({ status: response.statusCode });
    });
    req.on('error', (error) => {
      clearTimeout(timeout);
      reject(new Error('无法连接祈杰 Meting，请检查网络后重试。', { cause: error }));
    });
    req.end();
  });
  if (status >= 500 || status === 429) throw new Error('祈杰 Meting 服务暂时不可用，请稍后重试。');
  if (!location) {
    throw new Error('祈杰 Meting 暂未提供这首歌的音频，可以试试其他版本。');
  }
  return cdnUrl(location);
}

async function preview(id) {
  return { url: await resolveAudio(id, BITRATES.get('standard')) };
}

async function openDownloads() {
  const dir = userMusicDir();
  await fsp.mkdir(dir, { recursive: true });
  const error = await shell.openPath(dir);
  if (error) throw new Error('无法打开音乐下载文件夹。');
}

async function downloadTrack({ id, downloadId = id, title, artist, duration }, bitrate) {
  const url = await resolveAudio(downloadId, bitrate);
  const ext = path.extname(new URL(url).pathname).slice(1).toLowerCase();
  if (!FORMATS.has(ext)) throw new Error('这首歌的下载格式暂不支持。');

  const dir = userMusicDir();
  const label = [title, artist].filter(Boolean).join(' - ').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_');
  const stem = `${id} - ${Array.from(label).slice(0, 60).join('').trim()}`;
  const temp = path.join(dir, `.${id}-${randomUUID()}.part.${ext}`);
  try {
    await fsp.mkdir(dir, { recursive: true });
    const signal = AbortSignal.timeout(90000);
    const response = await net.fetch(url, { redirect: 'error', signal });
    const expectedSize = Number(response.headers.get('content-length')) || 0;
    if (response.status !== 200 || !response.body || expectedSize > MAX_AUDIO_BYTES) {
      await response.body?.cancel();
      throw new Error('下载地址或文件大小无效。');
    }
    if (expectedSize) {
      for (const name of await fsp.readdir(dir)) {
        if (!name.startsWith(`${stem} [`) || !name.endsWith(`].${ext}`)) continue;
        const saved = await probe(path.join(dir, name)).catch(() => null);
        if (saved?.size === expectedSize && isFullTrack(saved, duration)) {
          await response.body.cancel();
          return savedTrack(saved.path, saved, ext);
        }
      }
    }
    let received = 0;
    const limit = new Transform({
      transform(chunk, encoding, cb) {
        received += chunk.length;
        if (received > MAX_AUDIO_BYTES) cb(new Error('音频文件过大。'));
        else cb(null, chunk);
      },
    });
    await pipeline(Readable.fromWeb(response.body), limit, fs.createWriteStream(temp, { flags: 'wx' }), { signal });
    if (expectedSize && received !== expectedSize) throw new Error('文件下载不完整。');
    const info = await probe(temp);
    if (isFullTrack(info, duration)) {
      const quality = audioQuality(info, ext);
      const dest = path.join(dir, `${stem} [${quality}].${ext}`);
      await fsp.rename(temp, dest);
      return savedTrack(dest, info, ext);
    }
  } catch (error) {
    throw new Error('歌曲下载或保存失败，请检查网络与下载文件夹后重试。', { cause: error });
  } finally {
    await fsp.rm(temp, { force: true }).catch(() => {});
  }
  throw new Error('祈杰 Meting 返回的音频不完整，可以试试其他版本。');
}

function isFullTrack(info, duration) {
  return info.hasAudio && !info.hasVideo && Number.isFinite(info.duration) && info.duration > 0 &&
    (!duration || info.duration >= duration - Math.max(5, duration * 0.05));
}

function audioQuality(info, ext) {
  const bitrate = Math.round(info.bitRate / 1000);
  return ext === 'flac' || ext === 'wav' ? '无损' : bitrate > 0 ? `${bitrate} kbps` : ext.toUpperCase();
}

function savedTrack(file, info, ext) {
  return { path: file, info: { ...info, path: file, name: path.basename(file) }, quality: audioQuality(info, ext) };
}

async function download(track, level = 'exhigh') {
  validateId(track?.id);
  if (typeof track.title !== 'string' || !track.title.trim() || typeof track.artist !== 'string') {
    throw new Error('歌曲信息不完整，请重新搜索。');
  }
  const bitrate = BITRATES.get(level);
  if (!bitrate) throw new Error('请选择有效的下载音质。');
  const key = `${track.id}:${level}`;
  if (downloads.has(key)) return downloads.get(key);
  const pending = downloadTrack(track, bitrate).then(async (file) => {
    const lyrics = await request('api/song/lyric', { id: track.id, lv: 1 }, 4000).catch(() => null);
    const text = lyrics?.lrc?.lyric;
    return { ...file, lrc: typeof text === 'string' ? text : '' };
  }).finally(() => downloads.delete(key));
  downloads.set(key, pending);
  return pending;
}

module.exports = { search, preview, download, openDownloads };
