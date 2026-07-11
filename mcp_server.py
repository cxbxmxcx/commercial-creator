"""MCP connector for Commercial Creator — lets Claude Code (or any MCP
client) drive the commercial pipeline through typed tools.

Run the app server first (uvicorn commercial_server:app --port 8700), then
register this connector with Claude Code:

    claude mcp add commercial-creator -- python /path/to/mcp_server.py

Design note — THE SPEND GATE IS PRESERVED: `stage_video_batch` only stages
jobs and returns the dollar estimate; actually generating requires the
separate `approve_video_jobs` call. An agent must therefore surface the cost
and make an explicit second decision (or ask its human) before money moves.

Requires: pip install "mcp[cli]" requests
"""
from __future__ import annotations

import os
import time
from typing import Optional

import requests
from mcp.server.fastmcp import FastMCP

BASE = os.getenv("COMMERCIAL_CREATOR_URL", "http://127.0.0.1:8700") + "/api/v1"

mcp = FastMCP(
    "commercial-creator",
    instructions=(
        "Tools for creating AI video commercials end-to-end: project setup, "
        "agent planning stages (brief/concepts/script/shots/recipe), "
        "keyframes, animatic, Seedance video generation (BUDGET-GATED: "
        "stage_video_batch shows the cost, approve_video_jobs spends), QC "
        "judging, assembly, audio mix and final renders. Human gates exist "
        "at brief/shots/animatic (approve_artifact) by design. Typical flow: "
        "create_project -> set_intake -> set_theme -> run_step agent_brief "
        "-> approve_artifact brief -> advance -> run_step agent_concepts -> "
        "run_step agent_script (concept_index) -> approve+advance -> "
        "agent_breakdown -> approve+advance -> agent_recipe -> advance -> "
        "keyframes -> advance -> animatic -> approve+advance -> "
        "stage_video_batch -> approve_video_jobs -> wait_for_jobs -> "
        "run_step judge_all -> approve_video_jobs (fixes) -> run_step "
        "assemble -> advance -> run_step audio_mix -> advance -> run_step "
        "variants. Media paths from get_project are project-relative; "
        "resolve them with media_path."))


def _api(method: str, path: str, body: Optional[dict] = None,
         timeout: int = 120) -> dict:
    r = requests.request(method, BASE + path, json=body, timeout=timeout)
    if not r.ok:
        raise RuntimeError(f"{method} {path} -> {r.status_code}: {r.text[:300]}")
    return r.json() if r.text else {}


def _wait_kind(slug: str, kind: str, timeout_s: int = 1800) -> dict:
    t0 = time.time()
    while time.time() - t0 < timeout_s:
        jobs = [j for j in _api("GET", f"/projects/{slug}/jobs")
                if j["kind"] == kind]
        if jobs:
            latest = max(jobs, key=lambda j: j["created_at"])
            if latest["state"] == "completed":
                return {"state": "completed", "result": latest.get("result")}
            if latest["state"] == "failed":
                return {"state": "failed", "error": latest.get("error")}
            if latest["state"] == "awaiting_approval":
                return {"state": "awaiting_approval",
                        "note": "call approve_video_jobs to run it"}
        time.sleep(6)
    return {"state": "timeout"}


@mcp.tool()
def list_projects() -> list:
    """List all commercial projects (slug, name, stage, spend)."""
    return _api("GET", "/projects")


@mcp.tool()
def create_project(name: str, target_length_s: int = 30,
                   budget_cap_usd: float = 25.0) -> dict:
    """Create a new commercial project. Returns the project (note the slug)."""
    return _api("POST", "/projects", {"name": name,
                                      "target_length_s": target_length_s,
                                      "budget_cap_usd": budget_cap_usd})


@mcp.tool()
def get_project(slug: str) -> dict:
    """Full project state: stage, gate blockers, artifacts, spend, lessons."""
    return _api("GET", f"/projects/{slug}")


@mcp.tool()
def set_intake(slug: str, description: str,
               presentation: str = "auto") -> dict:
    """Set the product/brief intake. presentation: auto|cinematic|balanced|
    informational (how much on-screen text furniture the final cut carries)."""
    return _api("PUT", f"/projects/{slug}/intake",
                {"description": description, "presentation": presentation})


@mcp.tool()
def set_theme(slug: str, theme: str = "clean_minimal",
              visual_mode: str = "photoreal",
              theme_custom: Optional[dict] = None) -> dict:
    """Set the visual theme. visual_mode: photoreal|stylized — stylized
    (animated-film look) allows character faces inside reference-composed
    generation; photoreal restricts composed windows to face-free shots
    (provider likeness gate). theme_custom (for theme='custom') keys:
    lighting, lens, environment, palette, grade_intent, prompt_fragment."""
    body = {"theme": theme, "visual_mode": visual_mode}
    if theme_custom:
        body["theme_custom"] = theme_custom
    return _api("PUT", f"/projects/{slug}/theme", body)


