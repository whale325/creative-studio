// realperson-detour.test.ts — 真人 i2v 全自动编排(createAsset + asset_id i2v)状态机回归网。
// 真实内存 mongo(不 mock DB);只 mock 外部 icloudsky: createAsset / getAsset / createVideoTask。

import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';

const { createVideoTaskMock, createAssetMock, getAssetMock } = vi.hoisted(() => ({
  createVideoTaskMock: vi.fn(), createAssetMock: vi.fn(), getAssetMock: vi.fn(),
}));
vi.mock('@/lib/studio/gateway', async (importActual) => {
  const actual = await importActual<any>();
  return {
    ...actual,                       // isAssetReady/isAssetFailed 用真函数
    createVideoTask: (...a: any[]) => createVideoTaskMock(...a),
    createAsset: (...a: any[]) => createAssetMock(...a),
    getAsset: (...a: any[]) => getAssetMock(...a),
  };
});

import { isRealPersonBlock, autoSubmitRealPerson } from '@/lib/studio/realperson-detour';
import { resumeApprovedDetours } from '@/lib/studio/create-task';
import { genTasksColl, realPersonColl } from '@/lib/studio/gen-mongo';

let mongod: MongoMemoryServer;
let seq = 0;

async function pendingTask(rpId: string | undefined, over: any = {}) {
  seq += 1;
  const coll = await genTasksColl();
  const doc = {
    _id: `pr${seq}`, username: 'wenxuan', kind: 'video', mode: 'i2v', model: 'doubao-seedance-2-0-fast',
    prompt: '让真人讲文案', params: { duration: 5, resolution: '720p' }, references: [],
    status: 'pending_review', progress: 0, outputs: [], pending_realperson_id: rpId,
    created_at: new Date(), updated_at: new Date(), ...over,
  };
  await coll.insertOne(doc as any);
  return doc._id;
}
async function realperson(over: any = {}) {
  const rpColl = await realPersonColl();
  const r = await rpColl.insertOne({
    name: 'rp', photo_urls: ['https://s3/face.png'], status: 'submitted',
    volcano_asset_id: 'asset-2026xxxx', submitted_by: 'wenxuan',
    created_at: new Date(), updated_at: new Date(), ...over,
  } as any);
  return String((r as any).insertedId);
}
async function getTask(id: string) { return (await genTasksColl()).findOne({ _id: id } as any); }

beforeAll(async () => {
  mongod = await MongoMemoryServer.create({ binary: { version: '4.4.28' } });
  process.env.PG_SECRETS_MONGO_URI = mongod.getUri();
  process.env.MONGODB_DB = 'studio_test';
}, 120_000);
afterAll(async () => { await mongod?.stop(); });
beforeEach(async () => {
  await (await genTasksColl()).deleteMany({} as any);
  await (await realPersonColl()).deleteMany({} as any);
  createVideoTaskMock.mockReset();
  createAssetMock.mockReset();
  getAssetMock.mockReset();
  delete process.env.ICLOUDSKY_ASSET_GROUP_ID;
});

describe('isRealPersonBlock', () => {
  it('命中 seedance 真人隐私拒绝特征', () => {
    expect(isRealPersonBlock('icloudsky 400: {"code":"InputImageSensitiveContentDetected.PrivacyInformation"}')).toBe(true);
    expect(isRealPersonBlock('icloudsky 400: InvalidParameter url empty')).toBe(false);
    expect(isRealPersonBlock(undefined)).toBe(false);
  });
});

