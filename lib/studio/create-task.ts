// lib/studio/create-task.ts — 生成任务的共享核心：解析 → 校验(纯) → 创建(IO)。
// 单发 (/api/generate) 与批量 (/api/generate/batch) 复用，确保两条路径行为一致。

import { ObjectId } from 'mongodb';
import { genTasksColl, realPersonColl } from '@/lib/studio/gen-mongo';
import { persistFromUrl, persistFromB64 } from '@/lib/studio/persist';
import { notifyGen, snippet } from '@/lib/studio/notify';
import { isRealPersonBlock, autoSubmitRealPerson, assetGroupId } from '@/lib/studio/realperson-detour';
import {
  createVideoTask, generateImages, isSuccess, isTerminal, extractVideoUrl,
  getAsset, isAssetReady, isAssetFailed,
  type VideoContentItem,
} from '@/lib/studio/gateway';
import {
  SEEDANCE_MODELS, IMAGE_MODEL_DEFAULT,
  type GenKind, type GenMode, type GenReference, type GenParams, type GenTaskDoc, type GenStatus,
} from '@/lib/studio/gen-types';
import { scanContentRedlines } from '@/lib/studio/content-redlines';

export const IMAGE_MODES: GenMode[] = ['t2i', 'i2i', 'ref'];
export const VIDEO_MODES: GenMode[] = ['t2v', 'mm', 'i2v', 'first_last'];

export interface GenSpec {
  kind: GenKind;
  mode: GenMode;
  model?: string;
  prompt: string;
  references: GenReference[];
  params: GenParams;
  conversation_id?: string;
  batch_id?: string;
}
export interface SpecError { error: string; status: number }

/* ---------- 纯函数：解析 + 校验（可单测，无 IO）---------- */

export function parseRefs(raw: unknown): GenReference[] {
  if (!Array.isArray(raw)) return [];
  const out: GenReference[] = [];
  for (const r of raw.slice(0, 12)) {
    const o = r as any;
    const type = ['image', 'video', 'audio'].includes(o?.type) ? o.type : null;
    if (!type) continue;
    out.push({
      type,
      url: typeof o?.url === 'string' ? o.url : '',
      role: typeof o?.role === 'string' ? o.role.slice(0, 40) : undefined,
      asset_id: typeof o?.asset_id === 'string' ? o.asset_id : undefined,
      realperson_id: typeof o?.realperson_id === 'string' ? o.realperson_id : undefined,
    });
  }
  return out;
}

export function parseParams(raw: any): GenParams {
  return {
    ratio: typeof raw?.ratio === 'string' ? raw.ratio : undefined,
    duration: Number.isFinite(raw?.duration) ? Math.max(4, Math.min(15, Math.round(raw.duration))) : undefined,
    resolution: typeof raw?.resolution === 'string' ? raw.resolution : undefined,
    size: typeof raw?.size === 'string' ? raw.size : undefined,
    n: Number.isFinite(raw?.n) ? Math.max(1, Math.min(4, Math.round(raw.n))) : undefined,
    generate_audio: typeof raw?.generate_audio === 'boolean' ? raw.generate_audio : undefined,
    watermark: typeof raw?.watermark === 'boolean' ? raw.watermark : undefined,
    seed: Number.isFinite(raw?.seed) ? Math.round(raw.seed) : undefined,
    quality: typeof raw?.quality === 'string' ? raw.quality : undefined,
  };
}

/** 把原始 body / 批量 item 解析成规范 spec。结构性问题返回 SpecError。 */
export function parseSpec(raw: any): GenSpec | SpecError {
  const kind: GenKind | null = raw?.kind === 'image' ? 'image' : raw?.kind === 'video' ? 'video' : null;
  if (!kind) return { error: 'kind must be image|video', status: 400 };
  const mode: GenMode = raw?.mode;
  return {
    kind,
    mode,
    model: typeof raw?.model === 'string' ? raw.model : undefined,
    prompt: String(raw?.prompt || '').slice(0, 4000),
    references: parseRefs(raw?.references),
    params: parseParams(raw?.params),
    conversation_id: typeof raw?.conversation_id === 'string' ? raw.conversation_id.slice(0, 80) : undefined,
    batch_id: typeof raw?.batch_id === 'string' ? raw.batch_id.slice(0, 60) : undefined,
  };
}

