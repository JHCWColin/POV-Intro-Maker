// 打包 Windows 应用：Electron + 全部源码 + 内置 FFmpeg + 离线字体 + 默认音乐 → dist/POV-Intro-Maker-win32-x64/
// 用法: npm run pack
const path = require('path');
const fs = require('fs');

const root = path.join(__dirname, '..');
const outDir = path.join(root, 'dist');

(async () => {
  const { packager } = await import('@electron/packager');
  const icon = path.join(root, 'build', 'icon.ico');
  const paths = await packager({
    dir: root,
    out: outDir,
    name: 'POV-Intro-Maker',
    platform: 'win32',
    arch: 'x64',
    overwrite: true,
    prune: true,
    asar: true,
    icon: fs.existsSync(icon) ? icon : undefined,
    appCopyright: 'POV Intro Maker',
    appVersion: require(path.join(root, 'package.json')).version,
    win32metadata: { CompanyName: 'POV Intro Maker', FileDescription: 'POV 片头制作器', ProductName: 'POV 片头制作器', OriginalFilename: 'POV-Intro-Maker.exe' },
    // 开发用内容不进入安装包；FFmpeg / 音乐走 extraResource（不被 asar 打包，spawn 可直接运行）
    ignore: [
      /^\/dist($|\/)/, /^\/tools($|\/)/, /^\/samples($|\/)/, /^\/_shots($|\/)/, /^\/\.git($|\/)/, /^\/scripts($|\/)/,
      /^\/resources($|\/)/, /\.md$/i, /^\/build\/icon\.png$/, /^\/package-lock\.json$/,
    ],
    extraResource: [
      path.join(root, 'resources', 'ffmpeg'),
      path.join(root, 'resources', 'music'),
      ...(fs.existsSync(path.join(root, 'samples')) ? [path.join(root, 'samples')] : []),
    ],
  });

  for (const p of paths) {
    const lic = path.join(p, 'third-party-licenses');
    fs.mkdirSync(path.join(lic, 'fonts'), { recursive: true });
    const fd = path.join(root, 'src', 'renderer', 'fonts', 'licenses');
    if (fs.existsSync(fd)) for (const f of fs.readdirSync(fd)) fs.copyFileSync(path.join(fd, f), path.join(lic, 'fonts', f));
    fs.copyFileSync(path.join(root, 'resources', 'ffmpeg', 'LICENSE-GPLv3.txt'), path.join(lic, 'FFmpeg-GPLv3.txt'));
    const readme = path.join(root, 'README.md');
    if (fs.existsSync(readme)) fs.copyFileSync(readme, path.join(p, '使用说明.md'));
  }
  console.log('打包完成：\n' + paths.join('\n'));
})().catch((e) => { console.error(e); process.exit(1); });
