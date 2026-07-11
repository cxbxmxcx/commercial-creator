"""QC Judge: sampled frames from a generated clip -> 6 rubric scores +
ONE actionable feedback clause.

Feedback must be a corrective CLAUSE that can be spliced into the generation
prompt verbatim ("the camera must push in, not pan right") — never an essay.
Scores are 1-5; a clip passes when every score >= 3 (thresholds configurable
at the handler).
"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Callable, List, Optional

from .llm import call_structured

_SYSTEM = """You are the QC SUPERVISOR of a commercial production pipeline.
You are shown 3 frames sampled from ONE generated video clip (start / middle /
end), plus the shot specification it was generated from — and possibly a
product reference photo LAST in the image list.

Score the clip 1-5 on each dimension (5 = exactly as specified):
- subject: is the specified subject present and correct?
- action: is the specified action actually happening across the frames?
- camera: does the framing/size/angle (and implied movement between frames)
  match the spec? A static triptych for a push-in spec scores low.
- style: lighting, palette and grade vs the style recipe.
- product: does the product match its identity token / reference photo
  (materials, colors, proportions)? Score 3 when no product appears and none
  was required.
- artifacts: technical quality — anatomy glitches, morphing, garbled text,
  flicker (5 = clean). Burned-in production debris (take numerals, clapper
  text, watermark-like marks) or an invented fake title card = score 1.

FEEDBACK RULE: `feedback` is exactly ONE corrective clause, imperative,
addressed to the video generator, fixing the WORST problem ("keep the dripper
terracotta-colored with a matte finish", "the camera must slowly push in, not
stay locked"). If everything scores 4+, feedback is an empty string."""

SCHEMA = {
    "type": "object",
    "properties": {
        "subject": {"type": "integer", "minimum": 1, "maximum": 5},
        "action": {"type": "integer", "minimum": 1, "maximum": 5},
        "camera": {"type": "integer", "minimum": 1, "maximum": 5},
        "style": {"type": "integer", "minimum": 1, "maximum": 5},
        "product": {"type": "integer", "minimum": 1, "maximum": 5},
        "artifacts": {"type": "integer", "minimum": 1, "maximum": 5},
        "feedback": {"type": "string"},
    },
    "required": ["subject", "action", "camera", "style", "product",
                 "artifacts", "feedback"],
}

DIMENSIONS = ("subject", "action", "camera", "style", "product", "artifacts")
PASS_THRESHOLD = 3


def judge_clip(frames: List[Path], shot_spec: dict, recipe: dict,
               prompt_used: str, product_ref: Optional[Path] = None,
               log: Callable[[str], None] = lambda m: None) -> dict:
    images = list(frames)
    ref_note = ""
    if product_ref is not None and Path(product_ref).exists():
        images.append(Path(product_ref))
        ref_note = ("\nThe LAST image is the PRODUCT REFERENCE photo — judge "
                    "`product` against it.")
    user = (f"SHOT SPEC:\n{json.dumps(shot_spec, indent=1)}\n\n"
            f"STYLE RECIPE (for `style`):\n{json.dumps(recipe, indent=1)}\n\n"
            f"GENERATION PROMPT USED:\n{prompt_used[:1200]}\n"
            f"{ref_note}\n\nThe first 3 images are the sampled frames "
            f"(start/middle/end). Score the clip.")
    out = call_structured(system=_SYSTEM, user=user, tool_name="submit_scores",
                          tool_description="Submit the 6 rubric scores + feedback.",
                          schema=SCHEMA, images=images, log=log)
    out["passed"] = all(int(out.get(d, 0)) >= PASS_THRESHOLD for d in DIMENSIONS)
    out["mean"] = round(sum(int(out.get(d, 0)) for d in DIMENSIONS) / len(DIMENSIONS), 2)
    return out
