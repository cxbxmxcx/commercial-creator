"""Keyframe service: one storyboard frame per shot.

Frames double as I2V FIRST-FRAME inputs (research §7) — this stage is
load-bearing, not decorative. Every prompt carries the style recipe VERBATIM
+ the theme fragment + identity tokens, and product reference photos ride
along as reference images (fal edit path, one hop from the uploads) so
consistency is baked in at the image stage where iteration costs pennies.
"""
from __future__ import annotations

from pathlib import Path
from typing import Callable, List, Optional

import concurrent.futures

from image_generator import ImageGenConfig, generate_single_image, is_safety_rejection
from .themes import theme_prompt_fragment

KEYFRAME_COST_USD = 0.05  # upper-bound per frame (nano-banana tier)
KEYFRAME_WORKERS = 4      # concurrent fal image calls (matches the video pool)


def keyframe_prompt(shot: dict, recipe: dict, theme_key: str,
                    theme_custom: Optional[dict] = None,
                    extra_rules: str = "") -> str:
    tokens = recipe.get("identity_tokens") or {}
    subject = str(shot.get("subject") or "the product")
    # identity tokens are pasted VERBATIM wherever their subject appears
    token_lines = " ".join(
        f"{name}: {desc}." for name, desc in tokens.items()
        if name.lower() in subject.lower() or len(tokens) == 1)
    parts = [
        f"COMMERCIAL STORYBOARD KEYFRAME, 16:9, photographic quality.",
        f"{shot.get('size', 'medium').replace('_', ' ')} shot, "
        f"{shot.get('angle', 'eye')} angle: {subject} — frozen at the most "
        f"legible instant of this action: {shot.get('action', '')}.",
        token_lines,
        theme_prompt_fragment(theme_key, theme_custom),
        f"LIGHTING: {recipe.get('lighting', '')}. LENS: {recipe.get('lens', '')}. "
        f"ENVIRONMENT: {recipe.get('environment', '')}. "
        f"PALETTE: {recipe.get('palette', '')}. GRADE: {recipe.get('grade_intent', '')}.",
        ("NEVER include: " + "; ".join(recipe.get("prohibited") or []) + ".")
        if recipe.get("prohibited") else "",
        "No legible text, no logos, no watermarks.",
        extra_rules,
    ]
    return " ".join(p.strip() for p in parts if p and p.strip())


def generate_keyframes(project_dir: Path, shots: List[dict], recipe: dict,
                       theme_key: str, theme_custom: Optional[dict],
                       product_refs: List[Path],
                       only_numbers: Optional[List[int]] = None,
                       overrides: Optional[dict] = None,
                       extra_rules: str = "",
                       log: Callable[[str], None] = lambda m: None,
                       cancelled: Callable[[], bool] = lambda: False) -> List[dict]:
    """Generate media/keyframes/shot_NN.png per shot. Returns frame records.
    only_numbers => regen subset (others left untouched)."""
    out_dir = project_dir / "media" / "keyframes"
    out_dir.mkdir(parents=True, exist_ok=True)
    cfg = ImageGenConfig(provider="fal", skip_existing=False)
    refs = [p for p in (product_refs or []) if Path(p).exists()][:2]
    todo = [s for s in shots
            if not only_numbers or int(s.get("number", 0)) in only_numbers]

    def _work(shot):
        """One shot's keyframe (runs on a pool thread; returns a result tuple —
        collection/logging order is handled on the drain loop)."""
        num = int(shot.get("number", 0))
        if cancelled():
            return (num, False, "", "cancelled")
        override = (overrides or {}).get(f"keyframe:{num}")
        base_prompt = override or keyframe_prompt(shot, recipe, theme_key,
                                                  theme_custom, extra_rules)
        path = out_dir / f"shot_{num:02d}.png"
        last_err: List[str] = []
        if override:
            last_err.append(f"shot {num}: using USER PROMPT OVERRIDE")

        def _try(prompt, use_refs):
            return generate_single_image({
                "prompt_id": f"shot_{num:02d}",
                "detailed_prompt": prompt,
                "scene_description": shot.get("purpose", ""),
                "style_application": "Locked commercial style recipe (verbatim in prompt).",
                "mood": "",
            }, path, cfg, reference_images=(refs if use_refs else None) or None,
               log=lambda m: last_err.append(m))

        prompt = base_prompt
        if refs and not override:  # an override is used VERBATIM
            prompt = ("Match the product exactly as shown in the reference "
                      "image(s) — same materials, colors and proportions. "
                      + base_prompt)
        ok = _try(prompt, use_refs=bool(refs))
        if not ok and refs and last_err and is_safety_rejection(last_err[-1]):
            # fal's safety checker is strict about PEOPLE in input images —
            # retry once WITHOUT the reference photos (identity tokens in the
            # prompt still carry the product description).
            last_err.append(f"shot {num}: reference image rejected by the "
                            f"safety checker — retrying without reference images")
            ok = _try(base_prompt, use_refs=False)
        reason = "" if ok else (last_err[-1] if last_err else "unknown error")[:220]
        return (num, ok, prompt, reason)

    frames: List[dict] = []
    failures: List[dict] = []
    log(f"generating {len(todo)} keyframe(s), {min(KEYFRAME_WORKERS, len(todo))} in parallel...")
    with concurrent.futures.ThreadPoolExecutor(
            max_workers=KEYFRAME_WORKERS) as pool:
        futs = [pool.submit(_work, s) for s in todo]
        done = 0
        for fut in concurrent.futures.as_completed(futs):
            num, ok, prompt, reason = fut.result()
            done += 1
            if ok:
                frames.append({"shot_number": num,
                               "path": f"media/keyframes/shot_{num:02d}.png",
                               "prompt": prompt})
                log(f"keyframe {done}/{len(todo)}: shot {num} ok")
            else:
                failures.append({"shot_number": num, "reason": reason})
                log(f"keyframe {done}/{len(todo)}: shot {num} FAILED: {reason}")
    frames.sort(key=lambda f: f["shot_number"])
    failures.sort(key=lambda f: f["shot_number"])
    return frames, failures
