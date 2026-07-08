// reconcile.test.ts — locks the reconciler's behaviour across every interruption /
// instability mode (see .claude/threat-model-2026-06-17.md). Real in-memory mongo
// (mongodb-memory-server, mongod 4.4 to match the v3 driver / NB internal mongo);
// only the genuine third-party edges are mocked: icloudsky (getVideoTask) and S3
// (persistFromUrl). The DB is never mocked.

import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import fc from 'fast-check';
import { MongoMemoryServer } from 'mongodb-memory-server';

// --- mock ONLY external services; keep pure helpers (isSuccess/extractVideoUrl) real ---
const { getVideoTaskMock, persistMock, recoverMock, syncEditMock } = vi.hoisted(() => ({
  getVideoTaskMock: vi.fn(),
  persistMock: vi.fn(),
  recoverMock: vi.fn(),
  syncEditMock: vi.fn(),
}));
vi.mock('@/lib/studio/gateway', async (importActual) => {
  const actual = await importActual<any>();
  return { ...actual, getVideoTask: (...a: any[]) => getVideoTaskMock(...a) };
});
vi.mock('@/lib/studio/persist', () => ({
  persistFromUrl: (...a: any[]) => persistMock(...a),
  persistFromB64: vi.fn(),
}));
// image recovery re-runs gen via create-task → would hit the real icloudsky gateway;
// mock it so reconcile tests stay isolated (we assert it's CALLED, not that it generates).
vi.mock('@/lib/studio/create-task', () => ({
  recoverImageTask: (...a: any[]) => recoverMock(...a),
}));
// edit 任务回写走 syncEditJob(内部 fetch video_agent);mock 它,只验 reconcile 把 edit 路由过去 + 按结果处理。
vi.mock('@/lib/studio/edit-task', () => ({
  syncEditJob: (...a: any[]) => syncEditMock(...a),
}));

import { reconcileStuckVideoTasks } from '@/lib/studio/reconcile';
import { genTasksColl } from '@/lib/studio/gen-mongo';

let mongod: MongoMemoryServer;

const MIN = 60_000;
let seq = 0;
function task(overrides: Record<string, any> = {}) {
  seq += 1;
  return {
    _id: `t${seq}_${Math.floor(Math.random() * 1e9)}`,
    username: 'wenxuan',
    kind: 'video',
    mode: 't2v',
    status: 'running',
    progress: 50,
    upstream_task_id: `task_${seq}`,
    outputs: [] as string[],
    created_at: new Date(Date.now() - 2 * MIN), // young by default
    updated_at: new Date(Date.now() - 2 * MIN),
    error: null,
    completed_at: null,
    ...overrides,
  };
}
async function insert(...docs: any[]) {
  const coll = await genTasksColl();
  if (docs.length) await coll.insertMany(docs as any);
}
async function getDoc(id: string) {
  const coll = await genTasksColl();
  return coll.findOne({ _id: id } as any);
}

beforeAll(async () => {
  mongod = await MongoMemoryServer.create({ binary: { version: '4.4.28' } });
  process.env.PG_SECRETS_MONGO_URI = mongod.getUri();
  process.env.MONGODB_DB = 'studio_test';
}, 120_000);

afterAll(async () => {
  await mongod?.stop();
});

beforeEach(async () => {
  const coll = await genTasksColl();
  await coll.deleteMany({} as any);
  getVideoTaskMock.mockReset();
  persistMock.mockReset();
  recoverMock.mockReset();
  recoverMock.mockResolvedValue(undefined);
  syncEditMock.mockReset();
});

