"""Storyboard grid compositor for composed r2v generation (pure PIL, no
image-generation spend).

Builds ONE numbered grid sheet from per-shot keyframes, per the researched +
spike-verified board QC rules (2026-07-06):
  * <=3x3 panels, each at the OUTPUT aspect (16:9 keyframes — free pass on
    the board-aspect rule),
  * bold black borders + white gutters (the documented fix for panel bleed),
  * number badges burned into panel corners (reduces order confusion),
  * deterministic filename keyed by the panel set + keyframe mtimes so
    regenerating a keyframe invalidates the sheet.
"""
from __future__ import annotations

import hashlib
from pathlib import Path
from typing import List, Optional

from PIL import Image, ImageDraw, ImageFont

PANEL_W, PANEL_H = 848, 480
GUTTER, BORDER = 24, 6
MAX_PANELS = 9


def _font():
    try:
        return ImageFont.truetype("arialbd.ttf", 44)
    except Exception:
        return ImageFont.load_default()


def sheet_for(keyframe_paths: List[Path], out_dir: Path,
              key: str) -> Optional[Path]:
    """Composite panels (in order) into media/boards/<key>_<hash>.png.
    Returns the sheet path (cached when inputs unchanged), or None if any
    keyframe is missing."""
    paths = [Path(p) for p in keyframe_paths][:MAX_PANELS]
    if not paths or any(not p.exists() for p in paths):
        return None
    sig = hashlib.sha1("|".join(
        f"{p.name}:{int(p.stat().st_mtime)}" for p in paths).encode()
    ).hexdigest()[:10]
    out_dir.mkdir(parents=True, exist_ok=True)
    # JPEG: ~5x smaller than PNG -> ByteDance's ref fetcher timed out on big
    # boards once (2026-07-06); panels are photographic, quality 90 is clean
    out = out_dir / f"{key}_{sig}.jpg"
    if out.exists():
        return out
    for stale in out_dir.glob(f"{key}_*.*"):
        stale.unlink(missing_ok=True)

    n = len(paths)
    cols = min(3, n)
    rows = (n + cols - 1) // cols
    W = cols * PANEL_W + (cols + 1) * GUTTER
    H = rows * PANEL_H + (rows + 1) * GUTTER
    sheet = Image.new("RGB", (W, H), (255, 255, 255))
    d = ImageDraw.Draw(sheet)
    font = _font()
    for i, p in enumerate(paths):
        tile = Image.open(p).convert("RGB").resize((PANEL_W, PANEL_H))
        x = GUTTER + (i % cols) * (PANEL_W + GUTTER)
        y = GUTTER + (i // cols) * (PANEL_H + GUTTER)
        d.rectangle([x - BORDER, y - BORDER,
                     x + PANEL_W + BORDER, y + PANEL_H + BORDER], fill=(0, 0, 0))
        sheet.paste(tile, (x, y))
        d.rectangle([x + 8, y + 8, x + 74, y + 62], fill=(0, 0, 0))
        d.text((x + 22, y + 12), str(i + 1), fill=(255, 255, 255), font=font)
    sheet.save(out, quality=90)
    return out
