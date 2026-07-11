"""Job handlers for the M2 planning stages.

Each handler runs on a queue worker (agents take 30-120s; the API stays
snappy and progress streams over SSE). Handlers read project state via the
store, call one agent/service, and write the result back as a NEW DRAFT
artifact version — humans approve at the gates.

LLM cost is logged as a small flat overhead per call (noise next to video);
keyframes/VO log real upper-bound estimates.
"""
from __future__ import annotations

import re
from typing import List, Optional

import requests

from .agents import breakdown as breakdown_agent
from .agents import director, intake, reference
from .animatic import build_animatic
from .audio_vo import VO_COST_PER_1K_CHARS
from .jobs import JobCtx, JobQueue
from .keyframes import KEYFRAME_COST_USD, generate_keyframes
from .shot_plan import build_shot_plan
from .themes import theme_recipe

LLM_FLAT_COST = 0.05  # flat per-agent-call ledger overhead


def _current_data(ctx: JobCtx, kind: str, approved_only: bool = False) -> Optional[dict]:
    def _read(p):
        av = p.current(kind)
        if av is None:
            return None
        if approved_only and av.status != "approved":
            return None
        return dict(av.data)
    return ctx.store.view(ctx.job.slug, _read)


def _add_draft(ctx: JobCtx, kind: str, data: dict) -> None:
    ctx.store.mutate(ctx.job.slug,
                     lambda p: p.add_version(kind, data),
                     audit=(kind, "version_added", {"by": ctx.job.kind}))


def _fetch_url_text(url: str, log) -> str:
    if not url or not url.startswith("http"):
        return ""
    try:
        r = requests.get(url, timeout=12,
                         headers={"User-Agent": "CommercialCreator/0.1"})
        txt = re.sub(r"<script.*?</script>|<style.*?</style>", " ",
                     r.text, flags=re.S | re.I)
        txt = re.sub(r"<[^>]+>", " ", txt)
        return re.sub(r"\s+", " ", txt)[:6000]
    except Exception as e:
        log(f"product URL fetch failed ({e}) — continuing without")
        return ""


def _product_ref_paths(ctx: JobCtx) -> List:
    def _read(p):
        pdir = ctx.store.project_dir(p.slug)
        return [pdir / r["path"] for r in p.refs
                if r.get("kind") == "product" and (pdir / r["path"]).exists()]
    return ctx.store.view(ctx.job.slug, _read) or []


# ── handlers ────────────────────────────────────────────────────────────────

def h_agent_brief(ctx: JobCtx, params: dict) -> dict:
    proj = ctx.store.view(ctx.job.slug, lambda p: {
        "intake": dict(p.intake), "target": p.target_length_s})
    desc = str(proj["intake"].get("description") or "")
    if not desc.strip():
        raise ValueError("intake has no description")
    ctx.log("intake agent: drafting the brief...")
    url_text = _fetch_url_text(str(proj["intake"].get("product_url") or ""), ctx.log)
    brief = intake.generate_brief(desc, product_url_text=url_text,
                                  images=_product_ref_paths(ctx),
                                  target_length_s=proj["target"], log=ctx.log)
    _add_draft(ctx, "brief", brief)
    ctx.add_cost(LLM_FLAT_COST)
    return {"kind": "brief"}


def h_agent_concepts(ctx: JobCtx, params: dict) -> dict:
    brief = _current_data(ctx, "brief", approved_only=True)
    if brief is None:
        raise ValueError("no APPROVED brief yet")
    target = ctx.store.view(ctx.job.slug, lambda p: p.target_length_s)
    ctx.log("creative director: proposing 3 concepts...")
    out = director.generate_concepts(brief, target, log=ctx.log)
    _add_draft(ctx, "script", {"concepts": out.get("concepts") or [],
                               "beats": [], "hooks": [], "concept": ""})
    ctx.add_cost(LLM_FLAT_COST)
    return {"concepts": len(out.get("concepts") or [])}


def h_agent_script(ctx: JobCtx, params: dict) -> dict:
    brief = _current_data(ctx, "brief", approved_only=True)
    cur = _current_data(ctx, "script") or {}
    concepts = cur.get("concepts") or []
    idx = int(params.get("concept_index", 0))
    if brief is None:
        raise ValueError("no APPROVED brief yet")
    if not concepts or not (0 <= idx < len(concepts)):
        raise ValueError("generate concepts first / bad concept_index")
    meta = ctx.store.view(ctx.job.slug, lambda p: {
        "target": p.target_length_s, "theme": p.theme,
        "custom": dict(p.theme_custom)})
    from .themes import theme_prompt_fragment
    ctx.log(f"creative director: writing the script for "
            f"'{concepts[idx].get('name', '?')}'...")
    out = director.generate_script(
        brief, concepts[idx], meta["target"],
        theme_fragment=theme_prompt_fragment(meta["theme"], meta["custom"]),
        log=ctx.log)
    beats = out.get("beats") or []
    pacing = director.vo_pacing_check(beats, meta["target"])
    if pacing:
        ctx.log(f"VO pacing: {len(pacing)} issue(s) — "
                + "; ".join(f"beat {i['idx']}: {i['issue']}" for i in pacing[:4]))
    _add_draft(ctx, "script", {"concepts": concepts,
                               "concept": out.get("concept") or
                               concepts[idx].get("name", ""),
                               "beats": beats,
                               "hooks": out.get("hooks") or [],
                               "vo_pacing": pacing})
    ctx.add_cost(LLM_FLAT_COST)
    return {"beats": len(beats), "pacing_issues": len(pacing)}


