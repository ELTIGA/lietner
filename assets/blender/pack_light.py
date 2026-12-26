"""Turns the baked light (linear float .npy from build_desk.py) into the sRGB WebPs the app loads."""
import os

import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "out")
ASSETS = os.path.join(os.path.dirname(os.path.dirname(HERE)), "src/scene/assets")
# Skylight is stored at this fraction of its value, so the brighter window side fits in 0-1 (LIGHT_SCALE in materials.ts).
SCALE = 1 / 1.6

for mode in ("landscape", "portrait"):
    for part, quality in (("towers", 86), ("room", 100)):
        path = os.path.join(OUT, f"light-{part}-{mode}.npy")
        if not os.path.exists(path):
            continue
        light = np.clip(np.load(path) * SCALE, 0, 1)
        srgb = np.where(light <= 0.0031308, light * 12.92, 1.055 * np.power(light, 1 / 2.4) - 0.055)
        image = Image.fromarray(np.clip(srgb * 255 + 0.5, 0, 255).astype(np.uint8))
        if part == "room":
            # Only broad, soft gradients: a small image at top quality has no compression blocks to show up on the wall.
            image = image.resize((image.width // 2, image.height // 2), Image.LANCZOS)
        target = os.path.join(ASSETS, f"light-{part}-{mode}.webp")
        image.save(target, quality=quality, method=6)
        print(os.path.basename(target), os.path.getsize(target) // 1024, "KB")
