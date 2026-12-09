"""Render muse_probe's spoken cues, and Amara OS's spoken calibration lines, once in Amara's voice (Ming-3.0 clone).

    ~/projects/ming-mac/.venv/bin/python scripts/render-probe-cues.py

Uses ~/projects/amara-voice read-only (its voice config and synth; nothing there is changed) and writes WAVs to
<app data>/muse/cues/<slug>.wav, which `cargo run --example muse_probe -- artifacts` plays with afplay. A line
without a WAV falls back to macOS `say`. Offline: no network. Re-run after changing Amara's voice (it re-renders).
"""
import os
import re
import sys
import wave
from pathlib import Path

AV = Path.home() / "projects" / "amara-voice"
DATA = Path.home() / "Library" / "Application Support" / "com.taisun.nexus"
OUT = DATA / "muse" / "cues"
APP = DATA / "neuro" / "voice"
# Amara OS's spoken calibration lines; keep in step with src-console/neuro/amaraVoice.ts VOICE_LINES.
APP_LINES = {
    "calibration_open": "I'm listening to your brain signals now. Relax, rest your eyes on one point, and let your mind flow naturally.",
    "calibration_closed": "Now close your eyes and take a slow, deep breath. I'm still listening. Let your mind flow naturally.",
    "calibration_done": "That's it. You can open your eyes.",
}
# Keep in step with src-tauri/examples/muse_probe.rs (ARTIFACT_PHASES prompts, cue words, and "Done. Thank you.").
LINES = [
    "Sit still, eyes open, jaw loose. Thirty seconds.",
    "Now blink once each time I say blink.",
    "Now clench your jaw when I say clench, and relax when I say relax.",
    "Now keep your head still and look left or right with your eyes, as I say.",
    "Close your eyes and rest for thirty seconds. Open them at the bell.",
    "blink", "clench", "relax", "look left", "look right",
    "Done. Thank you.",
]


def slug(text):
    return re.sub(r"[^a-z0-9]+", "_", text.lower()).strip("_")[:60]


def main():
    sys.path.insert(0, str(AV))
    os.chdir(AV)
    import voice_config  # Amara Voice's own setting (the Voice panel's choice)
    voice_name = voice_config.apply() or "neosoul_g"
    import numpy as np
    from voice_ming import MingVoice

    out_dir = OUT / voice_name
    out_dir.mkdir(parents=True, exist_ok=True)
    voice = MingVoice()
    app_dir = APP / voice_name
    app_dir.mkdir(parents=True, exist_ok=True)
    jobs = [(out_dir / f"{slug(t)}.wav", t) for t in LINES] + [(app_dir / f"{k}.wav", t) for k, t in APP_LINES.items()]
    for path, text in jobs:
        # Short words come out better as a sentence; a trailing period helps Ming end cleanly.
        spoken = text if len(text.split()) > 2 else f"{text[0].upper()}{text[1:]}."
        pieces = list(voice.synth(spoken))
        audio, sr = np.concatenate([a for a, _ in pieces]), pieces[0][1]
        with wave.open(str(path), "wb") as w:
            w.setnchannels(1), w.setsampwidth(2), w.setframerate(sr)
            w.writeframes((np.clip(audio, -1, 1) * 32767).astype(np.int16).tobytes())
        print(f"{len(audio) / sr:5.2f} s  {path.name}  ({text})")
    # The probe looks in cues/ for the voice currently set; a marker says which one that is.
    (OUT / "voice.txt").write_text(voice_name)
    (APP / "voice.txt").write_text(voice_name)
    print(f"voice: {voice_name} -> {out_dir}")


if __name__ == "__main__":
    main()
