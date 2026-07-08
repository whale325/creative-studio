// Per-effect parameter mapping. The Python side sends `{effect, intensity}`
// only — this file turns intensity (0..1) into renderer-internal numbers.
//
// Adding a preset = one line here PLUS a Python entry in
// modules/post/effects/config.py SUPPORTED_EFFECTS. A parity test guards
// the dual registry (see tests/modules/test_effects_registry_parity.py).

export type EffectKind =
  | "flash"
  | "shake"
  | "zoom_punch"
  | "zoom"
  | "flicker"
  | "blur_pulse"
  | "vignette_pulse"
  | "chroma_glitch"
  | "crt_scanline"
  | "glitch"
  | "film_grain";

// One entry per SUPPORTED_EFFECTS key (parity-tested). Each holds either
// parameter resolvers (functions of intensity) or static config. Centralising
// the mapping means renderer components don't have to re-derive "what does
// intensity 0.7 mean" — they read from EFFECT_PRESETS.
export const EFFECT_PRESETS = {
  flash: {
    color: "#FFFFFF",
    // 0.0 → 50% peak opacity; 1.0 → 100%. Peak hits at p=0.5 (bell curve).
    maxOpacity: (i: number) => 0.5 + 0.5 * i,
  },
  shake: {
    // pixel offset at peak; damped to 0 by event end.
    amplitudePx: (i: number) => 4 + 20 * i, // 4..24 px
    // independent x/y frequencies (cycles per event duration) so motion isn't
    // a clean ellipse — looks more "real" than a sine pair at the same freq.
    freqX: 12,
    freqY: 9,
  },
  zoom_punch: {
    // 1.05..1.20 peak scale. Symmetric bell, ease-in-out feel.
    maxScale: (i: number) => 1.05 + 0.15 * i,
  },
  zoom: {
    // Back-and-forth scale pulse: oscillates ABOVE and BELOW 1 (distinct from
    // zoom_punch's one-way bell push). amplitude 0.04..0.20 → scale 0.80..1.20.
    amplitude: (i: number) => 0.04 + 0.16 * i,
    // Full in→out cycles across the event window.
    cycles: 1,
  },
  flicker: {
    // square-wave between minOpacity and 1.0.
    minOpacity: (i: number) => 0.6 - 0.3 * i, // 0.6..0.3
    frequencyHz: (i: number) => 6 + 6 * i,    // 6..12 Hz
  },
  blur_pulse: {
    // CSS filter blur radius at peak. Bell curve back to 0.
    maxBlurPx: (i: number) => 4 + 12 * i, // 4..16 px
  },
  vignette_pulse: {
    // radial-gradient darkness at peak (0..1, 1=fully black corners).
    maxStrength: (i: number) => 0.3 + 0.5 * i, // 0.3..0.8
  },

  chroma_glitch: {
    // RGB split amount, emulated with deterministic CSS drop-shadows. This
    // keeps Phase 3 dependency-free while still producing a real visible pass.
    offsetPx: (i: number) => 2 + 10 * i, // 2..12 px
    contrast: (i: number) => 1.05 + 0.45 * i,
    saturation: (i: number) => 1.2 + 1.6 * i,
  },
  crt_scanline: {
    lineOpacity: (i: number) => 0.12 + 0.28 * i,
    noiseOpacity: (i: number) => 0.04 + 0.16 * i,
    lineHeightPx: 4,
  },
  glitch: {
    offsetPx: (i: number) => 4 + 28 * i,
    skewDeg: (i: number) => 1 + 7 * i,
    barOpacity: (i: number) => 0.12 + 0.28 * i,
  },
  film_grain: {
    // SVG feTurbulence frequency — higher = finer specks. 0.6..0.9.
    baseFrequency: (i: number) => 0.6 + 0.3 * i,
    // Overall grain-layer opacity. 0.12..0.40.
    baseOpacity: (i: number) => 0.12 + 0.28 * i,
    // Depth of the organic opacity flicker (fraction subtracted, 0..1).
    flicker: 0.25,
  },
} as const;

// Live effects — the renderer actually paints every SUPPORTED_EFFECTS key.
export const LIVE_EFFECTS: ReadonlySet<EffectKind> = new Set([
  "flash",
  "shake",
  "zoom_punch",
  "zoom",
  "flicker",
  "blur_pulse",
  "vignette_pulse",
  "chroma_glitch",
  "crt_scanline",
  "glitch",
  "film_grain",
]);

// Helper: 0..1 progress through an event window. Clamped.
export function eventProgress(currentMs: number, startMs: number, endMs: number): number {
  if (endMs <= startMs) return 0;
  const p = (currentMs - startMs) / (endMs - startMs);
  return p < 0 ? 0 : p > 1 ? 1 : p;
}

// Bell-curve envelope: 0 at p=0, peaks at 1 at p=0.5, back to 0 at p=1.
// Used by flash/zoom/blur/vignette pulses. sin(π·p) is the cheapest shape
// that has no kinks and identical attack/release.
export function bellEnvelope(p: number): number {
  return Math.sin(Math.PI * p);
}
