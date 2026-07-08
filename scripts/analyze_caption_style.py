#!/usr/bin/env python3
"""Estimate caption visual style from sampled video frames.

This is intentionally lightweight: it does not OCR text. It measures the visual
caption layer so the reference-style planner can map font size, color,
highlight color, stroke and vertical position before a heavier font-recognition
provider is wired in.
"""

from __future__ import annotations

import argparse
import json
import math
import os
import subprocess
import tempfile
from pathlib import Path

import cv2
import numpy as np


def _ffprobe_duration(video: str) -> float:
    cmd = [
        os.environ.get("FFPROBE_BIN", "ffprobe"),
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "default=noprint_wrappers=1:nokey=1",
        video,
    ]
    try:
        out = subprocess.check_output(cmd, text=True, timeout=15).strip()
        return float(out)
    except Exception:
        return 0.0


def _extract_frame(video: str, at_s: float, out: Path) -> bool:
    cmd = [
        os.environ.get("FFMPEG_BIN", "ffmpeg"),
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        "-ss",
        f"{at_s:.3f}",
        "-i",
        video,
        "-frames:v",
        "1",
        "-q:v",
        "2",
        str(out),
    ]
    try:
        subprocess.check_call(cmd, timeout=20)
        return out.exists()
    except Exception:
        return False


def _rgb_hex(rgb: np.ndarray) -> str:
    vals = [int(max(0, min(255, round(float(x))))) for x in rgb[:3]]
    return "#" + "".join(f"{v:02X}" for v in vals)


def _median_hex(pixels_rgb: np.ndarray, fallback: str) -> str:
    if pixels_rgb.size == 0:
        return fallback
    return _rgb_hex(np.median(pixels_rgb.reshape(-1, 3), axis=0))


def _sat_of_hex(color: str | None) -> float:
    if not color or not isinstance(color, str) or not color.startswith("#") or len(color) != 7:
        return 0.0
    try:
        rgb = np.array([int(color[i:i + 2], 16) for i in (1, 3, 5)], dtype=np.uint8).reshape(1, 1, 3)
        hsv = cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV)
        return float(hsv[0, 0, 1])
    except Exception:
        return 0.0


