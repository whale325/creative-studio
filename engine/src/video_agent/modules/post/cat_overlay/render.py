"""Drive Remotion CatComposition for keyword-triggered asset overlays."""

from __future__ import annotations

import json
import shutil
import subprocess
import sys
from pathlib import Path

from src.video_agent.modules.post.audio_preserve import preserve_source_audio

DEFAULT_COMPOSER_DIR = (
    Path(__file__).resolve().parents[3] / "remotion-composer"
)
COMPOSITION_ID = "CatComposition"


class RemotionCatRenderer:
    def __init__(self, composer_dir: str | Path | None = None) -> None:
        self.composer_dir = Path(composer_dir or DEFAULT_COMPOSER_DIR)

    def available(self) -> list[str]:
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
    ) -> str:
        root = self.composer_dir
        video_path, output_path = Path(video_path), Path(output_path)

        video_dir = root / "public" / "cat-inputs"
        video_dir.mkdir(parents=True, exist_ok=True)
        staged_video = video_dir / video_path.name
        shutil.copy2(video_path, staged_video)

        asset_dir = root / "public" / "cat-assets"
        asset_dir.mkdir(parents=True, exist_ok=True)
        staged_events = []
        for idx, event in enumerate(props["events"]):
            src = Path(event["assetSrc"])
            staged_name = f"{idx:03d}-{src.name}"
            dest = asset_dir / staged_name
            shutil.copy2(src, dest)
            staged_events.append({
                **event,
                "assetSrc": f"public/cat-assets/{staged_name}",
            })

        props = {
            **props,
            "videoSrc": f"public/cat-inputs/{video_path.name}",
            "events": staged_events,
        }

        props_dir = root / "public" / "demo-props"
        props_dir.mkdir(parents=True, exist_ok=True)
        props_file = props_dir / f"cat-{video_path.stem}.json"
        props_file.write_text(json.dumps(props, indent=2), encoding="utf-8")

        total_frames = int(props["durationInFrames"])
        npx_bin = "npx.cmd" if sys.platform == "win32" else "npx"
        output_path.parent.mkdir(parents=True, exist_ok=True)
        cmd = [
            npx_bin, "remotion", "render", COMPOSITION_ID,
            f"--props={props_file.relative_to(root)}",
            f"--width={props['width']}", f"--height={props['height']}",
            f"--fps={props['fps']}",
            f"--frames=0-{max(0, total_frames - 1)}",
            "--codec=h264", f"--crf={crf}",
            "--timeout=120000",
            f"--output={output_path.resolve()}",
        ]
        subprocess.run(cmd, cwd=str(root), check=True)

        if not output_path.exists():
            raise RuntimeError("Remotion render produced no output file")
        preserve_source_audio(output_path, video_path)
        return str(output_path)