@mcp.tool()
def run_step(slug: str, step: str, params: Optional[dict] = None,
             wait: bool = True) -> dict:
    """Run one pipeline step and (by default) wait for it. Steps:
    agent_brief, agent_concepts, agent_script (params.concept_index),
    agent_breakdown, agent_recipe, keyframes (params.shot_numbers optional),
    animatic, judge_clip (params.key), judge_all, assemble,
    audio_mix (params.music_source: generate|upload|none, music_prompt),
    variants (params.hook_indices, ctas, headline)."""
    _api("POST", f"/projects/{slug}/generate/{step}",
         {"params": params or {}})
    return _wait_kind(slug, step) if wait else {"state": "queued"}


@mcp.tool()
def approve_artifact(slug: str, kind: str) -> dict:
    """Approve a gated artifact (brief | shotlist | animatic — the human
    gates) or any other kind. Required before advance() at gated stages."""
    return _api("POST", f"/projects/{slug}/artifacts/{kind}/approve")


@mcp.tool()
def advance(slug: str) -> dict:
    """Advance the project to the next stage (fails with the blocker list if
    a gate is unmet)."""
    return _api("POST", f"/projects/{slug}/advance")


@mcp.tool()
def stage_video_batch(slug: str, tier: str = "draft",
                      row_index: Optional[int] = None) -> dict:
    """Stage Seedance video generation jobs WITHOUT spending: returns the
    job list and total_estimate_usd. Nothing generates until
    approve_video_jobs is called — surface the estimate first."""
    body = {"tier": tier}
    if row_index is not None:
        body["row_index"] = row_index
    return _api("POST", f"/projects/{slug}/generate-video", body)


@mcp.tool()
def approve_video_jobs(slug: str) -> dict:
    """THE SPEND GATE: approve all staged video jobs (and staged QC-fix
    regens) for this project. Money moves after this call."""
    return _api("POST", f"/projects/{slug}/jobs/approve-all")


@mcp.tool()
def wait_for_jobs(slug: str, timeout_s: int = 2400) -> dict:
    """Block until no video jobs are queued/running; returns per-row states,
    failures with errors, and current spend."""
    t0 = time.time()
    while time.time() - t0 < timeout_s:
        jobs = [j for j in _api("GET", f"/projects/{slug}/jobs")
                if j["kind"] == "generate_video"]
        if not any(j["state"] in ("queued", "running") for j in jobs):
            break
        time.sleep(20)
    seen, rows = set(), []
    for j in sorted(jobs, key=lambda x: -x["created_at"]):
        key = j["label"].split(" (")[0]
        if key in seen:
            continue
        seen.add(key)
        rows.append({"row": key, "state": j["state"],
                     "error": (j.get("error") or "")[:200] or None})
    p = _api("GET", f"/projects/{slug}")
    return {"rows": rows, "spend_usd": p.get("spend_usd")}


@mcp.tool()
def get_artifact(slug: str, kind: str) -> dict:
    """Current version of an artifact (brief, script, shotlist, style_recipe,
    storyboard, animatic, clips, assembly, audio_mix, variants)."""
    p = _api("GET", f"/projects/{slug}")
    versions = (p.get("artifacts") or {}).get(kind) or []
    if not versions:
        raise RuntimeError(f"no {kind} yet")
    return versions[-1]


@mcp.tool()
def set_prompt_override(slug: str, key: str, prompt: str) -> dict:
    """Override a generation prompt verbatim. key: 'keyframe:<shot#>' or
    'video:<row key>' (row keys: shot_NN, beat_NN_multi, sbwin_NN)."""
    return _api("PUT", f"/projects/{slug}/overrides",
                {"key": key, "prompt": prompt})


@mcp.tool()
def recommend_voice(slug: str) -> dict:
    """Have an agent cast the ElevenLabs VO voice for this brand from the
    brief's tone (requires the brief to exist)."""
    return _api("POST", f"/projects/{slug}/voice/recommend")


@mcp.tool()
def media_path(slug: str, rel: str) -> str:
    """Resolve a project-relative media path (e.g. 'media/final_cut.mp4')
    to an absolute filesystem path for retrieval."""
    root = os.getenv("COMMERCIAL_PROJECTS_DIR",
                     os.path.join(os.path.dirname(os.path.abspath(__file__)),
                                  "commercial_projects"))
    return os.path.join(root, slug, rel.replace("/", os.sep))


if __name__ == "__main__":
    mcp.run()
