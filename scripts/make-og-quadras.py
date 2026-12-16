# Imagem da prévia do link /quadras (WhatsApp e redes): "AGENDAMENTO DE QUADRAS" em cima da logo.
# Usa a logo de public/og-image.jpg e a fonte do site. Rodar: python scripts/make-og-quadras.py (precisa de Pillow e fonttools[woff]).
import sys
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer
from PIL import Image, ImageDraw, ImageFont

repo = sys.argv[1] if len(sys.argv) > 1 else "."
out = sys.argv[2] if len(sys.argv) > 2 else f"{repo}/public/og-quadras.jpg"
f = TTFont(f"{repo}/node_modules/@fontsource-variable/montserrat/files/montserrat-latin-wght-normal.woff2")
f.flavor = None
instancer.instantiateVariableFont(f, {"wght": 700}, inplace=True)
import tempfile, os
ttf = os.path.join(tempfile.gettempdir(), "mab-montserrat-700.ttf")
f.save(ttf)

src = Image.open(f"{repo}/public/og-image.jpg").convert("RGB")
bg = src.getpixel((10, 10))
# Recorta a logo: tudo que for bem mais claro que o fundo.
mask = src.convert("L").point(lambda v: 255 if v > 90 else 0)
box = mask.getbbox()
logo = src.crop(box)
W, H = 1200, 630
canvas = Image.new("RGB", (W, H), bg)
d = ImageDraw.Draw(canvas)

lines = ["AGENDAMENTO", "DE QUADRAS"]
size = 58
font = ImageFont.truetype(ttf, size)
track = 6  # espaço entre letras
def width(t):
    return sum(font.getlength(c) for c in t) + track * (len(t) - 1)
top = 52
line_h = int(size * 1.12)
for i, t in enumerate(lines):
    x = (W - width(t)) / 2
    y = top + i * line_h
    for c in t:
        d.text((x, y), c, font=font, fill=(255, 255, 255))
        x += font.getlength(c) + track
text_bottom = top + len(lines) * line_h
gap = 34
avail = H - 44 - (text_bottom + gap)
scale = avail / logo.height
logo = logo.resize((round(logo.width * scale), round(logo.height * scale)), Image.LANCZOS)
canvas.paste(logo, ((W - logo.width) // 2, text_bottom + gap))
canvas.save(out, quality=90, optimize=True, progressive=True)
print("bg", bg, "logo box", box, "logo final", logo.size, "texto", [round(width(t)) for t in lines])
