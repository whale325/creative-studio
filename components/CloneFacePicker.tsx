'use client';

// CloneFacePicker — 给某个角色选「替换源/脸」。真接 creative-studio 现有资产库:
//   GET /api/create/realperson(已审核真人)· GET /api/create/assets?kind=person|image(资产库人脸)
//   POST /api/create/assets(上传新脸)。AI 生成只登记类型,真生成推迟到出片。
import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import type { CloneCharacter } from '@/lib/studio/clone-types';

interface RealPerson { _id: string; name: string; photo_urls: string[]; status: string }
interface Asset { _id: string; kind: string; name: string; url: string }
type Pick = Partial<CloneCharacter>;

async function jget(u: string) { const r = await fetch(u); const j = await r.json().catch(() => ({})); return r.ok ? j : { items: [] }; }
function fileToB64(f: File): Promise<string> {
  return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = () => rej(new Error('read failed')); r.readAsDataURL(f); });
}

export default function CloneFacePicker({ char, onPick, onClose }: { char: CloneCharacter; onPick: (p: Pick) => void; onClose: () => void }) {
  const [people, setPeople] = useState<RealPerson[]>([]);
  const [assets, setAssets] = useState<Asset[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [aiPrompt, setAiPrompt] = useState(char.aiPrompt || '');
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let on = true;
    Promise.all([jget('/api/create/realperson'), jget('/api/create/assets?kind=person'), jget('/api/create/assets?kind=image')])
      .then(([rp, ap, ai]) => {
        if (!on) return;
        setPeople(Array.isArray(rp?.items) ? rp.items : []);
        const a = [...(Array.isArray(ap?.items) ? ap.items : []), ...(Array.isArray(ai?.items) ? ai.items : [])];
        setAssets(a);
      })
      .finally(() => on && setLoading(false));
    return () => { on = false; };
  }, []);

  const approved = people.filter((p) => p.status === 'approved' && p.photo_urls?.[0]);
  const pending = people.filter((p) => p.status !== 'approved');

  async function onUpload(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0]; e.target.value = '';
    if (!f) return;
    if (!f.type.startsWith('image')) return;
    setUploading(true);
    try {
      const b64 = await fileToB64(f);
      const r = await fetch('/api/create/assets', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'image', b64, name: f.name }) });
      const j = await r.json().catch(() => ({}));
      if (j?.asset?.url) onPick({ rep: 'upload', faceUrl: j.asset.url, faceLabel: f.name.replace(/\.[a-z0-9]+$/i, ''), faceId: j.asset._id });
    } finally { setUploading(false); }
  }

  return (
    <div className="fp-overlay" onClick={onClose}>
      <div className="fp-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="fp-head">
          <div>给 <b style={{ color: '#533afd' }}>{char.label}</b> 选脸<div className="fp-sub">{char.lock ? '🔒 锁脸:全片同一张' : '⚠ 不锁:每次生成会变'}</div></div>
          <button className="fp-x" onClick={onClose}>✕</button>
        </div>
        <div className="fp-body">
          {/* AI / 保留 */}
          <div className="fp-sec">
            <div className="fp-st">生成方式</div>
            <div className="fp-quick">
              <button className={`fp-opt${char.rep === 'ai' ? ' on' : ''}`} onClick={() => onPick({ rep: 'ai', faceUrl: undefined, faceLabel: undefined, faceId: undefined, aiPrompt })}>
                <div className="fp-oe">✨</div><div className="fp-on">AI 生成一张</div><div className="fp-od">按角色描述,出片时生成</div>
              </button>
              <button className={`fp-opt${char.rep === 'keep' ? ' on' : ''}`} onClick={() => onPick({ rep: 'keep', faceUrl: undefined, faceLabel: undefined, faceId: undefined })}>
                <div className="fp-oe">🚫</div><div className="fp-on">保留原片脸</div><div className="fp-od">不换、不锁</div>
              </button>
              <button className="fp-opt" onClick={() => fileRef.current?.click()}>
                <div className="fp-oe">{uploading ? '⏳' : '⬆️'}</div><div className="fp-on">{uploading ? '上传中…' : '上传新脸'}</div><div className="fp-od">本地图片入库</div>
              </button>
            </div>
            {char.rep === 'ai' && (
              <textarea className="fp-ai" rows={2} placeholder="(可选)补充长相描述,留空则按拆解角色档案生成" value={aiPrompt}
                onChange={(e) => setAiPrompt(e.target.value)} onBlur={() => onPick({ rep: 'ai', aiPrompt })} />
            )}
          </div>

          {/* 我的真人 */}
          <div className="fp-sec">
            <div className="fp-st">我的真人 · 已审核 {loading ? '· 加载中…' : `(${approved.length})`}</div>
            {!loading && approved.length === 0 && <div className="fp-empty">还没有已审核真人。可在「视频创作」里提交真人审核,或上传新脸。</div>}
            <div className="fp-grid">
              {approved.map((p) => (
                <div key={p._id} className={`fp-cell${char.faceId === p._id ? ' on' : ''}`} onClick={() => onPick({ rep: 'avatar', faceUrl: p.photo_urls[0], faceLabel: p.name, faceId: p._id })}>
                  <img src={p.photo_urls[0]} alt={p.name} /><div className="fp-cn">{p.name}</div>
                </div>
              ))}
            </div>
            {pending.length > 0 && <div className="fp-note">{pending.length} 个真人审核中(未通过不能锁脸)。</div>}
          </div>

          {/* 资产库人脸 */}
          <div className="fp-sec">
            <div className="fp-st">资产库 · 人脸/图片 {loading ? '' : `(${assets.length})`}</div>
            {!loading && assets.length === 0 && <div className="fp-empty">资产库暂无图片素材。</div>}
            <div className="fp-grid">
              {assets.map((a) => (
                <div key={a._id} className={`fp-cell${char.faceId === a._id ? ' on' : ''}`} onClick={() => onPick({ rep: 'avatar', faceUrl: a.url, faceLabel: a.name, faceId: a._id })}>
                  <img src={a.url} alt={a.name} /><div className="fp-cn">{a.name}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
        <input ref={fileRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={onUpload} />
      </div>
    </div>
  );
}
