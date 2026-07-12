export type EditTrackId = 'main' | 'caption' | 'overlay' | 'cta' | 'audio' | 'global';

export interface EditStep {
  module: string;
  config?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface EditTimelineClip {
  id: string;
  stepIndex: number;
  module: string;
  track: EditTrackId;
  label: string;
  enabled: boolean;
  start: number | null;
  end: number | null;
  sourceUrl?: string;
  sourceLabel?: string;
  position?: string;
  volume?: number;
  widthRatio?: number;
  config: Record<string, unknown>;
  stepConfig?: Record<string, unknown>;
  nestedPath?: string;
  lockedReason?: string;
}

export interface EditRevisionInput {
  sourceVideoUrl: string;
  sourceTaskId?: string;
  sourceName?: string;
  previewUrl?: string;
  steps: EditStep[];
}

export interface EditTimelineAsset {
  url: string;
  label: string;
  type: 'image' | 'video' | 'audio';
  role?: string;
}

interface EditTaskLike {
  _id?: string;
  kind?: string;
  mode?: string;
  status?: string;
  outputs?: unknown[];
  edit_steps?: unknown;
  edit_operation?: unknown;
  source_task_id?: unknown;
  name?: unknown;
  prompt?: unknown;
}

const GLOBAL_MODULES = new Set([
  'color',
  'effects',
  'transitions',
  'silence_removal',
  'filler_removal',
  'voice_replace',
  'trim',
]);

const SUBTITLE_BASE_KEYS = new Set([
  'style',
  'font_size',
  'font_size_ratio',
  'font_family',
  'color',
  'highlight_color',
  'words_per_page',
  'max_lines',
  'max_chars_per_line',
  'uppercase',
  'language',
  'whisper_model',
  'caption_bottom_px',
  'hook_font_size',
  'hook_color',
  'hook_top_px',
  'stroke_color',
  'stroke_width',
  'stroke_width_ratio',
  'bg_box',
  'bg_caption_color',
  'position',
  'position_ratio',
  'avoid_regions',
]);

const POV_BASE_KEYS = new Set([
  'source',
  'screen_layout',
  'variant',
  'bbox',
  'font_size_ratio',
  'color',
  'stroke_color',
  'stroke_width_ratio',
  'max_width_ratio',
  'input_artifact_type',
  'output_path',
  'crf',
]);

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value ?? null)) as T;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function asArray(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter((item) => item && typeof item === 'object').map((item) => item as Record<string, unknown>) : [];
}

function asSteps(value: unknown): EditStep[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item) => item && typeof item === 'object' && typeof (item as Record<string, unknown>).module === 'string')
    .map((item) => clone(item as EditStep));
}

function asNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function generatedPovTiming(steps: EditStep[], stepIndex: number): { start: number; end: number } {
  const generator = [...steps.slice(0, stepIndex)].reverse().find((item) => item.module === 'pov_generate');
  const cfg = asRecord(generator?.config);
  const start = asNumber(cfg.start) ?? 0;
  const explicitEnd = asNumber(cfg.end);
  const segmentSeconds = asNumber(cfg.segment_seconds) ?? 3;
  return {
    start,
    end: explicitEnd ?? Number((start + segmentSeconds).toFixed(1)),
  };
}

function compactConfig(config: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(config)) {
    if (value !== undefined) out[key] = value;
  }
  return out;
}

function basename(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  return value.trim().split('/').filter(Boolean).at(-1) || value.trim();
}

function clipId(stepIndex: number, module: string, nestedPath = 'root'): string {
  return `${stepIndex}:${module}:${nestedPath}`;
}

function makeClip(input: Omit<EditTimelineClip, 'enabled'> & { enabled?: boolean }): EditTimelineClip {
  return { enabled: true, ...input };
}

