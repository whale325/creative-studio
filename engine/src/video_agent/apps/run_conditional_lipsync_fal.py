from __future__ import annotations

import argparse
from pathlib import Path

from src.video_agent.config.env import load_dotenv
from src.video_agent.scripts.conditional_lipsync_fal import LipSyncSegment, maybe_lipsync_replacement


def main() -> int:
    load_dotenv()
    parser = argparse.ArgumentParser(description="Patch one talking-head segment with FAL lip sync.")
    parser.add_argument("--input-video", required=True)
    parser.add_argument("--output-video", required=True)
    parser.add_argument("--work-dir", required=True)
    parser.add_argument("--start", type=float, required=True)
    parser.add_argument("--end", type=float, required=True)
    parser.add_argument("--source", default="Newsbreak")
    parser.add_argument("--padding-s", type=float, default=0.45)
    parser.add_argument("--model", default="fal-ai/sync-lipsync/v2/pro")
    args = parser.parse_args()

    result = maybe_lipsync_replacement(
        input_video=Path(args.input_video),
        output_path=Path(args.output_video),
        work_dir=Path(args.work_dir),
        segment=LipSyncSegment(args.start, args.end, args.source),
        person_talking=True,
        padding_s=args.padding_s,
        model=args.model,
    )
    print(f"output_video: {result.output_path}")
    print(f"lipsync_ran: {result.ran}")
    if result.reason:
        print(f"reason: {result.reason}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
