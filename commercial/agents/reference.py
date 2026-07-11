"""Reference Agent: Brief + theme + product photos -> StyleRecipe proposal
(+ identity tokens for recurring subjects).

Hard rules baked in (research §6): numeric color temps beat adjectives; the
recipe is locked once and pasted verbatim into every prompt; identity tokens
are short descriptor blocks reused verbatim wherever the subject appears;
prohibited-elements list is part of the recipe.
"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Callable, List, Optional

from .llm import call_structured

_SYSTEM = """You are the PRODUCTION DESIGNER locking the visual consistency
system for a commercial. You produce the STYLE RECIPE that will be pasted
VERBATIM into every image and video prompt — so every field must be concrete
and reusable, not aspirational.

Rules:
- lighting: include a NUMERIC color temperature (e.g. "3200K warm key") and
  shadow character. Numbers hold shot-to-shot; adjectives drift.
- lens: focal-length character + focus behavior.
- environment: the recurring world of the spot in one or two sentences.
- palette: 3-5 named colors max.
- grade_intent: the finishing look in one sentence.
- prohibited: concrete visual bans (framings, elements, moods) — include any
  from the theme plus product-specific ones you infer.
- identity_tokens: for EACH recurring subject (the product; a character if
  the script needs one): a short descriptor block (materials, colors,
  distinguishing details for the product; gender/age-range/wardrobe for a
  character) that will be reused verbatim in every prompt featuring them.
  Derive the product token from the photos when provided — describe what you
  actually SEE."""

SCHEMA = {
    "type": "object",
    "properties": {
        "lighting": {"type": "string"},
        "lens": {"type": "string"},
        "environment": {"type": "string"},
        "palette": {"type": "string"},
        "grade_intent": {"type": "string"},
        "prohibited": {"type": "array", "items": {"type": "string"}},
        "identity_tokens": {
            "type": "object",
            "additionalProperties": {"type": "string"},
            "description": "subject name -> verbatim descriptor block",
        },
    },
    "required": ["lighting", "lens", "environment", "palette", "grade_intent"],
}


def propose_recipe(brief: dict, theme_seed: dict, theme_name: str,
                   images: Optional[List[Path]] = None,
                   log: Callable[[str], None] = lambda m: None) -> dict:
    user = (f"BRIEF:\n{json.dumps(brief, indent=1)}\n\n"
            f"CHOSEN THEME: {theme_name}\nTHEME SEED RECIPE (start from this, "
            f"specialize it to THIS product — do not genericize):\n"
            f"{json.dumps(theme_seed, indent=1)}\n"
            + (f"\n{len(images or [])} product photo(s) attached — write the "
               f"product's identity token from what you SEE." if images else "")
            + "\n\nProduce the locked style recipe.")
    return call_structured(system=_SYSTEM, user=user, tool_name="submit_recipe",
                           tool_description="Submit the locked style recipe.",
                           schema=SCHEMA, images=images, log=log)
