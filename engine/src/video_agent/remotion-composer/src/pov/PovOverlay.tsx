import { AbsoluteFill, Sequence, spring, useCurrentFrame, useVideoConfig } from "remotion";

export type PovPosition = "top" | "middle" | "bottom";
export type PovSticker = "cry" | "thief" | "warning" | "danger" | "awkward_smile";

export interface PovEvent {
  text: string;
  startMs: number;
  endMs: number;
  position: PovPosition;
  stickers?: PovSticker[];
  variant?: "bubble" | "text_stroke" | "white_card";
  bbox?: { x: number; y: number; width: number; height: number } | null;
  fontSize?: number | null;
  color?: string;
  strokeColor?: string;
  strokeWidth?: number | null;
  maxWidth?: number | null;
}

const STICKERS: Record<PovSticker, string> = {
  cry: "\u{1F62D}",
  thief: "\u{1F977}",
  warning: "\u26A0\uFE0F",
  danger: "\u{1F6A8}",
  awkward_smile: "\u{1F605}",
};

const yFor = (position: PovPosition) => {
  if (position === "middle") return "center";
  if (position === "bottom") return "flex-end";
  return "flex-start";
};

const paddingFor = (position: PovPosition): React.CSSProperties => {
  if (position === "middle") return {};
  if (position === "bottom") return { paddingBottom: 190 };
  return { paddingTop: 92 };
};

const PovCard: React.FC<{ event: PovEvent }> = ({ event }) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const entrance = spring({
    frame,
    fps,
    config: { damping: 18, stiffness: 150, mass: 0.7 },
    durationInFrames: 10,
  });
  const fontSize = event.fontSize ?? (event.variant === "text_stroke" ? Math.round(height * 0.044) : 34);
  const strokeWidth = event.strokeWidth ?? Math.max(4, Math.round(fontSize * 0.12));
  const maxWidth = event.maxWidth ?? Math.round(width * (event.variant === "text_stroke" ? 0.74 : 0.88));
  const bboxCenter = event.bbox
    ? {
        x: Math.round((event.bbox.x + event.bbox.width / 2) * width),
        y: Math.round((event.bbox.y + event.bbox.height / 2) * height),
      }
    : null;

  if (event.variant === "text_stroke") {
    return (
      <AbsoluteFill style={{ pointerEvents: "none" }}>
        <div
          style={{
            position: "absolute",
            left: bboxCenter ? bboxCenter.x : width / 2,
            top: bboxCenter ? bboxCenter.y : event.position === "middle" ? height * 0.5 : event.position === "bottom" ? height * 0.78 : height * 0.26,
            width: maxWidth,
            textAlign: "center",
            opacity: entrance,
            transform: `translate(-50%, -50%) scale(${0.96 + entrance * 0.04})`,
          }}
        >
          <span
            style={{
              fontFamily: `"Arial", "Helvetica Neue", sans-serif`,
              fontSize,
              fontWeight: 900,
              lineHeight: 1.08,
              letterSpacing: 0,
              color: event.color || "#FFFFFF",
              WebkitTextStroke: `${strokeWidth}px ${event.strokeColor || "#000000"}`,
              paintOrder: "stroke fill",
              textShadow: "0 4px 12px rgba(0,0,0,0.45)",
              whiteSpace: "pre-wrap",
            }}
          >
            {event.text}
          </span>
        </div>
      </AbsoluteFill>
    );
  }

  if (event.variant === "white_card") {
    const boxWidth = event.bbox ? Math.round(event.bbox.width * width) : Math.round(width * 0.92);
    const centerX = event.bbox ? Math.round((event.bbox.x + event.bbox.width / 2) * width) : width / 2;
    const centerY = event.bbox ? Math.round((event.bbox.y + event.bbox.height / 2) * height) : height * 0.19;
    return (
      <AbsoluteFill style={{ pointerEvents: "none" }}>
        <div
          style={{
            position: "absolute",
            left: centerX,
            top: centerY,
            width: boxWidth,
            padding: `${Math.max(10, Math.round(height * 0.012))}px ${Math.max(16, Math.round(width * 0.035))}px`,
            backgroundColor: "rgba(255,255,255,0.96)",
            color: event.color || "#000000",
            textAlign: "center",
            opacity: entrance,
            transform: `translate(-50%, -50%) scale(${0.98 + entrance * 0.02})`,
            boxSizing: "border-box",
          }}
        >
          <span
            style={{
              fontFamily: `"Times New Roman", Georgia, "Songti SC", serif`,
              fontSize,
              fontWeight: 500,
              lineHeight: 1.12,
              letterSpacing: 0,
              color: event.color || "#000000",
              whiteSpace: "pre-wrap",
            }}
          >
            {event.text}
          </span>
        </div>
      </AbsoluteFill>
    );
  }

  return (
    <AbsoluteFill
      style={{
        justifyContent: yFor(event.position),
        alignItems: "center",
        pointerEvents: "none",
        ...paddingFor(event.position),
      }}
    >
      <div
        style={{
          maxWidth: "88%",
          display: "flex",
          alignItems: "center",
          gap: 10,
          padding: "13px 18px",
          backgroundColor: "rgba(255,255,255,0.60)",
          color: "#000000",
          borderRadius: 8,
          border: "2px solid rgba(0,0,0,0.22)",
          boxShadow: "0 8px 22px rgba(0,0,0,0.22)",
          transform: `scale(${0.96 + entrance * 0.04})`,
          opacity: entrance,
        }}
      >
        {(event.stickers || []).map((sticker, i) => (
          <span
            key={`${sticker}-${i}`}
            style={{
              flex: "0 0 auto",
              minWidth: 36,
              height: 36,
              width: 36,
              borderRadius: 8,
              backgroundColor: "rgba(0,0,0,0.18)",
              fontFamily: `"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`,
              fontSize: 26,
              lineHeight: "36px",
              textAlign: "center",
            }}
          >
            {STICKERS[sticker]}
          </span>
        ))}
        <span
          style={{
            fontFamily: `"Arial", "Helvetica Neue", sans-serif`,
            fontSize: 34,
            fontWeight: 900,
            lineHeight: 1.14,
            letterSpacing: 0,
            textAlign: "center",
          }}
        >
          {event.text}
        </span>
      </div>
    </AbsoluteFill>
  );
};

export const PovOverlay: React.FC<{ events: PovEvent[] }> = ({ events }) => {
  const { fps } = useVideoConfig();
  return (
    <AbsoluteFill>
      {events.map((event, i) => {
        const from = Math.max(0, Math.round((event.startMs / 1000) * fps));
        const duration = Math.max(1, Math.round(((event.endMs - event.startMs) / 1000) * fps));
        return (
          <Sequence key={`${event.startMs}-${i}`} from={from} durationInFrames={duration}>
            <PovCard event={event} />
          </Sequence>
        );
      })}
    </AbsoluteFill>
  );
};
