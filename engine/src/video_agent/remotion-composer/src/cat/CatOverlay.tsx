import {
  AbsoluteFill,
  Img,
  OffthreadVideo,
  Sequence,
  interpolate,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";

export interface CatEvent {
  assetSrc: string;
  assetType: "image" | "video";
  startMs: number;
  endMs: number;
  keyword: string;
  position: string;
  widthRatio: number;
  opacity: number;
  enter: "fade" | "pop" | "none";
}

interface CatOverlayProps {
  events: CatEvent[];
}

function positionStyle(position: string): React.CSSProperties {
  const common: React.CSSProperties = { position: "absolute" };
  switch (position) {
    case "top_left":
      return { ...common, top: 80, left: 56 };
    case "top_right":
      return { ...common, top: 80, right: 56 };
    case "bottom_left":
      return { ...common, bottom: 160, left: 56 };
    case "bottom_right":
      return { ...common, bottom: 160, right: 56 };
    case "bottom_center":
      return { ...common, bottom: 160, left: "50%", transform: "translateX(-50%)" };
    case "center":
    default:
      return { ...common, top: "50%", left: "50%", transform: "translate(-50%, -50%)" };
  }
}

const CatAsset: React.FC<{ event: CatEvent }> = ({ event }) => {
  const frame = useCurrentFrame();
  const { fps, width } = useVideoConfig();
  const localMs = (frame / fps) * 1000;
  const durationMs = Math.max(1, event.endMs - event.startMs);
  const p = Math.max(0, Math.min(1, localMs / durationMs));
  const entrance = event.enter === "none" ? 1 : Math.min(1, p / 0.18);
  const exit = Math.min(1, (1 - p) / 0.18);
  const alpha = event.opacity * Math.min(entrance, exit);
  const scale = event.enter === "pop"
    ? interpolate(entrance, [0, 1], [0.86, 1], { extrapolateRight: "clamp" })
    : 1;
  const pos = positionStyle(event.position);
  const baseTransform = String(pos.transform || "");
  const style: React.CSSProperties = {
    ...pos,
    width: Math.round(width * event.widthRatio),
    opacity: alpha,
    transform: `${baseTransform} scale(${scale})`.trim(),
    transformOrigin: "center center",
    pointerEvents: "none",
  };

  if (event.assetType === "video") {
    return (
      <OffthreadVideo
        src={event.assetSrc}
        muted
        style={{ ...style, height: "auto", borderRadius: 8 }}
      />
    );
  }
  return <Img src={event.assetSrc} style={{ ...style, height: "auto" }} />;
};

export const CatOverlay: React.FC<CatOverlayProps> = ({ events }) => {
  const { fps } = useVideoConfig();
  return (
    <AbsoluteFill>
      {events.map((event, i) => {
        const fromFrame = Math.round((event.startMs / 1000) * fps);
        const durationInFrames = Math.max(
          1,
          Math.round(((event.endMs - event.startMs) / 1000) * fps)
        );
        return (
          <Sequence key={`${event.assetSrc}-${event.startMs}-${i}`} from={fromFrame} durationInFrames={durationInFrames}>
            <CatAsset event={event} />
          </Sequence>
        );
      })}
    </AbsoluteFill>
  );
};

