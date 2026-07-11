"""ElevenLabs voice-over (Micheal's chosen VO provider, sign-off 2026-07-06).

v3 UPGRADE (2026-07-06, after 'robotic + gappy' feedback): uses the
expressive `eleven_v3` model with AUDIO TAGS for emotional direction
([excited], [confident]...) mapped from each beat's kind, plus
previous_text/next_text so consecutive takes keep one prosodic line instead
of sounding like disconnected reads. Edge silence is trimmed from every take
(ElevenLabs pads takes; those pads were the 'noticeable pauses'). Takes are
content-hash cached (model+tag+text) so edits regenerate only what changed.
Falls back to eleven_multilingual_v2 (tags stripped — v2 reads them aloud)
when v3 is unavailable on the account.
"""
from __future__ import annotations

import hashlib
import os
import re
import subprocess
from pathlib import Path
from typing import Callable, Optional

import requests

# v3 doctrine (2026-07-06): the VOICE is the most important v3 parameter —
# conversational-tagged voices respond to audio tags; narration voices ignore
# them (the "robotic" complaint). Default = Hale ("Great for Commercials").
DEFAULT_VOICE = "dXtC3XhB9GtPusIpNtQx"
MODEL_PRIMARY = "eleven_v3"
MODEL_FALLBACK = "eleven_multilingual_v2"
# v3 stability tiers creative/natural/robust map to FLOATS on the API
# (probed 2026-07-06: strings 422). natural = 0.5: balanced, follows tags.
V3_STABILITY = 0.5
VO_COST_PER_1K_CHARS = 0.15  # rough ledger figure

# beat kind -> v3 audio tag (light touch; empty = neutral read)
TONE_TAGS = {
    "hook": "[excited] ",
    "problem": "[concerned] ",
    "demo": "",
    "proof": "[confident] ",
    "cta": "[warm] ",
}


def _strip_tags(text: str) -> str:
    return re.sub(r"\[[^\]]{1,30}\]\s*", "", text)


def _trim_edge_silence(path: Path) -> None:
    """Trim leading/trailing silence pads in place (the inter-beat gaps)."""
    tmp = path.with_suffix(".trim.mp3")
    r = subprocess.run(
        ["ffmpeg", "-y", "-v", "error", "-i", str(path), "-af",
         "silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.06,"
         "areverse,"
         "silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.12,"
         "areverse", str(tmp)],
        capture_output=True, text=True)
    if r.returncode == 0 and tmp.exists() and tmp.stat().st_size > 500:
        tmp.replace(path)
    else:
        tmp.unlink(missing_ok=True)


def _request(text: str, voice_id: str, model_id: str,
             previous_text: str = "", next_text: str = "") -> bytes:
    key = os.environ["ELEVENLABS_API_KEY"]
    body = {"text": text.strip(), "model_id": model_id}
    if model_id == MODEL_PRIMARY:
        # v3 does NOT support previous_text/next_text (probed 2026-07-06:
        # 400 unsupported_model — this silently demoted every neighbored
        # take to v2, THE cause of the robotic reads). Continuity on v3
        # comes from the voice + tags; stitching params ride v2 only.
        body["voice_settings"] = {"stability": V3_STABILITY}
    else:
        if previous_text:
            body["previous_text"] = previous_text[-280:]
        if next_text:
            body["next_text"] = next_text[:280]
    r = requests.post(
        f"https://api.elevenlabs.io/v1/text-to-speech/{voice_id}",
        params={"output_format": "mp3_44100_128"},
        headers={"xi-api-key": key},
        json=body, timeout=120)
    r.raise_for_status()
    return r.content


def tts(text: str, out_path: Path, *, voice_id: str = DEFAULT_VOICE,
        tone_tag: str = "", previous_text: str = "", next_text: str = "",
        log: Callable[[str], None] = lambda m: None) -> Optional[Path]:
    """One expressive take: v3 with the tone tag; v2 fallback (tags stripped).
    Content-hash cached via a .meta sidecar; edge silence trimmed."""
    if not os.getenv("ELEVENLABS_API_KEY") or not text.strip():
        return None
    tagged = f"{tone_tag}{text.strip()}" if tone_tag else text.strip()
    digest = hashlib.sha1(
        f"{MODEL_PRIMARY}|{V3_STABILITY}|{tagged}|{voice_id}".encode()
    ).hexdigest()[:12]
    meta = out_path.with_suffix(".meta")
    if out_path.exists() and meta.exists() and meta.read_text().strip() == digest:
        return out_path  # cached take, same content
    try:
        try:
            audio = _request(tagged, voice_id, MODEL_PRIMARY,
                             previous_text, next_text)
        except requests.HTTPError as e:
            if e.response is not None and e.response.status_code in (400, 422):
                log(f"eleven_v3 unavailable ({e.response.status_code}) — "
                    f"falling back to {MODEL_FALLBACK}")
                audio = _request(_strip_tags(tagged), voice_id, MODEL_FALLBACK,
                                 previous_text, next_text)
            else:
                raise
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_bytes(audio)
        _trim_edge_silence(out_path)
        meta.write_text(digest)
        return out_path
    except Exception as e:
        log(f"VO tts failed ({type(e).__name__}: {e}) — continuing without")
        return None
