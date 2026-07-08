// 反向验证(red→green)· F2 IDOR — 跨用户越权(需真 mongo + mock 外部调用)。
//  · syncEditJob:旧代码 filter={upstream_task_id} 无 owner → 任意用户读改他人剪辑成片。
//  · gateRealPerson:旧代码不校验 submitted_by → 盗用他人已过审真人脸做 i2v deepfake。
// 真实内存 mongo(不 mock DB);mock 外部:video_agent fetch + icloudsky createVideoTask。
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { MongoMemoryServer } from 'mongodb-memory-server';

const { createVideoTaskMock } = vi.hoisted(() => ({ createVideoTaskMock: vi.fn() }));
vi.mock('@/lib/studio/gateway', async (importActual) => {
  const actual = await importActual<any>();
  return { ...actual, createVideoTask: (...a: any[]) => createVideoTaskMock(...a) };
});

import { syncEditJob } from '@/lib/studio/edit-task';
import { createGenTask } from '@/lib/studio/create-task';
import { genTasksColl, realPersonColl } from '@/lib/studio/gen-mongo';

let mongod: MongoMemoryServer;

beforeAll(async () => {
  mongod = await MongoMemoryServer.create({ binary: { version: '4.4.28' } });
  process.env.PG_SECRETS_MONGO_URI = mongod.getUri();
  process.env.MONGODB_DB = 'studio_idor_test';
}, 120_000);
afterAll(async () => { await mongod?.stop(); });
beforeEach(async () => {
  await (await genTasksColl()).deleteMany({} as any);
  await (await realPersonColl()).deleteMany({} as any);
  createVideoTaskMock.mockReset();
  // video_agent 完成态(syncEditJob 用):全局 fetch mock。
  vi.stubGlobal('fetch', vi.fn(async () => ({
    ok: true, status: 200,
    json: async () => ({ status: 'completed', progress: 100, output_url: 'https://s3/out.mp4' }),
  })) as any);
});

/* ───────── F2.1 syncEditJob owner 隔离 ───────── */
describe('syncEditJob — owner 隔离', () => {
  async function seedEditJob(owner: string, shared: string[] = []) {
    const coll = await genTasksColl();
    await coll.insertOne({
      kind: 'video', mode: 'edit', model: 'video_agent', prompt: 'p',
      upstream_task_id: 'job_v', username: owner, shared_with: shared,
      status: 'running', progress: 10, outputs: [],
      created_at: new Date(), updated_at: new Date(),
    } as any);
  }
  const getJob = async () => (await genTasksColl()).findOne({ upstream_task_id: 'job_v' } as any);

  it('攻击者凭他人 jobId 回写 → 匹配不到 + 他人成片不被改(旧代码会读改)', async () => {
    await seedEditJob('victim');
    const { body } = await syncEditJob('attacker', 'job_v', false);
    expect(body.task).toBeNull();                 // owner 夹后攻击者匹配不到
    const doc = await getJob();
    expect(doc!.status).toBe('running');           // 未被改成 completed
    expect(doc!.outputs).toEqual([]);              // 成片 url 未泄露/回写
  });

  it('owner 本人 → 正常回写完成态', async () => {
    await seedEditJob('victim');
    const { body } = await syncEditJob('victim', 'job_v', false);
    expect(body.task).not.toBeNull();
    expect((await getJob())!.status).toBe('completed');
  });

  it('被分享者(shared_with)→ 可回写', async () => {
    await seedEditJob('victim', ['friend']);
    const { body } = await syncEditJob('friend', 'job_v', false);
    expect(body.task).not.toBeNull();
  });

  it('admin → 豁免 owner 夹,可回写任意 job', async () => {
    await seedEditJob('victim');
    const { body } = await syncEditJob('attacker', 'job_v', true);
    expect(body.task).not.toBeNull();
    expect((await getJob())!.status).toBe('completed');
  });
});

/* ───────── F2.2 gateRealPerson owner 隔离 ───────── */
describe('gateRealPerson(经 createGenTask)— 真人资产 owner 隔离', () => {
  async function seedRealPerson(owner: string) {
    const r = await (await realPersonColl()).insertOne({
      name: 'victim-face', photo_urls: ['https://s3/face.png'], status: 'approved',
      volcano_asset_id: 'asset-OK', submitted_by: owner,
      created_at: new Date(), updated_at: new Date(),
    } as any);
    return String((r as any).insertedId);
  }
  function i2vSpec(rpId: string): any {
    return {
      kind: 'video', mode: 'i2v', prompt: '让真人讲文案',
      references: [{ type: 'image', url: 'https://s3/face.png', realperson_id: rpId }],
      params: {},
    };
  }

  it('攻击者盗用他人已过审真人脸 → 403 拒绝,绝不调 createVideoTask(旧代码会 deepfake)', async () => {
    const rpId = await seedRealPerson('victim');
    const r = await createGenTask('attacker', i2vSpec(rpId), { isAdmin: false });
    expect(r.ok).toBe(false);
    expect(r.status).toBe(403);
    expect(r.task.error).toContain('无权使用');
    expect(createVideoTaskMock).not.toHaveBeenCalled();
  });

  it('owner 本人用自己的真人资产 → 放行(走到 createVideoTask)', async () => {
    const rpId = await seedRealPerson('victim');
    createVideoTaskMock.mockResolvedValue({ task_id: 'task_ok', status: 'queued' });
    const r = await createGenTask('victim', i2vSpec(rpId), { isAdmin: false });
    expect(createVideoTaskMock).toHaveBeenCalledTimes(1);
    expect(r.ok).toBe(true);
  });

  it('admin → 豁免 owner 校验,可用他人真人资产', async () => {
    const rpId = await seedRealPerson('victim');
    createVideoTaskMock.mockResolvedValue({ task_id: 'task_admin', status: 'queued' });
    const r = await createGenTask('admin', i2vSpec(rpId), { isAdmin: true });
    expect(createVideoTaskMock).toHaveBeenCalledTimes(1);
    expect(r.ok).toBe(true);
  });
});
