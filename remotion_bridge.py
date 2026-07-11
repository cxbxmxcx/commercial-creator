"""
Remotion Bridge
===============
Pure-Python (stdlib only) owner of ALL Node/Remotion interaction.

The Streamlit app calls into this module; nothing else in the codebase should
shell out to node/npm/npx directly. Everything here is deterministic and
idempotent so it can be re-run safely (Google Drive likes to lock files, so we
retry copies).

Key facts (see the LOCKED CONTRACT):
  - props.json passed to Remotion IS the resolved ScenePlan object ({meta,
    segments}) verbatim. It is ALWAYS written to a file and passed as
    --props=./props.json. We NEVER pass inline --props JSON.
  - Render command (validated):
        npx remotion render src/index.ts ScenePlanVideo <out> --props=./props.json
  - OPAQUE: default H.264 .mp4; meta.background = a solid hex color.
  - ALPHA: meta.background = None; flags --codec=prores --prores-profile=4444
    --image-format=png; output .mov.
  - Progress lines look like "Rendered 5/180" (frames) and "Encoded 65/180".
"""

import json
import os
import re
import shutil
import subprocess
import threading
import time
from copy import deepcopy
from pathlib import Path

# =============================================================================
# PATHS / CONSTANTS
# =============================================================================

# Repo root = directory containing this file.
_REPO_ROOT = Path(__file__).resolve().parent

# The Remotion template that gets copied into each project's render dir.
TEMPLATE_DIR = _REPO_ROOT / "remotion_template"

# Where to do the actual render work.
#   'off_drive' -> ONE shared install under OFF_DRIVE_BASE/_shared, reused by every
#                  project (DEFAULT). npm install onto Google Drive fails with
#                  EPERM/EBADF because Drive File Stream locks files mid-install, so
#                  node_modules MUST live off Drive.
#   'project'   -> per-project under <project_dir>/remotion (on Drive; will fail to
#                  npm install if the project lives on Google Drive).
# ── ONE-LINE SWITCH (both env-overridable for portability) ──────────────────
REMOTION_WORK_MODE = os.getenv("REMOTION_WORK_MODE", "off_drive")
OFF_DRIVE_BASE = os.getenv("REMOTION_BUILD_DIR", "C:/remotion-build/projects")

# Files we never copy out of the template (they are build artifacts / per-render).
_COPY_IGNORE = shutil.ignore_patterns("node_modules", "out", ".remotion", "props.json")

# Image extensions we stage into public/images/ for staticFile('images/..').
_IMAGE_EXTS = (".png", ".jpg", ".jpeg")

# Video extensions we stage into public/videos/ for staticFile('videos/..').
_VIDEO_EXTS = (".mp4", ".mov", ".webm")

# Composition id and entry point inside the Remotion project.
_COMPOSITION_ID = "ScenePlanVideo"
_ENTRY = "src/index.ts"

# Regexes for streaming progress.
_RE_RENDERED = re.compile(r"Rendered\s+(\d+)\s*/\s*(\d+)")
_RE_ENCODED = re.compile(r"Encoded\s+(\d+)\s*/\s*(\d+)")


# =============================================================================
# NODE RESOLUTION
# =============================================================================

def _node_dir():
    """Return the portable node dir (%LOCALAPPDATA%/nodejs) if it exists, else None."""
    local = os.environ.get("LOCALAPPDATA")
    if local:
        cand = Path(local) / "nodejs"
        if cand.is_dir():
            return cand
    return None


def _node_exe():
    """Path to node executable: portable node first, else fall back to PATH ('node')."""
    nd = _node_dir()
    if nd:
        for name in ("node.exe", "node"):
            p = nd / name
            if p.exists():
                return str(p)
    found = shutil.which("node")
    return found or "node"


def _npx():
    """Path to the npx launcher: portable npx.cmd first, else fall back to PATH ('npx')."""
    nd = _node_dir()
    if nd:
        for name in ("npx.cmd", "npx"):
            p = nd / name
            if p.exists():
                return str(p)
    found = shutil.which("npx")
    return found or "npx"


