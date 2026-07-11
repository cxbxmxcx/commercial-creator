"""Commercial Creator server — FastAPI on port 8700.

Run:  C:\\venvs\\video-blog-tools\\Scripts\\python.exe -m uvicorn commercial_server:app --host 127.0.0.1 --port 8700
      (or run_commercial.ps1)

API is the /api/v1 surface from seedance-commercial-app-implementation-plan.md
§5 (M1 subset: projects, intake, artifacts+gates, jobs, SSE events, media).
The SPA is static/commercial.html (single file, no build step).
"""
from __future__ import annotations

import asyncio
import json
from pathlib import Path
from typing import Any, Dict, Optional

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, HTMLResponse, StreamingResponse
from pydantic import BaseModel

from commercial import handlers
from commercial.jobs import QUEUE, BudgetExceeded
from commercial.keyframes import KEYFRAME_COST_USD
from commercial.models import GATED_ARTIFACTS, STAGE_ORDER, ARTIFACT_ORDER
from commercial.store import STORE
from commercial.themes import CUSTOM_KEY, THEMES, theme_choices

BASE = Path(__file__).parent
app = FastAPI(title="Commercial Creator", version="0.2.0-m2")
handlers.register(QUEUE)


# ── helpers ──────────────────────────────────────────────────────────────────

def _proj_or_404(slug: str):
    proj = STORE.load(slug)
    if proj is None:
        raise HTTPException(404, f"unknown project {slug!r}")
    return proj


def _payload(slug: str) -> dict:
    # CONSISTENT READ: dump + gate computation run on the store's writer
    # thread (never serialize a live object a writer may be mutating).
    d = STORE.view(slug, lambda p: {**p.model_dump(mode="json"),
                                    "gate_blockers": p.gate_blockers()})
    if d is None:
        raise HTTPException(404, f"unknown project {slug!r}")
    d["stage_order"] = [s.value for s in STAGE_ORDER]
    d["gated_stages"] = {s.value: k for s, k in GATED_ARTIFACTS.items()}
    d["artifact_order"] = ARTIFACT_ORDER
    d["themes"] = theme_choices()
    d["jobs"] = sorted(QUEUE.for_project(slug),
                       key=lambda j: j["created_at"], reverse=True)
    return d


# ── pages ────────────────────────────────────────────────────────────────────

@app.get("/", response_class=HTMLResponse)
async def index():
    return (BASE / "static" / "commercial.html").read_text(encoding="utf-8")


HEALTH: Dict[str, Any] = {"checked": False}


def _run_health_checks() -> dict:
    """Startup environment checks — every past incident class gets a probe."""
    import os
    import shutil as _sh
    import subprocess as _sp
    problems, warnings = [], []
    if not _sh.which("ffmpeg"):
        problems.append("ffmpeg not on PATH (assembly/animatic/audio will fail)")
    else:
        try:
            _sp.run(["ffmpeg", "-version"], capture_output=True, timeout=10)
        except Exception as e:
            problems.append(f"ffmpeg present but not runnable: {e}")
    if not os.getenv("FAL_KEY"):
        problems.append("FAL_KEY missing (no image/video generation)")
    if not os.getenv("ANTHROPIC_API_KEY"):
        problems.append("ANTHROPIC_API_KEY missing (no planning agents)")
    if not os.getenv("ELEVENLABS_API_KEY"):
        warnings.append("ELEVENLABS_API_KEY missing (no VO/music — uploads only)")
    try:
        import remotion_bridge as rb
        ok, msg = rb.check_node()
        if not ok:
            warnings.append(f"node/remotion unavailable (end cards/variants "
                            f"will fail): {msg[:120]}")
    except Exception as e:
        warnings.append(f"remotion bridge check failed: {e}")
    return {"checked": True, "ok": not problems,
            "problems": problems, "warnings": warnings}