def h_agent_breakdown(ctx: JobCtx, params: dict) -> dict:
    script = _current_data(ctx, "script", approved_only=True)
    if script is None or not script.get("beats"):
        raise ValueError("no APPROVED script with beats yet")
    meta = ctx.store.view(ctx.job.slug, lambda p: {
        "target": p.target_length_s, "theme": p.theme,
        "custom": dict(p.theme_custom)})
    from .themes import theme_prompt_fragment
    ctx.log("breakdown agent: building the shot list...")
    out = breakdown_agent.breakdown(
        script,
        theme_fragment=theme_prompt_fragment(meta["theme"], meta["custom"]),
        log=ctx.log)
    # ── the SHOT ROOM: cinematographer + editor attack the draft in
    # parallel, the director revises (params {"adversarial": false} skips) ──
    if params.get("adversarial", True):
        from .agents.shot_room import run_shot_room
        visual_mode = ctx.store.view(ctx.job.slug, lambda p: p.visual_mode)
        out = run_shot_room(out, script, visual_mode, log=ctx.log)
        ctx.add_cost(LLM_FLAT_COST * 3)
    shots = out.get("shots") or []
    lint = breakdown_agent.lint_shots(shots, meta["target"],
                                      beats=script.get("beats") or [])
    for chip in lint:
        for issue in chip["issues"]:
            if "NO shots" in issue:
                ctx.log(f"LINT BLOCKER: {issue}")
    _add_draft(ctx, "shotlist", {"shots": shots, "groups": [],
                                 "suggestions": out.get("suggestions") or [],
                                 "critiques": out.get("critiques") or {},
                                 "changelog": out.get("changelog") or [],
                                 "lint": lint})
    ctx.add_cost(LLM_FLAT_COST)
    return {"shots": len(shots),
            "room_changes": len(out.get("changelog") or []),
            "lint_issues": sum(len(l["issues"]) for l in lint)}


def h_agent_recipe(ctx: JobCtx, params: dict) -> dict:
    brief = _current_data(ctx, "brief", approved_only=True)
    if brief is None:
        raise ValueError("no APPROVED brief yet")
    meta = ctx.store.view(ctx.job.slug, lambda p: {
        "theme": p.theme, "custom": dict(p.theme_custom)})
    from .themes import THEMES
    seed = theme_recipe(meta["theme"], meta["custom"])
    name = (THEMES.get(meta["theme"]) or {}).get("name", meta["theme"])
    ctx.log(f"reference agent: locking the style recipe ({name})...")
    out = reference.propose_recipe(brief, seed, name,
                                   images=_product_ref_paths(ctx), log=ctx.log)
    _add_draft(ctx, "style_recipe", out)
    ctx.add_cost(LLM_FLAT_COST)
    return {"kind": "style_recipe"}


def h_keyframes(ctx: JobCtx, params: dict) -> dict:
    shotlist = _current_data(ctx, "shotlist", approved_only=True)
    recipe = _current_data(ctx, "style_recipe")
    if shotlist is None:
        raise ValueError("no APPROVED shot list yet")
    if recipe is None:
        raise ValueError("no style recipe yet (run the reference agent)")
    meta = ctx.store.view(ctx.job.slug, lambda p: {
        "theme": p.theme, "custom": dict(p.theme_custom),
        "lessons": list(p.lessons)})
    only = params.get("shot_numbers") or None
    pdir = ctx.store.project_dir(ctx.job.slug)
    overrides = ctx.store.view(ctx.job.slug, lambda p: dict(p.prompt_overrides))
    from .lessons import lessons_tail, rules_for_theme
    frames, failures = generate_keyframes(
        pdir, shotlist.get("shots") or [], recipe, meta["theme"],
        meta["custom"], _product_ref_paths(ctx),
        only_numbers=[int(n) for n in only] if only else None,
        overrides=overrides,
        extra_rules=lessons_tail(meta["lessons"],
                                 rules_for_theme(pdir.parent, meta["theme"])),
        log=ctx.log, cancelled=ctx.cancelled)
    ctx.add_cost(KEYFRAME_COST_USD * len(frames))
    if frames or failures:
        # merge into the storyboard artifact (regen replaces matching shots);
        # `missing` carries per-shot failure REASONS so the UI can render
        # placeholder cards with a retry button instead of silent gaps.
        cur = _current_data(ctx, "storyboard") or {"frames": []}
        by_num = {int(f["shot_number"]): f for f in cur.get("frames") or []}
        for f in frames:
            by_num[int(f["shot_number"])] = f
        missing = {int(m["shot_number"]): m for m in cur.get("missing") or []}
        for f in frames:
            missing.pop(int(f["shot_number"]), None)
        for m in failures:
            missing[int(m["shot_number"])] = m
        _add_draft(ctx, "storyboard",
                   {"frames": [by_num[k] for k in sorted(by_num)],
                    "missing": [missing[k] for k in sorted(missing)]})
    if failures and not frames:
        raise RuntimeError(
            f"ALL {len(failures)} keyframes failed — first reason: "
            f"{failures[0]['reason']}")
    if failures:
        ctx.log(f"!! {len(failures)} of {len(frames) + len(failures)} keyframes "
                f"failed — regenerate them individually (↻ on each card)")
    return {"generated": len(frames), "failed": len(failures),
            "failures": failures}


