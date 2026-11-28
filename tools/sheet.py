# 开发工具：把若干静帧拼成带标签的联系表，方便目视检查。
# 用法: python tools/sheet.py out.jpg cols tileWidth img1 img2 ...
import sys
from PIL import Image, ImageDraw, ImageFont

out, cols, tw = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
files = sys.argv[4:]
tiles = []
for f in files:
    im = Image.open(f).convert('RGB')
    h = round(im.height * tw / im.width)
    im = im.resize((tw, h), Image.LANCZOS)
    d = ImageDraw.Draw(im)
    label = f.replace('\\', '/').split('/')[-1].replace('.png', '')
    d.rectangle([0, 0, 8 * len(label) + 10, 20], fill=(0, 0, 0))
    d.text((4, 4), label, fill=(255, 255, 0))
    tiles.append(im)
rows = (len(tiles) + cols - 1) // cols
th = tiles[0].height
sheet = Image.new('RGB', (cols * tw + (cols + 1) * 4, rows * th + (rows + 1) * 4), (20, 20, 20))
for i, im in enumerate(tiles):
    r, c = divmod(i, cols)
    sheet.paste(im, (4 + c * (tw + 4), 4 + r * (th + 4)))
sheet.save(out, quality=90)
print(out, sheet.size)