/**
 * 结构校验（模式合法性 + 内容存在）——纯结构，不含鉴权。
 * 权限（canGenerate / canVideo / 配额豁免）由各 app 的路由层在调用前自行 gate，
 * 这样 create-task 可被「内部白名单 studio」和「外部匿名生成页」共用。
 */
/** 一张能真正喂给上游的图：必须有非空 url（icloudsky content[].image_url.url 不能空）。 */
function hasUsableImage(refs: GenReference[]): boolean {
  return refs.some((r) => r.type === 'image' && !!(r.url && r.url.trim()));
}

export function validateSpec(spec: GenSpec): SpecError | null {
  if (spec.kind === 'image' && !IMAGE_MODES.includes(spec.mode)) return { error: 'invalid image mode', status: 400 };
  if (spec.kind === 'video' && !VIDEO_MODES.includes(spec.mode)) return { error: 'invalid video mode', status: 400 };
  if (!spec.prompt && spec.references.length === 0) return { error: '需要 prompt 或参考素材', status: 400 };
  // 必须有图的视频模式：提前拦截"空图槽"，否则发到 icloudsky 必 400 "url field cannot be empty"
  // （wenxuan 视频失败根因：i2v 提交时参考图 url 为空、无 asset/realperson id）。
  if (spec.kind === 'video' && spec.mode === 'i2v' && !hasUsableImage(spec.references)) {
    return { error: '图生视频(i2v)需要先上传或选择一张有效参考图', status: 400 };
  }
  if (spec.kind === 'video' && spec.mode === 'first_last' && !hasUsableImage(spec.references)) {
    return { error: '首尾帧视频需要至少一张有效参考图', status: 400 };
  }
  // 服务端内容红线硬过滤(F4):拦在调 icloudsky/seedance 前 —— 绕开剧本对话直发 generate/batch
  // 仍要过这道闸,防生成政治/暴力/违禁投流素材。generate + batch 都走 validateSpec,统一收口。
  const redline = scanContentRedlines(spec.prompt);
  if (redline.blocked) {
    return { error: `提示词触碰内容红线(${redline.category}),已拦截。请调整描述。`, status: 400 };
  }
  return null;
}

/**
 * 每日生成配额（防 token 失控）。按 用户×类型 实时 count 当日已落库任务——无需额外存储，
 * 重启不丢、天然准确。admin 豁免；env 配额 ≤0 / 未配置 = 不限。
 *   STUDIO_DAILY_IMAGE_CAP（默认 30 次/天）  STUDIO_DAILY_VIDEO_CAP（默认 10 次/天）
 * 计数口径=任务数（一个图片任务最多出 4 张）。当日 = 服务器本地 0 点起。
 */
export async function checkDailyQuota(username: string, kind: GenKind, exempt = false): Promise<SpecError | null> {
  if (exempt) return null; // 调用方（路由）决定是否豁免，如 admin
  const cap = kind === 'video'
    ? Number(process.env.STUDIO_DAILY_VIDEO_CAP ?? 10)
    : Number(process.env.STUDIO_DAILY_IMAGE_CAP ?? 30);
  if (!Number.isFinite(cap) || cap <= 0) return null;
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const coll = await genTasksColl();
  // 剪辑(mode=edit)走本地 ffmpeg,不烧 icloudsky 生成额度 → 不计入「视频生成」日配额。
  // (否则狂剪几刀就把生成配额吃光,撞"今日视频生成已达上限"假 429。)
  const q: Record<string, unknown> = { username, kind, created_at: { $gte: start } };
  if (kind === 'video') q.mode = { $ne: 'edit' };
  const used = await coll.countDocuments(q as any);
  if (used >= cap) {
    return { error: `今日${kind === 'video' ? '视频' : '图片'}生成已达上限（${cap} 次/天）。明天再试或联系管理员。`, status: 429 };
  }
  return null;
}

