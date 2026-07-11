"""JSON-per-project store with SINGLE-WRITER discipline.

Why single-writer (M1 review finding): the generation job queue completes
jobs on multiple worker threads, and no app in this workspace ever had more
than one writer per project file. ALL mutations — API handlers and job
workers alike — go through Store.mutate(), which serializes them onto ONE
writer thread; readers get lock-free snapshots from the in-memory cache.

Layout:
  commercial_projects/<slug>/project.json    the Project model
  commercial_projects/<slug>/events.jsonl    audit: gate approvals, edits, jobs
  commercial_projects/<slug>/jobs.jsonl      job ledger (written by jobs.py
                                             THROUGH store.append_jsonl)
  commercial_projects/<slug>/media/...       clips/keyframes/frames/renders

The store is deliberately swap-friendly: nothing outside this module touches
the filesystem, so SQLite can replace it later without touching callers.
"""
from __future__ import annotations

import json
import queue
import re
import threading
import time
from concurrent.futures import Future
import os
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

from .models import Project

ROOT = Path(os.getenv("COMMERCIAL_PROJECTS_DIR",
                      Path(__file__).parent.parent / "commercial_projects"))

# Slugs are URL path segments AND directory names — validate everywhere so a
# crafted slug can never traverse out of the store root.
_SLUG_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,63}$")


def _slugify(name: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "-", (name or "").lower()).strip("-")
    return s or f"project-{int(time.time())}"


def valid_slug(slug: str) -> bool:
    return bool(_SLUG_RE.match(slug or ""))


class Store:
    def __init__(self, root: Path = ROOT):
        self.root = Path(root)
        self.root.mkdir(parents=True, exist_ok=True)
        self._cache: Dict[str, Project] = {}
        self._cache_lock = threading.Lock()  # guards the dict, not the objects
        self._writeq: "queue.Queue[tuple]" = queue.Queue()
        self._writer = threading.Thread(target=self._writer_loop, daemon=True,
                                        name="commercial-store-writer")
        self._writer.start()

    # ── paths ──
    def project_dir(self, slug: str) -> Path:
        if not valid_slug(slug):
            raise KeyError(f"invalid slug {slug!r}")
        return self.root / slug

    def _pj(self, slug: str) -> Path:
        return self.project_dir(slug) / "project.json"

    # ── reads (lock-free snapshots off the cache) ──
    def list_slugs(self) -> List[str]:
        return sorted(p.parent.name for p in self.root.glob("*/project.json"))

    def load(self, slug: str) -> Optional[Project]:
        """INTERNAL/scalar use: returns the live cached object. Reading scalar
        fields (spend_usd, budget_cap_usd, stage) is safe; SERIALIZING it is
        NOT — the writer thread may be mutating it. Use view()/snapshot() for
        any full read that leaves this module."""
        if not valid_slug(slug):
            return None
        with self._cache_lock:
            proj = self._cache.get(slug)
        if proj is not None:
            return proj
        pj = self._pj(slug)
        if not pj.exists():
            return None
        proj = Project.model_validate_json(pj.read_text(encoding="utf-8"))
        with self._cache_lock:
            self._cache.setdefault(slug, proj)
            return self._cache[slug]

    def view(self, slug: str, fn: Optional[Callable[[Project], Any]] = None) -> Any:
        """Consistent READ executed on the writer thread (so it can never
        observe a half-applied mutation). Returns fn(project) — or the full
        model dump when fn is None. None for unknown slugs."""
        def _do():
            proj = self.load(slug)
            if proj is None:
                return None
            return fn(proj) if fn else proj.model_dump(mode="json")
        return self._run_on_writer(_do)

    def snapshot(self, slug: str) -> Optional[dict]:
        return self.view(slug)

    # ── writes (ALL of them go through the writer thread) ──
    def _writer_loop(self):
        while True:
            fut, fn = self._writeq.get()
            try:
                fut.set_result(fn())
            except Exception as e:  # the future carries the error to the caller
                fut.set_exception(e)

    def _run_on_writer(self, fn: Callable[[], Any]) -> Any:
        if threading.current_thread() is self._writer:
            return fn()  # re-entrant mutate from within a mutation
        fut: Future = Future()
        self._writeq.put((fut, fn))
        return fut.result(timeout=30)

    def create(self, name: str, **fields) -> Project:
        def _do():
            slug = _slugify(name)
            base = slug
            n = 2
            while self._pj(slug).exists():
                slug = f"{base}-{n}"
                n += 1
            proj = Project(slug=slug, name=name or slug, **fields)
            self.project_dir(slug).mkdir(parents=True, exist_ok=True)
            (self.project_dir(slug) / "media").mkdir(exist_ok=True)
            self._persist(proj)
            with self._cache_lock:
                self._cache[slug] = proj
            self.audit(slug, "project", "created", {"name": proj.name},
                       _on_writer=True)
            return proj
        return self._run_on_writer(_do)

    def mutate(self, slug: str, fn: Callable[[Project], Any],
               audit: Optional[tuple] = None) -> Any:
        """Apply fn(project) on the writer thread, persist, optionally audit.
        fn's return value is returned to the caller. Raises KeyError for an
        unknown slug; exceptions inside fn propagate (nothing is persisted)."""
        def _do():
            proj = self.load(slug)
            if proj is None:
                raise KeyError(f"unknown project {slug!r}")
            try:
                result = fn(proj)
            except Exception:
                # fn may have half-mutated the cached object before raising —
                # drop the cache entry so the next read reloads clean disk state.
                with self._cache_lock:
                    self._cache.pop(slug, None)
                raise
            proj.updated_at = time.time()
            self._persist(proj)
            if audit:
                entity, action, payload = audit
                self.audit(slug, entity, action, payload, _on_writer=True)
            return result
        return self._run_on_writer(_do)

    def _persist(self, proj: Project) -> None:
        pj = self._pj(proj.slug)
        tmp = pj.with_suffix(".json.tmp")
        tmp.write_text(proj.model_dump_json(indent=1), encoding="utf-8")
        tmp.replace(pj)  # atomic on the same volume

    # ── append-only logs (audit + job ledger) ──
    def append_jsonl(self, slug: str, filename: str, row: dict) -> None:
        def _do():
            path = self.project_dir(slug) / filename
            with path.open("a", encoding="utf-8") as f:
                f.write(json.dumps(row, ensure_ascii=False) + "\n")
        self._run_on_writer(_do)

    def read_jsonl(self, slug: str, filename: str) -> List[dict]:
        path = self.project_dir(slug) / filename
        if not path.exists():
            return []
        rows = []
        for line in path.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if line:
                try:
                    rows.append(json.loads(line))
                except json.JSONDecodeError:
                    continue  # torn tail line from a crash — skip
        return rows

    def audit(self, slug: str, entity: str, action: str,
              payload: Optional[dict] = None, _on_writer: bool = False) -> None:
        row = {"ts": time.time(), "entity": entity, "action": action,
               "payload": payload or {}}
        if _on_writer:
            path = self.project_dir(slug) / "events.jsonl"
            with path.open("a", encoding="utf-8") as f:
                f.write(json.dumps(row, ensure_ascii=False) + "\n")
        else:
            self.append_jsonl(slug, "events.jsonl", row)


# module-level default store (the server + jobs share it)
STORE = Store()
