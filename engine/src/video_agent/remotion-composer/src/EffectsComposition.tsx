import { AbsoluteFill, OffthreadVideo } from "remotion";
import { EffectsOverlay } from "./effects/EffectsOverlay";
import { EffectEvent } from "./effects/components";

// Sibling to CaptionComposition: this one consumes a *burned* video (subtitles
// already baked in) and layers visual effects driven by a precompiled event
// stream from the Python side (modules/post/effects/timeline.py).
//
// Deliberately ignores audio/transcript here — every decision was made in
// Python; we just play the timeline.
export interface EffectsCompositionProps {
  [key: string]: unknown;
  videoSrc: string;
  events: EffectEvent[];
}

export const EffectsComposition: React.FC<EffectsCompositionProps> = ({
  videoSrc,
  events,
}) => {
  return (
    <AbsoluteFill style={{ backgroundColor: "#000" }}>
      <EffectsOverlay events={events}>
        <OffthreadVideo
          src={videoSrc}
          style={{ width: "100%", height: "100%", objectFit: "cover" }}
        />
      </EffectsOverlay>
    </AbsoluteFill>
  );
};
