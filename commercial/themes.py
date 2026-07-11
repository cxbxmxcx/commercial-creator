"""Theme / style library for Commercial Creator.

A THEME is a user-selectable look for the whole commercial (Micheal's request
2026-07-06): pick a preset or define a custom one. Themes are the friendly
face of the research doc's STYLE RECIPE (§6) — each preset prefills the
recipe (numeric color temps, lens character, environment, palette, grade
intent) plus a prompt fragment that rides verbatim on every keyframe and
video prompt, which is exactly how shot-to-shot consistency is held.

The Reference Agent (M2) seeds its proposed recipe from the project's theme;
the user can then edit any field (edits win over the preset).
"""
from __future__ import annotations

from typing import Dict, Optional

THEMES: Dict[str, dict] = {
    "clean_minimal": {
        "name": "Clean Minimal",
        "description": "Bright seamless studio, soft shadows, generous negative "
                       "space. The confident 'premium tech' look.",
        "recipe": {
            "lighting": "large soft key at 5600K, near-shadowless fill, gentle "
                        "top light; soft contact shadows only",
            "lens": "85mm look, deep focus, no distortion",
            "environment": "seamless off-white studio sweep, product on a low "
                           "matte pedestal",
            "palette": "off-white, warm gray, one restrained brand accent",
            "grade_intent": "airy highlights, clean neutral whites, low contrast",
            "prohibited": ["clutter", "harsh shadows", "lens flares"],
        },
        "prompt_fragment": "minimalist bright studio commercial photography "
                           "style, soft even 5600K lighting, seamless off-white "
                           "backdrop, premium product-launch aesthetic",
    },
    "cinematic_product": {
        "name": "Cinematic Product",
        "description": "Dark dramatic studio, sculpted specular light, macro "
                       "details. The 'hero object' spot.",
        "recipe": {
            "lighting": "hard key at 4300K from 45 degrees, deep shadows, "
                        "specular rim light tracing edges, atmospheric haze",
            "lens": "100mm macro look, shallow depth of field on details, "
                    "rack focus moves",
            "environment": "black void studio with a dark reflective surface",
            "palette": "near-black, gunmetal, one saturated accent glow",
            "grade_intent": "crushed blacks, glossy speculars, high contrast",
            "prohibited": ["flat lighting", "busy backgrounds", "daylight"],
        },
        "prompt_fragment": "dramatic dark studio commercial, sculpted specular "
                           "lighting with rim highlights, black reflective "
                           "surface, cinematic hero-product aesthetic",
    },
    "warm_lifestyle": {
        "name": "Warm Lifestyle",
        "description": "Golden-hour homes and hands-on use. The 'this fits "
                       "your life' feel.",
        "recipe": {
            "lighting": "window key at 3200K golden hour, soft warm fill, "
                        "natural falloff",
            "lens": "35mm look, natural perspective, gentle handheld energy",
            "environment": "lived-in bright home spaces: kitchen counters, "
                           "desks, sofas",
            "palette": "honey, cream, terracotta, soft greens",
            "grade_intent": "warm lifted shadows, film-like softness",
            "prohibited": ["studio backdrops", "cold blue light", "sterile spaces"],
        },
        "prompt_fragment": "warm golden-hour lifestyle commercial, natural "
                           "3200K window light, cozy authentic home setting, "
                           "soft film-like grade",
    },
    "bold_energetic": {
        "name": "Bold & Energetic",
        "description": "Saturated color-block sets, punchy motion, quick cuts. "
                       "The social-first attention grabber.",
        "recipe": {
            "lighting": "punchy even key at 5000K plus colored gel accents",
            "lens": "24mm wide, dynamic angles, whip pans welcome",
            "environment": "solid color-block backdrops that change per beat",
            "palette": "electric blue, hot coral, acid yellow color blocks",
            "grade_intent": "high saturation, crisp contrast, poster-like",
            "prohibited": ["muted tones", "slow drifts", "empty negative space"],
        },
        "prompt_fragment": "bold color-block commercial style, saturated pop "
                           "colors, punchy even lighting, energetic "
                           "social-media ad aesthetic",
    },
    "luxury_noir": {
        "name": "Luxury Noir",
        "description": "Black and gold, macro textures, slow reveals. The "
                       "premium indulgence spot.",
        "recipe": {
            "lighting": "single warm key at 3000K, pools of light in darkness, "
                        "gold-tinted speculars",
            "lens": "macro details, very shallow focus, slow dolly moves",
            "environment": "black silk, dark marble, brushed gold props",
            "palette": "black, champagne gold, deep bronze",
            "grade_intent": "rich blacks, golden highlights, velvet contrast",
            "prohibited": ["bright scenes", "casual settings", "fast motion"],
        },
        "prompt_fragment": "luxury noir commercial aesthetic, black and gold "
                           "palette, warm 3000K pooled lighting, macro texture "
                           "details on dark marble and silk",
    },
    "playful_3d": {
        "name": "Playful 3D",
        "description": "Glossy toy-like 3D world, rounded shapes, friendly "
                       "physics. Great for apps and abstract products.",
        "recipe": {
            "lighting": "bright three-point studio light, soft shadows, "
                        "glossy PBR highlights",
            "lens": "50mm, gentle orbit and push moves",
            "environment": "clean pastel 3D playground with rounded geometry",
            "palette": "pastel mint, coral, butter yellow, sky blue",
            "grade_intent": "clean, bright, toy-commercial cheerfulness",
            "prohibited": ["photorealistic humans", "dark moods", "grit"],
        },
        "prompt_fragment": "glossy stylized 3D render commercial, playful "
                           "rounded shapes, pastel palette, soft studio "
                           "lighting, premium toy-like PBR materials",
    },
    "tech_blueprint": {
        "name": "Tech Blueprint",
        "description": "Dark slate with cyan line-work and data overlays. The "
                       "engineering credibility look.",
        "recipe": {
            "lighting": "cool ambient at 6500K with cyan edge glow accents",
            "lens": "45mm, precise locked-off or slow linear moves",
            "environment": "dark slate surfaces with fine technical line-work "
                           "and subtle grid textures",
            "palette": "slate, cyan, white line-work, amber warnings",
            "grade_intent": "cool precision, glowing accents, clean darks",
            "prohibited": ["warm cozy light", "organic clutter", "handheld shake"],
        },
        "prompt_fragment": "dark technical blueprint commercial style, slate "
                           "surfaces with fine cyan line-work (abstract lines "
                           "and geometry ONLY — never lettering, numerals or "
                           "readable callouts), cool precise 6500K lighting, "
                           "engineering-grade aesthetic",
    },
}

