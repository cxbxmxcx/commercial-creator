"""Prompt compiler: shot-plan row -> exact Seedance call spec.

Implements the research cookbook's prompt anatomy (§8/§12), in order:
  1. subject + action first (ONE verb),
  2. camera second (cinematographer vocabulary, literal instructions),
  3. sound cues third (explicit SFX anchors; ambient/SFX ONLY — music and VO
     are post layers, per the audio policy),
  4. `Shot N:` labels for multi-shot rows.
The style recipe rides VERBATIM on every prompt, identity tokens included
wherever their subject appears, theme fragment always.

compile_row() is PURE (no uploads, no network): it returns the model,
arguments (with local asset PATHS the handler uploads), the estimate, and any
validation problems — which is what the /compiled preview endpoint shows so
every prompt is inspectable before a dollar is spent.
"""
from __future__ import annotations

from pathlib import Path
from typing import Dict, List, Optional

from .adapters import ADAPTERS, DEFAULT_ADAPTER, Capabilities, clamp_duration, price

ASPECT = "16:9"


def _recipe_block(recipe: dict) -> str:
    parts = [
        f"LIGHTING: {recipe.get('lighting', '')}.",
        f"LENS: {recipe.get('lens', '')}.",
        f"ENVIRONMENT: {recipe.get('environment', '')}.",
        f"PALETTE: {recipe.get('palette', '')}.",
        f"GRADE: {recipe.get('grade_intent', '')}.",
    ]
    if recipe.get("prohibited"):
        parts.append("NEVER include: " + "; ".join(recipe["prohibited"]) + ".")
    return " ".join(p for p in parts if not p.endswith(": ."))


def _tokens_for(subject: str, recipe: dict) -> str:
    tokens = recipe.get("identity_tokens") or {}
    hits = [f"{name}: {desc}." for name, desc in tokens.items()
            if name.lower() in (subject or "").lower()]
    if not hits and len(tokens) == 1:
        hits = [f"{n}: {d}." for n, d in tokens.items()]
    return " ".join(hits)


def _camera_phrase(shot: dict) -> str:
    size = str(shot.get("size", "medium")).replace("_", " ")
    return (f"{size} shot, {shot.get('angle', 'eye')} angle, "
            f"{shot.get('camera_move', 'static')} camera move — one move only.")


def _audio_phrase(shot: dict) -> str:
    note = str(shot.get("audio_note") or "").strip()
    if not note:
        return ""
    return (f"Sound: {note}. Ambient and SFX only — no music, no dialogue, "
            f"no voice-over.")


def _shot_sentence(shot: dict, recipe: dict) -> str:
    subj = shot.get("subject", "the product")
    return (f"{subj} {shot.get('action', '')}. "
            f"{_tokens_for(subj, recipe)} {_camera_phrase(shot)} "
            f"{_audio_phrase(shot)}").strip()


