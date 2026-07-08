"""One-shot smoke test for the effects module on a real local clip.

Bypasses the subtitle pipeline (no whisper, no caption bake) — we synthesise
a tiny transcript with one word placed at each desired effect time, then
match each effect to its own word. End-to-end: probe → compile_timeline →
build_props → RemotionEffectsRenderer.

Usage:
    python -m apps.smoke_effects <video> [out.mp4]
"""

from __future__ import annotations

import sys
from pathlib import Path

from src.video_agent.core.context.media_context import Transcript, Word
from src.video_agent.core.media.probe import probe_media
from src.video_agent.modules.post.effects.config import (
    EffectsConfig,
    TriggerMatch,
    TriggerSpec,
)
from src.video_agent.modules.post.effects.props import build_effects_props
from src.video_agent.modules.post.effects.render import RemotionEffectsRenderer
from src.video_agent.modules.post.effects.timeline import compile_timeline

# (label, start_time_seconds, intensity). Each label becomes a synthetic word
# token and a TriggerSpec — so the trigger times exactly when we want.
SCHEDULE: list[tuple[str, float, float]] = [
    ("flash",          2.0, 0.9),
    ("shake",          5.0, 0.7),
    ("zoom_punch",     8.0, 0.7),
    ("flicker",       11.0, 0.6),
    ("blur_pulse",    14.0, 0.7),
    ("vignette_pulse", 18.0, 0.8),
    ("chroma_glitch",  22.0, 0.7),
    ("crt_scanline",   26.0, 0.6),
    ("glitch",         30.0, 0.8),
]


def main(argv: list[str]) -> int:
    if not (1 <= len(argv) <= 2):
        print(f"usage: {sys.argv[0]} <video> [output.mp4]", file=sys.stderr)
        return 2

    src = Path(argv[0]).resolve()
    if not src.exists():
        print(f"file not found: {src}", file=sys.stderr)
        return 1

    probe = probe_media(str(src))
    print(f"probe: {probe.width}x{probe.height} @ {probe.fps} fps, {probe.duration:.2f}s")

    # Drop schedule entries that fall past the clip duration.
    schedule = [(n, t, i) for n, t, i in SCHEDULE if t < probe.duration - 0.5]
    if not schedule:
        print("clip too short for any scheduled effect", file=sys.stderr)
        return 1

    # Synthesise one word per effect, at the desired time. The word's token
    # IS the effect name so we can match 1-to-1.
    transcript = Transcript(
        text=" ".join(name for name, _, _ in schedule),
        words=[
            Word(word=name, start=t, end=t + 0.4)
            for name, t, _ in schedule
        ],
    )

    cfg = EffectsConfig(
        triggers=[
            TriggerSpec(
                match=TriggerMatch(words=[name]),
                effect=name,
                intensity=intensity,
            )
            for name, _, intensity in schedule
        ],
        crf=18,
    )

    events = compile_timeline(transcript, cfg)
    print(f"timeline: {len(events)} events")
    for e in events:
        print(f"  {e.effect:>16}  {e.start_ms:>6} .. {e.end_ms:>6} ms  i={e.intensity}")

    props = build_effects_props(probe, events, cfg, str(src))

    out = Path(argv[1]) if len(argv) == 2 else src.with_name(f"{src.stem}.effects.mp4")

    renderer = RemotionEffectsRenderer()
    issues = renderer.available()
    if issues:
        for i in issues:
            print(f"renderer unavailable: {i}", file=sys.stderr)
        return 1

    print(f"rendering → {out}")
    final = renderer.render(
        str(src), props, str(out),
        crf=cfg.crf, ffmpeg_preset=cfg.ffmpeg_preset,
    )
    print(f"done: {final}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
