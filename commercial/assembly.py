"""Assembly v1: shot-plan rows -> rough cut.

Policy (from the M0 seam post-mortem, commercial_spike/FINDINGS.md):
  * every segment is trimmed + normalized in ONE uniform encode pass
    (1280x720 pad, 24fps, same codec params), then copy-concatenated —
    never mix stream-copied originals with re-encoded segments;
  * clips keep their native SFX/ambient audio (silent track injected when a
    clip has none, so concat audio stays continuous);
  * the animatic's scratch VO rides on top (same measured takes, placed at
    the accumulated segment starts) so the rough cut is REVIEWABLE — the real
    music bed + final VO mix is M5.
"""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path
from typing import Callable, Dict, List, Optional

W, H, FPS = 1280, 720, 24


def _probe_has_audio(path: Path) -> bool:
    r = subprocess.run(
        ["ffprobe", "-v", "quiet", "-select_streams", "a",
         "-show_entries", "stream=codec_name", "-of", "csv=p=0", str(path)],
        capture_output=True, text=True)
    return bool((r.stdout or "").strip())


def _cut_segment(src: Path, out: Path, edit_s: float,
                 log: Callable[[str], None]) -> bool:
    """Trim from t=0 to edit_s + normalize to the uniform encode profile."""
    vf = (f"scale={W}:{H}:force_original_aspect_ratio=decrease,"
          f"pad={W}:{H}:(ow-iw)/2:(oh-ih)/2:color=black,fps={FPS},format=yuv420p")
    cmd = ["ffmpeg", "-y", "-v", "error", "-i", str(src)]
    if not _probe_has_audio(src):
        cmd += ["-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo"]
    cmd += ["-t", f"{edit_s:.3f}", "-vf", vf,
            "-c:v", "libx264", "-crf", "18", "-preset", "medium",
            "-c:a", "aac", "-ar", "44100", "-ac", "2", "-shortest", str(out)]
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode != 0:
        log(f"segment cut failed ({src.name}): {(r.stderr or '')[-200:]}")
        return False
    return True