def h_animatic(ctx: JobCtx, params: dict) -> dict:
    script = _current_data(ctx, "script", approved_only=True)
    storyboard = _current_data(ctx, "storyboard")
    shotlist = _current_data(ctx, "shotlist", approved_only=True)
    if not (script and storyboard and shotlist):
        raise ValueError("needs approved script + shot list and a storyboard")
    beats = script.get("beats") or []
    pdir = ctx.store.project_dir(ctx.job.slug)
    ctx.log("building animatic (audio-first: measure VO, stretch beats to fit)...")
    voice = ctx.store.view(ctx.job.slug, lambda p: p.voice_id)
    rel, report = build_animatic(pdir, beats, storyboard.get("frames") or [],
                                 shotlist.get("shots") or [],
                                 voice_id=voice, log=ctx.log)
    if rel is None:
        raise RuntimeError("animatic build failed (see log)")
    chars = sum(len(str(b.get("vo_line") or "")) for b in beats)
    ctx.add_cost(VO_COST_PER_1K_CHARS * chars / 1000)
    planned = round(sum(r["planned_s"] for r in report), 1)
    actual = round(sum(r["actual_s"] for r in report), 1)
    # SHOT PLAN: reconcile the locked (VO-measured) timeline back onto shots —
    # per-shot edit vs generation durations, trims, splits, and multi-shot
    # beat groupings. This is M3's compiler input.
    visual_mode = ctx.store.view(ctx.job.slug, lambda p: p.visual_mode)
    plan = build_shot_plan(shotlist.get("shots") or [], beats, report,
                           visual_mode=visual_mode)
    for n in plan["notes"]:
        ctx.log(f"shot plan: {n}")
    ctx.log(f"shot plan: edit {plan['edit_total_s']}s from "
            f"{plan['gen_total_s']}s of generation "
            f"({len(plan['rows'])} generation call(s))")
    _add_draft(ctx, "animatic", {"video": rel, "beats": len(beats),
                                 "timeline": report, "planned_s": planned,
                                 "actual_s": actual, "shot_plan": plan})
    return {"video": rel, "planned_s": planned, "actual_s": actual,
            "generations": len(plan["rows"])}


# ── M3: video generation + assembly ─────────────────────────────────────────

def compile_context(ctx: JobCtx) -> dict:
    """All the pieces compile_row needs, in one consistent read."""
    def _read(p):
        pdir = ctx.store.project_dir(p.slug)
        def cur(kind, approved=False):
            av = p.current(kind)
            if av is None or (approved and av.status != "approved"):
                return None
            return dict(av.data)
        animatic = cur("animatic")
        shotlist = cur("shotlist", approved=True)
        recipe = cur("style_recipe") or {}
        storyboard = cur("storyboard") or {}
        from .lessons import lessons_tail, rules_for_theme
        from .themes import theme_prompt_fragment
        return {
            "plan": (animatic or {}).get("shot_plan") or {},
            "beats": (cur("script", approved=True) or {}).get("beats") or [],
            "shots_by_number": {int(s.get("number", 0)): s
                                for s in (shotlist or {}).get("shots") or []},
            "recipe": recipe,
            # M6: learned rules ride the theme fragment -> every prompt
            "theme_fragment": theme_prompt_fragment(p.theme, p.theme_custom)
            + lessons_tail(list(p.lessons),
                           rules_for_theme(pdir.parent, p.theme)),
            "keyframes_by_shot": {
                int(f["shot_number"]): str(pdir / f["path"])
                for f in storyboard.get("frames") or []
                if (pdir / f["path"]).exists()},
            "product_refs": [str(pdir / r["path"]) for r in p.refs
                             if r.get("kind") == "product"
                             and (pdir / r["path"]).exists()],
            "clips": (cur("clips") or {}).get("by_key") or {},
            "overrides": dict(p.prompt_overrides),
            "pdir": pdir,
        }
    return ctx.store.view(ctx.job.slug, _read)


def _merge_clip(ctx: JobCtx, key: str, record: dict) -> None:
    """Update the single 'clips' draft in place (append a version only when
    the current one is approved) — avoids a version per generated clip."""
    def _do(p):
        cur = p.current("clips")
        if cur is None or cur.status == "approved":
            data = dict((cur.data if cur else {}) or {})
            by = dict(data.get("by_key") or {})
            by[key] = record
            p.add_version("clips", {"by_key": by})
        else:
            by = dict(cur.data.get("by_key") or {})
            by[key] = record
            cur.data["by_key"] = by
            p.mark_downstream_stale("clips")
    ctx.store.mutate(ctx.job.slug, _do, audit=("clips", "clip_added", {"key": key}))


def _extract_last_frame(clip_path, out_path) -> bool:
    import subprocess
    r = subprocess.run(["ffmpeg", "-y", "-v", "error", "-sseof", "-1",
                        "-i", str(clip_path), "-update", "1", "-q:v", "1",
                        str(out_path)], capture_output=True, text=True)
    return r.returncode == 0


def _detect_cuts(clip_path, threshold: float = 0.22) -> list:
    """Scene-change timestamps (seconds) — the composed-window validation
    gate. Failures of storyboard windows are SILENT (plausible video with
    merged/dropped shots), so we count cuts instead of trusting the output."""
    import subprocess
    r = subprocess.run(
        ["ffmpeg", "-i", str(clip_path), "-vf",
         f"select='gt(scene,{threshold})',showinfo", "-f", "null", "-"],
        capture_output=True, text=True)
    cuts = []
    for line in r.stderr.splitlines():
        if "pts_time:" in line and "showinfo" in line:
            try:
                cuts.append(round(float(
                    line.split("pts_time:")[1].split()[0]), 2))
            except (ValueError, IndexError):
                pass
    return cuts