// ───────────────────────── Round A · targeted failure modes ─────────────────────────
describe('Round A · interruption failure modes', () => {
  it('F1: should complete a stranded task when upstream finished while the client was disconnected', async () => {
    await insert(task({ _id: 'f1' }));
    getVideoTaskMock.mockResolvedValue({ status: 'completed', progress: 100, metadata: { url: 'https://tos/x.mp4' } });
    persistMock.mockResolvedValue('https://s3/studio/x.mp4');

    const res = await reconcileStuckVideoTasks();

    expect(res.completed).toContain('f1');
    const d = await getDoc('f1');
    expect(d!.status).toBe('completed');
    expect(d!.outputs).toEqual(['https://s3/studio/x.mp4']);
    expect(d!.upstream_url).toBe('https://tos/x.mp4');
    expect(d!.completed_at).toBeTruthy();
    expect(persistMock).toHaveBeenCalledTimes(1);
  });

  it('F1b: also reconciles a QUEUED video (submit stalled at queued, no client polling)', async () => {
    await insert(task({ _id: 'f1b', status: 'queued' }));
    getVideoTaskMock.mockResolvedValue({ status: 'completed', metadata: { url: 'https://tos/q.mp4' } });
    persistMock.mockResolvedValue('https://s3/q.mp4');
    const res = await reconcileStuckVideoTasks();
    expect(res.scanned).toBeGreaterThanOrEqual(1);   // queued 也被扫到
    expect(res.completed).toContain('f1b');
    expect((await getDoc('f1b'))!.status).toBe('completed');
  });

  it('F2: should leave task running and record poll_error (no crash) when icloudsky is down', async () => {
    await insert(task({ _id: 'f2' }));
    getVideoTaskMock.mockRejectedValue(new Error('icloudsky /v1/videos timed out'));

    const res = await reconcileStuckVideoTasks();

    expect(res.errors.map((e) => e.id)).toContain('f2');
    const d = await getDoc('f2');
    expect(d!.status).toBe('running');          // NOT failed — transient, retry next tick
    expect(d!.poll_error).toContain('timed out');
    expect(persistMock).not.toHaveBeenCalled();
  });

  it('F3: should degrade to the 24h upstream link (never lose the asset) when S3 transfer fails', async () => {
    await insert(task({ _id: 'f3' }));
    getVideoTaskMock.mockResolvedValue({ status: 'completed', metadata: { url: 'https://tos/keep.mp4' } });
    persistMock.mockRejectedValue(new Error('S3 503'));

    const res = await reconcileStuckVideoTasks();

    expect(res.completed).toContain('f3');
    const d = await getDoc('f3');
    expect(d!.status).toBe('completed');
    expect(d!.outputs).toEqual(['https://tos/keep.mp4']); // upstream link kept, not lost
    expect(d!.error).toContain('transcode failed');
  });

  it('F4: should hard-timeout to failed when upstream is still running past 30min', async () => {
    await insert(task({ _id: 'f4', created_at: new Date(Date.now() - 31 * MIN) }));
    getVideoTaskMock.mockResolvedValue({ status: 'running', progress: 50 });

    const res = await reconcileStuckVideoTasks();

    expect(res.failed).toContain('f4');
    const d = await getDoc('f4');
    expect(d!.status).toBe('failed');
    expect(d!.error).toContain('timeout');
  });

  it('F5: should fail an orphan (no upstream_task_id) once older than 10min', async () => {
    await insert(task({ _id: 'f5', kind: 'image', upstream_task_id: undefined, created_at: new Date(Date.now() - 11 * MIN) }));

    const res = await reconcileStuckVideoTasks();

    expect(res.failed).toContain('f5');
    const d = await getDoc('f5');
    expect(d!.status).toBe('failed');
    expect(d!.error).toContain('orphaned');
    expect(getVideoTaskMock).not.toHaveBeenCalled();
  });

  it('F6: should never touch terminal tasks (only scans running) and is idempotent', async () => {
    await insert(
      task({ _id: 'done', status: 'completed', outputs: ['https://s3/done.mp4'], completed_at: new Date() }),
      task({ _id: 'dead', status: 'failed', error: 'x', completed_at: new Date() }),
    );
    const res = await reconcileStuckVideoTasks();
    expect(res.scanned).toBe(0);
    expect(getVideoTaskMock).not.toHaveBeenCalled();
    expect((await getDoc('done'))!.outputs).toEqual(['https://s3/done.mp4']);
    // second run still a no-op
    expect((await reconcileStuckVideoTasks()).scanned).toBe(0);
  });

  it('should mark failed when upstream itself reports failed', async () => {
    await insert(task({ _id: 'uf' }));
    getVideoTaskMock.mockResolvedValue({ status: 'failed' });
    const res = await reconcileStuckVideoTasks();
    expect(res.failed).toContain('uf');
    expect((await getDoc('uf'))!.status).toBe('failed');
  });

  it('F8a: should NOT prematurely fail a young orphan (<10min)', async () => {
    await insert(task({ _id: 'young', upstream_task_id: undefined, created_at: new Date(Date.now() - 3 * MIN) }));
    const res = await reconcileStuckVideoTasks();
    expect(res.stillRunning).toContain('young');
    expect((await getDoc('young'))!.status).toBe('running');
  });

  it('C1: completed upstream WITHOUT a url — marks completed but writes no output (locks current silent path)', async () => {
    await insert(task({ _id: 'nourl' }));
    getVideoTaskMock.mockResolvedValue({ status: 'completed', metadata: {} }); // completed, no url
    const res = await reconcileStuckVideoTasks();
    expect(res.completed).toContain('nourl');
    const d = await getDoc('nourl');
    expect(d!.status).toBe('completed');
    expect(d!.outputs).toEqual([]);           // ⚠️ LATENT: completed yet no asset — candidate to harden to 'failed'
    expect(persistMock).not.toHaveBeenCalled();
  });

  it('C2: age/timeout MUST be measured from created_at, not updated_at (regression guard)', async () => {
    // created long ago, but updated_at is fresh (as if just polled) — must STILL hard-timeout
    await insert(task({ _id: 'agesem', created_at: new Date(Date.now() - 45 * MIN), updated_at: new Date() }));
    getVideoTaskMock.mockResolvedValue({ status: 'running', progress: 50 });
    const res = await reconcileStuckVideoTasks();
    expect(res.failed).toContain('agesem'); // if someone switches age to updated_at, this task would never time out
    expect((await getDoc('agesem'))!.error).toContain('timeout');
  });

  it('F8b: should keep polling a young running upstream (<30min) and update progress', async () => {
    await insert(task({ _id: 'prog', progress: 10, created_at: new Date(Date.now() - 5 * MIN) }));
    getVideoTaskMock.mockResolvedValue({ status: 'running', progress: 75 });
    const res = await reconcileStuckVideoTasks();
    expect(res.stillRunning).toContain('prog');
    const d = await getDoc('prog');
    expect(d!.status).toBe('running');
    expect(d!.progress).toBe(75);
  });
});