CUSTOM_KEY = "custom"

# Per-theme OVERLAY palette (lower thirds + end card): bar background, accent
# tab, ink. Derived from each theme's world so burned-in text feels native.
OVERLAY_PALETTES: Dict[str, dict] = {
    "clean_minimal": {"bg": "#1D1F24", "accent": "#E8603C", "ink": "#FFFFFF",
                      "kicker_ink": "#FFD9CC"},
    "cinematic_product": {"bg": "#0C0D10", "accent": "#D9A045", "ink": "#F2EFE9",
                          "kicker_ink": "#EFD9AE"},
    "warm_lifestyle": {"bg": "#3A2A1E", "accent": "#E0A83C", "ink": "#FFF6EA",
                       "kicker_ink": "#FFE2B8"},
    "bold_energetic": {"bg": "#141450", "accent": "#FF4D6D", "ink": "#FFFFFF",
                       "kicker_ink": "#FFC2CE"},
    "luxury_noir": {"bg": "#0A0A0C", "accent": "#C9A227", "ink": "#F4EFE3",
                    "kicker_ink": "#E8D9A8"},
    "playful_3d": {"bg": "#28324A", "accent": "#FF8B6A", "ink": "#FFFFFF",
                   "kicker_ink": "#FFE1D6"},
    "tech_blueprint": {"bg": "#0E1620", "accent": "#39C2E8", "ink": "#EAF4FA",
                       "kicker_ink": "#B8E8F7"},
}


def overlay_palette(key: str) -> dict:
    return dict(OVERLAY_PALETTES.get(key) or OVERLAY_PALETTES["clean_minimal"])


def theme_choices() -> list:
    out = [{"key": k, "name": t["name"], "description": t["description"]}
           for k, t in THEMES.items()]
    out.append({"key": CUSTOM_KEY, "name": "Custom",
                "description": "Define your own look — you fill the style "
                               "recipe fields yourself (or edit an agent draft)."})
    return out


def theme_recipe(key: str, custom: Optional[dict] = None) -> dict:
    """The StyleRecipe seed for a theme; custom overrides win field-by-field."""
    base = dict((THEMES.get(key) or {}).get("recipe") or {})
    base.setdefault("identity_tokens", {})
    for k, v in (custom or {}).items():
        if v:
            base[k] = v
    return base


def theme_prompt_fragment(key: str, custom: Optional[dict] = None) -> str:
    if custom and custom.get("prompt_fragment"):
        return str(custom["prompt_fragment"])
    return str((THEMES.get(key) or {}).get("prompt_fragment") or "")
