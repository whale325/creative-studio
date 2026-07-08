import { AbsoluteFill, OffthreadVideo } from "remotion";
import { UiOverlay, UiOverlayEvent } from "./ui-overlay/UiOverlay";

export interface UiOverlayCompositionProps {
  [key: string]: unknown;
  videoSrc: string;
  events: UiOverlayEvent[];
}

export const UiOverlayComposition: React.FC<UiOverlayCompositionProps> = ({
  videoSrc,
  events,
}) => {
  return (
    <AbsoluteFill style={{ backgroundColor: "#000" }}>
      <OffthreadVideo
        src={videoSrc}
        style={{ width: "100%", height: "100%", objectFit: "cover" }}
      />
      <UiOverlay events={events} />
    </AbsoluteFill>
  );
};