/* ---------- IO：创建任务（真人门控 + 调网关 + 落库）---------- */

function mapStatus(upstream: string): GenStatus {
  if (isSuccess(upstream)) return 'completed';
  if (upstream === 'failed') return 'failed';
  if (upstream === 'cancelled') return 'cancelled';
  if (upstream === 'queued') return 'queued';
  return 'running';
}

export function buildVideoContent(prompt: string, mode: GenMode, refs: GenReference[]): VideoContentItem[] {
  const content: VideoContentItem[] = [{ type: 'text', text: prompt }];
  // 防御:只拼有非空 url 的引用,绝不塞空 url(icloudsky 会 400)。
  const ok = (u?: string) => !!(u && u.trim());
  if (mode === 'i2v') {
    const img = refs.find((r) => r.type === 'image' && ok(r.url));
    if (img) content.push({ type: 'image_url', image_url: { url: img.url } });
  } else if (mode === 'first_last') {
    const imgs = refs.filter((r) => r.type === 'image' && ok(r.url));
    if (imgs[0]) content.push({ type: 'image_url', image_url: { url: imgs[0].url }, role: 'first_frame' });
    if (imgs[1]) content.push({ type: 'image_url', image_url: { url: imgs[1].url }, role: 'last_frame' });
  } else if (mode === 'mm') {
    for (const r of refs) {
      // 真人私域资产(带 asset_id)→ 交给 createVideoTask 以 asset://<id> 进 content(多人锁脸),
      // 这里跳过,绝不放裸 url(真人裸 url 会被隐私护栏拒)。
      if (r.type === 'image' && r.asset_id) continue;
      if (r.type === 'image' && ok(r.url)) content.push({ type: 'image_url', image_url: { url: r.url }, role: 'reference_image' });
      else if (r.type === 'video' && ok(r.url)) content.push({ type: 'video_url', video_url: { url: r.url }, role: 'reference_video' });
      else if (r.type === 'audio' && ok(r.url)) content.push({ type: 'audio_url', audio_url: { url: r.url }, role: 'reference_audio' });
    }
  }
  return content;
}

/** 从 refs 收集真人私域资产 id(带 asset_id 的 image)→ createVideoTask 以 asset://<id> 多人锁脸。 */
export function collectAssetIds(refs: GenReference[]): string[] {
  return [...new Set(refs.filter((r) => r.type === 'image' && r.asset_id).map((r) => r.asset_id!))];
}

function hashId(s: string): string {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return `u_${h.toString(16)}`;
}

export interface CreateResult { ok: boolean; status: number; task: any }

/** 真人参考门控（指南 §5.2.0）。抛错=拒绝。
 *  owner 隔离(F2 IDOR):非 admin 只能用自己提交(submitted_by===username)的真人资产,
 *  否则可盗用他人已过审的真人脸做 i2v deepfake。 */
async function gateRealPerson(refs: GenReference[], username: string, isAdmin = false): Promise<SpecError | null> {
  const personRefs = refs.filter((r) => r.realperson_id);
  if (!personRefs.length) return null;
  const rpColl = await realPersonColl();
  for (const r of personRefs) {
    let doc: any = null;
    try { doc = await rpColl.findOne({ _id: new ObjectId(r.realperson_id) } as any); } catch { /* invalid id */ }
    if (!doc) return { error: `真人资产不存在: ${r.realperson_id}`, status: 400 };
    if (!isAdmin && doc.submitted_by !== username) {
      return { error: '无权使用该真人资产', status: 403 };
    }
    if (doc.status !== 'approved' || !doc.volcano_asset_id) {
      return { error: `真人「${doc.name}」尚未审核通过（当前: ${doc.status}）`, status: 400 };
    }
    // 过审真人 → 把私域资产 id 填进 ref.asset_id,buildVideoContent/collectAssetIds 据此走
    // asset://<id> 锁脸(多个真人 ref → 多人各自锁脸)。
    if (!r.asset_id) r.asset_id = doc.volcano_asset_id;
    if (!r.url && Array.isArray(doc.photo_urls) && doc.photo_urls[0]) r.url = doc.photo_urls[0];
  }
  return null;
}

