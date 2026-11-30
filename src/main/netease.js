'use strict';

const { app, net, shell } = require('electron');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { probe } = require('./ffmpeg');

const API = 'https://ncm-api.prod.gbclstudio.cn/';
const PAGE_SIZE = 8;
const FORMATS = new Set(['mp3', 'flac', 'm4a', 'aac', 'wav', 'ogg', 'opus']);
const LEVELS = new Set(['standard', 'higher', 'exhigh', 'lossless']);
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
  const { result } = await request('cloudsearch', { keywords: keywords.trim(), type: 1, limit: PAGE_SIZE, offset });
  if (!result || (!Array.isArray(result.songs) && result.songCount !== 0)) {
    throw new Error('网易云音乐返回的搜索结果异常，请稍后重试。');
  }
  const songs = (result.songs || []).filter((song) =>
    Number.isSafeInteger(song.id) && song.id > 0 && typeof song.name === 'string'
  ).map((song) => ({
    id: song.id,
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

async function preview(id) {
  validateId(id);
  const { data } = await request('song/url/v1', { id, level: 'standard', unblock: 'false' });
  const audio = data?.[0];
  if (audio?.code !== 200 || !audio.url) throw new Error('这首歌暂时无法试听，可以试试其他版本。');
  return { url: cdnUrl(audio.url), trial: Boolean(audio.freeTrialInfo) };
}

function downloadDir() {
  return path.join(app.getPath('music'), 'POV Intro Maker');
}

async function openDownloads() {
  const dir = downloadDir();
  await fsp.mkdir(dir, { recursive: true });
  const error = await shell.openPath(dir);
  if (error) throw new Error('无法打开音乐下载文件夹。');
}

async function downloadTrack({ id, title, artist }, level) {
  const { data: audio } = await request('song/download/url/v1', { id, level });
  if (audio?.code !== 200 || !audio.url || audio.freeTrialInfo) {
    throw new Error('网易云未提供这首歌的完整下载，可以换一首或试试其他版本。');
  }
  const ext = String(audio.type).toLowerCase();
  const expectedSize = Number(audio.size) || 0;
  if (!FORMATS.has(ext)) throw new Error('这首歌的下载格式暂不支持。');
  if (expectedSize > MAX_AUDIO_BYTES) throw new Error('这首歌的文件超过 100 MB。');

  const url = cdnUrl(audio.url);
  const bitrate = Math.round(Number(audio.br) / 1000);
  const quality = audio.level === 'lossless' || ext === 'flac' ? '无损' : bitrate > 0 ? `${bitrate} kbps` : ext.toUpperCase();
  const dir = downloadDir();
  const label = [title, artist].filter(Boolean).join(' - ').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_');
  const stem = `${id} - ${Array.from(label).slice(0, 60).join('').trim()} [${quality}]`;
  const dest = path.join(dir, `${stem}.${ext}`);
  const temp = path.join(dir, `.${id}-${randomUUID()}.part.${ext}`);
  try {
    await fsp.mkdir(dir, { recursive: true });
    if (fs.existsSync(dest)) {
      const info = await probe(dest).catch(() => null);
      if (info?.hasAudio && info.duration > 0 && (!expectedSize || info.size === expectedSize)) {
        return { path: dest, info, quality };
      }
    }
    const signal = AbortSignal.timeout(90000);
    const response = await net.fetch(url, { redirect: 'error', signal });
    if (response.status !== 200 || !response.body) throw new Error('下载地址已失效。');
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
    if (!info.hasAudio || !Number.isFinite(info.duration) || info.duration <= 0) throw new Error('音频文件无法读取。');
    await fsp.rename(temp, dest);
    return { path: dest, info, quality };
  } catch {
    throw new Error('歌曲下载或保存失败，请检查网络与下载文件夹后重试。');
  } finally {
    await fsp.rm(temp, { force: true }).catch(() => {});
  }
}

async function download(track, level = 'exhigh') {
  validateId(track?.id);
  if (typeof track.title !== 'string' || !track.title.trim() || typeof track.artist !== 'string') {
    throw new Error('歌曲信息不完整，请重新搜索。');
  }
  if (!LEVELS.has(level)) throw new Error('请选择有效的下载音质。');
  const key = `${track.id}:${level}`;
  if (downloads.has(key)) return downloads.get(key);
  const pending = downloadTrack(track, level).then(async (file) => {
    const lyrics = await request('lyric', { id: track.id }, 4000).catch(() => null);
    const text = lyrics?.lrc?.lyric;
    return { ...file, lrc: typeof text === 'string' ? text : '' };
  }).finally(() => downloads.delete(key));
  downloads.set(key, pending);
  return pending;
}

module.exports = { search, preview, download, openDownloads };