def h_generate_video(ctx: JobCtx, params: dict) -> dict:
    """ONE shot-plan row -> one Seedance clip. ALWAYS submitted with
    needs_approval=True (user rule: no video spend without explicit approval).

    CHAIN route (M4): the clip generates i2v from the LAST RENDERED FRAME of
    the previous plan row's clip (never the original keyframe — models drift
    the input), with the Continuation Director writing the prompt from that
    frame. Assembly joins chained rows with a short crossfade."""
    import fal_client
    import requests as _rq
    from .adapters import ADAPTERS, DEFAULT_ADAPTER, generate as adapter_generate
    from .compiler import compile_row, row_key

    cc = compile_context(ctx)
    rows = cc["plan"].get("rows") or []
    idx = int(params.get("row_index", -1))
    if not (0 <= idx < len(rows)):
        raise ValueError(f"row_index {idx} out of range (plan has {len(rows)} rows)")
    tier = str(params.get("tier") or "draft")
    adapter_key = str(params.get("adapter") or DEFAULT_ADAPTER)
    row = rows[idx]
    # Clip key is fixed by the PLAN row, computed BEFORE any route demotion
    # mutates `row` (pre-flight demotions once re-keyed a window's clip to a
    # beat key that assembly could not find — 2026-07-08).
    key = row_key(row)

    # ── chain route: continuation from the previous row's rendered clip ──
    chain_frame = None
    if (not row.get("multi_shot")) and str(row.get("route")) == "chain" and idx > 0:
        prev_key = row_key(rows[idx - 1])
        prev = cc["clips"].get(prev_key)
        if prev and (cc["pdir"] / prev["path"]).exists():
            fdir = cc["pdir"] / "media" / "chain_frames"
            fdir.mkdir(parents=True, exist_ok=True)
            chain_frame = fdir / f"{prev_key}_last.png"
            if _extract_last_frame(cc["pdir"] / prev["path"], chain_frame):
                ctx.log(f"chain: extracted last frame of {prev_key}")
            else:
                chain_frame = None
        if chain_frame is None:
            ctx.log(f"chain: previous clip {prev_key} not available — "
                    f"generate it first for a true continuation; falling back "
                    f"to this shot's keyframe")

    spec = compile_row(row, cc["shots_by_number"], cc["recipe"],
                       cc["theme_fragment"], cc["keyframes_by_shot"],
                       cc["product_refs"], cc["pdir"],
                       adapter_key=adapter_key, tier=tier)
    for prob in spec["problems"]:
        ctx.log(f"compile: {prob}")

    # ── storyboard-composed window: grid sheet + optional base-clip chain ──
    if spec["route"] == "r2v_storyboard":
        from .storyboard_sheet import sheet_for
        sheet = sheet_for(spec["assets"].get("storyboard_panels") or [],
                          cc["pdir"] / "media" / "boards", row_key(row))
        if sheet is None:
            raise ValueError("storyboard window: keyframes missing — "
                             "regenerate keyframes first")
        ctx.log(f"storyboard grid: {sheet.name} "
                f"({len(spec['assets']['storyboard_panels'])} panels)")
        # PRE-FLIGHT face scan (photoreal only): the provider's likeness gate
        # rejects boards containing detectable photoreal faces, and generated
        # keyframes often sneak faces into "no-face" shots (3rd recurrence
        # 2026-07-07). A $0.02 vision check demotes the window to a plain
        # multi-shot row instead of burning a failed generation + round-trip.
        vm = ctx.store.view(ctx.job.slug, lambda p: p.visual_mode)
        if vm == "photoreal":
            try:
                from .agents.llm import call_structured
                scan = call_structured(
                    system=("You check images for HUMAN FACES. Any clearly "
                            "visible photoreal human face or facial fragment "
                            "(eyes/lips close-up, a face on a screen) in ANY "
                            "panel counts. Distant unrecognizable figures do "
                            "not."),
                    user="Does this storyboard sheet contain any detectable "
                         "photoreal human face?",
                    tool_name="report_faces",
                    tool_description="Report face presence.",
                    schema={"type": "object",
                            "properties": {"face_present": {"type": "boolean"},
                                           "where": {"type": "string"}},
                            "required": ["face_present"]},
                    images=[sheet], log=ctx.log)
                if scan.get("face_present"):
                    ctx.log(f"pre-flight: face detected in the board "
                            f"({scan.get('where', '')[:60]}) — demoting this "
                            f"window to a plain multi-shot generation")
                    row = dict(row)
                    row["route"] = "i2v"
                    spec = compile_row(row, cc["shots_by_number"],
                                       cc["recipe"], cc["theme_fragment"],
                                       cc["keyframes_by_shot"],
                                       cc["product_refs"], cc["pdir"],
                                       adapter_key=adapter_key, tier=tier)
            except Exception as e:
                ctx.log(f"pre-flight face scan skipped ({e})")
    if spec["route"] == "r2v_storyboard":
        from .storyboard_sheet import sheet_for
        sheet = sheet_for(spec["assets"].get("storyboard_panels") or [],
                          cc["pdir"] / "media" / "boards", row_key(row))
        spec["assets"]["image_paths"] = (
            [str(sheet)] + list(spec["assets"].get("identity_paths") or []))
        # EXTEND pattern (verified 2026-07-06): in stylized mode, chain from
        # the previous row's clip as @Video1 — the window inherits world +
        # motion. Photoreal skips it (clear faces in a video ref would trip
        # the likeness gate and kill the whole window).
        visual_mode = ctx.store.view(ctx.job.slug, lambda p: p.visual_mode)
        if idx > 0 and visual_mode == "stylized":
            prev = cc["clips"].get(row_key(rows[idx - 1]))
            if prev and (cc["pdir"] / prev["path"]).exists():
                spec["assets"]["video_paths"] = [str(cc["pdir"] / prev["path"])]
                spec["prompt"] = ("Continue seamlessly from @Video1 — same "
                                  "world, lighting, grade and character. "
                                  + spec["prompt"])
                spec["arguments"]["prompt"] = spec["prompt"]
                ctx.log("extend: previous clip rides as @Video1 "
                        "(world/motion continuity, 0.6x video-ref pricing)")

    if chain_frame is not None:
        from .agents.continuation import continuation_prompt
        sh = cc["shots_by_number"].get(int(row.get("shot_number", 0))) or {}
        ctx.log("continuation director: writing the take-continuation prompt...")
        cont = continuation_prompt(chain_frame, sh, log=ctx.log)
        if cont:
            spec["prompt"] = cont + " " + cc["theme_fragment"]
            spec["arguments"]["prompt"] = spec["prompt"]
        spec["assets"]["image_path"] = str(chain_frame)
        spec["assets"].pop("image_paths", None)
        spec["route"] = "chain"

    # USER PROMPT OVERRIDE (fix-a-failed-prompt path): replaces the compiled
    # prompt verbatim — wins over the chain continuation too, because a human
    # explicitly wrote it.
    override = cc["overrides"].get(f"video:{key}")
    if override:
        spec["prompt"] = override
        spec["arguments"]["prompt"] = override
        ctx.log("using USER PROMPT OVERRIDE for this row")

    # Corrective clause from the QC judge (regen-with-feedback path).
    correction = str(params.get("correction") or "").strip()
    if correction:
        spec["prompt"] += f" IMPORTANT CORRECTION: {correction}"
        spec["arguments"]["prompt"] = spec["prompt"]
        ctx.log(f"applying judge correction: {correction[:90]}")

    args = dict(spec["arguments"])
    if spec["assets"].get("image_path"):
        ctx.log("uploading start frame...")
        args["image_url"] = fal_client.upload_file(spec["assets"]["image_path"])
    if spec["assets"].get("image_paths"):
        ctx.log(f"uploading {len(spec['assets']['image_paths'])} reference(s)...")
        args["image_urls"] = [fal_client.upload_file(p)
                              for p in spec["assets"]["image_paths"]]
    if spec["assets"].get("video_paths"):
        ctx.log("uploading base clip for the extend chain...")
        args["video_urls"] = [fal_client.upload_file(p)
                              for p in spec["assets"]["video_paths"]]

    cap = ADAPTERS[spec["model_key"]]
    gen_route = "r2v" if spec["route"] == "r2v_storyboard" else spec["route"]
    try:
        result = adapter_generate(cap, gen_route, tier, args,
                                  log=ctx.log, cancelled=ctx.cancelled)
    except Exception as e:
        txt = str(e).lower()
        # Likeness gate on a storyboard window: first drop the @Video1 chain
        # (a face in the base clip), keep the board; if the BOARD itself is
        # rejected there is no automatic fix — fail with the doctrine.
        if spec["route"] == "r2v_storyboard" and "likenesses" in txt:
            if args.get("video_urls"):
                ctx.log("likeness gate hit the base-clip video ref — "
                        "retrying without the extend chain")
                args.pop("video_urls", None)
                spec["prompt"] = spec["prompt"].replace(
                    "Continue seamlessly from @Video1 — same world, lighting, "
                    "grade and character. ", "")
                args["prompt"] = spec["prompt"]
                result = adapter_generate(cap, "r2v", tier, args,
                                          log=ctx.log, cancelled=ctx.cancelled)
            else:
                raise RuntimeError(
                    "storyboard grid rejected by the likeness gate — a panel "
                    "contains a clear photoreal face. Fix: set the project's "
                    "visual mode to 'stylized', or mark those shots "
                    "face_prominent so they generate per-shot (i2v) instead."
                ) from e
        # fal's safety checker is strict about HUMAN FACES in INPUT images
        # (i2v/r2v) even though t2v happily generates people — when the input
        # image is rejected, retry once as pure t2v (prompt only; the prompt
        # already carries the recipe + identity tokens).
        elif (spec["route"] != "t2v"
                and ("may contain" in txt or "flagged" in txt
                     or "safety" in txt) and "image" in txt):
            ctx.log("fal safety checker rejected the input image — retrying "
                    "as t2v (prompt only, no start frame)")
            for k in ("image_url", "image_urls", "end_image_url"):
                args.pop(k, None)
            result = adapter_generate(cap, "t2v", tier, args,
                                      log=ctx.log, cancelled=ctx.cancelled)
            spec["route"] = "t2v"
        else:
            raise
    url = (result or {}).get("video", {}).get("url")
    if not url:
        raise RuntimeError("no video url in fal result")
    out_rel = f"media/clips/{key}_{tier}.mp4"
    out_abs = cc["pdir"] / out_rel
    out_abs.parent.mkdir(parents=True, exist_ok=True)
    out_abs.write_bytes(_rq.get(url, timeout=600).content)
    ctx.add_cost(spec["est_usd"])
    record = {
        "key": key, "row_index": idx, "tier": tier, "path": out_rel,
        "route": spec["route"], "model": spec["model_key"],
        "gen_s": spec["gen_s"], "prompt": spec["prompt"],
        "seed_out": (result or {}).get("seed"),
        "is_final": tier == "final", "accepted": False,
    }
    # ── composed-window structural gate: detected cuts >= N-1 (tolerance 1) ──
    if spec["route"] == "r2v_storyboard":
        n = len(row.get("sub_shots") or [])
        cuts = _detect_cuts(out_abs)
        record["cuts_detected"] = cuts
        record["cuts_expected"] = n - 1
        if len(cuts) >= n - 2:
            record["cut_gate"] = "pass"
            ctx.log(f"cut gate: {len(cuts)}/{n - 1} cuts detected — PASS")
        else:
            record["cut_gate"] = f"warn: only {len(cuts)}/{n - 1} cuts"
            ctx.log(f"cut gate WARNING: only {len(cuts)} of {n - 1} expected "
                    f"cuts detected — shots likely merged. Options: reroll "
                    f"(✏/↻), or lower the shot count per window")
    _merge_clip(ctx, key, record)
    ctx.log(f"clip ready: {out_rel}")
    # BUGFIX (found in the SKYSILVER-vs-DISPATCH forensics): corrective
    # regens replaced clip records and shipped UNJUDGED (null QC on the
    # final). A fixed clip re-judges automatically — LLM-cheap, no approval.
    if str(params.get("correction") or "").strip():
        from .jobs import QUEUE
        QUEUE.submit(ctx.job.slug, "judge_clip", {"key": key},
                     label=f"re-judge {key} (post-fix)",
                     cost_estimate_usd=0.05)
        ctx.log("post-fix re-judge queued")
    return {"key": key, "path": out_rel, "tier": tier}


