import { AbsoluteFill, OffthreadVideo } from "remotion";
import { PovEvent, PovOverlay } from "./pov/PovOverlay";

export interface PovCompositionProps {
  [key: string]: unknown;
  videoSrc: string;
  events: PovEvent[];
}

export const PovComposition: React.FC<PovCompositionProps> = ({
  videoSrc,
  events,
}) => {
  return (
    <AbsoluteFill style={{ backgroundColor: "#000" }}>
      <OffthreadVideo
        src={videoSrc}
        style={{ width: "100%", height: "100%", objectFit: "cover" }}
      />
      <PovOverlay events={events} />
    </AbsoluteFill>
  );
};
