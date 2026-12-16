#!/usr/bin/env python3
"""AntiZombieForge icon by A.R.J.
Flat 2D: glossy black rounded frame (inset ~75% of canvas, transparent
outside), gold ghost silhouette, vivid red slash, black eyes.
No white or off-white anywhere."""
from PIL import Image, ImageDraw
import math, os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
S = 2048  # supersample
BLACK = (10, 10, 12, 255)
BLACK2 = (26, 24, 30, 255)
GOLD = (227, 179, 65, 255)
GOLD_BRIGHT = (245, 207, 107, 255)
RED = (224, 35, 28, 255)
RED_DARK = (143, 19, 14, 255)


def draw_icon(size, inset_frac=0.125):
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    m = int(S * inset_frac)
    box = [m, m, S - m, S - m]
    r = int(S * 0.16)
    # glossy black frame: vertical gradient clipped to rounded rect
    frame = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    fd = ImageDraw.Draw(frame)
    for y in range(box[1], box[3]):
        t = (y - box[1]) / max(1, box[3] - box[1])
        c = tuple(int(BLACK2[i] + (BLACK[i] - BLACK2[i]) * t) for i in range(3)) + (255,)
        fd.line([(box[0], y), (box[2], y)], fill=c)
    mask = Image.new("L", (S, S), 0)
    ImageDraw.Draw(mask).rounded_rectangle(box, radius=r, fill=255)
    img.paste(frame, (0, 0), mask)
    d = ImageDraw.Draw(img)
    # gold rim
    d.rounded_rectangle(box, radius=r, outline=GOLD, width=int(S * 0.018))
    cx, cy = S // 2, int(S * 0.50)
    gw, gh = int(S * 0.33), int(S * 0.45)  # ghost width/height
    gx0, gx1 = cx - gw // 2, cx + gw // 2
    gy0, gy1 = cy - gh // 2, cy + gh // 2
    # ghost body: dome + sides + wavy hem
    pts = []
    for a in range(180, -1, -4):
        rad = math.radians(a)
        pts.append((cx + (gw // 2) * math.cos(rad), gy0 + gw // 2 - (gw // 2) * math.sin(rad)))
    waves = 4
    for i in range(waves * 16 + 1):
        t = i / (waves * 16)
        x = gx1 - t * gw
        y = gy1 - abs(math.sin(t * waves * math.pi)) * int(S * 0.035)
        pts.append((x, y))
    d.polygon(pts, fill=GOLD)
    # subtle flat gloss crescent on the dome
    d.arc([gx0 + int(gw*0.10), gy0 + int(S*0.015), gx1 - int(gw*0.10), gy0 + int(gw*0.92)], start=200, end=320, fill=GOLD_BRIGHT, width=int(S*0.016))
    # eyes + mouth in glossy black
    er = int(S * 0.032)
    ey = int(S * 0.455)
    for ex in (cx - int(S * 0.085), cx + int(S * 0.085)):
        d.ellipse([ex - er, ey - er, ex + er, ey + er], fill=BLACK)
    d.ellipse([cx - int(S * 0.035), int(S * 0.545), cx + int(S * 0.035), int(S * 0.615)], fill=BLACK)
    # vivid red prohibition ring + slash over ghost
    ring_r = int(S * 0.275)
    d.ellipse([cx - ring_r, cy - ring_r, cx + ring_r, cy + ring_r], outline=RED, width=int(S * 0.045))
    off = ring_r / math.sqrt(2)
    d.line([(cx - off, cy + off), (cx + off, cy - off)], fill=RED, width=int(S * 0.045))
    # red-dark edge accents on slash ends stay flat
    return img.resize((size, size), Image.LANCZOS)


def main():
    master = draw_icon(1024)
    master.save(os.path.join(ROOT, "icon-1024.png"))
    for size, name in [(512, "icon-512.png"), (192, "icon-192.png"),
                       (180, "apple-touch-icon.png"), (32, "favicon-32.png")]:
        draw_icon(size).save(os.path.join(ROOT, name))
    # maskable: extra safe-zone padding (icon occupies ~62%)
    draw_icon(512, inset_frac=0.19).save(os.path.join(ROOT, "icon-maskable-512.png"))
    # favicon.ico multi-size
    draw_icon(64).save(os.path.join(ROOT, "favicon.ico"),
                       sizes=[(16, 16), (32, 32), (48, 48), (64, 64)])
    # contact sheet: masks (circle/squircle/rounded) x sizes 96/64/48/32 on dark bg
    sizes = [96, 64, 48, 32]
    cell = 140
    sheet = Image.new("RGBA", (cell * 4, cell * 3), (18, 16, 20, 255))
    for row, kind in enumerate(["circle", "squircle", "rounded"]):
        for col, sz in enumerate(sizes):
            icon = draw_icon(256)
            mask = Image.new("L", (256, 256), 0)
            md = ImageDraw.Draw(mask)
            if kind == "circle":
                md.ellipse([0, 0, 255, 255], fill=255)
            elif kind == "squircle":
                md.rounded_rectangle([0, 0, 255, 255], radius=92, fill=255)
            else:
                md.rounded_rectangle([0, 0, 255, 255], radius=52, fill=255)
            icon.putalpha(mask)
            icon = icon.resize((sz, sz), Image.LANCZOS)
            x = col * cell + (cell - sz) // 2
            y = row * cell + (cell - sz) // 2
            sheet.alpha_composite(icon, (x, y))
    sheet.save(os.path.join(ROOT, "icon-contact-sheet.png"))
    print("icons written")


if __name__ == "__main__":
    main()