// ───────────── Round E · image recovery (deploy/crash strands fire-and-forget bg) ─────────────
describe('Round E · stalled image re-run', () => {
  function imgTask(o: Record<string, any> = {}) {
    return task({ kind: 'image', mode: 't2i', upstream_task_id: undefined, prompt: '一千零一夜', progress: 0, ...o });
  }

  it('R1: re-runs a stalled image task (>3min, has spec) instead of losing it', async () => {
    await insert(imgTask({ _id: 'img1', created_at: new Date(Date.now() - 4 * MIN) }));
    const res = await reconcileStuckVideoTasks();
    expect(res.recovered).toContain('img1');
    expect(recoverMock).toHaveBeenCalledTimes(1);
    const d = await getDoc('img1');
    expect(d!.status).toBe('running');     // re-run in flight; bg will complete it
    expect(d!.retry_count).toBe(1);        // attempt counted (lease claimed)
  });

  it('R2: does NOT re-run a healthy young image (<3min) — avoids killing an in-flight gen', async () => {
    await insert(imgTask({ _id: 'imgyoung', created_at: new Date(Date.now() - 1 * MIN) }));
    const res = await reconcileStuckVideoTasks();
    expect(res.recovered).not.toContain('imgyoung');
    expect(recoverMock).not.toHaveBeenCalled();
    expect((await getDoc('imgyoung'))!.status).toBe('running');
  });

  it('R3: gives up (failed) after MAX_IMG_RETRY exhausted — no infinite token burn', async () => {
    await insert(imgTask({ _id: 'imgmax', created_at: new Date(Date.now() - 20 * MIN), retry_count: 2 }));
    const res = await reconcileStuckVideoTasks();
    expect(res.failed).toContain('imgmax');
    expect(recoverMock).not.toHaveBeenCalled();
    const d = await getDoc('imgmax');
    expect(d!.status).toBe('failed');
    expect(d!.error).toContain('recovery attempt');
  });

  it('R4: an image with no spec (nothing to re-run) just fails when stale', async () => {
    await insert(task({ _id: 'imgnospec', kind: 'image', upstream_task_id: undefined, prompt: '', references: [], created_at: new Date(Date.now() - 11 * MIN) }));
    const res = await reconcileStuckVideoTasks();
    expect(res.failed).toContain('imgnospec');
    expect(recoverMock).not.toHaveBeenCalled();
  });

  it('R5: concurrent ticks — lease ensures the stalled image is re-run only ONCE', async () => {
    await insert(imgTask({ _id: 'imgrace', created_at: new Date(Date.now() - 5 * MIN) }));
    await Promise.all([reconcileStuckVideoTasks(), reconcileStuckVideoTasks()]);
    expect(recoverMock).toHaveBeenCalledTimes(1);   // lease blocked the double re-run
    expect((await getDoc('imgrace'))!.retry_count).toBe(1);
  });
});