def compile_row(row: dict, shots_by_number: Dict[int, dict], recipe: dict,
                theme_fragment: str, keyframes_by_shot: Dict[int, str],
                product_ref_paths: List[str], project_dir: Path,
                adapter_key: str = DEFAULT_ADAPTER, tier: str = "draft") -> dict:
    """Returns {model_key, route, tier, endpoint_route, prompt, arguments,
    assets:{image_path|image_paths}, gen_s, est_usd, problems:[...]}."""
    cap: Capabilities = ADAPTERS.get(adapter_key) or ADAPTERS[DEFAULT_ADAPTER]
    problems: List[str] = []
    style_tail = f"{theme_fragment} {_recipe_block(recipe)}".strip()

    if row.get("multi_shot") and row.get("route") == "r2v_storyboard":
        # ── storyboard-composed window (spike-verified 2026-07-06) ──
        # @Image1 = numbered grid of the sub-shots' keyframes (handler
        # composites + uploads via storyboard_sheet), @Image2 = identity sheet
        # (first product ref) when present. Board panels steer composition;
        # the timed shot blocks steer pacing.
        subs = row.get("sub_shots") or []
        gen_s = float(row.get("gen_s") or 0)
        missing = [int(s.get("shot_number", 0)) for s in subs
                   if not keyframes_by_shot.get(int(s.get("shot_number", 0)))]
        if "r2v" not in cap.routes or missing:
            problems.append(
                (f"{cap.name} has no r2v" if "r2v" not in cap.routes else
                 f"no keyframes for shots {missing}")
                + " — storyboard window downgrades to plain multi-shot")
            row = dict(row)
            row["route"] = "i2v"
            # fall through to the generic multi-shot branch below
        else:
            panels = [keyframes_by_shot[int(s.get("shot_number", 0))]
                      for s in subs]
            identity = list(product_ref_paths or [])[:1]
            lines = [f"{int(gen_s)}s commercial montage with {len(subs)} "
                     f"distinct shots and a HARD CUT between every shot. "
                     f"Follow the numbered storyboard panels in @Image1 "
                     f"strictly in order, left to right, top to bottom, one "
                     f"shot per panel. Never show the grid or any multi-panel "
                     f"layout; render each panel as a full-frame shot."]
            if identity:
                lines.append("The product in every shot must match @Image2 "
                             "exactly — same materials, colors and "
                             "proportions.")
            t = 0.0
            prev_frame = None
            for i, sub in enumerate(subs, 1):
                sh = shots_by_number.get(int(sub.get("shot_number", 0))) or {}
                t2 = t + float(sub.get("edit_s") or 1.5)
                cut = " Hard cut." if i < len(subs) else ""
                lines.append(f"Shot {i} ({t:.1f}-{t2:.1f}s), panel {i}: "
                             f"{_shot_sentence(sh, recipe)}{cut}")
                frame = (sh.get("size"), sh.get("camera_move"))
                if prev_frame is not None and frame == prev_frame:
                    problems.append(
                        f"panels {i - 1}/{i} share size+camera "
                        f"({frame[0]}/{frame[1]}) — mushy-cut risk, vary "
                        f"framing")
                prev_frame = frame
                t = t2
            if len(subs) > gen_s / 1.2:
                problems.append(f"{len(subs)} shots in {gen_s:g}s is past the "
                                f"~1.2s/shot floor — Seedance will squeeze or "
                                f"merge shots")
            # boards carry lighting/lens/environment VISUALLY — only the
            # theme + palette/grade ride as text (montage prompts degrade
            # past ~300 words; the full recipe blows that alone)
            compact_style = " ".join(
                x for x in (theme_fragment,
                            f"PALETTE: {recipe.get('palette', '')}.",
                            f"GRADE: {recipe.get('grade_intent', '')}.")
                if x.strip() and not x.endswith(": ."))
            prompt = " ".join(lines) + " " + compact_style
            if len(prompt.split()) > 320:
                problems.append(f"prompt is {len(prompt.split())} words "
                                f"(>320) — adherence degrades on long prompts")
            duration = clamp_duration(cap, gen_s)
            arguments = {"prompt": prompt.strip(), "duration": duration,
                         "resolution": cap.tier_resolution.get(tier, "720p"),
                         "aspect_ratio": ASPECT,
                         "generate_audio": bool("Sound:" in prompt)}
            est = price(cap, tier,
                        float(duration if not cap.dur_as_string
                              else int(duration)), has_video_refs=False)
            return {"model_key": cap.key, "route": "r2v_storyboard",
                    "tier": tier, "prompt": arguments["prompt"],
                    "arguments": arguments,
                    "assets": {"storyboard_panels": panels,
                               "identity_paths": identity},
                    "gen_s": float(gen_s), "est_usd": round(est, 3),
                    "problems": problems}

    if row.get("multi_shot"):
        subs = row.get("sub_shots") or []
        gen_s = float(row.get("gen_s") or 0)
        lines = [f"{int(gen_s)}s commercial beat with {len(subs)} distinct "
                 f"cut-separated shots."]
        for i, sub in enumerate(subs, 1):
            sh = shots_by_number.get(int(sub.get("shot_number", 0))) or {}
            lines.append(f"Shot {i}: {_shot_sentence(sh, recipe)}")
        prompt = " ".join(lines) + " " + style_tail
        route = "t2v" if row.get("route") == "t2v" else "i2v"
        first_shot = int(subs[0].get("shot_number", 0)) if subs else 0
        assets = {}
        if route == "i2v":
            kf = keyframes_by_shot.get(first_shot)
            if kf:
                assets["image_path"] = kf
            else:
                route = "t2v"  # capability-driven fallback (v1 plan §8)
                problems.append(f"no keyframe for shot {first_shot} — "
                                f"multi-shot falls back to t2v")
    else:
        num = int(row.get("shot_number", 0))
        sh = shots_by_number.get(num) or {}
        gen_s = float(row.get("gen_s") or 0)
        prompt = f"{_shot_sentence(sh, recipe)} {style_tail}"
        route = str(row.get("route") or "i2v")
        assets = {}
        if route == "chain":
            # True chaining resolves at GENERATION time (the handler swaps in
            # the previous clip's last frame + a continuation prompt); the
            # compile preview shows the i2v-from-keyframe fallback.
            problems.append("chain: continuation frame + prompt resolve at "
                            "generation time (preview shows the i2v fallback)")
            route = "i2v"
        if route == "r2v":
            if "r2v" not in cap.routes:
                problems.append(f"{cap.name} has no r2v — downgrading to i2v")
                route = "i2v"
            else:
                refs = list(product_ref_paths or [])[:3]
                kf = keyframes_by_shot.get(num)
                if kf:
                    refs = [kf] + refs
                if not refs:
                    problems.append("r2v with no references — downgrading to i2v")
                    route = "i2v"
                else:
                    assets["image_paths"] = refs
                    names = " ".join(f"@Image{i + 1}" for i in range(len(refs)))
                    prompt = (f"The product must match {names} exactly — same "
                              f"materials, colors and proportions. " + prompt)
        if route == "i2v":
            kf = keyframes_by_shot.get(num)
            if kf:
                assets["image_path"] = kf
            else:
                problems.append(f"no keyframe for shot {num} — falling back to t2v")
                route = "t2v"

    duration = clamp_duration(cap, gen_s)
    arguments: Dict = {"prompt": prompt.strip(),
                       "duration": duration,
                       "resolution": cap.tier_resolution.get(tier, "720p"),
                       "aspect_ratio": ASPECT,
                       "generate_audio": bool(
                           "Sound:" in prompt)}
    if cap.supports_camera_fixed and not row.get("multi_shot"):
        sh = shots_by_number.get(int(row.get("shot_number", 0)), {})
        if str(sh.get("camera_move", "")).lower() in ("static", "locked", "fixed"):
            arguments["camera_fixed"] = True

    est = price(cap, tier, float(duration if not cap.dur_as_string else int(duration)),
                has_video_refs=False)
    if gen_s > cap.dur_max:
        problems.append(f"gen_s {gen_s:g} exceeds {cap.name}'s {cap.dur_max}s max")
    return {"model_key": cap.key, "route": route, "tier": tier,
            "prompt": arguments["prompt"], "arguments": arguments,
            "assets": assets, "gen_s": float(gen_s),
            "est_usd": round(est, 3), "problems": problems}


def row_key(row: dict) -> str:
    """Stable clip key for a plan row (file name + idempotency)."""
    if row.get("route") == "r2v_storyboard":
        subs = row.get("sub_shots") or [{}]
        return f"sbwin_{int(subs[0].get('shot_number', 0)):02d}"
    if row.get("multi_shot"):
        return f"beat_{int(row.get('beat_idx', 0)):02d}_multi"
    seg = str(row.get("segment") or "").replace("/", "of")
    return (f"shot_{int(row.get('shot_number', 0)):02d}"
            + (f"_seg{seg}" if seg else ""))
