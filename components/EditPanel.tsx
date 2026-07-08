'use client';
// 后期剪辑 · 模块化可视面板（支持本地导入一个或多个视频）。
// 从 /api/create/edit/modules 拉模块 + JSON-schema → 组装 steps（schema 驱动表单）
// → 对每个源视频各 POST /api/create/edit/jobs → 轮询 → 结果列表。
// 源视频 = 选中/资产传入 + 面板内本地多选导入。
import { useCallback, useEffect, useRef, useState } from 'react';
import { uploadVideoForEdit } from '@/lib/studio/edit-upload';

interface SchemaProp { type?: string; enum?: string[]; default?: unknown; title?: string; description?: string }
interface ModuleDef { name: string; schema: { properties?: Record<string, SchemaProp>; required?: string[] } }
interface Step { module: string; config: Record<string, unknown> }
interface Src { url: string; name: string }
interface JobRow { key: string; name: string; status: string; progress?: number; output_url?: string | null; error?: string | null }

const MODULE_LABELS: Record<string, string> = {
  subtitle: '字幕', effects: '特效', transitions: '转场', audio_mix: '混音/BGM',
  broll_overlay: 'B-roll 叠加', pip_overlay: '画中画', pov_overlay: 'POV 叠加',
  cta_overlay: 'CTA/落地页叠加', cat_overlay: 'CTA/落地页叠加', voice_replace: '换声/对口型',
};

async function jget(url: string) { const r = await fetch(url); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j?.error || `HTTP ${r.status}`); return j; }
async function jpost(url: string, body: unknown) { const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j?.error || `HTTP ${r.status}`); return j; }

function defaultsFor(m: ModuleDef): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, p] of Object.entries(m.schema.properties || {})) if (p.default !== undefined) out[k] = p.default;
  return out;
}

