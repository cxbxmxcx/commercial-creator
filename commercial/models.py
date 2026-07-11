"""Artifact schemas + the pipeline stage machine for Commercial Creator.

Faithful to seedance-commercial-app-implementation-plan.md §4 (tables become
pydantic models stored as JSON artifacts) with the M0-spike corrections baked
in (2.0 has NO seed input; duration enums are strings on 2.0).

ARTIFACT VERSIONING CONTRACT (plan v1 §4, JSON edition):
  * project.json holds `artifacts: {kind: [ArtifactVersion, ...]}` per kind.
  * Versions are APPEND-ONLY: editing an approved artifact creates version+1
    and marks every DOWNSTREAM kind's latest version stale=True (never mutate
    history).
  * The "current" artifact of a kind = the highest version.

HUMAN GATES (research doc §2 — intentionally NOT hands-free): brief, shots
(shot list) and animatic require explicit approval before the stage advances.
Video generation additionally requires Micheal's explicit batch approval
(user rule 2026-07-06) — enforced at the jobs layer via needs_approval.
"""
from __future__ import annotations

import time
from enum import Enum
from typing import Any, Dict, List, Literal, Optional

from pydantic import BaseModel, Field


# ── pipeline stages ──────────────────────────────────────────────────────────

class Stage(str, Enum):
    intake = "intake"
    brief = "brief"
    script = "script"
    shots = "shots"
    refs = "refs"
    storyboard = "storyboard"
    animatic = "animatic"
    generate = "generate"
    assemble = "assemble"
    audio = "audio"
    variants = "variants"
    done = "done"


STAGE_ORDER: List[Stage] = list(Stage)

# Kinds whose approval gates the advance OUT of a stage. Stages absent here
# advance freely in M1; per-stage work checks land with their milestones.
GATED_ARTIFACTS: Dict[Stage, str] = {
    Stage.brief: "brief",
    Stage.shots: "shotlist",
    Stage.animatic: "animatic",
}

# Downstream staleness order: approving/editing a kind marks every kind AFTER
# it stale (they were derived from the old version).
ARTIFACT_ORDER: List[str] = [
    "brief", "script", "shotlist", "style_recipe", "storyboard", "animatic",
    "clips", "assembly", "audio_mix", "variants", "publish",
]


def stages_after(kind: str) -> List[str]:
    try:
        i = ARTIFACT_ORDER.index(kind)
    except ValueError:
        return []
    return ARTIFACT_ORDER[i + 1:]


# ── artifact envelope ────────────────────────────────────────────────────────

class ArtifactVersion(BaseModel):
    version: int = 1
    status: Literal["draft", "approved"] = "draft"
    stale: bool = False
    created_at: float = Field(default_factory=time.time)
    approved_at: Optional[float] = None
    data: Dict[str, Any] = Field(default_factory=dict)


# ── planning artifacts (schemas the M2 agents will emit) ─────────────────────

class Brief(BaseModel):
    """The index-card contract (research §3): one value prop, one CTA."""
    product_truth: Dict[str, Any] = Field(default_factory=dict)  # what/benefit/proof
    audience: str = ""
    platform: str = "youtube_16x9"
    target_length_s: int = 30
    value_prop: str = ""
    tone: str = ""
    cta: str = ""
    guardrails: List[str] = Field(default_factory=list)  # prohibited claims etc.


class Beat(BaseModel):
    idx: int
    kind: Literal["hook", "problem", "demo", "proof", "cta"] = "demo"
    t_start_s: float = 0.0
    t_end_s: float = 0.0
    vo_line: str = ""
    on_screen_text: str = ""
    visual_desc: str = ""
    audio_note: str = ""


class HookVariant(BaseModel):
    angle: Literal["problem", "curiosity", "proof"] = "problem"
    opening_line: str = ""
    frame_one_visual: str = ""
    selected: bool = False


class Script(BaseModel):
    concept: str = ""
    target_length_s: int = 30
    beats: List[Beat] = Field(default_factory=list)
    hooks: List[HookVariant] = Field(default_factory=list)


class Shot(BaseModel):
    """One shot-list row — the app's central data model (research §5).
    ONE subject, ONE action, ONE camera move."""
    number: int
    beat_idx: int = 0
    size: Literal["wide", "medium", "close_up", "insert"] = "medium"
    angle: Literal["eye", "low", "high", "overhead"] = "eye"
    camera_move: str = "static"
    subject: str = ""
    action: str = ""                      # exactly one verb phrase
    duration_s: float = 5.0               # 4-15, matched to Seedance caps
    purpose: str = ""                     # editorial purpose
    continuity_notes: str = ""
    audio_note: str = ""                  # drives generate_audio + SFX prompt
    group_id: Optional[str] = None        # continuity group (cut | continuous)
    route: Literal["t2v", "i2v", "r2v", "chain"] = "i2v"  # generation routing
    status: Literal["draft", "approved", "generated", "accepted"] = "draft"


class ShotGroup(BaseModel):
    group_id: str
    continuity: Literal["cut", "continuous"] = "cut"
    max_hops: int = 3