@app.on_event("startup")
async def _startup():
    HEALTH.update(_run_health_checks())
    for p in HEALTH.get("problems") or []:
        print(f"[health] PROBLEM: {p}")
    for w in HEALTH.get("warnings") or []:
        print(f"[health] warning: {w}")


@app.get("/api/v1/health")
async def health():
    return {"ok": HEALTH.get("ok", True), "app": "commercial-creator",
            "version": "1.1", **{k: v for k, v in HEALTH.items()
                                 if k in ("problems", "warnings")}}


# ── projects ─────────────────────────────────────────────────────────────────

class NewProject(BaseModel):
    name: str
    target_length_s: int = 30
    budget_cap_usd: float = 25.0


@app.get("/api/v1/projects")
async def list_projects():
    out = []
    for slug in STORE.list_slugs():
        card = STORE.view(slug, lambda p: {
            "slug": p.slug, "name": p.name, "stage": p.stage.value,
            "spend_usd": round(p.spend_usd, 2),
            "budget_cap_usd": p.budget_cap_usd, "updated_at": p.updated_at})
        if card:
            out.append(card)
    return sorted(out, key=lambda p: p["updated_at"], reverse=True)


@app.post("/api/v1/projects")
async def create_project(body: NewProject):
    proj = STORE.create(body.name, target_length_s=body.target_length_s,
                        budget_cap_usd=body.budget_cap_usd)
    return _payload(proj.slug)


@app.get("/api/v1/projects/{slug}")
async def get_project(slug: str):
    return _payload(slug)


@app.post("/api/v1/projects/{slug}/advance")
async def advance(slug: str):
    _proj_or_404(slug)
    try:
        new_stage = STORE.mutate(slug, lambda p: p.advance().value,
                                 audit=("project", "advance", {}))
    except PermissionError as e:
        raise HTTPException(409, str(e))
    return {"ok": True, "stage": new_stage, **{"payload": _payload(slug)}}


@app.put("/api/v1/projects/{slug}/intake")
async def put_intake(slug: str, request: Request):
    body = await request.json()
    if not isinstance(body, dict):
        raise HTTPException(400, "intake body must be a JSON object")
    _proj_or_404(slug)
    pres = str(body.get("presentation") or "")
    if pres and pres not in ("auto", "cinematic", "balanced", "informational"):
        raise HTTPException(400, "presentation must be "
                                 "auto|cinematic|balanced|informational")

    def _do(p):
        p.intake.update({k: v for k, v in body.items()
                         if k in ("description", "product_url", "images", "notes")})
        if pres:
            p.presentation = pres
    STORE.mutate(slug, _do, audit=("intake", "updated",
                                   {"keys": list(body.keys())}))
    return _payload(slug)


# ── artifacts + gates ────────────────────────────────────────────────────────

@app.post("/api/v1/projects/{slug}/artifacts/{kind}")
async def add_artifact(slug: str, kind: str, request: Request):
    if kind not in ARTIFACT_ORDER:
        raise HTTPException(400, f"unknown artifact kind {kind!r}")
    body = await request.json()
    data = body.get("data")
    if not isinstance(data, dict):
        raise HTTPException(400, "body must be {'data': {...}}")
    _proj_or_404(slug)
    av = STORE.mutate(
        slug, lambda p: p.add_version(kind, data).model_dump(mode="json"),
        audit=(kind, "version_added", {}))
    return {"ok": True, "artifact": av}


@app.put("/api/v1/projects/{slug}/artifacts/{kind}")
async def edit_artifact(slug: str, kind: str, request: Request):
    """Edit the CURRENT draft in place; editing an APPROVED artifact appends a
    new draft version instead (append-only history)."""
    if kind not in ARTIFACT_ORDER:
        raise HTTPException(400, f"unknown artifact kind {kind!r}")
    body = await request.json()
    data = body.get("data")
    if not isinstance(data, dict):
        raise HTTPException(400, "body must be {'data': {...}}")
    _proj_or_404(slug)

    def _do(p):
        cur = p.current(kind)
        if cur is None or cur.status == "approved":
            return p.add_version(kind, data).model_dump(mode="json")
        cur.data = data
        p.mark_downstream_stale(kind)
        return cur.model_dump(mode="json")

    av = STORE.mutate(slug, _do, audit=(kind, "edited", {}))
    return {"ok": True, "artifact": av}


