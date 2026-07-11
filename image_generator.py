"""
Image Generator Module
=======================
Generates images from prompts using multiple providers:
  - fal.ai (fal-ai/nano-banana-2 or similar)
  - OpenAI Agents SDK (gpt-image-1)
  - DALL-E direct API

Supports batch generation with progress callbacks and single-image
regeneration for the interactive editor.
"""

import asyncio
import base64
import json
import os
import sys
import threading
import time
import requests
from pathlib import Path
from dataclasses import dataclass, field
from typing import Optional, List, Dict, Any, Tuple, Callable
from concurrent.futures import ThreadPoolExecutor, as_completed

try:
    from dotenv import load_dotenv
    load_dotenv()
except ImportError:
    pass

# ── Optional SDK imports ────────────────────────────────────────────────────

_HAS_OPENAI = False
try:
    from openai import OpenAI
    _HAS_OPENAI = True
except ImportError:
    pass

_HAS_AGENTS_SDK = False
try:
    from agents import Agent, Runner, ImageGenerationTool
    _HAS_AGENTS_SDK = True
except ImportError:
    try:
        from agents import Agent, Runner
        from agents.tools import ImageGenerationTool
        _HAS_AGENTS_SDK = True
    except ImportError:
        pass

_HAS_FAL = False
try:
    import fal_client
    _HAS_FAL = True
except ImportError:
    pass

_HAS_PIL = False
try:
    from PIL import Image, ImageDraw, ImageFont
    _HAS_PIL = True
except ImportError:
    pass


# =============================================================================
# CONFIG
# =============================================================================

@dataclass
class ImageGenConfig:
    """Configuration for image generation."""

    # Provider: "fal", "openai", "dalle"
    provider: str = "fal"

    # OpenAI / DALL-E settings
    image_model: str = "gpt-image-1"
    image_size: str = "1536x1024"
    image_quality: str = "high"
    agent_model: str = "gpt-4o"

    # fal.ai settings
    fal_model: str = "fal-ai/nano-banana-2"
    fal_edit_model: str = "fal-ai/nano-banana-pro/edit"
    fal_aspect_ratio: str = "16:9"
    fal_output_format: str = "png"
    fal_resolution: str = "2K"
    fal_num_images: int = 1
    fal_enable_safety_checker: bool = True
    # gpt-image-2/edit specific (kept for optional future swap via config override)
    fal_gptimage_size: str = "landscape_16_9"
    fal_gptimage_quality: str = "high"

    # Behavior
    video_resolution: tuple = (1920, 1080)
    max_images: int = 100
    skip_existing: bool = True
    concurrency: int = 5


def get_available_providers() -> List[str]:
    """Return list of available image generation providers."""
    providers = []
    if _HAS_FAL and os.getenv("FAL_KEY"):
        providers.append("fal")
    if _HAS_AGENTS_SDK and os.getenv("OPENAI_API_KEY"):
        providers.append("openai")
    if _HAS_OPENAI and os.getenv("OPENAI_API_KEY"):
        providers.append("dalle")
    return providers


# =============================================================================
# PLACEHOLDER IMAGES
# =============================================================================

