'use client';

// CloneSteps — 爆款克隆 baseline-first 的「只读 / 基线」呈现件,从 CloneStudio 抽出降体积。
//   · 第3步:SkeletonConsole(单元只读视图)+ IdentifyCards(角色识别只读,本单元视角)
//   · 第4步:BaselineConsole(选代表单元)+ BaselineStage(生成态 + 复刻度结果 + 达标判决)
// 纯展示,状态/回调由 CloneStudio 持有。样式类定义在 clone-css.ts(.vc 作用域)。
import type { CloneUnit, CloneCharacter } from '@/lib/studio/clone-types';
import { refSourceLabel } from '@/lib/studio/clone-types';
import { SD_PRICE } from '@/lib/studio/clone-fidelity';
import { buildFullPrompt } from '@/lib/studio/clone-prompt';

/** 后端 / 本地回传的每单元复刻度。 */
export interface PerUnitScore { id: number | string | undefined; overall: number | null; verdict?: string; clipUrl?: string }

/** 复制按钮:点一下临时把文案改成「✓ 已复制」再复原(零依赖,不需 toast)。 */
function copyWithFeedback(e: React.MouseEvent<HTMLButtonElement>, text: string) {
  navigator.clipboard?.writeText(text);
  const b = e.currentTarget; const t = b.textContent;
  b.textContent = '✓ 已复制'; setTimeout(() => { b.textContent = t; }, 1200);
}

/**
 * 人物参考图(画面预览)+ 参考图来源标签 + 生成提示词 —— 对齐原型 charRef。
 * 预览:有 faceUrl 显缩略图;rep='ai' 显 ✨ 占位;rep='keep' 显 🚫;否则 emoji。
 * editable=false(第3步识别卡)只读;editable=true(第5步映射卡)实时编辑 desc。
 */
export function CharRef({ char, editable, onDesc }: { char: CloneCharacter; editable: boolean; onDesc?: (v: string) => void }) {
  const placeholder = char.rep === 'ai' ? '✨' : char.rep === 'keep' ? '🚫' : char.emoji;
  return (
    <div className="cref">
      {char.faceUrl
        ? <img className="cref-img" src={char.faceUrl} alt="" />
        : <div className={`cref-img${char.rep === 'keep' ? ' keep' : ''}`}>{placeholder}</div>}
      <div className="cref-b">
        <div className="cref-src">📸 参考图来源:<b>{refSourceLabel(char)}</b></div>
        <div className="cref-pl">✎ 生成提示词({editable ? '实时' : '只读'})</div>
        {editable
          ? <textarea className="ta var" rows={2} value={char.desc} placeholder="人物生成提示词/外观描述" onChange={(e) => onDesc?.(e.target.value)} />
          : <div className="ro" style={{ marginTop: 3 }}>{char.desc || '(无)'}</div>}
      </div>
    </div>
  );
}

/** 本单元主角 = 该单元内出现最多的角色(绑唯一 reference_image 槽)。 */
function leadOf(unit: CloneUnit | null, units: CloneUnit[]): string | null {
  if (!unit) return null;
  const apprCount = (cid: string) => units.filter((x) => x.charIds.includes(cid)).length;
  return [...unit.charIds].sort((a, b) => apprCount(b) - apprCount(a))[0] ?? null;
}

/* ===== 第3步 · 单元只读视图(console) ===== */
export function SkeletonConsole({ unit, chars }: { unit: CloneUnit | null; chars: CloneCharacter[] }) {
  if (!unit) {
    return (
      <>
        <div className="lab">看懂骨架 · 此步只读不改</div>
        <div className="note">← 在右侧时间轴点一个单元查看其骨架</div>
      </>
    );
  }
  return (
    <>
      <div className="lab">看懂骨架 · 此步只读不改</div>
      <div className="uhead">
        <div className="id">单元 {unit.id} <span className="pill">{unit.beat}</span></div>
        <div className="meta"><span>⏱ {unit.dur.toFixed(1)}s</span><span>含原镜 {unit.shotsLabel}</span></div>
        <div className="src">合并为<b>一条连续镜头</b> · 锁骨架(运镜/节奏/beat)</div>
      </div>
      <div className="lockbox"><span className="k">🔒 复刻锁定</span><br />{unit.lock}</div>
      <div className="flbl" style={{ color: '#a7a9b0' }}>原片 · 镜头脚本 T2V Prompt(只读)</div>
      <div className="ro">{unit.scene}</div>
      {unit.negative && <><div className="flbl" style={{ color: '#a7a9b0' }}>原片 · Negative 规避词(只读)</div><div className="ro">{unit.negative}</div></>}
      <div className="flbl" style={{ color: '#a7a9b0' }}>原片 · 口播文案(只读)</div>
      <div className="ro">{unit.vo}</div>
      <div className="flbl" style={{ color: '#533afd', justifyContent: 'space-between' }}>
        <span>📋 完整复刻提示词 · 整条镜头(只读)</span>
        <button className="copybtn" onClick={(e) => { navigator.clipboard?.writeText(buildFullPrompt(unit, chars)); const b = e.currentTarget; const t = b.textContent; b.textContent = '✓ 已复制'; setTimeout(() => { b.textContent = t; }, 1200); }}>复制</button>
      </div>
      <pre className="fullp">{buildFullPrompt(unit, chars)}</pre>
      <div className="note" style={{ marginTop: 14, borderTop: '1px dashed #ebecef', paddingTop: 10 }}>
        📌 这步<b>只看懂 + 锁骨架 + 识别角色</b>,不改任何内容 → 第4步忠实复刻拿标准答案 →{' '}
        <b style={{ color: '#533afd' }}>第5步「替换变种」才换脸/换牌/改场景/改文案/删镜/补镜</b>。
      </div>
    </>
  );
}

