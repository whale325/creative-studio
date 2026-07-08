import { AbsoluteFill, OffthreadVideo } from "remotion";
import { CaptionOverlay, WordCaption } from "./caption/CaptionOverlay";
import { HookOverlay } from "./caption/HookOverlay";

// Two-zone TikTok layout:
//   - Top:    FOV hook headline (auto-generated from the video content)
//   - Bottom: word-level captions, kept above the reserved bottom zone
// Both render in one pass over the video background.
export interface CaptionCompositionProps {
  [key: string]: unknown;
  videoSrc: string;
  words: WordCaption[];
  style?: string;
  fontSize?: number;
  fontFamily?: string;
  color?: string;
  highlightColor?: string;
  wordsPerPage?: number;
  maxLines?: number;
  maxCharsPerLine?: number | null;
  uppercase?: boolean;
  povText?: string | null;
  captionBottomPx?: number;
  avoidRegions?: Array<{
    startMs: number;
    endMs?: number | null;
    positionRatio: number;
  }>;
  strokeColor?: string;
  strokeWidth?: number | null;
  bgBox?: boolean;
  bgCaptionColor?: string;
  captionPositionRatio?: number | null;
  hook?: {
    text?: string;
    emoji?: string;
    fontSize?: number;
    color?: string;
    topPx?: number;
    untilMs?: number;
    strokeColor?: string;
    strokeWidth?: number | null;
  } | null;
}

export const CaptionComposition: React.FC<CaptionCompositionProps> = ({
  videoSrc,
  words,
  style = "highlight",
  fontSize = 52,
  fontFamily = `"Arial Rounded MT Bold", "Nunito Sans Black", "Arial Black", "Helvetica Neue", Arial, sans-serif`,
  color = "#FFFFFF",
  highlightColor = "#39FF5A",
  wordsPerPage = 4,
  maxLines = 2,
  maxCharsPerLine = null,
  uppercase = false,
  povText,
  captionBottomPx = 460,
  avoidRegions = [],
  strokeColor = "#000000",
  strokeWidth = null,
  bgBox = false,
  bgCaptionColor = "#000000",
  captionPositionRatio = null,
  hook = null,
}) => {
  return (
    <AbsoluteFill style={{ backgroundColor: "#000" }}>
      <OffthreadVideo
        src={videoSrc}
        style={{ width: "100%", height: "100%", objectFit: "cover" }}
      />

      {hook && hook.text ? (
        <HookOverlay
          text={hook.text}
          emoji={hook.emoji}
          fontSize={hook.fontSize}
          color={hook.color}
          topPx={hook.topPx}
          untilMs={hook.untilMs}
          strokeColor={hook.strokeColor}
          strokeWidth={hook.strokeWidth}
        />
      ) : null}

      <CaptionOverlay
        words={words}
        style={style}
        wordsPerPage={wordsPerPage}
        maxLines={maxLines}
        maxCharsPerLine={maxCharsPerLine}
        fontSize={fontSize}
        fontFamily={fontFamily}
        color={color}
        highlightColor={highlightColor}
        uppercase={uppercase}
        bottomPx={captionBottomPx}
        avoidRegions={avoidRegions}
        strokeColor={strokeColor}
        strokeWidth={strokeWidth}
        bgBox={bgBox}
        bgCaptionColor={bgCaptionColor}
        positionRatio={captionPositionRatio}
      />
      {povText ? (
        <AbsoluteFill
          style={{
            justifyContent: "flex-start",
            alignItems: "center",
            paddingTop: 88,
            pointerEvents: "none",
          }}
        >
          <div
            style={{
              maxWidth: "88%",
              padding: "12px 18px",
              backgroundColor: "rgba(16, 16, 16, 0.64)",
              color: "#FFFFFF",
              border: "3px solid rgba(255,255,255,0.92)",
              borderRadius: 8,
              fontFamily: `"Arial", "Helvetica Neue", sans-serif`,
              fontSize: 36,
              fontWeight: 900,
              lineHeight: 1.12,
              textAlign: "center",
              textShadow: "0 3px 0 #000, 0 8px 18px rgba(0,0,0,0.45)",
            }}
          >
            {povText}
          </div>
        </AbsoluteFill>
      ) : null}
    </AbsoluteFill>
  );
};
