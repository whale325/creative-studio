'use client';

// CloneTimeline — 爆款克隆画布:三轨对齐时间轴(原片/克隆/角色)。纯展示,状态由 CloneStudio 持有。
// 样式类(tl*/cblk…)定义在 CloneStudio 的 CLONE_CSS。gauge 由 CloneStudio 自己的 renderGauge 渲染。
import type { CloneUnit, CloneCharacter, BeatKey } from '@/lib/studio/clone-types';
import { BEAT_ORDER } from '@/lib/studio/clone-types';
import { cost, totalDur, fidEstimate, isDrift, SD_PRICE } from '@/lib/studio/clone-fidelity';

/* ============ 三轨时间轴 ============ */
export function CloneTimeline({ units, chars, selId, onSelectUnit, baseIds }: {
  units: CloneUnit[]; chars: CloneCharacter[]; selId: string | null; onSelectUnit: (id: string) => void;
  baseIds?: Set<string>; // 第4步:标黄代表单元(复刻基线)
}) {
  const T = totalDur(units) || 1;
  const flex = (u: CloneUnit) => ({ flex: `${u.dur} 0 0` });

  const ticks: number[] = [];
  for (let t = 0; t <= Math.ceil(T); t += 3) ticks.push(t);

  const present = new Set<BeatKey>(units.map((u) => u.beat));
  const dropped = BEAT_ORDER.filter((b) => !present.has(b));

  return (
    <div className="tlbox">
      <div className="tlruler">
        {ticks.map((t) => <span key={t} className="tk" style={{ left: `${(t / T) * 100}%` }}>{t}s</span>)}
      </div>

      {/* 原片轨(参考) */}
      <div className="tlrow">
        <div className="tllab">原片<br />参考</div>
        <div className="tltrack">
          {units.map((u) => (
            <div key={u.id} className={`oblk${u.id === selId ? ' hl' : ''}`} style={flex(u)}>
              <div className="ob">{u.beat}</div><div className="os">原片 {u.odur.toFixed(1)}s</div>
            </div>
          ))}
        </div>
      </div>

      {/* 克隆轨(生成单元,可点) */}
      <div className="tlrow">
        <div className="tllab">克隆<br />出片</div>
        <div className="tltrack">
          {units.map((u) => {
            const drift = isDrift(u, chars);
            const base = !!baseIds?.has(u.id);
            return (
              <div key={u.id} className={`cblk${u.id === selId ? ' on' : ''}${u.fresh ? ' fresh' : ''}${base ? ' base' : ''}`}
                style={flex(u)} onClick={() => onSelectUnit(u.id)}>
                {base && <span className="basetag">基线</span>}
                {drift && !base && <span className="warn" title="配角漂移">⚠</span>}
                <div className="cid">{u.fresh ? '✨' : ''}单元 {u.id}</div>
                <div className="cmeta"><span>{u.dur.toFixed(1)}s</span><span>¥{(u.dur * SD_PRICE).toFixed(1)}</span></div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 角色轨 */}
      <div className="tlrow">
        <div className="tllab">角色</div>
        <div className="tltrack" style={{ flexDirection: 'column', gap: 3 }}>
          {chars.map((ch) => (
            <div key={ch.id} className="chrow">
              {units.map((u) => (
                u.charIds.includes(ch.id)
                  ? <div key={u.id} className={`chseg ${ch.lock ? 'lock' : 'drift'}`} style={flex(u)}>{ch.lock ? '🔒' : '⚠'} {ch.id}{ch.lock ? '' : ' 不锁'}</div>
                  : <div key={u.id} className="chseg spacer" style={flex(u)} />
              ))}
            </div>
          ))}
        </div>
      </div>

      {dropped.length > 0 && (
        <div className="dropped">
          已删 beat:{dropped.map((b) => <span key={b} className="chip">{b} ✕</span>)}
          <span style={{ color: '#a7a9b0' }}>→ 结构维已扣分</span>
        </div>
      )}

      <div className="tlfoot">
        <span>总时长 <b>{T.toFixed(1)}s</b></span>
        <span>生成单元 <b>{units.length}</b></span>
        <span>预计 <b style={{ color: '#c2410c' }}>¥{cost(units, chars).toFixed(0)}</b></span>
        <span>复刻度预估 <b style={{ color: '#16a34a' }}>{fidEstimate(units, chars)}</b></span>
      </div>
      <div className="tlnote">点克隆单元在左侧编辑 · 上下对齐看克隆 vs 原片 · 块宽 = 真实时长</div>
    </div>
  );
}