def _analyze_frame(path: Path) -> dict | None:
    img_bgr = cv2.imread(str(path), cv2.IMREAD_COLOR)
    if img_bgr is None:
        return None
    h, w = img_bgr.shape[:2]
    img_rgb = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2RGB)
    hsv = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2HSV)
    gray = cv2.cvtColor(img_bgr, cv2.COLOR_BGR2GRAY)

    # Caption candidates: bright/low-saturation text and saturated green/yellow
    # highlight words. Do not include generic edges here; background edges make
    # storms, faces and buildings look like one giant "caption".
    sat = hsv[:, :, 1]
    val = hsv[:, :, 2]
    hue = hsv[:, :, 0]
    white = (val > 155) & (sat < 95)
    green = (hue >= 38) & (hue <= 92) & (sat > 75) & (val > 90)
    yellow = (hue >= 18) & (hue <= 38) & (sat > 60) & (val > 110)
    mask = (white | green | yellow).astype(np.uint8) * 255

    # Only keep the central 86% horizontally and the likely caption vertical
    # band. This avoids news logos / top badges becoming the "caption".
    roi = np.zeros_like(mask)
    roi[int(h * 0.22): int(h * 0.93), int(w * 0.04): int(w * 0.96)] = 255
    mask = cv2.bitwise_and(mask, roi)
    mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, np.ones((3, 5), np.uint8), iterations=1)

    num, labels, stats, _ = cv2.connectedComponentsWithStats(mask, 8)
    keep = np.zeros_like(mask)
    boxes = []
    for i in range(1, num):
        x, y, bw, bh, area = stats[i]
        if area < 40 or bw < 5 or bh < 6:
            continue
        if bw > w * 0.75 or bh > h * 0.11:
            continue
        # Favor subtitle-ish glyph/word clusters, not whole image regions.
        if y < h * 0.22 or y > h * 0.93:
            continue
        boxes.append((x, y, bw, bh, area))
    if not boxes:
        return None

    # Group boxes into rows and pick the strongest caption row group. This keeps
    # logos/UI icons away from the actual subtitle line.
    boxes = sorted(boxes, key=lambda b: (b[1] + b[3] / 2, b[0]))
    rows: list[list[tuple[int, int, int, int, int]]] = []
    for box in boxes:
        cy = box[1] + box[3] / 2
        placed = False
        for row in rows:
            rcy = np.median([b[1] + b[3] / 2 for b in row])
            if abs(cy - rcy) <= max(18, h * 0.018):
                row.append(box)
                placed = True
                break
        if not placed:
            rows.append([box])

    def row_score(row):
        x0 = min(b[0] for b in row)
        x1 = max(b[0] + b[2] for b in row)
        y0 = min(b[1] for b in row)
        y1 = max(b[1] + b[3] for b in row)
        width = x1 - x0
        height = y1 - y0
        area = sum(b[4] for b in row)
        cy_ratio = ((y0 + y1) / 2) / h
        row_mask = np.zeros_like(mask, dtype=bool)
        row_mask[y0:y1, x0:x1] = True
        highlight_area = int(((green | yellow) & row_mask).sum())
        center_bonus = 1.0 - min(0.75, abs(((x0 + x1) / 2) / w - 0.5))
        # Social captions usually live in the lower half. Top webpage/app text
        # can be very large, so bottom-band and highlight evidence dominate.
        subtitle_band_bonus = 2.2 if 0.62 <= cy_ratio <= 0.90 else 0.7 if 0.48 <= cy_ratio < 0.62 else -1.4
        highlight_bonus = min(2.8, highlight_area / 120)
        return (width / w) * 2 + (area / (w * h)) * 45 + len(row) * 0.10 + center_bonus + subtitle_band_bonus + highlight_bonus - max(0, height / h - 0.12) * 5

    chosen = max(rows, key=row_score)
    chosen_cy = float(np.median([b[1] + b[3] / 2 for b in chosen]))
    chosen_x0 = min(b[0] for b in chosen)
    chosen_x1 = max(b[0] + b[2] for b in chosen)
    chosen_width = max(1, chosen_x1 - chosen_x0)

    # A viral caption often wraps into two stacked lines. Earlier versions picked
    # only the strongest row, which made two-line reference captions look much
    # smaller than they really were. Merge neighboring rows that overlap the
    # selected row and sit close enough vertically to be part of the same block.
    chosen_row_height = max(1, max(b[3] for b in chosen))
    caption_rows = []
    for row in rows:
        rx0 = min(b[0] for b in row)
        rx1 = max(b[0] + b[2] for b in row)
        rcy = float(np.median([b[1] + b[3] / 2 for b in row]))
        overlap = max(0, min(chosen_x1, rx1) - max(chosen_x0, rx0))
        overlap_ratio = overlap / max(1, min(chosen_width, rx1 - rx0))
        close_y = abs(rcy - chosen_cy) <= max(h * 0.095, chosen_row_height * 2.8)
        subtitle_band = 0.55 <= rcy / h <= 0.92
        if close_y and subtitle_band and (overlap_ratio >= 0.18 or abs(((rx0 + rx1) / 2) - ((chosen_x0 + chosen_x1) / 2)) <= w * 0.24):
            caption_rows.append(row)
    if not caption_rows:
        caption_rows = [chosen]

    chosen_boxes = [b for row in caption_rows for b in row]
    x0 = min(b[0] for b in chosen_boxes)
    y0 = min(b[1] for b in chosen_boxes)
    x1 = max(b[0] + b[2] for b in chosen_boxes)
    y1 = max(b[1] + b[3] for b in chosen_boxes)
    pad_x = int(max(8, (x1 - x0) * 0.08))
    pad_y = int(max(6, (y1 - y0) * 0.25))
    x0, x1 = max(0, x0 - pad_x), min(w, x1 + pad_x)
    y0, y1 = max(0, y0 - pad_y), min(h, y1 + pad_y)
    keep[y0:y1, x0:x1] = mask[y0:y1, x0:x1]
    if (x1 - x0) < w * 0.12 or (y1 - y0) < h * 0.015:
        return None

    text_mask = keep > 0
    dilated = cv2.dilate(keep, np.ones((7, 7), np.uint8), iterations=1) > 0
    dark_ring = dilated & (~text_mask) & (gray < 65)
    text_rgb = img_rgb[text_mask]
    green_rgb = img_rgb[green & text_mask]
    white_rgb = img_rgb[white & text_mask]
    yellow_rgb = img_rgb[yellow & text_mask]
    dark_rgb = img_rgb[dark_ring]

    highlight_pixels = green_rgb if green_rgb.size else yellow_rgb
    highlight_count = int((green & text_mask).sum() + (yellow & text_mask).sum())
    text_count = int(text_mask.sum())
    highlight_ratio = highlight_count / max(1, text_count)
    if white_rgb.size:
        main_color = _rgb_hex(np.percentile(white_rgb.reshape(-1, 3), 88, axis=0))
    elif text_rgb.size:
        # Exclude obvious green/yellow highlights from the main color when possible.
        non_highlight = img_rgb[text_mask & ~(green | yellow)]
        main_color = _median_hex(non_highlight if non_highlight.size else text_rgb, "#FFFFFF")
    else:
        main_color = "#FFFFFF"

    highlight_color = _median_hex(highlight_pixels, "#39FF5A") if highlight_pixels.size else None
    highlight_saturation = _sat_of_hex(highlight_color)
    stroke_color = _median_hex(dark_rgb, "#000000") if dark_rgb.size else "#000000"
    dark_ratio = float(dark_ring.sum()) / max(1.0, float(text_mask.sum()))
    stroke_width = int(max(0, min(18, round(3 + dark_ratio * 5)))) if dark_ratio > 0.12 else 0

    line_count = max(1, len(caption_rows))
    line_heights = [max(b[3] for b in row) for row in caption_rows if row]
    visual_line_height = float(np.median(line_heights)) if line_heights else (y1 - y0) / line_count
    return {
        "bbox": [int(x0), int(y0), int(x1), int(y1)],
        "position_ratio": round(((y0 + y1) / 2) / h, 3),
        "font_size": int(max(18, min(120, round(visual_line_height * 0.78)))),
        "line_count": int(line_count),
        "block_height_ratio": round((y1 - y0) / h, 4),
        "main_color": main_color,
        "highlight_color": highlight_color,
        "stroke_color": stroke_color,
        "stroke_width": stroke_width,
        "has_highlight": bool(highlight_pixels.size > 30 and highlight_ratio >= 0.06 and highlight_saturation >= 70),
        "highlight_ratio": round(highlight_ratio, 4),
        "highlight_saturation": round(highlight_saturation, 1),
        "frame_size": [w, h],
        "confidence": round(min(0.95, max(0.25, len(boxes) / 12 + text_mask.sum() / (w * h) * 8)), 2),
    }