export function editRevisionInputFromTask(task: EditTaskLike): EditRevisionInput | null {
  if (!task || task.kind !== 'video' || task.mode !== 'edit' || task.status !== 'completed') return null;
  const operation = asRecord(task.edit_operation);
  const source = asRecord(operation.source);
  const confirmed = asRecord(operation.confirmed_params);
  const steps = asSteps(task.edit_steps).length ? asSteps(task.edit_steps) : asSteps(confirmed.steps);
  const sourceVideoUrl = typeof source.url === 'string' && source.url ? source.url : '';
  if (!sourceVideoUrl || !steps.length) return null;
  const previewUrl = typeof task.outputs?.[0] === 'string' ? task.outputs[0] : undefined;
  const sourceTaskId = typeof source.task_id === 'string'
    ? source.task_id
    : typeof task.source_task_id === 'string'
      ? task.source_task_id
      : undefined;
  const sourceName = typeof source.name === 'string'
    ? source.name
    : typeof task.name === 'string'
      ? task.name
      : typeof task.prompt === 'string'
        ? task.prompt
        : undefined;
  return { sourceVideoUrl, sourceTaskId, sourceName, previewUrl, steps };
}

function stepConfig(step: EditStep): Record<string, unknown> {
  return clone(asRecord(step.config));
}