def _npm():
    """Path to the npm launcher: portable npm.cmd first, else fall back to PATH ('npm')."""
    nd = _node_dir()
    if nd:
        for name in ("npm.cmd", "npm"):
            p = nd / name
            if p.exists():
                return str(p)
    found = shutil.which("npm")
    return found or "npm"


def _env_with_node():
    """A copy of os.environ with the portable node dir prepended to PATH."""
    env = dict(os.environ)
    nd = _node_dir()
    if nd:
        env["PATH"] = str(nd) + os.pathsep + env.get("PATH", "")
    return env


# =============================================================================
# WORK DIR RESOLUTION
# =============================================================================

def get_remotion_dir(project_dir, slug):
    """
    Resolve the Remotion working directory for a project.

    REMOTION_WORK_MODE == 'project'   -> <project_dir>/remotion
    REMOTION_WORK_MODE == 'off_drive' -> <OFF_DRIVE_BASE>/<slug>
    """
    if REMOTION_WORK_MODE == "off_drive":
        # ONE shared Remotion install off Google Drive, reused by ALL projects:
        # node_modules + the downloaded headless Chrome live here once. props.json is
        # rewritten per render and the final video goes to the caller's out_path
        # (which may live in the project dir on Drive — a single MP4 syncs fine).
        return Path(OFF_DRIVE_BASE) / "_shared"
    return Path(project_dir) / "remotion"


# =============================================================================
# NODE CHECK
# =============================================================================

def check_node():
    """
    Check that node is available and runnable.

    Returns (ok: bool, msg: str). On failure msg contains actionable guidance.
    """
    node = _node_exe()
    try:
        proc = subprocess.run(
            [node, "--version"],
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
            env=_env_with_node(),
            shell=False,
            timeout=30,
        )
    except FileNotFoundError:
        return (
            False,
            "Node.js was not found. Install the portable Node build into "
            "%LOCALAPPDATA%/nodejs (so node.exe and npx.cmd live there), or put "
            "node on your PATH, then restart the app.",
        )
    except Exception as exc:  # pragma: no cover - defensive
        return (
            False,
            f"Could not run node ({node}): {exc}. Install portable Node into "
            "%LOCALAPPDATA%/nodejs or add node to PATH.",
        )

    out = (proc.stdout or "").strip()
    if proc.returncode == 0 and out:
        return (True, f"Node {out} ({node})")
    return (
        False,
        f"node --version failed (exit {proc.returncode}): {out or '<no output>'}. "
        "Reinstall portable Node into %LOCALAPPDATA%/nodejs or fix your PATH.",
    )


# =============================================================================
# PROJECT SETUP
# =============================================================================

def _copytree_retry(src, dst, progress_callback=None, attempts=3):
    """
    copytree(src -> dst) ignoring build artifacts, retrying on locked files.

    Google Drive's sync client likes to hold transient locks, which surface as
    PermissionError / OSError mid-copy. Retry the whole copy a few times.
    """
    log = progress_callback or (lambda m: None)
    src = Path(src)
    dst = Path(dst)
    last_exc = None
    for attempt in range(1, attempts + 1):
        try:
            shutil.copytree(
                str(src),
                str(dst),
                ignore=_COPY_IGNORE,
                dirs_exist_ok=True,
            )
            return
        except (PermissionError, OSError) as exc:
            last_exc = exc
            log(f"[remotion] copy attempt {attempt}/{attempts} hit a locked "
                f"file ({exc}); retrying...")
            time.sleep(1.5 * attempt)
    # Exhausted retries.
    raise last_exc


