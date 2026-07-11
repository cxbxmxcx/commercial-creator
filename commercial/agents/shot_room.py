"""The SHOT ROOM: adversarial director/planner/editor pass over the shot list.

The breakdown agent's draft gets attacked by two critics IN PARALLEL, each
with a distinct lens, then the director revises against both critiques
(mirrors creator_studio's adversarial_planner shape, tuned for Seedance):

  * CINEMATOGRAPHER — generation-aware craft: framing variety (the
    double-contrast cut rule), camera discipline (one move), board-worthiness
    of each shot (can nano-banana draw it as ONE moment?), window-packing
    fitness (quick-cut runs that could compose), face_prominent honesty.
  * EDITOR — does the sequence CUT: rhythm against the beats, adjacent-shot
    contrast, VO breathing room, montage vs held shots, whether the story
    lands with these shots in this order.

One round (critique -> revise) — ~3 extra LLM calls per breakdown.
Critiques + the reviser's changelog are stored ON the shotlist artifact so
the room's argument is inspectable in the UI.
"""
from __future__ import annotations

import json
from concurrent.futures import ThreadPoolExecutor
from typing import Callable

from .breakdown import SCHEMA as SHOTS_SCHEMA
from .llm import call_structured

_CRITIQUE_SCHEMA = {
    "type": "object",
    "properties": {
        "issues": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "shot_number": {"type": ["integer", "null"],
                                    "description": "null = list-level issue"},
                    "severity": {"type": "string",
                                 "enum": ["blocker", "should_fix", "nit"]},
                    "note": {"type": "string"},
                    "fix": {"type": "string",
                            "description": "One concrete, splice-able change."},
                },
                "required": ["severity", "note", "fix"],
            },
        },
        "verdict": {"type": "string",
                    "description": "One sentence: does this list make a good "
                                   "commercial as-is?"},
    },
    "required": ["issues", "verdict"],
}

_CINE_SYSTEM = """You are a CINEMATOGRAPHER reviewing a commercial shot list
before AI video generation (Seedance 2.0). Attack it — find what will fail on
screen or in generation. Your lenses, in priority order:
1. DOUBLE-CONTRAST CUTS: adjacent shots sharing size AND camera move cut
   mushy. Every cut should change shot size and ideally camera language.
2. ONE-ACTION DISCIPLINE: a shot with two verbs or two camera ideas makes the
   model pick one at random.
3. BOARD-WORTHINESS: each shot must be drawable as ONE frozen moment (a
   storyboard keyframe). "A montage of..." or "various shots of..." inside a
   single shot row is a blocker.
4. COVERAGE CRAFT: does the list use the full vocabulary (insert close-ups
   for product texture, a true wide for geography, reaction shots for
   emotion)? Is anything wasted on scenery that sells nothing?
5. face_prominent HONESTY: any medium-or-closer framing of a person must be
   flagged face_prominent=true (it gates reference-composed generation).
Cite shot numbers. Every issue needs ONE concrete fix."""

_EDITOR_SYSTEM = """You are a commercial FILM EDITOR reviewing a shot list
against its script BEFORE anything is generated. You care about whether the
sequence CUTS into a commercial that lands. Your lenses, in priority order:
1. RHYTHM: does shot pacing serve each beat (quick cuts where energy is
   asked for, held shots where emotion needs air)? A 30s spot that is all
   4-5s shots is a dirge; all 2s cuts is noise.
2. STORY: watched silent, do these shots TELL the story? Is the product's
   payoff shot present and late enough to matter?
3. VO BREATHING ROOM: beats whose VO carries key claims need shots that
   don't fight the words (no busy action under the CTA).
4. TRANSITIONS: does each beat hand off to the next (a look, a movement
   direction, a match cut opportunity)?
5. THE OPEN AND THE CLOSE: the first shot must hook in under a second of
   screen time; the last pre-endcard shot should hold the product or the
   feeling, not mid-action chaos.
Cite shot numbers. Every issue needs ONE concrete fix."""

