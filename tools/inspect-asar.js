// 开发工具：检查打包后的 app.asar 内容（路径统一为 /）
const path = require('path');
const asar = require('@electron/asar');
const target = process.argv[2] || path.join(__dirname, '..', 'dist', 'POV-Intro-Maker-win32-x64', 'resources', 'app.asar');
const l = asar.listPackage(target).map((x) => x.split('\\').join('/'));
console.log('entries', l.length);
console.log('fonts woff2:', l.filter((x) => x.includes('fonts/files/') && x.endsWith('.woff2')).length);
console.log('index.html:', l.some((x) => x.endsWith('renderer/index.html')), ' render.html:', l.some((x) => x.endsWith('renderer/render.html')));
console.log('main+preload files:', l.filter((x) => /src\/(main|preload)\//.test(x)).length, ' engine files:', l.filter((x) => x.includes('/engine/')).length);
console.log('leaks → tools:', l.some((x) => x.includes('/tools/')), ' ffmpeg:', l.some((x) => x.includes('/resources/ffmpeg')), ' scripts:', l.some((x) => x.includes('/scripts/')), ' music:', l.some((x) => x.includes('/resources/music')));
