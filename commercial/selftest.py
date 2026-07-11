"""M1 self-tests: store versioning/staleness/single-writer + job queue
idempotency/budget/approval/cancel. Run:
    python -m commercial.selftest
Uses a THROWAWAY store root (temp dir) — never touches commercial_projects/.
"""
from __future__ import annotations

import shutil
import tempfile
import threading
import time
from pathlib import Path

from .jobs import BudgetExceeded, JobQueue
from .models import Stage
from .store import Store


def test_store(root: Path):
    store = Store(root)

    # create + slug collision
    p1 = store.create("My Widget!")
    p2 = store.create("My Widget!")
    assert p1.slug == "my-widget" and p2.slug == "my-widget-2", (p1.slug, p2.slug)

    # gates: intake blocks until description exists
    proj = store.load(p1.slug)
    assert proj.stage == Stage.intake and proj.gate_blockers()
    store.mutate(p1.slug, lambda p: p.intake.update({"description": "a widget"}))
    assert not store.load(p1.slug).gate_blockers()
    store.mutate(p1.slug, lambda p: p.advance())
    assert store.load(p1.slug).stage == Stage.brief

    # brief gate: needs an APPROVED artifact
    assert store.load(p1.slug).gate_blockers()
    store.mutate(p1.slug, lambda p: p.add_version("brief", {"value_prop": "v1"}))
    assert "not approved" in store.load(p1.slug).gate_blockers()[0]
    store.mutate(p1.slug, lambda p: p.approve("brief"))
    assert not store.load(p1.slug).gate_blockers()

    # versioning: editing after approval appends v2; downstream goes stale
    store.mutate(p1.slug, lambda p: p.add_version("script", {"concept": "c"}))
    store.mutate(p1.slug, lambda p: p.approve("script"))
    store.mutate(p1.slug, lambda p: p.add_version("brief", {"value_prop": "v2"}))
    proj = store.load(p1.slug)
    assert proj.current("brief").version == 2
    assert proj.current("script").stale is True, "downstream must go stale"
    # history preserved
    assert proj.artifacts["brief"][0].data["value_prop"] == "v1"

    # persistence round-trip (fresh Store instance)
    store2 = Store(root)
    proj2 = store2.load(p1.slug)
    assert proj2.current("brief").version == 2
    assert proj2.stage == Stage.brief

    # single-writer under concurrency: 8 threads x 25 increments each
    store.mutate(p1.slug, lambda p: setattr(p, "spend_usd", 0.0))
    def bump():
        for _ in range(25):
            store.mutate(p1.slug, lambda p: setattr(p, "spend_usd", p.spend_usd + 1))
    threads = [threading.Thread(target=bump) for _ in range(8)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert store.load(p1.slug).spend_usd == 200, store.load(p1.slug).spend_usd

    # audit trail exists
    events = store.read_jsonl(p1.slug, "events.jsonl")
    assert any(e["action"] == "created" for e in events)
    print("store: OK")
    return store, p1.slug


def test_jobs(store: Store, slug: str):
    store.mutate(slug, lambda p: (setattr(p, "spend_usd", 0.0),
                                  setattr(p, "budget_cap_usd", 1.0)))
    q = JobQueue(store, workers=3)

    # completion + cost mirror
    j = q.submit(slug, "noop", {"steps": 2, "sleep": 0.02, "cost": 0.25},
                 label="paid", cost_estimate_usd=0.25)
    _wait(q, j.id)
    assert q.jobs[j.id].state == "completed"
    assert abs(store.load(slug).spend_usd - 0.25) < 1e-9

    # idempotency: same key returns the completed job, no double spend
    j2 = q.submit(slug, "noop", {"cost": 0.25}, idempotency_key="K1",
                  cost_estimate_usd=0.25)
    _wait(q, j2.id)
    j3 = q.submit(slug, "noop", {"cost": 0.25}, idempotency_key="K1",
                  cost_estimate_usd=0.25)
    assert j3.id == j2.id or j3.state == "completed"
    time.sleep(0.2)
    assert abs(store.load(slug).spend_usd - 0.50) < 1e-9, store.load(slug).spend_usd

    # budget guard: cap is 1.0, spent 0.50 -> a 0.60 estimate must refuse
    try:
        q.submit(slug, "noop", {}, cost_estimate_usd=0.60)
        raise AssertionError("budget guard did not fire")
    except BudgetExceeded:
        pass

    # approval flow: needs_approval jobs wait, then run on approve
    ja = q.submit(slug, "noop", {"steps": 1, "sleep": 0.01}, needs_approval=True,
                  cost_estimate_usd=0.1)
    time.sleep(0.3)
    assert q.jobs[ja.id].state == "awaiting_approval"
    q.approve(ja.id)
    _wait(q, ja.id)
    assert q.jobs[ja.id].state == "completed"

    # cancel queued
    jc = q.submit(slug, "noop", {}, needs_approval=True)
    q.cancel(jc.id)
    assert q.jobs[jc.id].state == "canceled"

    # cooperative cancel while running
    jr = q.submit(slug, "noop", {"steps": 50, "sleep": 0.05})
    time.sleep(0.15)
    q.cancel(jr.id)
    _wait(q, jr.id, timeout=6)
    assert q.jobs[jr.id].state == "canceled", q.jobs[jr.id].state

    # ledger has rows + idempotency key recoverable by a FRESH queue
    rows = store.read_jsonl(slug, "jobs.jsonl")
    assert any(r.get("idempotency_key") == "K1" and r["state"] == "completed"
               for r in rows)
    q2 = JobQueue(store, workers=1)
    j4 = q2.submit(slug, "noop", {"cost": 0.25}, idempotency_key="K1",
                   cost_estimate_usd=0.25)
    assert j4.state == "completed", "fresh queue must reuse the ledgered result"
    time.sleep(0.2)
    # 0.25 + 0.25; the approved job estimated 0.1 but charged 0 actual, and
    # the K1 replays never re-spend.
    assert abs(store.load(slug).spend_usd - 0.50) < 1e-9, store.load(slug).spend_usd

    # restart-restore: an awaiting_approval job survives a queue restart and
    # is still approvable (params ledgered); orphaned running jobs come back
    # failed, never re-run.
    ja2 = q.submit(slug, "noop", {"steps": 1, "sleep": 0.01},
                   needs_approval=True, label="survives restart")
    time.sleep(0.2)
    q3 = JobQueue(store, workers=1)
    restored = q3.jobs.get(ja2.id)
    assert restored is not None and restored.state == "awaiting_approval", restored
    q3.approve(ja2.id)
    _wait(q3, ja2.id)
    assert q3.jobs[ja2.id].state == "completed"

    # SSE ring integrity: a job payload's string id must NOT clobber the
    # integer sequence id (2026-07-06 post-mortem: it killed every stream)
    q.emit(slug, "job", {"id": "job_stringy", "state": "completed", "label": "x"})
    evs = q.events_since(slug, 0)
    assert evs and all(isinstance(e["id"], int) for e in evs), evs
    poisoned = [e for e in evs if e.get("job_id") == "job_stringy"]
    assert poisoned and poisoned[-1]["type"] == "job"

    # concurrent same-key submits: exactly ONE distinct job may exist
    results = []
    def race():
        results.append(q.submit(slug, "noop", {"steps": 1, "sleep": 0.01},
                                idempotency_key="RACE",
                                cost_estimate_usd=0.05))
    ts = [threading.Thread(target=race) for _ in range(6)]
    [t.start() for t in ts]
    [t.join() for t in ts]
    assert len({j.id for j in results}) == 1, {j.id for j in results}
    print("jobs: OK")


def _wait(q: JobQueue, job_id: str, timeout: float = 10):
    t0 = time.time()
    while time.time() - t0 < timeout:
        if q.jobs[job_id].state in ("completed", "failed", "canceled"):
            return
        time.sleep(0.03)
    raise AssertionError(f"job {job_id} stuck in {q.jobs[job_id].state}")


def test_shot_plan():
    from .shot_plan import build_shot_plan
    beats = [{"idx": 1, "t_start_s": 0, "t_end_s": 3},     # quick cuts beat
             {"idx": 2, "t_start_s": 3, "t_end_s": 8},     # normal beat
             {"idx": 3, "t_start_s": 8, "t_end_s": 28}]    # long demo hold
    shots = [
        {"number": 1, "beat_idx": 1, "duration_s": 1.5, "route": "t2v"},
        {"number": 2, "beat_idx": 1, "duration_s": 1.5, "route": "t2v"},
        {"number": 3, "beat_idx": 2, "duration_s": 5.0, "route": "i2v"},
        {"number": 4, "beat_idx": 3, "duration_s": 20.0, "route": "i2v"},
    ]
    # animatic stretched beat 2 to 6.5s (VO), others as planned
    timeline = [{"idx": 1, "actual_s": 3.0}, {"idx": 2, "actual_s": 6.5},
                {"idx": 3, "actual_s": 20.0}]
    plan = build_shot_plan(shots, beats, timeline)
    rows = plan["rows"]
    # beat 1: two quick cuts -> ONE multi-shot generation
    ms = [r for r in rows if r.get("multi_shot")]
    assert len(ms) == 1 and len(ms[0]["sub_shots"]) == 2, ms
    assert 4 <= ms[0]["gen_s"] <= 15
    # beat 2: shot scaled 5.0 -> 6.5 edit; gen ceil 7; trim 0.5
    r3 = next(r for r in rows if r.get("shot_number") == 3)
    assert abs(r3["edit_s"] - 6.5) < 0.01 and r3["gen_s"] == 7, r3
    assert abs(r3["trim_s"] - 0.5) < 0.01
    # beat 3: 20s -> split into 2 segments inside the window
    segs = [r for r in rows if r.get("shot_number") == 4]
    assert len(segs) == 2 and all(4 <= r["gen_s"] <= 15 for r in segs), segs
    assert abs(sum(r["edit_s"] for r in segs) - 20.0) < 0.05
    # every discrete row generates AT LEAST its edit duration
    for r in rows:
        if not r.get("multi_shot"):
            assert r["gen_s"] >= r["edit_s"] - 1e-9, r
    print("shot_plan: OK")


if __name__ == "__main__":
    root = Path(tempfile.mkdtemp(prefix="commercial_selftest_"))
    try:
        store, slug = test_store(root)
        test_jobs(store, slug)
        test_shot_plan()
        print("ALL SELF-TESTS PASSED")
    finally:
        shutil.rmtree(root, ignore_errors=True)
