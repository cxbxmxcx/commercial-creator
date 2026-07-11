"""M6 self-improvement: judge failures -> durable prompt rules.

The loop this automates (it happened manually first, 2026-07-06: the QC
judge kept flagging garbled text in blueprint line-work across two projects,
and the fix became a permanent clause in the tech_blueprint theme):

  1. After a judge_all pass, DISTILL the failures into durable, reusable
     prompt clauses ("never render readable lettering inside decorative
     line-work"), separated by scope:
       * project lessons — quirks of THIS product/style; stored on
         Project.lessons, appended to every generation prompt of the project.
       * house rules — model-level truths that hold for a THEME or GLOBALLY;
         stored in commercial_projects/_house_rules.json and appended for
         every future project on that theme.
  2. APPLY them at compile time via lessons_tail(), which rides the
     theme_fragment (so keyframes AND video prompts both carry them).

Rules are compact clauses, deduplicated, capped — a prompt tax of a few
dozen words that buys back whole failed generations.
"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Callable, List

MAX_PROJECT_LESSONS = 8
MAX_HOUSE_RULES = 8
TAIL_MAX_RULES = 6

_DISTILL_SCHEMA = {
    "type": "object",
    "properties": {
        "project_lessons": {
            "type": "array", "items": {"type": "string"},
            "description": "Rules specific to THIS product/brand/style."},
        "house_rules": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "scope": {"type": "string",
                              "description": "'theme:<theme_key>' or 'global'"},
                    "rule": {"type": "string"},
                },
                "required": ["scope", "rule"],
            },
            "description": "Rules about the MODEL's behavior that will hold "
                           "for other projects too."},
    },
    "required": ["project_lessons", "house_rules"],
}

_SYSTEM = """You distill VIDEO-GENERATION QC failures into durable prompt
rules. Input: the judge's failure feedback for clips of one commercial
project (Seedance 2.0 video generation from compiled prompts).

Extract ONLY rules that would PREVENT a recurrence by changing future
prompts, phrased as short imperative clauses ready to splice into a prompt
(e.g. "never render readable lettering inside decorative line-work",
"keep the camera locked when the shot says static — name the tripod").

Separate two scopes:
- project_lessons: quirks of THIS product/style ("the ScoutFly drone's front
  screen must stay dark until beat 3").
- house_rules: model-level truths that generalize ("theme:tech_blueprint"
  scope for theme-specific ones, "global" for universal ones).

STRICT LIMITS: at most 3 rules total per distillation, each under 20 words.
Do NOT restate one-off fixes already applied, do NOT duplicate the existing
rules provided, and return empty arrays when the failures are one-off noise
rather than a pattern."""


def house_rules_path(projects_root: Path) -> Path:
    return projects_root / "_house_rules.json"


def load_house_rules(projects_root: Path) -> dict:
    p = house_rules_path(projects_root)
    if p.exists():
        try:
            return json.loads(p.read_text(encoding="utf-8"))
        except Exception:
            return {}
    return {}


def rules_for_theme(projects_root: Path, theme_key: str) -> List[str]:
    hr = load_house_rules(projects_root)
    return list(hr.get("global") or []) + list(hr.get(f"theme:{theme_key}") or [])


def lessons_tail(project_lessons: List[str], house: List[str]) -> str:
    """The compile-time clause appended to theme_fragment ('' when empty)."""
    rules = list(dict.fromkeys([*house, *project_lessons]))[:TAIL_MAX_RULES]
    if not rules:
        return ""
    return " LEARNED RULES (hard constraints): " + " ".join(
        r.rstrip(".") + "." for r in rules)


def distill(failures: List[dict], theme_key: str,
            existing_project: List[str], existing_house: List[str],
            log: Callable[[str], None] = lambda m: None) -> dict:
    """failures: [{key, feedback, mean}] for clips that FAILED QC.
    Returns {"project_lessons": [...], "house_rules": [{scope, rule}...]}
    (empty on any error — the distiller must never block the pipeline)."""
    if not failures:
        return {"project_lessons": [], "house_rules": []}
    from .agents.llm import call_structured
    try:
        user = (f"THEME: {theme_key}\n\n"
                f"QC FAILURES THIS PASS:\n"
                f"{json.dumps(failures, indent=1)[:5000]}\n\n"
                f"EXISTING PROJECT LESSONS (do not duplicate):\n"
                f"{json.dumps(existing_project)}\n\n"
                f"EXISTING HOUSE RULES (do not duplicate):\n"
                f"{json.dumps(existing_house)}\n\n"
                f"Distill the durable rules (or empty arrays if none).")
        out = call_structured(system=_SYSTEM, user=user,
                              tool_name="submit_rules",
                              tool_description="Submit the distilled rules.",
                              schema=_DISTILL_SCHEMA, log=log)
        return {"project_lessons": [str(r) for r in
                                    (out.get("project_lessons") or [])][:3],
                "house_rules": [r for r in (out.get("house_rules") or [])
                                if isinstance(r, dict) and r.get("rule")][:3]}
    except Exception as e:
        log(f"lesson distiller failed ({e}) — skipping")
        return {"project_lessons": [], "house_rules": []}


def merge_house_rules(projects_root: Path, new_rules: List[dict],
                      log: Callable[[str], None] = lambda m: None) -> int:
    """Append distilled house rules to _house_rules.json (deduped, capped)."""
    if not new_rules:
        return 0
    hr = load_house_rules(projects_root)
    added = 0
    for item in new_rules:
        scope = str(item.get("scope") or "global")
        rule = str(item.get("rule") or "").strip()
        if not rule:
            continue
        bucket = hr.setdefault(scope, [])
        if rule not in bucket and len(bucket) < MAX_HOUSE_RULES:
            bucket.append(rule)
            added += 1
            log(f"house rule [{scope}]: {rule}")
    if added:
        house_rules_path(projects_root).write_text(
            json.dumps(hr, indent=1, ensure_ascii=False), encoding="utf-8")
    return added
