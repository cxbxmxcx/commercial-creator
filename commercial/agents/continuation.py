"""Continuation Director: the last rendered frame of clip N + the next shot's
spec -> the i2v continuation prompt for clip N+1 (last-frame chaining, M0
spike Strategy B).

Hard rules: inherit the EXACT visual state of the frame (lighting, subject
position, wardrobe/prop state); ONE action; the camera continues its motion
rather than restarting. The frame is the truth — describe motion FROM it.
"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Callable

from .llm import call_structured

_SYSTEM = """You are the CONTINUATION DIRECTOR for chained video generation.
You see the LAST FRAME of the previous clip. The next clip will be generated
image-to-video FROM THIS EXACT FRAME, and the two clips will be joined with a
short crossfade — so your prompt must read as the SAME take continuing.

Rules:
- Start from what is literally IN the frame (positions, lighting, props) and
  describe what happens NEXT — one action, one camera move.
- Never re-describe the scene as if starting fresh, never change wardrobe,
  lighting or environment, never cut.
- 2-3 sentences. Include one sound cue if the spec has an audio note.
- End with: 'No cuts. Continuous take.'"""

SCHEMA = {
    "type": "object",
    "properties": {"prompt": {"type": "string"}},
    "required": ["prompt"],
}


def continuation_prompt(last_frame: Path, next_shot_spec: dict,
                        log: Callable[[str], None] = lambda m: None) -> str:
    user = (f"NEXT SHOT SPEC (what must happen in the continuation):\n"
            f"{json.dumps(next_shot_spec, indent=1)}\n\n"
            f"The attached image is the last frame of the previous clip. "
            f"Write the continuation prompt.")
    out = call_structured(system=_SYSTEM, user=user,
                          tool_name="submit_continuation",
                          tool_description="Submit the continuation prompt.",
                          schema=SCHEMA, images=[Path(last_frame)], log=log)
    return str(out.get("prompt") or "")
