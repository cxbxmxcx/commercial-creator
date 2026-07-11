"""Seedance model adapters — capability descriptors + guarded generation.

Everything model-specific lives HERE (v1 plan §8: config, not code), with the
M0 spike corrections baked in (commercial_spike/FINDINGS.md):
  * 2.0 has NO seed input (seed is output-only) — promote re-runs the same
    prompt + refs; determinism comes from the reference system.
  * 2.0 duration is a STRING enum ("4".."15" | "auto"); 1.5 takes an int.
  * fast tier caps at 720p; standard offers 1080p/4k.
  * r2v runs 4-6 min per clip and throws transient
    `downstream_service_unavailable` 503s -> patient exponential backoff.
  * fast/image-to-video was NOT verified on the model pages -> endpoint
    FALLBACK list (try fast, fall back to standard on route errors).

All calls go through image_generator.fal_subscribe_guarded (hard timeout +
billing fail-fast).
"""
from __future__ import annotations

import time
from dataclasses import dataclass, field
from typing import Callable, Dict, List, Optional

from image_generator import (
    FAL_VIDEO_TIMEOUT_SEC,
    FalBillingError,
    FalTimeoutError,
    fal_subscribe_guarded,
)

DRAFT, FINAL = "draft", "final"


@dataclass(frozen=True)
class Capabilities:
    key: str
    name: str
    dur_min: int
    dur_max: int
    dur_as_string: bool
    price_per_s: Dict[str, float]          # tier -> $/s (upper bound)
    video_ref_multiplier: float
    tier_resolution: Dict[str, str]        # tier -> resolution
    endpoints: Dict[str, Dict[str, List[str]]]  # route -> tier -> [endpoints, fallbacks...]
    supports_camera_fixed: bool = False
    supports_end_image: bool = True
    routes: tuple = ("t2v", "i2v")


SEEDANCE_15 = Capabilities(
    key="seedance_15", name="Seedance 1.5 Pro",
    dur_min=4, dur_max=12, dur_as_string=False,
    price_per_s={DRAFT: 0.052, FINAL: 0.052},
    video_ref_multiplier=1.0,
    tier_resolution={DRAFT: "480p", FINAL: "720p"},
    endpoints={
        "t2v": {DRAFT: ["fal-ai/bytedance/seedance/v1.5/pro/text-to-video"],
                FINAL: ["fal-ai/bytedance/seedance/v1.5/pro/text-to-video"]},
        "i2v": {DRAFT: ["fal-ai/bytedance/seedance/v1.5/pro/image-to-video"],
                FINAL: ["fal-ai/bytedance/seedance/v1.5/pro/image-to-video"]},
    },
    supports_camera_fixed=True,
    routes=("t2v", "i2v"),
)

SEEDANCE_20 = Capabilities(
    key="seedance_20", name="Seedance 2.0",
    dur_min=4, dur_max=15, dur_as_string=True,
    price_per_s={DRAFT: 0.2419, FINAL: 0.3034},
    video_ref_multiplier=0.6,
    tier_resolution={DRAFT: "480p", FINAL: "720p"},
    endpoints={
        "t2v": {DRAFT: ["bytedance/seedance-2.0/fast/text-to-video",
                        "bytedance/seedance-2.0/text-to-video"],
                FINAL: ["bytedance/seedance-2.0/text-to-video"]},
        "i2v": {DRAFT: ["bytedance/seedance-2.0/fast/image-to-video",   # unverified fast
                        "bytedance/seedance-2.0/image-to-video"],
                FINAL: ["bytedance/seedance-2.0/image-to-video"]},
        "r2v": {DRAFT: ["bytedance/seedance-2.0/reference-to-video"],
                FINAL: ["bytedance/seedance-2.0/reference-to-video"]},
    },
    routes=("t2v", "i2v", "r2v"),
)

ADAPTERS: Dict[str, Capabilities] = {c.key: c for c in (SEEDANCE_15, SEEDANCE_20)}
DEFAULT_ADAPTER = "seedance_20"

# transient fal route errors worth patient retries (M0: r2v 503s cleared in ~15min)
# NOTE partner_validation_failed is DETERMINISTIC, not flaky (bisected
# 2026-07-06): r2v REFERENCE images may not contain photoreal human faces —
# the same images pass as i2v START frames. Stylized 3D characters and
# products pass. Do not retry it; route human shots to i2v instead.
_TRANSIENT_MARKERS = ("downstream_service_unavailable", "downstream service",
                      "service unavailable", "internal server error", "timeout",
                      "while fetching resource",  # partner ref-fetch blip
                      "429", "500", "502", "503", "504")
_ROUTE_MARKERS = ("not found", "404", "no such", "unknown model", "not_found")
RETRY_DELAYS_S = (20, 60, 150)


def price(cap: Capabilities, tier: str, secs: float,
          has_video_refs: bool = False) -> float:
    mult = cap.video_ref_multiplier if has_video_refs else 1.0
    return secs * cap.price_per_s.get(tier, cap.price_per_s[FINAL]) * mult


