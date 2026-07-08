import { chatCompletion } from '@/lib/studio-core/gateway';
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface ReferenceStyleBlueprint {
  summary: string;
  derived_edit_prompt?: string;
  estimated_fidelity: number;
  reference_analysis?: {
    model?: string;
    visual_summary?: string;
    detected_elements?: string[];
    edit_rhythm?: string;
    subtitle_style?: string;
    subtitle_visual?: {
      style?: string;
      position?: string;
      position_ratio?: number;
      font_size?: number;
      font_size_ratio?: number;
      reference_width?: number;
      reference_height?: number;
      target_width?: number;
      target_height?: number;
      scaled_font_size?: number;
      font_scale_factor?: number;
      color?: string;
      highlight_color?: string | null;
      stroke_color?: string;
      stroke_width?: number;
      font_family_candidates?: string[];
      confidence?: number;
      raw?: unknown;
    };
    layout?: string;
    raw?: unknown;
  };
  style: {
    pace?: { remove_silence?: boolean; remove_fillers?: boolean; avg_shot_s?: number };
    subtitle?: {
      style?: string;
      position?: string;
      font_family?: string;
      font_size?: number;
      font_size_ratio?: number;
      reference_font_size?: number;
      reference_width?: number;
      reference_height?: number;
      target_width?: number;
      target_height?: number;
      font_scale_factor?: number;
      color?: string;
      stroke_width?: number;
      stroke_color?: string;
      highlight_color?: string;
      words_per_page?: number;
      uppercase?: boolean;
      caption_windows?: Array<{ start: number; end?: number | null }>;
    };
    visual?: { color_preset?: string; brightness?: number; contrast?: number; saturation?: number; gamma?: number };
    transitions?: Array<{ at_ratio?: number; at?: number; type?: string; sfx?: string }>;
    effects?: Array<{ at_ratio?: number; start_ratio?: number; end_ratio?: number; effect?: string; intensity?: number }>;
    overlays?: Array<{ kind?: string; text?: string; position?: string; start?: number; end?: number }>;
    ui_overlays?: Array<{
      kind?: string;
      text?: string;
      icon?: string;
      position?: string;
      start_ratio?: number;
      end_ratio?: number;
      start?: number;
      end?: number;
      accent_color?: string;
    }>;
    cta_landing?: {
      present?: boolean;
      start_ratio?: number;
      end_ratio?: number;
      start?: number;
      end?: number;
      label?: string;
      evidence?: string[];
      no_subtitles?: boolean;
    };
  };
  material_matches?: Array<{
    role: 'main' | 'pip' | 'broll' | 'person_cutout' | 'app_ui' | 'cta' | 'bgm' | 'sfx' | string;
    label?: string;
    url?: string;
    type?: 'video' | 'image' | 'audio' | string;
    reason?: string;
    confidence?: number;
  }>;
  edit_timeline?: Array<{
    time: string;
    module: string;
    intent: string;
    asset_label?: string;
    config?: Record<string, unknown>;
  }>;
  capability_map: Array<{ feature: string; module?: string | null; support: 'full' | 'partial' | 'unsupported' | string }>;
  gap_fill_plan: Array<{ gap: string; strategy: string; expected_gain?: number }>;
}

export interface ReferenceStyleResult {
  reply: string;
  blueprint: ReferenceStyleBlueprint;
  steps: { module: string; config?: Record<string, unknown> }[];
}

const STYLE_MODEL = process.env.REFERENCE_STYLE_MODEL || process.env.AGENT_MODEL || 'gpt-5.4';
const VL_MODELS = (process.env.REFERENCE_STYLE_VL_MODEL || 'qwen3-vl-plus,gemini-3.1-pro-preview')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);
const MAX_VL_FRAMES = Math.max(2, Math.min(10, Number(process.env.REFERENCE_STYLE_VL_FRAMES || 6)));
const FFMPEG_BIN = process.env.FFMPEG_BIN || 'ffmpeg';
const LOCAL_FFPROBE_BIN = path.join(process.cwd(), 'node_modules', '@ffprobe-installer', 'darwin-arm64', 'ffprobe');
const FFPROBE_BIN = process.env.FFPROBE_BIN || (existsSync(LOCAL_FFPROBE_BIN) ? LOCAL_FFPROBE_BIN : 'ffprobe');
const SUBTITLE_WHISPER_MODEL = process.env.REFERENCE_STYLE_SUBTITLE_WHISPER_MODEL || process.env.VIDEO_AGENT_SUBTITLE_WHISPER_MODEL || 'small';
const LOCAL_PYTHON_BIN = path.join(process.cwd(), '.venv', 'bin', 'python');
const PYTHON_BIN = process.env.PYTHON_BIN || (existsSync(LOCAL_PYTHON_BIN) ? LOCAL_PYTHON_BIN : 'python3');

function referenceFrameRatios(maxFrames: number): number[] {
  if (maxFrames <= 2) return [0.08, 0.96].slice(0, maxFrames);
  if (maxFrames <= 4) return [0.04, 0.35, 0.7, 0.96].slice(0, maxFrames);
  if (maxFrames <= 6) return [0.03, 0.2, 0.4, 0.62, 0.82, 0.96].slice(0, maxFrames);
  return [0.02, 0.16, 0.32, 0.5, 0.68, 0.82, 0.93, 0.98].slice(0, maxFrames);
}

export interface ReferenceStyleAttachment {
  url: string;
  label: string;
  type: 'video' | 'image' | 'audio' | string;
}

function clamp(n: unknown, min: number, max: number, fallback: number): number {
  const v = Number(n);
  return Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback;
}