export function stepsToTimelineClips(steps: EditStep[] = [], durationHint?: number): EditTimelineClip[] {
  const clips: EditTimelineClip[] = [];
  steps.forEach((step, stepIndex) => {
    const module = String(step.module || '');
    const config = stepConfig(step);

    if (module === 'subtitle') {
      const windows = asArray(config.caption_windows);
      if (!windows.length) {
        clips.push(makeClip({
          id: clipId(stepIndex, module),
          stepIndex,
          module,
          track: 'caption',
          label: '字幕',
          start: 0,
          end: typeof durationHint === 'number' && Number.isFinite(durationHint) ? durationHint : null,
          config,
          stepConfig: config,
          nestedPath: 'root',
        }));
        return;
      }
      windows.forEach((window, windowIndex) => {
        clips.push(makeClip({
          id: clipId(stepIndex, module, `caption_windows.${windowIndex}`),
          stepIndex,
          module,
          track: 'caption',
          label: `字幕 ${windowIndex + 1}`,
          start: asNumber(window.start),
          end: asNumber(window.end),
          config: clone(window),
          stepConfig: config,
          nestedPath: `caption_windows.${windowIndex}`,
        }));
      });
      return;
    }

    if (module === 'pip_overlay') {
      asArray(config.overlays).forEach((overlay, overlayIndex) => {
        const sourceUrl = typeof overlay.video_path === 'string' ? overlay.video_path : undefined;
        clips.push(makeClip({
          id: clipId(stepIndex, module, `overlays.${overlayIndex}`),
          stepIndex,
          module,
          track: 'overlay',
          label: String(overlay.mask_mode || '').includes('person') ? '人像抠图画中画' : '普通画中画',
          start: asNumber(overlay.start),
          end: asNumber(overlay.end),
          sourceUrl,
          sourceLabel: basename(sourceUrl),
          position: typeof overlay.position === 'string' ? overlay.position : undefined,
          volume: asNumber(overlay.volume) ?? undefined,
          widthRatio: asNumber(overlay.width_ratio) ?? undefined,
          config: clone(overlay),
          stepConfig: config,
          nestedPath: `overlays.${overlayIndex}`,
        }));
      });
      return;
    }

    if (module === 'broll_overlay') {
      asArray(config.brolls).forEach((broll, brollIndex) => {
        const sourceUrl = typeof broll.asset_path === 'string' ? broll.asset_path : undefined;
        clips.push(makeClip({
          id: clipId(stepIndex, module, `brolls.${brollIndex}`),
          stepIndex,
          module,
          track: 'overlay',
          label: String(broll.mode || '') === 'pip' ? 'B-roll 小窗' : 'B-roll 全屏',
          start: asNumber(broll.start),
          end: asNumber(broll.end),
          sourceUrl,
          sourceLabel: typeof broll.label === 'string' ? broll.label : basename(sourceUrl),
          position: typeof broll.position === 'string' ? broll.position : undefined,
          volume: asNumber(broll.volume) ?? undefined,
          widthRatio: asNumber(broll.width_ratio) ?? undefined,
          config: clone(broll),
          stepConfig: config,
          nestedPath: `brolls.${brollIndex}`,
        }));
      });
      return;
    }

    if (module === 'pov_overlay') {
      const povs = asArray(config.povs);
      if (!povs.length && config.source === 'generated') {
        const timing = generatedPovTiming(steps, stepIndex);
        clips.push(makeClip({
          id: clipId(stepIndex, module, 'generated'),
          stepIndex,
          module,
          track: 'overlay',
          label: 'POV 自动生成',
          start: timing.start,
          end: timing.end,
          position: typeof config.position === 'string' ? config.position : undefined,
          config: clone(config),
          stepConfig: config,
          nestedPath: 'generated',
        }));
        return;
      }
      if (!povs.length && typeof config.text === 'string') {
        povs.push({
          text: config.text,
          start: asNumber(config.start) ?? 0,
          end: asNumber(config.end),
          position: typeof config.position === 'string' ? config.position : 'auto',
          stickers: Array.isArray(config.stickers) ? config.stickers : [],
        });
      }
      povs.forEach((pov, povIndex) => {
        clips.push(makeClip({
          id: clipId(stepIndex, module, `povs.${povIndex}`),
          stepIndex,
          module,
          track: 'overlay',
          label: `POV ${String(pov.text || '').slice(0, 18) || povIndex + 1}`,
          start: asNumber(pov.start),
          end: asNumber(pov.end),
          position: typeof pov.position === 'string' ? pov.position : undefined,
          config: clone(pov),
          stepConfig: config,
          nestedPath: `povs.${povIndex}`,
        }));
      });
      return;
    }

    if (module === 'sticker_overlay') {
      asArray(config.stickers).forEach((sticker, stickerIndex) => {
        const sourceUrl = typeof sticker.asset_path === 'string' ? sticker.asset_path : undefined;
        clips.push(makeClip({
          id: clipId(stepIndex, module, `stickers.${stickerIndex}`),
          stepIndex,
          module,
          track: 'overlay',
          label: String(sticker.label || `贴纸 ${stickerIndex + 1}`),
          start: asNumber(sticker.start),
          end: asNumber(sticker.end),
          sourceUrl,
          sourceLabel: basename(sourceUrl),
          position: typeof sticker.grid_position === 'string' ? sticker.grid_position : undefined,
          widthRatio: asNumber(sticker.width_ratio) ?? undefined,
          config: clone(sticker),
          stepConfig: config,
          nestedPath: `stickers.${stickerIndex}`,
        }));
      });
      return;
    }

    if (module === 'audio_mix') {
      const bgm = asRecord(config.bgm);
      if (Object.keys(bgm).length) {
        const sourceUrl = typeof bgm.asset_path === 'string' ? bgm.asset_path : undefined;
        clips.push(makeClip({
          id: clipId(stepIndex, module, 'bgm'),
          stepIndex,
          module,
          track: 'audio',
          label: 'BGM',
          start: asNumber(bgm.start) ?? 0,
          end: asNumber(bgm.end),
          sourceUrl,
          sourceLabel: typeof bgm.label === 'string' ? bgm.label : basename(sourceUrl),
          volume: asNumber(bgm.volume) ?? undefined,
          config: clone(bgm),
          stepConfig: config,
          nestedPath: 'bgm',
        }));
      }
      asArray(config.sfx).forEach((cue, cueIndex) => {
        const sourceUrl = typeof cue.asset_path === 'string' ? cue.asset_path : undefined;
        const start = asNumber(cue.at) ?? 0;
        const duration = asNumber(cue.duration);
        clips.push(makeClip({
          id: clipId(stepIndex, module, `sfx.${cueIndex}`),
          stepIndex,
          module,
          track: 'audio',
          label: String(cue.name || cue.label || `音效 ${cueIndex + 1}`),
          start,
          end: duration === null ? null : start + duration,
          sourceUrl,
          sourceLabel: typeof cue.label === 'string' ? cue.label : basename(sourceUrl),
          volume: asNumber(cue.volume) ?? undefined,
          config: clone(cue),
          stepConfig: config,
          nestedPath: `sfx.${cueIndex}`,
        }));
      });
      return;
    }

    if (module === 'cta_overlay' || module === 'cat_overlay') {
      const tail = asRecord(config.tail_replace);
      if (Object.keys(tail).length) {
        const sourceUrl = typeof tail.asset_path === 'string' ? tail.asset_path : undefined;
        clips.push(makeClip({
          id: clipId(stepIndex, module, 'tail_replace'),
          stepIndex,
          module,
          track: 'cta',
          label: String(tail.mode || '') === 'append' ? '结尾拼落地页' : '替换结尾落地页',
          start: null,
          end: asNumber(tail.duration_s),
          sourceUrl,
          sourceLabel: basename(sourceUrl),
          config: clone(tail),
          stepConfig: config,
          nestedPath: 'tail_replace',
        }));
      }
      asArray(config.triggers).forEach((trigger, triggerIndex) => {
        asArray(trigger.time_ranges).forEach((range, rangeIndex) => {
          const sourceUrl = typeof trigger.asset_path === 'string' ? trigger.asset_path : undefined;
          clips.push(makeClip({
            id: clipId(stepIndex, module, `triggers.${triggerIndex}.time_ranges.${rangeIndex}`),
            stepIndex,
            module,
            track: 'cta',
            label: `CTA 叠加 ${triggerIndex + 1}`,
            start: asNumber(range.start),
            end: asNumber(range.end),
            sourceUrl,
            sourceLabel: basename(sourceUrl),
            position: typeof trigger.position === 'string' ? trigger.position : undefined,
            widthRatio: asNumber(trigger.width_ratio) ?? undefined,
            config: { ...clone(trigger), time_range: clone(range) },
            stepConfig: config,
            nestedPath: `triggers.${triggerIndex}.time_ranges.${rangeIndex}`,
          }));
        });
      });
      return;
    }

    clips.push(makeClip({
      id: clipId(stepIndex, module || 'step'),
      stepIndex,
      module,
      track: GLOBAL_MODULES.has(module) ? 'global' : 'global',
      label: module || '未知模块',
      start: null,
      end: null,
      config,
      stepConfig: config,
      nestedPath: 'root',
      lockedReason: '全局模块暂不映射为时间片段，可启用/禁用或删除。',
    }));
  });
  return clips;
}

