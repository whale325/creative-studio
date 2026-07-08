// The DOM/CSS effects renderer. Each component takes an active EffectEvent and
// the *current ms within the video*, then returns either a style object (for
// wrap-effects applied to the video element) or a JSX element (for overlay
// effects layered on top of it). EffectsOverlay composes them.
//
// Everything here is DETERMINISTIC — no Math.random — so Remotion's
// frame-by-frame rendering produces stable output across re-renders.

import { AbsoluteFill } from "remotion";
import { EFFECT_PRESETS, bellEnvelope, eventProgress } from "./presets";

export interface EffectEvent {
  effect: string;
  startMs: number;
  endMs: number;
  intensity: number;
}

// ============================================================================
// WRAP EFFECTS — applied as style transforms / filters on the video wrapper.
// They mutate a single CSS style object; EffectsOverlay merges results.
// ============================================================================

export interface WrapStyleDelta {
  transform?: string;       // appended to any prior transform with a space
  filter?: string;          // appended to any prior filter with a space
  opacity?: number;         // multiplied into running opacity (>=0)
}

export function shakeDelta(event: EffectEvent, currentMs: number): WrapStyleDelta {
  const p = eventProgress(currentMs, event.startMs, event.endMs);
  const { amplitudePx, freqX, freqY } = EFFECT_PRESETS.shake;
  const amp = amplitudePx(event.intensity) * (1 - p); // damped to 0 by end
  const dx = Math.sin(p * freqX * Math.PI * 2) * amp;
  const dy = Math.cos(p * freqY * Math.PI * 2) * amp;
  return { transform: `translate(${dx.toFixed(2)}px, ${dy.toFixed(2)}px)` };
}

export function zoomPunchDelta(event: EffectEvent, currentMs: number): WrapStyleDelta {
  const p = eventProgress(currentMs, event.startMs, event.endMs);
  const { maxScale } = EFFECT_PRESETS.zoom_punch;
  const peak = maxScale(event.intensity);
  const scale = 1 + (peak - 1) * bellEnvelope(p);
  return { transform: `scale(${scale.toFixed(4)})` };
}

export function zoomDelta(event: EffectEvent, currentMs: number): WrapStyleDelta {
  // Back-and-forth pulse: a full sine over the window so scale rises above 1,
  // returns, dips below 1, then returns to rest — distinct from zoom_punch's
  // single bell push that only ever zooms in.
  const p = eventProgress(currentMs, event.startMs, event.endMs);
  const { amplitude, cycles } = EFFECT_PRESETS.zoom;
  const scale = 1 + amplitude(event.intensity) * Math.sin(p * Math.PI * 2 * cycles);
  return { transform: `scale(${scale.toFixed(4)})` };
}

export function blurPulseDelta(event: EffectEvent, currentMs: number): WrapStyleDelta {
  const p = eventProgress(currentMs, event.startMs, event.endMs);
  const { maxBlurPx } = EFFECT_PRESETS.blur_pulse;
  const blur = maxBlurPx(event.intensity) * bellEnvelope(p);
  return { filter: `blur(${blur.toFixed(2)}px)` };
}

export function flickerDelta(event: EffectEvent, currentMs: number): WrapStyleDelta {
  // Square-wave between minOpacity and 1.0 at the configured frequency.
  const { minOpacity, frequencyHz } = EFFECT_PRESETS.flicker;
  const hz = frequencyHz(event.intensity);
  const half = 1000 / (hz * 2);
  const elapsed = currentMs - event.startMs;
  const lit = Math.floor(elapsed / half) % 2 === 0;
  return { opacity: lit ? 1 : minOpacity(event.intensity) };
}

