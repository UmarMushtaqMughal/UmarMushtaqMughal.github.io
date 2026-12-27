"""Subset the two typefaces and export letter outlines for the 3D words.

    npm install --no-save @fontsource-variable/anybody @fontsource-variable/atkinson-hyperlegible-next
    .venv/Scripts/pip install fonttools brotli skia-pathops
    .venv/Scripts/python tools/fonts.py

Only needed when a typeface changes. Outputs go to src/assets:

    anybody.woff2      display face, fixed weight, width axis kept
    atkinson.woff2     text face, weight axis kept
    glyphs.json        outlines of A-Z, 0-9 and a few marks for src/stage/lettering.js
"""
from __future__ import annotations

import json
import sys
from io import BytesIO
from pathlib import Path

from fontTools import subset
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.ttLib import TTFont
from fontTools.ttLib.removeOverlaps import removeOverlaps
from fontTools.varLib import instancer

ROOT = Path(__file__).resolve().parent.parent
MODULES = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "node_modules"
ASSETS = ROOT / "src" / "assets"
ANYBODY = MODULES / "@fontsource-variable/anybody/files/anybody-latin-standard-normal.woff2"
ATKINSON = (
    MODULES
    / "@fontsource-variable/atkinson-hyperlegible-next/files/atkinson-hyperlegible-next-latin-wght-normal.woff2"
)

TEXT = "".join(chr(code) for code in range(0x20, 0x7F)) + "\u00a0\u00b7\u2013\u2014\u2018\u2019\u201c\u201d\u2026\u2192\u2197\u00d7"
WALL = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-+."
DISPLAY_WEIGHT = 880
WALL_WIDTH = 66


def make_subset(source: Path, axes: dict, text: str, path: Path) -> None:
    """Keep only the characters the site uses, then pin or narrow the variable axes."""
    font = TTFont(source)
    options = subset.Options()
    options.layout_features = ["kern", "liga", "calt", "ccmp", "mark", "tnum"]
    options.name_IDs = [0, 1, 2, 13, 14]
    options.notdef_outline = True
    worker = subset.Subsetter(options)
    worker.populate(text=text)
    worker.subset(font)
    font.flavor = None
    buffer = BytesIO()
    font.save(buffer)
    buffer.seek(0)

    pinned = instancer.instantiateVariableFont(TTFont(buffer), axes)
    pinned.flavor = "woff2"
    pinned.save(path)
    print(f"{path.name:<16} {path.stat().st_size / 1024:6.1f} KB")


def main() -> None:
    ASSETS.mkdir(parents=True, exist_ok=True)

    make_subset(ANYBODY, {"wght": DISPLAY_WEIGHT, "wdth": (50, 100)}, TEXT, ASSETS / "anybody.woff2")
    make_subset(ATKINSON, {"wght": (400, 700)}, TEXT, ASSETS / "atkinson.woff2")

    wall = instancer.instantiateVariableFont(
        TTFont(ANYBODY), {"wght": DISPLAY_WEIGHT, "wdth": WALL_WIDTH}
    )
    cmap = wall.getBestCmap()
    # Variable fonts keep strokes as overlapping contours, which extrude into inner walls.
    removeOverlaps(wall, [cmap[ord(character)] for character in WALL])
    glyph_set = wall.getGlyphSet()
    cap_height = wall["OS/2"].sCapHeight
    glyphs = {}
    for character in WALL:
        name = cmap[ord(character)]
        pen = SVGPathPen(glyph_set, ntos=lambda value: str(round(value)))
        glyph_set[name].draw(pen)
        glyphs[character] = [round(glyph_set[name].width), pen.getCommands()]
    out = ASSETS / "glyphs.json"
    out.write_text(json.dumps({"cap": cap_height, "glyphs": glyphs}, separators=(",", ":")))
    print(f"{out.name:<16} {out.stat().st_size / 1024:6.1f} KB  cap height {cap_height}")


if __name__ == "__main__":
    main()
