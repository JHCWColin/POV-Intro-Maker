# 把免安装版文件夹打成 zip，方便分发。大文件（FFmpeg dll、字体）已是压缩格式，zip 用 DEFLATE 即可。
import os
import sys
import time
import zipfile

root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
src = os.path.join(root, 'dist', 'POV-Intro-Maker-win32-x64')
out = os.path.join(root, 'dist', 'POV-Intro-Maker-win32-x64.zip')
if not os.path.isdir(src):
    sys.exit('先运行 npm run pack')
t0 = time.time()
n = 0
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED, compresslevel=6) as z:
    for dp, _, fs in os.walk(src):
        for f in fs:
            p = os.path.join(dp, f)
            z.write(p, os.path.join('POV-Intro-Maker', os.path.relpath(p, src)))
            n += 1
print(f'{n} files -> {out}  {os.path.getsize(out) / 1e6:.0f} MB  ({time.time() - t0:.0f}s)')
with zipfile.ZipFile(out) as z:
    print('zip integrity:', 'OK' if z.testzip() is None else 'BAD')
    names = z.namelist()
    print('contains exe:', any(x.endswith('POV-Intro-Maker.exe') for x in names), '| ffmpeg.exe:', any(x.endswith('resources/ffmpeg/ffmpeg.exe') for x in names), '| music:', any(x.endswith('default-music.mp3') for x in names))
