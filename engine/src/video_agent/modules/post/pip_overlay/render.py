"""ffmpeg PiP renderer."""

from __future__ import annotations

import shutil
import subprocess
import tempfile
from pathlib import Path

from src.video_agent.core.media.probe import probe_media
from src.video_agent.modules.post.pip_overlay.config import PipSpec

FFMPEG = shutil.which("ffmpeg") or "ffmpeg"
SELFIE_SEGMENTER_MODEL = (
    Path(__file__).resolve().parents[6] / ".local" / "models" / "selfie_segmenter.tflite"
)


def _xy(position: str, margin: int) -> tuple[str, str]:
    if position == "top_left":
        return str(margin), str(margin)
    if position == "top_right":
        return f"main_w-overlay_w-{margin}", str(margin)
    if position == "top_center":
        return "(main_w-overlay_w)/2", str(margin)
    if position == "bottom_left":
        return str(margin), f"main_h-overlay_h-{margin}"
    if position == "bottom_center":
        return "(main_w-overlay_w)/2", f"main_h-overlay_h-{margin}"
    if position == "center":
        return "(main_w-overlay_w)/2", "(main_h-overlay_h)/2"
    return f"main_w-overlay_w-{margin}", f"main_h-overlay_h-{margin}"


def _target_geometry(spec: PipSpec, base_width: int) -> tuple[int | None, int | None, int, int | None]:
    if spec.bbox is not None:
        x = round(spec.bbox.x * base_width)
        y = None
        # y needs the base height, so render() computes it separately.
        width = max(2, round(spec.bbox.width * base_width))
        height = None
        return x, y, width, height
    return None, None, max(2, round(base_width * spec.width_ratio)), None


def _style_chain(chain: str, spec: PipSpec) -> str:
    filters: list[str] = [chain]
    if spec.opacity < 0.999:
        filters.append(f"colorchannelmixer=aa={spec.opacity:.3f}")
    # Full rounded-rect/feather masks need an alpha mask compositor. The schema
    # is already accepted so the planner can preserve intent; exact rendering
    # will be added without changing API shape.
    return ",".join(filters)