/**
 * 后台出图补完（fire-and-forget）。完成/失败都回写任务文档，前端轮询 GET /[taskId] 取最新态。
 * 同步等出图会被 Cloudflare 100s 切断 → 客户端 524（gpt-image-2 出图常 >100s）；故图片也走异步。
 * 依赖长驻 next 进程（Mac mini `next start`）：HTTP 响应返回后此 promise 仍继续执行。
 */
async function runImageGen(id: ObjectId, model: string, spec: GenSpec, username?: string): Promise<void> {
  const coll = await genTasksColl();
  const t0 = Date.now();
  try {
    const imgRes = await generateImages({
      model, prompt: spec.prompt, n: spec.params.n ?? 1,
      size: spec.params.size, quality: spec.params.quality || 'medium', output_format: 'png',
    });
    const ts = Date.now();
    const outputs = await Promise.all(imgRes.images.map(async (img, i) => {
      const fname = `studio_img_${ts}_${i}.png`;
      if (img.b64_json) return persistFromB64(img.b64_json, fname, 'image/png');
      if (img.url) return persistFromUrl(img.url, fname, 'image/png');
      throw new Error('image result has neither b64_json nor url');
    }));
    await coll.updateOne({ _id: id } as any, { $set: {
      status: 'completed', progress: 100, outputs, usage: imgRes.usage,
      completed_at: new Date(), updated_at: new Date(),
    } } as any);
    void notifyGen(`✅ vibix 图片完成 | ${username || '?'} | ${outputs.length}张 · ${((Date.now() - t0) / 1000).toFixed(1)}s\n${outputs[0] || ''}`);
  } catch (e: any) {
    await coll.updateOne({ _id: id } as any, { $set: {
      status: 'failed', error: String(e?.message || e).slice(0, 600),
      completed_at: new Date(), updated_at: new Date(),
    } } as any).catch(() => undefined);
    void notifyGen(`❌ vibix 图片失败 | ${username || '?'} | ${snippet(spec.prompt, 30)} · ${String(e?.message || e).slice(0, 120)}`);
  }
}

/**
 * 用任务文档里存的 spec 重跑一次图片生成（worker 恢复用）。
 * 图片走 fire-and-forget 后台，绑在 next 进程上——部署/崩溃会杀掉在飞的生成、
 * 任务永卡 running。reconciler 检测到停滞的图片任务时调本函数重跑（任务文档存了
 * prompt/model/params/references/mode，可无损重建）。带重试上限，烧不死也烧不爆。
 */
export async function recoverImageTask(doc: any): Promise<void> {
  const spec: GenSpec = {
    kind: 'image',
    mode: doc.mode,
    prompt: doc.prompt || '',
    references: doc.references || [],
    params: doc.params || {},
    model: doc.model,
    conversation_id: doc.conversation_id,
    batch_id: doc.batch_id,
  } as GenSpec;
  await runImageGen(doc._id as ObjectId, doc.model, spec, doc.username);
}

export interface ResumeResult { resumed: string[]; failed: string[]; waiting: string[] }

/**
 * 真人无感编排的"续投"侧(全自动,无需人工):扫 pending_review 视频任务,凭真人单的
 * volcano_asset_id(= icloudsky createAsset 建的私域素材资产 id)轮询 getAsset:
 *  - asset ready  → 用 metadata.asset_id 续投 i2v(content 只放 text,绕隐私护栏)→ running
 *  - asset failed → 视频判 failed(火山资产处理拒绝,如违规真人图)
 *  - asset processing / 还没 asset → 等待(下一 tick 再看)
 *  - 真人单被 admin 人工 reject → 尊重,判 failed
 * 由 reconcile cron 每 2min 调一次。火山资产处理通常几秒 ready,用户全程无感。
 */
const PENDING_TIMEOUT_MS = 30 * 60_000;  // pending_review 硬超时:超了判 failed,不让永久转圈
const RESUME_LEASE_MS = 90_000;          // 续投租约:防并发两 tick 双续投双花(< cron 2min,不拖慢)