function groupByStep(clips: EditTimelineClip[]): Map<number, EditTimelineClip[]> {
  const groups = new Map<number, EditTimelineClip[]>();
  for (const clip of clips) {
    if (!clip.enabled) continue;
    const list = groups.get(clip.stepIndex) || [];
    list.push(clip);
    groups.set(clip.stepIndex, list);
  }
  return groups;
}

function withCommonClipFields(item: Record<string, unknown>, clip: EditTimelineClip, sourceKey: 'video_path' | 'asset_path' | null): Record<string, unknown> {
  const out = { ...item };
  if (clip.start !== null) {
    if ('at' in out && !('start' in out)) out.at = clip.start;
    else out.start = clip.start;
  }
  if (clip.end !== null) {
    if ('duration' in out && typeof out.at === 'number') out.duration = Math.max(0.01, clip.end - Number(out.at));
    else out.end = clip.end;
  }
  if (sourceKey && clip.sourceUrl) out[sourceKey] = clip.sourceUrl;
  if (clip.position) out.position = clip.position;
  if (typeof clip.volume === 'number') out.volume = clip.volume;
  if (typeof clip.widthRatio === 'number') out.width_ratio = clip.widthRatio;
  return compactConfig(out);
}

export function timelineClipsToSteps(clips: EditTimelineClip[]): EditStep[] {
  const steps: EditStep[] = [];
  const groups = groupByStep(clips);
  const sortedGroups = [...groups.entries()].sort(([a], [b]) => a - b);

  for (const [, group] of sortedGroups) {
    const first = group[0];
    if (!first) continue;
    const module = first.module;

    if (module === 'subtitle') {
      if (group.every((clip) => clip.start !== null && clip.end !== null)) {
        const base = {
          ...withoutKeys(baseConfigForStep(clips, first.stepIndex, module), ['caption_windows']),
          ...subtitleBaseOverrides(group),
        };
        steps.push({
          module,
          config: {
            ...base,
            caption_windows: group.map((clip) => ({ start: clip.start ?? 0, end: clip.end ?? clip.start ?? 0 })),
          },
        });
      } else {
        steps.push({ module, config: clone(first.config) });
      }
      continue;
    }

    if (module === 'pip_overlay') {
      const base = baseConfigForStep(clips, first.stepIndex, module);
      steps.push({
        module,
        config: {
          ...withoutKeys(base, ['overlays']),
          overlays: group.map((clip) => withCommonClipFields(clip.config, clip, 'video_path')),
        },
      });
      continue;
    }

    if (module === 'broll_overlay') {
      const base = baseConfigForStep(clips, first.stepIndex, module);
      steps.push({
        module,
        config: {
          ...withoutKeys(base, ['brolls']),
          brolls: group.map((clip) => withCommonClipFields(clip.config, clip, 'asset_path')),
        },
      });
      continue;
    }

    if (module === 'pov_overlay') {
      const base = baseConfigForStep(clips, first.stepIndex, module);
      const baseWithOverrides = {
        ...base,
        ...povBaseOverrides(group),
      };
      if (base.source === 'generated' || group.some((clip) => clip.nestedPath === 'generated')) {
        steps.push({
          module,
          config: withoutKeys(baseWithOverrides, ['povs', 'text', 'start', 'end', 'position', 'stickers']),
        });
        continue;
      }
      steps.push({
        module,
        config: {
          ...withoutKeys(baseWithOverrides, ['povs']),
          povs: group.map((clip) => withCommonClipFields(clip.config, clip, null)),
        },
      });
      continue;
    }

    if (module === 'audio_mix') {
      const base = baseConfigForStep(clips, first.stepIndex, module);
      const bgmClip = group.find((clip) => clip.nestedPath === 'bgm');
      const sfxClips = group.filter((clip) => clip.nestedPath?.startsWith('sfx.'));
      const config = withoutKeys(base, ['bgm', 'sfx']);
      if (bgmClip) config.bgm = withCommonClipFields(bgmClip.config, bgmClip, 'asset_path');
      if (sfxClips.length) {
        config.sfx = sfxClips.map((clip) => withCommonClipFields(clip.config, clip, 'asset_path'));
      }
      steps.push({ module, config });
      continue;
    }

    if (module === 'sticker_overlay') {
      const base = baseConfigForStep(clips, first.stepIndex, module);
      steps.push({
        module,
        config: {
          ...withoutKeys(base, ['stickers']),
          stickers: group.map((clip) => {
            const sticker = withCommonClipFields(clip.config, clip, 'asset_path');
            if (clip.position) {
              sticker.grid_position = clip.position;
              delete sticker.position;
            }
            return sticker;
          }),
        },
      });
      continue;
    }

    if (module === 'cta_overlay' || module === 'cat_overlay') {
      const base = baseConfigForStep(clips, first.stepIndex, module);
      const config = withoutKeys(base, ['tail_replace', 'triggers']);
      const tailClip = group.find((clip) => clip.nestedPath === 'tail_replace');
      if (tailClip) {
        const tail = { ...tailClip.config };
        if (tailClip.sourceUrl) tail.asset_path = tailClip.sourceUrl;
        if (tailClip.end !== null) tail.duration_s = tailClip.end;
        config.tail_replace = compactConfig(tail);
      }
      const triggerClips = group.filter((clip) => clip.nestedPath?.startsWith('triggers.'));
      if (triggerClips.length) {
        config.triggers = triggerClips.map((clip) => {
          const trigger = withoutKeys(clip.config, ['time_range']);
          if (clip.sourceUrl) trigger.asset_path = clip.sourceUrl;
          if (clip.position) trigger.position = clip.position;
          if (typeof clip.widthRatio === 'number') trigger.width_ratio = clip.widthRatio;
          trigger.time_ranges = [{ start: clip.start ?? 0, end: clip.end ?? clip.start ?? 0 }];
          return compactConfig(trigger);
        });
      }
      steps.push({ module, config });
      continue;
    }

    steps.push({ module, config: clone(first.config) });
  }

  return steps;
}

