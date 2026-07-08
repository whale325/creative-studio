import {
  AbsoluteFill,
  Sequence,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { resolvePreset, StylePreset } from "./presets";

export interface WordCaption {
  word: string;
  startMs: number;
  endMs: number;
}

export interface CaptionAvoidRegion {
  startMs: number;
  endMs?: number | null;
  positionRatio: number;
}

interface CaptionOverlayProps {
  words: WordCaption[];
  style?: string;
  wordsPerPage?: number;
  maxLines?: number;
  maxCharsPerLine?: number | null;
  fontSize?: number;
  color?: string;
  highlightColor?: string;
  fontFamily?: string;
  uppercase?: boolean;
  // Distance of the caption block from the bottom edge. Default 460 clears the
  // TikTok/ad reserved bottom zone (~440px) so it never collides with the
  // platform caption bar / CTA / progress bar.
  bottomPx?: number;
  avoidRegions?: CaptionAvoidRegion[];
  // Text stroke / 描边. strokeWidth omitted → 7px default; 0 → no stroke.
  strokeColor?: string;
  strokeWidth?: number | null;
  // 黑底色块: draw a solid/coloured block behind the caption text (黑底粉字 =
  // bgBox + bgCaptionColor "#000000" + a pink `color`).
  bgBox?: boolean;
  bgCaptionColor?: string;
  // Vertical position: null keeps the legacy bottomPx anchor; otherwise the
  // from-top fraction (0..1) the caption block is centred on.
  positionRatio?: number | null;
}

interface CaptionPage {
  words: WordCaption[];
  startMs: number;
  endMs: number;
}

function pageTextLength(words: WordCaption[]): number {
  return words.reduce((sum, word, index) => sum + word.word.length + (index > 0 ? 1 : 0), 0);
}

function buildPages(words: WordCaption[], wordsPerPage: number, maxLines = 2, maxCharsPerLine?: number | null): CaptionPage[] {
  const pages: CaptionPage[] = [];
  const charLimit = maxLines === 1 && maxCharsPerLine && maxCharsPerLine > 0 ? maxCharsPerLine : null;
  for (let i = 0; i < words.length;) {
    let pageWords = words.slice(i, i + wordsPerPage);
    if (charLimit) {
      while (pageWords.length > 1 && pageTextLength(pageWords) > charLimit) {
        pageWords = pageWords.slice(0, -1);
      }
    }
    if (pageWords.length === 0) continue;
    pages.push({
      words: pageWords,
      startMs: pageWords[0].startMs,
      endMs: pageWords[pageWords.length - 1].endMs,
    });
    i += pageWords.length;
  }
  return pages;
}

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

// The black outline behind outline_shadow / karaoke styles. Stroke width+colour
// are configurable (描边): strokeWidth omitted → 7px default; 0 → no stroke.
function makeOutline(
  strokeColor = "#000000",
  strokeWidth?: number | null
): React.CSSProperties {
  const w = strokeWidth ?? 7;
  return {
    WebkitTextStroke: w > 0 ? `${w}px ${strokeColor}` : undefined,
    paintOrder: "stroke fill" as const,
    textShadow: "0 2px 8px rgba(0,0,0,0.55)",
  };
}
const OUTLINE = makeOutline();

interface WordState {
  isActive: boolean;
  isPast: boolean;
  progress: number; // 0..1 within the active word
}

// --- Decoration: owns color / fill / stroke / glow (NOT transform/visibility) ---
function paintFor(
  preset: StylePreset,
  s: WordState,
  color: string,
  highlight: string,
  outline: React.CSSProperties = OUTLINE
): React.CSSProperties {
  const dim = `${color}99`;

  // karaoke_fill paints the active word as a left→right two-colour sweep.
  if (preset.reveal === "karaoke_fill") {
    const base = preset.decoration === "outline_shadow" ? outline : {};
    if (s.isActive) {
      const p = (s.progress * 100).toFixed(1);
      return {
        ...base,
        color: "transparent",
        backgroundImage: `linear-gradient(90deg, ${highlight} 0%, ${highlight} ${p}%, ${color} ${p}%, ${color} 100%)`,
        WebkitBackgroundClip: "text",
        backgroundClip: "text",
      };
    }
    return { ...base, color: s.isPast ? highlight : color };
  }

  switch (preset.decoration) {
    case "solid":
    case "outline_shadow": {
      const base = preset.decoration === "outline_shadow" ? outline : {};
      let c = color;
      if (preset.emphasis === "highlight" || preset.emphasis === "highlight_pop" || preset.emphasis === "highlight_drop") {
        c = s.isActive ? highlight : s.isPast ? color : dim;
      }
      return { ...base, color: c };
    }
    case "gradient": {
      return {
        color: "transparent",
        backgroundImage: `linear-gradient(90deg, ${highlight}, ${color})`,
        WebkitBackgroundClip: "text",
        backgroundClip: "text",
        WebkitTextStroke: "2px rgba(0,0,0,0.45)",
        filter: s.isActive ? "brightness(1.3)" : "brightness(1)",
        textShadow: "0 2px 10px rgba(0,0,0,0.4)",
      };
    }
    case "neon_glow": {
      const layers = s.isActive ? [4, 10, 20, 36, 56] : [4, 10, 22];
      return {
        color: s.isActive ? "#ffffff" : "#eaffea",
        textShadow: layers.map((b) => `0 0 ${b}px ${highlight}`).join(", "),
      };
    }
    case "glitch": {
      // 故障风：活动词做 RGB 通道分离 (cyan/magenta 偏移) — 抖动由 WordSpan 的
      // transform 负责 (那里有 frame)。非活动词保持普通白字。
      if (s.isActive) {
        return {
          color: "#ffffff",
          textShadow: `-2px 0 #00fff9, 2px 0 #ff00c1, 0 0 6px ${highlight}`,
        };
      }
      return { color: s.isPast ? color : dim };
    }
  }
  // H3: explicit fallback so an unexpected decoration never silently drops paint
  return { color };
}

const Cursor: React.FC<{ frame: number; fps: number }> = ({ frame, fps }) => {
  const on = Math.floor(frame / Math.max(1, Math.round(fps * 0.4))) % 2 === 0;
  return <span style={{ opacity: on ? 1 : 0 }}>|</span>;
};

const WordSpan: React.FC<{
  w: WordCaption;
  pageStartMs: number;
  currentMs: number;
  preset: StylePreset;
  color: string;
  highlight: string;
  outline: React.CSSProperties;
  frame: number;
  fps: number;
  uppercase: boolean;
}> = ({ w, pageStartMs, currentMs, preset, color, highlight, outline, frame, fps, uppercase }) => {
  const isActive = w.startMs <= currentMs && w.endMs > currentMs;
  const isPast = w.endMs <= currentMs;
  const progress = isActive
    ? clamp01((currentMs - w.startMs) / Math.max(1, w.endMs - w.startMs))
    : isPast
    ? 1
    : 0;
  const state: WordState = { isActive, isPast, progress };

  // --- Reveal: visibility + (typewriter) partial content ---
  let opacity = 1;
  const wordText = uppercase ? w.word.toUpperCase() : w.word;
  let content: React.ReactNode = wordText;
  const sequential = preset.reveal === "word_by_word" || preset.reveal === "typewriter";
  if (sequential && !isActive && !isPast) opacity = 0; // future hidden, layout preserved
  if (preset.reveal === "typewriter" && isActive) {
    const n = Math.max(1, Math.round(progress * wordText.length));
    content = (
      <>
        {wordText.slice(0, n)}
        {preset.cursor ? <Cursor frame={frame} fps={fps} /> : null}
      </>
    );
  }

  // --- Emphasis: transform / weight (orthogonal to colour) ---
  let scale = 1;
  let fontWeight = 800;
  const popEmphasis = preset.emphasis === "pop" || preset.emphasis === "highlight_pop";
  let dropY = 0;
  if (popEmphasis && isActive) {
    const activeFromFrame = Math.max(0, Math.round(((w.startMs - pageStartMs) / 1000) * fps));
    const popLocal = spring({
      frame: frame - activeFromFrame,
      fps,
      config: { damping: 18, stiffness: 180, mass: 0.7 },
      durationInFrames: 6,
    });
    const popTarget = preset.emphasis === "highlight_pop"
      ? preset.reveal === "word_by_word" ? 1.06 : 1.08
      : 1.16;
    scale = interpolate(popLocal, [0, 1], [1.0, popTarget], { extrapolateRight: "clamp" });
  }
  if (preset.emphasis === "highlight_drop" && isActive) {
    const activeFromFrame = Math.max(0, Math.round(((w.startMs - pageStartMs) / 1000) * fps));
    const dropLocal = spring({
      frame: frame - activeFromFrame,
      fps,
      config: { damping: 14, stiffness: 170, mass: 0.55 },
      durationInFrames: 8,
    });
    dropY = interpolate(dropLocal, [0, 1], [-12, 0], { extrapolateRight: "clamp" });
  }
  if ((preset.emphasis === "highlight" || preset.emphasis === "highlight_pop" || preset.emphasis === "highlight_drop") && isActive) fontWeight = 900;
  const compactWordByWord = preset.reveal === "word_by_word";
  const viral = preset.emphasis === "highlight_pop";

  // --- Glitch jitter: tiny per-frame translate on the active word (frame lives
  // here, not in paintFor). Subtle so it reads as 抖动, not chaos. ---
  let jitter = "";
  if (preset.decoration === "glitch" && isActive) {
    const jx = ((frame % 3) - 1) * 2; // -2, 0, 2 px
    const jy = (frame % 2 === 0 ? 1 : -1) * 1; // ±1 px
    jitter = ` translate(${jx}px, ${jy}px)`;
  }

  return (
    <span
      style={{
        display: "inline-block",
        margin: 0,
        opacity,
        fontWeight,
        letterSpacing: viral || compactWordByWord ? "0" : "0.02em",
        transform: `translateY(${dropY}px) scale(${scale})${jitter}`,
        transformOrigin: "center bottom",
        transition: "none",
        ...paintFor(preset, state, color, highlight, outline),
      }}
    >
      {content}
    </span>
  );
};

const PageRenderer: React.FC<{
  page: CaptionPage;
  preset: StylePreset;
  fontSize: number;
  color: string;
  highlight: string;
  outline: React.CSSProperties;
  fontFamily: string;
  bottomPx: number;
  avoidRegions: CaptionAvoidRegion[];
  bgBox: boolean;
  bgCaptionColor: string;
  positionRatio: number | null;
  uppercase: boolean;
}> = ({ page, preset, fontSize, color, highlight, outline, fontFamily, bottomPx, avoidRegions, bgBox, bgCaptionColor, positionRatio, uppercase }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const currentMs = page.startMs + (frame / fps) * 1000;
  const activeAvoid = avoidRegions.find((region) => {
    const endMs = region.endMs ?? Number.POSITIVE_INFINITY;
    return currentMs >= region.startMs && currentMs < endMs;
  });
  const effectivePositionRatio = activeAvoid?.positionRatio ?? positionRatio;

  const entrance = spring({ frame, fps, config: { damping: 18, stiffness: 120 } });
  const entranceY = interpolate(entrance, [0, 1], [20, 0]);

  // Vertical anchor: null → legacy flex-end + paddingBottom; a ratio → absolute,
  // centred on that from-top fraction.
  const fillStyle: React.CSSProperties =
    effectivePositionRatio != null
      ? { justifyContent: "flex-start", alignItems: "center" }
      : { justifyContent: "flex-end", alignItems: "center", paddingBottom: bottomPx };

  // 黑底色块 — only when bg_box is on; padding gives the block breathing room.
  const boxStyle: React.CSSProperties = bgBox
    ? { padding: "10px 22px", backgroundColor: bgCaptionColor, borderRadius: 10 }
    : { padding: "0 12px" };

  const posStyle: React.CSSProperties =
    effectivePositionRatio != null
      ? {
          position: "absolute",
          top: `${effectivePositionRatio * 100}%`,
          left: "50%",
          right: "auto",
          width: "100%",
          transform: `translate(-50%, calc(-50% + ${entranceY}px))`,
        }
      : { transform: `translateY(${entranceY}px)` };

  const captionGapPx =
    bgBox
      ? Math.max(12, Math.round(fontSize * 0.28))
      : preset.emphasis === "highlight_pop" || preset.emphasis === "highlight_drop"
      ? Math.max(16, Math.round(fontSize * 0.36))
      : Math.max(8, Math.round(fontSize * 0.18));
  const maxWidth = bgBox ? "94%" : preset.emphasis === "highlight_pop" || preset.emphasis === "highlight_drop" ? "78%" : "94%";

  return (
    <AbsoluteFill style={fillStyle}>
      <div
        style={{
          opacity: entrance,
          maxWidth,
          textAlign: "center",
          ...boxStyle,
          ...posStyle,
        }}
      >
        <span
          style={{
            display: "flex",
            flexWrap: "wrap",
            justifyContent: "center",
            alignItems: "baseline",
            columnGap: captionGapPx,
            rowGap: 0,
            fontSize,
            fontWeight: 700,
            fontFamily,
            lineHeight: preset.emphasis === "highlight_pop" ? 1.18 : 1.35,
            whiteSpace: "normal",
          }}
        >
          {page.words.map((w, i) => (
            <WordSpan
              key={`${w.startMs}-${i}`}
              w={w}
              pageStartMs={page.startMs}
              currentMs={currentMs}
              preset={preset}
              color={color}
              highlight={highlight}
              outline={outline}
              frame={frame}
              fps={fps}
              uppercase={uppercase}
            />
          ))}
        </span>
      </div>
    </AbsoluteFill>
  );
};

export const CaptionOverlay: React.FC<CaptionOverlayProps> = ({
  words,
  style = "highlight",
  wordsPerPage = 4,
  maxLines = 2,
  maxCharsPerLine = null,
  fontSize = 52,
  color = "#FFFFFF",
  highlightColor = "#39FF5A",
  fontFamily = `"Arial Rounded MT Bold", "Nunito Sans Black", "Arial Black", "Helvetica Neue", Arial, sans-serif`,
  uppercase = false,
  bottomPx = 460,
  avoidRegions = [],
  strokeColor = "#000000",
  strokeWidth = null,
  bgBox = false,
  bgCaptionColor = "#000000",
  positionRatio = null,
}) => {
  const { fps } = useVideoConfig();
  const preset = resolvePreset(style);
  const pages = buildPages(words, wordsPerPage, maxLines, maxCharsPerLine);
  const outline = makeOutline(strokeColor, strokeWidth);

  return (
    <AbsoluteFill>
      {pages.map((page, i) => {
        const fromFrame = Math.round((page.startMs / 1000) * fps);
        const nextStart = pages[i + 1]?.startMs ?? page.endMs + 500;
        const duration = Math.max(1, Math.round(((nextStart - page.startMs) / 1000) * fps));
        return (
          <Sequence key={i} from={fromFrame} durationInFrames={duration}>
            <PageRenderer
              page={page}
              preset={preset}
              fontSize={fontSize}
              color={color}
              highlight={highlightColor}
              outline={outline}
              fontFamily={fontFamily}
              uppercase={uppercase}
              bottomPx={bottomPx}
              avoidRegions={avoidRegions}
              bgBox={bgBox}
              bgCaptionColor={bgCaptionColor}
              positionRatio={positionRatio}
            />
          </Sequence>
        );
      })}
    </AbsoluteFill>
  );
};
