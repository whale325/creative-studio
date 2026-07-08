// lib/studio/clone-types.ts — 爆款克隆（viral clone）前端类型。
//
// 分两层：
//   1. 后端契约镜像（Backend*）— 严格对齐 skills-hub/viral-shot-breakdown 的产物：
//      gen_plan.json {units:[BackendGenUnit]} · character_bible.json {characters:[BackendCharacter]}。
//      Phase B 接真后端时，路由直接吐这些形状，前端写一个 adapter 映射到下面的 UI view-model。
//   2. UI view-model（Clone*）— 时间轴/单元编辑器/角色映射表直接消费、可编辑的形状。
//
// 当前 Phase A：fixture 直接产出 CloneRun（见 clone-fixture.ts），adapter 留到 Phase B。

/* ============ 1. 后端契约镜像（只读参考，勿在 UI 直接编辑） ============ */

/** 单元内一个原始镜头的只读细节（gen_plan 保留，供「含原镜①②」展示 + 复刻锁定约束）。 */
/** 对齐 synthesize.py 写出的 blueprint.json 每个镜头(逐镜细节真源)。 */
export interface BackendBlueprintShot {
  shot_id: number;
  t_start: number;
  t_end: number;
  dur: number;
  frame: string;
  shot_size: string;
  camera: string;
  scene: string;
  subjects: string;
  on_screen_text: string;
  emotion: string;
  vo: string;
  role_in_funnel: string;  // HOOK / BRIDGE / PROOF / CTA …
  t2v_prompt: string;
  negative: string;
}
export interface BackendBlueprint { video: unknown; spec: unknown; shots: BackendBlueprintShot[] }

/** 单元内一个出现角色的锁脸引用(gen_plan ref_chars[] 元素;多人同框各自 asset 锁脸)。 */
export interface BackendUnitRef {
  char_id: string;
  asset_id: string | null;
  ref_url: string | null;
}

/** 对齐 gen_plan.py 写出的每个生成单元。注意:**只有 shot_ids**,逐镜细节在 blueprint。 */
export interface BackendGenUnit {
  unit_id: number;
  beat: string;            // role_in_funnel
  shot_ids: number[];
  unit_dur: number;
  gen_duration: number;    // clamp(round(unit_dur), 4, 15)
  merged_prompt: string;
  negative: string;
  ref_chars?: BackendUnitRef[];  // 本单元全部出现角色(多人锁脸);旧 plan 可能无此字段
  ref_char: string | null;       // 主角色(向后兼容单字段)
  ref_url: string | null;
  ref_asset_id: string | null;
  rep_frame: string;
}
export interface BackendGenPlan { video: unknown; spec: unknown; units: BackendGenUnit[] }

/** 对齐 bible.py 写出的每个复现角色。 */
export interface BackendCharacter {
  char_id: string;
  desc: string;
  ref_url: string;
  asset_id: string | null;
  source: 'ai' | 'user';
  shot_ids: number[];
}
export interface BackendBible { characters: BackendCharacter[] }

/** skill 三件套打包(API 路由读 <run>/*.json 后回传给 adapter)。 */
export interface BackendRunBundle { blueprint: BackendBlueprint; genPlan: BackendGenPlan; bible: BackendBible }

/* ============ 2. UI view-model ============ */

export type BeatKey = 'HOOK' | 'BRIDGE' | 'PROOF' | 'CTA';
export const BEAT_ORDER: BeatKey[] = ['HOOK', 'BRIDGE', 'PROOF', 'CTA'];

/** 替换源类型：avatar=已解锁真人 / ai=gpt-image-2 生成 / upload=上传真人 / keep=保留原片脸（不换、不锁）。 */
export type RepSource = 'avatar' | 'ai' | 'upload' | 'keep';

/** 时间轴上一个可编辑的生成单元（= 真正出片的颗粒）。 */
export interface CloneUnit {
  id: string;            // 展示 id：A / B / C …（由 unit_id 派生）
  unitId: number;        // 后端 unit_id
  beat: BeatKey;
  shotIds: number[];
  shotsLabel: string;    // '①悬念开场 + ②痛点抛出'
  dur: number;           // 可编辑：单元时长（s）
  odur: number;          // 原片对应段时长（参考，不可编辑）
  lock: string;          // 复刻锁定（运镜/情绪，只读）
  scene: string;         // 可编辑：镜头脚本 · T2V Prompt（映射 merged_prompt）
  negative: string;      // 可编辑：T2V 规避词（映射 gen_plan.negative）
  vo: string;            // 可编辑：口播文案
  charIds: string[];     // 本单元出现的角色 char_id
  ovrScene: boolean;     // 是否已覆盖全局
  ovrVo: boolean;
  fresh?: boolean;       // AI 副驾新增
}

/** 角色映射表的一行。 */
export interface CloneCharacter {
  id: string;            // char_id
  label: string;         // '女1 · 主角'
  emoji: string;         // 展示头像 emoji
  rep: RepSource;        // 替换源类型
  lock: boolean;         // 是否锁脸（reference_image）
  desc: string;          // 可编辑：人物提示词/外观描述（映射 bible.desc;AI 生脸 + 跨片一致都靠它）
  faceUrl?: string;      // 选中的具体脸图 url（真人/资产/上传）
  faceLabel?: string;    // 显示名（覆盖 rep 默认标签）
  faceId?: string;       // realperson_id 或 asset _id（来源追溯）
  aiPrompt?: string;     // rep='ai' 时的可选生成描述
}

export interface CloneSource {
  platform: string;
  author: string;
  title: string;
  durSec: number;
  width: number;
  height: number;
}

/** 一次克隆运行的全量数据（fixture / 真后端都收敛到这里）。 */
export interface CloneRun {
  title: string;
  source: CloneSource;
  origBeats: { beat: BeatKey; dur: number }[];  // 原片参考分镜
  units: CloneUnit[];
  chars: CloneCharacter[];
}

/* ============ 展示辅助 ============ */

export const BEAT_LABEL: Record<BeatKey, string> = {
  HOOK: 'HOOK', BRIDGE: 'BRIDGE', PROOF: 'PROOF', CTA: 'CTA',
};

export const REP_LABEL: Record<RepSource, string> = {
  avatar: '我的 avatar·Tao',
  ai: 'AI 生成一张',
  upload: '上传真人照',
  keep: '保留原片脸',
};

/**
 * 角色卡「📸 参考图来源」标签 —— 描述这张脸从哪来(对齐原型 charRef 的 refSrc)。
 * 与 REP_LABEL 的区别:这里强调"来源语义"(原片脸不另生成 / AI 按提示词生成 / …),
 * 且 avatar/upload 若已选具体脸(faceLabel)则回显具体名,做到来源可追溯。
 */
export function refSourceLabel(c: CloneCharacter): string {
  switch (c.rep) {
    case 'keep': return '原片脸(不另生成)';
    case 'ai': return 'AI 按提示词生成';
    case 'upload': return c.faceLabel ? `上传真人照 · ${c.faceLabel}` : '上传真人照';
    case 'avatar': return c.faceLabel || '我的 avatar';
    default: return REP_LABEL[c.rep];
  }
}
