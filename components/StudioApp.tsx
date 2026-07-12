'use client';

import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import EditPanel from '@/components/EditPanel';
import EditTimelineWorkbench from '@/components/EditTimelineWorkbench';
import type { EditTimelineAssetOption } from '@/components/EditTimelineClipInspector';
import ErrorBoundary from '@/components/ErrorBoundary';
import { taskCostCNY, fmtCNY, type PricingMap } from '@/lib/studio/pricing';
import { withMultiFaceBinding } from '@/lib/studio/multiface';
import { uploadVideoForEdit } from '@/lib/studio/edit-upload';
import { editRevisionInputFromTask, type EditRevisionInput, type EditStep, type EditTimelineClip } from '@/lib/studio/edit-timeline';

/* ============ 类型 ============ */
type Kind = 'image' | 'video';
type UiMode = 'form' | 'agent';
type RefKind = 'image' | 'video' | 'audio';
type RightTab = 'assets' | 'history' | 'edits';

interface Caps { admin: boolean; generate: boolean; video: boolean; seeAll: boolean; dispatch: boolean }
interface Ref { type: RefKind; url: string; label: string; realperson_id?: string; uploading?: boolean }
interface Task {
  _id: string; kind: Kind; mode: string; model: string; prompt: string;
  status: string; progress: number; outputs: string[]; error?: string;
  params?: { ratio?: string; duration?: number; resolution?: string; size?: string; n?: number }; batch_id?: string;
  created_at?: string; name?: string; source_task_id?: string; edit_steps?: { module?: string; config?: Record<string, unknown>; [key: string]: unknown }[]; edit_operation?: any;
  usage?: { total_tokens?: number };
}
interface Asset { _id: string; kind: 'image' | 'video' | 'audio' | 'person'; name: string; url: string; default_prompt: string; tags: string[]; realperson_id?: string }
interface RealPerson { _id: string; name: string; photo_urls: string[]; status: 'submitted' | 'pending_review' | 'approved' | 'rejected'; volcano_asset_id?: string | null }
interface AgentPlan { kind: Kind | 'edit'; mode?: string; model?: string; prompt?: string; ratio?: string; duration?: number; resolution?: string; size?: string; source_id?: string; steps?: { module: string; config?: Record<string, unknown> }[]; reference_style?: any; reference_image_style?: any }
interface AgentMsg { role: 'user' | 'assistant'; content: string; plan?: AgentPlan | null; resultTaskId?: string }
type SubtitleVisual = {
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
};

const GENERAL_EDIT_ACTIONS = [
  ['trim', '✂️', '掐头去尾/只要某段', '把视频掐头去尾，只保留5到12秒的视频'],
  ['subtitle', '🔤', '加字幕 highlight 描边', '加英文口播字幕，白字粗体黑描边，关键词绿色高亮；默认放在屏幕五分之四位置，字号按视频高度5%动态计算，使用系统默认无衬线粗体'],
  ['pov', '💬', 'POV 钩子', '给视频开头加一个POV第一人称钩子文案，默认持续前3秒；文案要根据视频内容生成，风格要像短视频爆款开头'],
  ['sticker', '🏷️', '加警告/惊恐贴纸', '用我上传的贴纸图片素材加一个警告/惊恐贴纸；默认放在九宫格右上角，宽高各占屏幕三分之一，默认从第0秒到第3秒；如果我说左上、居中、右下等位置，就按对应九宫格位置放'],
  ['plain_pip', '🖼️', '普通画中画', '用我上传的视频素材做普通画中画，不做人像抠图；默认放在右上角，比例0.33，从第5秒到第11秒，贴边不要留距离'],
  ['pip', '🖼️', '人像抠图画中画', '用附件做人像抠图，按照参考模板做爆款网感人像画中画，人物用0.62参考比例约占屏幕一半，贴边不要留距离，默认放在左下角，不要居中，默认从第5秒到第11秒，字幕在贴片期间上移避让，贴片结束后回到底部'],
  ['voice_replace', '🗣️', '声音替换', '把视频口播里的 NewsBreak 换成 Local All，并只替换这个词对应的声音片段， voice_id:JBFqnCBsd6RMkjVDRZzb'],
  ['lip_sync', '👄', '唇形矫正', '对换声后的真人口播片段做唇形矫正，让嘴型尽量对齐新的音频；当前能力需要有效 FAL_KEY，且唇形矫正还没有接成标准网页剪辑模块，请提示我需要先启用 video_agent lip_sync 模块'],
  ['cta', '📄', '结尾拼落地页', '把我上传的落地页素材拼到结尾作为CTA落地页，落地页开始后不要再显示字幕'],
  ['cta_replace', '📄', '替换结尾落地页', '用我上传的落地页素材替换结尾3秒作为CTA落地页，3秒是默认值，可以改成我指定的秒数，落地页部分不加字幕'],
] as const;

const VISUAL_EFFECT_ACTIONS = [
  ['flash', '闪白', '在第2秒加画面转场效果：闪白 flash，持续0.45秒'],
  ['shake', '抖动', '在第3秒加画面转场效果：抖动 shake，持续0.45秒'],
  ['zoom_punch', '猛推放大', '在第4秒加画面转场效果：猛推放大 zoom_punch，持续0.45秒'],
  ['zoom', '缩放', '在第5秒加画面转场效果：缩放 zoom，持续0.45秒'],
  ['flicker', '闪烁', '在第6秒加画面转场效果：闪烁 flicker，持续0.45秒'],
  ['blur_pulse', '模糊脉冲', '在第7秒加画面转场效果：模糊脉冲 blur_pulse，持续0.45秒'],
  ['vignette_pulse', '暗角脉冲', '在第8秒加画面转场效果：暗角脉冲 vignette_pulse，持续0.45秒'],
  ['chroma_glitch', '色差故障', '在第9秒加画面转场效果：色差故障 chroma_glitch，持续0.45秒'],
  ['crt_scanline', 'CRT扫描线', '在第10秒加画面转场效果：CRT扫描线 crt_scanline，持续0.45秒'],
  ['glitch', '故障', '在第11秒加画面转场效果：故障 glitch，持续0.45秒'],
  ['film_grain', '胶片颗粒', '在第12秒加画面转场效果：胶片颗粒 film_grain，持续0.45秒'],
] as const;

const BUILTIN_SFX_ACTIONS = [
  ['ding', 'Ding', '在第2秒加内置转场音效：ding，同时做轻微闪白转场'],
  ['woosh', 'Woosh', '在第3秒加内置转场音效：woosh，同时做轻微闪白转场'],
  ['swish', 'Swish', '在第4秒加内置转场音效：swish，同时做轻微闪白转场'],
  ['swish_swish', 'Swish Swish', '在第5秒加内置转场音效：swish_swish，同时做轻微闪白转场'],
  ['dagger', 'Dagger', '在第6秒加内置转场音效：dagger，同时做轻微闪白转场'],
  ['slash', 'Slash', '在第7秒加内置转场音效：slash，同时做轻微闪白转场'],
] as const;

const AUDIO_MATERIAL_ACTIONS = [
  ['bgm', '🎵', '上传BGM/背景音乐', '用我上传的音频素材做BGM，保留原声但压低到18%，BGM音量0.75；如果还没上传音频素材，请提示我先上传音乐素材'],
  ['voice_material', '🎙️', '上传配音/旁白素材', '用我上传的音频素材做配音/旁白混入，不循环，从0秒开始，压低原声到18%；如果还没上传音频素材，请提示我先上传音乐素材'],
  ['sfx_material', '🔊', '上传独立音效', '用我上传的音频素材做独立音效文件，在第2秒叠加，音量0.65；如果还没上传音频素材，请提示我先上传音效素材'],
] as const;

function editModuleLabel(name: string): string {
  const labels: Record<string, string> = {
    trim: '裁剪片段',
    subtitle: '字幕',
    effects: '特效',
    stickers: '贴纸',
    pip: '画中画',
    pip_overlay: '人像/画中画',
    pov_overlay: 'POV叠加',
    broll_overlay: 'B-roll叠加',
    ui_overlay: 'UI/贴纸时间线',
    shot_replace: '镜头替换',
    audio: '音频/BGM',
    audio_mix: '音频/BGM',
    transitions: '转场',
    cta: '结尾落地页',
    cta_replace: '替换结尾落地页',
    cta_overlay: 'CTA落地页',
    color: '调色',
    speed: '变速',
    crop: '裁切',
  };
  return labels[name] || name;
}

function summarizeEditConfig(config?: Record<string, unknown>): string {
  if (!config) return '';
  const parts: string[] = [];
  const push = (label: string, value: unknown) => {
    if (value === undefined || value === null || value === '') return;
    parts.push(`${label}:${String(value).slice(0, 48)}`);
  };
  push('开始', config.start ?? config.start_time ?? config.from);
  push('结束', config.end ?? config.end_time ?? config.to);
  push('时间', config.time ?? config.at ?? config.timestamp);
  push('样式', config.style ?? config.effect ?? config.preset);
  push('文字', config.text ?? config.caption ?? config.title);
  push('位置', config.position ?? config.placement);
  push('音量', config.volume ?? config.original_volume);
  push('素材', config.url ?? config.asset_url ?? config.bgm_url ?? config.image_url ?? config.video_url ?? config.video_path);
  if (config.chroma_key) push('抠像', 'green-screen');
  if (config.person_matting) push('人像抠图', 'on');
  push('宽度比例', config.width_ratio);
  push('边距', config.margin);
  const overlays = Array.isArray(config.overlays) ? config.overlays as Record<string, unknown>[] : [];
  if (overlays.length) {
    const first = overlays[0];
    push('人像抠图', first.person_matting ? 'on' : undefined);
    push('位置', first.position);
    push('宽度比例', first.width_ratio);
    push('边距', first.margin);
    push('素材', first.video_path);
  }
  const brolls = Array.isArray(config.brolls) ? config.brolls as Record<string, unknown>[] : [];
  if (brolls.length) {
    const first = brolls[0];
    push('B-roll', first.label ?? first.asset_path);
    push('开始', first.start);
    push('结束', first.end);
    push('模式', first.mode);
  }
  const replacements = Array.isArray(config.replacements) ? config.replacements as Record<string, unknown>[] : [];
  if (replacements.length) {
    const first = replacements[0];
    push('替换素材', first.asset_path);
    push('开始', first.start);
    push('结束', first.end);
  }
  const bgm = config.bgm && typeof config.bgm === 'object' ? config.bgm as Record<string, unknown> : null;
  if (bgm) {
    push('BGM素材', bgm.asset_path ?? bgm.url ?? bgm.name);
    push('BGM音量', bgm.volume);
    push('原声音量', config.original_volume);
  }
  if (!parts.length) {
    const entries = Object.entries(config)
      .filter(([, v]) => v !== undefined && v !== null && v !== '')
      .slice(0, 4)
      .map(([k, v]) => `${k}:${typeof v === 'object' ? JSON.stringify(v).slice(0, 48) : String(v).slice(0, 48)}`);
    parts.push(...entries);
  }
  return parts.join(' · ');
}

function fmtPct(v: unknown): string {
  const n = Number(v);
  if (!Number.isFinite(n)) return '未知';
  return `${Math.round(n * 100)}%`;
}

function fmtRatio(v: unknown): string {
  const n = Number(v);
  if (!Number.isFinite(n)) return '';
  return `${n.toFixed(3)}屏高`;
}

function evidenceList(v: unknown): string[] {
  if (Array.isArray(v)) return v.map((x) => String(x).trim()).filter(Boolean);
  if (typeof v === 'string' && v.trim()) return [v.trim()];
  return [];
}

