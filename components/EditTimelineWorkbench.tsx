'use client';

import { useMemo, useRef, useState } from 'react';
import EditTimelineClipInspector, { type EditTimelineAssetOption } from '@/components/EditTimelineClipInspector';
import {
  createDefaultTimelineClip,
  createTimelineClipFromAsset,
  stepsToTimelineClips,
  timelineClipsToSteps,
  type EditStep,
  type EditTimelineAsset,
  type EditTimelineClip,
  type EditTrackId,
} from '@/lib/studio/edit-timeline';

interface Props {
  sourceUrl?: string;
  sourceName?: string;
  steps: EditStep[];
  clips?: EditTimelineClip[];
  assets: EditTimelineAssetOption[];
  saveLabel?: string;
  onClose: () => void;
  onSave: (clips: EditTimelineClip[], generatedSteps: EditStep[]) => void;
}

const TRACKS: { id: EditTrackId; label: string; short: string; help: string }[] = [
  { id: 'overlay', label: '视频 3', short: 'V3', help: 'PIP / B-roll / POV / 贴纸' },
  { id: 'caption', label: '字幕', short: 'CC', help: '字幕与字幕窗口' },
  { id: 'main', label: '视频 1', short: 'V1', help: '当前成片预览轨' },
  { id: 'cta', label: 'CTA', short: 'CTA', help: '结尾拼接、替换、CTA 叠加' },
  { id: 'audio', label: '音频', short: 'A1', help: 'BGM、音效、音频片段' },
  { id: 'global', label: '全局', short: 'FX', help: '全局效果、裁剪、调色' },
];

const ADD_OPTIONS = [
  ['subtitle', '字幕'],
  ['pov_overlay', 'POV'],
  ['pip_overlay', '普通画中画'],
  ['person_cutout_pip', '人像抠图画中画'],
  ['audio_mix', 'BGM'],
  ['cta_overlay', 'CTA 尾段'],
] as const;

const DEFAULT_PX_PER_SECOND = 46;
const MIN_CLIP_WIDTH = 72;

function fmtTime(value: number | null): string {
  return typeof value === 'number' && Number.isFinite(value) ? `${Number(value.toFixed(1))}s` : '全局';
}

function clipLeft(clip: EditTimelineClip, pxPerSecond: number): number {
  return Math.max(0, (clip.start ?? 0) * pxPerSecond);
}

function clipWidth(clip: EditTimelineClip, pxPerSecond: number): number {
  if (clip.start === null || clip.end === null) return 180;
  return Math.max(MIN_CLIP_WIDTH, (clip.end - clip.start) * pxPerSecond);
}

function maxTimelineSecond(clips: EditTimelineClip[]): number {
  return Math.max(20, ...clips.map((clip) => clip.end ?? clip.start ?? 0).filter(Number.isFinite) as number[]);
}

function nextStepIndex(clips: EditTimelineClip[]): number {
  return Math.max(-1, ...clips.map((clip) => clip.stepIndex)) + 1;
}

