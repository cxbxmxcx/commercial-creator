"""Music bed via ElevenLabs Music (Micheal's chosen provider, 2026-07-06).

ONE continuous instrumental bed for the whole spot (research §10: per-clip
music breaks at every cut; the bed + ducking is what reads professional).
Falls back to an UPLOADED bed (refs kind 'music' or media/audio/music_bed.*)
when the API fails or the key is missing.
"""
from __future__ import annotations

import os
from pathlib import Path
from typing import Callable, Optional

import requests

MUSIC_COST_FLAT = 0.5  # rough ledger figure per generated bed


def music_prompt(brief: dict, theme_name: str) -> str:
    tone = str(brief.get("tone") or "confident")
    return (f"Instrumental commercial background music, {tone} mood, "
            f"{theme_name} aesthetic, steady mid tempo, warm modern "
            f"production, builds gently toward the end, no vocals, "
            f"mix-ready background level dynamics")


def generate_bed(prompt: str, length_s: float, out_path: Path,
                 log: Callable[[str], None] = lambda m: None) -> Optional[Path]:
    key = os.getenv("ELEVENLABS_API_KEY")
    if not key:
        log("no ELEVENLABS_API_KEY — upload a music bed instead")
        return None
    ms = int(max(3.0, min(600.0, length_s + 1.0)) * 1000)
    try:
        log(f"ElevenLabs Music: composing {ms / 1000:.0f}s bed...")
        r = requests.post(
            "https://api.elevenlabs.io/v1/music",
            params={"output_format": "mp3_44100_128"},
            headers={"xi-api-key": key},
            json={"prompt": prompt, "music_length_ms": ms,
                  "model_id": "music_v1", "force_instrumental": True},
            timeout=300,
        )
        r.raise_for_status()
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_bytes(r.content)
        return out_path
    except Exception as e:
        log(f"music generation failed ({type(e).__name__}: {e}) — "
            f"upload a licensed bed as fallback")
        return None


def find_uploaded_bed(project_dir: Path, refs: list) -> Optional[Path]:
    for r in refs or []:
        if r.get("kind") == "music":
            p = project_dir / r["path"]
            if p.exists():
                return p
    audio_dir = project_dir / "media" / "audio"
    if audio_dir.exists():
        for ext in ("mp3", "wav", "m4a"):
            hits = sorted(audio_dir.glob(f"music_bed.{ext}"))
            if hits:
                return hits[0]
    return None
