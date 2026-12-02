#!/usr/bin/env python3
"""Generate Waypoint OS boot/installer artwork from waypoint-logo-512.png (needs python3-pil).
Usage: make-branding.py <outdir>   -> grub-bg.png (1024x768), calamares-logo.png (96), welcome.png"""
import os, sys
from PIL import Image, ImageDraw, ImageFont
HERE = os.path.dirname(os.path.abspath(__file__))
out = sys.argv[1]; os.makedirs(out, exist_ok=True)
logo = Image.open(os.path.join(HERE, "waypoint-logo-512.png")).convert("RGBA")
def font(size, bold=True):
    for p in ("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf" if bold else "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
              "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf"):
        if os.path.exists(p):
            return ImageFont.truetype(p, size)
    return ImageFont.load_default()
# GRUB background: dark olive with the logo and name across the top; menu sits below (y > 300)
W, H = 1024, 768
bg = Image.new("RGB", (W, H), (26, 27, 14))
d = ImageDraw.Draw(bg)
for y in range(H):  # subtle vertical gradient
    t = y / H
    d.line([(0, y), (W, y)], fill=(int(42 - 20 * t), int(44 - 20 * t), int(32 - 18 * t)))
lg = logo.resize((150, 150), Image.LANCZOS)
bg.paste(lg, (80, 70), lg)
d.text((250, 92), "Waypoint OS", font=font(64), fill=(247, 238, 220))
d.text((254, 172), "Offline survival knowledge and AI server", font=font(24, False), fill=(201, 185, 159))
d.line([(80, 250), (W - 80, 250)], fill=(168, 74, 18), width=3)
d.text((80, H - 60), "Based on Project N.O.M.A.D. by Crosstalk Solutions  |  Ubuntu 26.04 base  |  unofficial build",
       font=font(16, False), fill=(175, 175, 165))
bg.save(os.path.join(out, "grub-bg.png"), optimize=True)
logo.resize((96, 96), Image.LANCZOS).save(os.path.join(out, "calamares-logo.png"))
# Calamares welcome image
wl = Image.new("RGBA", (420, 140), (0, 0, 0, 0)); dw = ImageDraw.Draw(wl)
s = logo.resize((128, 128), Image.LANCZOS); wl.paste(s, (0, 6), s)
dw.text((140, 30), "Waypoint OS", font=font(44), fill=(66, 68, 32)); dw.text((142, 88), "Installer", font=font(22, False), fill=(107, 93, 79))
wl.save(os.path.join(out, "calamares-welcome.png"))
print("branding ->", out)