def h_assemble(ctx: JobCtx, params: dict) -> dict:
    """Rough cut: each plan row's clip trimmed to its edit duration, uniform
    re-encode per segment, copy-concat, then the scratch VO overlaid on the
    clips' native SFX (assembly policy from the M0 seam post-mortem)."""
    from .assembly import build_rough_cut
    cc = compile_context(ctx)
    rows = cc["plan"].get("rows") or []
    if not rows:
        raise ValueError("no shot plan (build + approve the animatic first)")
    missing = []
    from .compiler import row_key
    for i, row in enumerate(rows):
        if row_key(row) not in cc["clips"]:
            missing.append(row_key(row))
    if missing:
        raise ValueError(f"missing clips for: {', '.join(missing)} — generate them first")
    rel = build_rough_cut(cc["pdir"], rows, cc["clips"], cc["beats"], log=ctx.log)
    if rel is None:
        raise RuntimeError("assembly failed (see log)")
    _add_draft(ctx, "assembly",
               {"video": rel,
                "edl": [{"key": row_key(r),
                         "edit_s": (sum(s['edit_s'] for s in r['sub_shots'])
                                    if r.get('multi_shot') else r.get('edit_s'))}
                        for r in rows]})
    return {"video": rel}


def _sample_frames(ctx: JobCtx, clip_abs, key: str, cuts=None):
    """Frames for the judge: 10/50/90% for ordinary clips; for composed
    storyboard windows, the MIDPOINT of every detected sub-shot (from the cut
    gate) so each internal shot gets judged, not just three random points."""
    import subprocess
    fdir = ctx.store.project_dir(ctx.job.slug) / "media" / "qc_frames"
    fdir.mkdir(parents=True, exist_ok=True)
    r = subprocess.run(["ffprobe", "-v", "quiet", "-show_entries",
                        "format=duration", "-of", "csv=p=0", str(clip_abs)],
                       capture_output=True, text=True)
    try:
        dur = float((r.stdout or "0").strip())
    except ValueError:
        dur = 4.0
    if cuts:
        bounds = [0.0] + [float(c) for c in cuts if 0 < float(c) < dur] + [dur]
        points = [(f"s{i:02d}", (bounds[i] + bounds[i + 1]) / 2)
                  for i in range(len(bounds) - 1)][:9]
    else:
        points = [("a", dur * 0.1), ("b", dur * 0.5), ("c", dur * 0.9)]
    frames = []
    for tag, at in points:
        out = fdir / f"{key}_{tag}.png"
        subprocess.run(["ffmpeg", "-y", "-v", "quiet", "-ss",
                        f"{at:.2f}", "-i", str(clip_abs),
                        "-frames:v", "1", "-q:v", "2", str(out)],
                       capture_output=True)
        if out.exists():
            frames.append(out)
    return frames


