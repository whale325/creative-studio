import {
  AbsoluteFill,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { fontFamily as antonFamily } from "@remotion/google-fonts/Anton";

// Top FOV hook headline. Placed in the upper third (below the ~150px
// username/sound band) so it never collides with the bottom caption zone.
export interface HookOverlayProps {
  text: string;
  emoji?: string; // 图案 (POV字幕): FOV hook + icon
  fontSize?: number;
  color?: string;
  topPx?: number;
  // When speech starts (ms). The hook covers the intro then fades out here.
  untilMs?: number;
  fontFamily?: string;
  // Text stroke / 描边. strokeWidth omitted → 7px default; 0 → no stroke.
  strokeColor?: string;
  strokeWidth?: number | null;
}

export const HookOverlay: React.FC<HookOverlayProps> = ({
  text,
  emoji = "",
  fontSize = 84,
  color = "#FDE047",
  topPx = 230,
  untilMs = 3000,
  fontFamily = `${antonFamily}, "Helvetica Neue", Arial, sans-serif`,
  strokeColor = "#000000",
  strokeWidth = null,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  if (!text) return null;

  // Fade out so the hook is gone right as the first word lands.
  const untilFrame = (untilMs / 1000) * fps;
  const fadeFrames = Math.min(0.4 * fps, Math.max(1, untilFrame * 0.4));
  const fadeOut = interpolate(frame, [untilFrame - fadeFrames, untilFrame], [1, 0], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  if (frame >= untilFrame) return null; // fully gone once speech is underway

  const strokePx = strokeWidth ?? 7;
  const entrance = spring({ frame, fps, config: { damping: 16, stiffness: 140 } });
  // 图案 pops a beat after the headline lands
  const stickerPop = spring({
    frame: frame - 4,
    fps,
    config: { damping: 9, stiffness: 200, mass: 0.6 },
    durationInFrames: 10,
  });

  return (
    <AbsoluteFill style={{ justifyContent: "flex-start", alignItems: "center" }}>
      <div
        style={{
          marginTop: topPx,
          padding: "0 60px", // keep inside the ~60px side safe margins
          maxWidth: "88%",
          textAlign: "center",
          opacity: entrance * fadeOut,
          transform: `translateY(${interpolate(entrance, [0, 1], [-24, 0])}px)`,
        }}
      >
        {emoji ? (
          <div
            style={{
              fontSize: fontSize * 1.15,
              lineHeight: 1,
              marginBottom: 14,
              transform: `scale(${interpolate(stickerPop, [0, 1], [0, 1], {
                extrapolateRight: "clamp",
              })}) rotate(${interpolate(stickerPop, [0, 1], [-12, 0], {
                extrapolateRight: "clamp",
              })}deg)`,
              transformOrigin: "center",
              filter: "drop-shadow(0 4px 10px rgba(0,0,0,0.55))",
            }}
          >
            {emoji}
          </div>
        ) : null}
        <span
          style={{
            fontSize,
            fontFamily,
            fontWeight: 900,
            color,
            lineHeight: 1.15,
            letterSpacing: "0.01em",
            WebkitTextStroke: strokePx > 0 ? `${strokePx}px ${strokeColor}` : undefined,
            paintOrder: "stroke fill",
            textShadow: "0 4px 18px rgba(0,0,0,0.6)",
            textTransform: "uppercase",
          }}
        >
          {text}
        </span>
      </div>
    </AbsoluteFill>
  );
};