function withoutKeys(config: Record<string, unknown>, keys: string[]): Record<string, unknown> {
  const out = { ...config };
  for (const key of keys) delete out[key];
  return out;
}

function baseConfigForStep(clips: EditTimelineClip[], stepIndex: number, module: string): Record<string, unknown> {
  const withStepConfig = clips.find((clip) => clip.stepIndex === stepIndex && clip.module === module && clip.stepConfig);
  if (withStepConfig?.stepConfig) return clone(withStepConfig.stepConfig);
  const root = clips.find((clip) => clip.stepIndex === stepIndex && clip.module === module && clip.nestedPath === 'root');
  if (root) return clone(root.config);
  const allForStep = clips.filter((clip) => clip.stepIndex === stepIndex && clip.module === module);
  if (!allForStep.length) return {};
  return deriveBaseConfig(module, allForStep);
}

function subtitleBaseOverrides(clips: EditTimelineClip[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const clip of clips) {
    for (const [key, value] of Object.entries(clip.config)) {
      if (SUBTITLE_BASE_KEYS.has(key)) out[key] = clone(value);
    }
  }
  return compactConfig(out);
}

function povBaseOverrides(clips: EditTimelineClip[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const clip of clips) {
    for (const [key, value] of Object.entries(clip.config)) {
      if (POV_BASE_KEYS.has(key)) out[key] = clone(value);
    }
  }
  return compactConfig(out);
}

