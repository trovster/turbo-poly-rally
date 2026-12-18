"""Regenerates the iOS launch images (public/assets/startup/) and prints the <link> tags for index.html.
Flat TPR purple with the icon dead centre, matching #splash in index.html so launch -> loading is seamless.
Needs Pillow: python3 scripts/startup-images.py"""
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'public/assets/startup'
BG = (0x3B, 0x2A, 0x6B)
ICON, RADIUS = 112, 26  # css px, same as #splash img
# (css width, css height, pixel ratio)
DEVICES = [
    (440, 956, 3), (402, 874, 3), (430, 932, 3), (393, 852, 3), (428, 926, 3), (390, 844, 3),
    (375, 812, 3), (414, 896, 3), (414, 896, 2), (375, 667, 2), (414, 736, 3),
    (820, 1180, 2), (834, 1194, 2), (834, 1112, 2), (768, 1024, 2), (1024, 1366, 2),
]
icon = Image.open(ROOT / 'public/assets/ui/icon-512.png').convert('RGBA')
OUT.mkdir(parents=True, exist_ok=True)
links = []
for w, h, r in DEVICES:
    for orient, (cw, ch) in (('portrait', (w, h)), ('landscape', (h, w))):
        pw, ph = cw * r, ch * r
        img = Image.new('RGB', (pw, ph), BG)
        s = ICON * r
        ic = icon.resize((s, s), Image.LANCZOS)
        mask = Image.new('L', (s, s), 0)
        ImageDraw.Draw(mask).rounded_rectangle((0, 0, s - 1, s - 1), RADIUS * r, fill=255)
        ic.putalpha(Image.composite(ic.getchannel('A'), mask, mask))
        img.paste(ic, ((pw - s) // 2, (ph - s) // 2), ic)
        name = f'{pw}x{ph}.png'
        img.save(OUT / name, optimize=True)
        links.append(
            f'    <link rel="apple-touch-startup-image" href="%BASE_URL%assets/startup/{name}" '
            f'media="(device-width: {w}px) and (device-height: {h}px) and (-webkit-device-pixel-ratio: {r}) and (orientation: {orient})" />'
        )
print('\n'.join(links))
