// The 8 public caption presets, expressed as combinations of three orthogonal
// axes. Adding a new preset = one line here (+ a Python entry) — no new renderer
// code, because CaptionOverlay renders any (reveal × emphasis × decoration).

export type Reveal = "all_at_once" | "word_by_word" | "typewriter" | "karaoke_fill";
export type Emphasis = "none" | "highlight" | "pop" | "highlight_pop" | "highlight_drop";
export type Decoration = "solid" | "outline_shadow" | "gradient" | "neon_glow" | "glitch";

export interface StylePreset {
  reveal: Reveal;
  emphasis: Emphasis;
  decoration: Decoration;
  cursor?: boolean; // typewriter caret
}

export const STYLE_PRESETS: Record<string, StylePreset> = {
  highlight:      { reveal: "all_at_once",  emphasis: "highlight", decoration: "outline_shadow" },
  karaoke:        { reveal: "karaoke_fill", emphasis: "highlight", decoration: "outline_shadow" },
  word_by_word:   { reveal: "word_by_word", emphasis: "highlight", decoration: "outline_shadow" },
  typewriter:     { reveal: "typewriter",   emphasis: "highlight", decoration: "solid", cursor: true },
  outline_shadow: { reveal: "all_at_once",  emphasis: "none",      decoration: "outline_shadow" },
  pop_on:         { reveal: "word_by_word", emphasis: "pop",       decoration: "outline_shadow" },
  gradient:       { reveal: "all_at_once",  emphasis: "highlight", decoration: "gradient" },
  neon_glow:      { reveal: "all_at_once",  emphasis: "highlight", decoration: "neon_glow" },
  viral_highlight:{ reveal: "all_at_once",  emphasis: "highlight_pop", decoration: "outline_shadow" },
  word_pop_highlight:{ reveal: "word_by_word", emphasis: "highlight_pop", decoration: "outline_shadow" },
  drop_highlight:{ reveal: "all_at_once", emphasis: "highlight_drop", decoration: "outline_shadow" },
  // 故障风 — active word splits into RGB channels (text-shadow offsets) + jitter.
  glitch_text:    { reveal: "all_at_once",  emphasis: "highlight", decoration: "glitch" },
  // 普通字幕 — traditional subtitle: whole line, white, no per-word highlight.
  plain:          { reveal: "all_at_once",  emphasis: "none",      decoration: "outline_shadow" },
};

export const DEFAULT_PRESET: StylePreset = STYLE_PRESETS.highlight;

export function resolvePreset(style?: string): StylePreset {
  return (style && STYLE_PRESETS[style]) || DEFAULT_PRESET;
}