// ───────────────────────── Round B · concurrency reentry (race) ─────────────────────────
describe('Round B · concurrent reentry (cron overlap)', () => {
  it('F7: two overlapping reconcile runs converge to one consistent completed state', async () => {
    await insert(task({ _id: 'race' }));
    getVideoTaskMock.mockResolvedValue({ status: 'completed', metadata: { url: 'https://tos/r.mp4' } });
    persistMock.mockResolvedValue('https://s3/r.mp4');

    const [a, b] = await Promise.all([reconcileStuckVideoTasks(), reconcileStuckVideoTasks()]);

    const d = await getDoc('race');
    expect(d!.status).toBe('completed');
    expect(d!.outputs).toHaveLength(1);                 // exactly one output, no corruption
    expect([...a.completed, ...b.completed]).toContain('race');
    // documents current behaviour: lacking an atomic claim, persist MAY run twice (wasteful, not corrupting)
    expect(persistMock.mock.calls.length).toBeGreaterThanOrEqual(1);
  });
});

// ───────────────────────── Round D · fault injection (partial-failure batch) ─────────────────────────
describe('Round D · chaos / partial failure', () => {
  it('F10: a batch where ~half of upstream calls throw still completes the good ones and never aborts', async () => {
    const docs = Array.from({ length: 20 }, (_, i) => task({ _id: `c${i}` }));
    await insert(...docs);
    getVideoTaskMock.mockImplementation(async (tid: string) => {
      const n = Number(tid.split('_')[1]);
      if (n % 2 === 0) throw new Error('gateway flap');
      return { status: 'completed', metadata: { url: `https://tos/${tid}.mp4` } };
    });
    persistMock.mockImplementation(async (url: string) => url.replace('tos', 's3'));

    const res = await reconcileStuckVideoTasks();

    expect(res.scanned).toBe(20);
    expect(res.completed.length + res.errors.length).toBe(20); // every task accounted for
    expect(res.completed.length).toBeGreaterThan(0);
    expect(res.errors.length).toBeGreaterThan(0);
  });
});

