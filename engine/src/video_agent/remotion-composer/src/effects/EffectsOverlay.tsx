// Time dispatcher: given the full event stream + current frame, decide which
// effects are active right now and compose them onto the children (video).
//
// Wrap effects mutate a single style on the video container. Overlay effects
// stack as siblings on top.
// Same-effect overlap: we take the LAST active event (Python timeline doesn't
// dedup; this layer makes the deterministic call so two overlapping shakes
// don't sum to chaos).

import { AbsoluteFill, useCurrentFrame, useVideoConfig } from "remotion";
import {
  EffectEvent,
  CrtScanlineOverlay,
  FilmGrainOverlay,
  FlashOverlay,
  GlitchBarsOverlay,
  VignetteOverlay,
  blurPulseDelta,
  chromaGlitchDelta,
  flickerDelta,
  glitchDelta,
  mergeWrapDeltas,
  shakeDelta,
  zoomDelta,
  zoomPunchDelta,
} from "./components";

export interface EffectsOverlayProps {
  events: EffectEvent[];
  children: React.ReactNode; // typically <OffthreadVideo>
}

function activeAt(events: EffectEvent[], effect: string, currentMs: number): EffectEvent | undefined {
  // Walk from the end so the LAST overlapping event wins (most recent
  // trigger feels right when a user accidentally chains two of the same).
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e.effect === effect && currentMs >= e.startMs && currentMs < e.endMs) {
      return e;
    }
  }
  return undefined;
}

export const EffectsOverlay: React.FC<EffectsOverlayProps> = ({ events, children }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const currentMs = (frame / fps) * 1000;

  // ---- wrap effects: build a single composed style for the video wrapper.
  const wrapDeltas = [];
  const shake = activeAt(events, "shake", currentMs);
  if (shake) wrapDeltas.push(shakeDelta(shake, currentMs));
  const zoomPunch = activeAt(events, "zoom_punch", currentMs);
  if (zoomPunch) wrapDeltas.push(zoomPunchDelta(zoomPunch, currentMs));
  const zoom = activeAt(events, "zoom", currentMs);
  if (zoom) wrapDeltas.push(zoomDelta(zoom, currentMs));
  const blur = activeAt(events, "blur_pulse", currentMs);
  if (blur) wrapDeltas.push(blurPulseDelta(blur, currentMs));
  const flicker = activeAt(events, "flicker", currentMs);
  if (flicker) wrapDeltas.push(flickerDelta(flicker, currentMs));
  const chroma = activeAt(events, "chroma_glitch", currentMs);
  if (chroma) wrapDeltas.push(chromaGlitchDelta(chroma, currentMs));
  const glitch = activeAt(events, "glitch", currentMs);
  if (glitch) wrapDeltas.push(glitchDelta(glitch, currentMs));

  const wrapStyle: React.CSSProperties = {
    width: "100%",
    height: "100%",
    // transformOrigin centre so scale/translate look natural
    transformOrigin: "50% 50%",
    ...mergeWrapDeltas(wrapDeltas),
  };

  // ---- overlay effects
  const flash = activeAt(events, "flash", currentMs);
  const vignette = activeAt(events, "vignette_pulse", currentMs);
  const crt = activeAt(events, "crt_scanline", currentMs);
  const filmGrain = activeAt(events, "film_grain", currentMs);

  return (
    <AbsoluteFill>
      <div style={wrapStyle}>{children}</div>
      {flash && <FlashOverlay event={flash} currentMs={currentMs} />}
      {vignette && <VignetteOverlay event={vignette} currentMs={currentMs} />}
      {crt && <CrtScanlineOverlay event={crt} currentMs={currentMs} />}
      {filmGrain && <FilmGrainOverlay event={filmGrain} currentMs={currentMs} />}
      {glitch && <GlitchBarsOverlay event={glitch} currentMs={currentMs} />}
    </AbsoluteFill>
  );
};
