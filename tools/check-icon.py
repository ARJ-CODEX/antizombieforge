#!/usr/bin/env python3
"""Verify AntiZombieForge icons: transparent corners, zero white/off-white
pixels, frame inset within safe zone. By A.R.J."""
from PIL import Image
import os, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
fail = 0
for name in ["icon-1024.png", "icon-512.png", "icon-192.png",
             "apple-touch-icon.png", "icon-maskable-512.png", "favicon-32.png"]:
    path = os.path.join(ROOT, name)
    img = Image.open(path).convert("RGBA")
    w, h = img.size
    corners = [img.getpixel((0, 0)), img.getpixel((w - 1, 0)),
               img.getpixel((0, h - 1)), img.getpixel((w - 1, h - 1))]
    white = 0
    for r, g, b, a in img.getdata():
        if a > 8 and r > 235 and g > 235 and b > 235:
            white += 1
    bbox = img.getchannel("A").point(lambda a: 255 if a > 128 else 0).getbbox()
    inset = bbox[0] / w if bbox else 0
    ok = all(c[3] == 0 for c in corners) and white == 0 and inset >= 0.08
    print(f"{name}: {w}x{h} corners_transparent={all(c[3]==0 for c in corners)} "
          f"white_pixels={white} left_inset={inset:.3f} {'OK' if ok else 'FAIL'}")
    if not ok:
        fail += 1
sys.exit(1 if fail else 0)