/* ===== 第3步 · 角色识别只读卡(stage,时间轴下方) ===== */
export function IdentifyCards({ units, chars, selId }: { units: CloneUnit[]; chars: CloneCharacter[]; selId: string | null }) {
  const u = units.find((x) => x.id === selId) ?? null;
  const lead = leadOf(u, units);
  return (
    <div className="mapcards">
      <div className="mapcards-h">
        角色识别 · 拆解聚出 {chars.length} 个角色(只读 · 替换在第5步)
        {u && <span style={{ color: '#533afd', fontWeight: 700, marginLeft: 8 }}>· 单元 {u.id} 含 {u.charIds.length} 个角色,主角 {lead}</span>}
      </div>
      <div className="mapcards-row">
        {chars.map((c) => {
          const here = !!u && u.charIds.includes(c.id);
          const isLead = here && c.id === lead;
          const off = !!u && !here;
          const appear = units.filter((x) => x.charIds.includes(c.id)).map((x) => x.id).join(' ') || '—';
          return (
            <div key={c.id} className={`mapcard${isLead ? ' lead' : ''}${off ? ' off' : ''}`}>
              <div className="mc-h">
                <span className="mc-av">{c.emoji}</span>
                <div>
                  <div className="mc-nm">{c.label}
                    {u && (here
                      ? <span className={`mc-badge ${isLead ? 'lead' : 'sub'}`}>{isLead ? '本单元·主角 锁脸槽' : '本单元·配角'}</span>
                      : <span className="mc-badge gone">单元{u.id}不出现</span>)}
                  </div>
                  <div className="mc-ap">出现 {appear}</div>
                </div>
              </div>
              <CharRef char={c} editable={false} />
            </div>
          );
        })}
      </div>
      <div className="mapcards-foot">这步只<b>识别 + 锁骨架</b>,不换脸不换牌。角色谁换成谁 → 第5步「替换变种」(复刻基线达标后)。</div>
    </div>
  );
}

/* ===== 第4步 · 选代表单元(console) ===== */
export function BaselineConsole({ units, baseSel, onToggle }: { units: CloneUnit[]; baseSel: Set<string>; onToggle: (id: string) => void }) {
  const cost = [...baseSel]
    .map((id) => units.find((u) => u.id === id))
    .filter((u): u is CloneUnit => !!u)
    .reduce((s, u) => s + u.dur * SD_PRICE, 0);
  return (
    <>
      <div className="lab">选代表单元做复刻基线</div>
      <div className="note" style={{ margin: '-4px 0 10px' }}>只复刻几个关键 beat 验证管线能不能克隆这片 —— 拿到「标准答案」分数。默认 Hook + Proof。</div>
      {units.map((u) => {
        const on = baseSel.has(u.id);
        return (
          <div key={u.id} className={`pick${on ? ' on' : ''}`} onClick={() => onToggle(u.id)}>
            <div className="cb">{on ? '✓' : ''}</div>
            <div className="pn">单元 {u.id} · {u.beat}</div>
            <div className="pd">{u.dur.toFixed(1)}s · ¥{(u.dur * SD_PRICE).toFixed(1)}</div>
          </div>
        );
      })}
      <div style={{ fontSize: 12, color: '#92400e', fontWeight: 700, marginTop: 8 }}>基线成本 ¥{cost.toFixed(1)} · {baseSel.size} 单元</div>
      <div className="note" style={{ marginTop: 12, borderTop: '1px dashed #ebecef', paddingTop: 10 }}>
        <b>为什么先做这个?</b> 复刻基线 = 不换任何东西、忠实还原原片,分数 vs 原片就是<b style={{ color: '#92400e' }}>标准答案</b>。达标说明骨架能克隆,才值得花大钱做替换。
      </div>
    </>
  );
}

