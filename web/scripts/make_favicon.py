"""Site icon: "LED" in white on the blue of the logo, square (the logo itself is wide and unreadable at 16 px).

Every small size is drawn on its own pixel grid, so the letters stay sharp in a browser tab.
Writes web/public/favicon.ico (16, 32, 48), icon-192.png, apple-touch-icon.png (180, no round corners: iOS makes them itself)
and admin/public/favicon.ico. A new file in web/public itself must also be named in FILES of web/src/proxy.ts.

    python web/scripts/make_favicon.py      (needs Pillow)
"""
import io
import struct
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[2]
TOP, BOTTOM = (15, 111, 212), (0, 62, 150)  # the gradient of the logo's tiles
SS = 8  # drawn 8 times bigger, then reduced


def icon(size: int, margin: float, letter: float, gap: float, stroke: float, arm: float, top: float, radius: float) -> Image.Image:
    """margin + 3 letters + 2 gaps + margin = size; `arm` = free space between the arms of E; all in pixels of the final icon"""
    s = lambda v: round(v * SS)
    height = 3 * stroke + 2 * arm
    bg = Image.new("RGBA", (1, size * SS))
    for y in range(size * SS):
        t = y / (size * SS - 1)
        bg.putpixel((0, y), tuple(round(a + (b - a) * t) for a, b in zip(TOP, BOTTOM)) + (255,))
    bg = bg.resize((size * SS, size * SS))
    if radius:
        mask = Image.new("L", bg.size, 0)
        ImageDraw.Draw(mask).rounded_rectangle((0, 0, size * SS - 1, size * SS - 1), s(radius), fill=255)
        bg.putalpha(mask)
    ink = Image.new("L", bg.size, 0)
    d = ImageDraw.Draw(ink)
    box = lambda x, y, w, h, fill=255: d.rectangle((s(x), s(y), s(x + w) - 1, s(y + h) - 1), fill=fill)
    x = margin
    box(x, top, stroke, height), box(x, top + height - stroke, letter, stroke)  # L
    x += letter + gap
    box(x, top, stroke, height)  # E
    for i in range(3):
        box(x, top + i * (stroke + arm), letter if i != 1 else letter - (stroke / 3 if size > 16 else 0), stroke)
    x += letter + gap
    r = letter * 0.62  # D: an outer shape with two round corners minus the same shape inside
    d.rounded_rectangle((s(x), s(top), s(x + letter) - 1, s(top + height) - 1), s(r), fill=255, corners=(False, True, True, False))
    d.rounded_rectangle((s(x + stroke), s(top + stroke), s(x + letter - stroke) - 1, s(top + height - stroke) - 1), s(max(0.0, r - stroke)), fill=0, corners=(False, True, True, False))
    white = Image.new("RGBA", bg.size, (255, 255, 255, 255))
    white.putalpha(ink)
    bg.alpha_composite(white)
    return bg.resize((size, size), Image.BOX)


def big(size: int, radius: float) -> Image.Image:
    k = size / 48
    return icon(size, 3.6 * k, 11.6 * k, 3 * k, 4 * k, 4.6 * k, (48 - 21.2) / 2 * k, radius * k)


def ico(images: list[Image.Image]) -> bytes:
    """.ico with one PNG per size (Pillow would scale one picture down instead)"""
    files = []
    for im in images:
        b = io.BytesIO()
        im.save(b, "PNG", optimize=True)
        files.append(b.getvalue())
    head, at = struct.pack("<HHH", 0, 1, len(files)), 6 + 16 * len(files)
    for im, f in zip(images, files):
        head += struct.pack("<BBBBHHII", im.width % 256, im.height % 256, 0, 0, 1, 32, len(f), at)
        at += len(f)
    return head + b"".join(files)


small = [
    icon(16, 1, 4, 1, 1, 2, 5, 3),
    icon(32, 2, 8, 2, 3, 3, 8, 6),
    icon(48, 3, 12, 3, 4, 5, 13, 9),
]
out = ico(small)
for p in ("web/public/favicon.ico", "admin/public/favicon.ico"):
    (ROOT / p).write_bytes(out)
big(192, 9).save(ROOT / "web/public/icon-192.png", optimize=True)
big(180, 0).convert("RGB").save(ROOT / "web/public/apple-touch-icon.png", optimize=True)
print("favicon.ico", len(out), "bytes")
