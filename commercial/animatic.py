"""Animatic builder: approved keyframes on a timeline at beat durations, with
per-beat scratch VO (research §7 — the animatic IS the edit plan; Seedance
durations get set from it).

AUDIO-FIRST TIMING (research §10: lay VO down first, cut visuals to it):
every VO take is MEASURED with ffprobe, and any beat whose planned window is
shorter than its spoken line is STRETCHED to fit (VO duration + a breathing
pause) — so takes can never overlap by construction. The per-beat
planned-vs-actual drift is returned as a timeline report: that drift is the
animatic doing its job, telling you which beats' VO lines need shortening
(or which windows need widening) before video dollars are spent.

ffmpeg-only. Frames scale/pad to 1280x720@24.
"""
from __future__ import annotations

import subprocess
from pathlib import Path
from typing import Callable, Dict, List, Optional, Tuple

from .audio_vo import tts

W, H, FPS = 1280, 720, 24
VO_PAUSE_S = 0.35  # breathing room after each spoken line


def _media_duration_s(path: Path) -> float:
    """Actual duration of an audio/video file via ffprobe (0.0 on failure)."""
    r = subprocess.run(
        ["ffprobe", "-v", "quiet", "-show_entries", "format=duration",
         "-of", "csv=p=0", str(path)], capture_output=True, text=True)
    try:
        return float((r.stdout or "0").strip())
    except ValueError:
        return 0.0


def build_animatic(project_dir: Path, beats: List[dict], frames: List[dict],
                   shots: List[dict], voice_id: str = "",
                   log: Callable[[str], None] = lambda m: None
                   ) -> Tuple[Optional[str], List[dict]]:
    """Returns (project-relative output path or None, timeline report).
    Report rows: {idx, kind, planned_s, vo_s, actual_s, stretched}."""
    media = project_dir / "media"
    work = media / "animatic_work"
    work.mkdir(parents=True, exist_ok=True)
    out_rel = "media/animatic.mp4"
    out_abs = project_dir / out_rel

    # beat -> representative keyframe (its first shot's frame; fallback: any)
    frame_by_shot: Dict[int, Path] = {
        int(f["shot_number"]): project_dir / f["path"]
        for f in frames if (project_dir / f["path"]).exists()}
    shot_by_beat: Dict[int, int] = {}
    for sh in sorted(shots, key=lambda s: int(s.get("number", 0))):
        shot_by_beat.setdefault(int(sh.get("beat_idx", 0)), int(sh.get("number", 0)))
    any_frame = next(iter(frame_by_shot.values()), None)
    if any_frame is None:
        log("animatic: no keyframes available")
        return None, []

    # ── VO FIRST: generate + MEASURE each take, then derive actual timings ──
    # v3 expressiveness: each take carries its beat-kind tone tag and its
    # neighbors' lines as previous/next_text so the read flows as ONE script
    # (tts() itself content-hash caches takes and trims edge silence).
    from .audio_vo import DEFAULT_VOICE, TONE_TAGS
    ordered = sorted(beats, key=lambda b: float(b.get("t_start_s", 0)))
    report: List[dict] = []
    for bi, b in enumerate(ordered):
        idx = int(b.get("idx", 0))
        planned = max(0.5, float(b.get("t_end_s", 0)) - float(b.get("t_start_s", 0)))
        line = str(b.get("vo_line") or "").strip()
        vo_path = None
        vo_s = 0.0
        if line:
            p = work / f"vo_{idx:02d}.mp3"
            tts(line, p,
                voice_id=voice_id or DEFAULT_VOICE,
                tone_tag=TONE_TAGS.get(str(b.get("kind") or ""), ""),
                previous_text=str(ordered[bi - 1].get("vo_line") or "") if bi else "",
                next_text=str(ordered[bi + 1].get("vo_line") or "")
                          if bi + 1 < len(ordered) else "",
                log=log)
            if p.exists():
                vo_path = p
                vo_s = _media_duration_s(p)
        actual = max(planned, (vo_s + VO_PAUSE_S) if vo_s else planned)
        report.append({"idx": idx, "kind": b.get("kind", ""),
                       "planned_s": round(planned, 2), "vo_s": round(vo_s, 2),
                       "actual_s": round(actual, 2),
                       "stretched": actual - planned > 0.05,
                       "_img": frame_by_shot.get(shot_by_beat.get(idx, -1), any_frame),
                       "_vo": vo_path})
    stretched = [r for r in report if r["stretched"]]
    if stretched:
        log(f"animatic: {len(stretched)} beat(s) stretched to fit measured VO "
            f"({', '.join('beat ' + str(r['idx']) + ' +' + format(r['actual_s'] - r['planned_s'], '.1f') + 's' for r in stretched)}) — "
            f"shorten those vo_lines or widen their windows in the script")

    # stills at ACTUAL durations (last entry repeated per concat demuxer rule)
    lines = []
    for r in report:
        lines.append(f"file '{r['_img'].as_posix()}'")
        lines.append(f"duration {r['actual_s']:.3f}")
    lines.append(lines[-2])
    lst = work / "frames.txt"
    lst.write_text("\n".join(lines), encoding="utf-8")

    # VO placed at ACCUMULATED actual starts — no overlap by construction
    vo_inputs: List[tuple] = []  # (path, delay_ms)
    t_cursor = 0.0
    for r in report:
        if r["_vo"] is not None:
            vo_inputs.append((r["_vo"], int(t_cursor * 1000)))
        t_cursor += r["actual_s"]

    cmd = ["ffmpeg", "-y", "-v", "error", "-f", "concat", "-safe", "0",
           "-i", str(lst)]
    for p, _ in vo_inputs:
        cmd += ["-i", str(p)]
    vf = (f"scale={W}:{H}:force_original_aspect_ratio=decrease,"
          f"pad={W}:{H}:(ow-iw)/2:(oh-ih)/2:color=black,fps={FPS},format=yuv420p")
    if vo_inputs:
        chains = "".join(
            f"[{i + 1}:a]adelay={d}|{d}[a{i}];" for i, (_, d) in enumerate(vo_inputs))
        amix = "".join(f"[a{i}]" for i in range(len(vo_inputs)))
        fc = (f"[0:v]{vf}[v];{chains}{amix}"
              f"amix=inputs={len(vo_inputs)}:normalize=0[a]")
        cmd += ["-filter_complex", fc, "-map", "[v]", "-map", "[a]",
                "-c:a", "aac"]
    else:
        cmd += ["-vf", vf]
    # Hard-clamp the output to the computed timeline: the concat demuxer's
    # repeated-last-still entry inherits the previous duration in some ffmpeg
    # builds (observed: it double-played the final beat), and amix pads to the
    # longest input — -t makes the file EXACTLY as long as the edit plan.
    total_s = sum(x["actual_s"] for x in report)
    cmd += ["-t", f"{total_s:.3f}", "-c:v", "libx264", "-crf", "20", str(out_abs)]
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode != 0:
        log(f"animatic ffmpeg failed: {(r.stderr or '').strip()[-300:]}")
        return None, report
    planned_total = sum(x["planned_s"] for x in report)
    actual_total = sum(x["actual_s"] for x in report)
    log(f"animatic built: {out_rel} ({len(beats)} beats, {len(vo_inputs)} VO "
        f"lines, planned {planned_total:.1f}s -> actual {actual_total:.1f}s)")
    for row in report:  # strip filesystem handles before the report is stored
        row.pop("_img", None)
        row.pop("_vo", None)
    return out_rel, report
