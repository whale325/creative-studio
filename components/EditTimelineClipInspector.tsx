'use client';

import type { EditTimelineClip } from '@/lib/studio/edit-timeline';

export interface EditTimelineAssetOption {
  url: string;
  label: string;
  type: 'image' | 'video' | 'audio';
  role?: string;
}

interface Props {
  clip: EditTimelineClip | null;
  assets: EditTimelineAssetOption[];
  onChange: (clip: EditTimelineClip) => void;
  onDelete: (clip: EditTimelineClip) => void;
}

const POSITION_OPTIONS = [
  'top_left',
  'top_right',
  'top_center',
  'bottom_left',
  'bottom_right',
  'bottom_center',
  'center',
  'top',
  'middle',
  'bottom',
  'auto',
];

function asInputValue(value: number | null | undefined): string {
  return typeof value === 'number' && Number.isFinite(value) ? String(value) : '';
}

function readNumber(value: string): number | null {
  if (value.trim() === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function readString(value: string): string | undefined {
  return value.trim() ? value.trim() : undefined;
}

function updateClipConfig(clip: EditTimelineClip, patch: Record<string, unknown>): EditTimelineClip {
  return { ...clip, config: { ...clip.config, ...patch } };
}

function assetAcceptsClip(asset: EditTimelineAssetOption, clip: EditTimelineClip): boolean {
  if (clip.track === 'audio') return asset.type === 'audio';
  if (clip.track === 'caption' || clip.track === 'global') return true;
  return asset.type === 'video' || asset.type === 'image';
}

export default function EditTimelineClipInspector({ clip, assets, onChange, onDelete }: Props) {
  if (!clip) {
    return (
      <div className="eti-empty">
        选择一个片段后可调整时间、素材、位置和音量。
        <style jsx>{`
          .eti-empty{border:1px dashed #d8d9e5;border-radius:10px;padding:16px;color:#8a8d99;font-size:12px;line-height:1.5;background:#fafbff}
        `}</style>
      </div>
    );
  }
  const selectableAssets = assets.filter((asset) => assetAcceptsClip(asset, clip));
  const disabledByGlobal = clip.track === 'global';

  return (
    <div className="eti">
      <div className="eti-title">
        <span>{clip.label}</span>
        <button type="button" onClick={() => onDelete(clip)}>删除</button>
      </div>
      <label className="eti-row eti-check">
        <input
          type="checkbox"
          checked={clip.enabled}
          onChange={(event) => onChange({ ...clip, enabled: event.currentTarget.checked })}
        />
        启用这个片段
      </label>
      <label className="eti-row">
        <span>开始秒</span>
        <input
          data-testid="edit-timeline-start-input"
          type="number"
          step="0.1"
          disabled={disabledByGlobal}
          value={asInputValue(clip.start)}
          onChange={(event) => onChange({ ...clip, start: readNumber(event.currentTarget.value) })}
        />
      </label>
      <label className="eti-row">
        <span>{clip.nestedPath === 'tail_replace' ? '时长秒' : '结束秒'}</span>
        <input
          data-testid="edit-timeline-end-input"
          type="number"
          step="0.1"
          disabled={disabledByGlobal}
          value={asInputValue(clip.end)}
          onChange={(event) => onChange({ ...clip, end: readNumber(event.currentTarget.value) })}
        />
      </label>
      {clip.track !== 'caption' && clip.track !== 'global' && clip.module !== 'pov_overlay' && (
        <label className="eti-row">
          <span>绑定素材</span>
          <select
            value={clip.sourceUrl || ''}
            onChange={(event) => {
              const asset = selectableAssets.find((item) => item.url === event.currentTarget.value);
              onChange({ ...clip, sourceUrl: asset?.url || '', sourceLabel: asset?.label || '' });
            }}
          >
            <option value="">未选择素材</option>
            {selectableAssets.map((asset) => (
              <option key={`${asset.type}:${asset.url}`} value={asset.url}>{asset.label}</option>
            ))}
          </select>
        </label>
      )}
      {(clip.track === 'overlay' || clip.track === 'cta') && (
        <label className="eti-row">
          <span>位置</span>
          <select value={clip.position || ''} onChange={(event) => onChange({ ...clip, position: event.currentTarget.value || undefined })}>
            <option value="">保持原参数</option>
            {POSITION_OPTIONS.map((pos) => <option key={pos} value={pos}>{pos}</option>)}
          </select>
        </label>
      )}
      {(clip.track === 'overlay' || clip.track === 'audio') && clip.module !== 'pov_overlay' && (
        <label className="eti-row">
          <span>音量</span>
          <input
            type="number"
            step="0.05"
            min="0"
            max={clip.track === 'audio' ? 2 : 1}
            value={asInputValue(clip.volume)}
            onChange={(event) => onChange({ ...clip, volume: readNumber(event.currentTarget.value) ?? undefined })}
          />
        </label>
      )}
      {clip.track === 'overlay' && clip.module !== 'pov_overlay' && (
        <label className="eti-row">
          <span>宽度比例</span>
          <input
            type="number"
            step="0.01"
            min="0"
            max="1"
            value={asInputValue(clip.widthRatio)}
            onChange={(event) => onChange({ ...clip, widthRatio: readNumber(event.currentTarget.value) ?? undefined })}
          />
        </label>
      )}
      {clip.module === 'subtitle' && (
        <div className="eti-block">
          <div className="eti-subtitle">字幕样式</div>
          <label className="eti-row">
            <span>字号比例</span>
            <input
              type="number"
              step="0.005"
              min="0.01"
              max="0.14"
              value={asInputValue(typeof clip.config.font_size_ratio === 'number' ? clip.config.font_size_ratio : null)}
              onChange={(event) => onChange(updateClipConfig(clip, { font_size_ratio: readNumber(event.currentTarget.value) ?? undefined }))}
            />
          </label>
          <label className="eti-row">
            <span>文字颜色</span>
            <input
              type="color"
              value={typeof clip.config.color === 'string' ? clip.config.color : '#ffffff'}
              onChange={(event) => onChange(updateClipConfig(clip, { color: event.currentTarget.value }))}
            />
          </label>
          <label className="eti-row">
            <span>高亮颜色</span>
            <input
              type="color"
              value={typeof clip.config.highlight_color === 'string' ? clip.config.highlight_color : '#39ff5a'}
              onChange={(event) => onChange(updateClipConfig(clip, { highlight_color: event.currentTarget.value }))}
            />
          </label>
          <label className="eti-row">
            <span>描边颜色</span>
            <input
              type="color"
              value={typeof clip.config.stroke_color === 'string' ? clip.config.stroke_color : '#000000'}
              onChange={(event) => onChange(updateClipConfig(clip, { stroke_color: event.currentTarget.value }))}
            />
          </label>
          <label className="eti-row">
            <span>描边比例</span>
            <input
              type="number"
              step="0.001"
              min="0"
              max="0.03"
              value={asInputValue(typeof clip.config.stroke_width_ratio === 'number' ? clip.config.stroke_width_ratio : null)}
              onChange={(event) => onChange(updateClipConfig(clip, { stroke_width_ratio: readNumber(event.currentTarget.value) ?? undefined }))}
            />
          </label>
          <label className="eti-row">
            <span>字幕位置</span>
          <select
            data-testid="edit-timeline-subtitle-position"
            value={typeof clip.config.position === 'string' ? clip.config.position : ''}
            onChange={(event) => onChange(updateClipConfig(clip, { position: readString(event.currentTarget.value) }))}
            >
              <option value="">保持原参数</option>
              <option value="top">top</option>
              <option value="center">center</option>
              <option value="bottom">bottom</option>
              <option value="three_fifths">three_fifths</option>
              <option value="four_fifths">four_fifths</option>
            </select>
          </label>
        </div>
      )}
      {clip.module === 'pov_overlay' && (
        <div className="eti-block">
          <div className="eti-subtitle">POV 样式</div>
          {clip.config.source !== 'generated' && (
            <label className="eti-row">
              <span>POV 文案</span>
              <input
                type="text"
                value={typeof clip.config.text === 'string' ? clip.config.text : ''}
                onChange={(event) => onChange(updateClipConfig(clip, { text: event.currentTarget.value }))}
              />
            </label>
          )}
          {clip.config.source === 'generated' && (
            <div className="eti-note">文案由 pov_generate 自动生成；这里调整叠加样式，执行时会保留生成和叠加两个步骤。</div>
          )}
          <label className="eti-row">
            <span>样式</span>
            <select
              value={typeof clip.config.variant === 'string' ? clip.config.variant : ''}
              onChange={(event) => onChange(updateClipConfig(clip, { variant: readString(event.currentTarget.value) }))}
            >
              <option value="">保持原参数</option>
              <option value="bubble">bubble</option>
              <option value="text_stroke">text_stroke</option>
              <option value="white_card">white_card</option>
            </select>
          </label>
          <label className="eti-row">
            <span>字号比例</span>
            <input
              type="number"
              step="0.005"
              min="0.01"
              max="0.14"
              value={asInputValue(typeof clip.config.font_size_ratio === 'number' ? clip.config.font_size_ratio : null)}
              onChange={(event) => onChange(updateClipConfig(clip, { font_size_ratio: readNumber(event.currentTarget.value) ?? undefined }))}
            />
          </label>
          <label className="eti-row">
            <span>最大宽度比例</span>
            <input
              type="number"
              step="0.01"
              min="0.1"
              max="1"
              value={asInputValue(typeof clip.config.max_width_ratio === 'number' ? clip.config.max_width_ratio : null)}
              onChange={(event) => onChange(updateClipConfig(clip, { max_width_ratio: readNumber(event.currentTarget.value) ?? undefined }))}
            />
          </label>
          <label className="eti-row">
            <span>文字颜色</span>
            <input
              type="color"
              value={typeof clip.config.color === 'string' ? clip.config.color : '#000000'}
              onChange={(event) => onChange(updateClipConfig(clip, { color: event.currentTarget.value }))}
            />
          </label>
          <label className="eti-row">
            <span>描边颜色</span>
            <input
              type="color"
              value={typeof clip.config.stroke_color === 'string' ? clip.config.stroke_color : '#000000'}
              onChange={(event) => onChange(updateClipConfig(clip, { stroke_color: event.currentTarget.value }))}
            />
          </label>
          <label className="eti-row">
            <span>描边比例</span>
            <input
              type="number"
              step="0.001"
              min="0"
              max="0.03"
              value={asInputValue(typeof clip.config.stroke_width_ratio === 'number' ? clip.config.stroke_width_ratio : null)}
              onChange={(event) => onChange(updateClipConfig(clip, { stroke_width_ratio: readNumber(event.currentTarget.value) ?? undefined }))}
            />
          </label>
        </div>
      )}
      {clip.lockedReason && <div className="eti-note">{clip.lockedReason}</div>}
      <details>
        <summary>高级 JSON（只读）</summary>
        <pre>{JSON.stringify(clip.config, null, 2)}</pre>
      </details>
      <style jsx>{`
        .eti{display:grid;gap:10px}
        .eti-title{display:flex;align-items:center;justify-content:space-between;font-size:13px;font-weight:750;color:#23242a}
        .eti-title button{border:none;background:#fff1f1;color:#c11717;border-radius:7px;padding:5px 8px;cursor:pointer;font-size:12px}
        .eti-row{display:grid;gap:4px;font-size:12px;color:#666a76}
        .eti-row input,.eti-row select{border:1px solid #dfe1eb;border-radius:7px;padding:7px 8px;font-size:12px;background:#fff}
        .eti-row input:disabled,.eti-row select:disabled{background:#f5f6fa;color:#a0a3ad}
        .eti-check{display:flex;align-items:center;gap:7px;grid-template-columns:none;color:#343741}
        .eti-block{border:1px solid #e7e4ff;background:#fbfaff;border-radius:10px;padding:10px;display:grid;gap:9px}
        .eti-subtitle{font-size:12px;font-weight:750;color:#533afd}
        .eti-note{font-size:11.5px;line-height:1.45;color:#8a6b05;background:#fff8da;border:1px solid #f3df9c;border-radius:8px;padding:8px}
        details{font-size:12px;color:#737684}
        summary{cursor:pointer}
        pre{white-space:pre-wrap;word-break:break-word;max-height:180px;overflow:auto;background:#f7f8fb;border:1px solid #ebecef;border-radius:7px;padding:8px;font-size:11px;color:#3f4149}
      `}</style>
    </div>
  );
}