def clamp_duration(cap: Capabilities, secs: float):
    d = max(cap.dur_min, min(cap.dur_max, int(round(secs))))
    return str(d) if cap.dur_as_string else d


def is_transient_error(exc_or_text) -> bool:
    txt = str(exc_or_text).lower()
    return any(m in txt for m in _TRANSIENT_MARKERS)


POLL_INTERVAL_S = 5
POLL_ERROR_TOLERANCE = 6  # consecutive status-poll failures tolerated


def _submit_and_poll(ep: str, arguments: dict,
                     log: Callable[[str], None],
                     cancelled: Callable[[], bool]) -> dict:
    """fal queue submit + status polling (v1.1 hardening, replaces blocking
    subscribe): cancel actually CANCELS the remote request, transient poll
    errors are tolerated, and the hard deadline still applies."""
    import fal_client
    handle = fal_client.submit(ep, arguments=arguments)
    rid = handle.request_id
    log(f"queued at fal (request {rid})")  # FULL id: remote results stay recoverable
    t0 = time.time()
    poll_errors = 0
    announced_running = False
    while True:
        if cancelled():
            try:
                fal_client.cancel(ep, rid)
                log("remote generation cancelled at fal")
            except Exception:
                pass
            raise RuntimeError("cancelled")
        if time.time() - t0 > FAL_VIDEO_TIMEOUT_SEC:
            try:
                fal_client.cancel(ep, rid)
            except Exception:
                pass
            raise FalTimeoutError(
                f"fal request {rid[:12]}… exceeded "
                f"{FAL_VIDEO_TIMEOUT_SEC:.0f}s — cancelled")
        try:
            st = fal_client.status(ep, rid, with_logs=False)
            poll_errors = 0
        except Exception as e:
            poll_errors += 1
            if poll_errors >= POLL_ERROR_TOLERANCE:
                raise
            log(f"status poll hiccup ({poll_errors}/{POLL_ERROR_TOLERANCE}): "
                f"{str(e)[:70]}")
            time.sleep(POLL_INTERVAL_S)
            continue
        if isinstance(st, fal_client.Completed):
            return fal_client.result(ep, rid) or {}
        if isinstance(st, fal_client.InProgress) and not announced_running:
            announced_running = True
            log(f"fal is generating ({time.time() - t0:.0f}s elapsed)")
        time.sleep(POLL_INTERVAL_S)


def generate(cap: Capabilities, route: str, tier: str, arguments: dict,
             log: Callable[[str], None] = lambda m: None,
             cancelled: Callable[[], bool] = lambda: False) -> dict:
    """Run one generation with endpoint fallback + patient transient retries.
    Returns the raw fal result. Raises FalBillingError immediately (never
    retried) or the last error."""
    from image_generator import is_billing_error
    tiers = cap.endpoints.get(route) or {}
    endpoints = list(tiers.get(tier) or tiers.get(FINAL) or [])
    if not endpoints:
        raise ValueError(f"{cap.key} has no {route} endpoint")
    last: Optional[Exception] = None
    for ep_i, ep in enumerate(endpoints):
        for attempt in range(len(RETRY_DELAYS_S) + 1):
            if cancelled():
                raise RuntimeError("cancelled")
            try:
                t0 = time.time()
                log(f"{cap.name} {route}/{tier} -> {ep}"
                    + (f" (retry {attempt})" if attempt else ""))
                result = _submit_and_poll(ep, arguments, log, cancelled)
                log(f"generated in {time.time() - t0:.0f}s")
                return result or {}
            except (FalBillingError, FalTimeoutError):
                raise  # actionable / already deadline-handled
            except RuntimeError as e:
                if "cancelled" in str(e):
                    raise
                last = e
                txt = str(e).lower()
            except Exception as e:
                if is_billing_error(e):
                    raise FalBillingError(
                        f"fal.ai credits/billing failure: {e} — top up at "
                        f"https://fal.ai/dashboard/billing") from e
                last = e
                txt = str(e).lower()
            if any(m in txt for m in _ROUTE_MARKERS) and ep_i + 1 < len(endpoints):
                log(f"endpoint {ep} unavailable ({txt[:80]}) — falling back")
                break  # next endpoint
            if any(m in txt for m in _TRANSIENT_MARKERS) and attempt < len(RETRY_DELAYS_S):
                delay = RETRY_DELAYS_S[attempt]
                log(f"transient fal error ({txt[:80]}) — retrying in {delay}s")
                time.sleep(delay)
                continue
            # OUTPUT-side "sensitive content" flag is NOISY (2026-07-06: 4-for-4
            # identical retries passed). Exactly one retry; a second flag is real.
            if "sensitive content" in txt and attempt < 1:
                log("output flagged by the noisy content filter — one "
                    "identical retry")
                continue
            raise last
    raise last or RuntimeError("generation failed")
