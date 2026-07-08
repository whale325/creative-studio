"""Drive ``npx remotion render`` to apply effects on top of a burned video.

Sibling to ``modules/post/subtitle/render.py``; same staging + props + render
pattern but targets EffectsComposition and passes cfg.crf through to the
H.264 encoder.
"""

from __future__ import annotations

import json
import shutil
import subprocess
import sys
import uuid
from pathlib import Path

from src.video_agent.modules.post.audio_preserve import preserve_source_audio

# video_agent/remotion-composer (matches subtitle/render.py's resolution)
DEFAULT_COMPOSER_DIR = (
    Path(__file__).resolve().parents[3] / "remotion-composer"
)
COMPOSITION_ID = "EffectsComposition"
FFMPEG = shutil.which("ffmpeg") or "ffmpeg"


class RemotionEffectsRenderer:
    def __init__(self, composer_dir: str | Path | None = None) -> None:
        self.composer_dir = Path(composer_dir or DEFAULT_COMPOSER_DIR)

    def available(self) -> list[str]:
        """Return blocking issues if the renderer can't run (empty == ok)."""
        issues: list[str] = []
        if shutil.which("npx") is None:
            issues.append("npx not found on PATH (Node.js required for Remotion)")
        if not (self.composer_dir / "node_modules").exists():
            issues.append(
                f"Remotion deps not installed — run `npm install` in {self.composer_dir}"
            )
        return issues

    def render(
        self,
        video_path: str | Path,
        props: dict,
        output_path: str | Path,
        *,
        crf: int = 18,
        ffmpeg_preset: str = "medium",
    ) -> str:
        """Render EffectsComposition into ``output_path`` and return its path.

        ``crf`` is forwarded to Remotion's H.264 encoder directly.
        ``ffmpeg_preset`` is applied by rendering to a temporary mp4 and then
        post-encoding with ffmpeg when the requested preset is not ``medium``.
        """
        root = self.composer_dir
        video_path, output_path = Path(video_path), Path(output_path)

        # 1. stage the input clip inside public/ so OffthreadVideo can fetch it.
        # Using 'effects-inputs/' (not the legacy 'talking-head/') so the path
        # is self-documenting about which composition it serves.
        pub_dir = root / "public" / "effects-inputs"
        pub_dir.mkdir(parents=True, exist_ok=True)
        dest_video = pub_dir / video_path.name
        shutil.copy2(video_path, dest_video)
        props = {**props, "videoSrc": f"public/effects-inputs/{video_path.name}"}

        # 2. write props JSON
        props_dir = root / "public" / "demo-props"
        props_dir.mkdir(parents=True, exist_ok=True)
        props_file = props_dir / f"effects-{video_path.stem}.json"
        props_file.write_text(json.dumps(props, indent=2), encoding="utf-8")

        # 3. render
        total_frames = int(props["durationInFrames"])
        npx_bin = "npx.cmd" if sys.platform == "win32" else "npx"
        output_path.parent.mkdir(parents=True, exist_ok=True)
        needs_post_encode = ffmpeg_preset != "medium"
        render_output = output_path
        if needs_post_encode:
            render_output = output_path.with_name(
                f"{output_path.stem}.remotion-{uuid.uuid4().hex}.mp4"
            )

        cmd = [
            npx_bin, "remotion", "render", COMPOSITION_ID,
            f"--props={props_file.relative_to(root)}",
            f"--width={props['width']}", f"--height={props['height']}",
            f"--fps={props['fps']}",
            f"--frames=0-{max(0, total_frames - 1)}",
            "--codec=h264", f"--crf={crf}",
            "--timeout=120000",
            f"--output={render_output.resolve()}",
        ]
        subprocess.run(cmd, cwd=str(root), check=True)

        if needs_post_encode:
            if not render_output.exists():
                raise RuntimeError("Remotion render produced no intermediate output file")
            ffmpeg_cmd = [
                FFMPEG, "-y", "-i", str(render_output),
                "-c:v", "libx264", "-preset", ffmpeg_preset, "-crf", str(crf),
                "-c:a", "copy",
                str(output_path.resolve()),
            ]
            try:
                subprocess.run(ffmpeg_cmd, check=True)
            finally:
                render_output.unlink(missing_ok=True)

        if not output_path.exists():
            raise RuntimeError("Remotion render produced no output file")
        preserve_source_audio(output_path, video_path)
        return str(output_path)