def build_rough_cut(project_dir: Path, rows: List[dict], clips: Dict[str, dict],
                    beats: List[dict],
                    log: Callable[[str], None] = lambda m: None) -> Optional[str]:
    from .compiler import row_key
    media = project_dir / "media"
    work = media / "assembly_work"
    work.mkdir(parents=True, exist_ok=True)

    # 1. uniform per-segment encode, trimmed to each row's EDIT duration
    seg_paths: List[Path] = []
    for i, row in enumerate(rows):
        key = row_key(row)
        rec = clips.get(key) or {}
        src = project_dir / str(rec.get("path") or "")
        if not src.exists():
            log(f"missing clip file for {key}")
            return None
        edit_s = (sum(float(s["edit_s"]) for s in row["sub_shots"])
                  if row.get("multi_shot") else float(row.get("edit_s") or 0))
        seg = work / f"seg_{i:02d}_{key}.mp4"
        log(f"cutting {key} to {edit_s:.2f}s...")
        if not _cut_segment(src, seg, edit_s, log):
            return None
        seg_paths.append(seg)

    # 1b. CHAIN JOINS: a row routed "chain" continues the previous row as one
    # take — join the two segments with a short crossfade (seam post-mortem
    # policy: masks the i2v re-interpretation drift at the hop) and treat the
    # merged file as one segment.
    merged_paths: List[Path] = []
    merged_rows: List[dict] = []
    for i, (row, seg) in enumerate(zip(rows, seg_paths)):
        if (merged_paths and not row.get("multi_shot")
                and str(row.get("route")) == "chain"):
            prev = merged_paths[-1]
            r = subprocess.run(["ffprobe", "-v", "quiet", "-show_entries",
                                "format=duration", "-of", "csv=p=0", str(prev)],
                               capture_output=True, text=True)
            try:
                prev_dur = float((r.stdout or "0").strip())
            except ValueError:
                prev_dur = 0
            fade = 4 / FPS
            out = work / f"chain_{i:02d}.mp4"
            rr = subprocess.run(
                ["ffmpeg", "-y", "-v", "error", "-i", str(prev), "-i", str(seg),
                 "-filter_complex",
                 f"[0:v][1:v]xfade=transition=fade:duration={fade:.4f}:"
                 f"offset={max(0.0, prev_dur - fade):.4f}[v];"
                 f"[0:a][1:a]acrossfade=d={fade:.4f}[a]",
                 "-map", "[v]", "-map", "[a]", "-c:v", "libx264", "-crf", "18",
                 "-c:a", "aac", str(out)], capture_output=True, text=True)
            if rr.returncode == 0:
                log(f"chain join: crossfaded into previous segment ({fade:.2f}s)")
                merged_paths[-1] = out
                continue
            log(f"chain join failed ({(rr.stderr or '')[-120:]}) — hard cut")
        merged_paths.append(seg)
        merged_rows.append(row)
    seg_paths = merged_paths

    # 2. concat: copy when every segment came from the ONE uniform encode
    # pass; a chain merge introduces a second encode generation, so re-encode
    # the concat instead of risking a mixed-stream copy (the M0 seam lesson).
    had_chain = len(seg_paths) != len(rows)
    lst = work / "concat.txt"
    lst.write_text("\n".join(f"file '{p.as_posix()}'" for p in seg_paths),
                   encoding="utf-8")
    video_only = work / "rough_video.mp4"
    codec = ["-c", "copy"] if not had_chain else \
        ["-c:v", "libx264", "-crf", "18", "-preset", "medium", "-c:a", "aac"]
    r = subprocess.run(["ffmpeg", "-y", "-v", "error", "-f", "concat", "-safe",
                        "0", "-i", str(lst), *codec, str(video_only)],
                       capture_output=True, text=True)
    if r.returncode != 0:
        log(f"concat failed: {(r.stderr or '')[-200:]}")
        return None

    # 3. overlay the animatic's measured scratch VO: each beat's take starts
    # where that beat's FIRST row lands on the assembled timeline.
    vo_dir = media / "animatic_work"
    vo_inputs = []
    row_starts: List[float] = []
    t = 0.0
    for row in rows:
        row_starts.append(t)
        t += (sum(float(s["edit_s"]) for s in row["sub_shots"])
              if row.get("multi_shot") else float(row.get("edit_s") or 0))
    first_row_by_beat: Dict[int, int] = {}
    for i, row in enumerate(rows):
        first_row_by_beat.setdefault(int(row.get("beat_idx", 0)), i)
    for b in beats or []:
        idx = int(b.get("idx", 0))
        p = vo_dir / f"vo_{idx:02d}.mp3"
        if p.exists() and idx in first_row_by_beat:
            vo_inputs.append((p, int(row_starts[first_row_by_beat[idx]] * 1000)))

    out_rel = "media/rough_cut.mp4"
    out_abs = project_dir / out_rel
    if vo_inputs:
        cmd = ["ffmpeg", "-y", "-v", "error", "-i", str(video_only)]
        for p, _ in vo_inputs:
            cmd += ["-i", str(p)]
        chains = "".join(f"[{i + 1}:a]adelay={d}|{d}[a{i}];"
                         for i, (_, d) in enumerate(vo_inputs))
        amix = "[0:a]" + "".join(f"[a{i}]" for i in range(len(vo_inputs)))
        fc = (f"{chains}{amix}amix=inputs={len(vo_inputs) + 1}:normalize=0:"
              f"weights=0.6 {' '.join(['1.4'] * len(vo_inputs))}[aout]")
        cmd += ["-filter_complex", fc, "-map", "0:v", "-map", "[aout]",
                "-c:v", "copy", "-c:a", "aac", "-t", f"{t:.3f}", str(out_abs)]
        r = subprocess.run(cmd, capture_output=True, text=True)
        if r.returncode != 0:
            log(f"VO overlay failed ({(r.stderr or '')[-160:]}) — "
                f"delivering without VO")
            shutil.copyfile(video_only, out_abs)
    else:
        shutil.copyfile(video_only, out_abs)
    # rough_video.mp4 (the no-VO stem) is kept — the M5 final mix builds on it.
    log(f"rough cut: {out_rel} ({t:.1f}s, {len(seg_paths)} segments, "
        f"{len(vo_inputs)} VO takes)")
    return out_rel
