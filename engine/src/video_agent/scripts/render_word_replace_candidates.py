"""Render reusable word-replacement voice-tone candidates.

This script intentionally keeps API keys out of files. Set ELEVENLABS_API_KEY
in the environment before running.
"""

from __future__ import annotations

import argparse
import subprocess
from pathlib import Path

from src.video_agent.config.env import load_dotenv
from src.video_agent.modules.post.voice_replace.plan import ReplacementSegment
from src.video_agent.modules.post.voice_replace.style import VOICE_STYLE_PRESETS
from src.video_agent.modules.post.voice_replace.synth import ElevenLabsVoiceCloneSynthesizer


def _duration(path: str | Path) -> float:
    return float(subprocess.check_output([
        "ffprobe",
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "default=noprint_wrappers=1:nokey=1",
        str(path),
    ]).decode().strip())


def _render_candidate(args, tone: str, audio_path: Path) -> Path:
    preset = VOICE_STYLE_PRESETS[tone]
    tempo = max(0.5, min(2.0, _duration(audio_path) / preset.replacement_trim_s))
    output = Path(args.output_template.format(tone=tone))
    output.parent.mkdir(parents=True, exist_ok=True)
    filter_complex = (
        "[1:a]aresample=48000,atrim=0:{gap_start:.3f},asetpts=PTS-STARTPTS[a0];"
        "anullsrc=channel_layout=stereo:sample_rate=48000:d={gap_duration:.3f}[sil];"
        "[2:a]aresample=48000,atempo={tempo:.6f},"
        "apad=whole_dur={gap_duration:.3f},atrim=0:{trim:.3f},asetpts=PTS-STARTPTS,"
        "afade=t=in:st=0:d={fade_in:.3f},"
        "afade=t=out:st={fade_out_start:.3f}:d={fade_out:.3f},"
        "apad=whole_dur={gap_duration:.3f},atrim=0:{gap_duration:.3f},"
        "volume={replacement_volume:.6f}[rep];"
        "[sil][rep]amix=inputs=2:duration=first:normalize=0[aword];"
        "[1:a]aresample=48000,atrim={gap_end:.3f}:{source_end:.3f},asetpts=PTS-STARTPTS[a2];"
        "[a0][aword][a2]concat=n=3:v=0:a=1,"
        "apad=whole_dur={video_duration:.3f},atrim=0:{video_duration:.3f}[base];"
        "anoisesrc=color=pink:amplitude={bed_noise}:duration={video_duration:.3f}:sample_rate=48000,"
        "pan=stereo|c0=c0|c1=c0[noise];"
        "sine=frequency=130:duration={video_duration:.3f}:sample_rate=48000,"
        "pan=stereo|c0=c0|c1=c0,volume={bed_low}[low];"
        "sine=frequency=392:duration={video_duration:.3f}:sample_rate=48000,"
        "pan=stereo|c0=c0|c1=c0,volume={bed_mid}[mid];"
        "[noise][low][mid]amix=inputs=3:duration=first,"
        "afade=t=in:st=0:d=0.8,afade=t=out:st={bed_fade_out_start:.3f}:d=0.6[bed];"
        "[base][bed]amix=inputs=2:duration=first:normalize=0[aout]"
    ).format(
        gap_start=args.gap_start,
        gap_end=args.gap_end,
        source_end=args.source_end,
        video_duration=args.video_duration,
        gap_duration=preset.gap_duration_s,
        trim=preset.replacement_trim_s,
        fade_in=preset.fade_in_s,
        fade_out_start=preset.fade_out_start_s,
        fade_out=preset.fade_out_s,
        tempo=tempo,
        bed_noise=args.bed_noise,
        bed_low=args.bed_low,
        bed_mid=args.bed_mid,
        replacement_volume=getattr(args, "replacement_volume", 1.0),
        bed_fade_out_start=max(0, args.video_duration - 0.6),
    )
    cmd = [
        "ffmpeg", "-y",
        "-i", args.base_video,
        "-i", args.source_video,
        "-i", str(audio_path),
        "-filter_complex", filter_complex,
        "-map", "0:v",
        "-map", "[aout]",
        "-c:v", "copy",
        "-c:a", "aac",
        "-ac", "2",
        "-movflags", "+faststart",
        str(output),
    ]
    subprocess.run(cmd, check=True)
    return output


def main() -> int:
    load_dotenv()
    p = argparse.ArgumentParser(description="Render word replacement tone candidates.")
    p.add_argument("--base-video", required=True, help="Video track with desired captions/visuals")
    p.add_argument("--source-video", required=True, help="Original source video for audio before/after gap")
    p.add_argument("--voice-id", required=True)
    p.add_argument("--source-word", default="Newsbreak")
    p.add_argument("--target-text", default="local all")
    p.add_argument("--tones", default="bright")
    p.add_argument("--audio-dir", default="projects/default/local_all_candidates")
    p.add_argument("--output-template", required=True, help="Use {tone}, e.g. /tmp/out-{tone}.mp4")
    p.add_argument("--gap-start", type=float, default=9.82)
    p.add_argument("--gap-end", type=float, default=10.55)
    p.add_argument("--source-end", type=float, default=17.237)
    p.add_argument("--video-duration", type=float, default=17.728)
    p.add_argument("--bed-noise", type=float, default=0.008)
    p.add_argument("--bed-low", type=float, default=0.018)
    p.add_argument("--bed-mid", type=float, default=0.006)
    p.add_argument("--replacement-volume", type=float, default=1.0)
    args = p.parse_args()

    audio_dir = Path(args.audio_dir)
    audio_dir.mkdir(parents=True, exist_ok=True)
    tones = [tone.strip() for tone in args.tones.split(",") if tone.strip()]
    for tone in tones:
        preset = VOICE_STYLE_PRESETS[tone]
        audio = audio_dir / f"{tone}.mp3"
        seg = ReplacementSegment(
            word_index=0,
            source=args.source_word,
            target=args.target_text,
            start=args.gap_start,
            end=args.gap_end,
        )
        ElevenLabsVoiceCloneSynthesizer(
            args.voice_id,
            stability=preset.stability,
            similarity_boost=preset.similarity_boost,
            style=preset.style,
            use_speaker_boost=preset.use_speaker_boost,
        ).synthesize(seg, None, audio, language="en")
        output = _render_candidate(args, tone, audio)
        print(f"{tone}: {output}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