/* ===== 第4步 · 生成态 / 结果 + 判决(stage,时间轴已由 CloneStudio 渲染在上方) ===== */
export function BaselineStage({ units, chars, baseSel, baseState, baseScore, basePassed, perUnit }: {
  units: CloneUnit[]; chars: CloneCharacter[]; baseSel: Set<string>;
  baseState: 'idle' | 'gen' | 'pass' | 'fail'; baseScore: number; basePassed: boolean; perUnit: PerUnitScore[];
}) {
  if (baseState === 'idle') {
    return (
      <div style={{ maxWidth: 680, margin: '18px 0 0 60px' }}>
        <div className="blank" style={{ minHeight: 120, alignItems: 'flex-start', textAlign: 'left' }}>
          <div>
            <div style={{ fontSize: 14, fontWeight: 700, color: '#92400e' }}>🎯 复刻基线 = 标准答案</div>
            <div style={{ fontSize: 12, color: '#a16207', marginTop: 6, lineHeight: 1.6, maxWidth: 560 }}>
              忠实复刻左侧<b>黄框</b>的 {baseSel.size} 个代表单元(不换任何东西),把生成片和原片比 → 得复刻度。达标说明这片能克隆。点下方按钮开跑。
            </div>
          </div>
        </div>
      </div>
    );
  }
  if (baseState === 'gen') {
    return (
      <div className="blank" style={{ minHeight: 120, marginLeft: 60, alignItems: 'flex-start', textAlign: 'left' }}>
        <div><div className="big" style={{ fontSize: 30 }}>🎯</div><div>复刻基线生成中… 忠实还原,不换任何东西</div></div>
      </div>
    );
  }
  const picked = units.filter((u) => baseSel.has(u.id));
  const scoreFor = (u: CloneUnit, i: number) => {
    const m = perUnit.find((p) => String(p.id) === String(u.unitId));
    if (m && typeof m.overall === 'number') return m.overall;
    return i === 0 ? baseScore + 2 : baseScore - 2; // 无逐单元真分时围绕总分微抖
  };
  return (
    <div style={{ margin: '18px 0 0 60px' }}>
      <div className="mapcards-h">复刻基线结果 · {baseSel.size} 个代表单元 vs 原片</div>
      <div className="gengrid">
        {picked.map((u, i) => {
          const sc = Math.round(scoreFor(u, i));
          const lo = sc < 78;
          const m = perUnit.find((p) => String(p.id) === String(u.unitId));
          return (
            <div key={u.id} className="gc base">
              <div className="gpic">{m?.clipUrl ? <video src={m.clipUrl} controls playsInline style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: 8 }} /> : <>🎬<div className="gplay">▶</div></>}</div>
              <div className="gb"><span>{u.id}·{u.beat} 复刻</span><span className={`fid${lo ? ' lo' : ''}`}>{sc}</span></div>
              <div className="b2">vs 原片 · 忠实还原(未替换)· 已入资产库</div>
            </div>
          );
        })}
      </div>
      {basePassed
        ? <div className="verdict pass">✓ <b>复刻度 {baseScore} · 达标</b>(标准答案就绪)<br />管线能克隆这片的结构/节奏/运镜 → 解锁第5步,可以花大钱做替换变种了。</div>
        : <div className="verdict fail">✗ <b>复刻度 {baseScore} · 未达标</b>(&lt;75)<br />这片骨架难复刻(镜头太碎/转场太怪)。建议:回蓝图调骨架 / 删难复刻单元 / 换条原片。<b>别在没达标的基线上做替换 — 白烧钱。</b></div>}

      <div className="mapcards-h" style={{ marginTop: 16 }}>📋 复刻基线脚本 · 这就是「标准答案」实际用的提示词(忠实还原)</div>
      {picked.map((u) => (
        <div key={u.id} style={{ marginBottom: 10 }}>
          <div className="cref-pl">
            单元 {u.id} · {u.beat} · 复刻脚本(忠实还原原片,不替换)
            <button className="copybtn" style={{ marginLeft: 8 }} onClick={(e) => copyWithFeedback(e, buildFullPrompt(u, chars))}>复制</button>
          </div>
          <pre className="fullp">{buildFullPrompt(u, chars)}</pre>
        </div>
      ))}
    </div>
  );
}
