"""Breakdown Agent: Script -> shot list (strict mode) + coverage suggestions
(separate field, never mixed — research §5).

Hard rules baked in: ONE verb + ONE camera move per shot; 4-15s durations;
every shot cites its beat; strict/creative separation; route hints for the
generation stage (t2v/i2v/r2v/chain per the M0 routing hierarchy).
"""
from __future__ import annotations

import json
from typing import Callable, List, Optional

from .llm import call_structured

_SYSTEM = """You are a commercial 1st AD doing the SHOT BREAKDOWN of an
approved script. The shot list is a production blueprint, not a creative
checklist.

STRICT-MODE rules (the `shots` field):
- Every shot belongs to exactly one beat (beat_idx) and every beat gets 1-3
  shots. Shot durations within a beat must sum to that beat's length.
- THE CTA BEAT IS A SHOT TOO: the title card is an OVERLAY rendered on top
  of footage — script the closing image it sits on (the product at rest, the
  world at dusk, a face turning away). A beat with no shot ships as a hole.
- THE ONE-ACTION RULE (the single most important Seedance rule): one subject,
  ONE action verb, ONE camera move per shot. A shot with a character running
  AND a camera pan AND a mood shift forces the model to pick — it picks wrong.
- duration_s: 4-15 (Seedance's window). Hook shots 3-5s -> use 4.
- camera_move uses real cinematographer vocabulary: static, push-in,
  pull-back, dolly left/right, tracking, orbit, crane up/down, handheld,
  rack focus.
- purpose: WHY the shot exists editorially ("reveal reaction before product
  insert").
- audio_note: the foley/SFX that beat needs ("a firm click", "liquid pour");
  empty means music-bed-only (generate_audio off).
- route: how generation should run — "i2v" (default: animate the storyboard
  keyframe), "t2v" (pure mood/atmosphere, no product fidelity needed), "r2v"
  (product must match reference photos in MOTION, or style remix), "chain"
  (this shot continues the previous shot as one take).
- continuity_notes: wardrobe/prop/lighting state that must hold.
- face_prominent: true when a human face OR ANY FACIAL FRAGMENT is large in
  frame — this includes extreme close-ups of eyes, lips, or brows (a macro
  eye shot IS a face to safety detectors), phone/mirror screens showing a
  face, and medium shots or closer on a person. False ONLY for distant
  figures, faceless product shots, hands-only inserts, and landscapes. This
  gates which shots may enter reference-composed generation.

CREATIVE-MODE suggestions go ONLY in `suggestions` (alternate coverage ideas,
never mixed into the strict list)."""

SCHEMA = {
    "type": "object",
    "properties": {
        "shots": {
            "type": "array", "minItems": 4,
            "items": {
                "type": "object",
                "properties": {
                    "number": {"type": "integer"},
                    "beat_idx": {"type": "integer"},
                    "size": {"type": "string",
                             "enum": ["wide", "medium", "close_up", "insert"]},
                    "angle": {"type": "string",
                              "enum": ["eye", "low", "high", "overhead"]},
                    "camera_move": {"type": "string"},
                    "subject": {"type": "string"},
                    "action": {"type": "string",
                               "description": "EXACTLY one verb phrase."},
                    "duration_s": {"type": "number"},
                    "purpose": {"type": "string"},
                    "continuity_notes": {"type": "string"},
                    "audio_note": {"type": "string"},
                    "route": {"type": "string",
                              "enum": ["t2v", "i2v", "r2v", "chain"]},
                    "face_prominent": {
                        "type": "boolean",
                        "description": "True when a human FACE is large/clear "
                        "in frame (medium shot or closer on a person). False "
                        "for distant figures, products, hands, landscapes."},
                },
                "required": ["number", "beat_idx", "size", "angle",
                             "camera_move", "subject", "action", "duration_s",
                             "purpose", "route"],
            },
        },
        "suggestions": {"type": "array", "items": {"type": "string"}},
    },
    "required": ["shots"],
}


def breakdown(script: dict, theme_fragment: str = "",
              log: Callable[[str], None] = lambda m: None) -> dict:
    from ..taste import studio_taste
    user = (f"APPROVED SCRIPT:\n{json.dumps(script, indent=1)}\n"
            + (f"\nVISUAL THEME: {theme_fragment}\n" if theme_fragment else "")
            + "\nProduce the strict shot list (+ separate suggestions).\n\n"
            + studio_taste())
    return call_structured(system=_SYSTEM, user=user, tool_name="submit_shots",
                           tool_description="Submit the strict shot list.",
                           schema=SCHEMA, log=log)


def lint_shots(shots: List[dict], target_length_s: float,
               beats: Optional[List[dict]] = None) -> List[dict]:
    """Deterministic lint chips for the UI (per-shot + list-level)."""
    out = []
    total = 0.0
    # EVERY BEAT NEEDS >=1 SHOT — a beat with VO but no footage silently
    # vanishes from the plan and the cut comes up short (found 2026-07-07:
    # a CTA beat with no shot shipped a 26s cut against a 30.8s animatic).
    if beats:
        covered = {int(s.get("beat_idx", 0)) for s in shots}
        for b in beats:
            idx = int(b.get("idx", 0))
            if idx not in covered:
                out.append({"number": None, "issues": [
                    f"beat {idx} ({b.get('kind', '?')}) has NO shots — its "
                    f"VO has no footage and the cut will come up short"]})
    for sh in shots:
        issues = []
        d = float(sh.get("duration_s") or 0)
        total += d
        if d > 15:
            issues.append(f"duration {d:g}s exceeds the 15s Seedance ceiling — split the shot")
        elif d < 4:
            # Quick cuts are FINE editorially; Seedance just can't generate
            # under 4s. The compiler (M3) generates 4s and trims in the edit.
            issues.append(f"quick cut ({d:g}s): will generate 4s and trim in the edit")
        action = str(sh.get("action") or "")
        # crude multi-action detector: coordinating conjunctions + comma chains
        if (" and " in action.lower() and len(action.split()) > 6) or action.count(",") >= 2:
            issues.append("action may contain multiple verbs (one-action rule)")
        if not str(sh.get("purpose") or "").strip():
            issues.append("no editorial purpose")
        out.append({"number": sh.get("number"), "issues": issues})
    drift = total - float(target_length_s)
    if abs(drift) > 2.0:
        out.append({"number": None,
                    "issues": [f"shot durations sum to {total:g}s vs "
                               f"{target_length_s:g}s target ({drift:+.1f}s)"]})
    return out
