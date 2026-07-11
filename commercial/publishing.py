"""Publishing kit: thumbnails + title/description copy for a finished spot.

Thumbnail doctrine (July-2026 research, thumbnail-design-system):
  * build from REAL frames of the final cut (honest, on-brand, free),
  * unified grade lift (contrast + saturation) so variants read as a set,
  * mid-tone scrim behind the caption — never a flat gray band,
  * short captions in heavy display type with a thick dark stroke,
  * VARIANTS CARRY DISTINCT PROMISES — each caption is a different hook,
    not a rewording of the same one,
  * theme-palette accent so the thumb matches the video's world.

Flow: sample candidate frames (skipping into the meat of the spot) -> a
vision agent picks the most thumbnail-worthy frames and writes the distinct
captions + YouTube title/description -> PIL composites 1280x720 variants.
"""
from __future__ import annotations

import subprocess
from pathlib import Path
from typing import Callable, List, Optional

from PIL import Image, ImageDraw, ImageEnhance, ImageFont

W, H = 1280, 720
N_CANDIDATES = 8
N_VARIANTS = 3

PICK_SCHEMA = {
    "type": "object",
    "properties": {
        "variants": {
            "type": "array", "minItems": 2, "maxItems": 3,
            "items": {
                "type": "object",
                "properties": {
                    "frame_index": {"type": "integer",
                                    "description": "0-based index into the "
                                    "candidate frames"},
                    "caption": {"type": "string",
                                "description": "2-4 words, ALL CAPS reads "
                                "best; a DISTINCT promise per variant"},
                    "why": {"type": "string"},
                },
                "required": ["frame_index", "caption"],
            },
        },
        "youtube_title": {"type": "string",
                          "description": "<=95 chars, hook-first"},
        "youtube_description": {"type": "string",
                                "description": "2-4 sentences opening the "
                                "shared channel description"},
    },
    "required": ["variants", "youtube_title"],
}

_PICK_SYSTEM = """You are a YouTube thumbnail director. From the candidate
frames of a finished commercial, pick the 2-3 MOST thumbnail-worthy (rules:
a face with readable emotion beats scenery; bold shapes and high contrast
beat busy wides; the product hero works when it is graphically strong; avoid
frames with existing burned-in text). For each pick write a SHORT caption
(2-4 words) — and each variant's caption must make a DIFFERENT promise
(e.g. one about the product, one about the spectacle, one about the story) —
never three rewordings of one idea. Also write a YouTube title (<=95 chars,
hook first) and a 2-4 sentence opening description for the video."""


def sample_frames(video: Path, out_dir: Path,
                  log: Callable[[str], None] = lambda m: None) -> List[Path]:
    """N_CANDIDATES frames spread across the middle 90% of the cut."""
    out_dir.mkdir(parents=True, exist_ok=True)
    r = subprocess.run(["ffprobe", "-v", "quiet", "-show_entries",
                        "format=duration", "-of", "csv=p=0", str(video)],
                       capture_output=True, text=True)
    try:
        dur = float((r.stdout or "0").strip())
    except ValueError:
        return []
    frames = []
    for i in range(N_CANDIDATES):
        t = dur * (0.06 + 0.88 * i / max(1, N_CANDIDATES - 1))
        p = out_dir / f"cand_{i:02d}.png"
        subprocess.run(["ffmpeg", "-y", "-v", "quiet", "-ss", f"{t:.2f}",
                        "-i", str(video), "-frames:v", "1", "-q:v", "2",
                        str(p)], capture_output=True)
        if p.exists():
            frames.append(p)
    log(f"sampled {len(frames)} candidate frames")
    return frames


def _font(size: int) -> ImageFont.FreeTypeFont:
    for name in ("impact.ttf", "ariblk.ttf", "arialbd.ttf"):
        try:
            return ImageFont.truetype(name, size)
        except Exception:
            continue
    return ImageFont.load_default()


def _fit_caption(draw: ImageDraw.ImageDraw, text: str,
                 max_w: int, start: int = 170, floor: int = 90):
    size = start
    while size > floor:
        f = _font(size)
        if draw.textlength(text, font=f) <= max_w:
            return f, size
        size -= 8
    return _font(floor), floor


