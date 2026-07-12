"""Shared LLM layer for the Commercial Creator agents.

One function — call_structured() — implementing the house rules for
claude-fable-5 (the app-wide default, memory 2026-07-01):
  * NEVER send `thinking` or `temperature` (fable rejects both; thinking is
    always on server-side).
  * Responses may open with thinking blocks — find the tool_use block, never
    read content[0].text.
  * stop_reason == "refusal" is possible — we opt into SERVER-SIDE FALLBACKS
    (betas=["server-side-fallback-2026-06-01"] + extra_body fallbacks to
    claude-opus-4-8) so a safety false-positive transparently re-serves.
  * Structured output via a forced tool call with the target JSON schema —
    validation happens at the tool layer so the model retries on mismatch.

Vision: pass `images` as local file paths; they are attached as base64 blocks
(intake reads product photos).
"""
from __future__ import annotations

import base64
import mimetypes
import os
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

import anthropic

# Configurable via env; defaults to Claude Fable 5. Any Claude model works —
# call_structured never sends thinking/temperature (required-omitted for
# fable, harmless defaults elsewhere), and the server-side refusal fallback
# is only attached for fable/mythos models (_wants_fallback).
DEFAULT_MODEL = os.getenv("ANTHROPIC_MODEL", "claude-fable-5")
FALLBACK_MODEL = os.getenv("ANTHROPIC_FALLBACK_MODEL", "claude-opus-4-8")
_FALLBACK_BETA = "server-side-fallback-2026-06-01"

_client: Optional[anthropic.Anthropic] = None


def client() -> anthropic.Anthropic:
    global _client
    if _client is None:
        _client = anthropic.Anthropic(api_key=os.environ["ANTHROPIC_API_KEY"])
    return _client


def _wants_fallback(model: str) -> bool:
    return "fable" in model or "mythos" in model


_VISION_MAX_PX = 1024  # rubric judging doesn't need full-res (cost fix 2026-07-12)


def _image_block(path: Path) -> dict:
    """Attach an image, downscaled to <=1024px on the long edge — vision
    token cost scales with pixels, and full-res anchors/frames were a large
    silent input cost across judge calls."""
    mime = mimetypes.guess_type(str(path))[0] or "image/png"
    data = path.read_bytes()
    try:
        import io
        from PIL import Image
        im = Image.open(io.BytesIO(data))
        if max(im.size) > _VISION_MAX_PX:
            scale = _VISION_MAX_PX / max(im.size)
            im = im.convert("RGB").resize(
                (round(im.width * scale), round(im.height * scale)))
            buf = io.BytesIO()
            im.save(buf, format="JPEG", quality=88)
            data, mime = buf.getvalue(), "image/jpeg"
    except Exception:
        pass  # unreadable/odd format: send as-is
    return {"type": "image",
            "source": {"type": "base64", "media_type": mime,
                       "data": base64.b64encode(data).decode()}}


def call_structured(*, system: str, user: str, tool_name: str,
                    tool_description: str, schema: Dict[str, Any],
                    images: Optional[List[Path]] = None,
                    model: str = DEFAULT_MODEL, max_tokens: int = 8000,
                    log: Callable[[str], None] = lambda m: None) -> dict:
    """One structured call: JSON in, schema-validated dict out."""
    content: List[dict] = []
    for p in (images or [])[:8]:
        p = Path(p)
        if p.exists() and p.stat().st_size < 8_000_000:
            content.append(_image_block(p))
    content.append({"type": "text", "text": user})

    kwargs: Dict[str, Any] = dict(
        model=model,
        max_tokens=max_tokens,
        system=system,
        messages=[{"role": "user", "content": content}],
        tools=[{"name": tool_name, "description": tool_description,
                "input_schema": schema}],
        tool_choice={"type": "tool", "name": tool_name},
    )
    if _wants_fallback(model):
        kwargs["betas"] = [_FALLBACK_BETA]
        kwargs["extra_body"] = {"fallbacks": [{"model": FALLBACK_MODEL}]}
        resp = client().beta.messages.create(**kwargs)
    else:
        resp = client().messages.create(**kwargs)

    if getattr(resp, "stop_reason", None) == "refusal":
        raise RuntimeError(
            f"{tool_name}: request refused by safety classifiers even after "
            f"fallback; reword the inputs.")
    for block in resp.content or []:
        if getattr(block, "type", None) == "tool_use":
            log(f"{tool_name}: ok "
                f"({resp.usage.input_tokens}in/{resp.usage.output_tokens}out, "
                f"{getattr(resp, 'model', model)})")
            return dict(block.input)
    raise RuntimeError(f"{tool_name}: no tool_use block in response "
                       f"(stop_reason={getattr(resp, 'stop_reason', '?')})")
