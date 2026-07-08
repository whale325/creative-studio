"""Drive ``npx remotion render`` to burn captions onto the source video.

Mirrors the proven newsbreak flow: copy the clip into the composer's public/
folder, write a props JSON, then render the CaptionComposition to an mp4.
"""

from __future__ import annotations

import hashlib
import json
import shutil
import subprocess
import sys
from pathlib import Path

from src.video_agent.modules.post.audio_preserve import preserve_source_audio

# video_agent/remotion-composer (two parents up from this file's package root)
DEFAULT_COMPOSER_DIR = (
    Path(__file__).resolve().parents[3] / "remotion-composer"
)
COMPOSITION_ID = "CaptionComposition"


class RemotionRenderer:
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

    def render(self, video_path: str | Path, props: dict, output_path: str | Path) -> str:
        root = self.composer_dir
        video_path, output_path = Path(video_path), Path(output_path)

        # Unique staged name (hash of absolute source path) so concurrent runs
        # with the same basename don't clobber each other (H1).
        digest = hashlib.sha1(str(video_path.resolve()).encode()).hexdigest()[:8]
        pub_dir = root / "public" / "talking-head"
        pub_dir.mkdir(parents=True, exist_ok=True)
        dest_video = pub_dir / f"{video_path.stem}-{digest}{video_path.suffix}"
        props_dir = root / "public" / "demo-props"
        props_dir.mkdir(parents=True, exist_ok=True)
        props_file = props_dir / f"caption-{video_path.stem}-{digest}.json"

        try:
            # 1. stage clip inside public/ so OffthreadVideo can fetch it
            shutil.copy2(video_path, dest_video)
            props = {**props, "videoSrc": f"public/talking-head/{dest_video.name}"}
            # 2. write props JSON
            props_file.write_text(json.dumps(props, indent=2), encoding="utf-8")

            # 3. render
            total_frames = int(props["durationInFrames"])
            npx_bin = "npx.cmd" if sys.platform == "win32" else "npx"
            cmd = [
                npx_bin, "remotion", "render", COMPOSITION_ID,
                f"--props={props_file.relative_to(root)}",
                f"--width={props['width']}", f"--height={props['height']}",
                f"--fps={props['fps']}",
                f"--frames=0-{max(0, total_frames - 1)}",
                "--codec=h264", "--crf=18",
                f"--output={output_path.resolve()}",
            ]
            output_path.parent.mkdir(parents=True, exist_ok=True)
            try:
                subprocess.run(cmd, cwd=str(root), check=True, capture_output=True, text=True)
            except subprocess.CalledProcessError as e:  # H2: surface diagnostics
                tail = (e.stderr or e.stdout or "")[-1800:]
                raise RuntimeError(
                    f"Remotion render failed (exit {e.returncode}) for style "
                    f"{props.get('style')!r}:\n{tail}"
                ) from e

            if not output_path.exists():
                raise RuntimeError("Remotion render produced no output file")
            preserve_source_audio(output_path, video_path)
            return str(output_path)
        finally:
            # H1: never leak the multi-MB staged clip
            dest_video.unlink(missing_ok=True)
