import { AbsoluteFill, OffthreadVideo } from "remotion";
import { TransitionEvent, TransitionOverlay } from "./transitions/TransitionOverlay";

export interface TransitionCompositionProps {
  [key: string]: unknown;
  videoSrc: string;
  events: TransitionEvent[];
}

export const TransitionComposition: React.FC<TransitionCompositionProps> = ({
  videoSrc,
  events,
}) => {
  return (
    <AbsoluteFill style={{ backgroundColor: "#000" }}>
      <TransitionOverlay events={events}>
        <OffthreadVideo
          src={videoSrc}
          style={{ width: "100%", height: "100%", objectFit: "cover" }}
        />
      </TransitionOverlay>
    </AbsoluteFill>
  );
};