export function chromaGlitchDelta(event: EffectEvent, currentMs: number): WrapStyleDelta {
  const p = eventProgress(currentMs, event.startMs, event.endMs);
  const env = bellEnvelope(p);
  const { offsetPx, contrast, saturation } = EFFECT_PRESETS.chroma_glitch;
  const split = offsetPx(event.intensity) * env;
  return {
    filter: [
      `saturate(${(1 + (saturation(event.intensity) - 1) * env).toFixed(3)})`,
      `contrast(${(1 + (contrast(event.intensity) - 1) * env).toFixed(3)})`,
      `drop-shadow(${split.toFixed(2)}px 0 rgba(255,0,72,${(0.55 * env).toFixed(3)}))`,
      `drop-shadow(${(-split).toFixed(2)}px 0 rgba(0,240,255,${(0.55 * env).toFixed(3)}))`,
    ].join(" "),
  };
}

export function glitchDelta(event: EffectEvent, currentMs: number): WrapStyleDelta {
  const p = eventProgress(currentMs, event.startMs, event.endMs);
  const { offsetPx, skewDeg } = EFFECT_PRESETS.glitch;
  const step = Math.floor(p * 12);
  const direction = step % 2 === 0 ? 1 : -1;
  const amp = offsetPx(event.intensity) * (1 - p);
  const dx = direction * amp;
  const skew = direction * skewDeg(event.intensity) * bellEnvelope(p);
  return {
    transform: `translateX(${dx.toFixed(2)}px) skewX(${skew.toFixed(2)}deg)`,
    filter: `contrast(${(1.05 + 0.35 * event.intensity).toFixed(3)}) saturate(${(1.2 + event.intensity).toFixed(3)})`,
  };
}

// Compose deltas into a single CSS style. Multiple transforms chain with
// spaces (CSS interprets in left-to-right matrix order). Opacities multiply.
export function mergeWrapDeltas(deltas: WrapStyleDelta[]): React.CSSProperties {
  const transforms: string[] = [];
  const filters: string[] = [];
  let opacity = 1;
  for (const d of deltas) {
    if (d.transform) transforms.push(d.transform);
    if (d.filter) filters.push(d.filter);
    if (d.opacity !== undefined) opacity *= d.opacity;
  }
  const style: React.CSSProperties = {};
  if (transforms.length) style.transform = transforms.join(" ");
  if (filters.length) style.filter = filters.join(" ");
  if (opacity !== 1) style.opacity = opacity;
  return style;
}

// ============================================================================
// OVERLAY EFFECTS — rendered as absolutely-positioned elements ABOVE the video.
// ============================================================================

export const FlashOverlay: React.FC<{ event: EffectEvent; currentMs: number }> = ({
  event, currentMs,
}) => {
  const p = eventProgress(currentMs, event.startMs, event.endMs);
  const { color, maxOpacity } = EFFECT_PRESETS.flash;
  const opacity = maxOpacity(event.intensity) * bellEnvelope(p);
  return (
    <AbsoluteFill
      style={{ backgroundColor: color, opacity, pointerEvents: "none" }}
    />
  );
};

export const VignetteOverlay: React.FC<{ event: EffectEvent; currentMs: number }> = ({
  event, currentMs,
}) => {
  const p = eventProgress(currentMs, event.startMs, event.endMs);
  const { maxStrength } = EFFECT_PRESETS.vignette_pulse;
  const strength = maxStrength(event.intensity) * bellEnvelope(p);
  // Radial gradient: transparent at centre, darkening toward corners.
  // The black stop's opacity is `strength`; the inner stop stays clear so the
  // pulse looks like edges closing in rather than a screen-wide dim.
  return (
    <AbsoluteFill
      style={{
        background: `radial-gradient(ellipse at center, ` +
          `rgba(0,0,0,0) 40%, rgba(0,0,0,${strength.toFixed(3)}) 100%)`,
        pointerEvents: "none",
      }}
    />
  );
};

