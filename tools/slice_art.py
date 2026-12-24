"""Slices the generated art sheets into the textures the game loads.

    python tools/slice_art.py

Input : art/src/*.png (raw generations)
Output: src/assets/img/<name>.jpg  (loaded by src/game/textures.ts)

Every generated sheet carries a small watermark in its bottom-right corner, so each
crop stays clear of that corner; mirrored-repeat wrapping hides the seams that cropping creates.
"""
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "art" / "src"
OUT = ROOT / "src" / "assets" / "img"
OUT.mkdir(parents=True, exist_ok=True)


def load(name: str) -> Image.Image:
    return Image.open(SRC / f"{name}.png").convert("RGB")


def crop(im: Image.Image, x0: float, y0: float, x1: float, y1: float) -> Image.Image:
    w, h = im.size
    return im.crop((int(x0 * w), int(y0 * h), int(x1 * w), int(y1 * h)))


# every texture is opaque, so JPEG keeps the download small on phones
def save(im: Image.Image, name: str, size: int) -> None:
    im.resize((size, size), Image.LANCZOS).save(OUT / f"{name}.jpg", quality=88, optimize=True, subsampling=0)
    print(f"{name}.jpg {size}x{size}")


# ---- food kit A: 3 x 3 ------------------------------------------------------
KIT_A = [  # (name, row, col)
    ("rice", 0, 0), ("tamago", 0, 1), ("salmon", 0, 2),
    ("shrimp", 1, 0), ("nori", 1, 1), ("cucumber", 1, 2),
    ("tomato", 2, 0), ("carrot", 2, 1), ("broccoli", 2, 2),
]
a = load("food_kit_a")
INSET = 0.028  # keep away from the divider lines
for name, r, c in KIT_A:
    x0, x1 = c / 3 + INSET, (c + 1) / 3 - INSET
    y0, y1 = r / 3 + INSET, (r + 1) / 3 - INSET
    if name == "broccoli":  # watermark sits in this tile's bottom-right: take the upper part
        y1 = r / 3 + 0.2
    save(crop(a, x0, y0, x1, y1), name, 512)

# ---- food kit B: 3 x 2 ------------------------------------------------------
b = load("food_kit_b")
COLS = [(0.008, 0.318), (0.345, 0.652), (0.678, 0.992)]
ROWS = [(0.008, 0.480), (0.518, 0.992)]
KIT_B = [("cheese", 0, 0), ("corn", 0, 1), ("sausage", 0, 2), ("fishcake", 1, 0), ("wood_board", 1, 1), ("wood_box", 1, 2)]
for name, r, c in KIT_B:
    y0, y1 = ROWS[r]
    if name == "wood_box":  # watermark in the bottom-right tile: use the upper 60 %
        y1 = y0 + (y1 - y0) * 0.6
    save(crop(b, COLS[c][0], y0, COLS[c][1], y1), name, 512)

# ---- table wood: drop the bottom-right corner, keep a square ----------------
t = load("wood_table")
save(crop(t, 0.0, 0.0, 0.9, 0.9), "wood_table", 1024)

# ---- kitchen wall: trim the watermark strip off the bottom ------------------
w = load("kitchen_wall")
wall = crop(w, 0.0, 0.0, 1.0, 0.912)
wall.save(OUT / "wall.jpg", quality=86, optimize=True)
print(f"wall.jpg {wall.size[0]}x{wall.size[1]}")

# ---- hero illustration for the menu / tutorial panels -----------------------
h = load("hero")
save(crop(h, 0.05, 0.03, 0.91, 0.89), "hero", 768)
