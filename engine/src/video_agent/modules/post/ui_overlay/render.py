"""Drive Remotion UiOverlayComposition."""

from __future__ import annotations

import json
import shutil
import subprocess
import sys
from pathlib import Path
from urllib.parse import urlparse

from src.video_agent.modules.post.audio_preserve import preserve_source_audio

DEFAULT_COMPOSER_DIR = Path(__file__).resolve().parents[3] / "remotion-composer"
COMPOSITION_ID = "UiOverlayComposition"


def _is_remote_asset(value: str) -> bool:
    parsed = urlparse(value)
    return parsed.scheme in {"http", "https"}


class RemotionUiOverlayRenderer:
    def __init__(self, composer_dir: str | Path | None = None) -> None:
        self.composer_dir = Path(composer_dir or DEFAULT_COMPOSER_DIR)

    def available(self) -> list[str]:
        issues: list[str] = []
        if shutil.which("npx") is None:
            issues.append("npx not found on PATH (Node.js required for Remotion)")
        if not (self.composer_dir / "node_modules").exists():
            issues.append(
                f"Remotion deps not installed - run `npm install` in {self.composer_dir}"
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
        video_path = Path(video_path)
        output_path = Path(output_path)
        output_path.parent.mkdir(parents=True, exist_ok=True)

        pub_dir = root / "public" / "ui-overlay-inputs"
        pub_dir.mkdir(parents=True, exist_ok=True)
        staged_video = pub_dir / video_path.name
        shutil.copy2(video_path, staged_video)
        props = {**props, "videoSrc": f"public/ui-overlay-inputs/{video_path.name}"}
        for i, event in enumerate(props.get("events") or []):
            if not isinstance(event, dict):
                continue
            asset_src = event.get("assetSrc")
            if not isinstance(asset_src, str) or not asset_src or _is_remote_asset(asset_src):
                continue
            asset_path = Path(asset_src)
            if not asset_path.exists():
                continue
            staged_asset = pub_dir / f"asset-{i}-{asset_path.name}"
            shutil.copy2(asset_path, staged_asset)
            event["assetSrc"] = f"public/ui-overlay-inputs/{staged_asset.name}"

        props_dir = root / "public" / "demo-props"
        props_dir.mkdir(parents=True, exist_ok=True)
        props_file = props_dir / f"ui-overlay-{video_path.stem}.json"
        props_file.write_text(json.dumps(props, indent=2), encoding="utf-8")

        npx_bin = "npx.cmd" if sys.platform == "win32" else "npx"
        total_frames = int(props["durationInFrames"])
        cmd = [
            npx_bin,
            "remotion",
            "render",
            COMPOSITION_ID,
            f"--props={props_file.relative_to(root)}",
            f"--width={props['width']}",
            f"--height={props['height']}",
            f"--fps={props['fps']}",
            f"--frames=0-{max(0, total_frames - 1)}",
            "--codec=h264",
            f"--crf={crf}",
            "--timeout=120000",
            f"--output={output_path.resolve()}",
        ]
        subprocess.run(cmd, cwd=str(root), check=True)
        if not output_path.exists():
            raise RuntimeError("Remotion render produced no UI overlay output file")
        preserve_source_audio(output_path, video_path)
        return str(output_path)