_AUDIENCE_SYSTEM = """You are THE AUDIENCE — the only person in this room who
doesn't care how it was made. You watch the shot list as a viewer and answer
only the feeling questions:
1. WHO DO I LOVE? Is there a person (a face, a reaction, a want) to attach
   to within the first three shots? If nobody is home, say so.
2. WHERE DID I LAUGH / GASP? Point at the exact shot where a joke or a
   spectacle actually LANDS on screen — not in the voice-over, on screen.
   If the funniest thing in the trailer is a sentence, that's an issue.
3. DID ANYTHING SURPRISE ME? Name the one shot you didn't see coming. If
   every shot is the expected genre coverage, demand one wild swing.
4. DOES THE ENDING LAND IN MY CHEST? The last images before the title:
   do they leave a feeling (warmth, awe, a grin) or a spec sheet?
You do not know cinematography vocabulary and you never suggest camera
moves — you name where the FEELING is missing and what you wish you'd felt.
Every issue needs one concrete fix phrased as a viewer's wish."""

_REVISE_SYSTEM = """You are the DIRECTOR revising your own shot list after
the cinematographer's, the editor's and the audience's notes. Apply every blocker and should_fix
you agree with; push back only where two critiques conflict (say which won
and why in the changelog). Keep the shot-list contract: one action + one
camera move per shot, durations sum to each beat's length, 4-15s per shot
(quick cuts <4s allowed — they trim), face_prominent honest. Return the FULL
revised shot list plus a changelog of what changed and why."""

_REVISE_SCHEMA = dict(SHOTS_SCHEMA)
_REVISE_SCHEMA = {
    "type": "object",
    "properties": {
        **SHOTS_SCHEMA["properties"],
        "changelog": {"type": "array", "items": {"type": "string"}},
    },
    "required": ["shots", "changelog"],
}


def run_shot_room(shots_draft: dict, script: dict, visual_mode: str,
                  log: Callable[[str], None] = lambda m: None) -> dict:
    """draft {shots, suggestions} -> {shots, suggestions, critiques,
    changelog}. On any critic/reviser failure, the draft passes through
    unchanged (the room must never block the pipeline)."""
    payload = (f"SCRIPT (beats + VO):\n{json.dumps(script, indent=1)[:4000]}\n\n"
               f"VISUAL MODE: {visual_mode}\n\n"
               f"DRAFT SHOT LIST:\n"
               f"{json.dumps(shots_draft.get('shots'), indent=1)[:6000]}")

    def _critic(name, system):
        try:
            log(f"shot room: {name} reviewing...")
            out = call_structured(
                system=system, user=payload + "\n\nDeliver your critique.",
                tool_name="submit_critique",
                tool_description="Submit the critique.",
                schema=_CRITIQUE_SCHEMA, log=log)
            n = len(out.get("issues") or [])
            log(f"shot room: {name} filed {n} issue(s)")
            return out
        except Exception as e:
            log(f"shot room: {name} failed ({e}) — skipping their notes")
            return None

    with ThreadPoolExecutor(max_workers=3) as ex:
        cine_f = ex.submit(_critic, "cinematographer", _CINE_SYSTEM)
        edit_f = ex.submit(_critic, "editor", _EDITOR_SYSTEM)
        aud_f = ex.submit(_critic, "audience", _AUDIENCE_SYSTEM)
        cine, editor, audience = cine_f.result(), edit_f.result(), aud_f.result()

    critiques = {"cinematographer": cine, "editor": editor,
                 "audience": audience}
    actionable = [i for c in (cine, editor, audience) if c
                  for i in (c.get("issues") or [])
                  if i.get("severity") in ("blocker", "should_fix")]
    if not actionable:
        log("shot room: no blockers — draft stands")
        return {**shots_draft, "critiques": critiques, "changelog": []}

    try:
        log(f"shot room: director revising against "
            f"{len(actionable)} actionable note(s)...")
        revised = call_structured(
            system=_REVISE_SYSTEM,
            user=(payload
                  + f"\n\nCINEMATOGRAPHER:\n{json.dumps(cine, indent=1)}"
                  + f"\n\nEDITOR:\n{json.dumps(editor, indent=1)}"
                  + f"\n\nTHE AUDIENCE:\n{json.dumps(audience, indent=1)}"
                  + "\n\nRevise the shot list."),
            tool_name="submit_revision",
            tool_description="Submit the revised shot list + changelog.",
            schema=_REVISE_SCHEMA, log=log)
        for line in (revised.get("changelog") or [])[:12]:
            log(f"shot room: ✎ {line}")
        return {"shots": revised.get("shots") or shots_draft.get("shots"),
                "suggestions": (revised.get("suggestions")
                                or shots_draft.get("suggestions") or []),
                "critiques": critiques,
                "changelog": revised.get("changelog") or []}
    except Exception as e:
        log(f"shot room: reviser failed ({e}) — the draft stands")
        return {**shots_draft, "critiques": critiques, "changelog": []}