@app.post("/api/v1/projects/{slug}/artifacts/{kind}/approve")
async def approve_artifact(slug: str, kind: str):
    if kind not in ARTIFACT_ORDER:
        raise HTTPException(400, f"unknown artifact kind {kind!r}")
    _proj_or_404(slug)
    try:
        av = STORE.mutate(
            slug, lambda p: p.approve(kind).model_dump(mode="json"),
            audit=(kind, "approved", {}))
    except ValueError as e:
        raise HTTPException(409, str(e))
    return {"ok": True, "artifact": av}


# ── voices (ElevenLabs v3 selection — the voice IS the v3 quality lever) ────

_VOICE_CACHE: dict = {"at": 0.0, "voices": []}


def _list_voices() -> list:
    import os as _os
    import time as _time
    import requests as _rq
    if _time.time() - _VOICE_CACHE["at"] < 3600 and _VOICE_CACHE["voices"]:
        return _VOICE_CACHE["voices"]
    key = _os.getenv("ELEVENLABS_API_KEY")
    if not key:
        return []
    r = _rq.get("https://api.elevenlabs.io/v1/voices",
                headers={"xi-api-key": key}, timeout=30)
    r.raise_for_status()
    out = []
    for v in r.json().get("voices") or []:
        labels = v.get("labels") or {}
        out.append({"voice_id": v["voice_id"], "name": v["name"],
                    "labels": labels, "preview_url": v.get("preview_url"),
                    "conversational":
                        "conversational" in str(labels.get("use_case", ""))})
    _VOICE_CACHE.update(at=_time.time(), voices=out)
    return out


@app.get("/api/v1/voices")
async def list_voices():
    try:
        return {"voices": _list_voices()}
    except Exception as e:
        raise HTTPException(502, f"voice list failed: {e}")


@app.put("/api/v1/projects/{slug}/voice")
async def put_voice(slug: str, request: Request):
    body = await request.json()
    vid = str(body.get("voice_id") or "")
    name = str(body.get("name") or "")
    _proj_or_404(slug)

    def _do(p):
        p.voice_id = vid
        p.voice_name = name
    STORE.mutate(slug, _do, audit=("voice", "set", {"voice_id": vid,
                                                    "name": name}))
    return _payload(slug)


@app.post("/api/v1/projects/{slug}/voice/recommend")
async def recommend_voice(slug: str):
    """LLM picks the best account voice for THIS brand from the brief's tone
    + audience + presentation (the v3 doctrine: match voice character to the
    desired delivery — tags can bend a voice, not replace it)."""
    from commercial.agents.llm import call_structured
    p = _proj_or_404(slug)
    brief_v = (p.artifacts.get("brief") or [])
    brief = brief_v[-1].data if brief_v else {}
    voices = _list_voices()
    if not voices:
        raise HTTPException(400, "no voices available (ELEVENLABS_API_KEY?)")
    menu = [{"voice_id": v["voice_id"], "name": v["name"],
             "labels": v["labels"]} for v in voices]
    out = call_structured(
        system=("You cast VOICE-OVER for commercials on ElevenLabs v3. Pick "
                "the ONE voice whose native character best matches this "
                "brand's tone and audience — v3 audio tags can bend a voice's "
                "delivery but not replace its character, so a laid-back "
                "conversational voice beats a formal narrator for casual "
                "brands, and vice versa. Prefer use_case:conversational or "
                "advertisement voices unless the brand demands otherwise."),
        user=(f"BRIEF: tone={brief.get('tone')!r}, "
              f"audience={brief.get('audience')!r}, "
              f"value_prop={brief.get('value_prop')!r}, "
              f"presentation={brief.get('presentation')!r}\n\n"
              f"VOICES:\n{json.dumps(menu, indent=1)}\n\nCast the voice."),
        tool_name="cast_voice", tool_description="Cast the VO voice.",
        schema={"type": "object",
                "properties": {"voice_id": {"type": "string"},
                               "name": {"type": "string"},
                               "why": {"type": "string"}},
                "required": ["voice_id", "name", "why"]})
    valid = {v["voice_id"] for v in voices}
    if out.get("voice_id") not in valid:
        raise HTTPException(500, "recommender picked an unknown voice")

    def _do(pr):
        pr.voice_id = out["voice_id"]
        pr.voice_name = out["name"]
    STORE.mutate(slug, _do, audit=("voice", "recommended", out))
    return {"ok": True, **out}


