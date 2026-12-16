#!/usr/bin/env python3
"""FontForge icon by A.R.J. Clean flat 2D, transparent outside the frame,
glossy black only inside, a geometric gold F letterform with a vivid red
middle bar and baseline dot. No white or off-white anywhere. The frame
occupies about 75% of the canvas so circle, squircle, and rounded
launcher masks never crop it."""
from PIL import Image, ImageDraw, ImageChops
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
S = 4096
img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(img)
u = S / 512.0

def rr(box, r, **kw): d.rounded_rectangle([v * u for v in box], radius=r * u, **kw)
def rect(box, **kw): d.rectangle([v * u for v in box], **kw)

rr([64, 64, 448, 448], 88, fill=(10, 10, 12, 255))
rr([64, 64, 448, 448], 88, outline=(212, 160, 32, 255), width=int(9 * u))
sheen = Image.new("RGBA", (S, S), (0, 0, 0, 0))
ImageDraw.Draw(sheen).polygon(
    [(96 * u, 448 * u), (300 * u, 64 * u), (410 * u, 64 * u), (210 * u, 448 * u)],
    fill=(255, 205, 80, 14))
mask = Image.new("L", (S, S), 0)
ImageDraw.Draw(mask).rounded_rectangle([72 * u, 72 * u, 440 * u, 440 * u], radius=82 * u, fill=255)
sheen.putalpha(ImageChops.multiply(sheen.getchannel("A"), mask))
img.alpha_composite(sheen)
d = ImageDraw.Draw(img)

GOLD = (230, 178, 45, 255)
GOLD_DARK = (196, 138, 24, 255)
RED = (216, 28, 40, 255)
BLACK = (10, 10, 12, 255)

# Geometric F: stem, top bar, red middle bar, serif feet.
rect([176, 140, 224, 372], fill=GOLD)                 # stem
rect([176, 140, 356, 188], fill=GOLD)                 # top bar
rect([176, 232, 322, 274], fill=RED)                  # middle bar (red accent)
rect([156, 140, 244, 164], fill=GOLD_DARK)            # top serif
rect([156, 348, 244, 372], fill=GOLD_DARK)            # bottom serif
rect([332, 140, 356, 212], fill=GOLD_DARK)            # top-bar terminal
rect([298, 232, 322, 296], fill=(168, 18, 28, 255))   # middle-bar terminal
# Baseline rule and red dot, suggesting a type specimen line.
rect([156, 396, 356, 404], fill=GOLD_DARK)
d.ellipse([338 * u, 384 * u, 370 * u, 416 * u], fill=RED, outline=BLACK, width=int(5 * u))

master = img.resize((1024, 1024), Image.LANCZOS)
master.save(os.path.join(ROOT, "icon-1024.png"))
for size, name in [(512, "icon-512.png"), (192, "icon-192.png"),
                   (180, "apple-touch-icon.png"), (512, "icon-maskable-512.png")]:
    master.resize((size, size), Image.LANCZOS).save(os.path.join(ROOT, name))
master.resize((64, 64), Image.LANCZOS).save(
    os.path.join(ROOT, "favicon.ico"), sizes=[(16, 16), (32, 32), (48, 48), (64, 64)])

sheet = Image.new("RGB", (1400, 900), (70, 70, 78))
sd = ImageDraw.Draw(sheet)
def masked(size, shape):
    im = master.resize((size, size), Image.LANCZOS)
    m = Image.new("L", (size, size), 0)
    md = ImageDraw.Draw(m)
    if shape == "circle": md.ellipse([0, 0, size, size], fill=255)
    elif shape == "squircle": md.rounded_rectangle([0, 0, size, size], radius=int(size * 0.36), fill=255)
    else: md.rounded_rectangle([0, 0, size, size], radius=int(size * 0.22), fill=255)
    out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    out.paste(im, (0, 0), m)
    return out
x = 40
for shape in ["circle", "squircle", "rounded"]:
    sheet.paste(masked(300, shape), (x, 40), masked(300, shape))
    sd.text((x + 90, 355), shape, fill=(240, 220, 160))
    x += 340
x = 40
for size in [192, 128, 96, 64, 48, 32]:
    im = master.resize((size, size), Image.LANCZOS)
    sheet.paste(im, (x, 460), im)
    sd.text((x, 470 + size), f"{size}px", fill=(240, 220, 160))
    x += size + 60
sheet.save(os.path.join(ROOT, "icon-contact-sheet.png"))
print("icons written")