def _copyfile_retry(src, dst, progress_callback=None, attempts=3):
    """
    copyfile(src -> dst), retrying on locked files.

    Same rationale as _copytree_retry: Google Drive's sync client holds
    transient locks that surface as PermissionError / OSError. Retry a few
    times before giving up. Raises the last exception on exhaustion.
    """
    log = progress_callback or (lambda m: None)
    src = Path(src)
    dst = Path(dst)
    last_exc = None
    for attempt in range(1, attempts + 1):
        try:
            shutil.copyfile(str(src), str(dst))
            return
        except (PermissionError, OSError) as exc:
            last_exc = exc
            log(f"[remotion] copy attempt {attempt}/{attempts} hit a locked "
                f"file ({src.name}: {exc}); retrying...")
            time.sleep(1.5 * attempt)
    raise last_exc


def _stage_public_assets(remotion_dir, plan, audio_path=None, images_dir=None,
                         videos_dir=None, progress_callback=None):
    """
    Stage AUDIO + IMAGES + VIDEOS into <remotion_dir>/public/ so Remotion's
    staticFile() can resolve them, mutating ``plan`` in place to record the
    staged audio.

    This is a pure staging helper (no Node / no render) so it can be unit-tested
    on its own. ``plan`` should be the deep-copied plan you are about to write to
    props.json (we set plan['meta']['audio_src'] BEFORE that write).

    Args:
        remotion_dir: the Remotion working directory (its public/ is the target).
        plan: the resolved scene plan dict; mutated in place when audio is staged.
        audio_path: optional path to the project's audio file. If it exists it is
            copied to public/<basename> and plan['meta']['audio_src'] = basename.
            If None / missing, audio_src is left untouched (whatever the plan had).
        images_dir: optional dir of source images. If it exists, every
            *.png/*.jpg/*.jpeg under it is copied into public/images/ so that
            staticFile('images/<name>') resolves.
        videos_dir: optional dir of source videos. If it exists, every
            *.mp4/*.mov/*.webm under it is copied into public/videos/ so that
            staticFile('videos/<name>') resolves.
        progress_callback: optional callable(str) for logging.

    Returns:
        the (possibly mutated) plan.
    """
    log = progress_callback or (lambda m: None)
    remotion_dir = Path(remotion_dir)

    # Ensure public/ exists (always, regardless of which assets were given).
    public_dir = remotion_dir / "public"
    public_dir.mkdir(parents=True, exist_ok=True)

    # ── AUDIO ────────────────────────────────────────────────────────────────
    if audio_path:
        audio_path = Path(audio_path)
        if audio_path.exists():
            basename = audio_path.name
            dst = public_dir / basename
            _copyfile_retry(audio_path, dst, progress_callback=progress_callback)
            plan.setdefault("meta", {})
            plan["meta"]["audio_src"] = basename
            log(f"[remotion] staged audio -> public/{basename}")
        else:
            log(f"[remotion] audio_path not found, skipping: {audio_path}")

    # ── IMAGES ───────────────────────────────────────────────────────────────
    if images_dir:
        images_dir = Path(images_dir)
        if images_dir.is_dir():
            dst_dir = public_dir / "images"
            dst_dir.mkdir(parents=True, exist_ok=True)
            staged = 0
            for src in sorted(images_dir.iterdir()):
                if not src.is_file():
                    continue
                if src.suffix.lower() not in _IMAGE_EXTS:
                    continue
                try:
                    _copyfile_retry(src, dst_dir / src.name,
                                    progress_callback=progress_callback)
                    staged += 1
                except (PermissionError, OSError) as exc:
                    # Be resilient: one locked image shouldn't kill the render.
                    log(f"[remotion] could not stage image {src.name} "
                        f"after retries ({exc}); skipping")
            log(f"[remotion] staged {staged} image(s) -> public/images/")
        else:
            log(f"[remotion] images_dir not found, skipping: {images_dir}")

    # ── VIDEOS ───────────────────────────────────────────────────────────────
    if videos_dir:
        videos_dir = Path(videos_dir)
        if videos_dir.is_dir():
            dst_dir = public_dir / "videos"
            dst_dir.mkdir(parents=True, exist_ok=True)
            staged = 0
            for src in sorted(videos_dir.iterdir()):
                if not src.is_file():
                    continue
                if src.suffix.lower() not in _VIDEO_EXTS:
                    continue
                try:
                    _copyfile_retry(src, dst_dir / src.name,
                                    progress_callback=progress_callback)
                    staged += 1
                except (PermissionError, OSError) as exc:
                    # Be resilient: one locked video shouldn't kill the render.
                    log(f"[remotion] could not stage video {src.name} "
                        f"after retries ({exc}); skipping")
            log(f"[remotion] staged {staged} video(s) -> public/videos/")
        else:
            log(f"[remotion] videos_dir not found, skipping: {videos_dir}")

    return plan


