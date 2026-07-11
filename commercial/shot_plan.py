"""Shot plan: the deterministic timing contract between the LOCKED animatic
timeline and Seedance's generation windows.

Seedance generates only 4-15s per call (4-12s on 1.5) — but the edit needs
arbitrary durations (1.5s quick cuts, 9.4s VO-stretched beats, 18s demo
holds). This module reconciles the two, per the research doc's strategies:

  * SCALE   — shots inside a beat are scaled proportionally so they fill the
              beat's ACTUAL (VO-measured) duration from the animatic, not the
              planned one.
  * TRIM    — a shot shorter than the 4s floor generates AT the floor and is
              trimmed to its edit duration in assembly (gen_s >= edit_s,
              trim_s = gen_s - edit_s). We always ceil so there is spare
              footage to cut into.
  * SPLIT   — a shot longer than the 15s ceiling becomes N segments of equal
              length (each inside the window), hard-cut in assembly
              (Strategy A: commercials are cut-based media).
  * MULTI-SHOT — a beat made of 2+ quick cuts that fits inside one generation
              window is BETTER as ONE Seedance 2.0 multi-shot generation
              (labeled `Shot 1:/Shot 2:` -> native cuts, shared look), with
              the cut points refined in the edit. Cost is identical (pricing
              is per second); the tradeoff is retry granularity — regenerating
              one cut means regenerating the beat — so it is a SUGGESTION the
              compiler may take, not a silent rewrite.

The plan is stored on the animatic artifact (it derives from that locked
timeline) and is the direct input to M3's compiler.
"""
from __future__ import annotations

import math
from typing import Dict, List, Optional

GEN_MIN_S = 4.0
GEN_MAX_S = 15.0
SPLIT_TARGET_S = 12.0   # split long shots into ~12s segments (headroom in window)

# composed r2v storyboard windows (spike-verified 2026-07-06)
WINDOW_MAX_S = 13.5      # headroom inside the 15s ceiling
WINDOW_MAX_SHOTS = 7     # 9-in-10s worked but squeezed; 6-7 is the readable ceiling
WINDOW_SHOT_FLOOR = 1.2  # below this, Seedance redistributes/squeezes shots


def _window_eligible(shot: dict, visual_mode: str) -> bool:
    """Likeness doctrine: stylized worlds -> everything eligible; photoreal ->
    only shots WITHOUT prominent faces (the gate detects clear faces in refs)."""
    if visual_mode == "stylized":
        return True
    return not bool(shot.get("face_prominent"))


def pack_windows(scaled_by_beat, visual_mode: str,
                 gen_max: float = GEN_MAX_S) -> tuple:
    """Second grouping pass: pack CONSECUTIVE eligible quick-cut shots (across
    beat boundaries) into r2v storyboard windows. Input: ordered list of
    (beat_idx, shot, edit_s). Returns (windows, consumed_shot_numbers) where a
    window = {beat_idx of first shot, sub_shots:[{shot_number, edit_s}...]}.
    Only runs of >= 3 quick shots are worth a window (2 stay on the existing
    per-beat multi-shot logic)."""
    windows, consumed = [], set()
    run = []  # [(beat_idx, shot, edit_s)]

    def flush():
        nonlocal run
        while len(run) >= 3:
            take, total = [], 0.0
            for item in run:
                if len(take) >= WINDOW_MAX_SHOTS:
                    break
                if total + item[2] > min(WINDOW_MAX_S, gen_max - 1):
                    break
                take.append(item)
                total += item[2]
            if len(take) < 3:
                break
            windows.append({
                "beat_idx": take[0][0],
                "sub_shots": [{"shot_number": int(s.get("number", 0)),
                               "edit_s": round(e, 2)} for _, s, e in take],
            })
            consumed.update(int(s.get("number", 0)) for _, s, _ in take)
            run = run[len(take):]
        run = []

    for beat_idx, shot, edit_s in scaled_by_beat:
        quick = edit_s < GEN_MIN_S
        if quick and _window_eligible(shot, visual_mode) and \
                WINDOW_SHOT_FLOOR <= edit_s:
            run.append((beat_idx, shot, edit_s))
        else:
            flush()
    flush()
    return windows, consumed


