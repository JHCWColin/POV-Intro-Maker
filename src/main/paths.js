'use strict';
// 路径集中管理：开发环境 / 打包后均可使用
const path = require('path');
const fs = require('fs');
const { app } = require('electron');

const isPackaged = app.isPackaged;
const appRoot = path.join(__dirname, '..', '..');
const resourcesRoot = isPackaged ? process.resourcesPath : path.join(appRoot, 'resources');
const ffmpegDir = path.join(resourcesRoot, 'ffmpeg');

function pickBinary(name) {
  const bundled = path.join(ffmpegDir, name + '.exe');
  if (fs.existsSync(bundled)) return bundled;
  // 兜底：使用系统 PATH 中的 ffmpeg（仅开发调试时可能用到）
  return name;
}

module.exports = {
  isPackaged,
  appRoot,
  resourcesRoot,
  ffmpegDir,
  ffmpeg: pickBinary('ffmpeg'),
  ffprobe: pickBinary('ffprobe'),
  musicDir: path.join(resourcesRoot, 'music'),
  userMusicDir: () => path.join(app.getPath('music'), 'POV Intro Maker'),
  rendererRoot: path.join(appRoot, 'src', 'renderer'),
  preload: path.join(appRoot, 'src', 'preload', 'preload.js'),
  samplesDir: isPackaged ? path.join(resourcesRoot, 'samples') : path.join(appRoot, 'samples'),
  cacheDir() {
    const d = path.join(app.getPath('userData'), 'cache');
    fs.mkdirSync(d, { recursive: true });
    return d;
  },
};
