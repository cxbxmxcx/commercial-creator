"""Per-shot job queue for Commercial Creator.

NEW code (the explainer JobManager is a linear one-job-per-project runner);
borrows its proven event-ring + SSE-cursor transport and the fail-fast
philosophy from the credits-outage post-mortem.

Guarantees:
  * CONCURRENCY   — N worker threads (default 4, fal comfort) over one queue.
  * IDEMPOTENCY   — submit() with a key that already COMPLETED returns the
                    prior job (no re-spend); an identical key in flight
                    returns that in-flight job (no duplicates).
  * BUDGET GUARD  — a job whose estimate would push project spend past
                    budget_cap_usd is refused at submit AND re-checked at run.
  * APPROVAL      — jobs with needs_approval=True (ALL video generation, per
                    Micheal's rule 2026-07-06) sit in 'awaiting_approval'
                    until approve() is called; nothing auto-spends on video.
  * CANCEL        — queued jobs cancel immediately; running jobs get a
                    cooperative cancel flag handlers must poll via ctx.cancelled().
  * AUDIT         — every state transition appends to the project's jobs.jsonl
                    (through the store's single writer) and mirrors spend.

Handlers are registered per job kind: fn(ctx, params) -> result dict.
M1 ships 'noop' (test) — real generation handlers land in M3.
"""
from __future__ import annotations

import queue
import secrets
import threading
import time
from collections import deque
from dataclasses import dataclass, field
from typing import Any, Callable, Dict, List, Optional

from .store import Store, STORE


class BudgetExceeded(RuntimeError):
    pass


@dataclass
class Job:
    id: str
    slug: str
    kind: str
    label: str
    params: Dict[str, Any]
    idempotency_key: Optional[str]
    cost_estimate_usd: float = 0.0
    needs_approval: bool = False
    state: str = "queued"  # queued|awaiting_approval|running|completed|failed|canceled
    error: Optional[str] = None
    result: Optional[Dict[str, Any]] = None
    cost_usd: float = 0.0
    created_at: float = field(default_factory=time.time)
    started_at: Optional[float] = None
    completed_at: Optional[float] = None
    cancel_requested: bool = False
    auto_retries: int = 0

    def public(self) -> dict:
        return {
            "id": self.id, "slug": self.slug, "kind": self.kind,
            "label": self.label, "state": self.state, "error": self.error,
            "cost_estimate_usd": round(self.cost_estimate_usd, 4),
            "cost_usd": round(self.cost_usd, 4),
            "needs_approval": self.needs_approval,
            "created_at": self.created_at, "started_at": self.started_at,
            "completed_at": self.completed_at,
        }


class JobCtx:
    """Handed to handlers: logging into the project event stream + cancel poll."""
    def __init__(self, q: "JobQueue", job: Job):
        self._q = q
        self.job = job
        self.store = q.store

    def log(self, msg: str) -> None:
        self._q.emit(self.job.slug, "log", {"job_id": self.job.id, "msg": msg})

    def cancelled(self) -> bool:
        return self.job.cancel_requested

    def add_cost(self, usd: float) -> None:
        self.job.cost_usd += float(usd)