export const CrtScanlineOverlay: React.FC<{ event: EffectEvent; currentMs: number }> = ({
  event, currentMs,
}) => {
  const p = eventProgress(currentMs, event.startMs, event.endMs);
  const env = bellEnvelope(p);
  const { lineOpacity, noiseOpacity, lineHeightPx } = EFFECT_PRESETS.crt_scanline;
  const lineAlpha = lineOpacity(event.intensity) * env;
  const noiseAlpha = noiseOpacity(event.intensity) * env;
  const drift = Math.floor((currentMs - event.startMs) / 24) % lineHeightPx;
  return (
    <AbsoluteFill
      style={{
        backgroundImage: [
          `repeating-linear-gradient(0deg, rgba(0,0,0,${lineAlpha.toFixed(3)}) 0px, rgba(0,0,0,${lineAlpha.toFixed(3)}) 1px, transparent 1px, transparent ${lineHeightPx}px)`,
          `repeating-linear-gradient(90deg, rgba(255,255,255,${noiseAlpha.toFixed(3)}) 0px, transparent 1px, transparent 3px)`,
        ].join(", "),
        backgroundPosition: `0 ${drift}px, 0 0`,
        mixBlendMode: "multiply",
        pointerEvents: "none",
      }}
    />
  );
};

export const FilmGrainOverlay: React.FC<{ event: EffectEvent; currentMs: number }> = ({
  event, currentMs,
}) => {
  // Film grain is constant texture, not a bell pulse — it stays present for the
  // whole event. The turbulence seed steps every ~50ms so the speck pattern
  // reshuffles (animated grain) while remaining deterministic per frame (no
  // Math.random). A gentle sine on opacity gives an organic "breathing" feel.
  const { baseFrequency, baseOpacity, flicker } = EFFECT_PRESETS.film_grain;
  const elapsed = currentMs - event.startMs;
  const seed = Math.floor(elapsed / 50) % 100;
  const freq = baseFrequency(event.intensity).toFixed(3);
  const op = baseOpacity(event.intensity);
  const flick = 1 - flicker * (0.5 + 0.5 * Math.sin(elapsed / 60));
  // Grayscale fractal noise: mid-gray = neutral under `overlay` blend, lighter
  // specks brighten, darker specks darken — the classic grain look.
  const svg =
    `<svg xmlns='http://www.w3.org/2000/svg' width='140' height='140'>` +
    `<filter id='g'>` +
    `<feTurbulence type='fractalNoise' baseFrequency='${freq}' numOctaves='2' seed='${seed}' stitchTiles='stitch'/>` +
    `<feColorMatrix type='saturate' values='0'/>` +
    `</filter>` +
    `<rect width='100%' height='100%' filter='url(#g)'/>` +
    `</svg>`;
  const uri = `url("data:image/svg+xml;utf8,${encodeURIComponent(svg)}")`;
  return (
    <AbsoluteFill
      style={{
        backgroundImage: uri,
        backgroundSize: "140px 140px",
        backgroundRepeat: "repeat",
        opacity: op * flick,
        mixBlendMode: "overlay",
        pointerEvents: "none",
      }}
    />
  );
};

export const GlitchBarsOverlay: React.FC<{ event: EffectEvent; currentMs: number }> = ({
  event, currentMs,
}) => {
  const p = eventProgress(currentMs, event.startMs, event.endMs);
  const { barOpacity } = EFFECT_PRESETS.glitch;
  const alpha = barOpacity(event.intensity) * bellEnvelope(p);
  const shift = (Math.floor((currentMs - event.startMs) / 32) % 5) * 9;
  return (
    <AbsoluteFill
      style={{
        backgroundImage:
          `repeating-linear-gradient(180deg, ` +
          `rgba(255,255,255,${alpha.toFixed(3)}) ${shift}px, ` +
          `rgba(255,255,255,${alpha.toFixed(3)}) ${shift + 2}px, ` +
          `transparent ${shift + 2}px, transparent ${shift + 42}px)`,
        mixBlendMode: "screen",
        pointerEvents: "none",
      }}
    />
  );
};