describe('autoSubmitRealPerson', () => {
  it('配了 group_id → 调 createAsset,把 asset-id 存进 volcano_asset_id', async () => {
    process.env.ICLOUDSKY_ASSET_GROUP_ID = 'group-xxx';
    createAssetMock.mockResolvedValue({ id: 'asset-AAA', status: 'processing' });
    const id = await autoSubmitRealPerson({ imageUrl: 'https://s3/face.png', username: 'wenxuan', model: 'm' });
    expect(createAssetMock).toHaveBeenCalledTimes(1);
    const rp = await (await realPersonColl()).findOne({ _id: { $exists: true } } as any);
    expect(rp!.volcano_asset_id).toBe('asset-AAA');
    expect(rp!.status).toBe('submitted');
    expect(String(rp!._id)).toBe(id);
  });

  it('没配 group_id → 不调 createAsset,volcano_asset_id 为 null(降级人工)', async () => {
    const id = await autoSubmitRealPerson({ imageUrl: 'https://s3/face.png', username: 'wenxuan', model: 'm' });
    expect(createAssetMock).not.toHaveBeenCalled();
    const rp = await (await realPersonColl()).findOne({} as any);
    expect(rp!.volcano_asset_id).toBeNull();
    expect(id).toBeTruthy();
  });

  it('createAsset 抛错 → 降级:真人单仍建成,volcano_asset_id null', async () => {
    process.env.ICLOUDSKY_ASSET_GROUP_ID = 'group-xxx';
    createAssetMock.mockRejectedValue(new Error('endpoint 404'));
    await autoSubmitRealPerson({ imageUrl: 'https://s3/face.png', username: 'wenxuan', model: 'm' });
    const rp = await (await realPersonColl()).findOne({} as any);
    expect(rp!.volcano_asset_id).toBeNull();
  });
});

