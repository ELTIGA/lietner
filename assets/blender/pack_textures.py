"""
Makes the small images that go with the baked light:

- oak.webp: "Silver Oak Veneer 01" by Jenelle van Heerden, Poly Haven (CC0), https://polyhaven.com/a/silver_oak_veneer_01
- sun-window.webp: what the daylight passes through, a paned window with a branch outside it
- lamp-pool.webp: the falloff of a desk lamp
"""
import math
import os

import numpy as np
from PIL import Image, ImageDraw, ImageEnhance, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
ASSETS = os.path.join(ROOT, "src/scene/assets")


def save(image, name, quality):
    path = os.path.join(ASSETS, name)
    image.save(path, quality=quality, method=6)
    print(name, os.path.getsize(path) // 1024, "KB")


oak = Image.open(os.path.join(ROOT, "assets/textures/silver_oak_veneer_01_diff_1k.jpg")).convert("RGB")
save(ImageEnhance.Color(ImageEnhance.Brightness(oak).enhance(1.04)).enhance(1.12), "oak.webp", 78)

SIZE = 512
BIG = SIZE * 2
rng = np.random.default_rng(7)


def leaf(draw, x, y, length, angle, value):
    """A pointed oval."""
    points = []
    for side in (1, -1):
        for i in range(13):
            t = i / 12 if side > 0 else 1 - i / 12
            across = side * math.sin(math.pi * t) ** 0.8 * length * 0.21
            along = t * length
            points.append((x + along * math.cos(angle) - across * math.sin(angle), y + along * math.sin(angle) + across * math.cos(angle)))
    draw.polygon(points, fill=value)


# Window: three panes across, sharp enough to read as a window, soft enough to be metres away.
window = Image.new("L", (BIG, BIG), 0)
draw = ImageDraw.Draw(window)
left, top, right, bottom, bar = 70, 40, 954, 990, 26
draw.rectangle((left, top, right, bottom), fill=255)
for i in (1, 2):
    x = left + (right - left) * i / 3
    draw.rectangle((x - bar / 2, top, x + bar / 2, bottom), fill=0)
y = top + (bottom - top) * 0.36
draw.rectangle((left, y - bar / 2, right, y + bar / 2), fill=0)
window = window.filter(ImageFilter.GaussianBlur(9))

branch = Image.new("L", (BIG, BIG), 0)
draw = ImageDraw.Draw(branch)
for sx, sy, heading, count in ((60, 60, 0.62, 13), (300, -10, 0.95, 10), (-10, 330, 0.18, 9)):
    x, y, angle = sx, sy, heading
    for i in range(count):
        nx, ny = x + 34 * math.cos(angle), y + 34 * math.sin(angle)
        draw.line((x, y, nx, ny), fill=255, width=6)
        x, y = nx, ny
        angle += rng.uniform(-0.16, 0.16)
        for side in (1, -1):
            leaf(draw, x, y, rng.uniform(70, 112), angle + side * rng.uniform(0.6, 1.15), 255)
branch = branch.filter(ImageFilter.GaussianBlur(13))
mask = np.asarray(window, dtype=np.float32) / 255 * (1 - 0.72 * np.asarray(branch, dtype=np.float32) / 255)
save(Image.fromarray((mask * 255).astype(np.uint8)).convert("RGB").resize((SIZE, SIZE), Image.LANCZOS), "sun-window.webp", 72)

yy, xx = np.mgrid[0:SIZE, 0:SIZE] / (SIZE - 1) * 2 - 1
radius = np.sqrt(xx**2 + yy**2)
pool = 0.03 + 0.97 / (1 + np.exp((radius - 0.5) * 9)) / (1 / (1 + math.exp(-4.5)))
save(Image.fromarray((pool * 255).astype(np.uint8)).convert("RGB"), "lamp-pool.webp", 88)