function fmtClock(value: number): string {
  const safe = Math.max(0, value);
  const minutes = Math.floor(safe / 60);
  const seconds = Math.floor(safe % 60);
  const frames = Math.floor((safe - Math.floor(safe)) * 100);
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}:${String(frames).padStart(2, '0')}`;
}

function canSplitClip(clip: EditTimelineClip | null, playhead: number): clip is EditTimelineClip {
  return !!clip && clip.start !== null && clip.end !== null && playhead > clip.start + 0.05 && playhead < clip.end - 0.05 && !clip.lockedReason;
}

function clipTone(track: EditTrackId): string {
  if (track === 'caption') return 'caption';
  if (track === 'audio') return 'audio';
  if (track === 'cta') return 'cta';
  if (track === 'global') return 'global';
  return 'video';
}

function assetIcon(type: EditTimelineAsset['type']): string {
  if (type === 'audio') return 'A';
  if (type === 'image') return 'IMG';
  return 'VID';
}

function assetCanDropOnTrack(asset: EditTimelineAsset, track: EditTrackId): boolean {
  if (track === 'main' || track === 'global') return false;
  if (track === 'audio') return asset.type === 'audio';
  if (track === 'caption') return true;
  if (track === 'cta') return asset.type === 'image' || asset.type === 'video';
  return asset.type === 'image' || asset.type === 'video';
}

export default function EditTimelineWorkbench({ sourceUrl, sourceName, steps, clips, assets, saveLabel = '保存轨道', onClose, onSave }: Props) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [localClips, setLocalClips] = useState<EditTimelineClip[]>(() => clips?.length ? clips : stepsToTimelineClips(steps));
  const [selectedId, setSelectedId] = useState<string>(() => localClips[0]?.id || '');
  const [addModule, setAddModule] = useState<(typeof ADD_OPTIONS)[number][0]>('pip_overlay');
  const [playhead, setPlayhead] = useState(0);
  const [pxPerSecond, setPxPerSecond] = useState(DEFAULT_PX_PER_SECOND);
  const [mediaDuration, setMediaDuration] = useState(0);
  const duration = Math.max(mediaDuration || 0, maxTimelineSecond(localClips));
  const timelineWidth = duration * pxPerSecond + 260;
  const selectedClip = localClips.find((clip) => clip.id === selectedId) || null;
  const generatedSteps = useMemo(() => timelineClipsToSteps(localClips), [localClips]);
  const assetLibrary = useMemo<EditTimelineAsset[]>(() => {
    const sourceAsset = sourceUrl
      ? [{ url: sourceUrl, label: sourceName || '当前成片', type: 'video' as const, role: 'preview' }]
      : [];
    const seen = new Set<string>();
    return [...sourceAsset, ...assets].filter((asset) => {
      if (!asset.url || seen.has(asset.url)) return false;
      seen.add(asset.url);
      return true;
    });
  }, [assets, sourceName, sourceUrl]);

  function updateClip(next: EditTimelineClip) {
    setLocalClips((prev) => prev.map((clip) => clip.id === next.id ? next : clip));
  }

  function deleteClip(target: EditTimelineClip) {
    setLocalClips((prev) => prev.filter((clip) => clip.id !== target.id));
    if (selectedId === target.id) setSelectedId('');
  }

  function deleteSelected() {
    if (selectedClip) deleteClip(selectedClip);
  }

  function toggleTrack(trackId: EditTrackId) {
    const trackClips = localClips.filter((clip) => clip.track === trackId);
    if (!trackClips.length) return;
    const shouldEnable = trackClips.some((clip) => !clip.enabled);
    setLocalClips((prev) => prev.map((clip) => (
      clip.track === trackId ? { ...clip, enabled: shouldEnable } : clip
    )));
  }

  function toggleSelected() {
    if (!selectedClip) return;
    updateClip({ ...selectedClip, enabled: !selectedClip.enabled });
  }

  function duplicateSelected() {
    if (!selectedClip) return;
    const nextStart = selectedClip.start === null ? null : Number((selectedClip.start + 0.4).toFixed(1));
    const nextEnd = selectedClip.end === null ? null : Number((selectedClip.end + 0.4).toFixed(1));
    const copy: EditTimelineClip = {
      ...selectedClip,
      id: `${nextStepIndex(localClips)}:${selectedClip.module}:copy-${Date.now()}`,
      stepIndex: nextStepIndex(localClips),
      start: nextStart,
      end: nextEnd,
      label: `${selectedClip.label} 副本`,
    };
    setLocalClips((prev) => [...prev, copy]);
    setSelectedId(copy.id);
  }

  function splitSelected() {
    if (!canSplitClip(selectedClip, playhead)) return;
    const left: EditTimelineClip = { ...selectedClip, end: Number(playhead.toFixed(1)) };
    const right: EditTimelineClip = {
      ...selectedClip,
      id: `${selectedClip.stepIndex}:${selectedClip.module}:${selectedClip.nestedPath || 'root'}:split-${Date.now()}`,
      start: Number(playhead.toFixed(1)),
      config: { ...selectedClip.config },
      label: `${selectedClip.label} 片段`,
    };
    setLocalClips((prev) => prev.map((clip) => clip.id === selectedClip.id ? left : clip).concat(right));
    setSelectedId(right.id);
  }

  function addClip() {
    const clip = createDefaultTimelineClip(addModule, nextStepIndex(localClips));
    setLocalClips((prev) => [...prev, clip]);
    setSelectedId(clip.id);
  }

  function addAssetClip(asset: EditTimelineAsset, trackId: EditTrackId, start: number) {
    if (!assetCanDropOnTrack(asset, trackId)) return;
    const clip = createTimelineClipFromAsset(asset, trackId, nextStepIndex(localClips), start);
    setLocalClips((prev) => [...prev, clip]);
    setSelectedId(clip.id);
  }

  function dragClip(clip: EditTimelineClip, deltaX: number) {
    if (clip.start === null || clip.end === null || clip.lockedReason) return;
    const delta = Number((deltaX / pxPerSecond).toFixed(1));
    if (!delta) return;
    const length = Math.max(0.1, clip.end - clip.start);
    const start = Math.max(0, Number((clip.start + delta).toFixed(1)));
    updateClip({ ...clip, start, end: Number((start + length).toFixed(1)) });
  }

  function beginResize(clip: EditTimelineClip, edge: 'start' | 'end', clientX: number) {
    if (clip.start === null || clip.end === null || clip.lockedReason) return;
    const originalStart = clip.start;
    const originalEnd = clip.end;
    const clipId = clip.id;
    const onMove = (event: PointerEvent) => {
      const delta = Number(((event.clientX - clientX) / pxPerSecond).toFixed(1));
      setLocalClips((prev) => prev.map((item) => {
        if (item.id !== clipId) return item;
        if (edge === 'start') {
          const start = Math.max(0, Math.min(originalStart + delta, originalEnd - 0.1));
          return { ...item, start: Number(start.toFixed(1)) };
        }
        const end = Math.max(originalStart + 0.1, originalEnd + delta);
        return { ...item, end: Number(end.toFixed(1)) };
      }));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

  function seek(next: number) {
    const clamped = Math.max(0, Math.min(duration, next));
    setPlayhead(clamped);
    if (videoRef.current) videoRef.current.currentTime = Math.min(clamped, videoRef.current.duration || clamped);
  }

  function togglePlay() {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) void v.play();
    else v.pause();
  }

  return (
    <div className="etw-mask" onClick={onClose}>
      <div className="etw-box" onClick={(event) => event.stopPropagation()}>
        <div className="etw-head">
          <div>
            <b>二次剪辑轨道</b>
            <span>先看成片，再调整片段、时间和素材，保存后重新渲染一个新版本。</span>
          </div>
          <button type="button" className="etw-close" onClick={onClose}>✕</button>
        </div>
        <div className="etw-body">
          <aside className="etw-preview">
            <div className="etw-lab">预览</div>
            {sourceUrl ? (
              <video
                ref={videoRef}
                src={sourceUrl}
                controls
                muted
                className="etw-video"
                onTimeUpdate={(event) => setPlayhead(event.currentTarget.currentTime)}
                onLoadedMetadata={(event) => {
                  const nextDuration = event.currentTarget.duration || 0;
                  setMediaDuration(nextDuration);
                  setPlayhead(Math.min(playhead, nextDuration || playhead));
                  if (nextDuration) {
                    setLocalClips((prev) => prev.map((clip) => (
                      clip.module === 'subtitle' && clip.start === 0 && clip.end === null
                        ? { ...clip, end: Number(nextDuration.toFixed(1)) }
                        : clip
                    )));
                  }
                }}
              />
            ) : <div className="etw-empty">未绑定源视频</div>}
            <div className="etw-src">{sourceName || sourceUrl || '未知源'}</div>
            <div className="etw-add">
              <select value={addModule} onChange={(event) => setAddModule(event.currentTarget.value as typeof addModule)}>
                {ADD_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
              <button type="button" onClick={addClip}>新增片段</button>
            </div>
            <div className="etw-assets">
              <div className="etw-lab">我的素材</div>
              {assetLibrary.length === 0 && <div className="etw-asset-empty">暂无可拖入素材</div>}
              {assetLibrary.map((asset) => (
                <button
                  key={`${asset.type}:${asset.url}`}
                  type="button"
                  data-testid="edit-timeline-asset"
                  className={`etw-asset ${asset.type}`}
                  draggable
                  onDragStart={(event) => {
                    event.dataTransfer.effectAllowed = 'copy';
                    event.dataTransfer.setData('application/x-edit-asset', JSON.stringify(asset));
                  }}
                  title="拖到 V3 / A1 / CTA / CC 轨道生成片段"
                >
                  <span>{assetIcon(asset.type)}</span>
                  <b>{asset.label || asset.url}</b>
                  <i>{asset.role || asset.type}</i>
                </button>
              ))}
            </div>
          </aside>
          <main className="etw-workspace">
            <div className="etw-toolbar">
              <button type="button" onClick={addClip}>＋</button>
              <button type="button" onClick={togglePlay}>播放</button>
              <button type="button" onClick={splitSelected} disabled={!canSplitClip(selectedClip, playhead)}>剪开</button>
              <button type="button" onClick={duplicateSelected} disabled={!selectedClip}>复制</button>
              <button type="button" onClick={toggleSelected} disabled={!selectedClip}>{selectedClip?.enabled === false ? '启用' : '停用'}</button>
              <button type="button" onClick={deleteSelected} disabled={!selectedClip}>删除</button>
              <span className="etw-clock">{fmtClock(playhead)}</span>
              <label className="etw-zoom">缩放 <input type="range" min="28" max="90" value={pxPerSecond} onChange={(event) => setPxPerSecond(Number(event.currentTarget.value))} /></label>
            </div>
            <div className="etw-timeline">
            <div className="etw-scale" style={{ width: timelineWidth }}>
              {Array.from({ length: Math.ceil(duration / 5) + 1 }).map((_, index) => (
                <span key={index} style={{ left: index * 5 * pxPerSecond }}>{fmtTime(index * 5)}</span>
              ))}
              <button
                type="button"
                className="etw-playhead"
                style={{ left: playhead * pxPerSecond }}
                onClick={(event) => event.stopPropagation()}
                title={fmtClock(playhead)}
              />
            </div>
            {TRACKS.map((track) => {
              const rowClips = localClips.filter((clip) => clip.track === track.id);
              return (
                <div key={track.id} className="etw-track">
                  <div className="etw-track-label">
                    <b>{track.short}</b>
                    <div className="etw-track-tools">
                      <button
                        type="button"
                        data-testid={`edit-timeline-track-toggle-${track.id}`}
                        onClick={() => toggleTrack(track.id)}
                        title="启用/停用整条轨道"
                        disabled={!rowClips.length}
                      >
                        {rowClips.length && rowClips.every((clip) => !clip.enabled) ? '○' : '●'}
                      </button>
                      <button type="button" title="轨道可见" disabled>👁</button>
                      <button type="button" title="轨道音频" disabled>{track.id === 'caption' ? 'CC' : '♪'}</button>
                    </div>
                    <span>{track.label}</span>
                    <i>{track.help}</i>
                  </div>
                  <div
                    className="etw-track-lane"
                    data-testid={`edit-timeline-track-lane-${track.id}`}
                    style={{ width: timelineWidth }}
                    onDragOver={(event) => {
                      const raw = event.dataTransfer.types.includes('application/x-edit-asset');
                      if (raw) event.preventDefault();
                    }}
                    onDrop={(event) => {
                      const raw = event.dataTransfer.getData('application/x-edit-asset');
                      if (!raw) return;
                      event.preventDefault();
                      event.stopPropagation();
                      try {
                        const asset = JSON.parse(raw) as EditTimelineAsset;
                        const rect = event.currentTarget.getBoundingClientRect();
                        addAssetClip(asset, track.id, (event.clientX - rect.left) / pxPerSecond);
                      } catch {
                        // ignore malformed drag payloads
                      }
                    }}
                    onClick={(event) => {
                    const rect = event.currentTarget.getBoundingClientRect();
                    seek((event.clientX - rect.left) / pxPerSecond);
                  }}>
                    {track.id === 'main' && (
                      <div className="etw-main-clip" style={{ width: Math.max(240, duration * pxPerSecond) }}>
                        <div className="etw-strip" />
                        <b>当前成片预览</b>
                        <span>只读 · 修改上方剪辑片段后重新渲染</span>
                      </div>
                    )}
                    {rowClips.map((clip) => (
                      <button
                        key={clip.id}
                        type="button"
                        data-testid="edit-timeline-clip"
                        className={`etw-clip ${clipTone(clip.track)} ${clip.id === selectedId ? 'on' : ''} ${clip.enabled ? '' : 'off'}`}
                        style={{ left: clipLeft(clip, pxPerSecond), width: clipWidth(clip, pxPerSecond) }}
                        onClick={() => setSelectedId(clip.id)}
                        onDoubleClick={() => updateClip({ ...clip, enabled: !clip.enabled })}
                        draggable={clip.start !== null && clip.end !== null && !clip.lockedReason}
                        onDragStart={(event) => event.dataTransfer.setData('text/plain', String(event.clientX))}
                        onDragEnd={(event) => {
                          const startX = Number(event.dataTransfer.getData('text/plain'));
                          if (Number.isFinite(startX)) dragClip(clip, event.clientX - startX);
                        }}
                        title="双击启用/禁用；可拖动调整开始时间"
                      >
                        {clip.start !== null && clip.end !== null && !clip.lockedReason && (
                          <i
                            className="resize left"
                            data-testid="edit-timeline-resize-start"
                            onPointerDown={(event) => {
                              event.preventDefault();
                              event.stopPropagation();
                              beginResize(clip, 'start', event.clientX);
                            }}
                          />
                        )}
                        {(clip.track === 'overlay' || clip.track === 'main') && <i className="thumbs" />}
                        <b>{clip.label}</b>
                        <span>{fmtTime(clip.start)} → {fmtTime(clip.end)}</span>
                        {(clip.track === 'audio' || clip.track === 'overlay' || clip.track === 'main') && <i className="wave" />}
                        {clip.start !== null && clip.end !== null && !clip.lockedReason && (
                          <i
                            className="resize right"
                            data-testid="edit-timeline-resize-end"
                            onPointerDown={(event) => {
                              event.preventDefault();
                              event.stopPropagation();
                              beginResize(clip, 'end', event.clientX);
                            }}
                          />
                        )}
                      </button>
                    ))}
                    <span className="etw-playline" style={{ left: playhead * pxPerSecond }} />
                  </div>
                </div>
              );
            })}
            </div>
          </main>
          <aside className="etw-inspector">
            <div className="etw-lab">片段属性</div>
            <EditTimelineClipInspector clip={selectedClip} assets={assets} onChange={updateClip} onDelete={deleteClip} />
          </aside>
        </div>
        <div className="etw-foot">
          <div>{localClips.length} 个片段 · 生成 {generatedSteps.length} 个执行 step</div>
          <div>
            <button type="button" onClick={onClose}>取消</button>
            <button type="button" data-testid="edit-timeline-save" className="go" onClick={() => onSave(localClips, generatedSteps)}>{saveLabel}</button>
          </div>
        </div>
      </div>
      <style jsx>{`
        .etw-mask{position:fixed;inset:0;background:rgba(15,18,28,.56);display:flex;align-items:center;justify-content:center;z-index:1200}
        .etw-box{width:min(1320px,98vw);max-height:94vh;background:#fff;border-radius:10px;box-shadow:0 24px 80px rgba(0,0,0,.35);display:grid;grid-template-rows:auto 1fr auto;overflow:hidden}
        .etw-head{display:flex;align-items:center;justify-content:space-between;padding:14px 16px;border-bottom:1px solid #eceef5}
        .etw-head div{display:flex;align-items:center;gap:9px}.etw-head b{font-size:15px}.etw-head span{font-size:12px;color:#8a8d99}
        .etw-close{border:none;background:#f3f4f8;border-radius:8px;width:30px;height:30px;cursor:pointer;color:#737684}
        .etw-body{display:grid;grid-template-columns:260px minmax(560px,1fr) 270px;gap:12px;padding:12px;min-height:660px;overflow:hidden;background:#f7f8fa}
        .etw-preview,.etw-inspector{border:1px solid #eceef5;border-radius:12px;background:#fbfcff;padding:12px;overflow:auto}
        .etw-lab{font-size:12px;font-weight:750;color:#533afd;margin-bottom:8px}
        .etw-video{width:100%;max-height:360px;background:#000;border-radius:8px}
        .etw-empty{border:1px dashed #d8d9e5;border-radius:10px;padding:18px;color:#aaa;text-align:center;font-size:12px}
        .etw-src{margin-top:8px;font-size:11.5px;color:#666a76;word-break:break-all}
        .etw-add{display:grid;gap:8px;margin-top:14px}.etw-add select{border:1px solid #dfe1eb;border-radius:8px;padding:8px;font-size:12px}.etw-add button{border:1px solid #533afd;background:#f0edff;color:#533afd;border-radius:8px;padding:8px;font-size:12px;font-weight:750;cursor:pointer}
        .etw-assets{display:grid;gap:8px;margin-top:16px}.etw-asset-empty{border:1px dashed #d8d9e5;border-radius:9px;padding:12px;color:#9a9daa;font-size:12px;text-align:center}.etw-asset{border:1px solid #e0e2ea;background:#fff;border-radius:9px;padding:8px;display:grid;grid-template-columns:38px 1fr;grid-template-rows:auto auto;column-gap:8px;text-align:left;cursor:grab;color:#24262d}.etw-asset span{grid-row:1/3;width:38px;height:34px;border-radius:7px;background:#eaf4ff;color:#1476d4;font-size:11px;font-weight:850;display:flex;align-items:center;justify-content:center}.etw-asset.audio span{background:#e9fff3;color:#087d43}.etw-asset.image span{background:#fff3df;color:#9a5a00}.etw-asset b{font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.etw-asset i{font-style:normal;font-size:10.5px;color:#8b8e99}
        .etw-workspace{display:grid;grid-template-rows:auto 1fr;min-width:0;border:1px solid #e0e2e8;border-radius:12px;background:#fff;overflow:hidden}
        .etw-toolbar{height:48px;border-bottom:1px solid #e5e7ee;display:flex;align-items:center;gap:9px;padding:0 12px;background:#fff}
        .etw-toolbar button{border:1px solid #dfe1eb;background:#fff;border-radius:8px;padding:6px 10px;font-size:12px;cursor:pointer;color:#343741}
        .etw-toolbar button:disabled{opacity:.38;cursor:not-allowed}.etw-clock{font-size:18px;font-weight:750;color:#343741;margin-left:8px}.etw-zoom{margin-left:auto;display:flex;align-items:center;gap:8px;font-size:12px;color:#737684}.etw-zoom input{width:110px}
        .etw-timeline{overflow:auto;background:#fff}
        .etw-scale{height:28px;position:relative;border-bottom:1px solid #eef0f5;background:#fafbff}
        .etw-scale span{position:absolute;top:7px;font-size:11px;color:#7b7e88;border-left:1px solid #dfe1eb;padding-left:4px;height:20px}
        .etw-playhead{position:absolute;top:0;width:0;height:0;border-left:8px solid transparent;border-right:8px solid transparent;border-top:16px solid #1f232b;background:transparent;transform:translateX(-8px);border-bottom:none;padding:0}
        .etw-track{display:grid;grid-template-columns:132px 1fr;border-bottom:1px solid #edf0f5;min-height:104px}
        .etw-track-label{padding:10px;border-right:1px solid #e6e8ee;background:#f5f6f9;display:grid;align-content:center;gap:3px}
        .etw-track-label b{width:44px;height:34px;border-radius:8px;background:#2f9bff;color:#fff;font-size:15px;display:flex;align-items:center;justify-content:center}.etw-track-label span{font-size:13px;font-weight:700;color:#6b707a}.etw-track-label i{font-style:normal;font-size:10.5px;color:#9a9daa;line-height:1.3}
        .etw-track-tools{display:flex;gap:5px;align-items:center}.etw-track-tools button{border:none;background:#fff;color:#343741;border-radius:6px;min-width:24px;height:24px;font-size:11px;cursor:pointer;box-shadow:0 0 0 1px #e0e2e8 inset}.etw-track-tools button:disabled{opacity:.36;cursor:default}
        .etw-track-lane{position:relative;min-height:104px;background:repeating-linear-gradient(90deg,#fff 0,#fff 45px,#f8f9fc 46px)}
        .etw-main-clip{position:absolute;left:0;top:16px;height:72px;border:1px solid #74aeea;background:#86c8ff;color:#102841;border-radius:6px;font-size:12px;padding:8px 10px;font-weight:750;overflow:hidden}
        .etw-main-clip b,.etw-main-clip span{position:relative;z-index:1;display:block}.etw-main-clip span{font-size:11px;font-weight:600}
        .etw-strip{position:absolute;inset:0 0 34px 0;opacity:.55;background:repeating-linear-gradient(90deg,rgba(255,255,255,.85) 0,rgba(255,255,255,.85) 24px,rgba(58,87,116,.25) 25px,rgba(58,87,116,.25) 42px)}
        .etw-clip{position:absolute;top:15px;height:74px;border-radius:6px;padding:7px 9px;text-align:left;display:grid;grid-template-rows:auto auto 1fr;gap:2px;cursor:pointer;overflow:hidden}
        .etw-clip.video{border:1px solid #5ba4e6;background:#8ed0ff;color:#102841}.etw-clip.caption{border:1px solid #7a65dd;background:#eee9ff;color:#30256c}.etw-clip.audio{border:1px solid #19a866;background:#1fbf73;color:#06391f}.etw-clip.cta{border:1px solid #e39a23;background:#ffe3a8;color:#5f3b00}.etw-clip.global{border:1px solid #9ca3af;background:#f3f4f6;color:#374151}
        .etw-clip b{font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;position:relative;z-index:2}.etw-clip span{font-size:10.5px;opacity:.82;position:relative;z-index:2}
        .resize{position:absolute;top:0;bottom:0;width:10px;background:rgba(18,22,30,.42);z-index:5;cursor:ew-resize}.resize.left{left:0;border-radius:6px 0 0 6px}.resize.right{right:0;border-radius:0 6px 6px 0}
        .thumbs{position:absolute;inset:0 0 34px 0;background:repeating-linear-gradient(90deg,rgba(0,0,0,.16) 0,rgba(0,0,0,.16) 18px,rgba(255,255,255,.34) 19px,rgba(255,255,255,.34) 36px)}
        .wave{position:absolute;left:0;right:0;bottom:0;height:30px;background:repeating-linear-gradient(90deg,rgba(0,76,39,.55) 0,rgba(0,76,39,.55) 5px,rgba(255,255,255,.16) 6px,rgba(255,255,255,.16) 10px)}
        .etw-playline{position:absolute;top:-28px;bottom:0;width:2px;background:#20242b;pointer-events:none;z-index:10}
        .etw-clip.on{box-shadow:0 0 0 2px #533afd inset}.etw-clip.off{opacity:.45;text-decoration:line-through}
        .etw-foot{display:flex;align-items:center;justify-content:space-between;padding:12px 16px;border-top:1px solid #eceef5;font-size:12px;color:#737684}
        .etw-foot button{border:1px solid #dfe1eb;background:#fff;border-radius:8px;padding:8px 12px;margin-left:8px;cursor:pointer}
        .etw-foot .go{border-color:#533afd;background:#533afd;color:#fff;font-weight:750}
      `}</style>
    </div>
  );
}
