---
name: video-agent-cat-voice
description: Automate this video_agent project's CAT landing-page replacement and voice-clone word replacement modules. Use when the user wants an agent action that replaces the last seconds of a video with a landing-page clip while preserving audio, or replaces spoken words using an authorized voice-clone provider and splices the cloned audio back into the video.
metadata:
  short-description: CAT landing page and voice replacement automation
---

# Video Agent CAT + Voice

Use this skill for two production actions in the local `video_agent` repo:

1. CAT landing page: replace the final N seconds of a video's picture with a landing-page video, preserving the original audio.
2. Voice replacement: replace transcript-matched words/phrases with synthesized cloned audio from an authorized provider, then splice it smoothly into the original video.

Default repo root: `/Users/yangmeng/Desktop/project/video_agent`.

## Preferred CLI

Provider credentials are loaded from environment variables. For local agents,
copy `.env.example` to `.env` at the repo root and fill only keys you are
authorized to use. `.env` is git-ignored.

Use one command when the user wants both actions:

```bash
video-agent-cat-voice run \
  --project-dir /Users/yangmeng/Desktop/project/video_agent/projects/origin_cat_test \
  --source "Newsbreak" \
  --target "local all" \
  --provider-url http://127.0.0.1:7860/clone \
  --landing-video /Users/yangmeng/Desktop/local_all.mp4 \
  --tail-duration 3 \
  --output /Users/yangmeng/Desktop/final.voice_cat.mp4
```

This first writes a voice-replaced intermediate video, then replaces only the
final N seconds of that intermediate video's picture with the landing page.

Use CAT alone when no voice replacement is needed:

```bash
video-agent-cat-voice cat-tail \
  --input-video /Users/yangmeng/Desktop/video.mp4 \
  --landing-video /Users/yangmeng/Desktop/local_all.mp4 \
  --duration 3 \
  --output /Users/yangmeng/Desktop/video.cat_tail_video_only.mp4
```

For voice replacement, use an existing project directory that already has `project.json` with a word-level transcript:

```bash
video-agent-cat-voice voice-replace \
  --project-dir /Users/yangmeng/Desktop/project/video_agent/projects/origin_cat_test \
  --source "Newsbreak" \
  --target "local all" \
  --provider-url http://127.0.0.1:7860/clone \
  --output-video /Users/yangmeng/Desktop/origin.voice_replaced.mp4
```

## Voice Style Selection

Voice replacement currently keeps only the `bright` preset. This is the adopted
production tone for the smooth `NewsBreak -> local all` style replacement.

```bash
.venv/bin/python -m apps.run_voice_style_select \
  --project-dir /Users/yangmeng/Desktop/project/video_agent/projects/origin_cat_test \
  --config config/voice_profiles.example.json \
  --video-style ad \
  --speaker-gender male
```

To render the reusable bright candidate without writing API keys to disk:

```bash
ELEVENLABS_API_KEY=<authorized_key> \
.venv/bin/python scripts/render_word_replace_candidates.py \
  --base-video /Users/yangmeng/Desktop/origin.green_subs_base.mp4 \
  --source-video /Users/yangmeng/Desktop/origin.mp4 \
  --voice-id <authorized_voice_id> \
  --tones bright \
  --output-template "/Users/yangmeng/Desktop/origin.local_all.{tone}.mp4"
```

## Rules

- CAT tail replacement does not need transcript or keyword triggers.
- CAT tail replacement must preserve the original audio.
- Voice replacement requires a transcript in `project.json`; do not fake timings.
- Voice cloning must use a provider the user has rights to use. This project only includes an HTTP adapter and does not bundle model weights.
- Voice replacement defaults to `audio_mix_mode=stems` and `separate_audio=true`: Demucs separates vocals/background, the replacement window ducks only the vocal stem, and the background/no-vocals stem stays audible underneath the cloned word. Use `audio_mix_mode=original` only when the user explicitly does not want stem separation.
- Default word replacement uses `boundary_mode=hard_cut`: keep `duck_volume=0.02`, `mute_padding_ms=0`, `pre_mute_padding_ms=0`, `post_mute_padding_ms=0`, `duck_start_offset_ms=0`, `duck_start_offset_mode=never`, `fit_to_window=true`, `replacement_timing_mode=source_window`, `replacement_window_padding_ms=0`, and `min_replacement_window_ms=0`. This fits the cloned replacement inside the original source-word window so both neighboring words remain untouched. If a softer edge is needed, explicitly pass `boundary_mode=micro_transition`; that uses the 5/10ms transition preset.
- Keep provider keys in environment variables only. Do not commit API keys.

## Project CLI Fallback

If `video-agent-cat-voice` is unavailable, run the project CLIs directly:

```bash
.venv/bin/python -m apps.run_cat_overlay --project-dir <project-dir> --config <cat-config.json>
.venv/bin/python -m apps.run_voice_replace --project-dir <project-dir> --config <voice-config.json>
```

Use `scripts/video_agent_cat_voice.py` inside this skill as the canonical helper implementation.