// ───────────────────────── Round B · fuzz (≥500 runs, invariant oracle) ─────────────────────────
describe('Round B · fuzz invariants', () => {
  it('F9: arbitrary task/upstream combos — never crashes, AND every task converges to the correct terminal state', async () => {
    const coll = await genTasksColl();
    // per-task spec: each task gets its OWN upstream behaviour (not a shared mock),
    // so different upstream states co-occur in one batch.
    const specArb = fc.record({
      kind: fc.constantFrom('video', 'image'),
      hasUpstream: fc.boolean(),
      ageMin: fc.integer({ min: 0, max: 120 }),
      inputStatus: fc.constantFrom('running', 'completed', 'failed', 'cancelled'),
      upStatus: fc.constantFrom('queued', 'running', 'completed', 'succeeded', 'failed', 'cancelled', 'weird'),
      hasUrl: fc.boolean(),
      gatewayThrows: fc.boolean(),
      persistThrows: fc.boolean(),
    });

    await fc.assert(
      fc.asyncProperty(fc.array(specArb, { minLength: 1, maxLength: 5 }), async (specs) => {
        await coll.deleteMany({} as any);
        getVideoTaskMock.mockReset();
        persistMock.mockReset();

        const byTid = new Map<string, (typeof specs)[number]>();
        const docs = specs.map((s, i) => {
          const tid = s.hasUpstream ? `task_${i}` : undefined;
          if (tid) byTid.set(tid, s);
          return task({
            _id: `fz${i}`,
            kind: s.kind,
            status: s.inputStatus,
            upstream_task_id: tid,
            outputs: [],
            created_at: new Date(Date.now() - s.ageMin * MIN),
          });
        });
        // per-task upstream response
        getVideoTaskMock.mockImplementation(async (tid: string) => {
          const s = byTid.get(tid)!;
          if (s.gatewayThrows) throw new Error('flap');
          return { status: s.upStatus, metadata: s.hasUrl ? { url: `https://tos/${tid}.mp4` } : undefined };
        });
        persistMock.mockImplementation(async (url: string) => {
          const sp = [...byTid.values()].find((x) => url.includes('tos'));
          if (sp?.persistThrows) throw new Error('s3');
          return url.replace('tos', 's3');
        });

        await coll.insertMany(docs as any);

        // INV1: never throws (batch isolates per-task failures)
        await reconcileStuckVideoTasks();

        // per-task terminal CORRECTNESS — each reads its own freshly-inserted doc by id
        for (let i = 0; i < specs.length; i++) {
          const s = specs[i];
          const after = await getDoc(`fz${i}`);

          // INV2: terminal-at-input tasks untouched
          if (s.inputStatus !== 'running') { expect(after!.status).toBe(s.inputStatus); continue; }

          const hasUp = s.hasUpstream && s.kind === 'video';
          const upTerminalSuccess = ['completed', 'succeeded'].includes(s.upStatus);
          const upFailed = s.upStatus === 'failed';

          // 恰好等于阈值(ageMin===10 或 ===30)是亚毫秒级时序竞态(created_at 与 reconcile-now
          // 同毫秒→ageMs==阈值→严格 > 为 false;否则 true),本质不可判定 → 边界整点跳过断言。
          if (!hasUp) {
            if (s.ageMin === 10) { /* 边界竞态,跳过 */ }
            else expect(after!.status).toBe(s.ageMin > 10 ? 'failed' : 'running');
          } else if (s.gatewayThrows) {
            expect(after!.status).toBe('running');               // transient → retry
          } else if (upTerminalSuccess) {
            // INV5 (terminal CORRECTNESS — the real oracle): success upstream must complete
            expect(after!.status).toBe('completed');
            if (s.hasUrl) expect(after!.outputs.length).toBe(1); // produced an output
          } else if (upFailed) {
            expect(after!.status).toBe('failed');
          } else if (s.ageMin === 30) {
            /* 30min 硬超时边界竞态,跳过 */
          } else {
            // still queued/running/weird upstream → fail only past the 30min hard timeout
            expect(after!.status).toBe(s.ageMin > 30 ? 'failed' : 'running');
          }
        }
      }),
      { numRuns: 500 },
    );
  }, 120_000);
});

// ───────── 后期剪辑(edit)orphan reconcile — 本次故障根因回归 ─────────
describe('edit 任务 reconcile(走 video_agent 非 icloudsky)', () => {
  it('edit running + video_agent 已完成 → 走 syncEditJob 回写,不碰 getVideoTask(icloudsky)', async () => {
    syncEditMock.mockResolvedValue({ status: 200, body: { status: 'completed', output_url: 'https://s3/edit.mp4' } });
    await insert(task({ mode: 'edit', status: 'running', upstream_task_id: 'va_job_1' }));
    const res = await reconcileStuckVideoTasks();
    expect(syncEditMock).toHaveBeenCalledWith('wenxuan', 'va_job_1', true);  // 路由到 video_agent + admin
    expect(getVideoTaskMock).not.toHaveBeenCalled();                          // 绝不当 seedance 查 icloudsky(原 bug)
    expect(res.completed.length).toBe(1);
  });

  it('edit running 卡 >30min + video_agent 还 running → 超时判 failed(防永久 orphan)', async () => {
    syncEditMock.mockResolvedValue({ status: 200, body: { status: 'running' } });
    const t = task({ mode: 'edit', status: 'running', upstream_task_id: 'va_job_2', created_at: new Date(Date.now() - 40 * MIN) });
    await insert(t);
    const res = await reconcileStuckVideoTasks();
    expect(res.failed).toContain(t._id);
    expect((await getDoc(t._id))?.status).toBe('failed');   // 真回写 failed
  });

  it('edit running 未超时 + video_agent 还 running → 保持 running 不误杀', async () => {
    syncEditMock.mockResolvedValue({ status: 200, body: { status: 'running' } });
    const t = task({ mode: 'edit', status: 'running', upstream_task_id: 'va_job_3', created_at: new Date(Date.now() - 5 * MIN) });
    await insert(t);
    const res = await reconcileStuckVideoTasks();
    expect(res.stillRunning).toContain(t._id);
  });
});