class ShotList(BaseModel):
    shots: List[Shot] = Field(default_factory=list)
    groups: List[ShotGroup] = Field(default_factory=list)


class StyleRecipe(BaseModel):
    """Locked once, pasted verbatim into every prompt (research §6)."""
    lighting: str = ""     # numeric color temps beat adjectives
    lens: str = ""
    environment: str = ""
    palette: str = ""
    grade_intent: str = ""
    prohibited: List[str] = Field(default_factory=list)
    identity_tokens: Dict[str, str] = Field(default_factory=dict)  # name -> descriptor block


# ── project ──────────────────────────────────────────────────────────────────

class Project(BaseModel):
    slug: str
    name: str
    stage: Stage = Stage.intake
    aspect_ratio: str = "16:9"
    target_length_s: int = 30
    budget_cap_usd: float = 25.0
    notes: str = ""
    created_at: float = Field(default_factory=time.time)
    updated_at: float = Field(default_factory=time.time)
    intake: Dict[str, Any] = Field(default_factory=dict)   # description/urls/uploads
    theme: str = "clean_minimal"            # key into themes.THEMES (or "custom")
    # photoreal: composed r2v windows only pack shots without prominent faces
    # (ByteDance likeness gate). stylized: everything is eligible.
    visual_mode: str = "photoreal"          # "photoreal" | "stylized"
    # How much overlay furniture the final render carries (set at intake):
    #   cinematic     — no lower thirds; minimal film-title end card
    #   balanced      — lower thirds on demo/proof beats only; standard end card
    #   informational — lower thirds on every labeled beat + CTA end card
    #   auto          — the brief agent recommends one from brand/product
    presentation: str = "auto"
    voice_id: str = ""        # ElevenLabs voice; "" = app default (Hale)
    voice_name: str = ""      # display only
    # M6 self-improvement: durable prompt rules distilled from judge failures
    # (compact clauses appended to every generation prompt for this project)
    lessons: List[str] = Field(default_factory=list)
    theme_custom: Dict[str, str] = Field(default_factory=dict)  # custom recipe seed
    refs: List[Dict[str, Any]] = Field(default_factory=list)  # {kind,name,path}
    # user prompt overrides: "keyframe:<shot#>" | "video:<row key>" -> prompt.
    # An override REPLACES the compiled prompt verbatim (the fix-a-failed-
    # prompt path); judge corrections still append after it.
    prompt_overrides: Dict[str, str] = Field(default_factory=dict)
    artifacts: Dict[str, List[ArtifactVersion]] = Field(default_factory=dict)
    spend_usd: float = 0.0                                  # mirror of jobs ledger total

    # ── artifact helpers (pure; persistence lives in store.py) ──
    def current(self, kind: str) -> Optional[ArtifactVersion]:
        versions = self.artifacts.get(kind) or []
        return versions[-1] if versions else None

    def add_version(self, kind: str, data: Dict[str, Any]) -> ArtifactVersion:
        versions = self.artifacts.setdefault(kind, [])
        av = ArtifactVersion(version=len(versions) + 1, data=data)
        versions.append(av)
        self.mark_downstream_stale(kind)
        self.updated_at = time.time()
        return av

    def approve(self, kind: str) -> ArtifactVersion:
        av = self.current(kind)
        if av is None:
            raise ValueError(f"no {kind} to approve")
        if av.status == "approved" and not av.stale:
            raise ValueError(f"{kind} v{av.version} is already approved")
        av.status = "approved"
        av.approved_at = time.time()
        av.stale = False
        self.mark_downstream_stale(kind)
        self.updated_at = time.time()
        return av

    def mark_downstream_stale(self, kind: str) -> None:
        for k in stages_after(kind):
            cur = self.current(k)
            if cur is not None:
                cur.stale = True

    # ── gate logic ──
    def gate_blockers(self) -> List[str]:
        """Why the project can NOT advance out of its current stage.
        Empty list == gate open."""
        s = self.stage
        blockers: List[str] = []
        if s == Stage.intake:
            if not (self.intake.get("description") or self.intake.get("images")):
                blockers.append("intake needs a product description or images")
        elif s in GATED_ARTIFACTS:
            kind = GATED_ARTIFACTS[s]
            cur = self.current(kind)
            if cur is None:
                blockers.append(f"no {kind} yet")
            elif cur.status != "approved":
                blockers.append(f"{kind} v{cur.version} is not approved (human gate)")
            elif cur.stale:
                blockers.append(f"{kind} is stale (an upstream artifact changed) — re-approve")
        elif s == Stage.done:
            blockers.append("already done")
        # Non-gated stages advance freely in M1; per-stage work checks land
        # with their milestones (M2: script/refs/storyboard, M3+: the rest).
        return blockers

    def advance(self) -> Stage:
        blockers = self.gate_blockers()
        if blockers:
            raise PermissionError("; ".join(blockers))
        i = STAGE_ORDER.index(self.stage)
        self.stage = STAGE_ORDER[min(i + 1, len(STAGE_ORDER) - 1)]
        self.updated_at = time.time()
        return self.stage