export async function resumeApprovedDetours(now: Date = new Date()): Promise<ResumeResult> {
  const res: ResumeResult = { resumed: [], failed: [], waiting: [] };
  const coll = await genTasksColl();
  const rpColl = await realPersonColl();
  const tasks = await coll.find({ status: 'pending_review' } as any).toArray();
  for (const t of tasks as any[]) {
    const id = String(t._id);

    // #1 硬超时兜底:pending_review 超 30min(asset 永 processing / 无 asset 等人工 / 火山卡)→ failed,
    // 不让用户永久"生成中"。reconcile 只扫 running/queued 够不到这里,必须本函数自己兜。
    // 超时窗口从 resumed_at 起算(重新提审/续投后刷新),回退 created_at —— 否则一条几小时前
    // 失败的任务即使重新提审、资产已就绪,也会因 created_at 太老被永久误杀,续投永远跑不成。
    const timeoutAnchor = new Date(t.resumed_at || t.created_at || now).getTime();
    const ageMs = now.getTime() - timeoutAnchor;
    if (ageMs > PENDING_TIMEOUT_MS) {
      await coll.updateOne({ _id: t._id } as any, { $set: { status: 'failed', error: `真人素材超时未就绪(${Math.round(ageMs / 60000)}min) — 可能违规图或火山拥塞`, completed_at: now, updated_at: now } } as any);
      void notifyGen(`❌ vibix 视频失败 | ${t.username} | 真人素材超时未就绪,请重试或换图`);
      res.failed.push(id); continue;
    }

    // #3 原子租约认领:防两个重叠 cron tick 对同一任务双续投(双花)。只有抢到 lease 的 tick 往下走。
    const leaseFloor = new Date(now.getTime() - RESUME_LEASE_MS);
    const claim = await coll.findOneAndUpdate(
      { _id: t._id, status: 'pending_review',
        $or: [{ resume_at: { $exists: false } }, { resume_at: null }, { resume_at: { $lt: leaseFloor } }] } as any,
      { $set: { resume_at: now } } as any,
    );
    if (!claim || !(claim as any).value) { res.waiting.push(id); continue; } // 别的 tick 持锁

    let rp: any = null;
    try { rp = t.pending_realperson_id ? await rpColl.findOne({ _id: new ObjectId(t.pending_realperson_id) } as any) : null; } catch { /* invalid id */ }

    if (!rp) {
      await coll.updateOne({ _id: t._id } as any, { $set: { status: 'failed', error: '真人素材单缺失,无法续投', completed_at: now, updated_at: now } } as any);
      void notifyGen(`❌ vibix 视频失败 | ${t.username} | 真人素材单丢失`);
      res.failed.push(id); continue;
    }
    if (rp.status === 'rejected') {   // admin 人工拒
      await coll.updateOne({ _id: t._id } as any, { $set: { status: 'failed', error: `真人审核未通过: ${(rp.review_comment || 'rejected').slice(0, 200)}`, completed_at: now, updated_at: now } } as any);
      void notifyGen(`❌ vibix 视频失败 | ${t.username} | 真人审核未通过`);
      res.failed.push(id); continue;
    }
    if (!rp.volcano_asset_id) { res.waiting.push(id); continue; } // 还没建成 asset(group_id 没配等人工填,#1 超时会兜底)

    let asset: any;
    try {
      asset = await getAsset(rp.volcano_asset_id, t.model);
    } catch (e: any) {
      await coll.updateOne({ _id: t._id } as any, { $set: { updated_at: now, poll_error: String(e?.message || e).slice(0, 200) } } as any);
      res.waiting.push(id); continue;
    }

    if (isAssetFailed(asset.status || '')) {
      await coll.updateOne({ _id: t._id } as any, { $set: { status: 'failed', error: `真人素材资产处理失败(${asset.status})`, completed_at: now, updated_at: now } } as any);
      try { await rpColl.updateOne({ _id: rp._id } as any, { $set: { status: 'rejected', updated_at: now } } as any); } catch { /* */ }
      void notifyGen(`❌ vibix 视频失败 | ${t.username} | 真人素材资产被拒(${asset.status})`);
      res.failed.push(id); continue;
    }
    if (!isAssetReady(asset.status || '')) { res.waiting.push(id); continue; } // processing,#1 超时会兜底未知态/永 processing

    // asset ready → 续投:asset_id 经 createVideoTask 转成 content 的 asset://<id>(实测唯一不被隐私拒)。
    try {
      const vt = await createVideoTask({
        model: t.model, prompt: t.prompt,
        content: [{ type: 'text', text: t.prompt }],
        asset_id: rp.volcano_asset_id,
        ratio: t.params?.ratio || '16:9', duration: t.params?.duration ?? 5,
        resolution: t.params?.resolution || '720p', generate_audio: t.params?.generate_audio ?? true,
        watermark: t.params?.watermark ?? false, seed: t.params?.seed,
        safety_identifier: hashId(t.username),
      });
      const st = mapStatus(vt.status || 'queued');
      if (rp.status !== 'approved') { try { await rpColl.updateOne({ _id: rp._id } as any, { $set: { status: 'approved', volcano_asset_library_id: assetGroupId() || rp.volcano_asset_library_id, reviewed_by: 'auto-asset', reviewed_at: now, updated_at: now } } as any); } catch { /* */ } }
      await coll.updateOne({ _id: t._id } as any, { $set: {
        status: st === 'failed' ? 'failed' : 'running',
        upstream_task_id: vt.task_id || vt.id, error: null, poll_error: null, progress: 0,
        resumed_at: now,   // #2 续投时刻:reconcile 硬超时从此起算,不被原始 created_at 误杀
        updated_at: now,
      } } as any);
      void notifyGen(`🎬 vibix 真人素材就绪,自动续投视频 | ${t.username} | ${snippet(t.prompt)}`);
      res.resumed.push(id);
    } catch (e: any) {
      // #4 asset ready 但续投仍被隐私拒 = 真违规图,createAsset 蒙混过关了 — 直接 failed,
      // 绝不重试(否则每 tick 真调一次 seedance,死循环烧钱)。非隐私错(网关抖动)才留 waiting 重试。
      if (isRealPersonBlock(String(e?.message || e))) {
        await coll.updateOne({ _id: t._id } as any, { $set: { status: 'failed', error: '真人图违规,无法生成视频(素材就绪但仍被隐私护栏拒)', completed_at: now, updated_at: now } } as any);
        try { await rpColl.updateOne({ _id: rp._id } as any, { $set: { status: 'rejected', updated_at: now } } as any); } catch { /* */ }
        void notifyGen(`❌ vibix 视频失败 | ${t.username} | 真人图违规,无法生成`);
        res.failed.push(id);
      } else {
        await coll.updateOne({ _id: t._id } as any, { $set: { updated_at: now, poll_error: String(e?.message || e).slice(0, 200) } } as any);
        res.waiting.push(id);
      }
    }
  }
  return res;
}