def _nearest_position(ratio: float) -> str:
    positions = {
        "top": 0.10,
        "center": 0.50,
        "three_fifths": 0.60,
        "four_fifths": 0.80,
        "bottom": 0.86,
    }
    return min(positions, key=lambda k: abs(positions[k] - ratio))


def analyze(video: str, samples: int) -> dict:
    duration = _ffprobe_duration(video)
    ratios = [0.08, 0.18, 0.32, 0.48, 0.64, 0.80, 0.92][:samples]
    frames = []
    with tempfile.TemporaryDirectory(prefix="caption-style-") as tmp:
        for idx, ratio in enumerate(ratios):
            at_s = max(0.0, min(max(duration - 0.05, 0.0), duration * ratio if duration else idx * 2.0))
            out = Path(tmp) / f"frame-{idx:02d}.jpg"
            if not _extract_frame(video, at_s, out):
                continue
            item = _analyze_frame(out)
            if item:
                item["time"] = round(at_s, 3)
                item["ratio"] = ratio
                frames.append(item)
    if not frames:
        return {"ok": False, "error": "no subtitle-like text detected", "frames": []}

    best = max(frames, key=lambda x: x["confidence"])
    pos = float(np.median([f["position_ratio"] for f in frames]))
    font = int(np.median([f["font_size"] for f in frames]))
    stroke = int(np.median([f["stroke_width"] for f in frames]))
    valid_highlight_frames = [
        f for f in frames
        if f.get("has_highlight")
        and float(f.get("highlight_ratio") or 0) >= 0.06
        and float(f.get("highlight_saturation") or 0) >= 70
    ]
    highlight = next((f["highlight_color"] for f in valid_highlight_frames if f.get("highlight_color")), None)
    main = best["main_color"]
    stroke_color = best["stroke_color"]
    has_stable_highlight = len(valid_highlight_frames) >= max(1, math.ceil(len(frames) * 0.28))
    style = "viral_highlight" if has_stable_highlight else "plain"
    if not has_stable_highlight:
        highlight = None
    return {
        "ok": True,
        "sample_count": len(frames),
        "style": style,
        "position": _nearest_position(pos),
        "position_ratio": round(pos, 3),
        "font_size": font,
        "color": main,
        "highlight_color": highlight,
        "stroke_color": stroke_color,
        "stroke_width": stroke,
        "has_highlight": bool(has_stable_highlight and highlight),
        "font_family_candidates": [
            '"Montserrat", "Helvetica Neue", Arial, sans-serif',
            '"Anton", "Impact", "Arial Black", "Helvetica Neue", Arial, sans-serif',
        ],
        "confidence": round(float(np.mean([f["confidence"] for f in frames])), 2),
        "frames": frames,
    }


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--video", required=True)
    parser.add_argument("--samples", type=int, default=7)
    args = parser.parse_args()
    print(json.dumps(analyze(args.video, max(2, min(7, args.samples))), ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