def build_shot_plan(shots: List[dict], beats: List[dict],
                    timeline: Optional[List[dict]] = None,
                    gen_min: float = GEN_MIN_S,
                    gen_max: float = GEN_MAX_S,
                    visual_mode: str = "photoreal") -> dict:
    """Returns {"rows": [...], "notes": [...]}.

    Row (discrete): {shot_number, beat_idx, edit_s, gen_s, trim_s, route,
                     segment (n/of), multi_shot: False}
    Row (multi):    {beat_idx, multi_shot: True, gen_s, sub_shots: [
                     {shot_number, edit_s}...], route: "t2v"|"i2v"}
    """
    actual_by_beat: Dict[int, float] = {}
    planned_by_beat: Dict[int, float] = {}
    for b in beats or []:
        idx = int(b.get("idx", 0))
        planned_by_beat[idx] = max(
            0.5, float(b.get("t_end_s", 0)) - float(b.get("t_start_s", 0)))
    for r in timeline or []:
        actual_by_beat[int(r.get("idx", 0))] = float(
            r.get("actual_s") or planned_by_beat.get(int(r.get("idx", 0)), 0))

    by_beat: Dict[int, List[dict]] = {}
    for sh in sorted(shots or [], key=lambda s: int(s.get("number", 0))):
        by_beat.setdefault(int(sh.get("beat_idx", 0)), []).append(sh)

    # flat, ordered (beat, shot, scaled edit) list for the window packer
    flat_scaled = []
    for beat_idx, beat_shots in sorted(by_beat.items()):
        planned = planned_by_beat.get(beat_idx) or sum(
            float(s.get("duration_s") or 0) for s in beat_shots) or 1.0
        actual = actual_by_beat.get(beat_idx, planned)
        scale = actual / max(0.1, sum(
            float(s.get("duration_s") or 0) for s in beat_shots) or planned)
        for s in beat_shots:
            flat_scaled.append((beat_idx, s,
                                max(0.5, float(s.get("duration_s") or 0) * scale)))

    # PASS 1: composed r2v storyboard windows (runs of >=3 eligible quick cuts,
    # may span beats). Consumed shots skip the per-beat logic below.
    storyboard_windows, consumed = pack_windows(flat_scaled, visual_mode, gen_max)

    rows: List[dict] = []
    notes: List[str] = []
    for w in storyboard_windows:
        total = sum(x["edit_s"] for x in w["sub_shots"])
        rows.append({
            "beat_idx": w["beat_idx"], "multi_shot": True,
            "route": "r2v_storyboard",
            "gen_s": min(gen_max, max(gen_min, math.ceil(total))),
            "sub_shots": w["sub_shots"],
        })
        notes.append(f"{len(w['sub_shots'])} quick cuts (from beat "
                     f"{w['beat_idx']}) -> ONE storyboard-composed r2v window "
                     f"({total:.1f}s of cuts)")

    for beat_idx, beat_shots in sorted(by_beat.items()):
        planned = planned_by_beat.get(beat_idx) or sum(
            float(s.get("duration_s") or 0) for s in beat_shots) or 1.0
        actual = actual_by_beat.get(beat_idx, planned)
        scale = actual / max(0.1, sum(
            float(s.get("duration_s") or 0) for s in beat_shots) or planned)
        scaled = [(s, max(0.5, float(s.get("duration_s") or 0) * scale))
                  for s in beat_shots
                  if int(s.get("number", 0)) not in consumed]
        if not scaled:
            continue

        # MULTI-SHOT suggestion: 2+ quick cuts fitting one generation window
        quick = [d for _, d in scaled if d < gen_min]
        total = sum(d for _, d in scaled)
        if len(scaled) >= 2 and len(quick) == len(scaled) and total <= gen_max:
            rows.append({
                "beat_idx": beat_idx, "multi_shot": True,
                "gen_s": min(gen_max, max(gen_min, math.ceil(total))),
                "sub_shots": [{"shot_number": int(s.get("number", 0)),
                               "edit_s": round(d, 2)} for s, d in scaled],
                "route": "t2v" if all(s.get("route") == "t2v"
                                      for s, _ in scaled) else "i2v",
            })
            notes.append(f"beat {beat_idx}: {len(scaled)} quick cuts -> ONE "
                         f"multi-shot generation ({total:.1f}s of cuts)")
            continue

        for s, edit_s in scaled:
            num = int(s.get("number", 0))
            if edit_s > gen_max:
                n = math.ceil(edit_s / SPLIT_TARGET_S)
                seg = edit_s / n
                for k in range(n):
                    rows.append({
                        "shot_number": num, "beat_idx": beat_idx,
                        "segment": f"{k + 1}/{n}", "multi_shot": False,
                        "edit_s": round(seg, 2),
                        "gen_s": min(gen_max, max(gen_min, math.ceil(seg))),
                        "trim_s": round(max(0.0, max(gen_min, math.ceil(seg)) - seg), 2),
                        "route": s.get("route", "i2v"),
                    })
                notes.append(f"shot {num}: {edit_s:.1f}s exceeds the {gen_max:g}s "
                             f"window -> split into {n} segments (hard cuts)")
            else:
                gen_s = min(gen_max, max(gen_min, math.ceil(edit_s)))
                rows.append({
                    "shot_number": num, "beat_idx": beat_idx,
                    "segment": None, "multi_shot": False,
                    "edit_s": round(edit_s, 2), "gen_s": gen_s,
                    "trim_s": round(max(0.0, gen_s - edit_s), 2),
                    "route": s.get("route", "i2v"),
                })

    gen_total = sum(r["gen_s"] for r in rows)
    edit_total = sum(
        (sum(x["edit_s"] for x in r["sub_shots"]) if r.get("multi_shot")
         else r["edit_s"]) for r in rows)
    return {"rows": rows, "notes": notes,
            "gen_total_s": round(gen_total, 1),
            "edit_total_s": round(edit_total, 1)}
