"""Intake Agent: raw description + product images + optional URL text -> Brief.

Hard rules baked in (research §3): index-card brevity, extract don't invent,
exactly ONE value proposition, CTA in operational language, compliance
guardrails belong in the brief.
"""
from __future__ import annotations

from pathlib import Path
from typing import Callable, List, Optional

from .llm import call_structured

_SYSTEM = """You are the INTAKE strategist for a commercial-production studio.
You turn a founder's raw product description (and product photos / listing
text when provided) into a CREATIVE BRIEF that fits on an index card.

Rules — non-negotiable:
- EXTRACT, don't invent: every claim must trace to the input. If proof
  (reviews, stats, demo-able behavior) isn't in the input, leave proof empty
  rather than fabricating.
- ONE value proposition. One clear specific claim beats three vague ones
  ("the fastest way to X" beats "the only tool that does X, Y and Z").
- The CTA is ONE action in operational language ("Create your first ad
  today", not "Learn more").
- Audience = who exactly + the pain they feel, one sentence each.
- Tone is a short phrase (urgent / confident / friendly / aspirational...).
- guardrails: prohibited or risky claims you can see (health/finance/absolute
  superlatives without proof), plus required disclosures if any.
- presentation: recommend how much on-screen text furniture the final cut
  should carry, from the BRAND and PRODUCT: "cinematic" (emotional, premium,
  story-led brands — no lower-third labels, film-title end card),
  "informational" (feature-led, utility, direct-response products — labeled
  sections + CTA button end card), or "balanced" (labels only where the demo
  needs them). One word + a one-line why.
- Brevity: the whole brief must read in 30 seconds."""

SCHEMA = {
    "type": "object",
    "properties": {
        "product_truth": {
            "type": "object",
            "properties": {
                "what": {"type": "string", "description": "What the product IS, one sentence."},
                "core_benefit": {"type": "string", "description": "THE single benefit, one sentence."},
                "proof": {"type": "string", "description": "Available proof from the input; empty if none."},
            },
            "required": ["what", "core_benefit"],
        },
        "audience": {"type": "string"},
        "value_prop": {"type": "string"},
        "tone": {"type": "string"},
        "cta": {"type": "string"},
        "guardrails": {"type": "array", "items": {"type": "string"}},
        "presentation": {
            "type": "string",
            "enum": ["cinematic", "balanced", "informational"],
            "description": "Recommended overlay density for this brand."},
        "presentation_why": {"type": "string"},
    },
    "required": ["product_truth", "audience", "value_prop", "tone", "cta",
                 "presentation"],
}


def generate_brief(description: str, *, product_url_text: str = "",
                   images: Optional[List[Path]] = None,
                   target_length_s: int = 30,
                   log: Callable[[str], None] = lambda m: None) -> dict:
    user = (f"TARGET: a {target_length_s}s commercial, 16:9 YouTube.\n\n"
            f"PRODUCT DESCRIPTION (from the founder):\n{description.strip()}\n")
    if product_url_text.strip():
        user += (f"\nPRODUCT PAGE / LISTING TEXT (mine it — the headline is the "
                 f"hook, reviews are the proof):\n{product_url_text[:6000]}\n")
    if images:
        user += f"\n{len(images)} product photo(s) attached — read what the product physically is from them.\n"
    user += "\nProduce the index-card brief."
    return call_structured(system=_SYSTEM, user=user, tool_name="submit_brief",
                           tool_description="Submit the creative brief.",
                           schema=SCHEMA, images=images, log=log)