# ── M2: theme, refs, generation actions ─────────────────────────────────────

@app.put("/api/v1/projects/{slug}/theme")
async def put_theme(slug: str, request: Request):
    body = await request.json()
    if not isinstance(body, dict):
        raise HTTPException(400, "theme body must be a JSON object")
    key = str(body.get("theme") or "")
    if key not in THEMES and key != CUSTOM_KEY:
        raise HTTPException(400, f"unknown theme {key!r}")
    custom = body.get("theme_custom") or {}
    _proj_or_404(slug)

    mode = str(body.get("visual_mode") or "")
    if mode and mode not in ("photoreal", "stylized"):
        raise HTTPException(400, "visual_mode must be photoreal|stylized")

    def _do(p):
        p.theme = key
        if isinstance(custom, dict):
            p.theme_custom = {str(k): str(v) for k, v in custom.items()}
        if mode:
            p.visual_mode = mode
    STORE.mutate(slug, _do, audit=("theme", "updated",
                                   {"theme": key, "visual_mode": mode}))
    return _payload(slug)


@app.post("/api/v1/projects/{slug}/refs")
async def upload_ref(slug: str, request: Request):
    """Multipart upload: fields `kind` (product/style/brand) + file(s)."""
    _proj_or_404(slug)
    form = await request.form()
    kind = str(form.get("kind") or "product")
    saved = []
    refs_dir = STORE.project_dir(slug) / "media" / "refs"
    refs_dir.mkdir(parents=True, exist_ok=True)
    for key, val in form.multi_items():
        if not hasattr(val, "filename") or not val.filename:
            continue
        safe = "".join(c for c in Path(val.filename).name
                       if c.isalnum() or c in "._-") or "upload.png"
        target = refs_dir / safe
        n = 2
        while target.exists():
            target = refs_dir / f"{target.stem}_{n}{target.suffix}"
            n += 1
        target.write_bytes(await val.read())
        saved.append({"kind": kind, "name": target.name,
                      "path": f"media/refs/{target.name}"})
    if not saved:
        raise HTTPException(400, "no files in upload")

    def _do(p):
        p.refs.extend(saved)
    STORE.mutate(slug, _do, audit=("refs", "uploaded",
                                   {"n": len(saved), "kind": kind}))
    return _payload(slug)


@app.delete("/api/v1/projects/{slug}/refs/{name}")
async def delete_ref(slug: str, name: str):
    _proj_or_404(slug)

    def _do(p):
        before = len(p.refs)
        p.refs = [r for r in p.refs if r.get("name") != name]
        return before - len(p.refs)
    removed = STORE.mutate(slug, _do, audit=("refs", "deleted", {"name": name}))
    target = STORE.project_dir(slug) / "media" / "refs" / Path(name).name
    if target.exists():
        target.unlink()
    return {"ok": True, "removed": removed}


class GenerateReq(BaseModel):
    params: Dict[str, Any] = {}