export async function createGenTask(username: string, spec: GenSpec, opts?: { quotaExempt?: boolean; isAdmin?: boolean }): Promise<CreateResult> {
  const quotaErr = await checkDailyQuota(username, spec.kind, opts?.quotaExempt ?? false);
  if (quotaErr) return { ok: false, status: quotaErr.status, task: { error: quotaErr.error } };

  const rpErr = await gateRealPerson(spec.references, username, opts?.isAdmin ?? false);
  if (rpErr) return { ok: false, status: rpErr.status, task: { error: rpErr.error } };

  const now = new Date();
  const coll = await genTasksColl();
  const base = {
    references: spec.references, username,
    conversation_id: spec.conversation_id, batch_id: spec.batch_id,
    created_at: now, updated_at: now,
  };

  if (spec.kind === 'image') {
    const model = spec.model || process.env.IMAGE_MODEL || IMAGE_MODEL_DEFAULT;
    // 异步化：立即落 running 态并返回，出图在后台 runImageGen 补完（避免同步 >100s 触发 Cloudflare 524）。
    const doc: GenTaskDoc = {
      ...base, kind: 'image', mode: spec.mode, model, prompt: spec.prompt, params: spec.params,
      status: 'running', progress: 0, outputs: [], completed_at: null,
    } as GenTaskDoc;
    const r = await coll.insertOne(doc as any);
    const id = (r as any).insertedId as ObjectId;
    void notifyGen(`🎬 vibix 开始生成图片 | ${username} | ${snippet(spec.prompt)}`);
    void runImageGen(id, model, spec, username);
    return { ok: true, status: 200, task: { ...doc, _id: String(id) } };
  }

  // video
  const model = spec.model || process.env.VIDEO_MODEL_FAST || SEEDANCE_MODELS.fast;
  const content = buildVideoContent(spec.prompt, spec.mode, spec.references);
  const asset_ids = collectAssetIds(spec.references);  // 真人私域资产 → asset:// 多人锁脸
  let upstreamId: string | undefined;
  let status: GenStatus = 'queued';
  let progress = 0;
  let error: string | undefined;
  let outputs: string[] = [];
  let upstream_url: string | undefined;
  try {
    const t = await createVideoTask({
      model, prompt: spec.prompt, content, asset_ids,
      ratio: spec.params.ratio || '16:9', duration: spec.params.duration ?? 5,
      resolution: spec.params.resolution || '720p', generate_audio: spec.params.generate_audio ?? true,
      watermark: spec.params.watermark ?? false, seed: spec.params.seed,
      safety_identifier: hashId(username),
    });
    upstreamId = t.task_id || t.id;
    status = mapStatus(t.status || 'queued');
    progress = typeof t.progress === 'number' ? t.progress : 0;
    if (isTerminal(status) && isSuccess(t.status || '')) {
      const url = extractVideoUrl(t);
      if (url) { upstream_url = url; outputs = [await persistFromUrl(url, `studio_vid_${now.getTime()}.mp4`, 'video/mp4')]; status = 'completed'; progress = 100; }
    }
  } catch (e: any) { status = 'failed'; error = String(e?.message || e).slice(0, 600); }

  // 真人无感编排:任何带参考图的视频模式(i2v / mm / first_last)撞 seedance 隐私拒
  // → 不算失败,自动把那张图提交真人资产库审核 + 挂起,过审后由 resumeApprovedDetours()
  // 自动续投。用户无需手动提审/重试。
  let pending_realperson_id: string | undefined;
  const IMG_VIDEO_MODES = ['i2v', 'mm', 'first_last'];
  if (status === 'failed' && IMG_VIDEO_MODES.includes(spec.mode) && isRealPersonBlock(error)) {
    const imgUrl = spec.references.find((rf) => rf.type === 'image' && rf.url)?.url;
    if (imgUrl) {
      try {
        pending_realperson_id = await autoSubmitRealPerson({ imageUrl: imgUrl, username, model });
        status = 'pending_review';
        error = undefined;
      } catch { /* 提审失败则保持 failed */ }
    }
  }

  const doc: GenTaskDoc = {
    ...base, kind: 'video', mode: spec.mode, model, prompt: spec.prompt, params: spec.params,
    upstream_task_id: upstreamId, status, progress, outputs, upstream_url, error,
    completed_at: status === 'completed' ? now : null,
    pending_realperson_id,
  } as GenTaskDoc;
  const r = await coll.insertOne(doc as any);
  if (status === 'pending_review') void notifyGen(`🔒 vibix 检测到真人图 | ${username} | 已自动提交真人审核,过审后自动出片(无需重试)`);
  else if (status === 'failed') void notifyGen(`❌ vibix 视频提交失败 | ${username} | ${snippet(spec.prompt, 30)} · ${(error || '').slice(0, 120)}`);
  else if (status === 'completed') void notifyGen(`✅ vibix 视频完成 | ${username} | ${outputs[0] || ''}`);
  else void notifyGen(`🎬 vibix 开始生成视频 | ${username} | ${snippet(spec.prompt)}`);
  return { ok: status !== 'failed', status: status === 'failed' ? 502 : 200, task: { ...doc, _id: String((r as any).insertedId) } };
}