export default function EditPanel({ sourceUrl, onClose }: { sourceUrl?: string | null; onClose: () => void }) {
  const [modules, setModules] = useState<ModuleDef[]>([]);
  const [steps, setSteps] = useState<Step[]>([]);
  const [adding, setAdding] = useState('');
  const [srcs, setSrcs] = useState<Src[]>(sourceUrl ? [{ url: sourceUrl, name: '当前视频' }] : []);
  const [jobs, setJobs] = useState<JobRow[]>([]);
  const [uploading, setUploading] = useState(false);
  const [err, setErr] = useState('');
  const polls = useRef<Record<string, ReturnType<typeof setInterval>>>({});

  const busy = jobs.length > 0 && jobs.some((j) => !['completed', 'failed', 'cancelled'].includes(j.status));

  async function importLocal(files: FileList) {
    const vids = Array.from(files).filter((f) => f.type.startsWith('video/'));
    if (!vids.length) { setErr('请选视频文件'); return; }
    setUploading(true); setErr('');
    try {
      for (const f of vids) {
        // 大文件自动走分片管线(≤2GB),小文件走 b64 快路径
        const url = await uploadVideoForEdit(f);
        setSrcs((s) => [...s, { url, name: f.name }]);
      }
    } catch (e: any) { setErr('导入失败：' + (e.message || e)); } finally { setUploading(false); }
  }

  useEffect(() => { jget('/api/create/edit/modules').then((j) => setModules(j.modules || [])).catch((e) => setErr(String(e.message || e))); }, []);
  useEffect(() => () => { Object.values(polls.current).forEach(clearInterval); }, []);

  const moduleDef = useCallback((name: string) => modules.find((m) => m.name === name), [modules]);

  function addStep() { const m = moduleDef(adding); if (!m) return; setSteps((s) => [...s, { module: m.name, config: defaultsFor(m) }]); setAdding(''); }
  function removeStep(i: number) { setSteps((s) => s.filter((_, j) => j !== i)); }
  function setCfg(i: number, k: string, v: unknown) { setSteps((s) => s.map((st, j) => (j === i ? { ...st, config: { ...st.config, [k]: v } } : st))); }
  function removeSrc(i: number) { setSrcs((s) => s.filter((_, j) => j !== i)); }

  async function run() {
    if (!srcs.length) { setErr('请先导入或选择源视频'); return; }
    if (!steps.length) { setErr('请至少加一个剪辑模块'); return; }
    setErr('');
    const rows: JobRow[] = srcs.map((s, i) => ({ key: `r${i}_${s.url.slice(-12)}`, name: s.name, status: 'queued' }));
    setJobs(rows);
    srcs.forEach(async (s, i) => {
      const key = rows[i].key;
      try {
        const j = await jpost('/api/create/edit/jobs', { source_video_url: s.url, steps });
        const id = j.job_id;
        polls.current[key] = setInterval(async () => {
          try {
            const st = await jget(`/api/create/edit/jobs/${id}`);
            setJobs((prev) => prev.map((r) => (r.key === key ? { ...r, status: st.status, progress: st.progress, output_url: st.output_url, error: st.error } : r)));
            if (['completed', 'failed', 'cancelled'].includes(st.status)) { clearInterval(polls.current[key]); delete polls.current[key]; }
          } catch { /* 软错继续 */ }
        }, 2500);
      } catch (e: any) {
        setJobs((prev) => prev.map((r) => (r.key === key ? { ...r, status: 'failed', error: String(e.message || e) } : r)));
      }
    });
  }

  function renderControl(i: number, k: string, p: SchemaProp, val: unknown) {
    const label = p.title || k;
    if (p.enum) return (<label key={k} className="ep-f"><span>{label}</span><select value={String(val ?? '')} onChange={(e) => setCfg(i, k, e.target.value)}>{p.enum.map((o) => <option key={o} value={o}>{o}</option>)}</select></label>);
    if (p.type === 'boolean') return (<label key={k} className="ep-f ep-cb"><input type="checkbox" checked={!!val} onChange={(e) => setCfg(i, k, e.target.checked)} /><span>{label}</span></label>);
    if (p.type === 'integer' || p.type === 'number') return (<label key={k} className="ep-f"><span>{label}</span><input type="number" value={val === undefined || val === null ? '' : String(val)} onChange={(e) => setCfg(i, k, e.target.value === '' ? undefined : Number(e.target.value))} /></label>);
    if (p.type === 'string') return (<label key={k} className="ep-f"><span>{label}</span><input value={String(val ?? '')} onChange={(e) => setCfg(i, k, e.target.value)} /></label>);
    return null; // 复杂类型 v1 跳过,用默认值
  }

  const total = jobs.length;
  const done = jobs.filter((j) => ['completed', 'failed', 'cancelled'].includes(j.status)).length;

  return (
    <div className="ep-mask" onClick={onClose}>
      <div className="ep-box" onClick={(e) => e.stopPropagation()}>
        <div className="ep-hd"><b>✂️ 后期剪辑</b><button className="ep-x" onClick={onClose}>✕</button></div>
        <div className="ep-body">
          <div className="ep-col">
            <div className="ep-lab">源视频（{srcs.length} 个 · 可本地导入一个或多个）</div>
            <label className="ep-upload">
              {uploading ? '导入中…' : '＋ 导入本地视频（可多选）'}
              <input type="file" accept="video/*" multiple style={{ display: 'none' }} onChange={(e) => { if (e.target.files?.length) importLocal(e.target.files); e.target.value = ''; }} />
            </label>
            {srcs.map((s, i) => (
              <div key={i} className="ep-srcitem">
                <video src={s.url} className="ep-srcthumb" muted />
                <span className="ep-srcname">{s.name}</span>
                <button onClick={() => removeSrc(i)} title="移除">✕</button>
              </div>
            ))}
            <div className="ep-lab">添加剪辑模块（应用到全部源视频）</div>
            <div className="ep-add">
              <select value={adding} onChange={(e) => setAdding(e.target.value)}>
                <option value="">选模块…</option>
                {modules.map((m) => <option key={m.name} value={m.name}>{MODULE_LABELS[m.name] || m.name}</option>)}
              </select>
              <button disabled={!adding} onClick={addStep}>＋ 加入流程</button>
            </div>
            {steps.length === 0 && <div className="ep-empty">流程为空 · 选模块加入(按顺序执行)</div>}
            {steps.map((st, i) => {
              const m = moduleDef(st.module);
              const props = Object.entries(m?.schema.properties || {});
              return (
                <div key={i} className="ep-step">
                  <div className="ep-step-hd"><b>{i + 1}. {MODULE_LABELS[st.module] || st.module}</b><button onClick={() => removeStep(i)}>移除</button></div>
                  <div className="ep-fields">{props.map(([k, p]) => renderControl(i, k, p, st.config[k]))}</div>
                </div>
              );
            })}
            <button className="ep-run" disabled={busy || !steps.length || !srcs.length} onClick={run}>{busy ? `剪辑中… ${done}/${total}` : `🎬 开始剪辑（${srcs.length} 个视频）`}</button>
            {err && <div className="ep-err">{err}</div>}
          </div>
          <div className="ep-col ep-result">
            <div className="ep-lab">成品{total ? ` · ${done}/${total}` : ''}</div>
            {!total && <div className="ep-empty">导入/选源 + 配置流程 → 开始剪辑</div>}
            {jobs.map((j) => (
              <div key={j.key} className="ep-jobrow">
                <div className="ep-jobname">{j.name}</div>
                {j.status === 'completed' && j.output_url ? (
                  <><video src={j.output_url} controls className="ep-vid" /><a className="ep-dl" href={j.output_url} target="_blank" rel="noreferrer">下载</a></>
                ) : j.status === 'failed' ? (
                  <div className="ep-err">失败：{j.error}</div>
                ) : (
                  <div className="ep-empty" style={{ padding: 10 }}><div className="ep-spin" />{j.status === 'queued' ? '排队中…' : `剪辑中 ${j.progress ?? 0}%`}</div>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
      <style jsx>{`
        .ep-mask{position:fixed;inset:0;background:rgba(0,0,0,.5);display:flex;align-items:center;justify-content:center;z-index:1000}
        .ep-box{background:#fff;border-radius:12px;width:min(960px,94vw);max-height:90vh;overflow:auto;box-shadow:0 20px 60px rgba(0,0,0,.3)}
        .ep-hd{display:flex;justify-content:space-between;align-items:center;padding:14px 18px;border-bottom:1px solid #eee;position:sticky;top:0;background:#fff}
        .ep-x{border:none;background:none;font-size:16px;cursor:pointer;color:#888}
        .ep-body{display:grid;grid-template-columns:1fr 1fr;gap:16px;padding:16px 18px}
        .ep-lab{font-size:12px;color:#888;margin:10px 0 6px;font-weight:600}
        .ep-vid{width:100%;border-radius:8px;background:#000;max-height:200px}
        .ep-upload{display:flex;align-items:center;justify-content:center;height:64px;border:2px dashed #c7c9d1;border-radius:8px;color:#888;font-size:13px;cursor:pointer;text-align:center;padding:0 12px}
        .ep-upload:hover{border-color:#6366f1;color:#6366f1}
        .ep-srcitem{display:flex;align-items:center;gap:8px;margin-top:6px;background:#fafafa;border:1px solid #eee;border-radius:8px;padding:5px 8px}
        .ep-srcthumb{width:48px;height:32px;border-radius:4px;background:#000;object-fit:cover;flex-shrink:0}
        .ep-srcname{flex:1;font-size:12px;color:#444;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
        .ep-srcitem button{border:none;background:none;color:#e11;cursor:pointer;font-size:12px}
        .ep-add{display:flex;gap:8px}.ep-add select{flex:1;padding:6px;border:1px solid #ddd;border-radius:6px}
        .ep-add button,.ep-run{padding:7px 12px;border:1px solid #6366f1;background:#6366f1;color:#fff;border-radius:6px;cursor:pointer}
        .ep-add button:disabled,.ep-run:disabled{opacity:.5;cursor:not-allowed}
        .ep-run{width:100%;margin-top:12px;padding:10px;font-weight:600}
        .ep-empty{color:#aaa;font-size:13px;padding:16px;text-align:center;border:1px dashed #ddd;border-radius:8px;display:flex;flex-direction:column;align-items:center;gap:8px}
        .ep-step{border:1px solid #eee;border-radius:8px;padding:10px;margin-top:8px;background:#fafafa}
        .ep-step-hd{display:flex;justify-content:space-between;align-items:center;margin-bottom:6px}
        .ep-step-hd button{border:none;background:none;color:#e11;cursor:pointer;font-size:12px}
        .ep-fields{display:grid;grid-template-columns:1fr 1fr;gap:6px}
        .ep-f{display:flex;flex-direction:column;font-size:11px;color:#666;gap:2px}
        .ep-f input,.ep-f select{padding:4px 6px;border:1px solid #ddd;border-radius:5px;font-size:12px}
        .ep-cb{flex-direction:row;align-items:center;gap:6px}
        .ep-err{color:#e11;font-size:12px;margin-top:8px;background:#fef2f2;padding:8px;border-radius:6px}
        .ep-jobrow{border:1px solid #eee;border-radius:8px;padding:8px;margin-bottom:8px}
        .ep-jobname{font-size:11px;color:#666;margin-bottom:5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
        .ep-dl{display:inline-block;margin-top:6px;font-size:12px;color:#6366f1}
        .ep-spin{width:24px;height:24px;border:3px solid #eee;border-top-color:#6366f1;border-radius:50%;animation:eps 1s linear infinite}
        @keyframes eps{to{transform:rotate(360deg)}}
      `}</style>
    </div>
  );
}