MAX_AUTO_REGENS = 2


def h_judge_clip(ctx: JobCtx, params: dict) -> dict:
    """Judge one clip; on failure, STAGE a corrective regen (awaiting
    approval — never auto-spends) up to MAX_AUTO_REGENS, then escalate."""
    from .agents.judge import judge_clip
    from .compiler import row_key
    from .jobs import QUEUE  # module-level singleton; queue self-submits

    cc = compile_context(ctx)
    key = str(params.get("key") or "")
    rec = cc["clips"].get(key)
    if not rec:
        raise ValueError(f"no clip {key!r}")
    if rec.get("accepted"):
        ctx.log(f"{key} is accepted/locked — skipping judge")
        return {"skipped": "accepted"}
    clip_abs = cc["pdir"] / rec["path"]
    if not clip_abs.exists():
        raise ValueError(f"clip file missing: {rec['path']}")
    rows = cc["plan"].get("rows") or []
    row = rows[int(rec.get("row_index", -1))] if 0 <= int(rec.get("row_index", -1)) < len(rows) else {}
    if row.get("multi_shot"):
        spec_shot = {"multi_shot_beat": row.get("beat_idx"),
                     "sub_shots": [cc["shots_by_number"].get(int(s["shot_number"]), {})
                                   for s in row.get("sub_shots") or []]}
    else:
        spec_shot = cc["shots_by_number"].get(int(row.get("shot_number", 0)), {})

    frames = _sample_frames(ctx, clip_abs, key,
                            cuts=rec.get("cuts_detected"))
    if len(frames) < 2:
        raise RuntimeError("could not sample frames for judging")
    refs = cc["product_refs"]
    ctx.log(f"judging {key} ({len(frames)} frames)...")
    qc = judge_clip(frames, spec_shot, cc["recipe"], rec.get("prompt") or "",
                    product_ref=refs[0] if refs else None, log=ctx.log)
    ctx.add_cost(LLM_FLAT_COST)
    regens = int(rec.get("regen_count") or 0)
    rec = {**rec, "qc": qc}
    verdict = "PASS" if qc["passed"] else "FAIL"
    ctx.log(f"{key}: {verdict} mean {qc['mean']} — {qc.get('feedback') or 'no notes'}")

    staged = None
    if not qc["passed"]:
        if regens < MAX_AUTO_REGENS and qc.get("feedback"):
            rec["regen_count"] = regens + 1
            job = QUEUE.submit(
                ctx.job.slug, "generate_video",
                {"row_index": rec["row_index"], "tier": rec.get("tier", "draft"),
                 "correction": qc["feedback"]},
                label=f"video {key} (fix {regens + 1}/{MAX_AUTO_REGENS}: "
                      f"{qc['feedback'][:40]})",
                cost_estimate_usd=float(rec.get("gen_s") or 5) * 0.2419,
                needs_approval=True)
            staged = job.id
            ctx.log(f"corrective regen staged (awaiting approval): {job.label}")
        else:
            rec["escalated"] = True
            ctx.log(f"{key} escalated — {MAX_AUTO_REGENS} auto-fixes exhausted "
                    f"or no actionable feedback; edit the shot/prompt yourself")
    _merge_clip(ctx, key, rec)
    return {"key": key, "passed": qc["passed"], "mean": qc["mean"],
            "staged_fix": staged}


