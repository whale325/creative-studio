// realperson-detour.ts — 真人 i2v 无感编排的"提审"侧。
//
// 背景:i2v 用真人图会被 seedance 隐私护栏拒(InputImageSensitiveContentDetected)。
// 真人审核是平台/admin 人工行为(火山私域虚拟人资产库),无法自动批。本模块做用户无感的
// 那半:撞拒 → 自动把那张图建成真人审核单(submitted)+ 入资产库(person),并把视频任务挂
// pending_review、关联该真人单。admin 过审(PATCH 回填 volcano_asset_id)后,create-task 的
// resumeApprovedDetours() 自动凭 realperson_id 续投视频。

import { realPersonColl, studioAssetsColl } from '@/lib/studio/gen-mongo';
import { createAsset } from '@/lib/studio/gateway';
import type { RealPersonDoc, StudioAssetDoc } from '@/lib/studio/gen-types';

// 渠道绑定的固定 group_id(管理员发)。配了才能走"全自动私域资产"路径;没配则降级到人工审核。
export function assetGroupId(): string {
  return process.env.ICLOUDSKY_ASSET_GROUP_ID || '';
}

/** icloudsky/seedance "输入图含真人" 的隐私拒绝特征。 */
export function isRealPersonBlock(err: string | undefined | null): boolean {
  return !!err && /InputImageSensitiveContentDetected|PrivacyInformation|may contain real person/i.test(err);
}

/**
 * 从一张真人图自动建真人单。优先调 icloudsky createAsset 建火山私域素材资产(全自动,
 * 火山处理 ready 后即可 i2v,无需人工);拿到 asset-id 存进 volcano_asset_id。group_id 未配
 * 或 createAsset 失败则降级——真人单留无 asset,走 admin 人工审核兜底。返回 realperson id。
 */
export async function autoSubmitRealPerson(opts: { imageUrl: string; username: string; model: string; name?: string }): Promise<string> {
  const now = new Date();
  const name = opts.name || `自动提审_${now.getTime()}`;

  let assetId: string | null = null;
  const gid = assetGroupId();
  if (gid) {
    try {
      const a = await createAsset({ model: opts.model, url: opts.imageUrl, group_id: gid, name });
      assetId = a?.id || null;
    } catch { /* 端点未开/网关抖动 → 降级人工 */ }
  }

  const doc: RealPersonDoc = {
    name,
    photo_urls: [opts.imageUrl],
    status: 'submitted',
    volcano_asset_library_id: gid || null,
    volcano_asset_id: assetId,          // createAsset 的 asset-id(全自动) 或 null(待人工)
    default_prompt: '',
    tags: ['自动提审', 'i2v', assetId ? 'auto-asset' : 'await-manual'],
    reviewed_by: null,
    reviewed_at: null,
    submitted_by: opts.username,
    created_at: now,
    updated_at: now,
  } as RealPersonDoc;
  const rpColl = await realPersonColl();
  const r = await rpColl.insertOne(doc as any);
  const rpId = String((r as any).insertedId);

  // 同步进资产库(person 类,审核通过前等同 locked)。best-effort,不阻断主流程。
  try {
    const asset: StudioAssetDoc = {
      kind: 'person',
      name,
      url: opts.imageUrl,
      default_prompt: '',
      tags: ['真人', '自动提审'],
      source: 'uploaded',
      realperson_id: rpId,
      username: opts.username,
      created_at: now,
      updated_at: now,
    } as StudioAssetDoc;
    await (await studioAssetsColl()).insertOne(asset as any);
  } catch { /* asset 入库失败不影响审核单 */ }

  return rpId;
}
