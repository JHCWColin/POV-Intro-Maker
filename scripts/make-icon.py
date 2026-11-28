# 生成应用图标（build/icon.ico + 256px PNG）。纯 Pillow 绘制，无外部素材。
# 设计：深蓝底 + 浅蓝取景框角标 + 斜体 “POV” + 光点
import os
from PIL import Image, ImageDraw, ImageFont, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'build')
os.makedirs(OUT, exist_ok=True)
FONT = os.path.join(ROOT, 'scripts', '_icon_font.ttf')


def find_font():
    # 优先使用已打包字体（woff2 需先转 ttf）；失败则回退系统粗体
    try:
        from fontTools.ttLib import TTFont
        src = os.path.join(ROOT, 'src', 'renderer', 'fonts', 'files', 'BarlowCondensed-BlackItalic.woff2')
        f = TTFont(src)
        f.flavor = None
        f.save(FONT)
        return FONT
    except Exception as e:  # noqa: BLE001
        print('font fallback:', e)
        for c in (r'C:\Windows\Fonts\arialbd.ttf', r'C:\Windows\Fonts\segoeuib.ttf'):
            if os.path.exists(c):
                return c
    return None


S = 1024
img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(img)

# 圆角底板 + 垂直渐变
bg = Image.new('RGBA', (S, S))
px = bg.load()
for y in range(S):
    t = y / (S - 1)
    r = int(10 + 14 * t); g = int(26 + 52 * (1 - abs(0.5 - t) * 2) * 0.5 + 18 * t); b = int(52 + 70 * t)
    for x in range(S):
        px[x, y] = (r, g, b, 255)
mask = Image.new('L', (S, S), 0)
ImageDraw.Draw(mask).rounded_rectangle([40, 40, S - 40, S - 40], radius=210, fill=255)
img.paste(bg, (0, 0), mask)

# 光晕
glow = Image.new('RGBA', (S, S), (0, 0, 0, 0))
gd = ImageDraw.Draw(glow)
gd.ellipse([180, 300, 880, 760], fill=(110, 190, 255, 120))
glow = glow.filter(ImageFilter.GaussianBlur(90))
img = Image.alpha_composite(img, glow)
d = ImageDraw.Draw(img)

# 取景框角标
c = (166, 222, 255, 255)
L = 150; W = 26; m = 150
for (x0, y0, sx, sy) in [(m, m, 1, 1), (S - m, m, -1, 1), (m, S - m, 1, -1), (S - m, S - m, -1, -1)]:
    d.line([(x0, y0 + sy * L), (x0, y0), (x0 + sx * L, y0)], fill=c, width=W, joint='curve')

# “POV”
fp = find_font()
size = 400
font = ImageFont.truetype(fp, size) if fp else ImageFont.load_default()
txt = 'POV'
tw = d.textlength(txt, font=font)
x = (S - tw) / 2 - 6
y = S / 2 - size * 0.58
for dx, dy, col in [(10, 12, (6, 40, 88, 255)), (0, 0, (255, 255, 255, 255))]:
    d.text((x + dx, y + dy), txt, font=font, fill=col)

# 高光点
for (cx, cy, r) in [(S - 270, 262, 26), (S - 270, 262, 70)]:
    a = 255 if r < 40 else 70
    d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=(255, 255, 255, a))

img.save(os.path.join(OUT, 'icon.png'))
img.resize((256, 256), Image.LANCZOS).save(os.path.join(OUT, 'icon-256.png'))
img.save(os.path.join(OUT, 'icon.ico'), sizes=[(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (24, 24), (16, 16)])
if os.path.exists(FONT):
    os.remove(FONT)
print('icon written to', OUT)