function deriveBaseConfig(module: string, clips: EditTimelineClip[]): Record<string, unknown> {
  const configs = clips.map((clip) => clip.config);
  if (module === 'pip_overlay') return { overlays: configs };
  if (module === 'broll_overlay') return { brolls: configs };
  if (module === 'pov_overlay') return { povs: configs };
  if (module === 'sticker_overlay') return { stickers: configs };
  if (module === 'audio_mix') {
    const bgm = clips.find((clip) => clip.nestedPath === 'bgm')?.config;
    const sfx = clips.filter((clip) => clip.nestedPath?.startsWith('sfx.')).map((clip) => clip.config);
    return compactConfig({ bgm, sfx });
  }
  return configs[0] || {};
}

export function createDefaultTimelineClip(module: string, stepIndex = Date.now()): EditTimelineClip {
  if (module === 'subtitle') {
    return makeClip({
      id: clipId(stepIndex, module),
      stepIndex,
      module,
      track: 'caption',
      label: '字幕',
      start: null,
      end: null,
      config: {},
      nestedPath: 'root',
    });
  }
  if (module === 'pip_overlay') {
    const overlay = { video_path: '', start: 5, end: 11, position: 'top_right', width_ratio: 0.33, volume: 0, mask_mode: 'rect' };
    return makeClip({
      id: clipId(stepIndex, module, 'overlays.0'),
      stepIndex,
      module,
      track: 'overlay',
      label: '普通画中画',
      start: 5,
      end: 11,
      sourceUrl: '',
      sourceLabel: '',
      position: 'top_right',
      volume: 0,
      widthRatio: 0.33,
      config: overlay,
      nestedPath: 'overlays.0',
    });
  }
  if (module === 'person_cutout_pip') {
    const overlay = { video_path: '', start: 5, end: 11, position: 'bottom_left', width_ratio: 0.62, volume: 0, mask_mode: 'person_cutout', person_matting: true, matting_crop_bottom_ratio: 0.22 };
    return makeClip({
      id: clipId(stepIndex, 'pip_overlay', 'overlays.0'),
      stepIndex,
      module: 'pip_overlay',
      track: 'overlay',
      label: '人像抠图画中画',
      start: 5,
      end: 11,
      sourceUrl: '',
      sourceLabel: '',
      position: 'bottom_left',
      volume: 0,
      widthRatio: 0.62,
      config: overlay,
      nestedPath: 'overlays.0',
    });
  }
  if (module === 'pov_overlay') {
    const pov = { text: 'POV: ', start: 0, end: 3, position: 'top', stickers: [] };
    return makeClip({
      id: clipId(stepIndex, module, 'povs.0'),
      stepIndex,
      module,
      track: 'overlay',
      label: 'POV',
      start: 0,
      end: 3,
      position: 'top',
      config: pov,
      stepConfig: { source: 'config', variant: 'bubble', crf: 18, povs: [pov] },
      nestedPath: 'povs.0',
    });
  }
  if (module === 'audio_mix') {
    const bgm = { asset_path: '', start: 0, end: null, volume: 0.16, loop: true, duck_against_original: true };
    return makeClip({
      id: clipId(stepIndex, module, 'bgm'),
      stepIndex,
      module,
      track: 'audio',
      label: 'BGM',
      start: 0,
      end: null,
      sourceUrl: '',
      sourceLabel: '',
      volume: 0.16,
      config: bgm,
      nestedPath: 'bgm',
    });
  }
  const tail = { asset_path: '', duration_s: 3, mode: 'append' };
  return makeClip({
    id: clipId(stepIndex, 'cta_overlay', 'tail_replace'),
    stepIndex,
    module: 'cta_overlay',
    track: 'cta',
    label: '结尾拼落地页',
    start: null,
    end: 3,
    sourceUrl: '',
    sourceLabel: '',
    config: tail,
    nestedPath: 'tail_replace',
  });
}