def h_judge_all(ctx: JobCtx, params: dict) -> dict:
    import concurrent.futures
    cc = compile_context(ctx)
    keys = sorted(cc["clips"].keys())
    results = []
    ctx.log(f"judging {len(keys)} clip(s), 3 in parallel...")
    # store mutations + corrective-regen submits inside h_judge_clip are
    # thread-safe (single-writer store; submit lock on the queue)
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        futs = {pool.submit(h_judge_clip, ctx, {"key": k}): k for k in keys}
        for fut in concurrent.futures.as_completed(futs):
            if ctx.cancelled():
                break
            try:
                results.append(fut.result())
            except Exception as e:
                ctx.log(f"judge {futs[fut]} failed: {e}")
    passed = sum(1 for r in results if r.get("passed"))
    # ── M6 self-improvement: distill this pass's failures into durable
    # rules (project lessons + theme/global house rules) that ride every
    # FUTURE prompt. The loop that was manual for tech_blueprint lettering.
    failed_n = len(results) - passed
    lessons_new = 0
    if failed_n:
        try:
            from .lessons import (MAX_PROJECT_LESSONS, distill,
                                  merge_house_rules, rules_for_theme)
            cc2 = compile_context(ctx)
            fails = [{"key": k,
                      "feedback": (v.get("qc") or {}).get("feedback", ""),
                      "mean": (v.get("qc") or {}).get("mean")}
                     for k, v in cc2["clips"].items()
                     if v.get("qc") and not v["qc"].get("passed")]
            meta = ctx.store.view(ctx.job.slug, lambda p: {
                "theme": p.theme, "lessons": list(p.lessons)})
            pdir = ctx.store.project_dir(ctx.job.slug)
            ctx.log(f"lesson distiller: mining {len(fails)} failure(s) for "
                    f"durable rules...")
            out = distill(fails, meta["theme"], meta["lessons"],
                          rules_for_theme(pdir.parent, meta["theme"]),
                          log=ctx.log)
            new_l = [l for l in out["project_lessons"]
                     if l and l not in meta["lessons"]]
            if new_l:
                def _do(p):
                    p.lessons = (list(p.lessons) + new_l)[:MAX_PROJECT_LESSONS]
                ctx.store.mutate(ctx.job.slug, _do)
                for l in new_l:
                    ctx.log(f"lesson learned (this project): {l}")
            lessons_new = len(new_l) + merge_house_rules(
                pdir.parent, out["house_rules"], log=ctx.log)
            if lessons_new:
                ctx.add_cost(LLM_FLAT_COST)
        except Exception as e:
            ctx.log(f"lesson distillation skipped: {e}")
    return {"judged": len(results), "passed": passed,
            "failed": failed_n, "lessons_learned": lessons_new}


# ── M5: final audio mix + overlay variants ──────────────────────────────────

def h_audio_mix(ctx: JobCtx, params: dict) -> dict:
    """rough_video stem (native SFX) + music bed + measured VO, ducked."""
    from .audio_final import mix_final, timeline_duration, vo_takes_for_timeline
    from .music import MUSIC_COST_FLAT, find_uploaded_bed, generate_bed, music_prompt

    cc = compile_context(ctx)
    rows = cc["plan"].get("rows") or []
    stem = cc["pdir"] / "media" / "assembly_work" / "rough_video.mp4"
    if not rows or not stem.exists():
        raise ValueError("build the rough cut first (assemble stage)")
    dur = timeline_duration(rows)
    brief = _current_data(ctx, "brief") or {}
    meta = ctx.store.view(ctx.job.slug, lambda p: {
        "theme": p.theme, "refs": list(p.refs)})

    source = str(params.get("music_source") or "generate")
    bed = None
    bed_desc = "none"
    if source in ("generate", "auto"):
        from .themes import THEMES
        prompt = str(params.get("music_prompt") or "") or music_prompt(
            brief, (THEMES.get(meta["theme"]) or {}).get("name", meta["theme"]))
        bed = generate_bed(prompt, dur, cc["pdir"] / "media" / "audio" /
                           "music_bed_gen.mp3", log=ctx.log)
        if bed is not None:
            ctx.add_cost(MUSIC_COST_FLAT)
            bed_desc = f"generated: {prompt[:80]}"
    if bed is None and source in ("upload", "auto", "generate"):
        bed = find_uploaded_bed(cc["pdir"], meta["refs"])
        if bed is not None:
            bed_desc = f"uploaded: {bed.name}"
    takes = vo_takes_for_timeline(cc["pdir"], cc["beats"], rows)
    out = cc["pdir"] / "media" / "final_mix.mp4"
    if not mix_final(stem, bed, takes, out, dur, log=ctx.log):
        raise RuntimeError("final mix failed (see log)")
    _add_draft(ctx, "audio_mix", {
        "video": "media/final_mix.mp4", "music": bed_desc,
        "bed_path": (str(bed.relative_to(cc["pdir"])) if bed else None),
        "duration_s": round(dur, 2), "vo_takes": len(takes)})
    return {"video": "media/final_mix.mp4", "music": bed_desc}


