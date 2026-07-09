import { chatCompletion } from '@/lib/studio-core/gateway';
import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const STYLE_MODEL = process.env.REFERENCE_IMAGE_STYLE_MODEL || process.env.REFERENCE_STYLE_VL_MODEL?.split(',')[0]?.trim() || 'qwen3-vl-plus';
const LOCAL_FFPROBE_BIN = path.join(process.cwd(), 'node_modules', '@ffprobe-installer', 'darwin-arm64', 'ffprobe');
const FFPROBE_BIN = process.env.FFPROBE_BIN || (existsSync(LOCAL_FFPROBE_BIN) ? LOCAL_FFPROBE_BIN : 'ffprobe');
const ENABLE_VL = process.env.REFERENCE_IMAGE_STYLE_VL !== '0';

export type ReferenceActionId =
  | 'subtitle'
  | 'pov_overlay'
  | 'pip_overlay'
  | 'broll_overlay'
  | 'effects'
  | 'transitions'
  | 'audio_mix'
  | 'cta_overlay'
  | 'voice_replace'
  | 'lip_sync';

export interface ReferenceImageAction {
  id: ReferenceActionId;
  label: string;
  module: string;
  category: 'text' | 'visual' | 'audio' | 'timeline';
  required_inputs?: string[];
  default_timing?: { start: number; end: number };
  refactor_required?: boolean;
  migration_note?: string;
}

export interface ReferenceImageAttachment {
  id?: string;
  url: string;
  label?: string;
  type: 'video' | 'image' | 'audio' | string;
  role?: string;
}

export interface ReferenceActionResult {
  action_id: ReferenceActionId;
  module: string;
  enabled: boolean;
  confidence: number;
  source: {
    reference_image_url: string;
    evidence?: string[];
    bbox?: { x: number; y: number; width: number; height: number };
  };
  params: Record<string, unknown>;
  normalized_params?: Record<string, unknown>;
  missing_inputs: Array<{ field: string; role?: string; reason: string }>;
  unsupported_params?: Record<string, unknown>;
  migration_note?: string;
  refactor_required?: boolean;
  step?: { module: string; config: Record<string, unknown> };
  steps?: { module: string; config: Record<string, unknown> }[];
  validation?: { ok: boolean; errors?: string[]; schema_version?: string };
}

export interface ReferenceImageStyleResult {
  reply: string;
  style: {
    summary: string;
    reference_image: { url: string; label?: string; width?: number; height?: number };
    selected_action_ids: ReferenceActionId[];
    action_results: ReferenceActionResult[];
    missing_inputs: ReferenceActionResult['missing_inputs'];
    ignored_detected_elements: string[];
    capability_map: Array<{ feature: string; module?: string; support: string }>;
  };
  steps: { module: string; config?: Record<string, unknown> }[];
}

export const REFERENCE_IMAGE_ACTIONS: ReferenceImageAction[] = [
  { id: 'subtitle', label: '加字幕', module: 'subtitle', category: 'text' },
  { id: 'pov_overlay', label: 'POV', module: 'pov_overlay', category: 'text', default_timing: { start: 0, end: 3 } },
  { id: 'pip_overlay', label: '画中画', module: 'pip_overlay', category: 'visual', required_inputs: ['pip_asset'], default_timing: { start: 5, end: 11 }, migration_note: '标准参数使用 asset_path + asset_type + bbox + anchor + z_index；当前 compiler 会临时转成 video_path/position/width_ratio。' },
];

function clamp(n: unknown, min: number, max: number, fallback: number): number {
  const v = Number(n);
  return Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback;
}

function finiteNumber(n: unknown): number | null {
  const v = Number(n);
  return Number.isFinite(v) ? v : null;
}

function isRecord(x: unknown): x is Record<string, unknown> {
  return Boolean(x && typeof x === 'object' && !Array.isArray(x));
}

function isNonEmptyString(x: unknown): x is string {
  return typeof x === 'string' && x.trim().length > 0;
}

function isNonEmptyArray(x: unknown): x is unknown[] {
  return Array.isArray(x) && x.length > 0;
}

function normalizeOverlayPosition(x: unknown, fallback = 'bottom_left'): string {
  const v = String(x || '').trim();
  return ['top_left', 'top_right', 'top_center', 'bottom_left', 'bottom_right', 'bottom_center', 'center'].includes(v) ? v : fallback;
}

function normalizePipWidthRatio(x: unknown, fallback = 0.62): number {
  const v = Number(x);
  if (!Number.isFinite(v) || v < 0.3) return fallback;
  return Math.max(0.3, Math.min(0.8, v));
}

function pipPositionFromBBox(
  bbox: { x: number; y: number; width: number; height: number } | null,
  fallback: string,
): string {
  if (!bbox) return normalizeOverlayPosition(fallback, 'bottom_left');
  const cx = bbox.x + bbox.width / 2;
  const cy = bbox.y + bbox.height / 2;
  if (cy < 0.36) {
    if (cx < 0.38) return 'top_left';
    if (cx > 0.62) return 'top_right';
    return 'top_center';
  }
  if (cy > 0.64) {
    if (cx < 0.38) return 'bottom_left';
    if (cx > 0.62) return 'bottom_right';
    return 'bottom_center';
  }
  if (cx < 0.36) return 'bottom_left';
  if (cx > 0.64) return 'bottom_right';
  return 'center';
}

function inferPipMaskMode(raw: Record<string, unknown>, bbox: { width: number; height: number } | null): string {
  const direct = String(raw.mask_mode || raw.classification || '').toLowerCase();
  if (/person|cutout|matting|抠图|人像/.test(direct) || raw.person_matting === true) return 'person_cutout';
  if (/feather|vignette|渐隐|羽化/.test(direct)) return 'feathered_rect';
  if (/chroma|green|blue|绿幕|蓝幕|抠像/.test(direct) || raw.chroma_key_hint) return 'chroma_key';
  if (bbox && bbox.width >= 0.5 && bbox.height >= 0.32) return 'large_window';
  return 'rect';
}

function pipLooksLikeTextCard(raw: Record<string, unknown>, bbox: { x: number; y: number; width: number; height: number } | null): boolean {
  if (!bbox) return false;
  const direct = JSON.stringify({
    classification: raw.classification,
    mask_mode: raw.mask_mode,
    evidence: raw.evidence,
  }).toLowerCase();
  const mentionsPerson = /person|cutout|matting|host|speaker|human|portrait|抠图|人像|人物|口播/.test(direct);
  const mentionsCard = /text|caption|card|white box|speech|message|文字|文本|卡片|白色/.test(direct);
  const topBand = bbox.y < 0.18 && bbox.height <= 0.28;
  const shallowWide = bbox.width >= 0.28 && bbox.height <= 0.22;
  return !mentionsPerson && (mentionsCard || (topBand && shallowWide));
}

function pipLooksLikeUiControl(bbox: { x: number; y: number; width: number; height: number } | null): boolean {
  if (!bbox) return false;
  return bbox.x >= 0.72 && bbox.width <= 0.2 && bbox.height <= 0.2;
}

function povLooksLikeSubtitle(bbox: { x: number; y: number; width: number; height: number } | null): boolean {
  if (!bbox) return false;
  return bbox.y >= 0.55 || bbox.height <= 0.09;
}

function subtitleLooksLikeTopCard(bbox: { x: number; y: number; width: number; height: number } | null): boolean {
  if (!bbox) return false;
  return bbox.y < 0.35 && bbox.width >= 0.45;
}

function attachmentLooksLikePersonCutout(a?: ReferenceImageAttachment): boolean {
  if (!a) return false;
  return /person|cutout|matting|host|speaker|talk|face|human|portrait|人像|人物|抠图|口播|成人|素材2/i.test(`${a.label || ''} ${a.role || ''} ${a.id || ''}`);
}

function subtitleAvoidRegionForPip(params: Record<string, unknown>): { start: number; end?: number; position_ratio: number } | null {
  const maskMode = String(params.mask_mode || '').toLowerCase();
  const processing = isRecord(params.processing) ? params.processing : {};
  const isPersonCutout = maskMode === 'person_cutout' || processing.person_matting === true;
  const anchor = String(params.anchor || params.position || '').toLowerCase();
  if (!isPersonCutout || !['bottom_left', 'bottom_right'].includes(anchor)) return null;
  const timeline = isRecord(params.timeline) ? params.timeline : {};
  const start = finiteNumber(timeline.start) ?? 0;
  const end = finiteNumber(timeline.end);
  return {
    start,
    ...(end != null ? { end } : {}),
    position_ratio: 0.5,
  };
}

function pipTimelineFromPrompt(prompt?: string): { start: number; end: number; source: string } {
  const text = String(prompt || '');
  const range = text.match(/(?:从|第)?\s*(\d+(?:\.\d+)?)\s*(?:秒|s)?\s*(?:到|至|-|~|—)\s*(\d+(?:\.\d+)?)\s*(?:秒|s)?/i);
  if (range) {
    const start = Number(range[1]);
    const end = Number(range[2]);
    if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
      return { start: Math.max(0, start), end, source: 'user_prompt' };
    }
  }
  const firstSeconds = text.match(/前\s*(\d+(?:\.\d+)?)\s*(?:秒|s)/i);
  if (firstSeconds) {
    const end = Number(firstSeconds[1]);
    if (Number.isFinite(end) && end > 0) return { start: 0, end, source: 'user_prompt' };
  }
  return { start: 5, end: 11, source: 'default' };
}