@app.post("/api/v1/projects/{slug}/generate/{what}")
async def generate(slug: str, what: str, body: GenerateReq = None):
    """Submit a planning job: agent_brief / agent_concepts / agent_script /
    agent_breakdown / agent_recipe / keyframes / animatic."""
    params = (body.params if body else {}) or {}
    if what not in handlers.JOB_KINDS:
        raise HTTPException(400, f"unknown generation action {what!r}")
    proj = _proj_or_404(slug)
    _fn, flat_est = handlers.JOB_KINDS[what]
    if what == "judge_all":
        n = STORE.view(slug, lambda p: len(
            ((p.current("clips").data.get("by_key") if p.current("clips")
              else None) or {})))
        est = 0.05 * max(1, int(n or 1))
        label = f"QC judge x{n or '?'}"
    elif what == "judge_clip":
        est = 0.05
        label = f"QC judge {params.get('key', '?')}"
    elif what == "keyframes":
        n = len(params.get("shot_numbers") or []) or STORE.view(
            slug, lambda p: len((p.current("shotlist").data.get("shots") or [])
                                if p.current("shotlist") else []))
        est = KEYFRAME_COST_USD * max(1, int(n or 1))
        label = f"keyframes x{n or '?'}"
    else:
        est = float(flat_est or 0.05)
        label = what.replace("agent_", "").replace("_", " ")
    try:
        job = QUEUE.submit(slug, what, params, label=label,
                           cost_estimate_usd=est)
    except BudgetExceeded as e:
        raise HTTPException(402, str(e))
    except (ValueError, KeyError) as e:
        raise HTTPException(400, str(e))
    return job.public()


# ── M3: compile preview + video generation (ALWAYS approval-gated) ──────────

def _compile_preview(slug: str, row_index: int, tier: str) -> dict:
    from commercial.compiler import compile_row, row_key
    from commercial.handlers import compile_context
    from commercial.jobs import JobCtx, Job

    class _FakeCtx:  # compile_context only uses .job.slug and .store
        def __init__(self, s):
            self.job = type("J", (), {"slug": s})()
            self.store = STORE
    cc = compile_context(_FakeCtx(slug))
    rows = cc["plan"].get("rows") or []
    if not (0 <= row_index < len(rows)):
        raise HTTPException(404, f"row {row_index} not in plan ({len(rows)} rows)")
    row = rows[row_index]
    spec = compile_row(row, cc["shots_by_number"], cc["recipe"],
                       cc["theme_fragment"], cc["keyframes_by_shot"],
                       cc["product_refs"], cc["pdir"], tier=tier)
    spec["key"] = row_key(row)
    ov = (cc.get("overrides") or {}).get(f"video:{spec['key']}")
    if ov:
        spec["prompt"] = ov
        spec["problems"] = list(spec["problems"]) + [
            "USER PROMPT OVERRIDE active — ✏ on the card edits/clears it"]
        spec["override_active"] = True
    spec["assets"] = {k: (v if isinstance(v, str) else [str(x) for x in v])
                      for k, v in spec["assets"].items()}
    return spec


@app.get("/api/v1/projects/{slug}/compiled")
async def compiled(slug: str, row: int = 0, tier: str = "draft"):
    _proj_or_404(slug)
    return _compile_preview(slug, row, tier)


class VideoGenReq(BaseModel):
    row_index: Optional[int] = None   # None => whole plan (batch)
    tier: str = "draft"
    adapter: Optional[str] = None


