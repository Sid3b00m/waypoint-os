#!/usr/bin/env python3
"""Convert a QEMU screendump (PPM P6) to PNG, stdlib only. Usage: ppm2png.py in.ppm out.png"""
import sys, zlib, struct
data = open(sys.argv[1], "rb").read()
parts = data.split(maxsplit=4)
assert parts[0] == b"P6"
w, h, mx = int(parts[1]), int(parts[2]), int(parts[3])
px = parts[4][:w * h * 3]
raw = b"".join(b"\0" + px[y * w * 3:(y + 1) * w * 3] for y in range(h))
def chunk(t, d): return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)
open(sys.argv[2], "wb").write(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) +
                              chunk(b"IDAT", zlib.compress(raw, 6)) + chunk(b"IEND", b""))