def h_variants(ctx: JobCtx, params: dict) -> dict:
    """Render the FINAL CUT + the hook x CTA variant matrix: hook swaps are a
    VO re-mix (pennies), CTA swaps are an overlay re-render (free)."""
    from .audio_final import mix_final, timeline_duration, vo_takes_for_timeline
    from .audio_vo import tts
    from .overlay import captions_from_beats, render_overlay

    cc = compile_context(ctx)
    rows = cc["plan"].get("rows") or []
    beats = cc["beats"]
    mix = _current_data(ctx, "audio_mix")
    if not mix or not (cc["pdir"] / mix["video"]).exists():
        raise ValueError("build the final mix first (audio stage)")
    script = _current_data(ctx, "script") or {}
    brief = _current_data(ctx, "brief") or {}
    hooks = script.get("hooks") or []
    dur = timeline_duration(rows)
    stem = cc["pdir"] / "media" / "assembly_work" / "rough_video.mp4"
    bed = (cc["pdir"] / mix["bed_path"]) if mix.get("bed_path") else None

    sel = next((i for i, h in enumerate(hooks) if h.get("selected")), 0)
    hook_indices = [int(i) for i in (params.get("hook_indices") or [sel])]
    ctas = [str(c) for c in (params.get("ctas") or []) if str(c).strip()] \
        or [str(brief.get("cta") or "Learn more")]
    hook_beat_idx = next((int(b.get("idx", 0)) for b in beats
                          if b.get("kind") == "hook"), None)
    # presentation: intake setting wins; "auto" defers to the brief agent's
    # brand-based recommendation; final fallback is balanced.
    presentation = ctx.store.view(ctx.job.slug, lambda p: p.presentation)
    if presentation == "auto":
        presentation = str(brief.get("presentation") or "balanced")
    ctx.log(f"presentation: {presentation} — "
            + {"cinematic": "no lower thirds, film-title end card",
               "balanced": "lower thirds on demo/proof beats",
               "informational": "lower thirds on every labeled beat"
               }.get(presentation, presentation))
    captions = captions_from_beats(beats, rows, presentation)
    product = str(((brief.get("product_truth") or {}).get("what")
                   or "")).split(",")[0][:60]
    headline = str(params.get("headline") or brief.get("value_prop")
                   or product or "The better way")

    items = []
    vdir = cc["pdir"] / "media" / "variants"
    vdir.mkdir(parents=True, exist_ok=True)
    slug = ctx.job.slug
    for hi in hook_indices:
        # hook VO swap -> re-mix (reuses the bed; skip when hi is the base hook)
        if hi == sel or hi >= len(hooks):
            mix_video = cc["pdir"] / mix["video"]
        else:
            line = str(hooks[hi].get("opening_line") or "")
            hv = cc["pdir"] / "media" / "audio" / f"hook_{hi}.mp3"
            from .audio_vo import DEFAULT_VOICE, TONE_TAGS
            pvoice = ctx.store.view(ctx.job.slug, lambda p: p.voice_id)
            if tts(line, hv, voice_id=pvoice or DEFAULT_VOICE,
                   tone_tag=TONE_TAGS.get("hook", ""),
                   log=ctx.log) is None:
                ctx.log(f"hook {hi}: VO failed — skipping variant")
                continue
            ctx.add_cost(0.02)
            override = ({hook_beat_idx: hv} if hook_beat_idx is not None else None)
            takes = vo_takes_for_timeline(cc["pdir"], beats, rows, override)
            mix_video = vdir / f"mix_h{hi}.mp4"
            if not mix_final(stem, bed, takes, mix_video, dur, log=ctx.log):
                ctx.log(f"hook {hi}: mix failed — skipping")
                continue
        for cta in ctas:
            if ctx.cancelled():
                break
            safe = "".join(c for c in cta.lower() if c.isalnum() or c == " ")
            safe = "-".join(safe.split())[:24] or "cta"
            is_base = (hi == sel and cta == ctas[0])
            out_rel = ("media/final_cut.mp4" if is_base
                       else f"media/variants/h{hi}_{safe}.mp4")
            from .themes import overlay_palette
            theme_key = ctx.store.view(ctx.job.slug, lambda p: p.theme)
            pal = overlay_palette(theme_key)
            ok = render_overlay(
                cc["pdir"], slug, mix_video, dur, captions,
                {"headline": headline, "cta": cta, "sub": product,
                 "minimal": presentation == "cinematic",
                 "bg": pal["bg"], "accent": pal["accent"], "ink": pal["ink"]},
                cc["pdir"] / out_rel, palette=pal, log=ctx.log)
            if ok:
                items.append({"video": out_rel, "hook_index": hi,
                              "hook": (hooks[hi].get("opening_line", "")[:60]
                                       if hi < len(hooks) else "base"),
                              "cta": cta, "is_base": is_base})
    if not items:
        raise RuntimeError("no variants rendered (see log)")
    _add_draft(ctx, "variants", {"items": items, "headline": headline})
    return {"rendered": len(items)}


def h_publish(ctx: JobCtx, params: dict) -> dict:
    """Publishing kit: thumbnail variants (distinct-promise captions, house
    design rules) + YouTube title/description from the FINAL CUT."""
    from .publishing import build_kit
    from .themes import overlay_palette
    cc = compile_context(ctx)
    final = cc["pdir"] / "media" / "final_cut.mp4"
    if not final.exists():
        raise ValueError("no final_cut.mp4 yet — render variants first")
    brief = _current_data(ctx, "brief") or {}
    meta = ctx.store.view(ctx.job.slug, lambda p: {"theme": p.theme,
                                                   "name": p.name})
    kit = build_kit(final, cc["pdir"] / "media" / "thumb_work",
                    cc["pdir"] / "media" / "thumbs",
                    overlay_palette(meta["theme"]), meta["name"], brief,
                    badge=str(params.get("badge") or ""), log=ctx.log)
    if kit is None:
        raise RuntimeError("could not sample frames from the final cut")
    ctx.add_cost(LLM_FLAT_COST)
    _add_draft(ctx, "publish", kit)
    return {"thumbnails": len(kit["thumbnails"]),
            "title": kit["youtube_title"][:80]}


JOB_KINDS = {
    "publish": (h_publish, LLM_FLAT_COST),
    "agent_brief": (h_agent_brief, LLM_FLAT_COST),
    "agent_concepts": (h_agent_concepts, LLM_FLAT_COST),
    "agent_script": (h_agent_script, LLM_FLAT_COST),
    "agent_breakdown": (h_agent_breakdown, LLM_FLAT_COST),
    "agent_recipe": (h_agent_recipe, LLM_FLAT_COST),
    "keyframes": (h_keyframes, None),   # estimate computed per submit
    "animatic": (h_animatic, 0.10),
    "generate_video": (h_generate_video, None),  # per-row estimate; ALWAYS needs approval
    "assemble": (h_assemble, 0.0),
    "judge_clip": (h_judge_clip, LLM_FLAT_COST),
    "judge_all": (h_judge_all, None),
    "audio_mix": (h_audio_mix, 0.55),
    "variants": (h_variants, 0.10),
}


def register(queue: JobQueue) -> None:
    for kind, (fn, _est) in JOB_KINDS.items():
        queue.register(kind, fn)