export function createTimelineClipFromAsset(asset: EditTimelineAsset, track: EditTrackId, stepIndex = Date.now(), start = 0): EditTimelineClip {
  const safeStart = Math.max(0, Number(start.toFixed(1)));
  if (track === 'caption') {
    return {
      ...createDefaultTimelineClip('subtitle', stepIndex),
      start: safeStart,
      end: Number((safeStart + 6).toFixed(1)),
    };
  }
  if (track === 'audio' || asset.type === 'audio') {
    const bgm = {
      asset_path: asset.url,
      start: safeStart,
      end: null,
      volume: 0.16,
      loop: true,
      duck_against_original: true,
      label: asset.label,
    };
    return makeClip({
      id: clipId(stepIndex, 'audio_mix', 'bgm'),
      stepIndex,
      module: 'audio_mix',
      track: 'audio',
      label: asset.label || 'BGM',
      start: safeStart,
      end: null,
      sourceUrl: asset.url,
      sourceLabel: asset.label,
      volume: 0.16,
      config: bgm,
      nestedPath: 'bgm',
    });
  }
  if (track === 'cta') {
    const trigger = {
      asset_path: asset.url,
      asset_type: asset.type === 'video' ? 'video' : 'image',
      position: 'bottom_right',
      width_ratio: 0.36,
      time_range: { start: safeStart, end: Number((safeStart + 4).toFixed(1)) },
    };
    return makeClip({
      id: clipId(stepIndex, 'cta_overlay', `triggers.${stepIndex}.time_ranges.0`),
      stepIndex,
      module: 'cta_overlay',
      track: 'cta',
      label: `CTA ${asset.label}`,
      start: safeStart,
      end: Number((safeStart + 4).toFixed(1)),
      sourceUrl: asset.url,
      sourceLabel: asset.label,
      position: 'bottom_right',
      widthRatio: 0.36,
      config: trigger,
      nestedPath: `triggers.${stepIndex}.time_ranges.0`,
    });
  }
  if (asset.type === 'image') {
    const sticker = {
      asset_path: asset.url,
      start: safeStart,
      end: Number((safeStart + 4).toFixed(1)),
      grid_position: 'top_right',
      width_ratio: 0.33,
      height_ratio: 0.33,
      opacity: 1,
      label: asset.label,
    };
    return makeClip({
      id: clipId(stepIndex, 'sticker_overlay', 'stickers.0'),
      stepIndex,
      module: 'sticker_overlay',
      track: 'overlay',
      label: asset.label || '图片贴纸',
      start: safeStart,
      end: Number((safeStart + 4).toFixed(1)),
      sourceUrl: asset.url,
      sourceLabel: asset.label,
      position: 'top_right',
      widthRatio: 0.33,
      config: sticker,
      nestedPath: 'stickers.0',
    });
  }
  const overlay = {
    video_path: asset.url,
    start: safeStart,
    end: Number((safeStart + 6).toFixed(1)),
    position: 'top_right',
    width_ratio: 0.33,
    volume: 0,
    mask_mode: 'rect',
  };
  return makeClip({
    id: clipId(stepIndex, 'pip_overlay', 'overlays.0'),
    stepIndex,
    module: 'pip_overlay',
    track: 'overlay',
    label: asset.label || '普通画中画',
    start: safeStart,
    end: Number((safeStart + 6).toFixed(1)),
    sourceUrl: asset.url,
    sourceLabel: asset.label,
    position: 'top_right',
    volume: 0,
    widthRatio: 0.33,
    config: overlay,
    nestedPath: 'overlays.0',
  });
}
