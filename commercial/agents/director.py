"""Creative Director Agent: Brief -> 3 concepts; chosen concept -> Script
(timed beats) + 3 hook variants.

Hard rules baked in (research §4): Hook -> Problem -> Demo -> Proof -> CTA
with the beat-timing table per length; hooks are the highest-leverage
variable (exact opening line + frame-one visual, three distinct angles);
beats map to 1-3 Seedance shots; pattern breaks every 2-3 seconds.
"""
from __future__ import annotations

import json
from typing import Callable

from .llm import call_structured

_TIMING = """Beat timing template (start-end seconds by spot length):
  30s:  hook 0-3, problem 3-8, demo 8-20, proof 20-25, cta 25-30
  60s:  hook 0-3, problem 3-12, demo 12-35, proof 35-48, cta 48-60
  120s: hook 0-5, problem 5-20, demo 20-60, proof 60-90, cta 90-120
Beats may split into 2-3 sub-beats but must keep the arc and total length."""

_SYSTEM_CONCEPTS = f"""You are the CREATIVE DIRECTOR of a commercial studio.
Given a creative brief, propose exactly 3 DISTINCT commercial concepts.
Distinct means different narrative engines (e.g. problem-drama vs. demo-first
vs. social-proof story), not palette swaps. Each concept: a name, a 2-3
sentence pitch, and why it fits THIS brief's audience and tone.
{_TIMING}"""

CONCEPTS_SCHEMA = {
    "type": "object",
    "properties": {
        "concepts": {
            "type": "array", "minItems": 3, "maxItems": 3,
            "items": {
                "type": "object",
                "properties": {
                    "name": {"type": "string"},
                    "pitch": {"type": "string"},
                    "why_it_fits": {"type": "string"},
                },
                "required": ["name", "pitch", "why_it_fits"],
            },
        },
    },
    "required": ["concepts"],
}

_SYSTEM_SCRIPT = f"""You are the CREATIVE DIRECTOR writing the shooting script
for ONE chosen commercial concept.

Rules — non-negotiable:
- Follow Hook -> Problem -> Demo -> Proof -> CTA. {_TIMING}
- Every beat: (a) the VO line (short sentences, leave a micro-pause before
  the offer and the CTA), (b) on-screen text (1-4 word LABEL, never a
  transcript of the VO), (c) a concrete visual description (what we SEE:
  subject + action + setting — this later becomes shots), (d) an audio/SFX
  note (product foley beats music).
- VO PACING — the discipline that makes the spot fit its length: a natural
  commercial read is ~2.3 words per second. Each beat's vo_line must fit its
  own window: MAX WORDS = (t_end_s - t_start_s) x 2.3, minus one word of
  breathing room. COUNT THE WORDS of every line before submitting; a 3-second
  hook gets at most 6 words. Beats with no VO (pure visual + SFX) are welcome.
- Beats must exactly tile [0, target_length] with no gaps or overlaps, and
  the LAST beat must END exactly at target_length — never overshoot.
- HOOKS: also write exactly 3 hook variants with DIFFERENT angles
  (problem-led / curiosity / social-proof): the exact opening VO line + the
  frame-one visual. The first 3 seconds drive 60-80% of performance.
- The final beat is the CTA: product centered, space in the upper third for a
  text overlay (the end card is burned in post — never ask for legible text
  in the visual)."""

SCRIPT_SCHEMA = {
    "type": "object",
    "properties": {
        "concept": {"type": "string"},
        "beats": {
            "type": "array", "minItems": 4,
            "items": {
                "type": "object",
                "properties": {
                    "idx": {"type": "integer"},
                    "kind": {"type": "string",
                             "enum": ["hook", "problem", "demo", "proof", "cta"]},
                    "t_start_s": {"type": "number"},
                    "t_end_s": {"type": "number"},
                    "vo_line": {"type": "string"},
                    "on_screen_text": {"type": "string"},
                    "visual_desc": {"type": "string"},
                    "audio_note": {"type": "string"},
                },
                "required": ["idx", "kind", "t_start_s", "t_end_s", "vo_line",
                             "visual_desc"],
            },
        },
        "hooks": {
            "type": "array", "minItems": 3, "maxItems": 3,
            "items": {
                "type": "object",
                "properties": {
                    "angle": {"type": "string",
                              "enum": ["problem", "curiosity", "proof"]},
                    "opening_line": {"type": "string"},
                    "frame_one_visual": {"type": "string"},
                },
                "required": ["angle", "opening_line", "frame_one_visual"],
            },
        },
    },
    "required": ["concept", "beats", "hooks"],
}


WORDS_PER_SECOND = 2.3  # natural commercial read


def vo_pacing_check(beats: list, target_length_s: float) -> list:
    """Deterministic pacing lint: beats whose vo_line cannot be read inside
    its window at a natural pace, plus total-length overshoot."""
    issues = []
    for b in beats or []:
        window = float(b.get("t_end_s", 0)) - float(b.get("t_start_s", 0))
        words = len(str(b.get("vo_line") or "").split())
        max_words = max(0, int(window * WORDS_PER_SECOND) - 1)
        if words > max_words:
            issues.append({"idx": b.get("idx"),
                           "issue": f"{words} words in a {window:g}s window "
                                    f"(max ~{max_words} at a natural read)"})
    if beats:
        end = max(float(b.get("t_end_s", 0)) for b in beats)
        if end - float(target_length_s) > 0.5:
            issues.append({"idx": None,
                           "issue": f"beats run to {end:g}s vs the "
                                    f"{target_length_s:g}s target"})
    return issues


def _taste() -> str:
    from ..taste import studio_taste
    return "\n\n" + studio_taste()


def generate_concepts(brief: dict, target_length_s: int,
                      log: Callable[[str], None] = lambda m: None) -> dict:
    user = (f"BRIEF:\n{json.dumps(brief, indent=1)}\n\n"
            f"Spot length: {target_length_s}s. Propose the 3 concepts."
            + _taste())
    return call_structured(system=_SYSTEM_CONCEPTS, user=user,
                           tool_name="submit_concepts",
                           tool_description="Submit 3 distinct concepts.",
                           schema=CONCEPTS_SCHEMA, log=log)


def generate_script(brief: dict, concept: dict, target_length_s: int,
                    theme_fragment: str = "",
                    log: Callable[[str], None] = lambda m: None) -> dict:
    user = (f"BRIEF:\n{json.dumps(brief, indent=1)}\n\n"
            f"CHOSEN CONCEPT:\n{json.dumps(concept, indent=1)}\n\n"
            f"Spot length: {target_length_s}s."
            + (f"\nVISUAL THEME (all visual_desc fields must live inside this "
               f"world): {theme_fragment}" if theme_fragment else "")
            + "\n\nWrite the timed script + 3 hook variants."
            + _taste())
    return call_structured(system=_SYSTEM_SCRIPT, user=user,
                           tool_name="submit_script",
                           tool_description="Submit the timed script.",
                           schema=SCRIPT_SCHEMA, log=log)
