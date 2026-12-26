"""Site icon = the store's logo stretched over the whole square, as browsers showed logo.png at first (owner's choice, 26 Dec 2026:
no own drawing, and not the logo in its wide shape, which is tiny in a tab).

Writes web/public/favicon.ico (16, 32, 48), icon-192.png, apple-touch-icon.png (180, white with a margin: iOS makes transparent parts black)
and admin/public/favicon.ico. A new file in web/public itself must also be named in FILES of web/src/proxy.ts.

    python web/scripts/make_favicon.py      (needs Pillow)
"""
import io
import struct
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
LOGO = Image.open(ROOT / "web/public/img/logo.png").convert("RGBA")


def icon(size: int, margin: int = 0, back: tuple = (0, 0, 0, 0)) -> Image.Image:
    w = size - 2 * margin
    out = Image.new("RGBA", (size, size), back)
    out.alpha_composite(LOGO.resize((w, w), Image.LANCZOS), (margin, margin))
    return out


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


out = ico([icon(16), icon(32), icon(48)])
for p in ("web/public/favicon.ico", "admin/public/favicon.ico"):
    (ROOT / p).write_bytes(out)
icon(192).save(ROOT / "web/public/icon-192.png", optimize=True)
icon(180, 14, (255, 255, 255, 255)).convert("RGB").save(ROOT / "web/public/apple-touch-icon.png", optimize=True)
print("favicon.ico", len(out), "bytes")