function extractJson(raw: string): any | null {
  const cleaned = raw.replace(/```json/gi, '').replace(/```/g, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try { return JSON.parse(cleaned.slice(start, end + 1)); } catch { return null; }
}

function normalizeBlueprint(input: any): ReferenceStyleBlueprint {
  const style = input?.style && typeof input.style === 'object' ? input.style : {};
  const subtitle = style.subtitle && typeof style.subtitle === 'object' ? style.subtitle : {};
  const visual = style.visual && typeof style.visual === 'object' ? style.visual : {};
  const ctaLanding = style.cta_landing && typeof style.cta_landing === 'object' ? style.cta_landing : {};
  return {
    summary: String(input?.summary || '参考视频偏买量短视频仿剪风格:强字幕、快节奏、轻转场、适度特效。').slice(0, 500),
    derived_edit_prompt: typeof input?.derived_edit_prompt === 'string' ? input.derived_edit_prompt.slice(0, 2000) : undefined,
    estimated_fidelity: clamp(input?.estimated_fidelity, 0.3, 1, 0.78),
    reference_analysis: input?.reference_analysis && typeof input.reference_analysis === 'object' ? {
      model: typeof input.reference_analysis.model === 'string' ? input.reference_analysis.model : undefined,
      visual_summary: typeof input.reference_analysis.visual_summary === 'string' ? input.reference_analysis.visual_summary.slice(0, 1000) : undefined,
      detected_elements: Array.isArray(input.reference_analysis.detected_elements)
        ? input.reference_analysis.detected_elements.map((x: unknown) => String(x).slice(0, 80)).slice(0, 20)
        : undefined,
      edit_rhythm: typeof input.reference_analysis.edit_rhythm === 'string' ? input.reference_analysis.edit_rhythm.slice(0, 300) : undefined,
      subtitle_style: typeof input.reference_analysis.subtitle_style === 'string' ? input.reference_analysis.subtitle_style.slice(0, 300) : undefined,
      subtitle_visual: input.reference_analysis.subtitle_visual && typeof input.reference_analysis.subtitle_visual === 'object'
        ? input.reference_analysis.subtitle_visual
        : undefined,
      layout: typeof input.reference_analysis.layout === 'string' ? input.reference_analysis.layout.slice(0, 300) : undefined,
      raw: input.reference_analysis.raw,
    } : undefined,
    style: {
      pace: style.pace && typeof style.pace === 'object' ? style.pace : { remove_silence: true, remove_fillers: true, avg_shot_s: 2.5 },
      subtitle: {
        style: typeof subtitle.style === 'string' ? subtitle.style : 'viral_highlight',
        position: typeof subtitle.position === 'string' ? subtitle.position : 'bottom',
        font_family: typeof subtitle.font_family === 'string' ? subtitle.font_family.slice(0, 160) : '"Anton", "Impact", "Arial Black", "Helvetica Neue", Arial, sans-serif',
        font_size: clamp(subtitle.font_size, 24, 120, 60),
        font_size_ratio: subtitle.font_size_ratio == null ? undefined : clamp(subtitle.font_size_ratio, 0.005, 0.12, 0.04),
        color: typeof subtitle.color === 'string' ? subtitle.color : '#FFFFFF',
        stroke_width: clamp(subtitle.stroke_width, 0, 24, 10),
        stroke_color: typeof subtitle.stroke_color === 'string' ? subtitle.stroke_color : '#000000',
        highlight_color: typeof subtitle.highlight_color === 'string' ? subtitle.highlight_color : '#39FF5A',
        words_per_page: Math.round(clamp(subtitle.words_per_page, 2, 7, 4)),
        uppercase: Boolean(subtitle.uppercase),
        caption_windows: Array.isArray(subtitle.caption_windows) ? subtitle.caption_windows.slice(0, 6) : [],
      },
      visual: {
        color_preset: typeof visual.color_preset === 'string' ? visual.color_preset : 'warm',
        brightness: clamp(visual.brightness, -0.3, 0.3, 0.03),
        contrast: clamp(visual.contrast, 0.5, 2, 1.12),
        saturation: clamp(visual.saturation, 0.5, 2, 1.18),
        gamma: clamp(visual.gamma, 0.5, 2, 1),
      },
      transitions: Array.isArray(style.transitions) ? style.transitions.slice(0, 6) : [{ at_ratio: 0.25, type: 'flash_white', sfx: 'woosh' }],
      effects: Array.isArray(style.effects) ? style.effects.slice(0, 6) : [{ start_ratio: 0.05, end_ratio: 0.12, effect: 'zoom_punch', intensity: 0.45 }],
      overlays: Array.isArray(style.overlays) ? style.overlays.slice(0, 4) : [],
      ui_overlays: Array.isArray(style.ui_overlays) ? style.ui_overlays.slice(0, 6) : [],
      cta_landing: {
        present: Boolean(ctaLanding.present),
        start_ratio: ctaLanding.start_ratio == null ? undefined : clamp(ctaLanding.start_ratio, 0.2, 0.98, 0.82),
        end_ratio: ctaLanding.end_ratio == null ? undefined : clamp(ctaLanding.end_ratio, 0.2, 1, 1),
        start: ctaLanding.start == null ? undefined : Math.max(0, Number(ctaLanding.start)),
        end: ctaLanding.end == null ? undefined : Math.max(0, Number(ctaLanding.end)),
        label: typeof ctaLanding.label === 'string' ? ctaLanding.label.slice(0, 120) : undefined,
        evidence: Array.isArray(ctaLanding.evidence)
          ? ctaLanding.evidence.map((x: unknown) => String(x).slice(0, 120)).slice(0, 8)
          : [],
        no_subtitles: ctaLanding.no_subtitles !== false,
      },
    },
    material_matches: Array.isArray(input?.material_matches)
      ? input.material_matches.map((m: any) => ({
        role: String(m?.role || '').slice(0, 40),
        label: typeof m?.label === 'string' ? m.label.slice(0, 120) : undefined,
        url: typeof m?.url === 'string' ? m.url : undefined,
        type: typeof m?.type === 'string' ? m.type.slice(0, 20) : undefined,
        reason: typeof m?.reason === 'string' ? m.reason.slice(0, 240) : undefined,
        confidence: clamp(m?.confidence, 0, 1, 0.5),
      })).filter((m: any) => m.role).slice(0, 12)
      : [],
    edit_timeline: Array.isArray(input?.edit_timeline)
      ? input.edit_timeline.map((t: any) => ({
        time: String(t?.time || '').slice(0, 32),
        module: String(t?.module || '').slice(0, 40),
        intent: String(t?.intent || '').slice(0, 220),
        asset_label: typeof t?.asset_label === 'string' ? t.asset_label.slice(0, 120) : undefined,
        config: t?.config && typeof t.config === 'object' ? t.config : undefined,
      })).filter((t: any) => t.time && t.module).slice(0, 16)
      : [],
    capability_map: Array.isArray(input?.capability_map) ? input.capability_map.slice(0, 12) : [
      { feature: '字幕风格', module: 'subtitle', support: 'full' },
      { feature: '节奏压缩', module: 'silence_removal', support: 'partial' },
      { feature: '转场/特效', module: 'transitions/effects', support: 'partial' },
    ],
    gap_fill_plan: Array.isArray(input?.gap_fill_plan) ? input.gap_fill_plan.slice(0, 8) : [
      { gap: '尚未进行逐帧视觉检测,复杂贴纸/UI 动画只能近似', strategy: '先用现有 subtitle/effects/transitions 逼近; Phase 2 接关键帧 VL 分析与专用 overlay 模块', expected_gain: 0.12 },
    ],
  };
}

function safeAttachments(items?: ReferenceStyleAttachment[]): ReferenceStyleAttachment[] {
  return (items || [])
    .filter((a) => a && typeof a.url === 'string' && typeof a.label === 'string')
    .map((a) => ({
      url: a.url,
      label: a.label.slice(0, 120),
      type: String(a.type || 'video').slice(0, 20),
    }))
    .slice(0, 12);
}

function labelLooks(label: string, re: RegExp): boolean {
  return re.test(label.toLowerCase());
}

function chooseAttachment(attachments: ReferenceStyleAttachment[], role: string): ReferenceStyleAttachment | undefined {
  const videos = attachments.filter((a) => a.type === 'video');
  const audios = attachments.filter((a) => a.type === 'audio');
  const images = attachments.filter((a) => a.type === 'image');
  if (role === 'bgm' || role === 'sfx') return audios[0];
  if (role === 'app_ui') return videos.find((a) => labelLooks(a.label, /app|ui|界面|对比|screen|phone/)) || images.find((a) => labelLooks(a.label, /app|ui|界面|对比|screen|phone/)) || videos[1] || videos[0] || images[0];
  if (role === 'person_cutout' || role === 'pip') return videos.find((a) => labelLooks(a.label, /人像|成人|人物|person|素材2|talk|口播|face|host/));
  if (role === 'cta') return images.find((a) => labelLooks(a.label, /cta|落地页|landing|结尾/)) || videos.find((a) => labelLooks(a.label, /cta|落地页|landing|结尾/));
  if (role === 'broll') return videos.find((a) => labelLooks(a.label, /broll|空镜|生活|独居|素材|c0|e0|s0/)) || videos[2] || videos[1] || videos[0];
  return attachments[0];
}

function timelineRange(time: string, fallbackStart: number, fallbackEnd: number): { start: number; end: number } {
  const nums = String(time).match(/\d+(?:\.\d+)?/g)?.map(Number).filter(Number.isFinite) || [];
  if (nums.length >= 2) return { start: Math.max(0, nums[0]), end: Math.max(nums[0] + 0.2, nums[1]) };
  if (nums.length === 1) return { start: Math.max(0, nums[0]), end: Math.max(nums[0] + 0.8, nums[0] + 2.5) };
  return { start: fallbackStart, end: fallbackEnd };
}

function resolveLocalVideo(url: string): string | null {
  if (url.startsWith('/uploads/')) {
    const parts = url.split('/').filter(Boolean).map((p, i) => (i === 0 ? p : decodeURIComponent(p)));
    return path.join(process.cwd(), 'public', ...parts);
  }
  if (url.startsWith('file://')) {
    try { return decodeURIComponent(new URL(url).pathname); } catch { return null; }
  }
  if (path.isAbsolute(url)) return url;
  return null;
}

async function probeDuration(videoUrl: string): Promise<number | null> {
  const localPath = resolveLocalVideo(videoUrl);
  if (!localPath) return null;
  try {
    const { stdout } = await execFileAsync(FFPROBE_BIN, [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'default=noprint_wrappers=1:nokey=1',
      localPath,
    ], { timeout: 15_000 });
    const duration = Number(String(stdout).trim());
    return Number.isFinite(duration) && duration > 0 ? duration : null;
  } catch {
    return null;
  }
}

async function probeDimensions(videoUrl: string): Promise<{ width: number; height: number } | null> {
  const localPath = resolveLocalVideo(videoUrl);
  if (!localPath) return null;
  try {
    const { stdout } = await execFileAsync(FFPROBE_BIN, [
      '-v',
      'error',
      '-select_streams',
      'v:0',
      '-show_entries',
      'stream=width,height',
      '-of',
      'json',
      localPath,
    ], { timeout: 15_000 });
    const parsed = JSON.parse(stdout);
    const stream = Array.isArray(parsed?.streams) ? parsed.streams[0] : null;
    const width = Number(stream?.width);
    const height = Number(stream?.height);
    return Number.isFinite(width) && width > 0 && Number.isFinite(height) && height > 0
      ? { width, height }
      : null;
  } catch {
    return null;
  }
}

async function extractKeyframes(videoUrl: string): Promise<Array<{ url: string; label: string; ratio: number; time?: number }>> {
  const localPath = resolveLocalVideo(videoUrl);
  if (!localPath) return [];
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ref-style-vl-'));
  try {
    const duration = await probeDuration(videoUrl);
    const ratios = referenceFrameRatios(MAX_VL_FRAMES);
    const out: Array<{ url: string; label: string; ratio: number; time?: number }> = [];
    for (let i = 0; i < ratios.length; i++) {
      const ratio = ratios[i];
      const ss = duration ? Math.max(0, Math.min(duration - 0.08, duration * ratio)) : i * 2;
      const f = path.join(dir, `frame-${String(i + 1).padStart(2, '0')}.jpg`);
      await execFileAsync(FFMPEG_BIN, [
        '-hide_banner',
        '-loglevel',
        'error',
        '-y',
        '-ss',
        String(ss),
        '-i',
        localPath,
        '-frames:v',
        '1',
        '-vf',
        'scale=768:-1:force_original_aspect_ratio=decrease',
        '-q:v',
        '3',
        f,
      ], { timeout: 20_000 });
      try {
        const buf = await readFile(f);
        out.push({
          url: `data:image/jpeg;base64,${buf.toString('base64')}`,
          label: duration ? `frame_${i + 1} ratio=${ratio.toFixed(2)} time=${ss.toFixed(2)}s` : `frame_${i + 1} approx_time=${ss.toFixed(2)}s`,
          ratio,
          time: duration ? ss : undefined,
        });
      } catch {
        break;
      }
    }
    return out;
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function analyzeReferenceCaptionVisual(videoUrl: string): Promise<NonNullable<ReferenceStyleBlueprint['reference_analysis']>['subtitle_visual'] | null> {
  const localPath = resolveLocalVideo(videoUrl);
  if (!localPath) return null;
  const script = path.join(process.cwd(), 'scripts', 'analyze_caption_style.py');
  if (!existsSync(script)) return null;
  try {
    const { stdout } = await execFileAsync(PYTHON_BIN, [script, '--video', localPath, '--samples', '7'], {
      timeout: 45_000,
      env: {
        ...process.env,
        FFMPEG_BIN,
        FFPROBE_BIN,
      },
      maxBuffer: 1024 * 1024,
    });
    const parsed = JSON.parse(stdout);
    if (!parsed?.ok) return null;
    const frameSize = Array.isArray(parsed.frames) ? parsed.frames.find((f: any) => Array.isArray(f?.frame_size))?.frame_size : null;
    const referenceWidth = Number(frameSize?.[0]) || Number(parsed.reference_width) || undefined;
    const referenceHeight = Number(frameSize?.[1]) || Number(parsed.reference_height) || undefined;
    const fontSize = Math.round(clamp(parsed.font_size, 24, 96, 46));
    return {
      style: typeof parsed.style === 'string' ? parsed.style : undefined,
      position: typeof parsed.position === 'string' ? parsed.position : undefined,
      position_ratio: clamp(parsed.position_ratio, 0.05, 0.95, 0.8),
      font_size: fontSize,
      font_size_ratio: referenceHeight ? clamp(fontSize / referenceHeight, 0.005, 0.12, 0.04) : undefined,
      reference_width: referenceWidth,
      reference_height: referenceHeight,
      color: typeof parsed.color === 'string' ? parsed.color : undefined,
      highlight_color: typeof parsed.highlight_color === 'string' ? parsed.highlight_color : null,
      stroke_color: typeof parsed.stroke_color === 'string' ? parsed.stroke_color : undefined,
      stroke_width: Math.round(clamp(parsed.stroke_width, 0, 24, 6)),
      font_family_candidates: Array.isArray(parsed.font_family_candidates)
        ? parsed.font_family_candidates.map((x: unknown) => String(x).slice(0, 160)).slice(0, 5)
        : undefined,
      confidence: clamp(parsed.confidence, 0, 1, 0.5),
      raw: parsed,
    };
  } catch {
    return null;
  }
}

async function extractPreviewFrame(asset: ReferenceStyleAttachment): Promise<string | null> {
  const localPath = resolveLocalVideo(asset.url);
  if (!localPath) return null;
  if (asset.type === 'image') {
    try {
      const buf = await readFile(localPath);
      return `data:image/jpeg;base64,${buf.toString('base64')}`;
    } catch {
      return null;
    }
  }
  if (asset.type !== 'video') return null;
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ref-style-asset-'));
  try {
    const frame = path.join(dir, 'frame.jpg');
    await execFileAsync(FFMPEG_BIN, [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-ss',
      '1',
      '-i',
      localPath,
      '-frames:v',
      '1',
      '-vf',
      'scale=512:-1:force_original_aspect_ratio=decrease',
      '-q:v',
      '4',
      frame,
    ], { timeout: 30_000 });
    const buf = await readFile(frame);
    return `data:image/jpeg;base64,${buf.toString('base64')}`;
  } catch {
    return null;
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function analyzeMaterialAttachments(attachments: ReferenceStyleAttachment[]): Promise<ReferenceStyleBlueprint['material_matches']> {
  const candidates = safeAttachments(attachments).filter((a) => a.type === 'video' || a.type === 'image').slice(0, 8);
  if (!candidates.length) return [];
  const content: any[] = [{
    type: 'text',
    text: `请判断这些用户上传素材适合在参考仿剪里承担什么角色。严格 JSON 输出:
{material_matches:[{role,label,url,type,reason,confidence}]}
role 只能选 person_cutout,pip,broll,app_ui,cta,main。只有画面里明确有人像/半身/口播人物时才用 person_cutout 或 pip; 火灾/街景/空镜/商品/普通场景不要标成人像抠图。
素材列表:${JSON.stringify(candidates)}`,
  }];
  for (const item of candidates) {
    const frame = await extractPreviewFrame(item);
    if (!frame) continue;
    content.push({ type: 'text', text: `素材 ${item.label} (${item.url})` });
    content.push({ type: 'image_url', image_url: { url: frame, detail: 'low' } });
  }
  if (content.length <= 1) return [];
  for (const model of VL_MODELS) {
    try {
      const raw = await chatCompletion([
        { role: 'system', content: '你是素材分类器,只输出 JSON,不要 markdown。' },
        { role: 'user', content },
      ], model, { temperature: 0.05, max_tokens: 1200 });
      const parsed = extractJson(raw) || {};
      if (Array.isArray(parsed.material_matches)) {
        return parsed.material_matches.map((m: any) => ({
          role: String(m?.role || '').slice(0, 40),
          label: typeof m?.label === 'string' ? m.label.slice(0, 120) : undefined,
          url: typeof m?.url === 'string' ? m.url : undefined,
          type: typeof m?.type === 'string' ? m.type.slice(0, 20) : undefined,
          reason: typeof m?.reason === 'string' ? m.reason.slice(0, 240) : undefined,
          confidence: clamp(m?.confidence, 0, 1, 0.5),
        })).filter((m: any) => m.role && m.url).slice(0, 12);
      }
    } catch {
      // Try the next VL model.
    }
  }
  return [];
}

async function analyzeReferenceVideo(input: {
  source_video_url: string;
  reference_video_url: string;
  prompt?: string;
}): Promise<ReferenceStyleBlueprint['reference_analysis'] | null> {
  const frames = await extractKeyframes(input.reference_video_url);
  const remoteReference = /^https?:\/\//i.test(input.reference_video_url);
  if (!frames.length && !remoteReference) return null;

  const sys = `你是短视频参考片多模态分析器。只分析 reference video 的剪辑风格和画面元素,不要生成文案。
严格输出 JSON,不要 markdown。字段:
visual_summary:string;
detected_elements:string[];
edit_rhythm:string;
subtitle_style:string;
subtitle_font:string;
subtitle_color:string;
subtitle_highlight_color:string;
layout:string;
transitions:string[];
effects:string[];
color_style:string;
ui_overlays:[{kind,text,icon,position,start_ratio,end_ratio,accent_color}];
cta_landing:{present:boolean,start_ratio:number,end_ratio:number,label:string,evidence:string[],no_subtitles:boolean};
pip_screen_elements:[{classification:"post_overlay"|"in_scene_screen"|"uncertain",confidence:number,evidence:string[],geometry:{x:number,y:number,width:number,height:number,rotation_deg:number,corners?:number[][]},timeline:{start_ratio:number,end_ratio:number,enter?:string,exit?:string},recommended_module?:string}];
replication_notes:string[].
重点识别:画面布局、PIP/人像抠图/贴纸/UI弹窗、字幕字体/字重/颜色/描边/高亮色/位置、节奏、转场、特效、色彩、CTA 落地页。
如果最后几秒出现独立背景 + brand/logo/app logo/下载口号/Newsbreak 等尾板,必须判定为 CTA 落地页,给出起始 start_ratio,并设置 no_subtitles=true; 从该起点开始不得再出现字幕。`;
  const text = `用户目标:${input.prompt || '根据参考视频尽可能百分百仿剪'}
素材视频 URL:${input.source_video_url}
参考视频 URL:${input.reference_video_url}
请基于${frames.length ? `下面 ${frames.length} 张参考视频关键帧` : '参考视频 URL'}输出可执行的剪辑风格分析。`;
  const content: any[] = [{ type: 'text', text }];
  for (const frame of frames) {
    content.push({ type: 'text', text: frame.label });
    content.push({ type: 'image_url', image_url: { url: frame.url, detail: 'low' } });
  }
  if (!frames.length && remoteReference) content.push({ type: 'video_url', video_url: { url: input.reference_video_url } });

  const errors: string[] = [];
  for (const model of VL_MODELS) {
    try {
      const raw = await chatCompletion([
        { role: 'system', content: sys },
        { role: 'user', content },
      ], model, { temperature: 0.05, max_tokens: 1400 });
      const parsed = extractJson(raw) || { visual_summary: raw };
      return {
        model,
        visual_summary: String(parsed.visual_summary || parsed.summary || raw || '').slice(0, 1000),
        detected_elements: Array.isArray(parsed.detected_elements) ? parsed.detected_elements.map((x: unknown) => String(x).slice(0, 80)).slice(0, 20) : [],
        edit_rhythm: String(parsed.edit_rhythm || '').slice(0, 300),
        subtitle_style: String(parsed.subtitle_style || '').slice(0, 300),
        layout: String(parsed.layout || '').slice(0, 300),
        raw: parsed,
      };
    } catch (e: any) {
      errors.push(`${model}: ${String(e?.message || e).slice(0, 160)}`);
    }
  }
  return {
    model: VL_MODELS.join(','),
    visual_summary: '多模态分析失败,已回退到文本规划。',
    detected_elements: [],
    edit_rhythm: '',
    subtitle_style: '',
    layout: '',
    raw: { errors },
  };
}

function ratioTime(ratio: unknown, fallback: number): number {
  return Math.round(clamp(ratio, 0.05, 0.95, fallback) * 30 * 10) / 10;
}

function fallbackUiOverlays(blueprint: ReferenceStyleBlueprint): NonNullable<ReferenceStyleBlueprint['style']['ui_overlays']> {
  const raw = [
    ...(blueprint.reference_analysis?.detected_elements || []),
    blueprint.reference_analysis?.visual_summary || '',
    blueprint.reference_analysis?.layout || '',
  ].join(' ');
  const out: NonNullable<ReferenceStyleBlueprint['style']['ui_overlays']> = [];
  if (/fire|wildfire|火|灾|danger|emergency/i.test(raw)) {
    out.push({ kind: 'sticker', text: 'EMERGENCY ALERT', icon: 'warning', position: 'top_left', start_ratio: 0.04, end_ratio: 0.16, accent_color: '#FF3B30' });
  }
  if (/phone|screen|手机|ui|界面/i.test(raw)) {
    out.push({ kind: 'card', text: 'LIVE UPDATE', icon: 'phone', position: 'top_right', start_ratio: 0.22, end_ratio: 0.36, accent_color: '#2563EB' });
  }
  if (/cta|download|install|下载|按钮/i.test(raw)) {
    const landing = blueprint.style.cta_landing;
    out.push({
      kind: 'badge',
      text: 'DOWNLOAD NOW',
      icon: 'cta',
      position: 'bottom',
      ...(landing?.present && typeof landing.start === 'number'
        ? { start: landing.start, end: landing.end ?? landing.start + 3 }
        : { start_ratio: landing?.start_ratio ?? 0.78, end_ratio: landing?.end_ratio ?? 0.92 }),
      accent_color: '#22C55E',
    });
  }
  return out.slice(0, 3);
}

function applyReferenceSubtitleHints(blueprint: ReferenceStyleBlueprint, prompt?: string): void {
  const raw: any = blueprint.reference_analysis?.raw || {};
  const subtitle = blueprint.style.subtitle || {};
  const visual = blueprint.reference_analysis?.subtitle_visual;
  const hint = [
    raw.subtitle_style,
    raw.subtitle_font,
    raw.subtitle_color,
    raw.subtitle_highlight_color,
    raw.layout,
    blueprint.reference_analysis?.visual_summary,
    blueprint.reference_analysis?.subtitle_style,
    ...(Array.isArray(raw.replication_notes) ? raw.replication_notes : []),
  ].join(' ');
  const userExplicitUppercase = /大写|全大写|uppercase|all caps|capital letters/i.test(prompt || '');
  const referenceUppercaseEvidence = /全大写|all caps|uppercase captions?|capital letters/i.test(hint);

  if (!subtitle.font_family || /Anton/.test(subtitle.font_family)) {
    if (/montserrat/i.test(hint)) subtitle.font_family = '"Montserrat", "Helvetica Neue", Arial, sans-serif';
    else if (/helvetica|sans-serif|无衬线/i.test(hint)) subtitle.font_family = '"Helvetica Neue", Arial, sans-serif';
  }
  if (/#[0-9a-f]{6}/i.test(String(raw.subtitle_color || ''))) {
    subtitle.color = String(raw.subtitle_color).match(/#[0-9a-f]{6}/i)?.[0] || subtitle.color;
  } else if (/黄字|yellow text/i.test(hint)) {
    subtitle.color = '#FFD700';
  } else if (/白色|white/i.test(hint)) {
    subtitle.color = '#FFFFFF';
  }
  if (/#[0-9a-f]{6}/i.test(String(raw.subtitle_highlight_color || ''))) {
    subtitle.highlight_color = String(raw.subtitle_highlight_color).match(/#[0-9a-f]{6}/i)?.[0] || subtitle.highlight_color;
  } else if (/亮黄|黄色|yellow|gold/i.test(hint)) {
    subtitle.highlight_color = '#FFD700';
  }
  if (/2px|2 px|2像素/i.test(hint) && (subtitle.stroke_width ?? 10) > 6) {
    subtitle.stroke_width = 4;
  }
  if (referenceUppercaseEvidence) {
    subtitle.uppercase = true;
  }
  if (/五分之四|4\/5|80%|0\.8|y\s*=\s*0\.8|four[_ -]?fifths/i.test(hint)) {
    subtitle.position = 'four_fifths';
    subtitle.font_size = Math.min(Number(subtitle.font_size || 44), 44);
    subtitle.stroke_width = Math.min(Number(subtitle.stroke_width ?? 6), 6);
    subtitle.words_per_page = Math.max(4, Math.min(Number(subtitle.words_per_page || 4), 5));
  } else if (/五分之三|3\/5|60%|0\.6|three[_ -]?fifths/i.test(hint)) {
    subtitle.position = 'three_fifths';
  }
  if (visual && Number(visual.confidence || 0) >= 0.45) {
    if (visual.style) subtitle.style = visual.style;
    if (visual.position) subtitle.position = visual.position;
    if (visual.font_size) subtitle.font_size = visual.font_size;
    if (visual.color) subtitle.color = visual.color;
    if (visual.highlight_color) subtitle.highlight_color = visual.highlight_color;
    if (visual.stroke_color) subtitle.stroke_color = visual.stroke_color;
    if (typeof visual.stroke_width === 'number') subtitle.stroke_width = visual.stroke_width;
    if (visual.font_family_candidates?.length && (!subtitle.font_family || /Anton|Impact|Arial Black/i.test(subtitle.font_family))) {
      subtitle.font_family = visual.font_family_candidates[0];
    }
  }
  if (!userExplicitUppercase && !referenceUppercaseEvidence) {
    subtitle.uppercase = false;
  }
  blueprint.style.subtitle = subtitle;
}

function applyReferenceSubtitleScale(blueprint: ReferenceStyleBlueprint, sourceDimensions: { width: number; height: number } | null): void {
  const subtitle = blueprint.style.subtitle || {};
  const visual = blueprint.reference_analysis?.subtitle_visual;
  const referenceFontSize = Number(visual?.font_size ?? subtitle.reference_font_size ?? subtitle.font_size);
  const referenceWidth = Number(visual?.reference_width ?? subtitle.reference_width);
  const referenceHeight = Number(visual?.reference_height ?? subtitle.reference_height);
  const heightRatio = Number(visual?.font_size_ratio ?? subtitle.font_size_ratio);

  if (sourceDimensions?.width && sourceDimensions.height) {
    let scaled: number | null = null;
    let scaleFactor: number | null = null;
    let ratio = Number.isFinite(heightRatio) && heightRatio > 0 ? heightRatio : null;

    if (Number.isFinite(referenceFontSize) && referenceFontSize > 0 && referenceHeight > 0) {
      ratio = referenceFontSize / referenceHeight;
      const scaleY = sourceDimensions.height / referenceHeight;
      const scaleX = referenceWidth > 0 ? sourceDimensions.width / referenceWidth : scaleY;
      // For different aspect ratios, geometric scaling avoids oversized text
      // while still keeping the reference video's screen-to-font proportion.
      scaleFactor = Math.sqrt(Math.max(0.01, scaleX) * Math.max(0.01, scaleY));
      scaled = referenceFontSize * scaleFactor;
    } else if (ratio) {
      scaled = sourceDimensions.height * ratio;
      scaleFactor = scaled / Math.max(1, Number(subtitle.font_size || referenceFontSize || 52));
    }

    if (scaled && Number.isFinite(scaled)) {
      const targetFontSize = Math.round(clamp(scaled, 18, 160, Number(subtitle.font_size || 52)));
      subtitle.font_size_ratio = ratio || targetFontSize / sourceDimensions.height;
      subtitle.reference_font_size = Number.isFinite(referenceFontSize) && referenceFontSize > 0 ? referenceFontSize : undefined;
      subtitle.reference_width = referenceWidth > 0 ? referenceWidth : undefined;
      subtitle.reference_height = referenceHeight > 0 ? referenceHeight : undefined;
      subtitle.target_width = sourceDimensions.width;
      subtitle.target_height = sourceDimensions.height;
      subtitle.font_scale_factor = scaleFactor || targetFontSize / Math.max(1, Number(subtitle.reference_font_size || targetFontSize));
      subtitle.font_size = targetFontSize;
      if (visual) {
        visual.target_width = sourceDimensions.width;
        visual.target_height = sourceDimensions.height;
        visual.scaled_font_size = targetFontSize;
        visual.font_scale_factor = subtitle.font_scale_factor;
        visual.font_size_ratio = subtitle.font_size_ratio;
      }
    }
  }
  blueprint.style.subtitle = subtitle;
}

function applyReferenceLandingHints(blueprint: ReferenceStyleBlueprint): void {
  const raw: any = blueprint.reference_analysis?.raw || {};
  const rawLanding = raw.cta_landing && typeof raw.cta_landing === 'object' ? raw.cta_landing : {};
  const landing = blueprint.style.cta_landing || {};
  const text = [
    blueprint.reference_analysis?.visual_summary || '',
    blueprint.reference_analysis?.layout || '',
    ...(blueprint.reference_analysis?.detected_elements || []),
    ...(Array.isArray(raw.replication_notes) ? raw.replication_notes : []),
    rawLanding.label || '',
    ...(Array.isArray(rawLanding.evidence) ? rawLanding.evidence : []),
  ].join(' ');
  const looksLikeLanding = /cta|落地页|尾板|end\s*card|landing|logo|brand|download|install|newsbreak|app\s*logo|背景.*logo|logo.*背景/i.test(text);
  const saysNoSubtitle = /无字幕|没有字幕|no subtitles?|字幕停止|caption(s)? stop|without captions?/i.test(text);

  if (rawLanding.present || looksLikeLanding) {
    landing.present = true;
    landing.no_subtitles = rawLanding.no_subtitles !== false || saysNoSubtitle;
    landing.start_ratio = clamp(rawLanding.start_ratio, 0.55, 0.98, landing.start_ratio ?? 0.82);
    landing.end_ratio = clamp(rawLanding.end_ratio, landing.start_ratio || 0.82, 1, landing.end_ratio ?? 1);
    landing.label = typeof rawLanding.label === 'string' ? rawLanding.label.slice(0, 120) : landing.label || 'CTA 落地页';
    landing.evidence = Array.isArray(rawLanding.evidence)
      ? rawLanding.evidence.map((x: unknown) => String(x).slice(0, 120)).slice(0, 8)
      : landing.evidence || [];
  }
  blueprint.style.cta_landing = landing;

  if (landing.present) {
    const startRatio = landing.start_ratio ?? 0.82;
    const hasLandingTimeline = (blueprint.edit_timeline || []).some((item) => /cta|落地页|landing|end card|尾板|logo|下载|安装/i.test(`${item.module} ${item.intent} ${item.asset_label || ''}`));
    if (!hasLandingTimeline) {
      blueprint.edit_timeline = [
        ...(blueprint.edit_timeline || []),
        {
          time: `${Math.round(startRatio * 30 * 10) / 10}s+`,
          module: 'cta_landing',
          intent: 'CTA 落地页:独立背景和 logo 尾板,从该起点开始不再渲染字幕',
          asset_label: landing.label || 'CTA landing',
        },
      ];
    }
  }
}

function applyPromptLandingHints(blueprint: ReferenceStyleBlueprint, prompt?: string): void {
  const text = prompt || '';
  if (!/cta|落地页|尾板|end\s*card|landing|背景.*logo|logo.*背景/i.test(text)) return;
  const landing = blueprint.style.cta_landing || {};
  landing.present = true;
  landing.no_subtitles = !/保留字幕|需要字幕|with subtitles?/i.test(text);
  landing.start_ratio = landing.start_ratio ?? 0.82;
  landing.end_ratio = landing.end_ratio ?? 1;
  landing.label = landing.label || 'CTA 落地页';
  landing.evidence = landing.evidence?.length ? landing.evidence : ['用户定义:有背景和 logo 的最后几秒是 CTA 落地页'];
  blueprint.style.cta_landing = landing;

  const hasLandingTimeline = (blueprint.edit_timeline || []).some((item) => /cta|落地页|landing|end card|尾板|logo|下载|安装/i.test(`${item.module} ${item.intent} ${item.asset_label || ''}`));
  if (!hasLandingTimeline) {
    const startRatio = landing.start_ratio ?? 0.82;
    blueprint.edit_timeline = [
      ...(blueprint.edit_timeline || []),
      {
        time: `${Math.round(startRatio * 30 * 10) / 10}s+`,
        module: 'cta_landing',
        intent: 'CTA 落地页:用户指定背景和 logo 尾板,从该起点开始不再渲染字幕',
        asset_label: landing.label,
      },
    ];
  }
}

function applyPromptSubtitleHints(blueprint: ReferenceStyleBlueprint, prompt?: string): void {
  const text = prompt || '';
  const subtitle = blueprint.style.subtitle || {};
  if (/五分之四|4\/5|80%|0\.8|y\s*=\s*0\.8|four[_ -]?fifths/i.test(text)) {
    subtitle.position = 'four_fifths';
    subtitle.font_size = Math.min(Number(subtitle.font_size || 44), 44);
    subtitle.stroke_width = Math.min(Number(subtitle.stroke_width ?? 6), 6);
    subtitle.words_per_page = Math.max(4, Math.min(Number(subtitle.words_per_page || 4), 5));
  }
  else if (/五分之三|3\/5|60%|0\.6|three[_ -]?fifths/i.test(text)) subtitle.position = 'three_fifths';
  if (/绿色高亮|green highlight/i.test(text)) subtitle.highlight_color = '#39FF5A';
  if (/黑色描边|black outline|black stroke/i.test(text)) {
    subtitle.stroke_color = '#000000';
    subtitle.stroke_width = Math.max(Number(subtitle.stroke_width || 0), 8);
  }
  if (/大写|全大写|uppercase|all caps/i.test(text)) {
    subtitle.uppercase = true;
  }
  blueprint.style.subtitle = subtitle;
}

function applyLandingSourceDuration(blueprint: ReferenceStyleBlueprint, sourceDuration: number | null): void {
  const landing = blueprint.style.cta_landing;
  if (!landing?.present || !sourceDuration || sourceDuration <= 0) return;
  if (landing.start == null) {
    landing.start = Math.max(0.5, Math.min(sourceDuration - 0.2, sourceDuration * (landing.start_ratio ?? 0.82)));
  }
  if (landing.end == null) {
    landing.end = Math.max(landing.start + 0.2, sourceDuration * (landing.end_ratio ?? 1));
  }
  const hasAbsoluteLandingTimeline = (blueprint.edit_timeline || []).some((item) => /cta|落地页|landing|end card|尾板|logo|下载|安装/i.test(`${item.module} ${item.intent} ${item.asset_label || ''}`) && /\d+(?:\.\d+)?s/.test(String(item.time)));
  if (hasAbsoluteLandingTimeline) {
    blueprint.edit_timeline = (blueprint.edit_timeline || []).map((item) => {
      if (!/cta|落地页|landing|end card|尾板|logo|下载|安装/i.test(`${item.module} ${item.intent} ${item.asset_label || ''}`)) return item;
      return { ...item, time: `${Math.round(landing.start! * 10) / 10}s+` };
    });
  }
}

function referenceNeedsPipOrScreen(blueprint: ReferenceStyleBlueprint, prompt?: string): boolean {
  const raw: any = blueprint.reference_analysis?.raw || {};
  const text = [
    prompt || '',
    blueprint.reference_analysis?.visual_summary || '',
    blueprint.reference_analysis?.layout || '',
    blueprint.reference_analysis?.subtitle_style || '',
    ...(blueprint.reference_analysis?.detected_elements || []),
    ...(Array.isArray(raw.replication_notes) ? raw.replication_notes : []),
    ...(Array.isArray(raw.pip_screen_elements) ? raw.pip_screen_elements.map((x: unknown) => JSON.stringify(x)) : []),
  ].join(' ');
  return /pip|画中画|小窗|悬浮窗|手机界面|网页|app|screen|phone|browser|webpage|in_scene_screen|post_overlay/i.test(text);
}

function ensureReferencePipGapIsVisible(blueprint: ReferenceStyleBlueprint, prompt?: string): void {
  if (!referenceNeedsPipOrScreen(blueprint, prompt)) return;
  const hasPipStep = (blueprint.edit_timeline || []).some((item) => /pip|画中画|screen|手机界面|网页|app/i.test(`${item.module} ${item.intent} ${item.asset_label || ''}`));
  if (hasPipStep) return;
  const hasSuitableMaterial = (blueprint.material_matches || []).some((m) => ['pip', 'person_cutout', 'app_ui'].includes(String(m.role)) && Number(m.confidence || 0) >= 0.55);
  if (hasSuitableMaterial) return;
  const exists = blueprint.gap_fill_plan.some((g) => /画中画|手机界面|网页|screen|pip/i.test(`${g.gap} ${g.strategy}`));
  if (!exists) {
    blueprint.gap_fill_plan.unshift({
      gap: '参考视频包含 app/网页/手机界面或人像小窗画中画,但当前附件未识别到可用的 app_ui/person_cutout/PIP 素材',
      strategy: '不要用无关 B-roll 硬替; 需要上传对应 app/网页录屏、人像小窗素材,或新增 screen_replacement/网页落地页复刻模块',
      expected_gain: 0.18,
    });
  }
}

function ensureAttachmentTimelineCoverage(blueprint: ReferenceStyleBlueprint, prompt?: string): void {
  const timeline = blueprint.edit_timeline || [];
  const hasMediaInsert = timeline.some((item) => /broll|b-roll|shot_replace|镜头替换|空镜|素材插入/i.test(`${item.module} ${item.intent} ${item.asset_label || ''}`));
  if (hasMediaInsert) return;
  const brolls = (blueprint.material_matches || [])
    .filter((m) => (m.role === 'broll' || m.role === 'app_ui') && m.label)
    .slice(0, 2);
  if (!brolls.length) return;

  const landing = blueprint.style.cta_landing;
  const landingStart = landing?.present
    ? (typeof landing.start === 'number' ? landing.start : ratioTime(landing.start_ratio, 0.82))
    : 10;
  const firstStart = Math.max(2.5, Math.min(5, landingStart - 4));
  const firstEnd = Math.max(firstStart + 0.8, Math.min(firstStart + 2, landingStart - 1.2));
  blueprint.edit_timeline = [
    ...timeline,
    {
      time: `${Math.round(firstStart * 10) / 10}-${Math.round(firstEnd * 10) / 10}s`,
      module: 'broll_overlay',
      intent: '插入附件 B-roll,还原参考视频中段素材切换/信息强调节奏',
      asset_label: brolls[0].label,
    },
    ...(brolls[1] ? [{
      time: `${Math.round(Math.min(firstEnd + 0.4, landingStart - 1.1) * 10) / 10}-${Math.round(Math.max(firstEnd + 1.2, landingStart - 0.4) * 10) / 10}s`,
      module: 'shot_replace',
      intent: '用第二个附件做短镜头替换,避免附件素材只识别不执行',
      asset_label: brolls[1].label,
    }] : []),
  ];
}

function ensureReadableSubtitleStyle(blueprint: ReferenceStyleBlueprint): void {
  const subtitle = blueprint.style.subtitle || {};
  const color = String(subtitle.color || '').toLowerCase();
  const stroke = String(subtitle.stroke_color || '').toLowerCase();
  if (color && stroke && color === stroke) {
    subtitle.color = color === '#ffffff' || color === 'white' ? '#111111' : '#FFFFFF';
  }
  blueprint.style.subtitle = subtitle;
}

function buildDerivedEditPrompt(
  blueprint: ReferenceStyleBlueprint,
  input: { prompt?: string; source_video_url: string; reference_video_url: string },
): string {
  const sub = blueprint.style.subtitle || {};
  const scaleNote = sub.reference_font_size && sub.font_size
    ? `\n字幕字号缩放:参考 ${sub.reference_font_size}px @ ${sub.reference_width || '?'}x${sub.reference_height || '?'} -> 主视频 ${sub.font_size}px @ ${sub.target_width || '?'}x${sub.target_height || '?'};必须按屏幕比例渲染,不要直接复制参考像素字号。`
    : '';
  if (blueprint.derived_edit_prompt && blueprint.derived_edit_prompt.trim()) {
    const existing = blueprint.derived_edit_prompt.trim();
    return `${existing}${scaleNote}`.slice(0, 2000);
  }
  const visual = blueprint.style.visual || {};
  const landing = blueprint.style.cta_landing;
  const timeline = (blueprint.edit_timeline || [])
    .slice(0, 10)
    .map((t) => `${t.time}: ${t.module} - ${t.intent}${t.asset_label ? `（素材:${t.asset_label}）` : ''}`)
    .join('；');
  const materials = (blueprint.material_matches || [])
    .filter((m) => m.label && m.role)
    .slice(0, 8)
    .map((m) => `${m.label}=>${m.role}`)
    .join('；');
  const gaps = (blueprint.gap_fill_plan || [])
    .slice(0, 4)
    .map((g) => `${g.gap}，策略:${g.strategy}`)
    .join('；');
  const userNeed = input.prompt?.trim()
    ? `用户补充要求:${input.prompt.trim()}。`
    : '用户没有描述剪辑元素，请完全根据参考视频反推剪辑动作。';
  const ctaText = landing?.present
    ? `识别到 CTA 落地页，从 ${landing.start != null ? `${Math.round(landing.start * 10) / 10}s` : `${Math.round((landing.start_ratio ?? 0.82) * 100)}%`} 开始停止字幕，并用可用 CTA/落地页素材替换或近似尾段。`
    : '如果参考视频存在 CTA/end card/logo 尾板，必须从尾板开始停止字幕。';
  return [
    '根据参考视频自动仿剪主素材，不要把参考视频直接当成画中画或 B-roll 素材。',
    userNeed,
    `参考视频分析摘要:${blueprint.summary}`,
    `字幕: ${sub.style || 'viral_highlight'}，位置 ${sub.position || 'bottom'}，字体 ${sub.font_family || '参考视频同款粗体'}，字号 ${sub.font_size || 60}，文字颜色 ${sub.color || '#FFFFFF'}，描边 ${sub.stroke_color || '#000000'}/${sub.stroke_width ?? 10}px，高亮 ${sub.highlight_color || '#39FF5A'}，每屏 ${sub.words_per_page || 3} 个词；B-roll 和 CTA 落地页不加字幕。`,
    `节奏/画面: ${blueprint.style.pace?.remove_silence ? '去停顿压节奏' : '保持原节奏'}，调色 ${visual.color_preset || '参考视频同款'}，饱和 ${visual.saturation ?? 1}，对比 ${visual.contrast ?? 1}。`,
    ctaText,
    timeline ? `按这个编辑时间线执行:${timeline}` : '请从参考视频反推字幕、转场、特效、UI/贴纸、PIP/B-roll、CTA 尾段的时间线后再执行。',
    materials ? `附件素材用途:${materials}` : '没有附件素材时，只执行可由主视频完成的字幕、节奏、调色、转场和特效；缺素材的 PIP/B-roll/CTA 要列入缺口。',
    gaps ? `无法完全还原的缺口:${gaps}` : '',
    '目标是最大程度还原参考视频剪辑动作和视觉比例，能执行的直接生成剪辑 steps，不能执行的明确说明缺口。',
  ].filter(Boolean).join('\n').slice(0, 2000);
}

export function blueprintToSteps(blueprint: ReferenceStyleBlueprint): { module: string; config?: Record<string, unknown> }[] {
  const steps: { module: string; config?: Record<string, unknown> }[] = [];
  if (blueprint.style.pace?.remove_silence) {
    steps.push({ module: 'silence_removal', config: { max_gap_s: 0.5, keep_pad_s: 0.12, trim_edges: true, whisper_model: 'base', language: 'en', crf: 18 } });
  }
  if (blueprint.style.pace?.remove_fillers) {
    steps.push({ module: 'filler_removal', config: { fillers: ['um', 'uh', 'like', 'you know', '嗯', '啊', '那个', '就是'], padding_ms: 50, whisper_model: 'base', language: 'en', crf: 18 } });
  }
  const visual = blueprint.style.visual || {};
  if (visual.color_preset && visual.color_preset !== 'none') {
    steps.push({ module: 'color', config: { preset: visual.color_preset, brightness: visual.brightness ?? 0, contrast: visual.contrast ?? 1, saturation: visual.saturation ?? 1, gamma: visual.gamma ?? 1, crf: 18 } });
  }
  const transitions = (blueprint.style.transitions || [])
    .map((t, i) => ({
      at: typeof t.at === 'number' ? t.at : ratioTime(t.at_ratio, 0.22 + i * 0.18),
      transition: t.type || (i % 2 ? 'zoom_out' : 'flash_white'),
      ...(t.sfx ? { sfx: t.sfx } : { sfx: 'woosh' }),
    }))
    .slice(0, 4);
  if (transitions.length) steps.push({ module: 'transitions', config: { transitions, crf: 18 } });
  const overlaySource = (blueprint.style.ui_overlays && blueprint.style.ui_overlays.length)
    ? blueprint.style.ui_overlays
    : fallbackUiOverlays(blueprint);
  const uiOverlays = overlaySource
    .map((o, i) => ({
      text: String(o.text || '').slice(0, 80),
      kind: ['label', 'badge', 'card', 'sticker'].includes(String(o.kind)) ? o.kind : (/warning|alert|danger|fire/i.test(String(o.icon || o.text || '')) ? 'sticker' : 'badge'),
      icon: o.icon || (/fire|wildfire|火/i.test(String(o.text || '')) ? 'fire' : /phone|手机|screen/i.test(String(o.text || '')) ? 'phone' : /warning|alert|danger|警/i.test(String(o.text || '')) ? 'warning' : undefined),
      position: ['top_left', 'top', 'top_right', 'center', 'bottom_left', 'bottom', 'bottom_right'].includes(String(o.position)) ? o.position : (i % 2 ? 'top_right' : 'top_left'),
      start: /cta|download|install|下载/i.test(String(o.icon || o.text || '')) && typeof blueprint.style.cta_landing?.start === 'number'
        ? blueprint.style.cta_landing.start
        : typeof o.start === 'number' ? o.start : ratioTime(o.start_ratio, 0.08 + i * 0.18),
      end: /cta|download|install|下载/i.test(String(o.icon || o.text || '')) && typeof blueprint.style.cta_landing?.start === 'number'
        ? Math.max(blueprint.style.cta_landing.start + 2, blueprint.style.cta_landing.end ?? blueprint.style.cta_landing.start + 3)
        : typeof o.end === 'number' ? o.end : ratioTime(o.end_ratio, 0.18 + i * 0.18),
      accent_color: typeof o.accent_color === 'string' ? o.accent_color : '#FF3B30',
    }))
    .filter((o) => o.text)
    .slice(0, 4);
  if (uiOverlays.length) steps.push({ module: 'ui_overlay', config: { overlays: uiOverlays, crf: 18 } });
  const effects = (blueprint.style.effects || [])
    .map((e, i) => ({
      effect: e.effect || (i % 2 ? 'shake' : 'zoom_punch'),
      intensity: clamp(e.intensity, 0.1, 1, 0.45),
      match: {
        time_ranges: [{
          start: typeof e.start_ratio === 'number' ? ratioTime(e.start_ratio, 0.05 + i * 0.15) : ratioTime(e.at_ratio, 0.05 + i * 0.15),
          end: typeof e.end_ratio === 'number' ? ratioTime(e.end_ratio, 0.1 + i * 0.15) : ratioTime((e.at_ratio ?? 0.05 + i * 0.15) + 0.04, 0.1 + i * 0.15),
        }],
      },
    }))
    .slice(0, 4);
  if (effects.length) steps.push({ module: 'effects', config: { triggers: effects, crf: 18, ffmpeg_preset: 'medium' } });
  const pov = (blueprint.style.overlays || []).find((o) => /pov|hook/i.test(String(o.kind || '')));
  if (pov?.text) {
    steps.push({ module: 'pov_overlay', config: { povs: [{ text: pov.text, start: pov.start ?? 0, end: pov.end ?? 4, position: pov.position || 'top', stickers: [] }], source: 'config', crf: 18 } });
  }
  for (const step of timelineToExecutableSteps(blueprint)) {
    if (!steps.some((s) => s.module === step.module && JSON.stringify(s.config || {}) === JSON.stringify(step.config || {}))) {
      steps.push(step);
    }
  }
  const sub = blueprint.style.subtitle || {};
  const captionWindows = subtitleWindows(blueprint);
  steps.push({
    module: 'subtitle',
    config: {
      style: sub.style || 'viral_highlight',
      font_family: sub.font_family || '"Anton", "Impact", "Arial Black", "Helvetica Neue", Arial, sans-serif',
      font_size: sub.font_size || 60,
      color: sub.color || '#FFFFFF',
      highlight_color: sub.highlight_color || '#39FF5A',
      words_per_page: Math.max(2, Math.min(6, sub.words_per_page || 4)),
      uppercase: Boolean(sub.uppercase),
      language: 'en',
      whisper_model: SUBTITLE_WHISPER_MODEL,
      stroke_color: sub.stroke_color || '#000000',
      stroke_width: sub.stroke_width ?? 10,
      position: sub.position || 'bottom',
      ...(captionWindows.length ? { caption_windows: captionWindows } : {}),
      bg_box: false,
    },
  });
  return steps;
}

function subtitleWindows(blueprint: ReferenceStyleBlueprint): Array<{ start: number; end: number }> {
  const explicit = blueprint.style.subtitle?.caption_windows || [];
  if (explicit.length) {
    return explicit
      .map((w) => ({ start: Math.max(0, Number(w.start) || 0), end: Number(w.end) }))
      .filter((w) => Number.isFinite(w.end) && w.end > w.start)
      .slice(0, 6);
  }
  const blocked = (blueprint.edit_timeline || [])
    .filter((item) => /broll|b-roll|shot_replace|镜头替换|素材插入|cta|落地页|landing|end card|尾板|logo|下载|安装/i.test(`${item.module} ${item.intent} ${item.asset_label || ''}`))
    .map((item) => timelineRange(item.time, 0, 0))
    .filter((r) => r.end > r.start);
  const landing = blueprint.style.cta_landing;
  if (landing?.present && landing.no_subtitles !== false) {
    const start = typeof landing.start === 'number' ? landing.start : ratioTime(landing.start_ratio, 0.82);
    if (start > 0.5) {
      blocked.push({ start: Math.max(0, start - 0.05), end: Math.max(start + 0.2, typeof landing.end === 'number' ? landing.end : start + 30) });
    }
  }
  const cta = (blueprint.edit_timeline || [])
    .map((item) => ({ item, range: timelineRange(item.time, 12, 15) }))
    .filter(({ item }) => /cta|落地页|landing|end card|尾板|logo|结尾|下载|安装/i.test(`${item.module} ${item.intent} ${item.asset_label || ''}`))
    .sort((a, b) => a.range.start - b.range.start)[0];
  const hardEnd = cta?.range.start && cta.range.start > 0.5 ? Math.max(0.5, cta.range.start - 0.05) : null;
  const baseEnd = hardEnd ?? (blocked.length ? Math.max(...blocked.map((r) => r.end), 12) : 0);
  if (!baseEnd || baseEnd <= 0.5) return [];
  let windows = [{ start: 0, end: baseEnd }];
  for (const r of blocked.sort((a, b) => a.start - b.start)) {
    windows = windows.flatMap((w) => {
      const start = Math.max(0, r.start - 0.65);
      const end = r.end + 0.05;
      if (end <= w.start || start >= w.end) return [w];
      return [
        { start: w.start, end: Math.max(w.start, start) },
        { start: Math.min(w.end, end), end: w.end },
      ].filter((x) => x.end - x.start >= 0.5);
    });
  }
  return windows.slice(0, 6).map((w) => ({ start: Math.round(w.start * 100) / 100, end: Math.round(w.end * 100) / 100 }));
}

function fallbackTimeline(blueprint: ReferenceStyleBlueprint, attachments: ReferenceStyleAttachment[]): NonNullable<ReferenceStyleBlueprint['edit_timeline']> {
  const out: NonNullable<ReferenceStyleBlueprint['edit_timeline']> = [
    { time: '0-0.3s', module: 'trim', intent: '快速切入,去掉无效头尾' },
    { time: '0.3s+', module: 'subtitle', intent: '英文大字幕,白字黑描边,关键词绿色 highlight' },
    { time: '1.5-3s', module: 'effects', intent: '灾难/冲击镜头加轻微 zoom punch' },
  ];
  const app = chooseAttachment(attachments, 'app_ui');
  const person = chooseAttachment(attachments, 'person_cutout');
  const broll = chooseAttachment(attachments, 'broll');
  const bgm = chooseAttachment(attachments, 'bgm');
  if (person) out.push({ time: '2-5s', module: 'pip_overlay', intent: '人物或讲解素材做人像抠图画中画', asset_label: person.label });
  if (app) out.push({ time: '5-7s', module: 'broll_overlay', intent: '插入 App/UI/手机界面类素材,模拟参考视频信息层', asset_label: app.label });
  if (broll && broll.url !== app?.url && broll.url !== person?.url) out.push({ time: '7-10s', module: 'shot_replace', intent: '用匹配的 B-roll 全屏替换一段画面', asset_label: broll.label });
  out.push({ time: '0.8-2.8s', module: 'ui_overlay', intent: '警告贴片 EMERGENCY ALERT' });
  out.push({ time: '5.5-7.8s', module: 'ui_overlay', intent: '右上角 LIVE UPDATE 信息卡' });
  if (bgm) out.push({ time: '0s+', module: 'audio_mix', intent: '添加低音量 BGM,保留原声', asset_label: bgm.label });
  if (!blueprint.edit_timeline?.length) blueprint.edit_timeline = out;
  return out;
}

function timelineToExecutableSteps(blueprint: ReferenceStyleBlueprint): { module: string; config?: Record<string, unknown> }[] {
  const matches = blueprint.material_matches || [];
  const attachments = safeAttachments(matches.map((m) => ({
    url: m.url || '',
    label: m.label || '',
    type: m.type || 'video',
  }))).filter((a) => a.url);
  const byRole = (role: string) => {
    const hit = matches.find((m) => m.role === role && m.url && m.label);
    return hit ? { url: hit.url!, label: hit.label!, type: hit.type || 'video' } as ReferenceStyleAttachment : undefined;
  };
  const rolesFor = (asset?: ReferenceStyleAttachment) => new Set(matches.filter((m) => asset && m.url === asset.url).map((m) => m.role));
  const compatible = (asset: ReferenceStyleAttachment | undefined, role: string) => {
    if (!asset) return false;
    const roles = rolesFor(asset);
    if (!roles.size) return true;
    if (role === 'app_ui') return roles.has('app_ui') || roles.has('broll');
    if (role === 'broll') return roles.has('broll') || roles.has('app_ui');
    if (role === 'person_cutout') return roles.has('person_cutout') || roles.has('pip');
    return roles.has(role);
  };
  const timeline = blueprint.edit_timeline?.length ? blueprint.edit_timeline : fallbackTimeline(blueprint, attachments);
  const steps: { module: string; config?: Record<string, unknown> }[] = [];
  const brolls: any[] = [];
  const pips: any[] = [];
  const replacements: any[] = [];
  const sfx: any[] = [];
  let bgm: any | null = null;

  for (const item of timeline) {
    const module = String(item.module || '').trim();
    const range = timelineRange(item.time, 1.5, 4);
    const intentText = `${module} ${item.intent || ''}`;
    const wantsAppUi = /app|ui|手机|界面|信息层|screen|phone/i.test(intentText);
    const wantsCta = /cta|落地页|landing|end card|尾板|logo|结尾|下载|安装/i.test(`${intentText} ${item.asset_label || ''}`);
    const wantedRole = module.includes('audio') ? 'bgm'
      : module.includes('pip') ? 'person_cutout'
      : wantsCta ? 'cta'
      : module.includes('shot') ? 'broll'
      : module.includes('broll') && wantsAppUi ? 'app_ui'
      : 'broll';
    const labelled = attachments.find((a) => a.label === item.asset_label);
    const asset = (compatible(labelled, wantedRole) ? labelled : undefined)
      || byRole(wantedRole)
      || (wantedRole === 'app_ui' ? byRole('broll') : undefined)
      || chooseAttachment(attachments, wantedRole);
    if ((module === 'pip_overlay' || module === 'pip') && asset?.type === 'video') {
      pips.push({
        video_path: asset.url,
        start: range.start,
        end: range.end,
        position: 'bottom_left',
        width_ratio: /人像|抠图|person/i.test(item.intent) ? 0.62 : 0.42,
        margin: /人像|抠图|person/i.test(item.intent) ? 0 : 24,
        volume: 0,
        person_matting: /人像|抠图|person|cutout/i.test(item.intent),
      });
    } else if ((module === 'broll_overlay' || module === 'broll') && asset && asset.type !== 'audio') {
      brolls.push({
        asset_path: asset.url,
        start: range.start,
        end: range.end,
        mode: /画中画|pip/i.test(item.intent) ? 'pip' : 'full_screen',
        fit: 'cover',
        position: /画中画|pip/i.test(item.intent) ? 'top_right' : 'center',
        width_ratio: 0.46,
        margin: 24,
        opacity: 1,
        volume: 0,
        label: asset.label,
      });
    } else if ((module === 'shot_replace' || module === 'cta' || module === 'concat' || wantsCta) && asset && asset.type !== 'audio') {
      replacements.push({ start: range.start, end: range.end, asset_path: asset.url });
    } else if (module === 'audio_mix') {
      if (asset?.type === 'audio') bgm = { asset_path: asset.url, start: range.start, volume: 0.14, fade_in: 0.8, fade_out: 1, loop: true, label: asset.label };
    } else if (module === 'sfx' || /音效|whoosh|woosh|sfx/i.test(item.intent)) {
      if (asset?.type === 'audio') sfx.push({ at: range.start, asset_path: asset.url, volume: 0.5, duration: Math.max(0.4, range.end - range.start), label: asset.label });
    }
  }
  if (replacements.length) steps.push({ module: 'shot_replace', config: { replacements: replacements.slice(0, 4), keep_main_audio: true, crf: 18 } });
  if (brolls.length) steps.push({ module: 'broll_overlay', config: { brolls: brolls.slice(0, 4), crf: 18 } });
  if (pips.length) steps.push({ module: 'pip_overlay', config: { overlays: pips.slice(0, 3), crf: 18 } });
  if (bgm || sfx.length) steps.push({ module: 'audio_mix', config: { ...(bgm ? { bgm } : {}), ...(sfx.length ? { sfx: sfx.slice(0, 6) } : {}), original_volume: 1 } });
  return steps;
}

export async function planReferenceStyle(input: {
  source_video_url: string;
  reference_video_url: string;
  prompt?: string;
  attachments?: ReferenceStyleAttachment[];
}): Promise<ReferenceStyleResult> {
  const [referenceAnalysisBase, captionVisual] = await Promise.all([
    analyzeReferenceVideo(input).catch(() => null),
    analyzeReferenceCaptionVisual(input.reference_video_url).catch(() => null),
  ]);
  const referenceAnalysis = referenceAnalysisBase || captionVisual ? {
    ...(referenceAnalysisBase || {}),
    ...(captionVisual ? { subtitle_visual: captionVisual } : {}),
  } as ReferenceStyleBlueprint['reference_analysis'] : null;
  const [sourceDuration, sourceDimensions] = await Promise.all([
    probeDuration(input.source_video_url).catch(() => null),
    probeDimensions(input.source_video_url).catch(() => null),
  ]);
  const attachments = safeAttachments(input.attachments);
  const materialAnalysis = await analyzeMaterialAttachments(attachments).catch(() => []);
  const sys = `你是短视频后期剪辑风格分析器。目标是尽可能100%还原参考视频的剪辑风格到素材视频。
严格输出 JSON,不要 markdown。字段:
summary:string;
derived_edit_prompt:string(从参考视频反推出的完整剪辑提示词,用户即使没有描述也能把这段 prompt 交给后期剪辑 Agent 执行;必须包含字幕样式、节奏、转场、特效、PIP/B-roll/UI/CTA 时间线、附件素材用途、不可实现缺口;禁止要求用户再描述参考视频);
estimated_fidelity:number(0-1,当前模块可达到的预计还原度);
reference_analysis:object(原样保留输入中的多模态分析摘要,可补充 model);
reference_analysis.subtitle_visual:object(本地视觉分析得到的字幕样式,优先级高于模型猜测;包含 style,position,position_ratio,font_size,font_size_ratio,reference_height,color,highlight_color,stroke_color,stroke_width,font_family_candidates,confidence);
style:{pace,subtitle,visual,transitions,effects,overlays,cta_landing};
style.subtitle 必须包含 style,position,font_family,font_size,color,highlight_color,stroke_color,stroke_width,words_per_page,uppercase;font_size 要按参考字幕占参考视频高度的比例同比例迁移到素材视频,不要机械复制像素;参考字幕是全大写/all caps 时 uppercase=true;style 只能选 plain,highlight,viral_highlight,word_pop_highlight,drop_highlight,karaoke,word_by_word,typewriter,outline_shadow,glitch_text;参考视频是黄字/黑底/白字/绿字等都要按实际识别还原,不要固定绿色。若关键词有轻微下落/弹入(drop)而不是明显放大,用 drop_highlight。
style.ui_overlays 用于参考视频里识别到的 UI/贴纸/警告牌/CTA/手机提示等元素,字段 kind(label|badge|card|sticker),text,icon(warning|danger|fire|phone|cta|check|info),position(top_left|top|top_right|center|bottom_left|bottom|bottom_right),start_ratio,end_ratio,accent_color。
style.cta_landing 用于参考视频最后几秒有独立背景+logo/app logo/品牌尾板/下载口号的 CTA 落地页,字段 present,start_ratio,end_ratio,label,evidence,no_subtitles。只要存在该落地页,字幕必须从 start_ratio 对应时间开始停止。
material_matches:[{role,label,url,type,reason,confidence}],从用户提供素材中选择用途: main,pip,person_cutout,broll,app_ui,cta,bgm,sfx。
edit_timeline:[{time,module,intent,asset_label,config}],把参考视频拆成可执行时间线; module 只能使用 trim,subtitle,effects,transitions,ui_overlay,pip_overlay,broll_overlay,shot_replace,audio_mix,pov_overlay,cta_landing。
如果参考视频最后是 CTA 落地页/end card/logo尾板, edit_timeline 必须标出该尾段,字幕只应该出现在落地页开始之前。
complex_pip_screen_elements:[{classification,confidence,evidence,geometry,timeline,recommended_module}],对倾斜画中画、手机屏幕内嵌、悬浮 UI 卡片输出证据; in_scene_screen 不要直接映射为普通 PIP,要进入 gap_fill_plan。
capability_map:[{feature,module,support}];
gap_fill_plan:[{gap,strategy,expected_gain}].
只规划后期剪辑,不要把 reference_video_url 当成画中画素材。参考视频只用于分析风格。现有模块: subtitle,color,silence_removal,filler_removal,transitions,effects,ui_overlay,pov_overlay,pip_overlay,broll_overlay,shot_replace,audio_mix,volume。`;
  const user = `素材视频:${input.source_video_url}
参考视频:${input.reference_video_url}
用户要求:${input.prompt || '分析参考视频剪辑风格并尽可能百分百仿剪'}
多模态参考视频分析:${referenceAnalysis ? JSON.stringify(referenceAnalysis).slice(0, 6000) : '无;请仅按 URL/用户要求保守规划'}
用户可用附件素材:${attachments.length ? JSON.stringify(attachments).slice(0, 4000) : '无'}
附件素材视觉分类:${materialAnalysis?.length ? JSON.stringify(materialAnalysis).slice(0, 4000) : '无'}

请输出可映射到现有后期模块的风格蓝图;优先使用多模态分析结论;必须给出 edit_timeline;如果有附件,必须做 material_matches 并说明每个素材用途;无法百分百还原的部分必须进入 gap_fill_plan。`;

  let blueprint: ReferenceStyleBlueprint;
  try {
    const raw = await chatCompletion([
      { role: 'system', content: sys },
      { role: 'user', content: user },
    ], STYLE_MODEL, { temperature: 0.15, max_tokens: 1800 });
    blueprint = normalizeBlueprint(extractJson(raw) || {});
  } catch {
    blueprint = normalizeBlueprint({});
  }
  if (referenceAnalysis) {
    blueprint.reference_analysis = { ...referenceAnalysis, ...(blueprint.reference_analysis || {}) };
    applyReferenceSubtitleHints(blueprint, input.prompt);
    applyReferenceSubtitleScale(blueprint, sourceDimensions);
    applyReferenceLandingHints(blueprint);
    const staleGap = blueprint.gap_fill_plan.some((g) => /尚未进行逐帧视觉检测/.test(String(g.gap || g.strategy || '')));
    if (staleGap) {
      blueprint.gap_fill_plan = [
        {
          gap: '已接入关键帧多模态分析,但当前剪辑执行层只能用现有模块近似复杂 UI/贴纸/逐帧动画',
          strategy: '将 VL 识别出的字幕、布局、色彩、节奏、转场映射到 subtitle/color/transitions/effects; 后续补专用 overlay/timeline 模块提升还原度',
          expected_gain: 0.1,
        },
      ];
    }
  }
  applyPromptSubtitleHints(blueprint, input.prompt);
  applyReferenceSubtitleScale(blueprint, sourceDimensions);
  applyPromptLandingHints(blueprint, input.prompt);
  applyLandingSourceDuration(blueprint, sourceDuration);
  if (attachments.length) {
    const existing = blueprint.material_matches || [];
    for (const m of materialAnalysis || []) {
      if (m.url && !existing.some((x) => x.url === m.url && x.role === m.role)) existing.push(m);
    }
    const used = new Set(existing.map((m) => m.url).filter(Boolean));
    for (const role of ['cta', 'bgm'] as const) {
      const asset = chooseAttachment(attachments, role);
      if (asset && !used.has(asset.url)) {
        existing.push({ role, label: asset.label, url: asset.url, type: asset.type, reason: `${role} 自动候选素材`, confidence: 0.55 });
        used.add(asset.url);
      }
    }
    blueprint.material_matches = existing.slice(0, 12);
    if (!blueprint.edit_timeline?.length) fallbackTimeline(blueprint, attachments);
  }
  ensureReferencePipGapIsVisible(blueprint, input.prompt);
  ensureAttachmentTimelineCoverage(blueprint, input.prompt);
  ensureReadableSubtitleStyle(blueprint);
  blueprint.derived_edit_prompt = buildDerivedEditPrompt(blueprint, input);
  const steps = blueprintToSteps(blueprint);
  const pct = Math.round(blueprint.estimated_fidelity * 100);
  return {
    reply: `已从参考视频反推出剪辑 prompt,预计还原度 ${pct}%,确认即按该 prompt 仿剪`,
    blueprint,
    steps,
  };
}