class JobQueue:
    def __init__(self, store: Store = STORE, workers: int = 4):
        self.store = store
        self.jobs: Dict[str, Job] = {}
        self._jobs_lock = threading.Lock()
        self._q: "queue.Queue[str]" = queue.Queue()
        self._handlers: Dict[str, Callable[[JobCtx, dict], dict]] = {}
        self._submit_lock = threading.Lock()  # scan->budget->insert atomicity
        # per-project event ring (SSE transport, creator-studio pattern)
        self._events: Dict[str, deque] = {}
        self._ev_lock = threading.Lock()
        self._ev_seq = 0
        self._restore_from_ledger()
        self._workers = [
            threading.Thread(target=self._worker, daemon=True,
                             name=f"commercial-job-{i}")
            for i in range(workers)
        ]
        for w in self._workers:
            w.start()
        self.register("noop", _noop_handler)

    def _restore_from_ledger(self) -> None:
        """Rebuild job visibility across restarts (crash-resume promise):
        terminal jobs come back for display/idempotency; awaiting_approval
        jobs come back APPROVABLE (their params are ledgered). Anything that
        was queued/running when the process died is marked failed — a restart
        must never silently re-run work."""
        try:
            slugs = self.store.list_slugs()
        except Exception:
            return
        for slug in slugs:
            latest: Dict[str, dict] = {}
            for row in self.store.read_jsonl(slug, "jobs.jsonl"):
                if row.get("id"):
                    latest[row["id"]] = row
            for row in latest.values():
                state = row.get("state")
                job = Job(id=row["id"], slug=slug, kind=row.get("kind", "noop"),
                          label=row.get("label", ""),
                          params=row.get("params") or {},
                          idempotency_key=row.get("idempotency_key"),
                          cost_estimate_usd=float(row.get("cost_estimate_usd") or 0),
                          needs_approval=bool(row.get("needs_approval")))
                job.created_at = row.get("created_at") or job.created_at
                job.completed_at = row.get("completed_at")
                job.cost_usd = float(row.get("cost_usd") or 0)
                job.result = row.get("result")
                if state in ("completed", "failed", "canceled"):
                    job.state = state
                    job.error = row.get("error")
                elif state == "awaiting_approval":
                    job.state = "awaiting_approval"
                else:  # queued/running at crash time
                    job.state = "failed"
                    job.error = "orphaned by a server restart (never auto-rerun)"
                    self._ledger(job)
                self.jobs[job.id] = job

    # ── handlers ──
    def register(self, kind: str, fn: Callable[[JobCtx, dict], dict]) -> None:
        self._handlers[kind] = fn

    # ── events (SSE) ──
    def emit(self, slug: str, etype: str, payload: dict) -> None:
        # RESERVED KEYS: the event's `id` is the SSE sequence integer. A job
        # payload carries its own string `id` — namespace it to job_id or it
        # CLOBBERS the sequence and every SSE stream dies on `str > int`
        # (post-mortem 2026-07-06: 491 crashed connections).
        safe = {("job_id" if k == "id" else k): v for k, v in payload.items()
                if k not in ("ts", "type")}
        with self._ev_lock:
            self._ev_seq += 1
            ring = self._events.setdefault(slug, deque(maxlen=2000))
            ring.append({**safe, "id": self._ev_seq, "ts": time.time(),
                         "type": etype})

    def events_since(self, slug: str, cursor: int) -> List[dict]:
        with self._ev_lock:
            ring = self._events.get(slug) or ()
            # tolerate any malformed event rather than killing the stream
            return [e for e in ring
                    if isinstance(e.get("id"), int) and e["id"] > int(cursor)]

    def latest_seq(self) -> int:
        with self._ev_lock:
            return self._ev_seq

    # ── spend ──
    def project_spend(self, slug: str) -> float:
        proj = self.store.load(slug)
        return float(proj.spend_usd) if proj else 0.0

    def _committed_estimate(self, slug: str) -> float:
        """Estimates of not-yet-completed jobs — counted against the cap so a
        burst of submissions can't collectively blow the budget."""
        with self._jobs_lock:
            return sum(j.cost_estimate_usd for j in self.jobs.values()
                       if j.slug == slug and
                       j.state in ("queued", "awaiting_approval", "running"))

    def _check_budget(self, slug: str, additional: float) -> None:
        proj = self.store.load(slug)
        if proj is None:
            raise KeyError(f"unknown project {slug!r}")
        projected = proj.spend_usd + self._committed_estimate(slug) + additional
        if projected > proj.budget_cap_usd:
            raise BudgetExceeded(
                f"projected spend ${projected:.2f} exceeds cap "
                f"${proj.budget_cap_usd:.2f} (spent ${proj.spend_usd:.2f}, "
                f"in-flight ${self._committed_estimate(slug):.2f})")

    # ── submit / approve / cancel ──
    def submit(self, slug: str, kind: str, params: dict, *, label: str = "",
               idempotency_key: Optional[str] = None,
               cost_estimate_usd: float = 0.0,
               needs_approval: bool = False) -> Job:
        if kind not in self._handlers:
            raise ValueError(f"no handler for job kind {kind!r}")
        # One lock around scan -> budget check -> insert so concurrent submits
        # can neither duplicate an idempotency key nor jointly blow the cap.
        with self._submit_lock:
            # Idempotency: an in-flight or completed job with this key wins
            # (ledger-restored completed jobs are already in self.jobs).
            if idempotency_key:
                with self._jobs_lock:
                    for j in self.jobs.values():
                        if (j.idempotency_key == idempotency_key and j.slug == slug
                                and j.state in ("queued", "awaiting_approval",
                                                "running", "completed")):
                            return j
                for row in self.store.read_jsonl(slug, "jobs.jsonl"):
                    if (row.get("idempotency_key") == idempotency_key
                            and row.get("state") == "completed"):
                        job = Job(id=row["id"], slug=slug, kind=kind, label=label,
                                  params=params, idempotency_key=idempotency_key,
                                  cost_estimate_usd=0.0)
                        job.state = "completed"
                        job.result = row.get("result")
                        job.cost_usd = float(row.get("cost_usd") or 0)
                        with self._jobs_lock:
                            self.jobs[job.id] = job
                        return job

            self._check_budget(slug, cost_estimate_usd)
            job = Job(id=f"job_{int(time.time())}_{secrets.token_hex(4)}",
                      slug=slug, kind=kind, label=label or kind, params=params,
                      idempotency_key=idempotency_key,
                      cost_estimate_usd=cost_estimate_usd,
                      needs_approval=needs_approval)
            job.state = "awaiting_approval" if needs_approval else "queued"
            with self._jobs_lock:
                self.jobs[job.id] = job
        self._ledger(job)
        self.emit(slug, "job", job.public())
        if job.state == "queued":
            self._q.put(job.id)
        return job

    def approve(self, job_id: str) -> Job:
        job = self._get(job_id)
        if job.state != "awaiting_approval":
            raise ValueError(f"job {job_id} is {job.state}, not awaiting_approval")
        self._check_budget(job.slug, 0.0)  # estimate already committed
        job.state = "queued"
        self._ledger(job)
        self.emit(job.slug, "job", job.public())
        self._q.put(job.id)
        return job

    def cancel(self, job_id: str) -> Job:
        job = self._get(job_id)
        if job.state in ("queued", "awaiting_approval"):
            job.state = "canceled"
            job.completed_at = time.time()
            self._ledger(job)
            self.emit(job.slug, "job", job.public())
        elif job.state == "running":
            job.cancel_requested = True  # cooperative; handler polls ctx.cancelled()
            self.emit(job.slug, "log",
                      {"job_id": job.id, "msg": "cancel requested (cooperative)"})
        return job

    def _get(self, job_id: str) -> Job:
        with self._jobs_lock:
            job = self.jobs.get(job_id)
        if job is None:
            raise KeyError(f"unknown job {job_id!r}")
        return job

    def for_project(self, slug: str) -> List[dict]:
        with self._jobs_lock:
            return [j.public() for j in self.jobs.values() if j.slug == slug]

    # ── worker loop ──
    def _worker(self):
        while True:
            job_id = self._q.get()
            try:
                self._run_one(job_id)
            except Exception as e:
                # A worker thread must NEVER die (a transient PermissionError
                # from Google Drive locking a file during sync would otherwise
                # silently starve the queue). Record and move on.
                try:
                    with self._jobs_lock:
                        job = self.jobs.get(job_id)
                    if job is not None and job.state == "running":
                        job.state = "failed"
                        job.error = f"job-runner error: {type(e).__name__}: {e}"
                        job.completed_at = time.time()
                        self.emit(job.slug, "job", job.public())
                except Exception:
                    pass

    def _run_one(self, job_id: str):
        with self._jobs_lock:
            job = self.jobs.get(job_id)
        if job is None or job.state != "queued":
            return  # canceled while queued
        try:
            self._check_budget(job.slug, 0.0)
        except (BudgetExceeded, KeyError) as e:
            job.state = "failed"
            job.error = str(e)
            job.completed_at = time.time()
            self._ledger(job)
            self.emit(job.slug, "job", job.public())
            return
        job.state = "running"
        job.started_at = time.time()
        self._ledger(job)
        self.emit(job.slug, "job", job.public())
        ctx = JobCtx(self, job)
        try:
            result = self._handlers[job.kind](ctx, job.params)
            job.state = "canceled" if job.cancel_requested else "completed"
            job.result = result if isinstance(result, dict) else {}
        except Exception as e:
            err_txt = f"{type(e).__name__}: {e}"
            # v1.1: TRANSIENT failures auto-requeue ONCE (30s delay) — never
            # billing/validation errors, never cancellations, never twice.
            transient = any(m in err_txt.lower() for m in (
                "downstream", "service unavailable", "timeout", "connection",
                "reset", "temporarily", "429", "500", "502", "503", "504"))
            billing_like = ("billing" in err_txt.lower()
                            or "exhausted balance" in err_txt.lower())
            if (transient and not billing_like and not job.cancel_requested
                    and job.auto_retries < 1):
                job.auto_retries += 1
                job.state = "queued"
                job.error = None
                self.emit(job.slug, "log",
                          {"job_id": job.id,
                           "msg": f"transient failure ({err_txt[:90]}) — "
                                  f"auto-retrying in 30s (1/1)"})
                self._ledger(job)
                self.emit(job.slug, "job", job.public())
                threading.Timer(30, lambda: self._q.put(job.id)).start()
                return
            job.state = "failed"
            job.error = err_txt
        job.completed_at = time.time()
        if job.cost_usd:
            # mirror spend onto the project; money was ALREADY spent at the
            # provider, so retry hard on transient file locking before giving up
            for attempt in range(4):
                try:
                    self.store.mutate(
                        job.slug,
                        lambda p, c=job.cost_usd: setattr(p, "spend_usd",
                                                          p.spend_usd + c),
                        audit=("job", "spend", {"job_id": job.id,
                                                "usd": round(job.cost_usd, 4)}))
                    break
                except Exception as e:
                    if attempt == 3:
                        self.emit(job.slug, "log",
                                  {"job_id": job.id,
                                   "msg": f"!! spend mirror failed (${job.cost_usd:.2f}): {e}"})
                    else:
                        time.sleep(0.5 * (attempt + 1))
        self._ledger(job)
        self.emit(job.slug, "job", job.public())

    def _ledger(self, job: Job) -> None:
        row = job.public()
        row["idempotency_key"] = job.idempotency_key
        row["result"] = job.result
        row["params"] = job.params  # restores approvable jobs across restarts
        try:
            self.store.append_jsonl(job.slug, "jobs.jsonl", row)
        except Exception:
            # never let ledger IO kill a worker; the in-memory state + events
            # remain authoritative until the next successful append
            pass


def _noop_handler(ctx: JobCtx, params: dict) -> dict:
    """M1 test handler: logs, sleeps briefly, honors cancel, optional cost."""
    n = int(params.get("steps", 3))
    for i in range(n):
        if ctx.cancelled():
            ctx.log("noop: cancelled")
            return {"done": i}
        ctx.log(f"noop step {i + 1}/{n}")
        time.sleep(float(params.get("sleep", 0.1)))
    ctx.add_cost(float(params.get("cost", 0.0)))
    return {"done": n}


QUEUE = JobQueue()