function normalizePipTimeline(timeline: { start: number; end: number; source: string }): { start: number; end: number; source: string } {
  const start = timeline.start;
  const end = timeline.end;
  const safeStart = Math.max(0, start);
  const safeEnd = end > safeStart ? end : safeStart + 3;
  return { start: safeStart, end: safeEnd, source: timeline.source };
}

function pipMarginRatioFromBBox(bbox: { x: number; y: number; width: number; height: number } | null, fallback: unknown): number {
  if (!bbox) return clamp(fallback, 0, 0.1, 0);
  const nearestEdge = Math.min(bbox.x, bbox.y, Math.max(0, 1 - bbox.x - bbox.width), Math.max(0, 1 - bbox.y - bbox.height));
  return clamp(nearestEdge, 0, 0.1, 0);
}

const SUBTITLE_STYLES = ['karaoke', 'word_by_word', 'highlight', 'typewriter', 'outline_shadow', 'pop_on', 'gradient', 'neon_glow', 'viral_highlight', 'word_pop_highlight', 'drop_highlight', 'glitch_text', 'plain'];
const SUBTITLE_POSITIONS = ['bottom', 'center', 'top', 'three_fifths', 'four_fifths'];

function normalizeSubtitleStyle(x: unknown, fallback = 'viral_highlight'): string {
  const v = String(x || '').trim();
  if (SUBTITLE_STYLES.includes(v)) return v;
  if (['bold', 'outline', 'shadow', 'bold_outline'].includes(v)) return 'outline_shadow';
  return fallback;
}

function normalizeSubtitlePosition(x: unknown, fallback = 'four_fifths'): string {
  const v = String(x || '').trim();
  if (SUBTITLE_POSITIONS.includes(v)) return v;
  if (v === 'bottom_center' || v === 'lower_third') return 'bottom';
  if (v === 'middle') return 'center';
  return fallback;
}

function subtitlePositionFromRatio(x: unknown): string | null {
  const v = Number(x);
  if (!Number.isFinite(v)) return null;
  if (v >= 0.72) return 'four_fifths';
  if (v >= 0.54) return 'three_fifths';
  if (v >= 0.38) return 'center';
  return 'top';
}

function normalizeRatioBBox(x: unknown): { x: number; y: number; width: number; height: number } | null {
  if (Array.isArray(x) && x.length >= 4) {
    const nums = x.slice(0, 4).map(Number);
    if (nums.every(Number.isFinite)) {
      const [x1, y1, x2, y2] = nums;
      const left = Math.max(0, Math.min(1, Math.min(x1, x2)));
      const top = Math.max(0, Math.min(1, Math.min(y1, y2)));
      const right = Math.max(0, Math.min(1, Math.max(x1, x2)));
      const bottom = Math.max(0, Math.min(1, Math.max(y1, y2)));
      if (right > left && bottom > top) return { x: left, y: top, width: right - left, height: bottom - top };
    }
  }
  if (isRecord(x)) {
    const left = finiteNumber(x.x);
    const top = finiteNumber(x.y);
    const width = finiteNumber(x.width);
    const height = finiteNumber(x.height);
    if (left != null && top != null && width != null && height != null && width > 0 && height > 0) {
      return {
        x: Math.max(0, Math.min(1, left)),
        y: Math.max(0, Math.min(1, top)),
        width: Math.max(0.001, Math.min(1, width)),
        height: Math.max(0.001, Math.min(1, height)),
      };
    }
  }
  return null;
}

function subtitleGridFromBBox(bbox: { x: number; y: number; width: number; height: number }): string {
  const cx = bbox.x + bbox.width / 2;
  const cy = bbox.y + bbox.height / 2;
  const col = cx < 1 / 3 ? 'left' : cx < 2 / 3 ? 'center' : 'right';
  const row = cy < 1 / 3 ? 'top' : cy < 2 / 3 ? 'middle' : 'bottom';
  return `${row}_${col}`;
}

function subtitleFifthFromRatio(y: number): 1 | 2 | 3 | 4 | 5 {
  if (y < 0.2) return 1;
  if (y < 0.4) return 2;
  if (y < 0.6) return 3;
  if (y < 0.8) return 4;
  return 5;
}

function subtitlePositionSemantic(y: number): {
  mode: 'fifth' | 'precise';
  preset: 'one_fifth' | 'two_fifths' | 'three_fifths' | 'four_fifths' | 'five_fifths' | 'precise';
  label: string;
} {
  const fifths = [
    { y: 0.2, preset: 'one_fifth', label: '屏幕五分之一' },
    { y: 0.4, preset: 'two_fifths', label: '屏幕五分之二' },
    { y: 0.6, preset: 'three_fifths', label: '屏幕五分之三' },
    { y: 0.8, preset: 'four_fifths', label: '屏幕五分之四' },
  ] as const;
  const nearest = fifths.reduce((best, item) => (Math.abs(item.y - y) < Math.abs(best.y - y) ? item : best), fifths[0]);
  if (Math.abs(nearest.y - y) <= 0.075) {
    return { mode: 'fifth', preset: nearest.preset, label: nearest.label };
  }
  if (y >= 0.91) return { mode: 'fifth', preset: 'five_fifths', label: '贴近底部' };
  return { mode: 'precise', preset: 'precise', label: `精确定位 ${y.toFixed(3)} 屏高` };
}

function subtitleFontRatioFromBBox(bbox: { height: number } | null, bgBox: boolean): { ratio: number | null; source: 'bbox' | null } {
  if (!bbox || bbox.height <= 0) return { ratio: null, source: null };
  // Fallback only: bbox is the whole subtitle visual area. A bg caption bar
  // includes line-height + padding, so do not use this when text pixels can be
  // measured from the reference image.
  const ratio = bbox.height * (bgBox ? 0.52 : 0.64);
  return { ratio: clamp(ratio, 0.026, 0.052, 0.04), source: 'bbox' };
}