describe('resumeApprovedDetours — 全自动 asset 状态机', () => {
  it('asset ready → 用 asset_id 续投 i2v(content 只放 text)→ running', async () => {
    const rpId = await realperson({ volcano_asset_id: 'asset-RDY' });
    await pendingTask(rpId);
    getAssetMock.mockResolvedValue({ id: 'asset-RDY', status: 'ready', url: 'https://tos/face.png' });
    createVideoTaskMock.mockResolvedValue({ task_id: 'task_resumed', status: 'queued' });

    const res = await resumeApprovedDetours();

    expect(res.resumed.length).toBe(1);
    // 关键:续投必须用 asset_id + content 只 text(不塞 image_url,否则被隐私拒)
    const call = createVideoTaskMock.mock.calls[0][0];
    expect(call.asset_id).toBe('asset-RDY');
    expect(call.content).toEqual([{ type: 'text', text: '让真人讲文案' }]);
    const t = await getTask(res.resumed[0]);
    expect(t!.status).toBe('running');
    expect(t!.upstream_task_id).toBe('task_resumed');
  });

  it('asset processing → 等待(不续投)', async () => {
    const rpId = await realperson();
    const id = await pendingTask(rpId);
    getAssetMock.mockResolvedValue({ id: 'x', status: 'processing' });
    const res = await resumeApprovedDetours();
    expect(res.waiting).toContain(id);
    expect((await getTask(id))!.status).toBe('pending_review');
    expect(createVideoTaskMock).not.toHaveBeenCalled();
  });

  it('asset failed(违规真人图被火山拒)→ 任务 failed', async () => {
    const rpId = await realperson();
    const id = await pendingTask(rpId);
    getAssetMock.mockResolvedValue({ id: 'x', status: 'failed' });
    const res = await resumeApprovedDetours();
    expect(res.failed).toContain(id);
    expect((await getTask(id))!.status).toBe('failed');
    expect(createVideoTaskMock).not.toHaveBeenCalled();
  });

  it('admin 人工 reject → 任务 failed(尊重人工)', async () => {
    const rpId = await realperson({ status: 'rejected', review_comment: '非本人' });
    const id = await pendingTask(rpId);
    const res = await resumeApprovedDetours();
    expect(res.failed).toContain(id);
    expect(getAssetMock).not.toHaveBeenCalled();
  });

  it('还没建成 asset(volcano_asset_id null)→ 等待', async () => {
    const rpId = await realperson({ volcano_asset_id: null });
    const id = await pendingTask(rpId);
    const res = await resumeApprovedDetours();
    expect(res.waiting).toContain(id);
    expect(getAssetMock).not.toHaveBeenCalled();
  });

  it('真人单丢失 → 判 failed(不无限挂起)', async () => {
    const id = await pendingTask('6a00000000000000000000ff');
    const res = await resumeApprovedDetours();
    expect(res.failed).toContain(id);
    expect((await getTask(id))!.status).toBe('failed');
  });

  it('getAsset 报错 → 留 pending 下轮重试(不丢)', async () => {
    const rpId = await realperson();
    const id = await pendingTask(rpId);
    getAssetMock.mockRejectedValue(new Error('gateway flap'));
    const res = await resumeApprovedDetours();
    expect(res.waiting).toContain(id);
    expect((await getTask(id))!.status).toBe('pending_review');
  });

  it('asset ready 但续投网关抖动(非隐私) → 留 pending 重试(不丢)', async () => {
    const rpId = await realperson();
    const id = await pendingTask(rpId);
    getAssetMock.mockResolvedValue({ id: 'x', status: 'ready' });
    createVideoTaskMock.mockRejectedValue(new Error('flap'));
    const res = await resumeApprovedDetours();
    expect(res.waiting).toContain(id);
    expect((await getTask(id))!.status).toBe('pending_review');
  });

  // ── 红蓝演习揪出的 5 卡点回归 ──
  it('卡点#1: pending_review 超 30min → failed(不永久转圈)', async () => {
    const rpId = await realperson();
    const id = await pendingTask(rpId, { created_at: new Date(Date.now() - 31 * 60_000) });
    getAssetMock.mockResolvedValue({ id: 'x', status: 'processing' }); // 永 processing
    const res = await resumeApprovedDetours();
    expect(res.failed).toContain(id);
    const t = await getTask(id);
    expect(t!.status).toBe('failed');
    expect(t!.error).toContain('超时');
    expect(getAssetMock).not.toHaveBeenCalled(); // 超时先于一切,不再轮询
  });

  it('卡点#2: 续投成功设 resumed_at(reconcile 从此起算超时,防误杀)', async () => {
    const rpId = await realperson();
    // 原始 created_at 很久以前(模拟周末没人审/火山慢),但续投后应靠 resumed_at 不被误杀
    const id = await pendingTask(rpId, { created_at: new Date(Date.now() - 20 * 60_000) });
    getAssetMock.mockResolvedValue({ id: 'x', status: 'ready' });
    createVideoTaskMock.mockResolvedValue({ task_id: 'task_r', status: 'queued' });
    await resumeApprovedDetours();
    const t = await getTask(id);
    expect(t!.status).toBe('running');
    expect(t!.resumed_at).toBeTruthy();
  });

  it('卡点#3: 并发两 tick → lease 防双续投(createVideoTask 只调一次)', async () => {
    const rpId = await realperson();
    await pendingTask(rpId);
    getAssetMock.mockResolvedValue({ id: 'x', status: 'ready' });
    createVideoTaskMock.mockResolvedValue({ task_id: 'task_once', status: 'queued' });
    await Promise.all([resumeApprovedDetours(), resumeApprovedDetours()]);
    expect(createVideoTaskMock).toHaveBeenCalledTimes(1); // 双花被 lease 挡住
  });

  it('卡点#4: asset ready 但续投仍隐私拒 → failed 不重试(防死循环烧钱)', async () => {
    const rpId = await realperson();
    const id = await pendingTask(rpId);
    getAssetMock.mockResolvedValue({ id: 'x', status: 'ready' });
    createVideoTaskMock.mockRejectedValue(new Error('400 InputImageSensitiveContentDetected.PrivacyInformation'));
    const res = await resumeApprovedDetours();
    expect(res.failed).toContain(id);          // 判 failed,不是 waiting
    expect((await getTask(id))!.status).toBe('failed');
    // 第二轮:已 failed,不再续投(不会再烧钱)
    createVideoTaskMock.mockClear();
    await resumeApprovedDetours();
    expect(createVideoTaskMock).not.toHaveBeenCalled();
  });
});