function ColorChip({ label, value }: { label: string; value?: string | null }) {
  const text = value ? String(value) : '未识别';
  return (
    <span className="kv" title={`${label}:${text}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
      {value && <i aria-hidden="true" style={{ width: 10, height: 10, borderRadius: 3, background: text, border: '1px solid #d9dbe5', boxShadow: 'inset 0 0 0 1px rgba(255,255,255,.45)' }} />}
      {label} <b>{text}</b>
    </span>
  );
}

function SubtitleVisualCard({ visual }: { visual?: SubtitleVisual | null }) {
  if (!visual || typeof visual !== 'object') return null;
  const fonts = Array.isArray(visual.font_family_candidates) ? visual.font_family_candidates.filter(Boolean).slice(0, 2) : [];
  const pos = [visual.position, fmtRatio(visual.position_ratio)].filter(Boolean).join(' · ');
  const refSize = visual.reference_width && visual.reference_height ? `${visual.reference_width}x${visual.reference_height}` : '';
  const targetSize = visual.target_width && visual.target_height ? `${visual.target_width}x${visual.target_height}` : '';
  return (
    <div style={{ border: '1px solid #dcf5df', background: '#fbfffb', borderRadius: 7, padding: 7, display: 'grid', gap: 6 }}>
      <div style={{ fontSize: 11.5, color: '#11883a', fontWeight: 700 }}>字幕视觉识别 · 本地分析</div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
        <span className="kv">样式 <b>{visual.style || '未识别'}</b></span>
        <span className="kv">字号 <b>{visual.font_size ? `${visual.font_size}px` : '未识别'}</b></span>
        {visual.scaled_font_size && <span className="kv">目标字号 <b>{visual.scaled_font_size}px</b></span>}
        {visual.font_size_ratio && <span className="kv">字号比例 <b>{fmtRatio(visual.font_size_ratio)}</b></span>}
        {refSize && <span className="kv">参考分辨率 <b>{refSize}</b></span>}
        {targetSize && <span className="kv">主视频分辨率 <b>{targetSize}</b></span>}
        {visual.font_scale_factor && <span className="kv">缩放 <b>{visual.font_scale_factor.toFixed(2)}x</b></span>}
        <span className="kv">位置 <b>{pos || '未识别'}</b></span>
        <span className="kv">置信度 <b>{fmtPct(visual.confidence)}</b></span>
        <ColorChip label="文字" value={visual.color} />
        <ColorChip label="高亮" value={visual.highlight_color} />
        <ColorChip label="描边" value={visual.stroke_color} />
        <span className="kv">描边宽 <b>{visual.stroke_width === undefined ? '未识别' : `${visual.stroke_width}px`}</b></span>
      </div>
      {fonts.length > 0 && (
        <div style={{ display: 'grid', gap: 3 }}>
          <div style={{ fontSize: 10.5, color: '#11883a', fontWeight: 700 }}>字体候选</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
            {fonts.map((font, k) => <span key={k} className="kv" title={font}>{font.slice(0, 54)}</span>)}
          </div>
        </div>
      )}
    </div>
  );
}

function ReferenceImageStyleCard({ style }: { style?: any }) {
  if (!style || typeof style !== 'object') return null;
  const actions = Array.isArray(style.action_results) ? style.action_results : [];
  const missing = Array.isArray(style.missing_inputs) ? style.missing_inputs : [];
  return (
    <div style={{ border: '1px solid #dcf5df', background: '#fbfffb', borderRadius: 8, padding: 9, marginBottom: 8, display: 'grid', gap: 7 }}>
      <div style={{ fontSize: 12, fontWeight: 750, color: '#11883a' }}>🖼️ 参考图片参数识别</div>
      <div style={{ fontSize: 12, color: '#3b3d46', lineHeight: 1.45 }}>{String(style.summary || '').slice(0, 240)}</div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
        {style.reference_image?.width && style.reference_image?.height && <span className="kv">参考尺寸 <b>{style.reference_image.width}x{style.reference_image.height}</b></span>}
        {(style.selected_action_ids || []).slice(0, 8).map((x: any, k: number) => <span key={k} className="kv">动作 <b>{String(x)}</b></span>)}
      </div>
      {actions.length > 0 && (
        <div style={{ display: 'grid', gap: 5 }}>
          {actions.slice(0, 8).map((a: any, k: number) => (
            <div key={k} style={{ border: '1px solid #e6f6e9', background: '#fff', borderRadius: 7, padding: 7, display: 'grid', gap: 4 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, alignItems: 'center' }}>
                <span className="kv"><b>{editModuleLabel(String(a.module || a.action_id || ''))}</b></span>
                <span className="kv">置信度 <b>{fmtPct(a.confidence)}</b></span>
                <span className="kv">可执行 <b>{a.step ? '是' : '否'}</b></span>
                {(a.action_id === 'subtitle' || a.action_id === 'pov_overlay') && a.params?.font_size_ratio && <span className="kv">{a.action_id === 'pov_overlay' ? 'POV字号比例' : '字号比例'} <b>{fmtRatio(a.params.font_size_ratio)}</b></span>}
                {(a.action_id === 'subtitle' || a.action_id === 'pov_overlay') && a.params?.font_size_ratio_source && <span className="kv">字号来源 <b>{String(a.params.font_size_ratio_source)}</b></span>}
                {(a.action_id === 'subtitle' || a.action_id === 'pov_overlay') && a.params?.text_pixel_height_ratio && <span className="kv">字形高度 <b>{fmtRatio(a.params.text_pixel_height_ratio)}</b></span>}
                {a.action_id === 'subtitle' && a.params?.position_label && <span className="kv">结构化位置 <b>{String(a.params.position_label)}</b></span>}
                {a.action_id === 'subtitle' && a.params?.position_source && <span className="kv">位置来源 <b>{String(a.params.position_source)}</b></span>}
                {a.action_id === 'subtitle' && a.params?.highlight_color_source && <span className="kv">高亮来源 <b>{String(a.params.highlight_color_source)}</b></span>}
                {a.action_id === 'subtitle' && a.params?.position_grid_3x3 && <span className="kv">九宫格 <b>{String(a.params.position_grid_3x3)}</b></span>}
                {a.action_id === 'subtitle' && a.params?.position_fifth && <span className="kv">五等分 <b>{String(a.params.position_fifth)}/5</b></span>}
              </div>
              {evidenceList(a.source?.evidence).length > 0 && <div style={{ fontSize: 11.5, color: '#555866' }}>{evidenceList(a.source?.evidence).slice(0, 2).join('；')}</div>}
              {a.missing_inputs?.length > 0 && <div style={{ fontSize: 11.2, color: '#b45309' }}>缺少素材: {a.missing_inputs.slice(0, 2).map((m: any) => String(m.field || m.role || '').slice(0, 42)).join(' / ')}</div>}
              {a.validation?.errors?.length > 0 && <div style={{ fontSize: 11.2, color: '#b91c1c' }}>校验: {a.validation.errors.slice(0, 2).join('；')}</div>}
              {a.migration_note && <div style={{ fontSize: 11.2, color: '#8a6b05' }}>重构建议: {String(a.migration_note).slice(0, 140)}</div>}
            </div>
          ))}
        </div>
      )}
      {missing.length > 0 && (
        <div style={{ display: 'grid', gap: 3 }}>
          <div style={{ fontSize: 11.5, color: '#b45309', fontWeight: 700 }}>缺少输入</div>
          {missing.slice(0, 4).map((m: any, k: number) => <div key={k} style={{ fontSize: 11.5, color: '#737684' }}>{String(m.field || '').slice(0, 60)} · {String(m.reason || '').slice(0, 90)}</div>)}
        </div>
      )}
    </div>
  );
}

function EditOperationRecord({ task }: { task?: Task | null }) {
  if (!task) return null;
  const op = task.edit_operation && typeof task.edit_operation === 'object' ? task.edit_operation : null;
  const steps = Array.isArray(op?.confirmed_params?.steps)
    ? op.confirmed_params.steps
    : Array.isArray(task.edit_steps) ? task.edit_steps : [];
  const actions = Array.isArray(op?.actions) && op.actions.length
    ? op.actions
    : steps.map((s: any) => String(s?.module || s?.op || s?.type || '')).filter(Boolean);
  const source = op?.source && typeof op.source === 'object' ? op.source : {};
  const timeline = op?.timeline && typeof op.timeline === 'object' ? op.timeline : null;
  const timelineClips = Array.isArray(timeline?.clips) ? timeline.clips : [];
  const generatedSteps = Array.isArray(timeline?.generated_steps) ? timeline.generated_steps : [];
  return (
    <div style={{ display: 'grid', gap: 10 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        <span className="kv">任务 <b>{task.name || task.prompt || task._id}</b></span>
        <span className="kv">状态 <b>{task.status}</b></span>
        <span className="kv">确认时间 <b>{op?.confirmed_at ? new Date(op.confirmed_at).toLocaleString() : '历史任务未记录'}</b></span>
        <span className="kv">源视频 <b>{String(source.name || task.source_task_id || '未知').slice(0, 42)}</b></span>
      </div>
      <div style={{ display: 'grid', gap: 6 }}>
        <div style={{ fontSize: 12, fontWeight: 750, color: '#533afd' }}>使用的剪辑动作</div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {actions.length ? actions.map((x: any, k: number) => <span key={k} className="kv">{k + 1}. <b>{editModuleLabel(String(x))}</b></span>) : <span className="kv">无动作记录</span>}
        </div>
      </div>
      <div style={{ border: '1px solid #e5e7ff', background: '#fbfbff', borderRadius: 8, padding: 9, display: 'grid', gap: 6 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
          <span style={{ fontSize: 12, fontWeight: 750, color: '#533afd' }}>二次剪辑轨道</span>
          <span className="kv">状态 <b>{timeline ? '是' : '否'}</b></span>
          <span className="kv">片段 <b>{timelineClips.length}</b></span>
          {timeline?.version && <span className="kv">版本 <b>{String(timeline.version)}</b></span>}
        </div>
        {timelineClips.length > 0 && (
          <div style={{ display: 'grid', gap: 5 }}>
            {timelineClips.slice(0, 8).map((clip: any, k: number) => (
              <div key={clip.id || k} style={{ display: 'flex', flexWrap: 'wrap', gap: 5, alignItems: 'center', fontSize: 11.5, color: '#555866' }}>
                <span className="kv">{k + 1}. <b>{editModuleLabel(String(clip.module || ''))}</b></span>
                <span className="kv">轨道 <b>{String(clip.track || '-')}</b></span>
                <span className="kv">时间 <b>{clip.start ?? '全局'} → {clip.end ?? '全局'}</b></span>
                <span className="kv">启用 <b>{clip.enabled === false ? '否' : '是'}</b></span>
                {clip.sourceLabel && <span className="kv">素材 <b>{String(clip.sourceLabel).slice(0, 28)}</b></span>}
              </div>
            ))}
          </div>
        )}
        {generatedSteps.length > 0 && (
          <details>
            <summary style={{ cursor: 'pointer', fontSize: 12, color: '#737684' }}>查看轨道生成 steps</summary>
            <pre style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', maxHeight: 180, overflow: 'auto', background: '#fff', border: '1px solid #ebecef', borderRadius: 7, padding: 8, fontSize: 11 }}>{JSON.stringify(generatedSteps, null, 2)}</pre>
          </details>
        )}
      </div>
      <div style={{ display: 'grid', gap: 6 }}>
        <div style={{ fontSize: 12, fontWeight: 750, color: '#533afd' }}>确认参数 / Steps</div>
        <div style={{ display: 'grid', gap: 5 }}>
          {steps.length ? steps.map((s: any, k: number) => (
            <div key={k} style={{ border: '1px solid #ececf5', borderRadius: 7, padding: 7, background: '#fff' }}>
              <div style={{ fontSize: 12, fontWeight: 700 }}>{k + 1}. {editModuleLabel(String(s.module || s.op || s.type || 'step'))}</div>
              <div style={{ fontSize: 11.5, color: '#555866', marginTop: 3 }}>{summarizeEditConfig(s.config || s.args || s)}</div>
            </div>
          )) : <div style={{ fontSize: 12, color: '#8a8d99' }}>没有保存可执行 steps。</div>}
        </div>
      </div>
      <ReferenceImageStyleCard style={op?.reference_image_style} />
      {op?.reference_style?.summary && (
        <div style={{ border: '1px solid #efe7ff', background: '#fbf8ff', borderRadius: 8, padding: 9, display: 'grid', gap: 5 }}>
          <div style={{ fontSize: 12, fontWeight: 750, color: '#533afd' }}>参考风格摘要</div>
          <div style={{ fontSize: 12, color: '#555866', lineHeight: 1.45 }}>{String(op.reference_style.summary).slice(0, 260)}</div>
        </div>
      )}
      <details>
        <summary style={{ cursor: 'pointer', fontSize: 12, color: '#737684' }}>查看原始记录 JSON</summary>
        <pre style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', maxHeight: 220, overflow: 'auto', background: '#f7f8fb', border: '1px solid #ebecef', borderRadius: 7, padding: 8, fontSize: 11 }}>{JSON.stringify(op || { edit_steps: steps }, null, 2)}</pre>
      </details>
    </div>
  );
}

const VIDEO_MODELS = [['doubao-seedance-2-0-fast-260128', 'Seedance 2.0 Fast'], ['doubao-seedance-2-0-260128', 'Seedance 2.0 标准']];
// gemini-3.1-flash-image-preview 已移除:网关不支持图片生成（"only imagen models"，实测 500）
const IMAGE_MODELS = [['gpt-image-2', 'gpt-image-2'], ['doubao-seedream-5-0-260128', 'seedream 5.0']];
// 尺寸随模型联动：seedream 要求 ≥3686400 px（1024 系列会 400），gpt-image-2 用小尺寸
const GPT_SIZES = ['1024x1024', '1536x1024', '1024x1536', 'auto'];
const SEEDREAM_SIZES = ['2048x2048', '2560x1440', '1440x2560'];
const imageSizes = (m: string): string[] => (m.startsWith('doubao-seedream') ? SEEDREAM_SIZES : GPT_SIZES);
// 尺寸自解释:裸数字加 方/横/竖,用户不用脑算比例
function sizeLabel(s: string): string {
  if (!/^\d+x\d+$/.test(s)) return s;
  const [w, h] = s.split('x').map(Number);
  return `${s}（${w === h ? '方' : w > h ? '横' : '竖'}）`;
}
const VIDEO_SUBMODES = [['t2v', '✍️', '文生视频'], ['mm', '🎞️', '多模态参考'], ['i2v', '🖼️', '首帧图生'], ['first_last', '⏮️', '首尾帧']];
// 多模态参考(mm)示范 prompt:教用户怎么用「视频1/音频1/图片1/图片2」引用上传的素材
//(视频→运镜/构图,音频→背景声,图片1/2→首尾帧/人物)。一键填入,改成自己的产品即可。
const MM_EXAMPLE_PROMPT = '全程使用视频1的第一视角构图，全程使用音频1作为背景音乐。第一人称视角果茶宣传广告，seedance牌「苹苹安安」苹果果茶限定款；首帧为图片1，你的手摘下一颗带晨露的阿克苏红苹果，轻脆的苹果碰撞声；2-4 秒：快速切镜，你的手将苹果块投入雪克杯，加入冰块与茶底，用力摇晃，冰块碰撞声与摇晃声卡点轻快鼓点，背景音：「鲜切现摇」；4-6 秒：第一人称成品特写，分层果茶倒入透明杯，你的手轻挤奶盖在顶部铺展，在杯身贴上粉红包标，镜头拉近看奶盖与果茶的分层纹理；6-8 秒：第一人称手持举杯，你将图片2中的果茶举到镜头前（模拟递到观众面前的视角），杯身标签清晰可见，背景音「来一口鲜爽」，尾帧定格为图片2。背景声音统一为女生音色。';
const IMAGE_SUBMODES = [['t2i', '✍️', '文生图'], ['i2i', '🖌️', '图生图'], ['ref', '🎚️', '参考生图']];

// 参考素材槽 · 随 mode 联动（对齐原型「切 tab 只显该模式合法槽」，从 UI 层杜绝混用）
// ord = 该 mode 内同 type 槽的序号（first_last 首帧 ord0 / 尾帧 ord1，决定 refs 顺序 = 后端 first_frame/last_frame）
interface SlotSpec { type: RefKind; label: string; required: boolean; ord: number }
const MODE_SLOTS: Record<string, SlotSpec[]> = {
  t2v: [], t2i: [],
  i2i: [{ type: 'image', label: '原图', required: true, ord: 0 }],
  ref: [{ type: 'image', label: '参考图', required: true, ord: 0 }],
  mm: [{ type: 'image', label: '参考图', required: false, ord: 0 }, { type: 'video', label: '参考视频', required: false, ord: 0 }, { type: 'audio', label: '参考音频', required: false, ord: 0 }],
  i2v: [{ type: 'image', label: '首帧图', required: true, ord: 0 }],
  first_last: [{ type: 'image', label: '首帧', required: true, ord: 0 }, { type: 'image', label: '尾帧', required: true, ord: 1 }],
};
const isFastModel = (m: string) => m.includes('fast');
const REF_IMAGE_ACTIONS = [
  ['subtitle', '🔤', '加字幕'],
  ['pov_overlay', '💬', 'POV'],
  ['pip_overlay', '🖼️', '画中画'],
] as const;

async function jpost(url: string, body: unknown): Promise<any> {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j?.error || `HTTP ${res.status}`);
  return j;
}
function modelLabel(list: string[][], id: string): string { const f = list.find((m) => m[0] === id); return f ? f[1] : id; }
function fileToB64(f: File): Promise<string> {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = () => rej(new Error('read failed')); r.readAsDataURL(f); });
}

export default function StudioApp({ username, role, caps, onGoScript, editMode }: { username: string; role: string; caps: Caps; onGoScript?: () => void; editMode?: boolean }) {
  const [kind, setKind] = useState<Kind>(caps.video ? 'video' : 'image');
  const [ui, setUi] = useState<UiMode>('form');
  const [submode, setSubmode] = useState('t2v');
  const [prompt, setPrompt] = useState('');
  const [refs, setRefs] = useState<Ref[]>([]);
  const [vModel, setVModel] = useState(VIDEO_MODELS[0][0]);
  const [iModel, setIModel] = useState(IMAGE_MODELS[0][0]);
  const [ratio, setRatio] = useState('16:9');
  const [duration, setDuration] = useState(5);
  const [resolution, setResolution] = useState('720p');
  const [size, setSize] = useState('1024x1024');
  const [count, setCount] = useState(1); // 默认 1 张，省 token；用户可手动调到 2/4
  const [genAudio, setGenAudio] = useState(true);
  const [watermark, setWatermark] = useState(false);
  const [seed, setSeed] = useState('');
  const [polishing, setPolishing] = useState(false);

  const [tasks, setTasks] = useState<Task[]>([]);
  const [editSrc, setEditSrc] = useState<string | null>(null); // 后期剪辑面板源视频 URL
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set()); // 多选(小钩):传给 AI 的素材
  const [selId, setSelId] = useState<string>('');
  const [rightTab, setRightTab] = useState<RightTab>('history');
  const [editOperationTask, setEditOperationTask] = useState<Task | null>(null);
  const [assets, setAssets] = useState<Asset[]>([]);
  const [people, setPeople] = useState<RealPerson[]>([]);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState('');
  const [pricing, setPricing] = useState<PricingMap | null>(null); // 网关真实定价(拉不到=null→回退估算)

  // Agent
  const [agentMsgs, setAgentMsgs] = useState<AgentMsg[]>([]);
  const [agentBusy, setAgentBusy] = useState(false);
  const [canvasChat, setCanvasChat] = useState(''); // 画布下方的 AI 对话条输入
  // 后期剪辑「📎 剪辑素材」:附加素材(CTA 落地页/画中画/BGM/空镜/换声音频),随对话传 agent
  const [editAssets, setEditAssets] = useState<{ url: string; label: string; type: RefKind; uploading?: boolean }[]>([]);
  const [editCtaAsset, setEditCtaAsset] = useState<{ url: string; label: string; type: 'video'; uploading?: boolean } | null>(null);
  const [editReferenceImage, setEditReferenceImage] = useState<{ url: string; label: string; type: 'image'; uploading?: boolean } | null>(null);
  const [timelineWorkbench, setTimelineWorkbench] = useState<{ task: Task; revision: EditRevisionInput } | null>(null);
  const [selectedReferenceActionIds, setSelectedReferenceActionIds] = useState<Set<string>>(new Set(['subtitle']));
  const editAssetRef = useRef<HTMLInputElement>(null);
  const editCtaRef = useRef<HTMLInputElement>(null);
  const editReferenceRef = useRef<HTMLInputElement>(null);
  // 批量
  const [batchOpen, setBatchOpen] = useState(false);
  const [batchText, setBatchText] = useState('');
  // 真人弹窗
  const [rpOpen, setRpOpen] = useState(false);
  const [rpName, setRpName] = useState('');
  const [rpPhotos, setRpPhotos] = useState<{ url?: string; b64?: string; thumb: string; label: string }[]>([]);
  const [rpAssetPick, setRpAssetPick] = useState(false);

  const polling = useRef<Record<string, any>>({});
  const tmpRef = useRef(0);
  const [, setTick] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);
  const rpFileRef = useRef<HTMLInputElement>(null);
  const flash = useCallback((m: string) => { setToast(m); setTimeout(() => setToast(''), 2400); }, []);

  const refreshTasks = useCallback(async () => {
    try { const j = await (await fetch('/api/create/generate')).json(); if (Array.isArray(j?.items)) setTasks(j.items); } catch { /* */ }
  }, []);
  const loadAssets = useCallback(async () => {
    try {
      const [a, p] = await Promise.all([fetch('/api/create/assets').then((r) => r.json()), fetch('/api/create/realperson').then((r) => r.json())]);
      if (Array.isArray(a?.items)) setAssets(a.items);
      if (Array.isArray(p?.items)) setPeople(p.items);
    } catch { /* */ }
  }, []);
  useEffect(() => { refreshTasks(); loadAssets(); }, [refreshTasks, loadAssets]);
  // 拉网关真实定价(失败静默,回退本地估算)
  useEffect(() => { fetch('/api/create/pricing').then((r) => r.json()).then((p) => { if (p && p.models) setPricing(p); }).catch(() => undefined); }, []);
  useEffect(() => () => { Object.values(polling.current).forEach((p) => clearInterval(p)); }, []);
  // 有进行中任务时每秒 tick,驱动"已等时间"刷新
  useEffect(() => {
    if (!tasks.some((t) => t.status === 'queued' || t.status === 'running')) return;
    const iv = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(iv);
  }, [tasks]);
  useEffect(() => { setSubmode(kind === 'image' ? 't2i' : 't2v'); }, [kind]);
  // 后期剪辑 tab：默认视频 + Agent(剪辑走 agent 出编辑单),其余布局/右栏与视频创作一致。
  useEffect(() => { if (editMode) { setKind('video'); setUi('agent'); } }, [editMode]);
  // 图片模型变更 → 收敛 size 到该模型合法集（seedream 必须大尺寸，否则网关 400）
  useEffect(() => { setSize((s) => (imageSizes(iModel).includes(s) ? s : imageSizes(iModel)[0])); }, [iModel]);
  // fast 模型不支持 1080p / 时长上限 12s → 自动收敛非法选择
  useEffect(() => {
    if (!isFastModel(vModel)) return;
    setResolution((r) => (r === '1080p' ? '720p' : r));
    setDuration((d) => (d > 12 ? 12 : d));
  }, [vModel]);

  const active = tasks.filter((t) => t.status === 'queued' || t.status === 'running');
  const sel = tasks.find((t) => t._id === selId) || tasks[0];

  function elapsedStr(t: Task): string {
    if (!t.created_at) return '';
    const s = Math.max(0, Math.floor((Date.now() - new Date(t.created_at).getTime()) / 1000));
    return s >= 60 ? `${Math.floor(s / 60)}分${s % 60}秒` : `${s}秒`;
  }
  const etaHint = (t: Task): string => (t.kind === 'video' ? '预计 ~2 分钟' : '预计 ~30 秒');
  const totalTokens = tasks.reduce((s, t) => s + (t.usage?.total_tokens || 0), 0);
  // 成本（¥）：失败/取消的不计费；有真实 token 用真实值,否则量纲估算。仅供量级感知,非账单。
  const billable = (t: Task) => t.status !== 'failed' && t.status !== 'cancelled';
  const taskCost = (t: Task) => taskCostCNY({ kind: t.kind, model: t.model, params: t.params, outputs: t.outputs, usage: t.usage }, pricing);
  // 本次操作预估成本（点生成前就让用户看到一张图/一个视频大概多少钱；量纲估算，标 ≈）。
  const genEst = taskCostCNY(
    kind === 'image'
      ? { kind: 'image', model: iModel, params: { n: count } }
      : { kind: 'video', model: vModel, params: { duration, resolution } },
    pricing,
  );
  const billableTasks = tasks.filter(billable);
  const totalCost = billableTasks.reduce((s, t) => s + taskCost(t).value, 0);
  const allReal = billableTasks.length > 0 && billableTasks.every((t) => taskCost(t).real);

  function pollVideo(id: string) {
    if (polling.current[id]) return;
    polling.current[id] = setInterval(async () => {
      try {
        const j = await (await fetch(`/api/create/generate/${id}`)).json();
        const t: Task = j?.task; if (!t) return;
        setTasks((prev) => prev.map((x) => (x._id === id ? t : x)));
        if (['completed', 'failed', 'cancelled'].includes(t.status)) { clearInterval(polling.current[id]); delete polling.current[id]; }
      } catch { /* */ }
    }, 4000);
  }

  /* ---------- 文件上传 → 参考 ---------- */
  function pickFiles() { fileRef.current?.click(); }
  // 后期剪辑附加素材上传(独立于生成的 refs)
  function pickEditAssets() { editAssetRef.current?.click(); }
  function pickEditCtaAsset() { editCtaRef.current?.click(); }
  function pickEditReference() { editReferenceRef.current?.click(); }
  async function onEditAssetPick(e: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files || []); e.target.value = '';
    for (const f of files.slice(0, 8 - editAssets.length)) {
      const k: RefKind = f.type.startsWith('video') ? 'video' : f.type.startsWith('audio') ? 'audio' : 'image';
      if (f.size > 70 * 1024 * 1024) { flash(`${f.name} 太大(上限 70MB)`); continue; }
      const ph = { url: '', label: f.name, type: k, uploading: true };
      setEditAssets((a) => [...a, ph]);
      try {
        if (k === 'video') {
          const url = await uploadVideoForEdit(f);
          if (url) setEditAssets((a) => a.map((x) => (x === ph ? { url, label: f.name, type: k } : x)));
          else { setEditAssets((a) => a.filter((x) => x !== ph)); flash('转存未返回地址'); }
          continue;
        }
        const b64 = await fileToB64(f);
        const j = await jpost('/api/create/assets', { kind: k, b64, name: f.name });
        if (j?.asset?.url) setEditAssets((a) => a.map((x) => (x === ph ? { url: j.asset.url, label: f.name, type: k } : x)));
        else { setEditAssets((a) => a.filter((x) => x !== ph)); flash('转存未返回地址'); }
      } catch (err: any) { setEditAssets((a) => a.filter((x) => x !== ph)); flash('上传失败:' + (err?.message || err)); }
    }
  }
  async function onEditCtaPick(e: ChangeEvent<HTMLInputElement>) {
    const f = Array.from(e.target.files || [])[0]; e.target.value = '';
    if (!f) return;
    if (!f.type.startsWith('video')) { flash('CTA落地页请上传视频素材'); return; }
    if (f.size > 70 * 1024 * 1024) { flash(`${f.name} 太大(上限 70MB)`); return; }
    const ph = { url: '', label: f.name, type: 'video' as const, uploading: true };
    setEditCtaAsset(ph);
    try {
      const url = await uploadVideoForEdit(f);
      if (url) setEditCtaAsset({ url, label: f.name, type: 'video' });
      else { setEditCtaAsset(null); flash('CTA转存未返回地址'); }
    } catch (err: any) {
      setEditCtaAsset(null);
      flash('CTA上传失败:' + (err?.message || err));
    }
  }
  async function onEditReferencePick(e: ChangeEvent<HTMLInputElement>) {
    const f = Array.from(e.target.files || [])[0];
    e.target.value = '';
    if (!f) return;
    if (!f.type.startsWith('image/')) { flash('请在视频中截图参考帧后上传图片'); return; }
    if (f.size > 20 * 1024 * 1024) { flash(`${f.name} 太大(上限 20MB)`); return; }
    const ph = { url: '', label: f.name, type: 'image' as const, uploading: true };
    setEditReferenceImage(ph);
    try {
      const b64 = await fileToB64(f);
      const j = await jpost('/api/create/assets', { kind: 'image', b64, name: f.name, tags: ['reference_image'] });
      if (j?.asset?.url) setEditReferenceImage({ url: j.asset.url, label: f.name, type: 'image' });
      else { setEditReferenceImage(null); flash('参考图片转存未返回地址'); }
    } catch (err: any) { setEditReferenceImage(null); flash('参考图片上传失败:' + (err?.message || err)); }
  }
  function removeEditAsset(i: number) { setEditAssets((a) => a.filter((_, j) => j !== i)); }
  async function onFilePick(e: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files || []); e.target.value = '';
    let ok = 0; let fail = 0; let lastErr = '';
    for (const f of files.slice(0, 12 - refs.length)) {
      const k: RefKind = f.type.startsWith('video') ? 'video' : f.type.startsWith('audio') ? 'audio' : 'image';
      // 大小预检：Cloudflare ~100MB 硬限 + b64 膨胀 1.33x → 文件 >70MB 直接拦,给即时反馈而非慢等到失败
      if (f.size > 70 * 1024 * 1024) { fail++; lastErr = `${f.name} 太大（${(f.size / 1048576).toFixed(0)}MB,上限 70MB）`; flash('文件太大：' + lastErr); continue; }
      // 乐观占位:上传那一刻就在槽里显示"上传中"spinner → 不再"没反应"(视频转存可能耗时 10-40s)
      const ph: Ref = { type: k, url: '', label: f.name, uploading: true };
      setRefs((r) => [...r, ph]);
      try {
        const b64 = await fileToB64(f);
        const j = await jpost('/api/create/assets', { kind: k, b64, name: f.name });
        if (j?.asset?.url) { const url = j.asset.url; setRefs((r) => r.map((x) => (x === ph ? { type: k, url, label: f.name } : x))); ok++; }
        else { setRefs((r) => r.filter((x) => x !== ph)); fail++; lastErr = '转存未返回地址'; }
      } catch (err: any) { setRefs((r) => r.filter((x) => x !== ph)); fail++; lastErr = err?.message || String(err); }
    }
    // 说真话：按实际成败提示,不再无条件"成功"
    if (ok && !fail) flash(`已上传 ${ok} 个参考`);
    else if (ok && fail) flash(`${ok} 个成功 · ${fail} 个失败：${lastErr}`);
    else if (fail && !files.every((f) => f.size > 70 * 1024 * 1024)) flash('上传失败：' + lastErr);
    if (ok) loadAssets();
  }

  /* ---------- 参考槽 + 润色 ---------- */
  function refsByType(t: RefKind): Ref[] { return refs.filter((r) => r.type === t); }
  function removeRef(target: Ref) { setRefs((x) => x.filter((r) => r !== target)); }
  async function polishPrompt() {
    const text = prompt.trim();
    if (!text) { flash('请先输入描述'); return; }
    setPolishing(true);
    try { const j = await jpost('/api/create/polish', { prompt: text, kind }); if (j?.prompt) { setPrompt(j.prompt); flash('✨ 已润色'); } }
    catch (e: any) { flash('润色失败：' + (e?.message || e)); } finally { setPolishing(false); }
  }

  /* ---------- 单发生成 ---------- */
  function videoParams() {
    const p: any = { ratio, duration, resolution, generate_audio: genAudio, watermark };
    if (seed.trim() !== '' && Number.isFinite(Number(seed))) p.seed = Number(seed);
    return p;
  }
  async function generate() {
    const text = prompt.trim();
    if (!text && refs.length === 0) return;
    const miss = (MODE_SLOTS[submode] || []).find((s) => s.required && !refsByType(s.type)[s.ord]);
    if (miss) { flash(`请上传${miss.label}（${submode} 模式必需）`); return; }
    // 多真人无脑锁脸:≥2 真人资产 → 自动注入「图片N=@某人」绑定(对齐后端 asset 顺序),用户无需手写。
    const finalPrompt = withMultiFaceBinding(text, refs, submode);
    const body: any = { kind, mode: submode, model: kind === 'image' ? iModel : vModel, prompt: finalPrompt, references: refs.map((r) => ({ type: r.type, url: r.url, realperson_id: r.realperson_id })),
      params: kind === 'image' ? { size: size.replace('×', 'x'), n: count, quality: 'medium' } : videoParams() };
    // 乐观卡片：立刻插入占位任务、不锁按钮 → 可马上发下一个（图片/视频都连发）
    const tmpId = `tmp_${++tmpRef.current}`;
    const optimistic: Task = { _id: tmpId, kind, mode: submode, model: body.model, prompt: text, status: 'queued', progress: 0, outputs: [], created_at: new Date().toISOString() };
    setTasks((p) => [optimistic, ...p]); setSelId(tmpId); setPrompt(''); setRefs([]);
    flash(kind === 'video' ? '已提交视频任务' : '已提交 · 生成中…');
    jpost('/api/create/generate', body).then((j) => {
      const t: Task = j.task;
      setTasks((p) => p.map((x) => (x._id === tmpId ? t : x)));
      setSelId((cur) => (cur === tmpId ? t._id : cur));
      // 图片/视频统一异步轮询（图片后端改 fire-and-forget 后也返回 running 态）
      if (!['completed', 'failed', 'cancelled'].includes(t.status)) pollVideo(t._id);
    }).catch((e: any) => {
      setTasks((p) => p.map((x) => (x._id === tmpId ? { ...x, status: 'failed', error: String(e?.message || e) } : x)));
      flash('生成失败：' + (e?.message || e));
    });
  }

  /* ---------- 批量 ---------- */
  async function batchSubmit() {
    const lines = batchText.split('\n').map((s) => s.trim()).filter(Boolean).slice(0, 40);
    if (!lines.length) { flash('每行一个 prompt'); return; }
    setBusy(true);
    try {
      const vp = videoParams();
      const items = lines.map((p) => ({ kind, mode: submode, model: kind === 'image' ? iModel : vModel, prompt: p,
        params: kind === 'image' ? { size: size.replace('×', 'x'), n: 1, quality: 'medium' } : { ...vp } }));
      const j = await jpost('/api/create/generate/batch', { items });
      (j.created || []).forEach((c: any) => { if (c._id && c.status && !['completed', 'failed', 'cancelled'].includes(c.status)) pollVideo(c._id); });
      flash(`批量提交：成功 ${j.created?.length || 0}，拒绝 ${j.rejected?.length || 0}`);
      setBatchOpen(false); setBatchText(''); refreshTasks();
    } catch (e: any) { flash('批量失败：' + (e?.message || e)); } finally { setBusy(false); }
  }

  /* ---------- 二次编辑（历史/资产 → 控制台）---------- */
  function loadIntoConsole(t: Task) {
    setUi('form'); setKind(t.kind); setPrompt(t.prompt || '');
    if (t.kind === 'video') { if (t.params?.ratio) setRatio(t.params.ratio); if (t.params?.duration) setDuration(t.params.duration); }
    else if (t.params?.size) setSize(t.params.size);
    flash('已载入控制台，可改后重生成');
  }
  function regen(t: Task) { loadIntoConsole(t); setTimeout(() => generate(), 50); }
  function toVideoFrom(t: Task) { setKind('video'); setUi('form'); setSubmode('i2v'); flash('已切视频 · 以此图为首帧（请 + 传该图）'); }
  async function downloadOutput(t: Task) {
    const url = t.outputs?.[0];
    if (!url) { flash('没有可下载的产物'); return; }
    const ext = t.kind === 'video' ? 'mp4' : 'png';
    const safe = (t.prompt || t._id).slice(0, 24).replace(/[^\w一-龥-]/g, '_');
    const fname = `studio_${t.kind}_${safe}.${ext}`;
    flash('下载中…');
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const obj = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = obj; a.download = fname;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(obj), 2000);
      flash('已下载 ' + fname);
    } catch {
      // 跨域/CORS 拦了直链拉取 → 新标签打开让用户右键存
      window.open(url, '_blank');
      flash('已在新标签打开，右键「存储为」保存');
    }
  }
  function addRefFromAsset(a: Asset) {
    if (a.kind === 'person' && a.realperson_id) { const p = people.find((x) => x._id === a.realperson_id); if (!p || p.status !== 'approved') { flash(`真人「${a.name}」未审核通过`); return; } setRefs((r) => [...r, { type: 'image', url: a.url, label: '@' + a.name, realperson_id: a.realperson_id }]); }
    else { const t: RefKind = a.kind === 'video' ? 'video' : a.kind === 'audio' ? 'audio' : 'image'; setRefs((r) => [...r, { type: t, url: a.url, label: '@' + a.name }]); }
    flash('已加为参考：' + a.name);
  }

  /* ---------- Agent ---------- */
  /* ---------- 选中素材(小钩,多选)→ 传给 AI ---------- */
  function toggleSelect(id: string) { setSelectedIds((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; }); }
  // 批量下载：拉取勾选作品的 blob 打成一个 zip 一次下完 —— 绕开浏览器多文件下载拦截,
  // 去掉旧版逐个触发 + 500ms 串行的笨办法。拉不到的(CORS/已失效)跳过并在结尾汇报。
  async function downloadBatch() {
    const picked = tasks.filter((t) => selectedIds.has(t._id) && t.status === 'completed' && t.outputs?.[0]);
    if (!picked.length) { flash('没有可下载的已完成作品（先勾选）'); return; }
    if (picked.length > 40 && !confirm(`要打包 ${picked.length} 个文件,大批量较慢且占内存,继续?`)) return;
    flash(`打包 ${picked.length} 个…`);
    try {
      const JSZip = (await import('jszip')).default;
      const zip = new JSZip();
      let ok = 0, fail = 0;
      for (const t of picked) {
        try {
          const res = await fetch(t.outputs![0]);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const blob = await res.blob();
          const ext = t.kind === 'video' ? 'mp4' : 'png';
          const safe = (t.prompt || t._id).slice(0, 24).replace(/[^\w一-龥-]/g, '_');
          zip.file(`${String(ok + 1).padStart(2, '0')}_studio_${t.kind}_${safe}.${ext}`, blob);
          ok++;
        } catch { fail++; }
      }
      if (!ok) { flash('打包失败:素材都拉取不到（CORS/已失效）'); return; }
      const out = await zip.generateAsync({ type: 'blob' });
      const url = URL.createObjectURL(out);
      const a = document.createElement('a');
      a.href = url; a.download = `studio_batch_${ok}_${new Date().toISOString().slice(0, 10)}.zip`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      flash(`已打包下载 ${ok} 个${fail ? `（${fail} 个失败已跳过）` : ''}`);
    } catch (e: any) {
      flash('打包出错:' + (e?.message || String(e)));
    }
  }
  // 勾选的已完成素材;一个都没勾时回退到当前显示的素材(让"这个视频"也能用)
  function editSourceAssets() {
    return editAssets.filter((x) => x.type === 'video' && x.url && !x.uploading).slice(0, 1);
  }
  function hasPendingEditUpload() {
    return editAssets.some((x) => x.uploading) || Boolean(editCtaAsset?.uploading) || Boolean(editReferenceImage?.uploading);
  }
  function guardEditUploadReady() {
    if (!hasPendingEditUpload()) return true;
    flash('素材还在上传中，请等待上传成功后再操作');
    return false;
  }
  function wantsReferenceStyle(text: string) {
    return /参考图片|参考图|参考帧|截图参考|识别参数|参考.*参数/.test(text);
  }
  function toggleReferenceAction(id: string) {
    if (!guardEditUploadReady()) return;
    setSelectedReferenceActionIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  function editAttachmentAssets() {
    const firstSource = editSourceAssets()[0];
    return editAssets.filter((a) => a.url && !a.uploading && a !== firstSource);
  }
  function editAgentAttachments() {
    const regular = editAttachmentAssets().map((a) => ({ url: a.url, label: a.label, type: a.type, role: 'attachment' }));
    return editCtaAsset?.url && !editCtaAsset.uploading
      ? [...regular, { url: editCtaAsset.url, label: editCtaAsset.label, type: editCtaAsset.type, role: 'cta' }]
      : regular;
  }
  function editReferenceAttachments() {
    return editAttachmentAssets().map((a) => ({ url: a.url, label: a.label, type: a.type, role: 'attachment' }));
  }
  function editTimelineAssets(): EditTimelineAssetOption[] {
    const regular = editAssets
      .filter((a) => a.url && !a.uploading)
      .map((a) => ({ url: a.url, label: a.label, type: a.type, role: 'attachment' as const }));
    return editCtaAsset?.url && !editCtaAsset.uploading
      ? [...regular, { url: editCtaAsset.url, label: editCtaAsset.label, type: editCtaAsset.type, role: 'cta' }]
      : regular;
  }
  function openPostEditTimeline(task: Task) {
    const revision = editRevisionInputFromTask(task);
    if (!revision) {
      flash('这条剪辑成片缺少原始剪辑参数，不能打开二次剪辑轨道');
      return;
    }
    setTimelineWorkbench({ task, revision });
  }
  function buildSelected() {
    const picked = tasks.filter((t) => selectedIds.has(t._id) && t.status === 'completed');
    const list = picked.length ? picked : (sel && sel.status === 'completed' ? [sel] : []);
    const selected = list.map((t) => ({ id: t._id, kind: t.kind, prompt: t.prompt, url: t.outputs?.[0] }));
    if (editMode) {
      for (const a of editSourceAssets()) {
        selected.push({ id: `asset:${a.label}`, kind: 'video', prompt: a.label, url: a.url });
      }
    }
    return selected;
  }
  async function analyzeReferenceImage() {
    if (agentBusy) return;
    if (!guardEditUploadReady()) return;
    const source = editSourceAssets()[0];
    if (!source?.url) { flash('请先在「剪辑素材」上传主素材视频'); return; }
    if (!editReferenceImage?.url || editReferenceImage.uploading) { flash('请先上传参考图片'); return; }
    const selected = [...selectedReferenceActionIds];
    if (!selected.length) { flash('请至少勾选一个要识别的能力'); return; }
    setAgentBusy(true);
    try {
      const attachments = editReferenceAttachments();
      const j = await jpost('/api/create/edit/reference-image', {
        source_video_url: source.url,
        source_id: `asset:${source.label}`,
        reference: { kind: 'image', url: editReferenceImage.url, label: editReferenceImage.label, role: 'style_reference' },
        selected_action_ids: selected,
        prompt: prompt.trim(),
        attachments,
      });
      setAgentMsgs((m) => [
        ...m,
        { role: 'user', content: `按参考图片识别参数：${selected.join(', ')}` },
        { role: 'assistant', content: j?.reply || '(无回复)', plan: j?.plan || null },
      ]);
      setPrompt('');
    } catch (e: any) {
      setAgentMsgs((m) => [...m, { role: 'assistant', content: '出错了：' + (e?.message || e) }]);
    } finally {
      setAgentBusy(false);
    }
  }
  // 后期剪辑 job 轮询(更新合成卡片)
  function pollEdit(cardId: string, jobId: string) {
    if (polling.current[cardId]) return;
    polling.current[cardId] = setInterval(async () => {
      try {
        const s = await (await fetch(`/api/create/edit/jobs/${jobId}`)).json();
        // 完成且已落库 → 用真实 task(带 _edit 名)替换乐观卡片;否则就地更新进度
        setTasks((prev) => prev.map((x) => (x._id === cardId
          ? (s.status === 'completed' && s.task ? { ...s.task } : { ...x, status: s.status, progress: s.progress ?? x.progress, outputs: s.output_url ? [s.output_url] : x.outputs, error: s.error || x.error })
          : x)));
        if (['completed', 'failed', 'cancelled'].includes(s.status)) {
          clearInterval(polling.current[cardId]); delete polling.current[cardId];
          if (s.status === 'completed' && s.task?._id) setSelId(s.task._id);
        }
      } catch { /* 软错继续 */ }
    }, 2500);
  }

  // 画布下方的对话条:同走 agent 流,助手回复+方案卡就地显示(即梦式)
  async function canvasAgentSend() {
    const text = canvasChat.trim(); if (!text || agentBusy) return;
    setUi('agent');
    const next: AgentMsg[] = [...agentMsgs, { role: 'user', content: text }];
    setAgentMsgs(next); setCanvasChat(''); setAgentBusy(true);
    try { const j = await jpost('/api/create/agent', { messages: next.map((m) => ({ role: m.role, content: m.content })), selected: buildSelected() }); setAgentMsgs((m) => [...m, { role: 'assistant', content: j?.reply || '(无回复)', plan: j?.plan || null }]); }
    catch (e: any) { setAgentMsgs((m) => [...m, { role: 'assistant', content: '出错了：' + (e?.message || e) }]); } finally { setAgentBusy(false); }
  }
  async function agentSend() {
    const text = prompt.trim(); if (!text || agentBusy) return;
    const next: AgentMsg[] = [...agentMsgs, { role: 'user', content: text }];
    setAgentMsgs(next); setPrompt(''); setAgentBusy(true);
    // 后期剪辑附加素材(CTA/画中画/BGM…)随对话传给 agent,让它按用户口语填进对应模块 config
    const attachments = editMode ? editAgentAttachments() : [];
    try {
      if (editMode && wantsReferenceStyle(text)) {
        if (!guardEditUploadReady()) throw new Error('素材还在上传中，请等待上传成功后再操作');
        const source = editSourceAssets()[0];
        if (!source?.url) throw new Error('请先在「剪辑素材」上传主素材视频');
        if (!editReferenceImage?.url || editReferenceImage.uploading) throw new Error('请先上传参考图片');
        const selected = [...selectedReferenceActionIds];
        if (!selected.length) throw new Error('请至少勾选一个要识别的能力');
        const j = await jpost('/api/create/edit/reference-image', {
          source_video_url: source.url,
          source_id: `asset:${source.label}`,
          reference: { kind: 'image', url: editReferenceImage.url, label: editReferenceImage.label, role: 'style_reference' },
          selected_action_ids: selected,
          prompt: text,
          attachments: editReferenceAttachments(),
        });
        setAgentMsgs((m) => [...m, { role: 'assistant', content: j?.reply || '(无回复)', plan: j?.plan || null }]);
        return;
      }
      const j = await jpost('/api/create/agent', { messages: next.map((m) => ({ role: m.role, content: m.content })), selected: buildSelected(), attachments });
      setAgentMsgs((m) => [...m, { role: 'assistant', content: j?.reply || '(无回复)', plan: j?.plan || null }]);
    }
    catch (e: any) { setAgentMsgs((m) => [...m, { role: 'assistant', content: '出错了：' + (e?.message || e) }]); } finally { setAgentBusy(false); }
  }
  function buildEditOperation(plan: AgentPlan, target: Task, finalSteps?: EditStep[]) {
    const stepsForOperation = finalSteps || plan.steps || [];
    const referenceImageActions = Array.isArray(plan.reference_image_style?.action_results)
      ? plan.reference_image_style.action_results.map((a: any) => String(a.action_id || a.module || '')).filter(Boolean)
      : [];
    const stepActions = stepsForOperation.map((s) => String(s.module || '')).filter(Boolean);
    return {
      confirmed_at: new Date().toISOString(),
      source: {
        task_id: target._id,
        name: (target as any).name || target.prompt || target._id,
        url: target.outputs?.[0],
      },
      actions: referenceImageActions.length ? referenceImageActions : stepActions,
      confirmed_params: {
        steps: stepsForOperation,
        source_id: plan.source_id,
      },
      reference_image_style: plan.reference_image_style,
      reference_style: plan.reference_style ? {
        summary: plan.reference_style.summary,
        estimated_fidelity: plan.reference_style.estimated_fidelity,
        capability_map: plan.reference_style.capability_map,
        edit_timeline: plan.reference_style.edit_timeline,
        material_matches: plan.reference_style.material_matches,
      } : undefined,
    };
  }

  async function submitTimelineRevision(baseTask: Task, revision: EditRevisionInput, clips: EditTimelineClip[], generatedSteps: EditStep[]) {
    if (!generatedSteps.length) { flash('轨道里没有启用的剪辑动作'); return; }
    if (!revision.sourceVideoUrl) { flash('缺少原始源视频，不能二次剪辑'); return; }
    setAgentBusy(true);
    try {
      const operation = {
        confirmed_at: new Date().toISOString(),
        source: {
          task_id: revision.sourceTaskId,
          name: revision.sourceName || baseTask.name || baseTask.prompt || baseTask._id,
          url: revision.sourceVideoUrl,
        },
        actions: generatedSteps.map((s) => String(s.module || '')).filter(Boolean),
        confirmed_params: {
          steps: generatedSteps,
          source_id: revision.sourceTaskId,
        },
        timeline: {
          version: 'edit-timeline-v1',
          base_edit_task_id: baseTask._id,
          clips,
          generated_steps: generatedSteps,
        },
        notes: `二次剪辑自 ${(baseTask as any).name || baseTask.prompt || baseTask._id}`,
      };
      const j = await jpost('/api/create/edit/jobs', {
        source_video_url: revision.sourceVideoUrl,
        source_task_id: revision.sourceTaskId,
        steps: generatedSteps,
        operation,
      });
      const cardId = `edit_${j.job_id}`;
      const card: Task = {
        _id: cardId,
        kind: 'video',
        mode: 'edit',
        model: 'video_agent',
        prompt: `二次剪辑: ${((baseTask as any).name || baseTask.prompt || '').slice(0, 64)}`,
        status: 'running',
        progress: 0,
        outputs: [],
        created_at: new Date().toISOString(),
        edit_steps: generatedSteps,
        edit_operation: operation,
      };
      setTasks((p) => [card, ...p]);
      setSelId(cardId);
      setRightTab('edits');
      setTimelineWorkbench(null);
      pollEdit(cardId, j.job_id);
      flash('已按轨道重新剪辑，完成后会生成新版本');
    } catch (e: any) {
      flash('二次剪辑启动失败：' + (e?.message || e));
    } finally {
      setAgentBusy(false);
    }
  }

  async function confirmPlan(plan: AgentPlan, idx: number) {
    // 后期剪辑 tab 只做剪辑,禁止触发图片/视频生成
    if (editMode && plan.kind !== 'edit') { flash('后期剪辑里只做剪辑,不生成新视频；要生成请切到「视频创作」'); return; }
    const finalEditSteps = plan.kind === 'edit' ? (plan.steps || []) : [];
    setAgentBusy(true);
    try {
      if (plan.kind === 'edit') {
        if (!guardEditUploadReady()) return;
        if (!finalEditSteps.length) { flash('剪辑方案没有可执行动作，请重新描述剪辑需求'); return; }
        // 后期剪辑:对每个选中视频(回退 source_id)各跑一个 job
        const picked = tasks.filter((t) => selectedIds.has(t._id) && t.kind === 'video' && t.outputs?.[0] && t.status === 'completed');
        const uploadedTargets = editSourceAssets()
          .map((a) => ({
            _id: `asset:${a.label}`,
            kind: 'video',
            prompt: a.label,
            status: 'completed',
            outputs: [a.url],
          } as Task));
        const targets = picked.length ? picked : (uploadedTargets.length ? uploadedTargets : tasks.filter((t) => t._id === plan.source_id && t.outputs?.[0]));
        if (!targets.length) {
          // 没选源 → 持久提示(不是一闪而过的 toast)
          setAgentMsgs((m) => { const c = [...m]; if (c[idx]) c[idx] = { ...c[idx], plan: null }; return [...c, { role: 'assistant', content: '⚠️ 还没选源视频 —— 请在右侧「🕓 历史」里勾选(或直接点)要剪的视频,然后再点「确认剪辑」。' }]; });
          flash('请先在右侧历史勾选源视频'); return;
        }
        setRightTab('edits'); // 切到编辑库,让用户看到剪辑产物正在生成
        let firstCard = '';
        let started = 0;
        for (const tgt of targets) {
          try {
            const operation = buildEditOperation(plan, tgt, finalEditSteps);
            const j = await jpost('/api/create/edit/jobs', { source_video_url: tgt.outputs![0], source_task_id: tgt._id, steps: finalEditSteps, operation });
            const cardId = `edit_${j.job_id}`;
            if (!firstCard) firstCard = cardId;
            const card: Task = { _id: cardId, kind: 'video', mode: 'edit', model: 'video_agent', prompt: `后期: ${(tgt as any).name || tgt.prompt || ''}`.slice(0, 80), status: 'running', progress: 0, outputs: [], created_at: new Date().toISOString(), edit_steps: finalEditSteps, edit_operation: operation };
            setTasks((p) => [card, ...p]); setSelId(cardId);
            pollEdit(cardId, j.job_id);
            started++;
          } catch (e: any) {
            setAgentMsgs((m) => [...m, { role: 'assistant', content: '❌ 剪辑启动失败:' + (e?.message || e) + '\n（多为剪辑引擎 video_agent 未连接 —— 需在服务器配置 VIDEO_AGENT_BASE_URL + 引擎服务）' }]);
          }
        }
        setAgentMsgs((m) => { const c = [...m]; if (c[idx]) c[idx] = { ...c[idx], plan: null };
          return started > 0
            ? [...c, { role: 'assistant', content: `✂️ 已开始剪辑 ${started} 个视频，进度见下方 / 右侧「✂️ 编辑库」👇`, resultTaskId: firstCard }]
            : c; });
        return;
      }
      const body: any = { kind: plan.kind, mode: plan.mode, model: plan.model, prompt: plan.prompt,
        params: plan.kind === 'image' ? { size: (plan.size || '1024x1024').replace('×', 'x'), n: 1, quality: 'medium' } : { ratio: plan.ratio || '16:9', duration: plan.duration || 5, resolution: plan.resolution || '720p', generate_audio: true } };
      const j = await jpost('/api/create/generate', body); const t: Task = j.task;
      setTasks((p) => [t, ...p]); setSelId(t._id);
      if (!['completed', 'failed', 'cancelled'].includes(t.status)) pollVideo(t._id);
      setAgentMsgs((m) => { const c = [...m]; c[idx] = { ...c[idx], plan: null }; return [...c, { role: 'assistant', content: '已开始生成 👇', resultTaskId: t._id }]; });
    } catch (e: any) { flash((plan.kind === 'edit' ? '剪辑失败：' : '生成失败：') + (e?.message || e)); } finally { setAgentBusy(false); }
  }

  /* ---------- 真人 ---------- */
  function applyRealPerson() { setRpName(''); setRpPhotos([]); setRpAssetPick(false); setRpOpen(true); loadAssets(); }
  async function onRpFile(e: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files || []); e.target.value = '';
    for (const f of files.slice(0, 8 - rpPhotos.length)) { if (!f.type.startsWith('image')) { flash('真人素材请用图片'); continue; } const b64 = await fileToB64(f); setRpPhotos((p) => [...p, { b64, thumb: `data:${f.type};base64,${b64}`, label: f.name }]); }
  }
  async function rpSubmit() {
    if (!rpName.trim()) { flash('请填名称'); return; } if (!rpPhotos.length) { flash('请导入照片'); return; }
    try { await jpost('/api/create/realperson', { name: rpName.trim(), photos: rpPhotos.filter((x) => x.b64).map((x) => x.b64), photo_urls: rpPhotos.filter((x) => x.url).map((x) => x.url) }); flash('已提交真人审核'); setRpOpen(false); loadAssets(); }
    catch (e: any) { flash('提交失败：' + (e?.message || e)); }
  }
  async function reviewPerson(p: RealPerson, action: 'approve' | 'reject') {
    let vid: string | null = null; if (action === 'approve') { vid = window.prompt('火山审核通过的资产 ID'); if (!vid) return; }
    const res = await fetch('/api/create/realperson', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: p._id, action, volcano_asset_id: vid }) });
    if (res.ok) { flash(action === 'approve' ? '已通过' : '已驳回'); loadAssets(); } else { const j = await res.json().catch(() => ({})); flash('失败：' + (j?.error || res.status)); }
  }
  async function cancel(id: string) { try { await fetch(`/api/create/generate/${id}`, { method: 'DELETE' }); setTasks((p) => p.map((t) => (t._id === id ? { ...t, status: 'cancelled' } : t))); if (polling.current[id]) { clearInterval(polling.current[id]); delete polling.current[id]; } } catch { /* */ } }

  const submodes = kind === 'image' ? IMAGE_SUBMODES : VIDEO_SUBMODES;
  const fast = isFastModel(vModel);
  const resOptions = fast ? ['480p', '720p'] : ['480p', '720p', '1080p'];
  const durOptions = fast ? [4, 5, 8, 11, 12] : [4, 5, 8, 11, 15];
  const baseSlots = MODE_SLOTS[submode] || [];
  // mm 多模态参考:参考图支持多张(seedance 官方最多 9 张)。动态渲染"已传的每张图 + 一个加号槽",
  // 复用现有 refsByType(type)[ord] 渲染逻辑(每张图一个 ord),后端 buildVideoContent mm 分支已 for 循环支持多图。
  const MM_IMG_CAP = 9;
  const curSlots = submode === 'mm'
    ? (() => {
        const imgCount = Math.min(refsByType('image').length, MM_IMG_CAP);
        const imgSlots = [] as typeof baseSlots;
        for (let k = 0; k < imgCount; k++) imgSlots.push({ type: 'image', label: `参考图${k + 1}`, required: false, ord: k });
        if (imgCount < MM_IMG_CAP) imgSlots.push({ type: 'image', label: '参考图', required: false, ord: imgCount });
        return [...imgSlots, ...baseSlots.filter((s) => s.type !== 'image')];
      })()
    : baseSlots;
  const editUploadPending = hasPendingEditUpload();

  return (
    <div className="app">
      <style dangerouslySetInnerHTML={{ __html: CSS }} />
      <input ref={fileRef} type="file" accept="image/*,video/*,audio/*" multiple style={{ display: 'none' }} onChange={onFilePick} />
      <input ref={rpFileRef} type="file" accept="image/*" multiple style={{ display: 'none' }} onChange={onRpFile} />

      {/* rail */}
      <div className="rail">
        <div className="logo">创</div>
        <div className="it on"><div className="ic">✦</div><div className="lb">创作</div></div>
        <div className="it" onClick={() => (onGoScript ? onGoScript() : (location.href = '/studio'))} title="剧本工作台"><div className="ic">📝</div><div className="lb">剧本</div></div>
        <div className="it" onClick={() => setRightTab('history')}><div className="ic" style={{ position: 'relative' }}>🕓{active.length > 0 && <span className="badge">{active.length}</span>}</div><div className="lb">历史</div></div>
        <div className="it" onClick={() => setRightTab('assets')}><div className="ic">🗂</div><div className="lb">资产</div></div>
        <div className="sp" />
        <div className="octo" onClick={() => fetch('/api/logout', { method: 'POST' }).then(() => (location.href = '/login'))} title={`${username} · 退出`}><div className="o">⏻</div><div className="b">{username}</div></div>
      </div>

      {/* 左：控制台 */}
      <div className="console">
        {editMode ? (
          <div className="chead">
            <div style={{ fontWeight: 700, fontSize: 14, display: 'flex', alignItems: 'center', gap: 6 }}>✂️ 后期剪辑 <span style={{ fontSize: 11, fontWeight: 500, color: '#86888f' }}>· 右侧历史勾选源 → 说怎么剪 → 出编辑单</span></div>
          </div>
        ) : (
          <div className="chead">
            <div className="seg">
              {caps.video ? <button className={kind === 'video' ? 'on' : ''} onClick={() => setKind('video')}>🎬 视频</button> : null}
              <button className={kind === 'image' ? 'on' : ''} onClick={() => setKind('image')}>🖼 图片</button>
            </div>
            <div className="seg">
              <button className={ui === 'form' ? 'on' : ''} onClick={() => setUi('form')}>📝 表单</button>
              <button className={ui === 'agent' ? 'on' : ''} onClick={() => setUi('agent')}>💬 Agent</button>
            </div>
          </div>
        )}

        {ui === 'form' ? (
          <div className="form">
            <div className="lab">① 生成模式</div>
            <div className="modes">
              {submodes.map((m) => <div key={m[0]} className={`mode ${submode === m[0] ? 'on' : ''}`} onClick={() => setSubmode(m[0])}><div className="e">{m[1]}</div><div className="n">{m[2]}</div></div>)}
            </div>

            {curSlots.length > 0 && (
              <>
                <div className="lab">② 参考素材 <span className="labsub">· {submode} 模式 · 可点上传或从右侧资产库选{submode === 'mm' ? ' · 多真人锁脸:从资产库选多个已审核真人,prompt 用「图片1」「图片2」按添加顺序指代各人 → 各自锁脸' : ''}</span></div>
                <div className="slots">
                  {curSlots.map((s, i) => {
                    const r = refsByType(s.type)[s.ord];
                    return (
                      <div key={i} className={`slot${r ? ' filled' : ''}${s.required ? ' req' : ''}`} onClick={() => { if (!r) pickFiles(); }}
                        style={r && !r.uploading && s.type === 'image' ? { backgroundImage: `url(${r.url})` } : undefined}>
                        {r
                          ? (r.uploading
                            ? <div className="sup"><div className="sp2" /><div>上传中…</div></div>
                            : <>
                              <span className="sx" onClick={(e) => { e.stopPropagation(); removeRef(r); }}>✕</span>
                              {s.type === 'video' && <video className="svid" src={r.url} muted playsInline preload="metadata"
                                onMouseOver={(e) => { (e.currentTarget as HTMLVideoElement).play().catch(() => {}); }}
                                onMouseOut={(e) => { const v = e.currentTarget as HTMLVideoElement; v.pause(); v.currentTime = 0; }} />}
                              {s.type === 'audio' && <audio className="saud" src={r.url} controls onClick={(e) => e.stopPropagation()} />}
                              <div className="sfl">{s.type === 'image' ? '' : s.type === 'video' ? '🎬' : '🎵'} {s.label}</div>
                            </>)
                          : <><div className="se">{s.type === 'image' ? '🖼' : s.type === 'video' ? '🎬' : '🎵'}</div><div className="sl">＋ {s.label}{s.required ? '' : '（可选）'}</div></>}
                      </div>
                    );
                  })}
                </div>
              </>
            )}
            <div className="lab">{curSlots.length > 0 ? '③ 描述' : '② 描述'}
              {submode === 'mm' && kind === 'video' && (
                <span onClick={() => setPrompt(MM_EXAMPLE_PROMPT)} title="一键填入多模态范例,改成自己的产品即可"
                  style={{ marginLeft: 8, fontSize: 11.5, color: '#6366f1', cursor: 'pointer', fontWeight: 600 }}>📝 填入多模态范例</span>
              )}
            </div>
            <div className="promptwrap">
              <textarea className="ta" value={prompt}
                placeholder={kind === 'image' ? '描述你想要的图片…' : (submode === 'mm'
                  ? '多模态参考:prompt 里用「视频1」「音频1」「图片1」「图片2」引用上传的素材(视频→构图运镜,音频→背景声,图片→首/尾帧或人物);点上方「填入多模态范例」看写法…'
                  : '描述画面/运镜/氛围…')}
                onChange={(e) => setPrompt(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) generate(); }} />
              <button className="polishbtn" disabled={polishing || !prompt.trim()} onClick={polishPrompt} title="AI 润色提示词">{polishing ? '✨ 润色中…' : '✨ AI 润色'}</button>
            </div>

            <div className="lab">{curSlots.length > 0 ? '④ 参数' : '③ 参数'}</div>
            <div className="grid2">
              <label>模型<select value={kind === 'image' ? iModel : vModel} onChange={(e) => (kind === 'image' ? setIModel : setVModel)(e.target.value)}>{(kind === 'image' ? IMAGE_MODELS : VIDEO_MODELS).map((m) => <option key={m[0]} value={m[0]}>{m[1]}</option>)}</select></label>
              {kind === 'image'
                ? <label>尺寸<select value={size} onChange={(e) => setSize(e.target.value)}>{imageSizes(iModel).map((s) => <option key={s} value={s}>{sizeLabel(s)}</option>)}</select></label>
                : <label>画幅<select value={ratio} onChange={(e) => setRatio(e.target.value)}>{['16:9', '9:16', '1:1', '4:3'].map((s) => <option key={s}>{s}</option>)}</select></label>}
              {kind === 'image'
                ? <label>张数<select value={count} onChange={(e) => setCount(Number(e.target.value))}>{[1, 2, 4].map((n) => <option key={n} value={n}>{n} 张</option>)}</select></label>
                : <label>时长<select value={duration} onChange={(e) => setDuration(Number(e.target.value))}>{durOptions.map((d) => <option key={d} value={d}>{d}s</option>)}</select></label>}
              {kind === 'video' && <label>分辨率<select value={resolution} onChange={(e) => setResolution(e.target.value)}>{resOptions.map((r) => <option key={r}>{r}</option>)}</select></label>}
            </div>
            {kind === 'video' && (
              <div className="vopts">
                <button type="button" className={`tog${genAudio ? ' on' : ''}`} onClick={() => setGenAudio((v) => !v)}><span className="sw" />同步配音</button>
                <button type="button" className={`tog${watermark ? ' on' : ''}`} onClick={() => setWatermark((v) => !v)}><span className="sw" />水印</button>
                <label className="seedf">seed<input value={seed} onChange={(e) => setSeed(e.target.value.replace(/[^\d-]/g, '').slice(0, 12))} placeholder="随机" /></label>
              </div>
            )}
            <div className="genrow">
              <button className="gen" onClick={generate} disabled={!caps.generate} title={caps.generate ? '' : '你的账号没有生成权限'}>生成</button>
              <span className="estcost">本次预计 {genEst.real ? '' : '≈'}{fmtCNY(genEst.value)} · {kind === 'image' ? `${count} 张` : `1 个 ${duration}s 视频`}</span>
            </div>
            {!caps.generate && <div className="genlock">⚠ 当前账号无生成权限，仅 wenxuan / admin 可生成</div>}
            <button className="batchbtn" onClick={() => setBatchOpen((v) => !v)} disabled={!caps.generate}>📦 批量（每行一个 prompt）</button>
            {batchOpen && (
              <div className="batchbox">
                <textarea className="ta" value={batchText} placeholder={'龙卷风预警\n本地油价\n学区AQI\n…（最多40行）'} onChange={(e) => setBatchText(e.target.value)} />
                <button className="gen" disabled={busy} onClick={batchSubmit}>提交批量（{batchText.split('\n').filter((s) => s.trim()).length} 条）</button>
              </div>
            )}
          </div>
        ) : (
          <div className="agent">
            {editMode && (
              <div style={{ padding: '0 0 10px', borderBottom: '1px solid #f0f1f4', marginBottom: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                  <span style={{ fontSize: 12.5, fontWeight: 650 }}>📎 剪辑素材</span>
                    <span style={{ fontSize: 11, color: '#9498a6' }}>CTA 落地页 / 画中画 / BGM / 音效 / 旁白…都从这里上传</span>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  <input data-testid="edit-asset-input" ref={editAssetRef} type="file" accept="image/*,video/*,audio/*" multiple style={{ display: 'none' }} onChange={onEditAssetPick} />
                  <button data-testid="edit-upload-button" type="button" onClick={pickEditAssets}
                    style={{ border: '1.5px dashed #c9cbe0', background: '#fafbff', borderRadius: 9, padding: '6px 12px', fontSize: 12, cursor: 'pointer', color: '#533afd', fontWeight: 600 }}>⊕ 上传素材</button>
                  {editAssets.map((a, i) => (
                    <span key={i} data-testid={i === editAssets.findIndex((x) => x.type === 'video') ? 'edit-source-chip' : 'edit-attachment-chip'} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, border: '1px solid #d9dcff', background: '#eef0ff', borderRadius: 9, padding: '5px 9px', fontSize: 11.5, color: '#1c1d22', maxWidth: 220 }}>
                      <span>{a.type === 'video' ? '🎬' : a.type === 'audio' ? '🎵' : '🖼'}</span>
                      {!a.uploading && <b style={{ color: '#533afd', fontSize: 10.5 }}>{i === editAssets.findIndex((x) => x.type === 'video') ? '主视频' : '附件'}</b>}
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.uploading ? '上传中…' : a.label}</span>
                      {!a.uploading && <span onClick={() => removeEditAsset(i)} style={{ cursor: 'pointer', color: '#9498a6', fontWeight: 700 }}>✕</span>}
                    </span>
                  ))}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '10px 0 8px' }}>
                  <span style={{ fontSize: 12.5, fontWeight: 650 }}>📄 CTA落地页素材</span>
                  <span style={{ fontSize: 11, color: '#9498a6' }}>独立指定结尾拼接/替换使用的落地页视频</span>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  <input data-testid="edit-cta-input" ref={editCtaRef} type="file" accept="video/*" style={{ display: 'none' }} onChange={onEditCtaPick} />
                  <button data-testid="edit-cta-upload-button" type="button" onClick={pickEditCtaAsset}
                    style={{ border: '1.5px dashed #c9cbe0', background: '#fff8f0', borderRadius: 9, padding: '6px 12px', fontSize: 12, cursor: 'pointer', color: '#b45309', fontWeight: 600 }}>⊕ 上传CTA落地页素材</button>
                  {editCtaAsset && (
                    <span data-testid="edit-cta-chip" style={{ display: 'inline-flex', alignItems: 'center', gap: 5, border: '1px solid #fed7aa', background: '#fff7ed', borderRadius: 9, padding: '5px 9px', fontSize: 11.5, color: '#1c1d22', maxWidth: 260 }}>
                      <span>📄</span>
                      {!editCtaAsset.uploading && <b style={{ color: '#b45309', fontSize: 10.5 }}>CTA</b>}
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{editCtaAsset.uploading ? '上传中…' : editCtaAsset.label}</span>
                      {!editCtaAsset.uploading && <span onClick={() => setEditCtaAsset(null)} style={{ cursor: 'pointer', color: '#9498a6', fontWeight: 700 }}>✕</span>}
                    </span>
                  )}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '10px 0 8px' }}>
                  <span style={{ fontSize: 12.5, fontWeight: 650 }}>🖼️ 参考图片</span>
                  <span style={{ fontSize: 11, color: '#9498a6' }}>请在视频中截图参考帧后上传 · 只识别参数,不会直接进成片</span>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  <input data-testid="edit-reference-image-input" ref={editReferenceRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={onEditReferencePick} />
                  <button data-testid="edit-reference-image-upload-button" type="button" onClick={pickEditReference}
                    style={{ border: '1.5px dashed #c9cbe0', background: '#fffdf7', borderRadius: 9, padding: '6px 12px', fontSize: 12, cursor: 'pointer', color: '#b7791f', fontWeight: 600 }}>⊕ 上传参考图片</button>
                  {editReferenceImage && (
                    <span data-testid="edit-reference-image-chip" style={{ display: 'inline-flex', alignItems: 'center', gap: 5, border: '1px solid #f4d49a', background: '#fff7e8', borderRadius: 9, padding: '5px 9px', fontSize: 11.5, color: '#1c1d22', maxWidth: 260 }}>
                      <span>🖼️</span>
                      {!editReferenceImage.uploading && <b style={{ color: '#b7791f', fontSize: 10.5 }}>参考图片</b>}
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{editReferenceImage.uploading ? '上传中…' : editReferenceImage.label}</span>
                      {!editReferenceImage.uploading && <span onClick={() => setEditReferenceImage(null)} style={{ cursor: 'pointer', color: '#9498a6', fontWeight: 700 }}>✕</span>}
                    </span>
                  )}
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
	                  {REF_IMAGE_ACTIONS.map(([id, ic, label]) => {
	                    const on = selectedReferenceActionIds.has(id);
	                    return (
	                      <button key={id} data-testid={`ref-capability-${id}`} type="button" onClick={() => toggleReferenceAction(id)} title={editUploadPending ? '素材还在上传中，请等待上传成功后再操作' : undefined}
	                        style={{ border: `1px solid ${on ? '#8b73ff' : '#e4e5ea'}`, background: on ? '#f0edff' : '#fff', borderRadius: 16, padding: '5px 10px', fontSize: 12, cursor: editUploadPending ? 'wait' : 'pointer', color: on ? '#533afd' : '#1c1d22', fontWeight: on ? 700 : 500, opacity: editUploadPending ? 0.72 : 1 }}>
	                        {ic} {label}
	                      </button>
	                    );
	                  })}
	                  <button data-testid="analyze-reference-image" type="button" disabled={agentBusy} onClick={analyzeReferenceImage} title={editUploadPending ? '素材还在上传中，请等待上传成功后再操作' : undefined}
	                    style={{ border: '1px solid #22a35a', background: '#ecfdf3', borderRadius: 16, padding: '5px 12px', fontSize: 12, cursor: agentBusy ? 'not-allowed' : editUploadPending ? 'wait' : 'pointer', color: '#11883a', fontWeight: 750, opacity: editUploadPending ? 0.72 : 1 }}>
	                    {agentBusy ? '识别中…' : '识别参数'}
	                  </button>
                </div>
              </div>
            )}
            {editMode && (
              <div style={{ display: 'grid', gap: 8, padding: '0 0 10px' }}>
                <div style={{ display: 'grid', gap: 6 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontSize: 12.5, fontWeight: 750 }}>🧩 通用动作</span>
                    <span style={{ fontSize: 11, color: '#9498a6' }}>可和特效、音频自由搭配</span>
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {GENERAL_EDIT_ACTIONS.map(([key, ic, t, promptText]) => (
                      <button key={t} data-testid="edit-action-chip" data-action={key} type="button" onClick={() => setPrompt((p) => (p ? p + '；' : '') + promptText)}
                        style={{ border: '1px solid #e4e5ea', background: '#fff', borderRadius: 16, padding: '5px 11px', fontSize: 12, cursor: 'pointer', color: '#1c1d22' }}>{ic} {t}</button>
                    ))}
                  </div>
                </div>
                <div style={{ borderTop: '1px solid #eef0f5', paddingTop: 8, display: 'grid', gap: 6 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontSize: 12.5, fontWeight: 750 }}>⚡ 特效</span>
                    <span style={{ fontSize: 11, color: '#9498a6' }}>转场效果和内置音效分开选择</span>
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: '#6f7280' }}>
                      转场
                      <select data-testid="edit-effect-select" defaultValue="" onChange={(e) => {
                        const action = VISUAL_EFFECT_ACTIONS.find(([key]) => key === e.currentTarget.value);
                        if (action) setPrompt((p) => (p ? p + '；' : '') + action[2]);
                        e.currentTarget.value = '';
                      }} style={{ border: '1px solid #e5defc', background: '#fbf9ff', borderRadius: 8, padding: '5px 9px', fontSize: 12, color: '#3b2d79', minWidth: 150, cursor: 'pointer' }}>
                        <option value="">选择转场效果</option>
                        {VISUAL_EFFECT_ACTIONS.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                      </select>
                    </label>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: '#6f7280' }}>
                      音效
                      <select data-testid="edit-sfx-select" defaultValue="" onChange={(e) => {
                        const action = BUILTIN_SFX_ACTIONS.find(([key]) => key === e.currentTarget.value);
                        if (action) setPrompt((p) => (p ? p + '；' : '') + action[2]);
                        e.currentTarget.value = '';
                      }} style={{ border: '1px solid #d8e8ff', background: '#f6fbff', borderRadius: 8, padding: '5px 9px', fontSize: 12, color: '#174c83', minWidth: 150, cursor: 'pointer' }}>
                        <option value="">选择内置音效</option>
                        {BUILTIN_SFX_ACTIONS.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                      </select>
                    </label>
                  </div>
                </div>
                <div style={{ borderTop: '1px solid #eef0f5', paddingTop: 8, display: 'grid', gap: 6 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontSize: 12.5, fontWeight: 750 }}>🎧 音频</span>
                    <span style={{ fontSize: 11, color: '#9498a6' }}>先点上方「上传素材」上传 mp3/wav/m4a；这里选择 BGM、旁白或独立音效</span>
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {AUDIO_MATERIAL_ACTIONS.map(([key, ic, label, promptText]) => (
                      <button key={key} data-testid="edit-audio-chip" data-action={key} type="button" onClick={() => setPrompt((p) => (p ? p + '；' : '') + promptText)}
                        style={{ border: '1px solid #d9eadc', background: '#f7fff8', borderRadius: 16, padding: '5px 11px', fontSize: 12, cursor: 'pointer', color: '#155c2e' }}>{ic} {label}</button>
                    ))}
                  </div>
                </div>
              </div>
            )}
            <div className="athread">
              {agentMsgs.length === 0 && <div className="ahint">{editMode ? '✂️ 先上传主素材视频；可上传参考图片并勾选能力后点「识别参数」，也可以补一句怎么剪。我出编辑单你确认再执行，成片自动进编辑库并以 _edit 命名。' : '💬 说你想创作什么，我先给方案卡，你确认再生成（即梦式）。多轮可「调更冷/换竖屏/做成视频」。'}</div>}
              {agentMsgs.map((m, i) => (
                <div key={i} className={`am ${m.role}`}>
                  <div className="ab">
                    {m.content}
                    {m.plan ? (
                      m.plan.kind === 'edit' ? (
                        <div className="pcard">
                          <div className="ph">✂️ 后期剪辑方案 · 对选中视频 · 确认即剪</div>
                          <ReferenceImageStyleCard style={m.plan.reference_image_style} />
                          {m.plan.reference_style && (
                            <div style={{ border: '1px solid #efe7ff', background: '#fbf8ff', borderRadius: 8, padding: 9, marginBottom: 8, display: 'grid', gap: 6 }}>
                              <div style={{ fontSize: 12, fontWeight: 750, color: '#533afd' }}>🎞️ 参考风格分析 · 目标 100% 还原</div>
                              <div style={{ fontSize: 12, color: '#3b3d46', lineHeight: 1.45 }}>{String(m.plan.reference_style.summary || '').slice(0, 240)}</div>
                              {m.plan.reference_style.reference_analysis && (
                                <div style={{ border: '1px solid #ebe7ff', background: '#fff', borderRadius: 7, padding: 7, display: 'grid', gap: 4 }}>
                                  <div style={{ fontSize: 11.5, color: '#533afd', fontWeight: 700 }}>多模态分析 · {String(m.plan.reference_style.reference_analysis.model || 'VL')}</div>
                                  <div style={{ fontSize: 11.5, color: '#555866', lineHeight: 1.42 }}>{String(m.plan.reference_style.reference_analysis.visual_summary || '').slice(0, 220)}</div>
                                  {Array.isArray(m.plan.reference_style.reference_analysis.detected_elements) && m.plan.reference_style.reference_analysis.detected_elements.length > 0 && (
                                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                                      {m.plan.reference_style.reference_analysis.detected_elements.slice(0, 5).map((x: any, k: number) => <span key={k} className="kv">{String(x).slice(0, 28)}</span>)}
                                    </div>
                                  )}
                                  <SubtitleVisualCard visual={m.plan.reference_style.reference_analysis.subtitle_visual} />
                                </div>
                              )}
                              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                                <span className="kv">预计还原度 <b>{Math.round(Number(m.plan.reference_style.estimated_fidelity || 0) * 100)}%</b></span>
                                {(m.plan.reference_style.capability_map || []).slice(0, 4).map((x: any, k: number) => <span key={k} className="kv">{x.feature}:{x.support}</span>)}
                              </div>
                              {m.plan.reference_style.derived_edit_prompt && (
                                <div style={{ border: '1px solid #ebe7ff', background: '#fbfaff', borderRadius: 7, padding: 7, display: 'grid', gap: 4 }}>
                                  <div style={{ fontSize: 11.5, color: '#533afd', fontWeight: 700 }}>反推剪辑 Prompt</div>
                                  <div style={{ fontSize: 11.5, color: '#555866', lineHeight: 1.42, whiteSpace: 'pre-wrap' }}>{String(m.plan.reference_style.derived_edit_prompt || '').slice(0, 520)}</div>
                                </div>
                              )}
                              {Array.isArray(m.plan.reference_style.gap_fill_plan) && m.plan.reference_style.gap_fill_plan.length > 0 && (
                                <div style={{ display: 'grid', gap: 4 }}>
                                  {m.plan.reference_style.gap_fill_plan.slice(0, 3).map((g: any, k: number) => (
                                    <div key={k} style={{ fontSize: 11.5, color: '#737684' }}>缺口{k + 1}: {String(g.gap || '').slice(0, 70)} · {String(g.strategy || '').slice(0, 90)}</div>
                                  ))}
                                </div>
                              )}
                              {Array.isArray(m.plan.reference_style.material_matches) && m.plan.reference_style.material_matches.length > 0 && (
                                <div style={{ display: 'grid', gap: 4 }}>
                                  <div style={{ fontSize: 11.5, color: '#533afd', fontWeight: 700 }}>素材匹配</div>
                                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                                    {m.plan.reference_style.material_matches.slice(0, 6).map((x: any, k: number) => <span key={k} className="kv">{String(x.role || '').slice(0, 16)}:{String(x.label || '').slice(0, 24)}</span>)}
                                  </div>
                                </div>
                              )}
                              {Array.isArray(m.plan.reference_style.edit_timeline) && m.plan.reference_style.edit_timeline.length > 0 && (
                                <div style={{ display: 'grid', gap: 4 }}>
                                  <div style={{ fontSize: 11.5, color: '#533afd', fontWeight: 700 }}>编辑时间线</div>
                                  {m.plan.reference_style.edit_timeline.slice(0, 6).map((x: any, k: number) => (
                                    <div key={k} style={{ fontSize: 11.5, color: '#555866', lineHeight: 1.35 }}>
                                      {String(x.time || '').slice(0, 18)} · {editModuleLabel(String(x.module || ''))} · {String(x.intent || '').slice(0, 70)}
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}
                          <div className="pb" data-testid="edit-plan-steps">{(m.plan.steps || []).map((s, k) => <span key={k} className="kv" title={summarizeEditConfig(s.config)}>{k + 1}. {editModuleLabel(s.module)}{summarizeEditConfig(s.config) ? ` · ${summarizeEditConfig(s.config)}` : ''}</span>)}</div>
                          <div className="pf">
                            <button onClick={() => flash('想改直接说，如「字幕大一点/换红色」')}>调整</button>
                            <button data-testid="confirm-edit" className="go" disabled={agentBusy || !(m.plan.steps || []).length} onClick={() => confirmPlan(m.plan as AgentPlan, i)}>✓ 确认剪辑</button>
                          </div>
                        </div>
                      ) : (
                      <div className="pcard">
                        <div className="ph">{m.plan.kind === 'video' ? '🎬' : '🖼'} 生成方案 · 确认即生成</div>
                        <div className="pb">
                          <span className="kv">类型 <b>{m.plan.kind === 'video' ? '视频' : '图片'}</b></span>
                          <span className="kv">模型 <b>{(m.plan.model || '').startsWith('doubao') ? 'Seedance' : (m.plan.model || '')}</b></span>
                          {m.plan.kind === 'video' ? <><span className="kv">{m.plan.ratio}</span><span className="kv">{m.plan.duration}s</span><span className="kv">{m.plan.resolution}</span></> : <span className="kv">{m.plan.size}</span>}
                        </div>
                        <div className="pp">{m.plan.prompt}</div>
                        <div className="pf"><button onClick={() => flash('想改直接说，如「换竖屏/调更冷」')}>调整</button><button className="go" disabled={agentBusy} onClick={() => confirmPlan(m.plan as AgentPlan, i)}>✓ 确认生成</button></div>
                      </div>
                      )
                    ) : null}
                    {m.resultTaskId ? (() => { const t = tasks.find((x) => x._id === m.resultTaskId); if (!t) return null; return <div className="ares">{t.status === 'completed' ? <Outputs t={t} /> : <div className="bar"><i style={{ width: `${t.progress}%` }} /></div>}</div>; })() : null}
                  </div>
                </div>
              ))}
              {agentBusy && <div className="am assistant"><div className="ab">思考中…</div></div>}
            </div>
            <div className="acompose">
              <textarea data-testid={editMode ? 'edit-agent-prompt' : 'agent-prompt'} className="ta" value={prompt} placeholder={editMode ? '说怎么剪:第几秒 → 对什么 → 怎么改…(勾选右侧历史视频做源)· Enter 发送 / Shift+Enter 换行' : '和 Agent 一起创作…· Enter 发送 / Shift+Enter 换行'} onChange={(e) => setPrompt(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); agentSend(); } }} />
              <button data-testid={editMode ? 'edit-agent-send' : 'agent-send'} className="asend" disabled={agentBusy} onClick={agentSend}>↑</button>
            </div>
          </div>
        )}
      </div>

      {/* 中：画布 */}
      <div className="canvas">
        <div className="cvh">🎨 画布 {sel ? `· ${sel.kind === 'video' ? '视频' : '图片'}` : ''}</div>
        <div className="stage">
          {!sel ? <div className="blank"><div className="big">🎨</div><div>还没有作品 · 左侧生成，或从右侧历史点开</div></div>
            : sel.status === 'completed' ? <BigOutput t={sel} />
              : sel.status === 'failed' ? <div className="blank"><div className="big">⚠️</div><div>生成失败：{sel.error}</div></div>
                : <div className="blank"><div className="spin" /><div>{sel.status === 'queued' ? '排队中…' : `生成中 ${Math.round(sel.progress)}%`}</div><div style={{ fontSize: 11, opacity: 0.6, marginTop: 4 }}>已等 {elapsedStr(sel)} · {etaHint(sel)}</div>{(sel.status === 'queued' || sel.status === 'running') && <button className="cancel" onClick={() => cancel(sel._id)}>取消</button>}</div>}
        </div>
        {sel && !editMode && (
          <div className="cvchat">
            <div className="cvchat-row">
              <span className="cvchat-spark">✦</span>
              <input className="cvchat-in" placeholder="和 AI 说怎么改：调更冷 · 换竖屏 · 做成视频 · 加字幕…" value={canvasChat}
                onChange={(e) => setCanvasChat(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) canvasAgentSend(); }} />
              <button className="cvchat-send" disabled={agentBusy || !canvasChat.trim()} onClick={canvasAgentSend}>{agentBusy ? '…' : '↑'}</button>
            </div>
            {(() => {
              const la = [...agentMsgs].reverse().find((m) => m.role === 'assistant');
              if (!la) return null;
              return (
                <div className="cvchat-reply">
                  <div className="cvchat-rt">{la.content}</div>
                  {la.plan && <button className="cvchat-go" disabled={agentBusy} onClick={() => confirmPlan(la.plan as AgentPlan, agentMsgs.indexOf(la))}>✓ 确认生成</button>}
                </div>
              );
            })()}
          </div>
        )}
        {sel && sel.status === 'completed' && (
          <div className="cvacts">
            <button onClick={() => downloadOutput(sel)}>下载</button>
            {editMode && sel.mode === 'edit' && <button data-testid="open-post-edit-timeline" onClick={() => openPostEditTimeline(sel)}>二次剪辑轨道</button>}
            {/* 后期剪辑模式:只保留下载,隐藏所有会触发生成的入口(二次编辑/图生视频/重新生成) */}
            {!editMode && <button onClick={() => loadIntoConsole(sel)}>二次编辑</button>}
            {!editMode && caps.video && sel.kind === 'video' && sel.outputs?.[0] && <button onClick={() => setEditSrc(sel.outputs[0])}>✂️ 后期</button>}
            {!editMode && caps.video && sel.kind === 'image' && <button onClick={() => toVideoFrom(sel)}>🎬 图生视频</button>}
            {!editMode && <button onClick={() => regen(sel)}>重新生成</button>}
          </div>
        )}
        {/* 最近成片缩略带 */}
        <div className="filmstrip">
          {tasks.slice(0, 12).map((t) => (
            <div key={t._id} className={`fs ${t._id === sel?._id ? 'on' : ''} ${t.kind}`} onClick={() => setSelId(t._id)} title={t.prompt}
              style={t.kind === 'image' && t.outputs?.[0] ? { backgroundImage: `url(${t.outputs[0]})`, backgroundSize: 'cover' } : undefined}>
              {t.status !== 'completed' && <span className="fsst">{t.status === 'failed' ? '✕' : t.kind === 'video' ? '▶' : '…'}</span>}
            </div>
          ))}
        </div>
      </div>

      {/* 右：资产库 / 历史 */}
      <div className="side">
        <div className="stabs">
          <button className={rightTab === 'history' ? 'on' : ''} onClick={() => setRightTab('history')}>🕓 历史</button>
          <button className={rightTab === 'edits' ? 'on' : ''} onClick={() => setRightTab('edits')}>✂️ 编辑库</button>
          <button className={rightTab === 'assets' ? 'on' : ''} onClick={() => setRightTab('assets')}>🗂 资产库</button>
        </div>
        {rightTab !== 'assets' ? (
          <div className="hist">
            {rightTab === 'history'
              ? <div className="histsum">💰 本次累计 {allReal ? '' : '≈ '}<b>{fmtCNY(totalCost)}</b>{totalTokens ? ` · ${totalTokens.toLocaleString()} tokens` : ''}{active.length ? ` · ${active.length} 个进行中` : ''}<span className="histsum-note">（{allReal ? '按真实 token' : '部分估算'}，非账单）</span></div>
              : <div className="histsum">✂️ 编辑库 · 后期剪辑成片(_edit)<span className="histsum-note">与原始视频分开存放</span></div>}
            {selectedIds.size > 0 && <div className="picksum">✅ 已选 {selectedIds.size} 个<button onClick={downloadBatch}>⬇ 批量下载</button><button onClick={() => setSelectedIds(new Set())}>清除</button></div>}
            {(() => { const listTasks = tasks.filter((t) => rightTab === 'edits' ? t.mode === 'edit' : t.mode !== 'edit'); return (<>
            {listTasks.length === 0 && <div className="empty">{rightTab === 'edits' ? '还没有剪辑成片 · 去「后期剪辑」剪一个' : '还没有创作 · 生成后出现在这里'}</div>}
            <ErrorBoundary label="history-list" fallback={<div className="empty">列表渲染出错了 · 刷新可恢复</div>}>
            {listTasks.map((t) => (
              <div key={t._id} className={`hrow ${t._id === sel?._id ? 'on' : ''} ${selectedIds.has(t._id) ? 'picked' : ''}`} onClick={() => { setSelId(t._id); if (editMode && t.status === 'completed') toggleSelect(t._id); }}>
                {t.status === 'completed' && <input type="checkbox" className="hpick" checked={selectedIds.has(t._id)} onClick={(e) => e.stopPropagation()} onChange={() => toggleSelect(t._id)} title={editMode ? '选为剪辑源(点卡片同效)' : '选中给 AI（可多选）'} />}
                <div className={`hth ${t.kind}`} style={t.kind === 'image' && t.outputs?.[0] ? { backgroundImage: `url(${t.outputs[0]})`, backgroundSize: 'cover' } : undefined}><span>{t.status === 'completed' ? (t.kind === 'video' ? '▶' : 'IMG') : t.status === 'failed' ? '✕' : '…'}</span></div>
                <div className="hinfo"><div className="hp">{(t as any).name || t.prompt || '（参考创作）'}</div><div className="hm">{t.mode === 'edit' ? '✂️ 剪辑成片' : modelLabel(t.kind === 'video' ? VIDEO_MODELS : IMAGE_MODELS, t.model)} · {t.status}{(t.status === 'queued' || t.status === 'running') ? ` · 已等 ${elapsedStr(t)}` : ''}{billable(t) ? ` · ${taskCost(t).real ? '' : '≈'}${fmtCNY(taskCost(t).value)}` : ''}{t.batch_id ? ' · 批量' : ''}</div>
                  <div className="hacts" onClick={(e) => e.stopPropagation()}>
                    {t.status === 'completed' && t.outputs?.[0] && <button onClick={() => downloadOutput(t)}>⬇ 下载</button>}
                    {t.mode === 'edit' && <button data-testid="edit-operation-record" onClick={() => setEditOperationTask(t)}>操作记录</button>}
                    {t.status === 'completed' && t.mode === 'edit' && <button data-testid="open-post-edit-timeline-row" onClick={() => openPostEditTimeline(t)}>二次剪辑轨道</button>}
                    {t.mode !== 'edit' && <button onClick={() => loadIntoConsole(t)}>二次编辑</button>}
                    {t.mode !== 'edit' && <button onClick={() => regen(t)}>重生成</button>}
                    {t.mode !== 'edit' && caps.video && t.kind === 'image' && <button onClick={() => toVideoFrom(t)}>图生视频</button>}
                  </div>
                </div>
              </div>
            ))}
            </ErrorBoundary>
            </>); })()}
          </div>
        ) : (
          <div className="assets">
            <div className="drop" onClick={pickFiles}>⬆️ 上传素材 → 自动入库</div>
            {caps.video && <div className="drop edit" onClick={() => setEditSrc('')}>✂️ 后期剪辑 → 上传视频或选素材</div>}
            <div className="agrid">
              {assets.filter((a) => a.kind !== 'person').length === 0 && <div className="empty" style={{ gridColumn: '1/3' }}>暂无素材</div>}
              {assets.filter((a) => a.kind !== 'person').map((a) => (
                <div key={a._id} className={`asset ${a.kind}`} onClick={() => addRefFromAsset(a)} title={a.default_prompt}>
                  <div className="ath" style={a.kind === 'image' && a.url ? { backgroundImage: `url(${a.url})`, backgroundSize: 'cover' } : undefined}>{a.kind === 'video' ? '🎬' : a.kind === 'audio' ? '🎵' : ''}</div>
                  <div className="anm">{a.name}</div>
                  {caps.video && a.kind === 'video' && a.url && <button className="aedit" onClick={(e) => { e.stopPropagation(); setEditSrc(a.url); }} title="后期剪辑">✂️</button>}
                </div>
              ))}
            </div>
            <div className="rpsec">
              <div className="rpban">🔒 真人/私域人像须火山审核通过才能用于生成。<button onClick={applyRealPerson}>申请接入真人 →</button></div>
              {people.map((p) => (
                <div key={p._id} className="prow">
                  <div className="pth" style={p.photo_urls?.[0] ? { backgroundImage: `url(${p.photo_urls[0]})`, backgroundSize: 'cover' } : undefined}><span className={`pst ${p.status}`}>{p.status === 'approved' ? '✅' : p.status === 'rejected' ? '✕' : '🔒'}</span></div>
                  <div className="pinfo"><div className="pn">{p.name}</div><div className="ps">{p.status === 'approved' ? '可引用' : p.status === 'rejected' ? '已驳回' : '审核中'}</div>
                    {role === 'admin' && p.status !== 'approved' && p.status !== 'rejected' && <div className="pacts"><button onClick={() => reviewPerson(p, 'approve')}>通过</button><button onClick={() => reviewPerson(p, 'reject')}>驳回</button></div>}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* 真人弹窗 */}
      {rpOpen && (
        <div className="rp-scrim" onClick={() => setRpOpen(false)}>
          <div className="rp-modal" onClick={(e) => e.stopPropagation()}>
            <div className="rp-h"><span>🔒 申请接入真人形象</span><span className="x" onClick={() => setRpOpen(false)}>✕</span></div>
            <div className="rp-body">
              <div className="rp-lab">形象名称</div>
              <input className="rp-in" value={rpName} onChange={(e) => setRpName(e.target.value)} placeholder="如：代言人A" autoFocus />
              <div className="rp-lab">真人照片 · 本地导入 或 资产库选</div>
              <div className="rp-photos">
                {rpPhotos.map((p, i) => <div key={i} className="rp-ph" style={{ backgroundImage: `url(${p.thumb})` }}><span className="rx" onClick={() => setRpPhotos((x) => x.filter((_, j) => j !== i))}>✕</span></div>)}
                <div className="rp-add" onClick={() => rpFileRef.current?.click()}>📁<small>本地</small></div>
                <div className="rp-add" onClick={() => setRpAssetPick((v) => !v)}>🗂<small>资产库</small></div>
              </div>
              {rpAssetPick && (
                <div className="rp-grid">
                  {assets.filter((a) => a.kind === 'image').length === 0 && <div className="empty" style={{ gridColumn: '1/5' }}>资产库暂无图片</div>}
                  {assets.filter((a) => a.kind === 'image').map((a) => <div key={a._id} className="rp-pick" style={{ backgroundImage: `url(${a.url})` }} onClick={() => { setRpPhotos((p) => [...p, { url: a.url, thumb: a.url, label: a.name }]); setRpAssetPick(false); }} />)}
                </div>
              )}
              <div className="rp-tip">须经火山方舟人物审核通过（§5.2.0）。提交后管理员审核。</div>
            </div>
            <div className="rp-foot"><button onClick={() => setRpOpen(false)}>取消</button><button className="go" onClick={rpSubmit}>提交审核</button></div>
          </div>
        </div>
      )}

      {editOperationTask && (
        <div className="rp-scrim" data-testid="edit-operation-modal" onClick={() => setEditOperationTask(null)}>
          <div className="rp-modal" style={{ width: 560 }} onClick={(e) => e.stopPropagation()}>
            <div className="rp-h"><span>✂️ 后期剪辑操作记录</span><span className="x" onClick={() => setEditOperationTask(null)}>✕</span></div>
            <div className="rp-body">
              <EditOperationRecord task={editOperationTask} />
            </div>
            <div className="rp-foot"><button className="go" onClick={() => setEditOperationTask(null)}>关闭</button></div>
          </div>
        </div>
      )}

      {toast && <div className="toast">{toast}</div>}
      {timelineWorkbench && (() => {
        const { task, revision } = timelineWorkbench;
        return (
          <EditTimelineWorkbench
            sourceUrl={revision.previewUrl || revision.sourceVideoUrl}
            sourceName={`当前成片: ${(task as any).name || task.prompt || task._id}`}
            steps={revision.steps}
            assets={editTimelineAssets()}
            saveLabel="保存并重新剪辑"
            onClose={() => setTimelineWorkbench(null)}
            onSave={(clips, generatedSteps) => {
              void submitTimelineRevision(task, revision, clips, generatedSteps);
            }}
          />
        );
      })()}
      {editSrc !== null && <EditPanel sourceUrl={editSrc || undefined} onClose={() => setEditSrc(null)} />}
    </div>
  );
}

function Outputs({ t }: { t: Task }) {
  if (!t.outputs?.length) return <div className="noout">无产物</div>;
  if (t.kind === 'video') return <video className="vid" src={t.outputs[0]} controls preload="metadata" />;
  return <div className="grid">{t.outputs.map((u, i) => <img key={i} src={u} alt={`#${i + 1}`} loading="lazy" />)}</div>;
}
function BigOutput({ t }: { t: Task }) {
  if (!t.outputs?.length) return <div className="blank"><div className="big">📭</div><div>无产物</div></div>;
  if (t.kind === 'video') return <video className="bigvid" src={t.outputs[0]} controls preload="metadata" />;
  return <img className="bigimg" src={t.outputs[0]} alt="result" />;
}

const CSS = `
.app{display:grid;grid-template-columns:62px 380px minmax(0,1fr) 320px;height:100vh;background:#f7f8fa;color:#1c1d22;font-size:14px;letter-spacing:-.01em}
@media(max-width:1280px){.app{grid-template-columns:62px 340px 1fr}.side{display:none}}
.rail{background:#fff;border-right:1px solid #ebecef;display:flex;flex-direction:column;align-items:center;padding:12px 0;gap:4px}
.logo{width:34px;height:34px;border-radius:9px;background:linear-gradient(135deg,#5b8cff,#7c6df2);color:#fff;font-weight:800;display:flex;align-items:center;justify-content:center;margin-bottom:12px}
.rail .it{width:46px;padding:8px 0;border-radius:11px;display:flex;flex-direction:column;align-items:center;gap:3px;cursor:pointer;color:#86888f}
.rail .it.on{background:rgba(83,58,253,.08);color:#533afd}
.rail .it .ic{font-size:18px}.rail .it .lb{font-size:10px}
.badge{position:absolute;top:-5px;right:-8px;min-width:15px;height:15px;padding:0 3px;border-radius:8px;background:#ea2261;color:#fff;font-size:9px;font-weight:700;display:flex;align-items:center;justify-content:center;border:1.5px solid #fff}
.rail .sp{flex:1}
.octo{display:flex;flex-direction:column;align-items:center;gap:2px;cursor:pointer;color:#86888f}
.octo .o{width:30px;height:30px;border-radius:8px;background:linear-gradient(135deg,#34d399,#10b981);color:#fff;display:flex;align-items:center;justify-content:center}.octo .b{font-size:8px;max-width:50px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.console{background:#fff;border-right:1px solid #ebecef;display:flex;flex-direction:column;overflow:hidden}
.chead{display:flex;gap:8px;padding:14px;border-bottom:1px solid #ebecef;flex-wrap:wrap}
.seg{display:inline-flex;background:#f3f4f6;border-radius:9px;padding:3px;gap:2px}
.seg button{border:none;background:transparent;font:inherit;font-size:12.5px;font-weight:600;color:#86888f;padding:6px 11px;border-radius:7px;cursor:pointer}
.seg button.on{background:#fff;color:#533afd;box-shadow:0 1px 2px rgba(20,22,28,.06)}
.form,.agent{flex:1;overflow:auto;padding:14px;display:flex;flex-direction:column}
.lab{font-size:11px;font-weight:700;letter-spacing:.04em;color:#a7a9b0;text-transform:uppercase;margin:14px 0 8px}.lab:first-child{margin-top:0}
.modes{display:grid;grid-template-columns:1fr 1fr;gap:7px}
.mode{border:1.5px solid #ebecef;border-radius:10px;padding:9px;text-align:center;cursor:pointer}
.mode.on{border-color:#533afd;background:rgba(83,58,253,.06)}
.mode .e{font-size:16px}.mode .n{font-size:11.5px;font-weight:600;margin-top:2px}
.refrow{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px}
.rchip{font-size:11px;background:#eef0f3;border-radius:7px;padding:4px 8px;display:inline-flex;gap:5px;align-items:center}.rchip span{cursor:pointer;color:#86888f}
.addref{font-size:11.5px;font-weight:600;color:#533afd;border:1.5px dashed #cdd0fb;border-radius:7px;padding:4px 10px;cursor:pointer}
.ta{width:100%;border:1.5px solid #dcdee3;border-radius:11px;padding:11px;font:inherit;font-size:14px;resize:vertical;min-height:84px;background:#fff}
.ta:focus{outline:none;border-color:#533afd}
.grid2{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.grid2 label{font-size:11px;font-weight:600;color:#43454d;display:flex;flex-direction:column;gap:4px}
.grid2 select{border:1.5px solid #dcdee3;border-radius:8px;padding:8px;font:inherit;font-size:12.5px;background:#fff}
.gen{margin-top:16px;width:100%;border:none;border-radius:11px;padding:12px;background:#533afd;color:#fff;font:inherit;font-size:14px;font-weight:700;cursor:pointer}
.gen:disabled{background:#cdd0fb;cursor:not-allowed}
.genrow{margin-top:16px}
.genrow .gen{margin-top:0}
.estcost{display:block;margin-top:6px;text-align:center;font-size:12px;color:#6b6f76}
.genlock{margin-top:8px;font-size:12px;color:#c2410c;background:#fff7ed;border:1px solid #fed7aa;border-radius:8px;padding:7px 9px;text-align:center}
.batchbtn{margin-top:8px;width:100%;border:1px solid #dcdee3;border-radius:10px;padding:9px;background:#fff;font:inherit;font-size:12.5px;font-weight:600;color:#43454d;cursor:pointer}
.batchbox{margin-top:8px;display:flex;flex-direction:column;gap:8px}
.agent{padding:0}
.athread{flex:1;overflow:auto;padding:14px;display:flex;flex-direction:column;gap:12px}
.ahint{font-size:12.5px;color:#86888f;background:#f7f8fa;border:1px solid #ebecef;border-radius:11px;padding:12px;line-height:1.55}
.am{display:flex}.am.user{justify-content:flex-end}
.am.user .ab{background:#533afd;color:#fff;border-radius:13px 4px 13px 13px;padding:9px 12px;font-size:13px;max-width:85%}
.am.assistant .ab{background:#f3f4f6;border-radius:4px 13px 13px 13px;padding:10px 12px;font-size:13px;color:#43454d;max-width:92%}
.pcard{margin-top:9px;border:1px solid #e3e5e9;border-radius:11px;background:#fff;overflow:hidden}
.pcard .ph{padding:8px 11px;border-bottom:1px solid #ebecef;font-size:11.5px;font-weight:700}
.pcard .pb{padding:9px 11px;display:flex;flex-wrap:wrap;gap:6px}
.pcard .kv{font-size:10.5px;background:#f3f4f6;border-radius:6px;padding:3px 7px}.pcard .kv b{color:#1c1d22}
.pcard .pp{font-size:11.5px;color:#43454d;padding:0 11px 9px;line-height:1.5}
.pcard .pf{display:flex;gap:7px;padding:0 11px 11px}
.pcard .pf button{flex:1;font:inherit;font-size:11.5px;font-weight:700;border-radius:8px;padding:7px;cursor:pointer;border:1px solid #dcdee3;background:#fff;color:#43454d}
.pcard .pf button.go{background:#533afd;color:#fff;border-color:#533afd}
.ares{margin-top:9px}
.bar{height:5px;background:#eceef1;border-radius:999px;overflow:hidden}.bar i{display:block;height:100%;background:#533afd;transition:width .4s}
.acompose{border-top:1px solid #ebecef;padding:12px;display:flex;gap:8px;align-items:flex-end}
.acompose .ta{min-height:42px}
.asend{width:42px;height:42px;border-radius:11px;background:#533afd;color:#fff;border:none;font-size:17px;cursor:pointer;flex-shrink:0}
.canvas{display:flex;flex-direction:column;min-width:0;overflow:hidden}
.cvh{padding:14px 18px;font-size:13px;font-weight:700;border-bottom:1px solid #ebecef}
.stage{flex:1;display:flex;align-items:center;justify-content:center;padding:22px;overflow:auto;min-height:0}
.blank{text-align:center;color:#a7a9b0;display:flex;flex-direction:column;align-items:center;gap:10px}
.blank .big{font-size:46px}
.spin{width:34px;height:34px;border:3px solid rgba(83,58,253,.15);border-top-color:#533afd;border-radius:50%;animation:rot 1s linear infinite}@keyframes rot{to{transform:rotate(360deg)}}
.cancel{font:inherit;font-size:12px;border:1px solid #dcdee3;background:#fff;border-radius:8px;padding:6px 12px;cursor:pointer;color:#43454d}
.bigimg{max-width:100%;max-height:100%;border-radius:14px;box-shadow:0 6px 24px rgba(20,22,28,.12)}
.bigvid{max-width:100%;max-height:100%;border-radius:14px}
.cvchat{padding:12px 18px 4px}
.cvchat-row{display:flex;align-items:center;gap:9px;padding:5px 6px 5px 14px;border-radius:15px;background-image:linear-gradient(#fff,#fff),linear-gradient(95deg,#6366f1,#a855f7);background-origin:border-box;background-clip:padding-box,border-box;border:2px solid transparent;box-shadow:0 6px 22px rgba(99,102,241,.20)}
.cvchat-spark{color:#6366f1;font-size:17px;flex-shrink:0}
.cvchat-in{flex:1;border:none;outline:none;background:transparent;font:inherit;font-size:14px;padding:9px 0;color:#1c1d22}
.cvchat-in::placeholder{color:#9b9da6}
.cvchat-send{width:40px;height:40px;border-radius:11px;background:linear-gradient(135deg,#6366f1,#a855f7);color:#fff;border:none;font-size:17px;cursor:pointer;flex-shrink:0}
.cvchat-send:disabled{opacity:.45;cursor:default}
.cvchat-reply{margin-top:9px;background:#f6f5ff;border:1px solid #e7e2ff;border-radius:12px;padding:11px 13px}
.cvchat-rt{font-size:13px;line-height:1.55;color:#3a3a44;white-space:pre-wrap}
.cvchat-go{margin-top:9px;background:linear-gradient(135deg,#6366f1,#533afd);color:#fff;border:none;border-radius:9px;padding:8px 16px;font-size:13px;font-weight:600;cursor:pointer}
.cvchat-go:disabled{opacity:.5;cursor:default}
.cvacts{display:flex;gap:8px;padding:10px 18px;flex-wrap:wrap;border-top:1px solid #ebecef}
.cvacts button{font:inherit;font-size:12px;font-weight:600;border:1px solid #dcdee3;background:#fff;color:#43454d;border-radius:9px;padding:8px 13px;cursor:pointer}
.cvacts button.pri{background:#533afd;color:#fff;border-color:#533afd}
.filmstrip{display:flex;gap:8px;padding:10px 18px;overflow-x:auto;border-top:1px solid #ebecef}
.fs{width:60px;height:60px;border-radius:9px;flex-shrink:0;background:linear-gradient(135deg,#64748b,#334155);cursor:pointer;border:2px solid transparent;position:relative;display:flex;align-items:center;justify-content:center}
.fs.video{background:linear-gradient(135deg,#1c1d22,#3a3d46)}
.fs.on{border-color:#533afd}
.fsst{color:#fff;font-size:13px}
.side{background:#fff;border-left:1px solid #ebecef;display:flex;flex-direction:column;overflow:hidden}
.stabs{display:flex;gap:2px;padding:12px 12px 0}
.stabs button{flex:1;font:inherit;font-size:12.5px;font-weight:600;color:#86888f;background:transparent;border:none;padding:9px;border-radius:8px 8px 0 0;border-bottom:2px solid transparent;cursor:pointer}
.stabs button.on{color:#533afd;border-bottom-color:#533afd}
.hist,.assets{flex:1;overflow:auto;padding:10px}
.empty{text-align:center;color:#a7a9b0;font-size:12.5px;padding:30px 0}
.histsum{font-size:11px;font-weight:600;color:#533afd;background:#f3f1ff;border:1px solid #e5e0ff;border-radius:8px;padding:6px 9px;margin-bottom:8px}
.hrow{display:flex;gap:9px;padding:8px;border-radius:10px;cursor:pointer;align-items:flex-start}
.hrow:hover,.hrow.on{background:#f3f4f6}
.hrow.picked{background:#eef2ff;box-shadow:inset 0 0 0 1.5px #533afd}
.hpick{margin-top:17px;width:15px;height:15px;accent-color:#533afd;cursor:pointer;flex-shrink:0}
.picksum{font-size:11px;font-weight:600;color:#16a34a;background:#f0fdf4;border:1px solid #bbf7d0;border-radius:8px;padding:6px 9px;margin-bottom:8px;display:flex;justify-content:space-between;align-items:center;gap:8px}
.picksum button{border:none;background:none;color:#888;cursor:pointer;font-size:11px;text-decoration:underline}
.hth{width:46px;height:46px;border-radius:8px;flex-shrink:0;background:linear-gradient(135deg,#64748b,#334155);display:flex;align-items:center;justify-content:center}
.hth.video{background:linear-gradient(135deg,#1c1d22,#3a3d46)}.hth span{font-size:9px;color:#fff}
.hinfo{min-width:0;flex:1}
.hp{font-size:12px;color:#1c1d22;line-height:1.4;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.hm{font-size:10px;color:#a7a9b0;margin-top:2px}
.hacts{display:flex;gap:5px;margin-top:5px}
.hacts button{font:inherit;font-size:10px;font-weight:600;border:1px solid #e3e5e9;background:#fff;color:#64748d;border-radius:6px;padding:3px 7px;cursor:pointer}
.drop{border:1.5px dashed #dcdee3;border-radius:10px;padding:11px;text-align:center;font-size:12px;font-weight:600;color:#86888f;cursor:pointer;margin-bottom:10px}
.drop.edit{border-color:#533afd;color:#533afd;background:#f3f1ff}
.agrid{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.asset{border:1px solid #ebecef;border-radius:10px;overflow:hidden;cursor:pointer;position:relative}
.aedit{position:absolute;top:4px;right:4px;border:none;background:rgba(83,58,253,.9);color:#fff;border-radius:6px;width:22px;height:22px;cursor:pointer;font-size:11px;line-height:1}
.asset:hover{box-shadow:0 3px 10px rgba(20,22,28,.08)}
.ath{aspect-ratio:1;background:linear-gradient(135deg,#64748b,#334155);display:flex;align-items:center;justify-content:center;font-size:20px;color:#fff}
.anm{font-size:10.5px;font-weight:600;padding:5px 7px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.rpsec{margin-top:14px}
.rpban{font-size:11px;color:#43454d;background:rgba(245,158,11,.07);border:1px solid rgba(245,158,11,.25);border-radius:9px;padding:9px;line-height:1.5}
.rpban button{margin-top:7px;width:100%;font:inherit;font-size:11.5px;font-weight:700;border:1.5px solid #533afd;color:#533afd;background:#fff;border-radius:8px;padding:7px;cursor:pointer}
.prow{display:flex;gap:8px;padding:8px 0;align-items:center}
.pth{width:40px;height:40px;border-radius:8px;flex-shrink:0;background:linear-gradient(135deg,#7c6df2,#533afd);position:relative}
.pth span{position:absolute;bottom:2px;right:2px;font-size:10px}
.pinfo{flex:1;min-width:0}.pn{font-size:12px;font-weight:600}.ps{font-size:10.5px;color:#86888f}
.pacts{display:flex;gap:5px;margin-top:4px}.pacts button{font:inherit;font-size:10px;border:1px solid #dcdee3;background:#fff;border-radius:6px;padding:3px 8px;cursor:pointer}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:8px;max-width:380px}.grid img{width:100%;aspect-ratio:1;object-fit:cover;border-radius:10px}
.vid{max-width:380px;border-radius:12px}
.rp-scrim{position:fixed;inset:0;background:rgba(20,22,28,.45);z-index:80;display:flex;align-items:center;justify-content:center;padding:20px}
.rp-modal{background:#fff;border-radius:16px;width:460px;max-width:94vw;max-height:88vh;overflow:auto;box-shadow:0 16px 48px rgba(20,22,28,.22)}
.rp-h{display:flex;align-items:center;justify-content:space-between;padding:15px 18px;border-bottom:1px solid #ebecef;font-size:15px;font-weight:700}.rp-h .x{cursor:pointer;color:#86888f}
.rp-body{padding:16px 18px}
.rp-lab{font-size:12px;font-weight:600;color:#43454d;margin:12px 0 6px}.rp-lab:first-child{margin-top:0}
.rp-in{width:100%;border:1.5px solid #dcdee3;border-radius:9px;padding:9px 11px;font:inherit;font-size:14px}.rp-in:focus{outline:none;border-color:#533afd}
.rp-photos{display:flex;gap:8px;flex-wrap:wrap}
.rp-ph{width:64px;height:64px;border-radius:10px;background-size:cover;background-position:center;position:relative;border:1px solid #ebecef}
.rp-ph .rx{position:absolute;top:-6px;right:-6px;width:18px;height:18px;border-radius:50%;background:#1c1d22;color:#fff;font-size:11px;display:flex;align-items:center;justify-content:center;cursor:pointer;border:2px solid #fff}
.rp-add{width:64px;height:64px;border-radius:10px;border:1.5px dashed #dcdee3;background:#f7f8fa;display:flex;flex-direction:column;align-items:center;justify-content:center;cursor:pointer;color:#86888f;font-size:18px;gap:2px}.rp-add small{font-size:9px}
.rp-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:7px;margin-top:10px;max-height:180px;overflow:auto;padding:8px;background:#f7f8fa;border-radius:10px}
.rp-pick{aspect-ratio:1;border-radius:8px;background-size:cover;cursor:pointer;border:2px solid transparent}.rp-pick:hover{border-color:#533afd}
.rp-tip{font-size:11px;color:#86888f;margin-top:12px;line-height:1.5;background:rgba(245,158,11,.07);border:1px solid rgba(245,158,11,.25);border-radius:9px;padding:9px}
.rp-foot{display:flex;gap:9px;padding:0 18px 16px}.rp-foot button{flex:1;font:inherit;font-size:13px;font-weight:700;border-radius:10px;padding:10px;cursor:pointer;border:1px solid #dcdee3;background:#fff;color:#43454d}.rp-foot button.go{background:#533afd;color:#fff;border-color:#533afd}
.toast{position:fixed;bottom:26px;left:50%;transform:translateX(-50%);background:#1c1d22;color:#fff;font-size:13px;font-weight:600;padding:11px 18px;border-radius:11px;box-shadow:0 12px 40px rgba(20,22,28,.14);z-index:90}
.noout{color:#a7a9b0;font-size:12px}
.labsub{font-weight:500;text-transform:none;letter-spacing:0;color:#a7a9b0}
.slots{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:6px}
.slot{position:relative;width:84px;height:84px;border:1.5px dashed #cdd0fb;border-radius:11px;background:#faf9ff;background-size:cover;background-position:center;display:flex;flex-direction:column;align-items:center;justify-content:center;cursor:pointer;color:#86888f;gap:3px;overflow:hidden}
.slot.req{border-color:#f59e0b}
.slot.filled{border-style:solid;border-color:#533afd;cursor:default}
.slot .se{font-size:20px}
.slot .sl{font-size:10px;font-weight:600;text-align:center;padding:0 4px;line-height:1.2}
.slot .sx{position:absolute;top:3px;right:3px;width:18px;height:18px;border-radius:50%;background:rgba(20,22,28,.7);color:#fff;font-size:11px;display:flex;align-items:center;justify-content:center;cursor:pointer;z-index:2}
.slot .sfl{position:absolute;bottom:0;left:0;right:0;background:rgba(20,22,28,.6);color:#fff;font-size:9px;font-weight:600;padding:2px 4px;text-align:center}
.slot .svid{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;border-radius:9px;background:#000}
.slot .sup{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:5px;background:#faf9ff;font-size:10px;font-weight:600;color:#533afd}
.slot .sup .sp2{width:18px;height:18px;border:2px solid rgba(83,58,253,.2);border-top-color:#533afd;border-radius:50%;animation:rot 1s linear infinite}
.slot .saud{position:absolute;left:3px;right:3px;bottom:16px;width:calc(100% - 6px);height:22px;z-index:1}
.promptwrap{position:relative}
.polishbtn{position:absolute;right:8px;bottom:8px;font:inherit;font-size:11px;font-weight:700;border:1px solid #cdd0fb;background:#fff;color:#533afd;border-radius:8px;padding:5px 9px;cursor:pointer}
.polishbtn:disabled{opacity:.5;cursor:default}
.vopts{display:flex;gap:8px;align-items:center;margin-top:11px;flex-wrap:wrap}
.tog{display:inline-flex;align-items:center;gap:6px;font:inherit;font-size:12px;font-weight:600;color:#86888f;border:1.5px solid #ebecef;background:#fff;border-radius:9px;padding:7px 11px;cursor:pointer}
.tog .sw{width:26px;height:15px;border-radius:999px;background:#dcdee3;position:relative;transition:.2s}
.tog .sw::after{content:'';position:absolute;top:2px;left:2px;width:11px;height:11px;border-radius:50%;background:#fff;transition:.2s}
.tog.on{color:#533afd;border-color:#533afd}
.tog.on .sw{background:#533afd}.tog.on .sw::after{left:13px}
.seedf{display:inline-flex;align-items:center;gap:6px;font-size:12px;font-weight:600;color:#43454d}
.seedf input{width:74px;border:1.5px solid #dcdee3;border-radius:8px;padding:6px 8px;font:inherit;font-size:12px}
.seedf input:focus{outline:none;border-color:#533afd}
.flwarn{margin-top:11px;font-size:11.5px;color:#9a6a00;background:rgba(245,158,11,.1);border:1px solid rgba(245,158,11,.3);border-radius:9px;padding:9px 11px;line-height:1.5}
`;
