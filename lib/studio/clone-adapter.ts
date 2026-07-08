// lib/studio/clone-adapter.ts — 把 viral-shot-breakdown skill 的输出文档
// (blueprint.json + gen_plan.json + character_bible.json)映射成前端 CloneRun。
//
// 契约对齐核心:gen_plan 的 unit 只有 shot_ids,逐镜细节(vo/scene/camera/dur)在 blueprint;
// 角色锁脸(ref_url/asset_id)在 bible。adaptRun 做三方 join。外部 JSON 一律防御性读取。

import type {
  BackendRunBundle, BackendBlueprintShot,
  CloneRun, CloneUnit, CloneCharacter, CloneSource, BeatKey,
} from './clone-types';
import { BEAT_ORDER } from './clone-types';

/** unit_id → 展示字母 A/B/C…(>26 回退 U<n>)。 */
function unitLetter(n: number): string {
  return n >= 1 && n <= 26 ? String.fromCharCode(64 + n) : `U${n}`;
}

/** role_in_funnel → BeatKey(大写归一,未知回退 HOOK)。 */
function normBeat(s: string): BeatKey {
  const u = (s || '').toUpperCase();
  return (BEAT_ORDER as readonly string[]).includes(u) ? (u as BeatKey) : 'HOOK';
}

/** 原片分镜按 role_in_funnel 连续聚段,求每段时长。 */
function groupOrigBeats(shots: BackendBlueprintShot[]): { beat: BeatKey; dur: number }[] {
  const out: { beat: BeatKey; dur: number }[] = [];
  for (const s of shots) {
    const b = normBeat(s.role_in_funnel);
    const last = out[out.length - 1];
    if (last && last.beat === b) last.dur += s.dur || 0;
    else out.push({ beat: b, dur: s.dur || 0 });
  }
  return out.map((x) => ({ beat: x.beat, dur: +x.dur.toFixed(2) }));
}

function adaptSource(spec: unknown, fallbackDur: number): CloneSource {
  const s = (spec && typeof spec === 'object' ? spec : {}) as Record<string, any>;
  return {
    platform: String(s.platform ?? '—'),
    author: String(s.author ?? '—'),
    title: String(s.title ?? '原片'),
    durSec: Number(s.duration ?? s.dur ?? fallbackDur) || fallbackDur,
    width: Number(s.width ?? 1080) || 1080,
    height: Number(s.height ?? 1920) || 1920,
  };
}

/** skill 三件套 → CloneRun。 */
export function adaptRun(bundle: BackendRunBundle, title = '克隆 · 待命名'): CloneRun {
  const shots = bundle.blueprint?.shots ?? [];
  const units = bundle.genPlan?.units ?? [];
  const characters = bundle.bible?.characters ?? [];
  const shotById = new Map<number, BackendBlueprintShot>(shots.map((s) => [s.shot_id, s]));

  // 角色在多少个生成单元里出现(用于 主/配 判定:出现最多者=主角)。
  const appearCount = new Map<string, number>();
  for (const c of characters) {
    appearCount.set(c.char_id, units.filter((u) => c.shot_ids.some((sid) => u.shot_ids.includes(sid))).length);
  }
  const leadId = [...appearCount.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;

  const cloneUnits: CloneUnit[] = units.map((u) => {
    const uShots = u.shot_ids.map((id) => shotById.get(id)).filter(Boolean) as BackendBlueprintShot[];
    const odur = uShots.reduce((s, x) => s + (x.dur || 0), 0) || u.unit_dur;
    const vo = uShots.map((x) => x.vo).filter(Boolean).join(' ');
    const first = uShots[0];
    const lock = first ? [first.shot_size, first.camera, first.emotion].filter(Boolean).join(' · ') : '';
    const charIds = characters
      .filter((c) => c.shot_ids.some((sid) => u.shot_ids.includes(sid)))
      .map((c) => c.char_id);
    return {
      id: unitLetter(u.unit_id),
      unitId: u.unit_id,
      beat: normBeat(u.beat),
      shotIds: u.shot_ids,
      shotsLabel: u.shot_ids.length ? u.shot_ids.map((id) => `镜${id}`).join('+') : '(无原镜)',
      dur: u.unit_dur,
      odur: +odur.toFixed(2),
      lock,
      scene: u.merged_prompt || '',
      negative: u.negative || '',
      vo,
      charIds,
      ovrScene: false,
      ovrVo: false,
    };
  });

  const cloneChars: CloneCharacter[] = characters.map((c, i) => {
    const hasRef = !!(c.asset_id || c.ref_url);
    const isLead = c.char_id === leadId;
    return {
      id: c.char_id,
      label: `${c.char_id} · ${isLead ? '主角' : '配角'}`,
      emoji: isLead ? '🧑' : '👤',
      rep: hasRef ? 'avatar' : 'ai',
      desc: c.desc || '',
      // asset_id=硬锁脸;仅 ref_url=软锁;都没有=不锁(纯 T2V,会漂移)
      lock: !!c.asset_id || !!c.ref_url,
      faceUrl: c.ref_url || undefined,
      faceLabel: hasRef ? (c.source === 'user' ? `${c.char_id}·真人` : c.char_id) : undefined,
      faceId: c.asset_id || undefined,
    };
  });

  const totalDur = cloneUnits.reduce((s, u) => s + u.dur, 0);
  return {
    title,
    source: adaptSource(bundle.blueprint?.spec, totalDur),
    origBeats: groupOrigBeats(shots),
    units: cloneUnits,
    chars: cloneChars,
  };
}