@app.post("/api/v1/projects/{slug}/generate-video")
async def generate_video(slug: str, body: VideoGenReq):
    """Submit video-generation job(s). EVERY job is needs_approval=True —
    nothing spends until each is explicitly approved (Micheal's rule)."""
    from commercial.compiler import row_key
    _proj_or_404(slug)
    plan = STORE.view(slug, lambda p: (
        (p.current("animatic").data.get("shot_plan") if p.current("animatic")
         else None) or {}))
    rows = plan.get("rows") or []
    if not rows:
        raise HTTPException(409, "no shot plan — build + approve the animatic first")
    indices = [body.row_index] if body.row_index is not None else list(range(len(rows)))
    jobs = []
    for i in indices:
        if not (0 <= i < len(rows)):
            raise HTTPException(400, f"row_index {i} out of range")
        try:
            spec = _compile_preview(slug, i, body.tier)
        except HTTPException:
            raise
        params = {"row_index": i, "tier": body.tier}
        if body.adapter:
            params["adapter"] = body.adapter
        try:
            job = QUEUE.submit(
                slug, "generate_video", params,
                label=f"video {spec['key']} ({body.tier}, {spec['gen_s']:g}s)",
                idempotency_key=f"vid:{spec['key']}:{body.tier}:{hash(spec['prompt']) & 0xffffffff}",
                cost_estimate_usd=spec["est_usd"],
                needs_approval=True)
        except BudgetExceeded as e:
            raise HTTPException(402, str(e))
        jobs.append(job.public())
    return {"ok": True, "jobs": jobs,
            "total_estimate_usd": round(sum(j["cost_estimate_usd"] for j in jobs), 2)}


# ── jobs ─────────────────────────────────────────────────────────────────────

class NewJob(BaseModel):
    kind: str = "noop"
    label: str = ""
    params: Dict[str, Any] = {}
    idempotency_key: Optional[str] = None
    cost_estimate_usd: float = 0.0
    needs_approval: bool = False


@app.get("/api/v1/projects/{slug}/jobs")
async def list_jobs(slug: str):
    _proj_or_404(slug)
    return QUEUE.for_project(slug)


@app.post("/api/v1/projects/{slug}/jobs")
async def submit_job(slug: str, body: NewJob):
    _proj_or_404(slug)
    try:
        job = QUEUE.submit(slug, body.kind, body.params, label=body.label,
                           idempotency_key=body.idempotency_key,
                           cost_estimate_usd=body.cost_estimate_usd,
                           needs_approval=body.needs_approval)
    except BudgetExceeded as e:
        raise HTTPException(402, str(e))
    except (ValueError, KeyError) as e:
        raise HTTPException(400, str(e))
    return job.public()


@app.post("/api/v1/projects/{slug}/clips/{key}/accept")
async def accept_clip(slug: str, key: str, request: Request):
    """Toggle accepted/locked on a clip (locked clips are skipped by the
    judge and their regen buttons hide)."""
    body = {}
    try:
        body = await request.json()
    except Exception:
        pass
    val = bool((body or {}).get("accepted", True))
    _proj_or_404(slug)

    def _do(p):
        cur = p.current("clips")
        if cur is None or key not in (cur.data.get("by_key") or {}):
            raise ValueError(f"no clip {key!r}")
        cur.data["by_key"][key]["accepted"] = val
    try:
        STORE.mutate(slug, _do, audit=("clips", "accepted",
                                       {"key": key, "value": val}))
    except ValueError as e:
        raise HTTPException(404, str(e))
    return {"ok": True, "key": key, "accepted": val}


class FeedbackReq(BaseModel):
    key: str          # "keyframe:<shot#>" | "video:<row key>"
    feedback: str     # natural-language direction from the user
    current_prompt: Optional[str] = None


