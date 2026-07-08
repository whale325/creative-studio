// lib/studio/perms.ts — env 驱动的能力模型（仅 creative-studio）。
//
// 三档：
//   - admin（APP_ADMINS：admin, zekai）：视频生成 + 投放 + 看所有，全开
//   - 特许 user（STUDIO_VIDEO_ALLOW：aaa）：视频生成 + 看所有，但不能投放
//   - 普通 user（APP_USERS 其余：bethany, nelli）：只图片生成，看自己，无投放
//
// 投放 = admin only（STUDIO_VIDEO_ALLOW 不含投放能力）。

import type { Session } from '@/lib/auth';

function envSet(env: string | undefined): Set<string> {
  return new Set((env || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean));
}
function videoAllowList(): Set<string> {
  return envSet(process.env.STUDIO_VIDEO_ALLOW);
}
function genAllowList(): Set<string> {
  // 生成能力（图片 + 视频）白名单。env STUDIO_GEN_ALLOW 覆盖；未配置时默认仅 wenxuan + admin。
  const env = process.env.STUDIO_GEN_ALLOW;
  return envSet(env !== undefined ? env : 'wenxuan,admin');
}

/** 外部页：所有匿名访客都能生成（图+视频），成本由 generate 路由的预算护栏 + 限流管控。 */
export function canGenerate(_s: Session): boolean {
  return true;
}

/** 外部页：允许视频生成（同样受预算护栏约束）。 */
export function canVideo(_s: Session): boolean {
  return true;
}
/** 外部页：每个匿名访客只看自己的创作（互相不可见，保护隐私）。 */
export function canSeeAll(_s: Session): boolean {
  return false;
}
/** 外部页：无投放能力。 */
export function canDispatch(_s: Session): boolean {
  return false;
}

export type Caps = { admin: boolean; generate: boolean; video: boolean; seeAll: boolean; dispatch: boolean };
export function capsFor(s: Session): Caps {
  return { admin: s.role === 'admin', generate: canGenerate(s), video: canVideo(s), seeAll: canSeeAll(s), dispatch: canDispatch(s) };
}
