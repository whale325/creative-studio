import {
  AbsoluteFill,
  interpolate,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";

export interface TransitionEvent {
  transition: string;
  startMs: number;
  endMs: number;
  intensity: number;
  direction: "left" | "right" | "up" | "down";
}

interface TransitionOverlayProps {
  events: TransitionEvent[];
  children: React.ReactNode;
}

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const bell = (p: number) => Math.sin(Math.PI * clamp01(p));

function activeAt(events: TransitionEvent[], currentMs: number): TransitionEvent | undefined {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (currentMs >= e.startMs && currentMs < e.endMs) return e;
  }
  return undefined;
}

function axis(direction: string): [number, number] {
  if (direction === "right") return [1, 0];
  if (direction === "up") return [0, -1];
  if (direction === "down") return [0, 1];
  return [-1, 0];
}

export const TransitionOverlay: React.FC<TransitionOverlayProps> = ({ events, children }) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const currentMs = (frame / fps) * 1000;
  const event = activeAt(events, currentMs);

  let wrapStyle: React.CSSProperties = {
    width: "100%",
    height: "100%",
    transformOrigin: "50% 50%",
  };
  let overlay: React.ReactNode = null;

  if (event) {
    const p = clamp01((currentMs - event.startMs) / Math.max(1, event.endMs - event.startMs));
    const b = bell(p);
    const [dx, dy] = axis(event.direction);
    if (event.transition === "flash_black") {
      overlay = <AbsoluteFill style={{ backgroundColor: "#000", opacity: b * (0.65 + event.intensity * 0.35) }} />;
    } else if (event.transition === "flash_white") {
      overlay = <AbsoluteFill style={{ backgroundColor: "#fff", opacity: b * (0.6 + event.intensity * 0.4) }} />;
    } else if (event.transition === "flash_black_ii") {
      const doublePulse = Math.max(bell((p * 2) % 1), p < 0.5 ? 0.0 : bell((p - 0.5) * 2));
      overlay = <AbsoluteFill style={{ backgroundColor: "#000", opacity: doublePulse * (0.75 + event.intensity * 0.25) }} />;
    } else if (event.transition === "push" || event.transition === "push_ii") {
      const distance = event.transition === "push_ii" ? 0.18 : 0.10;
      const x = dx * width * distance * b * event.intensity;
      const y = dy * height * distance * b * event.intensity;
      const blur = event.transition === "push_ii" ? 6 * b * event.intensity : 0;
      wrapStyle = {
        ...wrapStyle,
        transform: `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px) scale(${(1 + 0.03 * b).toFixed(4)})`,
        filter: blur ? `blur(${blur.toFixed(2)}px)` : undefined,
      };
      overlay = <AbsoluteFill style={{ backgroundColor: "#000", opacity: 0.12 * b }} />;
    } else if (event.transition === "zoom_out") {
      const scale = interpolate(b, [0, 1], [1, 0.86 - 0.08 * event.intensity]);
      wrapStyle = {
        ...wrapStyle,
        transform: `scale(${scale.toFixed(4)})`,
        filter: `brightness(${(1 - 0.22 * b).toFixed(3)})`,
      };
    } else if (event.transition === "before_after_ii") {
      const split = interpolate(p, [0, 1], [-width * 0.45, width * 0.45]);
      wrapStyle = {
        ...wrapStyle,
        filter: `contrast(${(1 + 0.3 * b).toFixed(3)}) saturate(${(1 + 0.2 * b).toFixed(3)})`,
      };
      overlay = (
        <AbsoluteFill>
          <div style={{
            position: "absolute",
            top: 0,
            bottom: 0,
            left: "50%",
            width: 4,
            transform: `translateX(${split.toFixed(2)}px)`,
            background: "rgba(255,255,255,0.9)",
            boxShadow: "0 0 24px rgba(0,0,0,0.35)",
          }} />
          <AbsoluteFill style={{ backgroundColor: "#000", opacity: 0.10 * b }} />
        </AbsoluteFill>
      );
    } else if (event.transition === "dissolve") {
      const dip = interpolate(b, [0, 1], [1, 1 - 0.85 * event.intensity]);
      wrapStyle = {
        ...wrapStyle,
        opacity: dip,
      };
      overlay = <AbsoluteFill style={{ backgroundColor: "#000", opacity: 0.25 * b * event.intensity }} />;
    } else if (event.transition === "slide") {
      const x = dx * width * b;
      const y = dy * height * b;
      wrapStyle = {
        ...wrapStyle,
        transform: `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px)`,
      };
      overlay = <AbsoluteFill style={{ backgroundColor: "#000", opacity: 0.10 * b }} />;
    } else if (event.transition === "wipe") {
      const horizontal = dx !== 0;
      const reveal = (1 - p) * 100;
      // Reveal the frame from the leading edge defined by direction.
      const clip = horizontal
        ? (dx > 0 ? `inset(0 0 0 ${reveal}%)` : `inset(0 ${reveal}% 0 0)`)
        : (dy > 0 ? `inset(${reveal}% 0 0 0)` : `inset(0 0 ${reveal}% 0)`);
      wrapStyle = {
        ...wrapStyle,
        clipPath: clip,
      };
      // A bright blade riding the wipe edge.
      const edge: React.CSSProperties = horizontal
        ? {
            position: "absolute",
            top: 0,
            bottom: 0,
            width: 6,
            left: `${dx > 0 ? reveal : 100 - reveal}%`,
            background: "rgba(255,255,255,0.9)",
            boxShadow: "0 0 24px rgba(255,255,255,0.6)",
          }
        : {
            position: "absolute",
            left: 0,
            right: 0,
            height: 6,
            top: `${dy > 0 ? reveal : 100 - reveal}%`,
            background: "rgba(255,255,255,0.9)",
            boxShadow: "0 0 24px rgba(255,255,255,0.6)",
          };
      overlay = (
        <AbsoluteFill>
          <div style={edge} />
        </AbsoluteFill>
      );
    }
  }

  return (
    <AbsoluteFill>
      <div style={wrapStyle}>{children}</div>
      {overlay}
    </AbsoluteFill>
  );
};

