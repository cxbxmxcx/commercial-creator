"""Final audio mix: rough video (native SFX) + music bed + VO, with the bed
sidechain-DUCKED under the voice (research §10; rehearsed in M0 T0.4).

Inputs come from assembly: `media/assembly_work/rough_video.mp4` is the
concatenated cut WITHOUT VO (native clip SFX only) — exactly the stem we
need. VO takes are the measured per-beat files from the animatic (or hook-
variant overrides). Output: one mixed mp4, video stream copied untouched.
"""
from __future__ import annotations

import subprocess
from pathlib import Path
from typing import Callable, Dict, List, Optional, Tuple

BED_LEVEL = 0.30      # music under everything
SFX_LEVEL = 1.0       # native clip audio
VO_LEVEL = 1.5        # voice on top
DUCK = "sidechaincompress=threshold=0.04:ratio=9:attack=25:release=420"


def mix_final(video_no_vo: Path, bed: Optional[Path],
              vo_takes: List[Tuple[Path, float]], out_path: Path,
              duration_s: float,
              log: Callable[[str], None] = lambda m: None) -> bool:
    """vo_takes: [(mp3_path, start_s)]. Any of bed/vo may be absent."""
    cmd = ["ffmpeg", "-y", "-v", "error", "-i", str(video_no_vo)]
    if bed is not None:
        cmd += ["-stream_loop", "-1", "-i", str(bed)]  # loop a short bed
    for p, _ in vo_takes:
        cmd += ["-i", str(p)]

    vo_base = 2 if bed is not None else 1
    parts = []
    if vo_takes:
        chains = "".join(
            f"[{vo_base + i}:a]adelay={int(s * 1000)}|{int(s * 1000)}[d{i}];"
            for i, (_, s) in enumerate(vo_takes))
        amix_in = "".join(f"[d{i}]" for i in range(len(vo_takes)))
        parts.append(f"{chains}{amix_in}amix=inputs={len(vo_takes)}:"
                     f"normalize=0,volume={VO_LEVEL},asplit=2[voA][voB]")
    if bed is not None:
        if vo_takes:
            parts.append(f"[1:a]volume={BED_LEVEL}[m];[m][voA]{DUCK}[bed]")
        else:
            parts.append(f"[1:a]volume={BED_LEVEL}[bed]")
    # final mix: native SFX + (ducked) bed + VO
    mix_inputs = ["[0:a]"]
    n = 1
    if bed is not None:
        mix_inputs.append("[bed]")
        n += 1
    if vo_takes:
        mix_inputs.append("[voB]")
        n += 1
    parts.append(f"[0:a]volume={SFX_LEVEL}[sfx]")
    mix_inputs[0] = "[sfx]"
    parts.append(f"{''.join(mix_inputs)}amix=inputs={n}:normalize=0[aout]")

    fc = ";".join(parts)
    cmd += ["-filter_complex", fc, "-map", "0:v", "-map", "[aout]",
            "-c:v", "copy", "-c:a", "aac", "-ar", "44100",
            "-t", f"{duration_s:.3f}", str(out_path)]
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode != 0:
        log(f"final mix failed: {(r.stderr or '').strip()[-240:]}")
        return False
    log(f"final mix: {out_path.name} (bed={'yes' if bed else 'no'}, "
        f"{len(vo_takes)} VO takes, ducked)")
    return True


def vo_takes_for_timeline(project_dir: Path, beats: List[dict],
                          rows: List[dict],
                          override: Optional[Dict[int, Path]] = None
                          ) -> List[Tuple[Path, float]]:
    """Per-beat VO takes placed at each beat's first row on the ASSEMBLED
    timeline (same math as assembly's scratch overlay). override maps
    beat_idx -> alternate take (hook variants)."""
    vo_dir = project_dir / "media" / "animatic_work"
    row_starts: List[float] = []
    t = 0.0
    for row in rows:
        row_starts.append(t)
        t += (sum(float(s["edit_s"]) for s in row["sub_shots"])
              if row.get("multi_shot") else float(row.get("edit_s") or 0))
    first_row_by_beat: Dict[int, int] = {}
    for i, row in enumerate(rows):
        first_row_by_beat.setdefault(int(row.get("beat_idx", 0)), i)
    takes: List[Tuple[Path, float]] = []
    for b in beats or []:
        idx = int(b.get("idx", 0))
        p = (override or {}).get(idx) or vo_dir / f"vo_{idx:02d}.mp3"
        if Path(p).exists() and idx in first_row_by_beat:
            takes.append((Path(p), row_starts[first_row_by_beat[idx]]))
    return takes


def timeline_duration(rows: List[dict]) -> float:
    return sum((sum(float(s["edit_s"]) for s in r["sub_shots"])
                if r.get("multi_shot") else float(r.get("edit_s") or 0))
               for r in rows)
