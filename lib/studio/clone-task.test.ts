// clone-task.test.ts — 锁定爆款克隆的「异步持久化」契约(对齐 kv_studio_gen_tasks)。
//
// 反向验证(证伪契约破洞):旧模式进行中**零 mongo 记录**——detached job 在盘上跑,
// 但刷新/退页后无从发现(listCloneTasks 查不到)。新模式 createCloneTask 落库 → 列表可
// 发现 running → reconciler 把关页面后的孤儿 job 按文件状态收口成 completed/failed。
//
// 真 in-memory mongo(mongodb-memory-server,mongod 4.4 匹配 v3 驱动)+ 真 fs(readGenJob
// 读盘判状态);只 mock notify(避免飞书网络)。DB 与文件系统都不 mock。

import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { MongoMemoryServer } from 'mongodb-memory-server';

vi.mock('@/lib/studio/notify', () => ({ notifyGen: vi.fn(), snippet: (s: string) => s }));

import {
  createCloneTask, listCloneTasks, markCloneTaskDone, markCloneTaskFailed, runDirFor,
} from '@/lib/studio/clone-skill';
import { reconcileStuckCloneTasks } from '@/lib/studio/reconcile';
import { cloneTasksColl } from '@/lib/studio/gen-mongo';

const ROOT = path.join(os.tmpdir(), 'clone-task-test');
let mongod: MongoMemoryServer;

function videoPath(owner: string, name: string): string {
  return path.join(ROOT, 'clone', owner, name);
}
function writeRunningJob(video: string, total: number, startedAt = Date.now()): void {
  const rd = runDirFor(video);
  fs.mkdirSync(path.join(rd, 'generated'), { recursive: true });
  fs.writeFileSync(path.join(rd, '.genjob.json'), JSON.stringify({ startedAt, total }));
}
function writeReport(video: string, results: unknown[]): void {
  const rd = runDirFor(video);
  fs.mkdirSync(rd, { recursive: true });
  fs.writeFileSync(path.join(rd, 'generation_report.json'), JSON.stringify({ video, mode: 'unit', results }));
}
function cleanFs(): void { fs.rmSync(ROOT, { recursive: true, force: true }); }

beforeAll(async () => {
  mongod = await MongoMemoryServer.create({ binary: { version: '4.4.28' } });
  process.env.PG_SECRETS_MONGO_URI = mongod.getUri();
  process.env.MONGODB_DB = 'studio_test';
}, 120_000);

afterAll(async () => {
  await mongod?.stop();
  cleanFs();
});

beforeEach(async () => {
  const coll = await cloneTasksColl();
  await coll.deleteMany({} as any);
  // 无 S3:persistGenResults 短路返回 [],buildCloneResults 仍用 report 里的 fidelity 算分。
  delete process.env.AWS_ACCESS_KEY_ID;
  delete process.env.AWS_SECRET_ACCESS_KEY;
  delete process.env.AWS_S3_BUCKET;
  cleanFs();
  fs.mkdirSync(ROOT, { recursive: true });
  process.env.CLONE_MEDIA_ROOTS = ROOT;
});

// ───────────── 反向验证:旧模式进行中零 mongo 记录 ─────────────
describe('反向验证 · 旧模式退页丢句柄', () => {
  it('detached job 在盘上跑但未 createCloneTask → listCloneTasks 查不到(刷新即失联)', async () => {
    const video = videoPath('wenxuan', 'old.mp4');
    writeRunningJob(video, 3);                       // 文件系统标记 = 旧模式唯一痕迹
    expect(await listCloneTasks('wenxuan', false)).toHaveLength(0);   // mongo 无记录 → 退页无从发现
  });
});

// ───────────── 新模式:落库 → 列表可发现 ─────────────
describe('createCloneTask → listCloneTasks 退出可查', () => {
  it('落 running 后 owner 能在列表查到(带 video 句柄 + run_dir)', async () => {
    const video = videoPath('wenxuan', 'new.mp4');
    const t = await createCloneTask('wenxuan', { video, mode: 'baseline', total: 3 });
    expect(t._id).toBeTruthy();
    expect(t.status).toBe('running');

    const found = await listCloneTasks('wenxuan', false);
    expect(found).toHaveLength(1);
    expect(found[0].status).toBe('running');
    expect(found[0].video).toBe(video);
    expect(found[0].run_dir).toBe(runDirFor(video));
    expect(found[0].kind).toBe('clone');
    expect(found[0].total).toBe(3);
  });

  it('owner 隔离:非 admin 只见自己;admin 见全部', async () => {
    await createCloneTask('wenxuan', { video: videoPath('wenxuan', 'a.mp4'), mode: 'baseline', total: 1 });
    await createCloneTask('bethany', { video: videoPath('bethany', 'b.mp4'), mode: 'render', total: 1 });

    const mine = await listCloneTasks('wenxuan', false);
    expect(mine).toHaveLength(1);
    expect(mine[0].username).toBe('wenxuan');
    expect(await listCloneTasks('wenxuan', true)).toHaveLength(2);   // admin 看全部
  });

  it('按 created_at desc(最新在前)', async () => {
    await createCloneTask('wenxuan', { video: videoPath('wenxuan', 'first.mp4'), mode: 'baseline', total: 1 });
    await new Promise((r) => setTimeout(r, 15));
    await createCloneTask('wenxuan', { video: videoPath('wenxuan', 'second.mp4'), mode: 'render', total: 1 });
    const list = await listCloneTasks('wenxuan', false);
    expect(list[0].video).toContain('second');
  });
});