@app.post("/api/v1/projects/{slug}/prompt-feedback")
async def prompt_feedback(slug: str, body: FeedbackReq):
    """Natural-language feedback -> LLM rewrites the generation prompt ->
    saved as the prompt override (the ✏ editor's smarter sibling)."""
    from commercial.agents.llm import call_structured
    _proj_or_404(slug)
    current = str(body.current_prompt or "").strip()
    if not current:
        raise HTTPException(400, "current_prompt required (fetch it from "
                                 "/compiled or /keyframe-prompt first)")
    if not body.feedback.strip():
        raise HTTPException(400, "feedback is empty")
    out = call_structured(
        system=("You are a senior prompt engineer for commercial image/video "
                "generation. Rewrite the generation prompt to honor the "
                "user's feedback while PRESERVING everything they did not "
                "ask to change: the subject, the style recipe block "
                "(LIGHTING/LENS/ENVIRONMENT/PALETTE/GRADE), identity tokens, "
                "camera language, duration-neutral phrasing, and any "
                "'Shot N:' structure. If the feedback suggests the prompt "
                "tripped a content filter, rephrase the risky wording "
                "(bodies, skin, brands, children, violence adjacency) into "
                "safe equivalents rather than deleting the beat's meaning. "
                "Return ONLY the rewritten prompt."),
        user=(f"CURRENT PROMPT:\n{current}\n\n"
              f"USER FEEDBACK:\n{body.feedback.strip()}\n\n"
              f"Rewrite the prompt."),
        tool_name="submit_prompt",
        tool_description="Submit the rewritten generation prompt.",
        schema={"type": "object",
                "properties": {"prompt": {"type": "string"}},
                "required": ["prompt"]})
    new_prompt = str(out.get("prompt") or "").strip()
    if not new_prompt:
        raise HTTPException(500, "rewrite came back empty")

    def _do(p):
        p.prompt_overrides[body.key] = new_prompt
    STORE.mutate(slug, _do, audit=("override", "feedback_rewrite",
                                   {"key": body.key,
                                    "feedback": body.feedback[:120]}))
    return {"ok": True, "key": body.key, "prompt": new_prompt}


@app.put("/api/v1/projects/{slug}/overrides")
async def put_override(slug: str, request: Request):
    """Set/clear a prompt override: {key: 'keyframe:7'|'video:shot_07',
    prompt: '...'} — empty prompt clears."""
    body = await request.json()
    if not isinstance(body, dict) or not str(body.get("key") or ""):
        raise HTTPException(400, "body must be {key, prompt}")
    key = str(body["key"])
    text = str(body.get("prompt") or "").strip()
    _proj_or_404(slug)

    def _do(p):
        if text:
            p.prompt_overrides[key] = text
        else:
            p.prompt_overrides.pop(key, None)
    STORE.mutate(slug, _do, audit=("override", "set" if text else "cleared",
                                   {"key": key}))
    return {"ok": True, "key": key, "active": bool(text)}


@app.get("/api/v1/projects/{slug}/keyframe-prompt")
async def keyframe_prompt_preview(slug: str, shot: int):
    """The EFFECTIVE prompt a keyframe regen would use (override or computed)."""
    from commercial.keyframes import keyframe_prompt as kf_prompt
    _proj_or_404(slug)

    def _read(p):
        ov = p.prompt_overrides.get(f"keyframe:{shot}")
        sl = p.current("shotlist")
        sh = next((s for s in ((sl.data.get("shots") if sl else None) or [])
                   if int(s.get("number", 0)) == shot), None)
        rc = p.current("style_recipe")
        return {"override": ov, "shot": sh,
                "recipe": dict(rc.data) if rc else {},
                "theme": p.theme, "custom": dict(p.theme_custom)}
    d = STORE.view(slug, _read)
    if d["shot"] is None:
        raise HTTPException(404, f"no shot {shot} in the shot list")
    computed = kf_prompt(d["shot"], d["recipe"], d["theme"], d["custom"])
    return {"shot": shot, "prompt": d["override"] or computed,
            "override_active": bool(d["override"]), "computed": computed}


@app.put("/api/v1/projects/{slug}/budget")
async def put_budget(slug: str, request: Request):
    body = await request.json()
    cap = float((body or {}).get("budget_cap_usd") or 0)
    if not (0 < cap <= 1000):
        raise HTTPException(400, "budget_cap_usd must be in (0, 1000]")
    _proj_or_404(slug)
    STORE.mutate(slug, lambda p: setattr(p, "budget_cap_usd", cap),
                 audit=("project", "budget_changed", {"cap": cap}))
    return _payload(slug)


