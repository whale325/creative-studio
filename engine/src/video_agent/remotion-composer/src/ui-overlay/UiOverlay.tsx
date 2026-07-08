import { AbsoluteFill, Sequence, spring, useCurrentFrame, useVideoConfig } from "remotion";

export type UiOverlayKind = "label" | "badge" | "card" | "sticker" | "sticker_asset";
export type UiOverlayPosition =
  | "top_left"
  | "top"
  | "top_right"
  | "center"
  | "bottom_left"
  | "bottom"
  | "bottom_right";
export type UiOverlayGridPosition =
  | "top_left"
  | "top_center"
  | "top_right"
  | "middle_left"
  | "center"
  | "middle_right"
  | "bottom_left"
  | "bottom_center"
  | "bottom_right";

export interface UiOverlayEvent {
  text: string;
  startMs: number;
  endMs: number;
  kind: UiOverlayKind;
  position: UiOverlayPosition;
  icon?: string | null;
  accentColor?: string;
  backgroundColor?: string;
  textColor?: string;
  assetSrc?: string | null;
  gridPosition?: UiOverlayGridPosition;
  widthRatio?: number;
  heightRatio?: number;
  opacity?: number;
  rotationDeg?: number;
}

const ICONS: Record<string, string> = {
  warning: "\u26A0\uFE0F",
  danger: "\u{1F6A8}",
  fire: "\u{1F525}",
  phone: "\u{1F4F1}",
  cta: "\u2B07\uFE0F",
  check: "\u2705",
  info: "\u2139\uFE0F",
};

function positionStyle(position: UiOverlayPosition): React.CSSProperties {
  const edge = 34;
  switch (position) {
    case "top_left":
      return { top: edge, bottom: "auto", height: "auto", left: edge, alignItems: "flex-start" };
    case "top_right":
      return { top: edge, bottom: "auto", height: "auto", right: edge, alignItems: "flex-end" };
    case "top":
      return { top: edge, bottom: "auto", height: "auto", left: 0, right: 0, alignItems: "center" };
    case "center":
      return { top: "50%", left: 0, right: 0, alignItems: "center", transform: "translateY(-50%)" };
    case "bottom_left":
      return { top: "auto", bottom: 120, height: "auto", left: edge, alignItems: "flex-start" };
    case "bottom_right":
      return { top: "auto", bottom: 120, height: "auto", right: edge, alignItems: "flex-end" };
    case "bottom":
      return { top: "auto", bottom: 120, height: "auto", left: 0, right: 0, alignItems: "center" };
  }
}

const UiCard: React.FC<{ event: UiOverlayEvent }> = ({ event }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const enter = spring({
    frame,
    fps,
    config: { damping: 20, stiffness: 180, mass: 0.7 },
    durationInFrames: 9,
  });
  const accent = event.accentColor || "#FF3B30";
  const icon = event.icon ? ICONS[event.icon] || event.icon : null;
  const isSticker = event.kind === "sticker";
  const isBadge = event.kind === "badge";
  const isCard = event.kind === "card";

  return (
    <div
      style={{
        maxWidth: isCard ? "78%" : "86%",
        display: "inline-flex",
        alignItems: "center",
        gap: isSticker ? 8 : 10,
        padding: isSticker ? "8px 12px" : isBadge ? "9px 14px" : "13px 17px",
        borderRadius: isSticker ? 999 : isCard ? 14 : 10,
        background: event.backgroundColor || (isSticker ? accent : "rgba(255,255,255,0.82)"),
        color: event.textColor || (isSticker ? "#FFFFFF" : "#111111"),
        border: isSticker ? "2px solid rgba(255,255,255,0.85)" : `2px solid ${accent}`,
        boxShadow: "0 8px 24px rgba(0,0,0,0.26)",
        transform: `translateY(${(1 - enter) * -10}px) scale(${0.98 + enter * 0.02})`,
        opacity: enter,
        fontFamily: `"Arial", "Helvetica Neue", sans-serif`,
      }}
    >
      {icon ? (
        <span
          style={{
            flex: "0 0 auto",
            fontFamily: `"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif`,
            fontSize: isSticker ? 24 : 28,
            lineHeight: 1,
          }}
        >
          {icon}
        </span>
      ) : null}
      <span
        style={{
          fontSize: isBadge || isSticker ? 28 : 32,
          fontWeight: 900,
          lineHeight: 1.08,
          letterSpacing: 0,
          textAlign: "center",
          textShadow: isSticker ? "0 2px 4px rgba(0,0,0,0.45)" : "none",
        }}
      >
        {event.text}
      </span>
    </div>
  );
};

function gridPositionStyle(
  gridPosition: UiOverlayGridPosition | undefined,
  videoWidth: number,
  videoHeight: number,
  boxWidth: number,
  boxHeight: number,
): React.CSSProperties {
  const pos = gridPosition || "top_right";
  const col = pos.endsWith("_left") ? 0 : pos.endsWith("_right") ? 2 : 1;
  const row = pos.startsWith("top_") ? 0 : pos.startsWith("bottom_") ? 2 : 1;
  const centerX = ((col + 0.5) * videoWidth) / 3;
  const centerY = ((row + 0.5) * videoHeight) / 3;
  return {
    position: "absolute",
    left: centerX - boxWidth / 2,
    top: centerY - boxHeight / 2,
    width: boxWidth,
    height: boxHeight,
  };
}

const AssetSticker: React.FC<{ event: UiOverlayEvent }> = ({ event }) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const enter = spring({
    frame,
    fps,
    config: { damping: 18, stiffness: 210, mass: 0.65 },
    durationInFrames: 8,
  });
  const boxWidth = width * Math.max(0.02, Math.min(1, event.widthRatio ?? 1 / 3));
  const boxHeight = height * Math.max(0.02, Math.min(1, event.heightRatio ?? 1 / 3));
  const opacity = Math.max(0, Math.min(1, event.opacity ?? 1)) * enter;
  return (
    <div
      style={{
        ...gridPositionStyle(event.gridPosition, width, height, boxWidth, boxHeight),
        opacity,
        transform: `rotate(${event.rotationDeg || 0}deg) scale(${0.92 + enter * 0.08})`,
        transformOrigin: "center center",
      }}
    >
      {event.assetSrc ? (
        <img
          src={event.assetSrc}
          style={{
            width: "100%",
            height: "100%",
            objectFit: "contain",
            display: "block",
            filter: "drop-shadow(0 10px 18px rgba(0,0,0,0.28))",
          }}
        />
      ) : null}
    </div>
  );
};

export const UiOverlay: React.FC<{ events: UiOverlayEvent[] }> = ({ events }) => {
  const { fps } = useVideoConfig();
  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      {events.map((event, i) => {
        const from = Math.max(0, Math.round((event.startMs / 1000) * fps));
        const duration = Math.max(1, Math.round(((event.endMs - event.startMs) / 1000) * fps));
        return (
          <Sequence key={`${event.startMs}-${i}`} from={from} durationInFrames={duration}>
            {event.kind === "sticker_asset" ? (
              <AssetSticker event={event} />
            ) : (
              <AbsoluteFill
                style={{
                  justifyContent: "flex-start",
                  display: "flex",
                  ...positionStyle(event.position),
                }}
              >
                <UiCard event={event} />
              </AbsoluteFill>
            )}
          </Sequence>
        );
      })}
    </AbsoluteFill>
  );
};