// ───────────── reconciler 收口孤儿任务(关页面后) ─────────────
describe('reconcileStuckCloneTasks 状态延续', () => {
  it('running + 盘上 report done → 写回 completed + 算分 + 进度 100(孤儿收口)', async () => {
    const video = videoPath('wenxuan', 'orphan.mp4');
    await createCloneTask('wenxuan', { video, mode: 'baseline', total: 1 });
    writeReport(video, [{ unit_id: 1, mp4: 'unit_01.mp4', fidelity: { overall: 88, verdict: 'pass' } }]);

    const res = await reconcileStuckCloneTasks();
    expect(res.completed).toHaveLength(1);

    const list = await listCloneTasks('wenxuan', false);
    expect(list[0].status).toBe('completed');
    expect(list[0].progress).toBe(100);
    expect(list[0].score).toBe(88);
    expect(list[0].results?.[0]?.overall).toBe(88);
    expect(list[0].completed_at).toBeTruthy();
  });

  it('running 无 job marker 且超 15min → 判 failed(不永久挂)', async () => {
    const video = videoPath('wenxuan', 'stale.mp4');
    await createCloneTask('wenxuan', { video, mode: 'render', total: 1 });
    const coll = await cloneTasksColl();
    await coll.updateOne({ video } as any, { $set: { created_at: new Date(Date.now() - 16 * 60_000) } } as any);

    const res = await reconcileStuckCloneTasks();
    expect(res.failed).toHaveLength(1);
    const list = await listCloneTasks('wenxuan', false);
    expect(list[0].status).toBe('failed');
    expect(list[0].error).toContain('超时');
  });

  it('running + job 在跑(report 未写, 未超时) → 保持 running 不误杀', async () => {
    const video = videoPath('wenxuan', 'inflight.mp4');
    await createCloneTask('wenxuan', { video, mode: 'baseline', total: 2 });
    writeRunningJob(video, 2);                       // .genjob.json 新鲜,无 report
    const res = await reconcileStuckCloneTasks();
    expect(res.stillRunning).toHaveLength(1);
    expect((await listCloneTasks('wenxuan', false))[0].status).toBe('running');
  });

  it('已 completed 不再被扫(幂等:只动 running)', async () => {
    const video = videoPath('wenxuan', 'done.mp4');
    await createCloneTask('wenxuan', { video, mode: 'baseline', total: 1 });
    writeReport(video, [{ unit_id: 1, mp4: 'unit_01.mp4', fidelity: { overall: 90 } }]);
    await reconcileStuckCloneTasks();                // 第一次收口
    const second = await reconcileStuckCloneTasks(); // 第二次:已无 running 可扫
    expect(second.scanned).toBe(0);
  });
});

// ───────────── 实时收口(genstatus 路径用的 helper) ─────────────
describe('markCloneTaskDone / markCloneTaskFailed 实时收口', () => {
  it('markCloneTaskDone 把最近 running 翻 completed', async () => {
    const video = videoPath('wenxuan', 'm.mp4');
    await createCloneTask('wenxuan', { video, mode: 'baseline', total: 1 });
    await markCloneTaskDone(video, [{ id: 1, overall: 77 }], 77);
    const list = await listCloneTasks('wenxuan', false);
    expect(list[0].status).toBe('completed');
    expect(list[0].score).toBe(77);
    expect(list[0].progress).toBe(100);
  });

  it('markCloneTaskFailed 把最近 running 翻 failed', async () => {
    const video = videoPath('wenxuan', 'mf.mp4');
    await createCloneTask('wenxuan', { video, mode: 'render', total: 1 });
    await markCloneTaskFailed(video, 'boom');
    const list = await listCloneTasks('wenxuan', false);
    expect(list[0].status).toBe('failed');
    expect(list[0].error).toBe('boom');
  });

  it('无 running 任务 → 空操作不崩(幂等)', async () => {
    await expect(markCloneTaskDone(videoPath('wenxuan', 'none.mp4'), [], null)).resolves.toBeUndefined();
  });
});
