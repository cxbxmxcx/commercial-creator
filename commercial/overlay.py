"""Remotion overlay renderer for Commercial Creator.

Renders the CommercialFinal composition (burned-in caption chips + CTA end
card) over a fully mixed cut. Reuses remotion_bridge's node plumbing and the
shared off-Drive project, but writes its OWN props file
(commercial_props.json) so the explainer pipeline's props.json is untouched.
ALWAYS re-syncs the template first (ensure_remotion_project) — the template
ritual."""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path
from typing import Callable, List, Optional

import remotion_bridge as rb


def render_overlay(project_dir: Path, slug: str, mixed_video: Path,
                   duration_s: float, captions: List[dict], end_card: dict,
                   out_path: Path, palette: dict = None,
                   log: Callable[[str], None] = lambda m: None) -> bool:
    remotion_dir = Path(rb.get_remotion_dir(project_dir, slug))
    rb.ensure_remotion_project(remotion_dir, progress_callback=log)

    # stage the mixed video into public/videos/
    pub = remotion_dir / "public" / "videos"
    pub.mkdir(parents=True, exist_ok=True)
    staged_name = f"{slug}_{mixed_video.stem}.mp4"
    shutil.copyfile(mixed_video, pub / staged_name)

    props = {"video": f"videos/{staged_name}", "duration_s": duration_s,
             "captions": captions, "end_card": end_card,
             "palette": palette or {}}
    props_path = remotion_dir / "commercial_props.json"
    props_path.write_text(json.dumps(props, ensure_ascii=False, indent=1),
                          encoding="utf-8")

    # render to the off-Drive stage dir, then copy out (Drive streaming stalls)
    stage = remotion_dir / "out" / out_path.name
    stage.parent.mkdir(parents=True, exist_ok=True)
    argv = [rb._npx(), "remotion", "render", "src/index.ts", "CommercialFinal",
            str(stage), "--props=./commercial_props.json"]
    log(f"[overlay] rendering end card + captions ({duration_s:.1f}s)...")
    r = subprocess.run(argv, cwd=str(remotion_dir), env=rb._env_with_node(),
                       capture_output=True, text=True,
                       timeout=max(900, int(duration_s * 24 * 0.75) + 600))
    if r.returncode != 0:
        tail = ((r.stderr or "") + (r.stdout or ""))[-400:]
        log(f"[overlay] render failed: {tail}")
        return False
    out_path.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(stage, out_path)
    log(f"[overlay] done -> {out_path.name}")
    return True


def captions_from_beats(beats: List[dict], rows: List[dict],
                        presentation: str = "informational") -> List[dict]:
    """Beat on_screen_text labels re-timed onto the ASSEMBLED timeline.
    presentation gates HOW MANY beats get lower thirds: cinematic = none,
    balanced = demo/proof only, informational = every labeled beat."""
    if presentation == "cinematic":
        return []
    from .audio_final import vo_takes_for_timeline  # reuse row-start math
    # row starts per beat (first row of each beat)
    row_starts = []
    t = 0.0
    for row in rows:
        row_starts.append(t)
        t += (sum(float(s["edit_s"]) for s in row["sub_shots"])
              if row.get("multi_shot") else float(row.get("edit_s") or 0))
    first_row_by_beat = {}
    for i, row in enumerate(rows):
        first_row_by_beat.setdefault(int(row.get("beat_idx", 0)), i)
    KICKERS = {"problem": "The problem", "demo": "How it works",
               "proof": "The proof", "cta": ""}
    out = []
    ordered = sorted(beats or [], key=lambda b: float(b.get("t_start_s", 0)))
    for j, b in enumerate(ordered):
        text = str(b.get("on_screen_text") or "").strip()
        idx = int(b.get("idx", 0))
        if not text or idx not in first_row_by_beat:
            continue
        if presentation == "balanced" and str(b.get("kind")) not in ("demo", "proof"):
            continue
        start = row_starts[first_row_by_beat[idx]]
        nxt = None
        for b2 in ordered[j + 1:]:
            i2 = int(b2.get("idx", 0))
            if i2 in first_row_by_beat:
                nxt = row_starts[first_row_by_beat[i2]]
                break
        end = nxt if nxt is not None else t
        out.append({"text": text[:40], "t_start_s": round(start + 0.3, 2),
                    "t_end_s": round(max(start + 1.2, end - 0.2), 2),
                    "kicker": KICKERS.get(str(b.get("kind") or ""), "")})
    return out