@app.post("/api/v1/projects/{slug}/jobs/approve-all")
async def approve_all(slug: str):
    """Approve every awaiting job for this project (one explicit human click
    still gates the batch — this is bulk CONSENT, not auto-approval)."""
    _proj_or_404(slug)
    approved, errors = [], []
    for j in QUEUE.for_project(slug):
        if j["state"] == "awaiting_approval":
            try:
                approved.append(QUEUE.approve(j["id"]).public())
            except Exception as e:
                errors.append(f"{j['label']}: {e}")
    return {"ok": not errors, "approved": len(approved), "errors": errors}


@app.post("/api/v1/jobs/{job_id}/approve")
async def approve_job(job_id: str):
    try:
        return QUEUE.approve(job_id).public()
    except BudgetExceeded as e:
        raise HTTPException(402, str(e))
    except (ValueError, KeyError) as e:
        raise HTTPException(409, str(e))


@app.get("/api/v1/jobs/{job_id}/log")
async def job_log(job_id: str):
    """The job's log lines from the event ring (recent history)."""
    with QUEUE._jobs_lock:
        job = QUEUE.jobs.get(job_id)
    if job is None:
        raise HTTPException(404, "unknown job")
    lines = [e.get("msg") for e in QUEUE.events_since(job.slug, 0)
             if e.get("type") == "log" and e.get("job_id") == job_id]
    return {"id": job_id, "label": job.label, "state": job.state,
            "error": job.error, "log": lines}


@app.post("/api/v1/jobs/{job_id}/cancel")
async def cancel_job(job_id: str):
    try:
        return QUEUE.cancel(job_id).public()
    except KeyError as e:
        raise HTTPException(404, str(e))


@app.get("/api/v1/projects/{slug}/costs")
async def costs(slug: str):
    """Ledger rollup: latest state per job, grouped by kind."""
    _proj_or_404(slug)
    latest = {}
    for row in STORE.read_jsonl(slug, "jobs.jsonl"):
        if row.get("id"):
            latest[row["id"]] = row
    by_kind = {}
    for row in latest.values():
        k = row.get("kind") or "?"
        d = by_kind.setdefault(k, {"count": 0, "usd": 0.0, "failed": 0})
        d["count"] += 1
        d["usd"] += float(row.get("cost_usd") or 0)
        if row.get("state") == "failed":
            d["failed"] += 1
    total = round(sum(d["usd"] for d in by_kind.values()), 2)
    for d in by_kind.values():
        d["usd"] = round(d["usd"], 2)
    spend = STORE.view(slug, lambda p: round(p.spend_usd, 2))
    return {"by_kind": by_kind, "ledger_total": total, "project_spend": spend}


# ── SSE events ───────────────────────────────────────────────────────────────

@app.get("/api/v1/projects/{slug}/events")
async def events(slug: str, cursor: int = 0):
    _proj_or_404(slug)

    async def gen():
        # A cursor AHEAD of the current sequence means the client outlived a
        # server restart (the sequence resets) — clamp so future events flow
        # instead of silently never matching (the frozen-UI bug).
        cur = min(cursor, QUEUE.latest_seq())
        while True:
            batch = QUEUE.events_since(slug, cur)
            for e in batch:
                cur = e["id"]
                yield f"data: {json.dumps(e, ensure_ascii=False)}\n\n"
            await asyncio.sleep(0.3)

    return StreamingResponse(gen(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache"})


# ── media (traversal-guarded) ────────────────────────────────────────────────

@app.get("/media/{slug}/{path:path}")
async def media(slug: str, path: str):
    try:
        root = (STORE.project_dir(slug) / "media").resolve()
    except KeyError:
        raise HTTPException(404, "not found")
    target = (root / path).resolve()
    # is_relative_to avoids the startswith prefix bug (media vs media_evil)
    # and Windows case pitfalls after resolve().
    if not target.is_relative_to(root) or not target.is_file():
        raise HTTPException(404, "not found")
    return FileResponse(target)