class FfmpegPipRenderer:
    def available(self) -> list[str]:
        if shutil.which("ffmpeg") is None:
            return ["ffmpeg not found on PATH"]
        if SELFIE_SEGMENTER_MODEL.exists():
            return []
        return []

    def _matte_person(self, pip_video: Path, output_path: Path, *, crop_bottom_ratio: float = 0.0) -> Path:
        try:
            import cv2
            import mediapipe as mp
            from mediapipe.tasks.python import vision
            from mediapipe.tasks.python.core.base_options import BaseOptions
        except Exception as exc:  # pragma: no cover - dependency/runtime guard
            raise RuntimeError(
                "person_matting requires mediapipe and opencv-contrib-python"
            ) from exc

        if not SELFIE_SEGMENTER_MODEL.exists():
            raise RuntimeError(f"selfie segmenter model not found: {SELFIE_SEGMENTER_MODEL}")

        capture = cv2.VideoCapture(str(pip_video))
        if not capture.isOpened():
            raise RuntimeError(f"failed to open PiP video for person matting: {pip_video}")

        fps = capture.get(cv2.CAP_PROP_FPS) or 24.0
        frames_dir = output_path.with_suffix("")
        frames_dir.mkdir(parents=True, exist_ok=True)
        bbox: list[int] | None = None

        options = vision.ImageSegmenterOptions(
            base_options=BaseOptions(model_asset_path=str(SELFIE_SEGMENTER_MODEL)),
            output_category_mask=True,
        )
        try:
            with vision.ImageSegmenter.create_from_options(options) as segmenter:
                frame_index = 0
                while True:
                    ok, frame = capture.read()
                    if not ok:
                        break
                    rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
                    image = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)
                    result = segmenter.segment(image)
                    mask = result.category_mask.numpy_view()
                    if mask.ndim == 3:
                        mask = mask[:, :, 0]
                    alpha = (mask < 8).astype("uint8")
                    components, labels, stats, _ = cv2.connectedComponentsWithStats(alpha, connectivity=8)
                    if components > 1:
                        # Keep the largest foreground island. Selfie segmentation
                        # can sometimes treat sofa/table patches as foreground;
                        # detached islands look especially bad in viral cutout PiP.
                        largest = 1 + int(stats[1:, cv2.CC_STAT_AREA].argmax())
                        alpha = (labels == largest).astype("uint8")
                    alpha = alpha * 255
                    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
                    alpha = cv2.morphologyEx(alpha, cv2.MORPH_CLOSE, kernel)
                    alpha = cv2.morphologyEx(alpha, cv2.MORPH_OPEN, kernel)
                    alpha = cv2.GaussianBlur(alpha, (9, 9), 0)
                    rgba = cv2.cvtColor(frame, cv2.COLOR_BGR2BGRA)
                    rgba[:, :, 3] = alpha
                    points = cv2.findNonZero((alpha > 8).astype("uint8"))
                    if points is not None:
                        coords = points.reshape(-1, 2)
                        xs, ys = coords[:, 0], coords[:, 1]
                        x0, x1 = int(xs.min()), int(xs.max()) + 1
                        y0, y1 = int(ys.min()), int(ys.max()) + 1
                        bbox = [x0, y0, x1, y1] if bbox is None else [
                            min(bbox[0], x0), min(bbox[1], y0), max(bbox[2], x1), max(bbox[3], y1)
                        ]
                    cv2.imwrite(str(frames_dir / f"frame_{frame_index:06d}.png"), rgba)
                    frame_index += 1
        finally:
            capture.release()
        if bbox is not None:
            x0, y0, x1, y1 = bbox
            if crop_bottom_ratio > 0:
                y1 = max(y0 + 4, y0 + int((y1 - y0) * (1.0 - crop_bottom_ratio)))
            pad = 2
            x0, y0 = max(0, x0 - pad), max(0, y0 - pad)
            for frame_path in sorted(frames_dir.glob("frame_*.png")):
                rgba = cv2.imread(str(frame_path), cv2.IMREAD_UNCHANGED)
                if rgba is None:
                    continue
                h, w = rgba.shape[:2]
                crop = rgba[y0:min(h, y1 + pad), x0:min(w, x1 + pad)]
                cv2.imwrite(str(frame_path), crop)
        cmd = [
            FFMPEG,
            "-y",
            "-framerate",
            f"{fps:.6f}",
            "-i",
            str(frames_dir / "frame_%06d.png"),
            "-c:v",
            "qtrle",
            "-pix_fmt",
            "argb",
            str(output_path),
        ]
        subprocess.run(cmd, capture_output=True, text=True, check=True)
        return output_path

    def render(
        self,
        base_video: str | Path,
        spec: PipSpec,
        output_path: str | Path,
        *,
        crf: int = 18,
    ) -> str:
        base_video = Path(base_video)
        pip_video = Path(spec.video_path)
        output_path = Path(output_path)
        output_path.parent.mkdir(parents=True, exist_ok=True)
        probe = probe_media(base_video)
        pip_width = max(2, round(probe.width * spec.width_ratio))
        pip_height: int | None = max(2, round(probe.height * spec.height_ratio)) if spec.height_ratio else None
        if spec.bbox is not None:
            pip_width = max(2, round(probe.width * spec.bbox.width))
            pip_height = max(2, round(probe.height * spec.bbox.height))
            x = str(round(probe.width * spec.bbox.x))
            if spec.person_matting:
                y = f"{round(probe.height * (spec.bbox.y + spec.bbox.height))}-overlay_h"
            else:
                y = str(round(probe.height * spec.bbox.y))
        else:
            x, y = _xy(spec.position, spec.margin)
        end = spec.end if spec.end is not None else probe.duration

        temp_dir: tempfile.TemporaryDirectory[str] | None = None
        if spec.person_matting and pip_height is not None:
            scale_filter = f"scale=-2:{pip_height},setsar=1"
        elif pip_height is not None:
            scale_filter = (
                f"scale={pip_width}:{pip_height}:force_original_aspect_ratio=increase,"
                f"crop={pip_width}:{pip_height},setsar=1"
            )
        else:
            scale_filter = f"scale={pip_width}:-2,setsar=1"
        if spec.person_matting:
            temp_dir = tempfile.TemporaryDirectory(prefix="video-agent-pip-matte-")
            pip_video = self._matte_person(
                pip_video,
                Path(temp_dir.name) / "pip_matte.mov",
                crop_bottom_ratio=spec.matting_crop_bottom_ratio,
            )
            pip_chain = f"[1:v]format=rgba,{scale_filter}"
        # Optional green-screen keying (抠像): drop the key colour to alpha
        # before scaling so only the foreground subject composites.
        elif spec.chroma_key is not None:
            ck = spec.chroma_key
            key_hex = "0x" + ck.color.lstrip("#")
            pip_chain = (
                f"[1:v]chromakey={key_hex}:{ck.similarity:.3f}:{ck.blend:.3f},"
                f"{scale_filter}"
            )
        else:
            pip_chain = f"[1:v]{scale_filter}"
        pip_chain = f"{_style_chain(pip_chain, spec)}[pip]"

        filters = [
            pip_chain,
            f"[0:v][pip]overlay={x}:{y}:enable='between(t,{spec.start:.3f},{end:.3f})'[v]",
        ]
        audio = ["-map", "0:a?"]
        if spec.volume > 0:
            filters.extend([
                f"[1:a]volume={spec.volume},adelay={round(spec.start * 1000)}|{round(spec.start * 1000)}[pa]",
                f"[0:a][pa]amix=inputs=2:duration=first:normalize=0[a]",
            ])
            audio = ["-map", "[a]"]

        cmd = [
            FFMPEG,
            "-y",
            "-i",
            str(base_video),
            "-i",
            str(pip_video),
            "-filter_complex",
            ";".join(filters),
            "-map",
            "[v]",
            *audio,
            "-c:v",
            "libx264",
            "-crf",
            str(crf),
            "-preset",
            "veryfast",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            "-movflags",
            "+faststart",
            str(output_path),
        ]
        try:
            subprocess.run(cmd, capture_output=True, text=True, check=True)
            return str(output_path)
        finally:
            if temp_dir is not None:
                temp_dir.cleanup()