def create_placeholder_image(
    path: Path, text: str = "", resolution: tuple = (1920, 1080)
):
    """Create a placeholder PNG with text overlay."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)

    if not _HAS_PIL:
        # Minimal 1x1 black PNG
        with open(path, "wb") as f:
            f.write(
                b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR"
                b"\x00\x00\x00\x01\x00\x00\x00\x01\x08\x02"
                b"\x00\x00\x00\x90wS\xde\x00\x00\x00\x0cIDATx"
                b"\x9cc\xf8\x0f\x00\x00\x01\x01\x00\x05\x18\xd8N"
                b"\x00\x00\x00\x00IEND\xaeB`\x82"
            )
        return

    w, h = resolution
    img = Image.new("RGB", (w, h), color=(30, 30, 40))
    draw = ImageDraw.Draw(img)

    try:
        font = ImageFont.truetype(
            "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 40)
        small = ImageFont.truetype(
            "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 24)
    except Exception:
        font = ImageFont.load_default()
        small = font

    draw.text((w // 2, h // 2 - 50), "⏳ Placeholder",
              fill=(200, 200, 200), anchor="mm", font=font)
    if text:
        preview = (text[:100] + "...") if len(text) > 100 else text
        draw.text((w // 2, h // 2 + 50), preview,
                  fill=(150, 150, 150), anchor="mm", font=small)
    img.save(path)


# =============================================================================
# PROMPT ASSEMBLY
# =============================================================================

def build_full_prompt(prompt_data: Dict) -> str:
    """Build a complete generation prompt from structured fields."""
    parts = ["Create an image for an explainer video segment."]
    if prompt_data.get("scene_description"):
        parts.append(f"Scene: {prompt_data['scene_description']}")
    if prompt_data.get("detailed_prompt"):
        parts.append(f"Visual Description: {prompt_data['detailed_prompt']}")
    if prompt_data.get("style_application"):
        parts.append(f"Style: {prompt_data['style_application']}")
    if prompt_data.get("mood"):
        parts.append(f"Mood: {prompt_data['mood']}")
    if prompt_data.get("humor_elements"):
        parts.append(f"Humor: {prompt_data['humor_elements']}")
    parts.append(
        "Requirements: high quality, professional, clear concept, "
        "good composition, suitable for educational video."
    )
    return "\n\n".join(parts)


# =============================================================================
# SINGLE IMAGE GENERATION (for regeneration)
# =============================================================================

def generate_single_image(
    prompt_data: Dict,
    output_path: Path,
    config: ImageGenConfig,
    reference_images: Optional[List[Path]] = None,
    log: Optional[Callable[[str], None]] = None,
) -> bool:
    """
    Generate a single image. Returns True on success.
    Used for regenerating individual images in the editor.

    If ``reference_images`` is provided and the provider supports edit mode
    (currently: fal), the model composes using those images as references.
    """
    output_path = Path(output_path)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    provider = config.provider.lower()
    refs = [Path(p) for p in (reference_images or []) if Path(p).exists()]

    try:
        if provider == "fal":
            if refs:
                return _gen_single_fal_edit(prompt_data, output_path, config, refs)
            return _gen_single_fal(prompt_data, output_path, config)
        elif provider == "openai" and _HAS_AGENTS_SDK:
            return asyncio.run(
                _gen_single_openai_agent(prompt_data, output_path, config))
        elif provider in ("dalle", "openai") and _HAS_OPENAI:
            return _gen_single_dalle(prompt_data, output_path, config)
        else:
            return False
    except (FalBillingError, FalTimeoutError):
        # Actionable account-level failures must reach the batch loop so it can
        # ABORT the run with one clear message — never swallow into False.
        raise
    except Exception as e:
        msg = f"Image generation failed: {e}"
        print(msg)
        if log is not None:
            try:
                log(msg)  # surface the REASON to the caller's job log, not
            except Exception:  # just the server console
                pass
        if is_billing_error(e):
            raise FalBillingError(
                f"fal.ai credits/billing failure: {e} — top up at "
                f"https://fal.ai/dashboard/billing and re-run this step.") from e
        return False


# =============================================================================
# GUARDED FAL CALLS — timeout + billing classification (2026-07-05)
# =============================================================================
# Failure mode this exists for: when a fal.ai account runs out of credits the
# API either rejects the call (402/403 "Exhausted balance" / locked account) or
# accepts it into the queue where it NEVER runs — and fal_client.subscribe then
# blocks forever, which reads as a hung media step. Every subscribe goes through
# fal_subscribe_guarded: a hard per-call timeout, and billing-flavored errors
# are re-raised as FalBillingError so batch loops can ABORT the whole run with
# one clear "top up your credits" message instead of grinding through dozens of
# doomed generations.

class FalBillingError(RuntimeError):
    """fal.ai declined (or never ran) a job for account/billing reasons —
    exhausted balance, locked account, payment required. Batches should abort
    immediately and tell the user to top up."""


class FalTimeoutError(RuntimeError):
    """A fal call exceeded its hard deadline (queued but never executed —
    the classic symptom of an out-of-credit account)."""


FAL_IMAGE_TIMEOUT_SEC = 300    # a single image gen should never take 5 minutes
FAL_VIDEO_TIMEOUT_SEC = 1200   # i2v clips legitimately take minutes; 20 min cap

_BILLING_MARKERS = (
    "exhausted balance", "balance is exhausted", "insufficient credit",
    "insufficient balance", "out of credit", "payment required", "billing",
    "user is locked", "account is locked", "locked account",
)


def is_billing_error(exc_or_text) -> bool:
    """Heuristic: does this exception/text smell like a credits/billing problem?
    NOTE 402/403 must match as standalone status codes, never as raw
    substrings — a ByteDance request id containing '...8340...' once
    classified a transient ref-fetch timeout as billing (2026-07-06)."""
    import re as _re
    txt = str(exc_or_text).lower()
    if any(m in txt for m in _BILLING_MARKERS):
        return True
    # hex-safe: require non-alphanumeric neighbors (request ids are hex runs)
    return bool(_re.search(r"(?<![0-9a-z])(402|403)(?![0-9a-z])", txt))


_SAFETY_MARKERS = ("may contain", "flagged", "safety checker", "content policy",
                   "nsfw", "safety_checker", "content_moderation")


def is_safety_rejection(exc_or_text) -> bool:
    """fal's safety checker rejected an INPUT image (commonly: human faces in
    reference/i2v images — t2v happily generates people, inputs are strict)."""
    txt = str(exc_or_text).lower()
    return any(m in txt for m in _SAFETY_MARKERS)


def fal_subscribe_guarded(model: str, arguments: Dict, *, timeout_sec: float,
                          with_logs: bool = False, on_queue_update=None):
    """fal_client.subscribe with a hard deadline and billing classification.
    Runs the blocking subscribe on a daemon thread; raises FalTimeoutError when
    the deadline passes (the orphaned daemon thread cannot block process exit),
    FalBillingError for credits/account errors, or the original exception."""
    box: Dict[str, Any] = {}

    def _run():
        try:
            kwargs = {"arguments": arguments, "with_logs": with_logs}
            if on_queue_update is not None:
                kwargs["on_queue_update"] = on_queue_update
            box["result"] = fal_client.subscribe(model, **kwargs)
        except Exception as e:  # classified by the caller thread below
            box["error"] = e

    t = threading.Thread(target=_run, daemon=True)
    t.start()
    t.join(timeout_sec)
    if t.is_alive():
        raise FalTimeoutError(
            f"fal call to {model} exceeded {timeout_sec:.0f}s — the job queued "
            f"but never ran. This usually means the fal.ai account is out of "
            f"credits (https://fal.ai/dashboard/billing).")
    if "error" in box:
        e = box["error"]
        if is_billing_error(e):
            raise FalBillingError(
                f"fal.ai credits/billing failure: {e} — top up at "
                f"https://fal.ai/dashboard/billing and re-run this step "
                f"(already-generated assets are kept).") from e
        raise e
    return box.get("result")


def _gen_single_fal(prompt_data: Dict, output_path: Path, config: ImageGenConfig) -> bool:
    if not _HAS_FAL or not os.getenv("FAL_KEY"):
        return False

    prompt = prompt_data.get("detailed_prompt", "")
    style = prompt_data.get("style_application", "")
    mood = prompt_data.get("mood", "")
    full = prompt
    if style: full += f" Style: {style}"
    if mood: full += f" Mood: {mood}"

    result = fal_subscribe_guarded(
        config.fal_model,
        {
            "prompt": full,
            "num_images": 1,
            "aspect_ratio": config.fal_aspect_ratio,
            "output_format": config.fal_output_format,
            "resolution": config.fal_resolution,
            "enable_safety_checker": config.fal_enable_safety_checker,
        },
        timeout_sec=FAL_IMAGE_TIMEOUT_SEC,
    )
    url = _extract_fal_url(result)
    if url:
        resp = requests.get(url, timeout=60)
        if resp.status_code == 200:
            _write_bytes(output_path, resp.content)
            return True
    return False


def _gen_single_fal_edit(
    prompt_data: Dict,
    output_path: Path,
    config: ImageGenConfig,
    reference_images: List[Path],
) -> bool:
    """Generate via a fal edit model with reference images.

    Dispatches on ``config.fal_edit_model`` because different models accept
    different argument shapes (nano-banana takes aspect_ratio/resolution;
    gpt-image-2 takes image_size/quality).
    """
    if not _HAS_FAL or not os.getenv("FAL_KEY"):
        return False

    prompt = prompt_data.get("detailed_prompt", "")
    style = prompt_data.get("style_application", "")
    mood = prompt_data.get("mood", "")
    full = prompt
    if style: full += f" Style: {style}"
    if mood: full += f" Mood: {mood}"

    image_urls = []
    for ref in reference_images:
        try:
            image_urls.append(fal_client.upload_file(str(ref)))
        except Exception as e:
            print(f"Failed to upload reference {ref}: {e}")
            return False

    model = config.fal_edit_model
    if "gpt-image-2" in model:
        arguments = {
            "prompt": full,
            "image_urls": image_urls,
            "num_images": 1,
            "image_size": config.fal_gptimage_size,
            "quality": config.fal_gptimage_quality,
            "output_format": config.fal_output_format,
        }
    else:
        # nano-banana-pro/edit and similar
        arguments = {
            "prompt": full,
            "image_urls": image_urls,
            "num_images": 1,
            "aspect_ratio": config.fal_aspect_ratio,
            "output_format": config.fal_output_format,
            "resolution": config.fal_resolution,
            "enable_safety_checker": config.fal_enable_safety_checker,
        }

    result = fal_subscribe_guarded(model, arguments,
                                   timeout_sec=FAL_IMAGE_TIMEOUT_SEC)
    url = _extract_fal_url(result)
    if url:
        resp = requests.get(url, timeout=60)
        if resp.status_code == 200:
            _write_bytes(output_path, resp.content)
            return True
    return False


async def _gen_single_openai_agent(
    prompt_data: Dict, output_path: Path, config: ImageGenConfig
) -> bool:
    agent = Agent(
        name="ImageGenerator",
        instructions="Generate a high-quality image for an educational explainer video.",
        model=config.agent_model,
        tools=[ImageGenerationTool(tool_config={
            "type": "image_generation",
            "quality": config.image_quality,
            "model": config.image_model,
            "size": config.image_size,
        })],
    )
    sem = asyncio.Semaphore(1)
    return await _gen_one_agent(agent, build_full_prompt(prompt_data), output_path, sem)


def _gen_single_dalle(prompt_data: Dict, output_path: Path, config: ImageGenConfig) -> bool:
    client = OpenAI()
    prompt = prompt_data.get("detailed_prompt", "")
    style = prompt_data.get("style_application", "")
    full = f"{prompt}. Style: {style}"[:4000]

    resp = client.images.generate(
        model="dall-e-3", prompt=full, size="1792x1024", quality="standard", n=1)
    img_bytes = requests.get(resp.data[0].url).content
    _write_bytes(output_path, img_bytes)
    return True


# =============================================================================
# BATCH IMAGE GENERATION
# =============================================================================

def generate_all_images(
    image_prompts: List[Dict],
    images_dir: Path,
    config: ImageGenConfig,
    progress_callback: Optional[Callable[[str], None]] = None,
) -> Dict[str, str]:
    """
    Generate all images. Returns dict mapping prompt_id → image_path.
    Skips existing images if config.skip_existing is True.
    """
    images_dir = Path(images_dir)
    images_dir.mkdir(parents=True, exist_ok=True)

    def log(msg: str):
        if progress_callback:
            progress_callback(msg)

    provider = config.provider.lower()
    prompts = image_prompts[:config.max_images]

    # Partition into existing and to-generate
    generated: Dict[str, str] = {}
    to_gen: List[Tuple[int, Dict]] = []

    for i, pd in enumerate(prompts):
        pid = pd.get("prompt_id", f"img_{i+1:03d}")
        path = images_dir / f"{pid}.png"
        if config.skip_existing and path.exists():
            generated[pid] = str(path)
        else:
            to_gen.append((i, pd))

    log(f"Total: {len(prompts)} | Existing: {len(generated)} | To generate: {len(to_gen)}")

    if not to_gen:
        log("All images already exist!")
        return generated

    log(f"Provider: {provider} | Concurrency: {config.concurrency}")

    if provider == "fal":
        result = _batch_fal(to_gen, images_dir, config, log)
    elif provider == "openai" and _HAS_AGENTS_SDK:
        result = asyncio.run(_batch_openai(to_gen, images_dir, config, log))
    else:
        result = _batch_dalle(to_gen, images_dir, config, log)

    generated.update(result)

    # Fill any remaining with placeholders
    for i, pd in enumerate(prompts):
        pid = pd.get("prompt_id", f"img_{i+1:03d}")
        path = images_dir / f"{pid}.png"
        if pid not in generated:
            create_placeholder_image(path, pd.get("scene_description", ""),
                                     config.video_resolution)
            generated[pid] = str(path)

    log(f"Complete: {len(generated)} images ready")
    return generated


def _batch_fal(
    to_gen: List[Tuple[int, Dict]], images_dir: Path,
    config: ImageGenConfig, log: Callable,
) -> Dict[str, str]:
    if not _HAS_FAL or not os.getenv("FAL_KEY"):
        log("fal.ai unavailable — falling back to DALL-E")
        return _batch_dalle(to_gen, images_dir, config, log)

    generated = {}
    total = len(to_gen)

    def _gen_one(task):
        i, pd = task
        pid = pd.get("prompt_id", f"img_{i+1:03d}")
        path = images_dir / f"{pid}.png"
        prompt = pd.get("detailed_prompt", "")
        style = pd.get("style_application", "")
        mood = pd.get("mood", "")
        full = prompt
        if style: full += f" Style: {style}"
        if mood: full += f" Mood: {mood}"

        try:
            result = fal_client.subscribe(
                config.fal_model,
                arguments={
                    "prompt": full, "num_images": 1,
                    "aspect_ratio": config.fal_aspect_ratio,
                    "output_format": config.fal_output_format,
                    "resolution": config.fal_resolution,
                    "enable_safety_checker": config.fal_enable_safety_checker,
                },
                with_logs=False,
            )
            url = _extract_fal_url(result)
            if url:
                resp = requests.get(url, timeout=60)
                if resp.status_code == 200:
                    _write_bytes(path, resp.content)
                    return pid, str(path), True, ""
            return pid, str(path), False, "No image URL"
        except Exception as e:
            return pid, str(path), False, str(e)[:80]

    ok_count = 0
    with ThreadPoolExecutor(max_workers=config.concurrency) as pool:
        futures = {pool.submit(_gen_one, t): t for t in to_gen}
        done = 0
        for fut in as_completed(futures):
            pid, path, ok, err = fut.result()
            done += 1
            if ok:
                generated[pid] = path
                ok_count += 1
                log(f"[{done}/{total}] ✓ {pid}")
            else:
                log(f"[{done}/{total}] ✗ {pid}: {err}")
                create_placeholder_image(
                    Path(path),
                    futures[fut][1].get("scene_description", ""),
                    config.video_resolution,
                )
                generated[pid] = path

    log(f"Generated: {ok_count}/{total}")
    return generated


async def _batch_openai(
    to_gen: List[Tuple[int, Dict]], images_dir: Path,
    config: ImageGenConfig, log: Callable,
) -> Dict[str, str]:
    agent = Agent(
        name="ImageGenerator",
        instructions="Generate high-quality images for educational explainer videos.",
        model=config.agent_model,
        tools=[ImageGenerationTool(tool_config={
            "type": "image_generation",
            "quality": config.image_quality,
            "model": config.image_model,
            "size": config.image_size,
        })],
    )
    sem = asyncio.Semaphore(config.concurrency)
    generated = {}
    total = len(to_gen)

    async def _run(idx, i, pd):
        pid = pd.get("prompt_id", f"img_{i+1:03d}")
        path = images_dir / f"{pid}.png"
        ok = await _gen_one_agent(agent, build_full_prompt(pd), path, sem)
        return pid, str(path), ok

    tasks = [asyncio.create_task(_run(idx, i, pd)) for idx, (i, pd) in enumerate(to_gen)]
    results = await asyncio.gather(*tasks)

    ok_count = 0
    for idx, (pid, path, ok) in enumerate(results):
        if ok:
            generated[pid] = path
            ok_count += 1
            log(f"[{idx+1}/{total}] ✓ {pid}")
        else:
            log(f"[{idx+1}/{total}] ✗ {pid}")
            create_placeholder_image(
                Path(path),
                to_gen[idx][1].get("scene_description", ""),
                config.video_resolution,
            )
            generated[pid] = path

    log(f"Generated: {ok_count}/{total}")
    return generated


def _batch_dalle(
    to_gen: List[Tuple[int, Dict]], images_dir: Path,
    config: ImageGenConfig, log: Callable,
) -> Dict[str, str]:
    if not _HAS_OPENAI:
        log("OpenAI SDK not available")
        return {}

    client = OpenAI()
    generated = {}
    total = len(to_gen)

    for done, (i, pd) in enumerate(to_gen, 1):
        pid = pd.get("prompt_id", f"img_{i+1:03d}")
        path = images_dir / f"{pid}.png"
        prompt = pd.get("detailed_prompt", "")
        style = pd.get("style_application", "")
        full = f"{prompt}. Style: {style}"[:4000]

        try:
            resp = client.images.generate(
                model="dall-e-3", prompt=full, size="1792x1024",
                quality="standard", n=1)
            img_bytes = requests.get(resp.data[0].url).content
            _write_bytes(path, img_bytes)
            generated[pid] = str(path)
            log(f"[{done}/{total}] ✓ {pid}")
            time.sleep(1)
        except Exception as e:
            log(f"[{done}/{total}] ✗ {pid}: {str(e)[:60]}")
            create_placeholder_image(path, pd.get("scene_description", ""),
                                     config.video_resolution)
            generated[pid] = str(path)

    return generated


# =============================================================================
# SHARED HELPERS
# =============================================================================

def _write_bytes(path: Path, data: bytes):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "wb") as f:
        f.write(data)


def _extract_fal_url(result: dict) -> Optional[str]:
    if not isinstance(result, dict):
        return None
    for key in ("images", "image", "output"):
        val = result.get(key)
        if val is None: continue
        if isinstance(val, list) and val: val = val[0]
        if isinstance(val, dict): return val.get("url")
        if isinstance(val, str): return val
    return None


async def _gen_one_agent(agent, prompt: str, output_path: Path, sem) -> bool:
    try:
        async with sem:
            result = await Runner.run(agent, prompt)
        for item in getattr(result, "new_items", []) or []:
            raw = getattr(item, "raw_item", None)
            if getattr(raw, "type", None) == "image_generation_call":
                img_b64 = getattr(raw, "result", None)
                if img_b64:
                    data = base64.b64decode(img_b64)
                    _write_bytes(output_path, data)
                    return True
        return False
    except Exception:
        return False


# =============================================================================
# UTILITIES
# =============================================================================

def get_image_status(image_prompts: List[Dict], images_dir: Path) -> Dict[str, dict]:
    """
    Check generation status for all prompts.
    Returns dict of prompt_id → {exists, path, size_kb}.
    """
    images_dir = Path(images_dir)
    status = {}
    for i, pd in enumerate(image_prompts):
        pid = pd.get("prompt_id", f"img_{i+1:03d}")
        path = images_dir / f"{pid}.png"
        exists = path.exists()
        size_kb = path.stat().st_size / 1024 if exists else 0
        status[pid] = {
            "exists": exists,
            "path": str(path),
            "size_kb": round(size_kb, 1),
        }
    return status
