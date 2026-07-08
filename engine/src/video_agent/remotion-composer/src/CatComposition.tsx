import { AbsoluteFill, OffthreadVideo } from "remotion";
import { CatEvent, CatOverlay } from "./cat/CatOverlay";

export interface CatCompositionProps {
  [key: string]: unknown;
  videoSrc: string;
  events: CatEvent[];
}

export const CatComposition: React.FC<CatCompositionProps> = ({
  videoSrc,
  events,
}) => {
  return (
    <AbsoluteFill style={{ backgroundColor: "#000" }}>
      <OffthreadVideo
        src={videoSrc}
        style={{ width: "100%", height: "100%", objectFit: "cover" }}
      />
      <CatOverlay events={events} />
    </AbsoluteFill>
  );
};

