"""Draw the app icon (an 8-ball on felt) as PNGs with only the standard library.

Usage: python3 tools/make_icons.py   →  writes icons/icon-<size>.png
"""
import math
import os
import struct
import zlib

SIZES = [48, 72, 96, 144, 180, 192, 512]
OUT = os.path.join(os.path.dirname(__file__), "..", "icons")


def shade(u, v):
    """Colour at normalised coordinates u, v in [-0.5, 0.5]."""
    r = math.hypot(u, v)
    # felt background with a soft lamp falloff
    k = max(0.0, 1 - r * 1.4)
    bg = (int(10 + 18 * k), int(42 + 50 * k), int(26 + 26 * k))
    R = 0.36
    if r > R:
        return bg
    # black ball with a lamp highlight
    lx, ly = u + 0.12, v + 0.13
    hl = max(0.0, 1 - math.hypot(lx, ly) / 0.16) ** 2
    rim = (r / R) ** 6
    base = 18 + 60 * hl - 12 * rim
    col = (base, base, base)
    # white number circle
    if math.hypot(u, v - 0.0) < 0.15:
        col = (238, 234, 222)
        # the "8": two rings
        for cy, ro, th in ((-0.045, 0.043, 0.019), (0.05, 0.053, 0.021)):
            d = math.hypot(u, v - cy)
            if ro - th <= d <= ro:
                col = (20, 20, 20)
    return tuple(int(max(0, min(255, c))) for c in col)


def render(size, ss=3):
    rows = []
    for y in range(size):
        row = bytearray([0])  # filter type 0
        for x in range(size):
            acc = [0, 0, 0]
            for sy in range(ss):
                for sx in range(ss):
                    u = (x + (sx + 0.5) / ss) / size - 0.5
                    v = (y + (sy + 0.5) / ss) / size - 0.5
                    c = shade(u, v)
                    acc[0] += c[0]
                    acc[1] += c[1]
                    acc[2] += c[2]
            n = ss * ss
            row += bytes((acc[0] // n, acc[1] // n, acc[2] // n))
        rows.append(bytes(row))
    return b"".join(rows)


def png(size, raw):
    def chunk(tag, data):
        c = struct.pack(">I", len(data)) + tag + data
        return c + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b"")


if __name__ == "__main__":
    os.makedirs(OUT, exist_ok=True)
    for s in SIZES:
        with open(os.path.join(OUT, f"icon-{s}.png"), "wb") as f:
            f.write(png(s, render(s, 2 if s >= 256 else 3)))
        print("icon", s)