function hexToRgb(hex: unknown): { r: number; g: number; b: number } | null {
  if (typeof hex !== 'string') return null;
  const m = hex.trim().match(/^#?([0-9a-f]{6})$/i);
  if (!m) return null;
  const n = Number.parseInt(m[1], 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

function rgbDistance(a: { r: number; g: number; b: number }, b: { r: number; g: number; b: number }): number {
  return Math.sqrt((a.r - b.r) ** 2 + (a.g - b.g) ** 2 + (a.b - b.b) ** 2);
}

function rgbToHex(rgb: { r: number; g: number; b: number }): string {
  const toHex = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${toHex(rgb.r)}${toHex(rgb.g)}${toHex(rgb.b)}`.toUpperCase();
}

async function measureSubtitleTextMetrics(input: {
  imagePath?: string;
  imageWidth?: number;
  imageHeight?: number;
  bbox: { x: number; y: number; width: number; height: number };
  color?: unknown;
  highlightColor?: unknown;
  fontScale?: number;
  ratioClamp?: { min: number; max: number; fallback: number };
  textPolarity?: 'auto' | 'dark_on_light';
}): Promise<{
  font_size_ratio: number;
  text_pixel_height_ratio: number;
  text_line_count: number;
  text_bbox_ratio: { x: number; y: number; width: number; height: number };
} | null> {
  if (!input.imagePath || !input.imageWidth || !input.imageHeight) return null;
  try {
    const runtimeRequire = eval('require') as NodeRequire;
    const { createCanvas, loadImage } = runtimeRequire('@napi-rs/canvas') as any;
    const img = await loadImage(input.imagePath);
    const width = input.imageWidth;
    const height = input.imageHeight;
    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, width, height);

    const left = Math.max(0, Math.floor(input.bbox.x * width));
    const top = Math.max(0, Math.floor(input.bbox.y * height));
    const boxW = Math.max(1, Math.min(width - left, Math.ceil(input.bbox.width * width)));
    const boxH = Math.max(1, Math.min(height - top, Math.ceil(input.bbox.height * height)));
    const data = ctx.getImageData(left, top, boxW, boxH).data;
    const targetColors = [hexToRgb(input.color), hexToRgb(input.highlightColor)].filter(Boolean) as Array<{ r: number; g: number; b: number }>;
    const rowCounts = new Array(boxH).fill(0);
    const darkOnLight = input.textPolarity === 'dark_on_light';
    const lightBgCounts = darkOnLight ? new Array(boxH).fill(0) : null;
    const darkTextCounts = darkOnLight ? new Array(boxH).fill(0) : null;
    const darkRowMinX = darkOnLight ? new Array(boxH).fill(boxW) : null;
    const darkRowMaxX = darkOnLight ? new Array(boxH).fill(-1) : null;
    let minX = boxW;
    let maxX = -1;
    let minY = boxH;
    let maxY = -1;

    for (let y = 0; y < boxH; y++) {
      for (let x = 0; x < boxW; x++) {
        const idx = (y * boxW + x) * 4;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];
        const a = data[idx + 3];
        if (a < 64) continue;
        const max = Math.max(r, g, b);
        const min = Math.min(r, g, b);
        const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        const sat = max === 0 ? 0 : (max - min) / max;
        const rgb = { r, g, b };
        const nearTarget = targetColors.some((target) => rgbDistance(rgb, target) < 90);
        if (darkOnLight) {
          const isLightBackground = luma > 205 && sat < 0.28;
          const isDarkText = luma < 150 && sat < 0.6;
          if (isLightBackground) lightBgCounts![y]++;
          if (isDarkText) {
            darkTextCounts![y]++;
            if (x < darkRowMinX![y]) darkRowMinX![y] = x;
            if (x > darkRowMaxX![y]) darkRowMaxX![y] = x;
          }
          continue;
        }
        const looksLikeText = nearTarget || (luma > 175 && sat < 0.35) || (luma > 75 && sat > 0.28);
        if (!looksLikeText) continue;
        rowCounts[y]++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }

    const rowThreshold = Math.max(4, Math.round(boxW * 0.018));
    if (darkOnLight) {
      minX = boxW;
      maxX = -1;
      minY = boxH;
      maxY = -1;
      const lightRowThreshold = Math.max(12, Math.round(boxW * 0.28));
      for (let y = 0; y < boxH; y++) {
        const count = (lightBgCounts![y] >= lightRowThreshold) ? darkTextCounts![y] : 0;
        rowCounts[y] = count;
        if (count < rowThreshold) continue;
        if (darkRowMinX![y] < minX) minX = darkRowMinX![y];
        if (darkRowMaxX![y] > maxX) maxX = darkRowMaxX![y];
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
    const runs: Array<{ start: number; end: number }> = [];
    let runStart = -1;
    for (let y = 0; y < boxH; y++) {
      if (rowCounts[y] >= rowThreshold) {
        if (runStart < 0) runStart = y;
      } else if (runStart >= 0) {
        if (y - runStart >= 3) runs.push({ start: runStart, end: y - 1 });
        runStart = -1;
      }
    }
    if (runStart >= 0 && boxH - runStart >= 3) runs.push({ start: runStart, end: boxH - 1 });
    if (runs.length === 0 || maxX < minX || maxY < minY) return null;

    const largestRun = runs.reduce((best, run) => (run.end - run.start > best.end - best.start ? run : best), runs[0]);
    const visibleTextHeight = largestRun.end - largestRun.start + 1;
    if (visibleTextHeight >= boxH * 0.86) return null;
    const textPixelHeightRatio = visibleTextHeight / height;
    // CSS font-size is larger than the visible glyph/cap height. This is a
    // font-size estimate from actual text pixels, not from line-height or bg.
    const ratioClamp = input.ratioClamp || { min: 0.026, max: 0.052, fallback: 0.04 };
    const fontRatio = clamp(textPixelHeightRatio * (input.fontScale || 1.16), ratioClamp.min, ratioClamp.max, ratioClamp.fallback);
    return {
      font_size_ratio: fontRatio,
      text_pixel_height_ratio: textPixelHeightRatio,
      text_line_count: runs.length,
      text_bbox_ratio: {
        x: (left + minX) / width,
        y: (top + minY) / height,
        width: Math.max(1, maxX - minX + 1) / width,
        height: Math.max(1, maxY - minY + 1) / height,
      },
    };
  } catch {
    return null;
  }
}

async function measureSubtitlePalette(input: {
  imagePath?: string;
  imageWidth?: number;
  imageHeight?: number;
  bbox: { x: number; y: number; width: number; height: number };
}): Promise<{
  color?: string;
  highlight_color?: string;
  stroke_color?: string;
  color_source: 'pixels';
  highlight_source?: 'pixels';
  stroke_source?: 'pixels';
} | null> {
  if (!input.imagePath || !input.imageWidth || !input.imageHeight) return null;
  try {
    const runtimeRequire = eval('require') as NodeRequire;
    const { createCanvas, loadImage } = runtimeRequire('@napi-rs/canvas') as any;
    const img = await loadImage(input.imagePath);
    const width = input.imageWidth;
    const height = input.imageHeight;
    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, width, height);

    const padX = 0.025;
    const padY = 0.018;
    const sampleBox = {
      x: clamp(input.bbox.x - padX, 0, 1, input.bbox.x),
      y: clamp(input.bbox.y - padY, 0, 1, input.bbox.y),
      width: clamp(input.bbox.width + padX * 2, 0.05, 1, input.bbox.width),
      height: clamp(input.bbox.height + padY * 2, 0.04, 0.24, input.bbox.height),
    };
    const left = Math.max(0, Math.floor(sampleBox.x * width));
    const top = Math.max(0, Math.floor(sampleBox.y * height));
    const boxW = Math.max(1, Math.min(width - left, Math.ceil(sampleBox.width * width)));
    const boxH = Math.max(1, Math.min(height - top, Math.ceil(sampleBox.height * height)));
    const data = ctx.getImageData(left, top, boxW, boxH).data;
    const buckets = new Map<string, { r: number; g: number; b: number; count: number; sat: number; luma: number }>();

    for (let y = 0; y < boxH; y++) {
      for (let x = 0; x < boxW; x++) {
        const idx = (y * boxW + x) * 4;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];
        const a = data[idx + 3];
        if (a < 96) continue;
        const max = Math.max(r, g, b);
        const min = Math.min(r, g, b);
        const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        const sat = max === 0 ? 0 : (max - min) / max;
        // Text fill / highlight pixels are bright; stroke pixels are near black.
        // Mid-tone background pixels are intentionally ignored.
        if (!(luma >= 120 || luma <= 42)) continue;
        const qr = Math.round(r / 16) * 16;
        const qg = Math.round(g / 16) * 16;
        const qb = Math.round(b / 16) * 16;
        const key = `${qr},${qg},${qb}`;
        const hit = buckets.get(key);
        if (hit) {
          hit.r += r;
          hit.g += g;
          hit.b += b;
          hit.count += 1;
          hit.sat += sat;
          hit.luma += luma;
        } else {
          buckets.set(key, { r, g, b, count: 1, sat, luma });
        }
      }
    }

    const swatches = [...buckets.values()]
      .map((x) => ({
        r: x.r / x.count,
        g: x.g / x.count,
        b: x.b / x.count,
        count: x.count,
        sat: x.sat / x.count,
        luma: x.luma / x.count,
      }))
      .filter((x) => x.count >= Math.max(10, boxW * boxH * 0.0004))
      .sort((a, b) => b.count - a.count);
    if (!swatches.length) return null;

    const stroke = swatches.find((x) => x.luma <= 42);
    const main = swatches.find((x) => x.luma >= 165 && x.sat <= 0.32) || swatches.find((x) => x.luma >= 140);
    const saturated = swatches
      .filter((x) => x.luma >= 120 && x.sat >= 0.34)
      .filter((x) => !main || rgbDistance(x, main) > 45)
      .sort((a, b) => (b.sat * 1.4 + b.count / 1000) - (a.sat * 1.4 + a.count / 1000))[0];

    return {
      color: main ? rgbToHex(main) : undefined,
      highlight_color: saturated ? rgbToHex(saturated) : undefined,
      stroke_color: stroke ? rgbToHex(stroke) : undefined,
      color_source: 'pixels',
      highlight_source: saturated ? 'pixels' : undefined,
      stroke_source: stroke ? 'pixels' : undefined,
    };
  } catch {
    return null;
  }
}

async function measureSubtitleBackgroundBox(input: {
  imagePath?: string;
  imageWidth?: number;
  imageHeight?: number;
}): Promise<{ x: number; y: number; width: number; height: number } | null> {
  if (!input.imagePath || !input.imageWidth || !input.imageHeight) return null;
  try {
    const runtimeRequire = eval('require') as NodeRequire;
    const { createCanvas, loadImage } = runtimeRequire('@napi-rs/canvas') as any;
    const img = await loadImage(input.imagePath);
    const width = input.imageWidth;
    const height = input.imageHeight;
    const canvas = createCanvas(width, height);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, width, height);

    const search = { x: 0.02, y: 0.38, width: 0.96, height: 0.56 };
    const left = Math.max(0, Math.floor(search.x * width));
    const top = Math.max(0, Math.floor(search.y * height));
    const boxW = Math.max(1, Math.min(width - left, Math.ceil(search.width * width)));
    const boxH = Math.max(1, Math.min(height - top, Math.ceil(search.height * height)));
    const data = ctx.getImageData(left, top, boxW, boxH).data;
    const rowCounts = new Array(boxH).fill(0);

    for (let y = 0; y < boxH; y++) {
      for (let x = 0; x < boxW; x++) {
        const idx = (y * boxW + x) * 4;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];
        const a = data[idx + 3];
        if (a < 96) continue;
        const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        if (luma <= 34) rowCounts[y]++;
      }
    }

    const rowThreshold = Math.max(32, Math.round(boxW * 0.18));
    const runs: Array<{ start: number; end: number; score: number }> = [];
    let runStart = -1;
    let score = 0;
    for (let y = 0; y < boxH; y++) {
      if (rowCounts[y] >= rowThreshold) {
        if (runStart < 0) {
          runStart = y;
          score = 0;
        }
        score += rowCounts[y];
      } else if (runStart >= 0) {
        if (y - runStart >= 18) runs.push({ start: runStart, end: y - 1, score });
        runStart = -1;
      }
    }
    if (runStart >= 0 && boxH - runStart >= 18) runs.push({ start: runStart, end: boxH - 1, score });
    if (!runs.length) return null;

    const best = runs.reduce((a, b) => (b.score > a.score ? b : a), runs[0]);
    let minX = boxW;
    let maxX = -1;
    for (let y = best.start; y <= best.end; y++) {
      for (let x = 0; x < boxW; x++) {
        const idx = (y * boxW + x) * 4;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];
        const a = data[idx + 3];
        if (a < 96) continue;
        const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        if (luma > 34) continue;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
      }
    }
    if (maxX < minX) return null;
    const result = {
      x: (left + minX) / width,
      y: (top + best.start) / height,
      width: Math.max(1, maxX - minX + 1) / width,
      height: Math.max(1, best.end - best.start + 1) / height,
    };
    if (result.width < 0.18 || result.height < 0.025 || result.height > 0.18) return null;
    return result;
  } catch {
    return null;
  }
}

function expandTextBBoxForCaption(
  textBBox: { x: number; y: number; width: number; height: number },
  bgBox: boolean,
): { x: number; y: number; width: number; height: number } {
  const padX = 0.04;
  const padY = bgBox ? 0.018 : 0.01;
  const minHeight = bgBox ? 0.06 : 0.045;
  return {
    x: clamp(textBBox.x - padX, 0, 0.96, textBBox.x),
    y: clamp(textBBox.y - padY, 0, 0.96, textBBox.y),
    width: clamp(textBBox.width + padX * 2, 0.12, 0.96, textBBox.width),
    height: clamp(textBBox.height + padY * 2, minHeight, 0.18, textBBox.height),
  };
}

function isUsableMeasuredText(x: Awaited<ReturnType<typeof measureSubtitleTextMetrics>>): x is NonNullable<Awaited<ReturnType<typeof measureSubtitleTextMetrics>>> {
  if (!x) return false;
  const b = x.text_bbox_ratio;
  return b.width >= 0.08 && b.height >= 0.012 && b.height <= 0.18 && b.y >= 0.35 && b.y <= 0.95;
}

function subtitleWordsPerPage(x: unknown, bgBox: boolean): number {
  const v = finiteNumber(x);
  if (bgBox) {
    if (v != null && v >= 3 && v <= 6) return Math.round(v);
    return 5;
  }
  return Math.round(clamp(v, 2, 5, 4));
}

function shouldUseSubtitleBgBox(sub: Record<string, unknown>, prompt?: string): boolean {
  const promptText = String(prompt || '').toLowerCase();
  if (/黑色.*(背景|底|条)|黑底|背景条|圆角背景|caption bar|black bar|black background/.test(promptText)) return true;
  const style = normalizeSubtitleStyle(sub.style, 'viral_highlight');
  if (style === 'viral_highlight' || style === 'word_pop_highlight' || style === 'drop_highlight' || style === 'outline_shadow') return false;
  if (sub.bg_box !== true) return false;
  if (Number(sub.bg_box_confidence) >= 0.75) return true;
  if (sub.background_box === true || sub.caption_box === true) return true;
  const evidence = JSON.stringify({
    evidence: sub.evidence,
    background_style: sub.background_style,
    raw_style: sub.raw_style,
    decoration: sub.decoration,
  }).toLowerCase();
  return /bg[_ -]?box|background box|caption box|black box|色块|背景框|黑底/.test(evidence) && style !== 'outline_shadow';
}

function normalizeSubtitleStyleForBgBox(style: string, bgBox: boolean): string {
  if (!bgBox) return style;
  if (style === 'outline_shadow' || style === 'plain') return 'highlight';
  return style;
}

function normalizeReferenceFontFamily(x: unknown): string {
  if (typeof x !== 'string') return '"Montserrat", "Arial Rounded MT Bold", "Arial Black", "Helvetica Neue", Arial, sans-serif';
  const v = x.trim();
  if (!v || /^(sans-serif|serif|monospace|system-ui)$/i.test(v) || /anton/i.test(v)) {
    return '"Montserrat", "Arial Rounded MT Bold", "Arial Black", "Helvetica Neue", Arial, sans-serif';
  }
  return v;
}

function validateCurrentEngineStep(step: { module: string; config?: Record<string, unknown> }): { ok: boolean; errors: string[]; schema_version: string } {
  const errors: string[] = [];
  const config = isRecord(step.config) ? step.config : {};

  switch (step.module) {
    case 'subtitle': {
      if (!isNonEmptyString(config.style)) errors.push('subtitle.style required');
      if (!SUBTITLE_STYLES.includes(String(config.style || ''))) errors.push('subtitle.style unsupported');
      if (!Number.isFinite(Number(config.font_size)) || Number(config.font_size) <= 0) errors.push('subtitle.font_size must be positive');
      if (!isNonEmptyString(config.color)) errors.push('subtitle.color required');
      if (!SUBTITLE_POSITIONS.includes(String(config.position || 'bottom'))) errors.push('subtitle.position unsupported');
      break;
    }
    case 'pov_overlay': {
      if (config.source !== 'generated') {
        const povs = isNonEmptyArray(config.povs) ? config.povs : [];
        if (!povs.length) errors.push('pov_overlay.povs required');
        const pov = isRecord(povs[0]) ? povs[0] : null;
        if (!pov || !isNonEmptyString(pov.text)) errors.push('pov_overlay.povs[0].text required');
      }
      break;
    }
    case 'pov_generate': {
      const count = Number(config.count ?? 1);
      if (!Number.isFinite(count) || count < 1 || count > 5) errors.push('pov_generate.count must be 1-5');
      break;
    }
    case 'pip_overlay': {
      const overlays = isNonEmptyArray(config.overlays) ? config.overlays : [];
      if (!overlays.length) errors.push('pip_overlay.overlays required');
      const overlay = isRecord(overlays[0]) ? overlays[0] : null;
      if (!overlay || !isNonEmptyString(overlay.video_path)) errors.push('pip_overlay.overlays[0].video_path required');
      if (overlay && (!Number.isFinite(Number(overlay.width_ratio)) || Number(overlay.width_ratio) <= 0)) errors.push('pip_overlay.overlays[0].width_ratio must be positive');
      break;
    }
    case 'broll_overlay': {
      const brolls = isNonEmptyArray(config.brolls) ? config.brolls : [];
      if (!brolls.length) errors.push('broll_overlay.brolls required');
      const broll = isRecord(brolls[0]) ? brolls[0] : null;
      if (!broll || !isNonEmptyString(broll.asset_path)) errors.push('broll_overlay.brolls[0].asset_path required');
      break;
    }
    case 'effects': {
      if (!isNonEmptyArray(config.triggers)) errors.push('effects.triggers required');
      break;
    }
    case 'transitions': {
      if (!isNonEmptyArray(config.transitions)) errors.push('transitions.transitions required');
      break;
    }
    case 'audio_mix': {
      const bgm = isRecord(config.bgm) ? config.bgm : null;
      const hasSfx = isNonEmptyArray(config.sfx);
      if (!hasSfx && (!bgm || !isNonEmptyString(bgm.asset_path))) errors.push('audio_mix.bgm.asset_path or audio_mix.sfx required');
      break;
    }
    case 'cta_overlay': {
      const tail = isRecord(config.tail_replace) ? config.tail_replace : null;
      const hasTriggers = isNonEmptyArray(config.triggers);
      if (!hasTriggers && (!tail || !isNonEmptyString(tail.asset_path))) errors.push('cta_overlay.tail_replace.asset_path or cta_overlay.triggers required');
      break;
    }
    default:
      errors.push(`unsupported module: ${step.module}`);
  }

  return { ok: errors.length === 0, errors, schema_version: `${step.module}/current-dry` };
}

function asActionId(x: unknown): ReferenceActionId | null {
  const id = String(x || '') as ReferenceActionId;
  return REFERENCE_IMAGE_ACTIONS.some((a) => a.id === id) ? id : null;
}

function resolveLocalUrl(url: string): string | null {
  if (url.startsWith('/uploads/')) return path.join(process.cwd(), 'public', decodeURIComponent(url.slice(1)));
  if (url.startsWith('file://')) {
    try { return decodeURIComponent(new URL(url).pathname); } catch { return null; }
  }
  if (path.isAbsolute(url)) return url;
  return null;
}

function imageSizeFromBuffer(buf: Buffer): { width: number; height: number } | null {
  if (buf.length >= 24 && buf.toString('ascii', 1, 4) === 'PNG') {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  if (buf.length >= 10 && buf[0] === 0xff && buf[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < buf.length) {
      if (buf[offset] !== 0xff) break;
      const marker = buf[offset + 1];
      const len = buf.readUInt16BE(offset + 2);
      if (marker >= 0xc0 && marker <= 0xc3) {
        return { width: buf.readUInt16BE(offset + 7), height: buf.readUInt16BE(offset + 5) };
      }
      offset += 2 + len;
    }
  }
  return null;
}

function probeImage(url: string): { width?: number; height?: number; dataUrl?: string; localPath?: string } {
  const local = resolveLocalUrl(url);
  if (!local || !existsSync(local)) return {};
  try {
    const buf = readFileSync(local);
    const size = imageSizeFromBuffer(buf) || {};
    const ext = path.extname(local).toLowerCase();
    const mime = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : ext === '.webp' ? 'image/webp' : 'image/png';
    return { ...size, localPath: local, dataUrl: `data:${mime};base64,${buf.toString('base64')}` };
  } catch {
    return {};
  }
}

async function probeVideoDimensions(videoUrl: string): Promise<{ width: number; height: number } | null> {
  const local = resolveLocalUrl(videoUrl);
  if (!local) return null;
  try {
    const { stdout } = await execFileAsync(FFPROBE_BIN, [
      '-v', 'error',
      '-select_streams', 'v:0',
      '-show_entries', 'stream=width,height',
      '-of', 'json',
      local,
    ], { timeout: 12_000 });
    const parsed = JSON.parse(stdout);
    const stream = Array.isArray(parsed?.streams) ? parsed.streams[0] : null;
    const width = Number(stream?.width);
    const height = Number(stream?.height);
    return width > 0 && height > 0 ? { width, height } : null;
  } catch {
    return null;
  }
}

function extractJson(raw: string): any | null {
  const cleaned = raw.replace(/```json/gi, '').replace(/```/g, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try { return JSON.parse(cleaned.slice(start, end + 1)); } catch { return null; }
}

async function analyzeWithVl(input: {
  reference_image_url: string;
  dataUrl?: string;
  selected_action_ids: ReferenceActionId[];
  prompt?: string;
}): Promise<any | null> {
  if (!ENABLE_VL || !input.dataUrl) return null;
  const text = `只分析参考图片,不要分析视频。用户勾选动作:${input.selected_action_ids.join(',')};补充要求:${input.prompt || '无'}。
严格输出 JSON:
{
 summary:string,
 ignored_detected_elements:string[],
 style_params:{
  subtitle?:{style,position,position_ratio,font_size,font_size_ratio,font_family,color,highlight_color,stroke_color,stroke_width,stroke_width_ratio,bg_box,bg_caption_color,background_opacity,words_per_page,max_lines,uppercase,bbox,evidence,confidence},
  pov_overlay?:{text,position,bbox,font_size_ratio,color,stroke_color,stroke_width,icon,start,end,evidence,confidence},
  pip_overlay?:{classification,mask_mode,position,bbox,width_ratio,height_ratio,margin_ratio,start,end,timeline,person_matting,chroma_key_hint,rounded_corners,corner_radius_ratio,shadow,feather_ratio,opacity,evidence,confidence},
  ui_overlay?:{kind,text,position,bbox,icon,accent_color,background_color,text_color,evidence,confidence},
  cta_overlay?:{present,mode,position,bbox,width_ratio,asset_type,duration_s,evidence,confidence}
 }
}
只返回用户勾选动作需要的字段。颜色必须是 #RRGGBB。bbox 坐标 0-1。
重要: 对字幕和 POV, color 永远表示字心/字母内部填充色,stroke_color 永远表示外描边/轮廓色。不要把两者反过来。
例如黑色字体白色描边必须输出 color:"#000000", stroke_color:"#FFFFFF"; 白色字体黑色描边才输出 color:"#FFFFFF", stroke_color:"#000000"。`;
  const pipGuidance = input.selected_action_ids.includes('pip_overlay')
    ? '\n重要: 画中画只识别真正叠加在主画面上的视频/图片/人像贴片。不要把字幕、顶部文字卡、聊天气泡、App UI 按钮、白色说明卡识别为 pip_overlay。若画面有无矩形边框的人物半身贴片/口播人像/人物抠图,必须输出 classification:"person_cutout_pip", mask_mode:"person_cutout", person_matting:true, 并给出该人物贴片的 bbox。'
    : '';
  try {
    const raw = await chatCompletion([
      { role: 'system', content: '你是后期剪辑参考图片参数识别器。只输出 JSON,不要 markdown。' },
      { role: 'user', content: [{ type: 'text', text: `${text}${pipGuidance}` }, { type: 'image_url', image_url: { url: input.dataUrl, detail: 'high' } }] },
    ], STYLE_MODEL, { temperature: 0.05, max_tokens: 1400 });
    return extractJson(raw);
  } catch {
    return null;
  }
}

function chooseAttachment(attachments: ReferenceImageAttachment[], role: string): ReferenceImageAttachment | undefined {
  const clean = attachments.filter((a) => a.url);
  const roleHit = clean.find((a) => a.role === role || (role === 'pip' && a.role === 'person_cutout'));
  if (roleHit) return roleHit;
  if (role === 'audio') return clean.find((a) => a.type === 'audio');
  if (role === 'cta') return clean.find((a) => /cta|landing|落地|结尾/i.test(`${a.label || ''}`)) || clean.find((a) => a.type === 'image' || a.type === 'video');
  if (role === 'broll') return clean.find((a) => a.type === 'video' || a.type === 'image');
  if (role === 'pip') return clean.find((a) => a.type === 'video');
  return clean[0];
}

async function defaultSubtitleParams(vl: any, ref: { width?: number; height?: number; localPath?: string }, source: { width?: number; height?: number } | null, prompt?: string) {
  const sub = vl?.style_params?.subtitle || {};
  const bgBox = isRecord(sub) ? shouldUseSubtitleBgBox(sub, prompt) : false;
  const detectedBBox = normalizeRatioBBox(sub.bbox);
  const topCardAsSubtitle = subtitleLooksLikeTopCard(detectedBBox);
  let bbox = topCardAsSubtitle ? { x: 0.24, y: 0.83, width: 0.54, height: 0.07 } : detectedBBox || { x: 0.08, y: 0.72, width: 0.84, height: bgBox ? 0.08 : 0.12 };
  let bboxSource: 'caption_bg' | 'text_pixels' | 'bbox' | 'model' | 'default' = topCardAsSubtitle ? 'default' : detectedBBox ? 'bbox' : finiteNumber(sub.position_ratio) != null ? 'model' : 'default';
  const measuredBgBox = bgBox ? await measureSubtitleBackgroundBox({
    imagePath: ref.localPath,
    imageWidth: ref.width,
    imageHeight: ref.height,
  }) : null;
  if (measuredBgBox) {
    bbox = measuredBgBox;
    bboxSource = 'caption_bg';
  }
  let measuredText = await measureSubtitleTextMetrics({
    imagePath: ref.localPath,
    imageWidth: ref.width,
    imageHeight: ref.height,
    bbox,
    color: sub.color,
    highlightColor: sub.highlight_color,
  });

  const broadText = await measureSubtitleTextMetrics({
    imagePath: ref.localPath,
    imageWidth: ref.width,
    imageHeight: ref.height,
    bbox: { x: 0.04, y: 0.45, width: 0.92, height: 0.5 },
    color: sub.color,
    highlightColor: sub.highlight_color,
  });
  const broadCenterY = broadText ? broadText.text_bbox_ratio.y + broadText.text_bbox_ratio.height / 2 : null;
  const currentCenterY = bbox.y + bbox.height / 2;
  const shouldUseBroadText =
    isUsableMeasuredText(broadText) &&
    (
      !isUsableMeasuredText(measuredText) ||
      bbox.y > 0.82 ||
      bbox.y + bbox.height > 0.96 ||
      (broadCenterY != null && Math.abs(broadCenterY - currentCenterY) > 0.09)
    );
  if (shouldUseBroadText) {
    measuredText = broadText;
    bbox = expandTextBBoxForCaption(broadText.text_bbox_ratio, bgBox);
    bboxSource = 'text_pixels';
  }

  const bboxCenterY = bbox.y + bbox.height / 2;
  // Position must follow the visual subtitle region. VL sometimes emits a
  // separate position_ratio that describes "bottom-ish" rather than the actual
  // caption bbox center; using it makes copied captions drift too low.
  const positionRatio = clamp(bboxCenterY, 0.05, 0.95, 0.8);
  const bboxFont = subtitleFontRatioFromBBox(bbox, bgBox);
  const rawFontRatio = finiteNumber(sub.font_size_ratio);
  const fontRatio = measuredText?.font_size_ratio ?? bboxFont.ratio ?? clamp(rawFontRatio, 0.026, 0.052, 0.04);
  const fontSize = Math.round((source?.height || 1280) * fontRatio);
  const strokeRatio = clamp(sub.stroke_width_ratio, 0.001, 0.02, 0.006);
  const style = normalizeSubtitleStyleForBgBox(normalizeSubtitleStyle(sub.style, 'viral_highlight'), bgBox);
  const palette = await measureSubtitlePalette({
    imagePath: ref.localPath,
    imageWidth: ref.width,
    imageHeight: ref.height,
    bbox: measuredText?.text_bbox_ratio || bbox,
  });
  const rawHighlight = palette?.highlight_color || (typeof sub.highlight_color === 'string' ? sub.highlight_color : undefined);
  const highlightColor = rawHighlight && !/^#?0{6}$/i.test(rawHighlight) && rgbDistance(hexToRgb(rawHighlight) || { r: 0, g: 0, b: 0 }, hexToRgb(palette?.stroke_color || sub.stroke_color) || { r: 0, g: 0, b: 0 }) > 36
    ? rawHighlight
    : '#1E90FF';
  const sampledColor = palette?.color || (typeof sub.color === 'string' ? sub.color : undefined);
  const sampledRgb = hexToRgb(sampledColor);
  const color = sampledRgb && (0.2126 * sampledRgb.r + 0.7152 * sampledRgb.g + 0.0722 * sampledRgb.b) >= 180
    ? '#FFFFFF'
    : sampledColor || '#FFFFFF';
  const grid = subtitleGridFromBBox(bbox);
  const fifth = subtitleFifthFromRatio(positionRatio);
  const positionSemantic = subtitlePositionSemantic(positionRatio);
  return {
    style,
    position: subtitlePositionFromRatio(positionRatio) || normalizeSubtitlePosition(sub.position, 'four_fifths'),
    position_ratio: positionRatio,
    position_y_ratio: positionRatio,
    position_mode: positionSemantic.mode,
    position_preset: positionSemantic.preset,
    position_label: positionSemantic.label,
    position_grid_3x3: grid,
    position_fifth: fifth,
    position_source: bboxSource,
    font_size_ratio: fontRatio,
    font_size_ratio_source: measuredText ? 'text_pixels' : bboxFont.source || (rawFontRatio != null ? 'model' : 'default'),
    text_pixel_height_ratio: measuredText?.text_pixel_height_ratio,
    text_line_count: measuredText?.text_line_count,
    text_bbox_ratio: measuredText?.text_bbox_ratio,
    subtitle_bbox_ratio: bbox,
    font_size: Math.round(clamp(fontSize, 24, 120, 60)),
    font_family: normalizeReferenceFontFamily(sub.font_family),
    color,
    color_source: color === sampledColor ? (palette?.color ? palette.color_source : 'model') : 'default',
    highlight_color: highlightColor,
    highlight_color_source: highlightColor === rawHighlight ? (palette?.highlight_color ? palette.highlight_source : 'model') : 'default',
    stroke_color: palette?.stroke_color || (typeof sub.stroke_color === 'string' ? sub.stroke_color : '#000000'),
    stroke_color_source: palette?.stroke_color ? palette.stroke_source : typeof sub.stroke_color === 'string' ? 'model' : 'default',
    stroke_width_ratio: strokeRatio,
    stroke_width: Math.round(clamp((source?.height || 1280) * strokeRatio, 0, 24, 8)),
    bg_box: bgBox,
    bg_caption_color: typeof sub.bg_caption_color === 'string' ? sub.bg_caption_color : '#000000',
    words_per_page: subtitleWordsPerPage(sub.words_per_page, bgBox),
    max_lines: Math.round(clamp(sub.max_lines, 1, 3, 2)),
    max_chars_per_line: Math.round(clamp(
      sub.max_chars_per_line,
      10,
      34,
      Math.floor((bbox.width * (source?.width || 720)) / Math.max(1, fontSize * 0.4)),
    )),
    uppercase: Boolean(sub.uppercase),
    bbox,
    reference_canvas: ref.width && ref.height ? { width: ref.width, height: ref.height } : undefined,
    target_canvas: source?.width && source.height ? { width: source.width, height: source.height } : undefined,
    evidence: Array.isArray(sub.evidence) ? sub.evidence.slice(0, 6) : ['参考图片字幕参数识别/默认值'],
    confidence: clamp(sub.confidence, 0, 1, vl?.style_params?.subtitle ? 0.72 : 0.45),
  };
}

export async function planReferenceImageStyle(input: {
  reference_image_url: string;
  reference_label?: string;
  source_video_url: string;
  selected_action_ids: unknown[];
  prompt?: string;
  attachments?: ReferenceImageAttachment[];
}): Promise<ReferenceImageStyleResult> {
  const selected = input.selected_action_ids.map(asActionId).filter(Boolean) as ReferenceActionId[];
  const uniqueSelected = [...new Set(selected)];
  const ref = probeImage(input.reference_image_url);
  const [sourceDims, vl] = await Promise.all([
    probeVideoDimensions(input.source_video_url).catch(() => null),
    analyzeWithVl({
      reference_image_url: input.reference_image_url,
      dataUrl: ref.dataUrl,
      selected_action_ids: uniqueSelected,
      prompt: input.prompt,
    }).catch(() => null),
  ]);
  const attachments = (input.attachments || []).filter((a) => a.url);
  const actionResults: ReferenceActionResult[] = [];
  const missing: ReferenceActionResult['missing_inputs'] = [];

  const addResult = (result: ReferenceActionResult) => {
    actionResults.push(result);
    missing.push(...result.missing_inputs);
  };

  if (uniqueSelected.includes('subtitle')) {
    const p = await defaultSubtitleParams(vl, ref, sourceDims, input.prompt);
    const avoidRegions: Array<{ start: number; end: number; position_ratio: number }> = [];
    const config: Record<string, unknown> = {
      style: p.style,
      font_family: p.font_family,
      font_size: p.font_size,
      color: p.color,
      highlight_color: p.highlight_color,
      words_per_page: p.words_per_page,
      uppercase: p.uppercase,
      language: 'en',
      whisper_model: process.env.REFERENCE_IMAGE_SUBTITLE_WHISPER_MODEL || process.env.VIDEO_AGENT_SUBTITLE_WHISPER_MODEL || 'small',
      stroke_color: p.stroke_color,
      stroke_width: p.stroke_width,
      position: p.position,
      font_size_ratio: p.font_size_ratio,
      stroke_width_ratio: p.stroke_width_ratio,
      position_ratio: p.position_ratio,
      bg_box: p.bg_box,
      bg_caption_color: p.bg_caption_color,
      max_lines: p.max_lines,
      max_chars_per_line: p.max_chars_per_line,
      ...(avoidRegions.length ? { avoid_regions: avoidRegions } : {}),
    };
    addResult({
      action_id: 'subtitle',
      module: 'subtitle',
      enabled: true,
      confidence: p.confidence,
      source: { reference_image_url: input.reference_image_url, evidence: p.evidence as string[], bbox: p.bbox as any },
      params: p,
      normalized_params: config,
      missing_inputs: [],
      unsupported_params: { position_grid_3x3: p.position_grid_3x3, position_fifth: p.position_fifth, position_mode: p.position_mode, position_preset: p.position_preset },
      migration_note: 'subtitle 已临时编译 font_size_ratio/position_ratio;建议执行层原生支持 position_mode/position_preset/max_width_ratio/highlight_motion。',
      step: { module: 'subtitle', config },
      validation: { ok: true, schema_version: 'subtitle/current' },
    });
  }

  if (uniqueSelected.includes('pov_overlay')) {
    const raw = vl?.style_params?.pov_overlay || {};
    const rawBBox = normalizeRatioBBox(raw.bbox);
    const bbox = povLooksLikeSubtitle(rawBBox) ? { x: 0.05, y: 0.145, width: 0.90, height: 0.17 } : rawBBox || { x: 0.05, y: 0.145, width: 0.90, height: 0.17 };
    const centerY = bbox.y + bbox.height / 2;
    const position = centerY < 0.38 ? 'top' : centerY < 0.68 ? 'middle' : 'bottom';
    const measuredPovText = await measureSubtitleTextMetrics({
      imagePath: ref.localPath,
      imageWidth: ref.width,
      imageHeight: ref.height,
      bbox,
      color: '#000000',
      highlightColor: undefined,
      fontScale: 1.34,
      ratioClamp: { min: 0.026, max: 0.12, fallback: Math.max(0.034, bbox.height * 0.27) },
      textPolarity: 'dark_on_light',
    });
    const rawFontRatio = finiteNumber(raw.font_size_ratio);
    const fontRatioFallback = Math.max(0.034, bbox.height * 0.27);
    const fontRatio = measuredPovText?.font_size_ratio ?? clamp(rawFontRatio, 0.026, 0.12, fontRatioFallback);
    const fontRatioSource = measuredPovText ? 'text_pixels' : rawFontRatio != null ? 'model' : 'bbox';
    const strokeRatio = clamp(raw.stroke_width_ratio, 0, 0.012, 0);
    const generateConfig = {
      style: 'auto',
      count: 1,
      language: 'auto',
      prefix: 'POV:',
      start: 0,
      segment_seconds: 3,
    };
    const overlayConfig = {
      source: 'generated',
      variant: 'white_card',
      bbox,
      font_size_ratio: fontRatio,
      color: '#000000',
      stroke_color: typeof raw.stroke_color === 'string' ? raw.stroke_color : '#000000',
      stroke_width_ratio: strokeRatio,
      max_width_ratio: clamp(Math.max(bbox.width, 0.86), 0.5, 0.94, 0.9),
      screen_layout: {
        occupied_zones: position === 'top' ? ['bottom'] : ['bottom'],
        preferred_order: [position, 'top', 'middle', 'bottom'].filter((x, i, arr) => arr.indexOf(x) === i),
      },
      crf: 18,
    };
    addResult({
      action_id: 'pov_overlay',
      module: 'pov_overlay',
      enabled: true,
      confidence: clamp(raw.confidence, 0, 1, raw ? 0.62 : 0.42),
      source: { reference_image_url: input.reference_image_url, evidence: raw.evidence || ['参考图片顶部白底黑字卡片识别/默认值'], bbox },
      params: {
        mode: 'generated',
        generated_by: 'video_agent.pov_generate',
        reference_text: typeof raw.text === 'string' ? raw.text : undefined,
        reference_evidence: raw.evidence,
        position,
        bbox,
        font_size_ratio: fontRatio,
        font_size_ratio_source: fontRatioSource,
        text_pixel_height_ratio: measuredPovText?.text_pixel_height_ratio,
        text_line_count: measuredPovText?.text_line_count,
        text_bbox_ratio: measuredPovText?.text_bbox_ratio,
        color: overlayConfig.color,
        stroke_color: overlayConfig.stroke_color,
        stroke_width_ratio: strokeRatio,
        variant: overlayConfig.variant,
        start: 0,
        end: 3,
      },
      normalized_params: { generate: generateConfig, overlay: overlayConfig },
      missing_inputs: [],
      unsupported_params: { bbox: raw.bbox, font_size_ratio: raw.font_size_ratio, color: raw.color, stroke_color: raw.stroke_color },
      migration_note: 'POV 文案已调用 video_agent.pov_generate 生成；字号优先按参考图文字像素高度换算 font_size_ratio。后续建议 pov_overlay 原生支持 bbox/font_size_ratio/color/stroke。',
      step: { module: 'pov_overlay', config: overlayConfig },
      steps: [
        { module: 'pov_generate', config: generateConfig },
        { module: 'pov_overlay', config: overlayConfig },
      ],
      validation: { ok: true, schema_version: 'pov_overlay/current' },
    });
  }

  if (uniqueSelected.includes('pip_overlay')) {
    const raw = vl?.style_params?.pip_overlay || {};
    const asset = chooseAttachment(attachments, 'pip');
    const miss = asset ? [] : [{ field: 'pip_overlay.asset_path', role: 'pip_asset', reason: '参考图片只能识别画中画布局,还需要上传画中画素材' }];
    const rawBBox = normalizeRatioBBox(raw.bbox);
    const looksLikeTextCard = pipLooksLikeTextCard(raw, rawBBox);
    const looksLikeUiControl = pipLooksLikeUiControl(rawBBox);
    const attachmentSuggestsPerson = attachmentLooksLikePersonCutout(asset);
    const fallbackPersonCutout = looksLikeTextCard || looksLikeUiControl || (!rawBBox && attachmentSuggestsPerson);
    const pipBBox = looksLikeTextCard || looksLikeUiControl ? null : rawBBox;
    const maskMode = fallbackPersonCutout ? 'person_cutout' : inferPipMaskMode(raw, pipBBox);
    const isPersonCutout = maskMode === 'person_cutout';
    const pipPosition = pipPositionFromBBox(pipBBox, String(raw.position || (isPersonCutout ? 'bottom_left' : 'top_left')));
    const pipWidthRatio = fallbackPersonCutout ? 0.62 : normalizePipWidthRatio(raw.width_ratio, pipBBox?.width ?? (isPersonCutout ? 0.62 : 0.36));
    const pipHeightRatio = fallbackPersonCutout ? 0.4 : clamp(raw.height_ratio, 0.08, 0.8, pipBBox?.height ?? (isPersonCutout ? 0.4 : 0.22));
    const marginRatio = pipMarginRatioFromBBox(pipBBox, raw.margin_ratio);
    const marginPx = Math.round(clamp(marginRatio * (sourceDims?.width || 1080), 0, 108, isPersonCutout ? 0 : 36));
    const personMatting = raw.person_matting === true || isPersonCutout;
    const timeline = normalizePipTimeline(pipTimelineFromPrompt(input.prompt));
    const defaultBBox = isPersonCutout
      ? { x: 0, y: 0.6, width: 0.55, height: 0.4 }
      : { x: 0.04, y: 0.04, width: 0.36, height: 0.22 };
    const standardParams = {
      asset_ref: asset?.id || asset?.label,
      asset_path: asset?.url,
      asset_type: asset?.type || 'video',
      classification: fallbackPersonCutout ? 'person_cutout_pip' : raw.classification || (isPersonCutout ? 'person_cutout_pip' : 'rect_pip'),
      mask_mode: maskMode,
      bbox: pipBBox || defaultBBox,
      anchor: pipPosition,
      width_ratio: pipWidthRatio,
      height_ratio: pipHeightRatio,
      margin_ratio: marginRatio,
      timeline,
      z_index: 20,
      style: {
        rounded_corners: raw.rounded_corners !== false && !isPersonCutout,
        corner_radius_ratio: clamp(raw.corner_radius_ratio, 0, 0.08, raw.rounded_corners ? 0.035 : 0),
        shadow: raw.shadow !== false && !isPersonCutout,
        feather_ratio: clamp(raw.feather_ratio, 0, 0.08, maskMode === 'feathered_rect' ? 0.035 : 0),
        opacity: clamp(raw.opacity, 0.3, 1, 1),
      },
      processing: { person_matting: personMatting, chroma_key: raw.chroma_key_hint || maskMode === 'chroma_key' ? { color: '#00FF00' } : null },
      matting_crop_bottom_ratio: personMatting ? clamp(raw.matting_crop_bottom_ratio, 0, 0.45, 0.22) : 0,
      avoid_regions: [{ start: timeline.start, end: timeline.end, bbox: pipBBox || defaultBBox, reason: 'subtitle_avoid_pip' }],
    };
    const executableConfig = asset ? {
      overlays: [{
        video_path: asset.url,
        start: timeline.start,
        end: timeline.end,
        position: pipPosition,
        bbox: pipBBox || defaultBBox,
        mask_mode: maskMode,
        width_ratio: pipWidthRatio,
        height_ratio: pipHeightRatio,
        margin: marginPx,
        volume: 0,
        person_matting: personMatting,
        corner_radius_ratio: (standardParams.style as any).corner_radius_ratio,
        feather_ratio: (standardParams.style as any).feather_ratio,
        opacity: (standardParams.style as any).opacity,
        ...(personMatting ? { matting_crop_bottom_ratio: standardParams.matting_crop_bottom_ratio } : {}),
        ...(raw.chroma_key_hint || maskMode === 'chroma_key' ? { chroma_key: { color: '#00FF00' } } : {}),
      }],
      crf: 18,
    } : undefined;
    addResult({
      action_id: 'pip_overlay',
      module: 'pip_overlay',
      enabled: true,
      confidence: clamp(raw.confidence, 0, 1, raw ? 0.7 : 0.45),
      source: {
        reference_image_url: input.reference_image_url,
        evidence: [
          ...(Array.isArray(raw.evidence) ? raw.evidence : ['参考图片画中画布局识别/默认值']),
          ...(looksLikeTextCard ? ['忽略疑似顶部文字卡,使用人像抠图画中画保底参数'] : []),
          ...(looksLikeUiControl ? ['忽略疑似右侧 UI 按钮,使用左下人像抠图画中画参数'] : []),
        ],
        bbox: pipBBox || defaultBBox,
      },
      params: standardParams,
      normalized_params: executableConfig,
      missing_inputs: miss,
      unsupported_params: {
        asset_path: asset?.url,
        asset_type: asset?.type || 'video',
        z_index: 20,
        corner_radius_exact_mask: (standardParams.style as any).corner_radius_ratio,
        feather_exact_mask: (standardParams.style as any).feather_ratio,
        avoid_regions: standardParams.avoid_regions,
      },
      migration_note: 'pip_overlay 当前执行层已能执行 bbox/position/width_ratio/height_ratio/mask_mode/person_matting/chroma_key/opacity;仍建议继续补齐圆角和羽化的像素级 alpha mask。',
      step: executableConfig ? { module: 'pip_overlay', config: executableConfig } : undefined,
      validation: { ok: Boolean(asset), errors: asset ? [] : ['missing pip asset'], schema_version: 'pip_overlay/current' },
    });
  }

  if (uniqueSelected.includes('broll_overlay')) {
    const asset = chooseAttachment(attachments, 'broll');
    const miss = asset ? [] : [{ field: 'broll_overlay.asset_path', role: 'broll_asset', reason: '需要上传 B-roll 视频或图片素材' }];
    addResult({
      action_id: 'broll_overlay',
      module: 'broll_overlay',
      enabled: true,
      confidence: 0.42,
      source: { reference_image_url: input.reference_image_url, evidence: ['参考图片不能确定 B-roll 时间线,使用默认时间窗'] },
      params: { asset_ref: asset?.id || asset?.label, asset_path: asset?.url, asset_type: asset?.type, timeline: { start: 2, end: 5, source: 'default' } },
      normalized_params: asset ? { brolls: [{ asset_path: asset.url, start: 2, end: 5, mode: 'full_screen', fit: 'cover', position: 'center', opacity: 1, volume: 0, label: asset.label }], crf: 18 } : undefined,
      missing_inputs: miss,
      step: asset ? { module: 'broll_overlay', config: { brolls: [{ asset_path: asset.url, start: 2, end: 5, mode: 'full_screen', fit: 'cover', position: 'center', opacity: 1, volume: 0, label: asset.label }], crf: 18 } } : undefined,
      validation: { ok: Boolean(asset), errors: asset ? [] : ['missing broll asset'] },
    });
  }

  if (uniqueSelected.includes('effects')) {
    addResult({
      action_id: 'effects',
      module: 'effects',
      enabled: true,
      confidence: 0.4,
      source: { reference_image_url: input.reference_image_url, evidence: ['参考图片无法确定触发点,使用默认 1.2-1.6s'] },
      params: { effect: 'zoom_punch', intensity: 0.45, timeline: { start: 1.2, end: 1.6, source: 'default' } },
      normalized_params: { triggers: [{ effect: 'zoom_punch', intensity: 0.45, match: { time_ranges: [{ start: 1.2, end: 1.6 }] } }], crf: 18 },
      missing_inputs: [],
      step: { module: 'effects', config: { triggers: [{ effect: 'zoom_punch', intensity: 0.45, match: { time_ranges: [{ start: 1.2, end: 1.6 }] } }], crf: 18 } },
      validation: { ok: true },
    });
  }

  if (uniqueSelected.includes('transitions')) {
    addResult({
      action_id: 'transitions',
      module: 'transitions',
      enabled: true,
      confidence: 0.36,
      source: { reference_image_url: input.reference_image_url, evidence: ['参考图片无法确定转场点,使用默认转场'] },
      params: { transition: 'flash_white', at: 2.5, timing_source: 'default' },
      normalized_params: { transitions: [{ at: 2.5, transition: 'flash_white', sfx: 'woosh' }], crf: 18 },
      missing_inputs: [],
      step: { module: 'transitions', config: { transitions: [{ at: 2.5, transition: 'flash_white', sfx: 'woosh' }], crf: 18 } },
      validation: { ok: true },
    });
  }

  if (uniqueSelected.includes('audio_mix')) {
    const asset = chooseAttachment(attachments, 'audio');
    const miss = asset ? [] : [{ field: 'audio_mix.bgm.asset_path', role: 'audio_asset', reason: '需要上传 BGM 或音效素材' }];
    addResult({
      action_id: 'audio_mix',
      module: 'audio_mix',
      enabled: true,
      confidence: 0.32,
      source: { reference_image_url: input.reference_image_url, evidence: ['参考图片无法识别音频,等待用户上传音频素材'] },
      params: { asset_ref: asset?.id || asset?.label, asset_path: asset?.url, asset_type: 'audio', volume: 0.16 },
      normalized_params: asset ? { bgm: { asset_path: asset.url, start: 0, volume: 0.16, fade_in: 0.8, fade_out: 1, loop: true, label: asset.label }, original_volume: 1 } : undefined,
      missing_inputs: miss,
      step: asset ? { module: 'audio_mix', config: { bgm: { asset_path: asset.url, start: 0, volume: 0.16, fade_in: 0.8, fade_out: 1, loop: true, label: asset.label }, original_volume: 1 } } : undefined,
      validation: { ok: Boolean(asset), errors: asset ? [] : ['missing audio asset'] },
    });
  }

  if (uniqueSelected.includes('cta_overlay')) {
    const asset = chooseAttachment(attachments, 'cta');
    const miss = asset ? [] : [{ field: 'cta_overlay.tail_replace.asset_path', role: 'cta_asset', reason: '需要上传 CTA/落地页图片或视频素材' }];
    addResult({
      action_id: 'cta_overlay',
      module: 'cta_overlay',
      enabled: true,
      confidence: 0.4,
      source: { reference_image_url: input.reference_image_url, evidence: ['参考图片 CTA 样式识别/默认尾段'] },
      params: { asset_ref: asset?.id || asset?.label, asset_path: asset?.url, asset_type: asset?.type || 'auto', mode: 'tail_replace', duration_s: 3 },
      normalized_params: asset ? { tail_replace: { asset_path: asset.url, duration_s: 3 }, crf: 18 } : undefined,
      missing_inputs: miss,
      step: asset ? { module: 'cta_overlay', config: { tail_replace: { asset_path: asset.url, duration_s: 3 }, crf: 18 } } : undefined,
      validation: { ok: Boolean(asset), errors: asset ? [] : ['missing cta asset'] },
    });
  }

  for (const id of uniqueSelected) {
    if (id === 'voice_replace' || id === 'lip_sync') {
      const action = REFERENCE_IMAGE_ACTIONS.find((a) => a.id === id)!;
      addResult({
        action_id: id,
        module: action.module,
        enabled: true,
        confidence: 0.2,
        source: { reference_image_url: input.reference_image_url, evidence: ['参考图片无法提供语音/唇形执行参数'] },
        params: {},
        missing_inputs: [{ field: `${id}.config`, reason: action.migration_note || '需要用户补充语音参数' }],
        migration_note: action.migration_note,
        refactor_required: action.refactor_required,
        validation: { ok: false, errors: [action.migration_note || 'not executable from reference image'] },
      });
    }
  }

  const subtitleResult = actionResults.find((result) => result.action_id === 'subtitle');
  const pipAvoidRegions = actionResults
    .filter((result) => result.action_id === 'pip_overlay')
    .map((result) => subtitleAvoidRegionForPip(result.params))
    .filter(Boolean) as Array<{ start: number; end?: number; position_ratio: number }>;
  if (subtitleResult?.step?.config && pipAvoidRegions.length) {
    const existing = Array.isArray((subtitleResult.step.config as any).avoid_regions)
      ? ((subtitleResult.step.config as any).avoid_regions as any[])
      : [];
    const merged = [...existing, ...pipAvoidRegions];
    subtitleResult.step.config = { ...subtitleResult.step.config, avoid_regions: merged };
    subtitleResult.normalized_params = { ...(subtitleResult.normalized_params || {}), avoid_regions: merged };
    subtitleResult.params = { ...subtitleResult.params, avoid_regions: merged };
  }

  const steps: { module: string; config?: Record<string, unknown> }[] = [];
  for (const result of actionResults) {
    if (!result.validation) result.validation = { ok: false, errors: ['no executable step'], schema_version: `${result.module}/current-dry` };
    const candidateSteps = result.steps?.length ? result.steps : result.step ? [result.step] : [];
    if (!candidateSteps.length) continue;

    const validations = candidateSteps.map((step) => ({ step, validation: validateCurrentEngineStep(step) }));
    const validationErrors = validations.flatMap((x) => x.validation.errors);
    result.validation = {
      ...result.validation,
      ok: Boolean(result.validation.ok) && validationErrors.length === 0,
      errors: [...(result.validation.errors || []), ...validationErrors],
      schema_version: validations.map((x) => x.validation.schema_version).join('+'),
    };

    if (result.validation.ok) {
      steps.push(...candidateSteps);
    } else {
      result.unsupported_params = { ...(result.unsupported_params || {}), rejected_step: candidateSteps };
      result.step = undefined;
      result.steps = undefined;
    }
  }

  const pct = Math.round((actionResults.reduce((s, r) => s + r.confidence, 0) / Math.max(1, actionResults.length)) * 100);
  const orderedSteps = [...steps].sort((a, b) => {
    const weight = (module: string) => {
      if (module === 'pip_overlay') return 10;
      if (module === 'subtitle') return 30;
      if (module === 'pov_generate') return 40;
      if (module === 'pov_overlay') return 50;
      return 20;
    };
    return weight(a.module) - weight(b.module);
  });
  return {
    reply: `已按参考图片识别 ${actionResults.length} 个动作参数,平均置信度 ${pct}%,确认即生成剪辑任务`,
    style: {
      summary: vl?.summary || `参考图片参数识别: ${uniqueSelected.join(', ') || '未选择动作'}`,
      reference_image: { url: input.reference_image_url, label: input.reference_label, width: ref.width, height: ref.height },
      selected_action_ids: uniqueSelected,
      action_results: actionResults,
      missing_inputs: missing,
      ignored_detected_elements: Array.isArray(vl?.ignored_detected_elements) ? vl.ignored_detected_elements.slice(0, 10) : [],
      capability_map: actionResults.map((r) => ({ feature: REFERENCE_IMAGE_ACTIONS.find((a) => a.id === r.action_id)?.label || r.action_id, module: r.module, support: r.step ? 'full' : r.missing_inputs.length ? 'partial' : 'unsupported' })),
    },
    steps: orderedSteps,
  };
}