def composite(frame: Path, caption: str, out: Path, palette: dict,
              badge: str = "") -> bool:
    """One 1280x720 thumbnail: graded frame + bottom scrim + stroked caption
    + accent bar + optional corner badge."""
    img = Image.open(frame).convert("RGB")
    img = img.resize((W, H)) if img.size != (W, H) else img
    # unified grade lift
    img = ImageEnhance.Contrast(img).enhance(1.14)
    img = ImageEnhance.Color(img).enhance(1.22)
    img = ImageEnhance.Brightness(img).enhance(1.03)

    accent = palette.get("accent", "#E8603C")
    # bottom scrim (mid-tone, from near-black at the very bottom)
    scrim = Image.new("L", (1, H), 0)
    for y in range(H):
        a = max(0, int(215 * ((y - H * 0.52) / (H * 0.48)))) if y > H * 0.52 else 0
        scrim.putpixel((0, y), min(215, a))
    dark = Image.new("RGB", (W, H), (8, 8, 12))
    img = Image.composite(dark, img, scrim.resize((W, H)))

    d = ImageDraw.Draw(img)
    text = caption.upper().strip()
    f, size = _fit_caption(d, text, W - 120)
    tw = d.textlength(text, font=f)
    x, y = (W - tw) // 2, H - size - 58
    stroke = max(6, size // 12)
    d.text((x, y), text, font=f, fill="#FFFFFF",
           stroke_width=stroke, stroke_fill="#0A0A0E")
    # accent underline bar
    d.rectangle([x, y + size + 14, x + tw, y + size + 26], fill=accent)

    if badge:
        bf = _font(34)
        bw = d.textlength(badge, font=bf)
        pad = 16
        d.rounded_rectangle([W - bw - pad * 2 - 28, 24,
                             W - 28, 24 + 34 + pad], radius=12,
                            fill=(10, 10, 14, 255))
        d.text((W - bw - pad - 28, 24 + pad // 2 + 2), badge, font=bf,
               fill=accent)

    out.parent.mkdir(parents=True, exist_ok=True)
    img.save(out, quality=92)
    return True


def build_kit(video: Path, work_dir: Path, thumbs_dir: Path, palette: dict,
              brand: str, brief: dict, badge: str = "",
              log: Callable[[str], None] = lambda m: None) -> Optional[dict]:
    """Full publishing kit. Returns {thumbnails: [{path, caption, why}],
    youtube_title, youtube_description} (paths project-relative to
    thumbs_dir.parent.parent)."""
    from .agents.llm import call_structured
    cands = sample_frames(video, work_dir, log=log)
    if not cands:
        return None
    log("thumbnail director: picking frames + writing distinct-promise "
        "captions...")
    pick = call_structured(
        system=_PICK_SYSTEM,
        user=(f"BRAND: {brand}\nBRIEF: value_prop="
              f"{brief.get('value_prop')!r}, tone={brief.get('tone')!r}, "
              f"audience={brief.get('audience')!r}\n"
              f"The {len(cands)} frames are attached in order (index 0.."
              f"{len(cands) - 1}). This video is a fully AI-generated "
              f"commercial published as a tech demo."),
        tool_name="submit_thumbnails",
        tool_description="Submit thumbnail picks + copy.",
        schema=PICK_SCHEMA, images=cands, log=log)
    items = []
    for i, v in enumerate((pick.get("variants") or [])[:N_VARIANTS], 1):
        idx = max(0, min(len(cands) - 1, int(v.get("frame_index", 0))))
        out = thumbs_dir / f"thumb_{i:02d}.png"
        composite(cands[idx], str(v.get("caption") or brand), out, palette,
                  badge=badge)
        items.append({"path": f"media/thumbs/{out.name}",
                      "caption": v.get("caption"), "why": v.get("why", "")})
        log(f"thumb {i}: '{v.get('caption')}' (frame {idx})")
    return {"thumbnails": items,
            "youtube_title": pick.get("youtube_title", ""),
            "youtube_description": pick.get("youtube_description", "")}