def ensure_remotion_project(remotion_dir, progress_callback=None):
    """
    Make sure <remotion_dir> is a ready-to-render Remotion project.

    Idempotent: if node_modules already exists we assume the project is set up
    and do nothing. Otherwise we copy the template (sans build artifacts) and
    run `npm install`.

    Returns remotion_dir (Path).
    """
    log = progress_callback or (lambda m: None)
    remotion_dir = Path(remotion_dir)
    remotion_dir.mkdir(parents=True, exist_ok=True)

    # Always sync the lightweight template sources (src/, package.json, configs) so
    # edits to remotion_template/ propagate even into a shared/reused work dir. This
    # never copies node_modules/out (see _COPY_IGNORE) so it stays cheap.
    log(f"[remotion] syncing template sources -> {remotion_dir}")
    _copytree_retry(TEMPLATE_DIR, remotion_dir, progress_callback=progress_callback)

    node_modules = remotion_dir / "node_modules"
    if node_modules.is_dir():
        log(f"[remotion] project ready at {remotion_dir}")
        return remotion_dir

    log(f"[remotion] first-time setup at {remotion_dir} — installing dependencies "
        f"(downloads headless Chrome; can take a few minutes)...")

    # npm install.
    log("[remotion] running npm install (this can take a minute)...")
    npm = _npm()
    proc = subprocess.run(
        [npm, "install"],
        cwd=str(remotion_dir),
        env=_env_with_node(),
        shell=(os.name == "nt"),
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    if proc.returncode != 0:
        tail = "\n".join((proc.stdout or "").splitlines()[-30:])
        raise RuntimeError(f"npm install failed (exit {proc.returncode}):\n{tail}")

    log("[remotion] npm install complete")
    return remotion_dir


# =============================================================================
# RENDER
# =============================================================================

def render_scene_plan(
    project_dir,
    slug,
    scene_plan,
    out_path,
    mode="opaque",
    progress_callback=None,
    audio_path=None,
    images_dir=None,
    videos_dir=None,
):
    """
    Render a resolved scene_plan to a video file via Remotion.

    Args:
        project_dir: the project's directory (used in 'project' work mode).
        slug: project slug (used in 'off_drive' work mode and for the work dir).
        scene_plan: the resolved ScenePlan dict ({meta, segments}) verbatim.
        out_path: desired output path. For mode=='alpha' the suffix is forced to .mov.
        mode: 'opaque' (default H.264 .mp4) or 'alpha' (ProRes 4444 .mov, transparent bg).
        progress_callback: optional callable(str). Receives 'PROGRESS:render:NN'
            lines plus tailed render output.
        audio_path: optional path to the project's audio file. If given and it
            exists, it is staged into <remotion_dir>/public/<basename> and
            plan['meta']['audio_src'] is set to that basename (on the deep-copied
            plan, before props.json is written). Default None => unchanged.
        images_dir: optional dir of source images. If given and it exists, every
            *.png/*.jpg/*.jpeg is staged into <remotion_dir>/public/images/ so
            staticFile('images/..') resolves. Default None => no image staging.
        videos_dir: optional dir of source videos. If given and it exists, every
            *.mp4/*.mov/*.webm is staged into <remotion_dir>/public/videos/ so
            staticFile('videos/..') resolves. Default None => no video staging.

    Returns:
        (success: bool, error: str, output_path: str | None)
    """
    log = progress_callback or (lambda m: None)

    try:
        remotion_dir = get_remotion_dir(project_dir, slug)
        ensure_remotion_project(remotion_dir, progress_callback=progress_callback)
    except Exception as exc:
        return (False, f"Project setup failed: {exc}", None)

    remotion_dir = Path(remotion_dir)

    # Deep-copy so we never mutate the caller's scene_plan.
    plan = deepcopy(scene_plan)
    plan.setdefault("meta", {})

    out_path = Path(out_path)

    # Build the codec/format flags and finalize the output path per mode.
    extra_flags = []
    if mode == "alpha":
        # Transparent background -> ProRes 4444 .mov.
        plan["meta"]["background"] = None
        out_path = out_path.with_suffix(".mov")
        extra_flags = ["--codec", "prores", "--prores-profile", "4444", "--image-format", "png"]
    # else: opaque -> default H.264 .mp4 (whatever suffix the caller gave).

    out_path.parent.mkdir(parents=True, exist_ok=True)

    # Render to a LOCAL staging file first, then copy to out_path. Remotion streams
    # frames into the output container incrementally; a streaming write to a Google
    # Drive (File Stream) path stalls/deadlocks the render (idle CPU, never finishes),
    # so we always render into the off-Drive work dir and copy the finished file out.
    stage_dir = remotion_dir / "out"
    stage_dir.mkdir(parents=True, exist_ok=True)
    stage_path = stage_dir / out_path.name
    try:
        if stage_path.exists():
            stage_path.unlink()
    except OSError:
        pass

    # Stage AUDIO + IMAGES into <remotion_dir>/public/ so staticFile() resolves
    # them. This mutates the deep-copied `plan` (sets meta.audio_src) BEFORE we
    # write props.json below. Audio is staged in alpha mode too (harmless). When
    # the asset-dir params default to None this is a near no-op (ensures public/).
    try:
        _stage_public_assets(
            remotion_dir, plan,
            audio_path=audio_path,
            images_dir=images_dir,
            videos_dir=videos_dir,
            progress_callback=progress_callback,
        )
    except Exception as exc:
        return (False, f"Failed to stage public assets: {exc}", None)

    # Write props.json (the resolved scene plan) — ALWAYS to a file, NEVER inline.
    props_path = remotion_dir / "props.json"
    try:
        with open(props_path, "w", encoding="utf-8") as fh:
            json.dump(plan, fh, ensure_ascii=False, indent=2)
    except Exception as exc:
        return (False, f"Failed to write props.json: {exc}", None)

    # Build argv. props is referenced relative to cwd (remotion_dir).
    argv = [
        _npx(), "remotion", "render", _ENTRY, _COMPOSITION_ID,
        str(stage_path), "--props=./props.json",
    ] + extra_flags

    log(f"[remotion] rendering ({mode}) -> {out_path}")
    log("[remotion] " + " ".join(argv))

    # Wall-clock watchdog: streaming the render gives no built-in timeout, so a hung
    # headless Chrome would block forever. Budget generously by duration (a backstop
    # for a STUCK render, not a tight bound on a normal one): ~0.75s/frame + 10 min,
    # clamped to [15 min, 2 h]. A Timer kills the process if it overruns.
    _meta = plan.get("meta", {}) or {}
    _total_frames = int(round((_meta.get("total_duration_sec", 0) or 0) * (_meta.get("fps", 30) or 30)))
    timeout_sec = max(900, min(7200, int(_total_frames * 0.75) + 600))

    try:
        proc = subprocess.Popen(
            argv,
            cwd=str(remotion_dir),
            env=_env_with_node(),
            shell=(os.name == "nt"),
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
            bufsize=1,
        )
    except Exception as exc:
        return (False, f"Failed to launch render: {exc}", None)

    _timed_out = {"v": False}

    def _kill_on_timeout():
        _timed_out["v"] = True
        try:
            proc.kill()
        except Exception:
            pass
        log(f"[remotion] render exceeded {timeout_sec}s — killed (likely a hung render).")

    _watchdog = threading.Timer(timeout_sec, _kill_on_timeout)
    _watchdog.daemon = True
    _watchdog.start()

    # Stream output, parsing progress and tailing everything else.
    tail = []
    try:
        for raw in proc.stdout:
            line = raw.rstrip("\r\n")
            if not line:
                continue
            tail.append(line)
            if len(tail) > 200:
                del tail[: len(tail) - 200]

            m_enc = _RE_ENCODED.search(line)
            m_ren = _RE_RENDERED.search(line)
            if m_enc:
                done, total = int(m_enc.group(1)), int(m_enc.group(2))
                pct = (done / total) if total else 0.0
                overall = 80 + pct * 20  # encode = last 20%
                log(f"PROGRESS:render:{int(round(overall))}")
            elif m_ren:
                done, total = int(m_ren.group(1)), int(m_ren.group(2))
                pct = (done / total) if total else 0.0
                overall = pct * 80  # frame render = first 80%
                log(f"PROGRESS:render:{int(round(overall))}")
            else:
                log(line)
    finally:
        proc.wait()
        _watchdog.cancel()

    if _timed_out["v"]:
        return (
            False,
            f"Render timed out after {timeout_sec}s and was killed (likely a hung "
            f"headless Chrome). Re-try, or shorten/simplify the video.",
            None,
        )

    if proc.returncode == 0 and stage_path.exists():
        log("PROGRESS:render:100")
        # Copy the finished file from local staging to out_path (may be on Drive). A
        # single completed-file copy to Google Drive is fine; only streaming writes
        # stall. Retry on transient Drive locks.
        if Path(stage_path) != out_path:
            for attempt in range(1, 4):
                try:
                    shutil.copyfile(str(stage_path), str(out_path))
                    break
                except (PermissionError, OSError) as exc:
                    if attempt == 3:
                        return (False,
                                f"Render succeeded but copying to {out_path} failed "
                                f"(Drive lock?): {exc}", str(stage_path))
                    log(f"[remotion] copy attempt {attempt}/3 failed ({exc}); retrying...")
                    time.sleep(1.5 * attempt)
        log(f"[remotion] render complete -> {out_path}")
        return (True, "", str(out_path))

    err_tail = "\n".join(tail[-30:]) if tail else "<no output captured>"
    if proc.returncode == 0 and not stage_path.exists():
        return (
            False,
            f"Render exited 0 but output file is missing ({stage_path}).\n{err_tail}",
            None,
        )
    return (
        False,
        f"Render failed (exit {proc.returncode}):\n{err_tail}",
        None,
    )


def render_section_clips(
    project_dir,
    slug,
    scene_plan,
    ranges,
    out_dir,
    progress_callback=None,
    audio_path=None,
    images_dir=None,
    videos_dir=None,
):
    """
    Render one or more SECTION clips — frame sub-ranges of the full ScenePlanVideo
    composition — WITHOUT rendering the whole video.

    Each range is rendered with Remotion's ``--frames=START-END``, so only those
    frames are produced; the original audio is muxed in and aligned to the range,
    yielding a standalone, audio-synced clip per section (opaque H.264 .mp4). The
    Remotion sources, public assets, and props.json are staged ONCE and reused for
    every range.

    Args:
        project_dir, slug: locate / create the (shared) Remotion work dir.
        scene_plan: the resolved ScenePlan dict ({meta, segments}) verbatim.
        ranges: list of {label, from_frame, to_frame} (inclusive frame indices).
        out_dir: directory the finished clips are copied into (<label>.mp4).
        progress_callback: optional callable(str).
        audio_path / images_dir / videos_dir: staged into public/ (same as
            render_scene_plan) so audio + image/video shots resolve.

    Returns:
        list of {label, ok, path, error} — one per input range, in order.
    """
    log = progress_callback or (lambda m: None)
    ranges = list(ranges or [])

    def _fail_all(msg):
        return [
            {"label": r.get("label") or f"section_{i}", "ok": False, "path": None, "error": msg}
            for i, r in enumerate(ranges)
        ]

    try:
        remotion_dir = get_remotion_dir(project_dir, slug)
        ensure_remotion_project(remotion_dir, progress_callback=progress_callback)
    except Exception as exc:
        return _fail_all(f"Project setup failed: {exc}")

    remotion_dir = Path(remotion_dir)
    plan = deepcopy(scene_plan)
    plan.setdefault("meta", {})

    # Stage audio + images + videos into public/ (mutates plan.meta.audio_src).
    try:
        _stage_public_assets(
            remotion_dir, plan,
            audio_path=audio_path, images_dir=images_dir, videos_dir=videos_dir,
            progress_callback=progress_callback,
        )
    except Exception as exc:
        return _fail_all(f"Failed to stage public assets: {exc}")

    # Write props.json (the full resolved plan) ONCE.
    props_path = remotion_dir / "props.json"
    try:
        with open(props_path, "w", encoding="utf-8") as fh:
            json.dump(plan, fh, ensure_ascii=False, indent=2)
    except Exception as exc:
        return _fail_all(f"Failed to write props.json: {exc}")

    stage_dir = remotion_dir / "out"
    stage_dir.mkdir(parents=True, exist_ok=True)

    meta = plan.get("meta", {})
    fps = meta.get("fps", 30) or 30
    total_frames = int(round((meta.get("total_duration_sec", 0) or 0) * fps)) or None

    results = []
    for i, r in enumerate(ranges):
        label = str(r.get("label") or f"section_{i}")
        f0 = max(0, int(r.get("from_frame", 0)))
        f1 = int(r.get("to_frame", f0))
        if total_frames:
            f1 = min(f1, total_frames - 1)
        if f1 < f0:
            f1 = f0

        stage_path = stage_dir / f"{label}.mp4"
        try:
            if stage_path.exists():
                stage_path.unlink()
        except OSError:
            pass

        argv = [
            _npx(), "remotion", "render", _ENTRY, _COMPOSITION_ID,
            str(stage_path), "--props=./props.json", f"--frames={f0}-{f1}",
        ]
        log(f"[remotion] section '{label}': frames {f0}-{f1}")
        try:
            proc = subprocess.run(
                argv, cwd=str(remotion_dir), env=_env_with_node(),
                shell=(os.name == "nt"), stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT, text=True, encoding="utf-8",
                errors="replace", timeout=900,
            )
        except Exception as exc:
            results.append({"label": label, "ok": False, "path": None, "error": str(exc)})
            continue

        if proc.returncode == 0 and stage_path.exists():
            final = Path(out_dir) / f"{label}.mp4"
            final.parent.mkdir(parents=True, exist_ok=True)
            copied = None
            for attempt in range(1, 4):
                try:
                    shutil.copyfile(str(stage_path), str(final))
                    copied = final
                    break
                except (PermissionError, OSError) as exc:
                    if attempt == 3:
                        # Fall back to the off-drive staged file if the Drive copy keeps failing.
                        copied = stage_path
                        log(f"[remotion] section '{label}': copy to {final} failed ({exc}); "
                            f"using staged file.")
                        break
                    time.sleep(1.0 * attempt)
            results.append({"label": label, "ok": True, "path": str(copied), "error": ""})
            log(f"[remotion] section '{label}' -> {copied}")
        else:
            tail = "\n".join((proc.stdout or "").splitlines()[-15:]) or "<no output>"
            results.append({"label": label, "ok": False, "path": None, "error": tail})

    return results
