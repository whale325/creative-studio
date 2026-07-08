// Server-side reconciler for orphaned generation tasks.
//
// Why this exists: video generation is task+poll (create task → poll
// GET /api/create/generate/[taskId] → on upstream completed, persist TOS→S3
// and write back). But that polling is CLIENT-driven. When the browser
// connection dies (Cloudflare ~100s proxy cap on long video gens, tab close,
// network blip) the poll loop stops and the task is stranded at status=running
// forever — even though the video is already `completed` on the upstream
// gateway. This driver runs the same reconcile logic from the SERVER on a
// schedule (cron → POST /api/internal/reconcile), so completion never depends
// on a live client.

import path from 'node:path';
import { genTasksColl, cloneTasksColl } from '@/lib/studio/gen-mongo';
import { persistFromUrl } from '@/lib/studio/persist';
import { getVideoTask, isSuccess, extractVideoUrl } from '@/lib/studio/gateway';
import { recoverImageTask } from '@/lib/studio/create-task';
import { readGenJob, persistGenResults, buildCloneResults, runDirFor } from '@/lib/studio/clone-skill';
import { syncEditJob } from '@/lib/studio/edit-task';
import { notifyGen } from '@/lib/studio/notify';
import type { GenStatus } from '@/lib/studio/gen-types';

// A still-"running" VIDEO task whose upstream is non-terminal this long → declared dead.
const HARD_TIMEOUT_MS = 30 * 60_000;   // 30 min
// A non-recoverable orphan (no spec to re-run, or retries exhausted) → fail after this.
const ORPHAN_MS = 10 * 60_000;         // 10 min
// Image gen is fire-and-forget bg tied to the live process; a deploy/crash strands it.
// Only re-run if stalled this long (healthy gpt-image-2 finishes ~40s, never re-run).
const IMG_STALL_MS = 3 * 60_000;       // 3 min
// Lease so concurrent cron ticks don't double-run; re-claimable after this if a re-run also died.
const RECOVERY_LEASE_MS = 5 * 60_000;  // 5 min
// Cap re-runs so a permanently-broken image task still fails instead of burning tokens forever.
const MAX_IMG_RETRY = 2;

function mapStatus(u: string): GenStatus {
  if (isSuccess(u)) return 'completed';
  if (u === 'failed') return 'failed';
  if (u === 'cancelled') return 'cancelled';
  if (u === 'queued') return 'queued';
  return 'running';
}

export interface ReconcileResult {
  scanned: number;
  completed: string[];
  failed: string[];
  stillRunning: string[];
  recovered: string[];   // stalled image tasks we re-ran (bg)
  errors: { id: string; error: string }[];
}

/** Find every stranded running task and drive it to a terminal state. */
export async function reconcileStuckVideoTasks(now: Date = new Date()): Promise<ReconcileResult> {
  const coll = await genTasksColl();
  // 扫 running + queued:视频提交后可能停在 queued,若无客户端轮询,reconciler 也要推进它(否则 orphan)。
  const docs = await coll.find({ status: { $in: ['running', 'queued'] } } as any).toArray();
  const res: ReconcileResult = { scanned: docs.length, completed: [], failed: [], stillRunning: [], recovered: [], errors: [] };

  for (const doc of docs) {
    const d: any = doc;
    const id = String(d._id);
    // 续投的真人视频用 resumed_at 起算超时(它 created_at 是几小时前的原始提交时间,
    // 否则续投后第一个 tick 就被 HARD_TIMEOUT 误判 failed)。普通任务无 resumed_at,fallback created_at。
    const ageMs = now.getTime() - new Date(d.resumed_at || d.created_at || now).getTime();

    // 后期剪辑(mode=edit)上游是 video_agent,不是 icloudsky seedance —— 必须走 syncEditJob 回写。
    // 否则会落进下面的 getVideoTask(icloudsky),拿 video_agent job id 去查 seedance → 永远查不到 →
    // edit 完成也回写不了,用户关页面即 orphan 卡 running(本次故障根因)。
    if (d.mode === 'edit' && d.upstream_task_id) {
      try {
        const { body } = await syncEditJob(d.username, d.upstream_task_id, true);  // admin:reconcile 兜底,不夹 owner
        const st = mapStatus(body?.status || 'running');
        if (st === 'completed') { res.completed.push(id); void notifyGen(`✅ vibix 剪辑完成(后台补完) | ${d.username || '?'} | ${body?.output_url || ''}`); }
        else if (st === 'failed') res.failed.push(id);
        else if (ageMs > HARD_TIMEOUT_MS) {   // video_agent 真卡死(30min 还没完)→ 超时判 failed
          await coll.updateOne({ _id: d._id } as any, { $set: { status: 'failed' as GenStatus, error: `edit 超时:video_agent 卡 ${Math.round(ageMs / 60000)}min`, completed_at: now, updated_at: now } } as any);
          res.failed.push(id);
        } else res.stillRunning.push(id);
      } catch (e: any) { res.errors.push({ id, error: String(e?.message || e) }); }
      continue;
    }

    // No upstream task to poll: image gen (fire-and-forget bg, tied to the live
    // process) or a sync request that died. Image tasks are RE-RUNNABLE from the
    // stored spec → recover them (deploy/crash no longer loses the work); only
    // give up after MAX_IMG_RETRY. Anything non-recoverable just fails when stale.
    if (d.kind !== 'video' || !d.upstream_task_id) {
      const recoverable = d.kind === 'image' && (d.prompt || (d.references?.length)) && !(d.outputs?.length);
      const retries = d.retry_count || 0;

      if (recoverable && ageMs > IMG_STALL_MS && retries < MAX_IMG_RETRY) {
        // atomic lease: only one tick claims a given task; re-claimable after the lease
        // expires (so a re-run that itself died gets retried), bounded by MAX_IMG_RETRY.
        const leaseFloor = new Date(now.getTime() - RECOVERY_LEASE_MS);
        const claim = await coll.findOneAndUpdate(
          { _id: d._id, status: 'running',
            $or: [{ recovery_at: { $exists: false } }, { recovery_at: { $lt: leaseFloor } }] } as any,
          { $set: { recovery_at: now, updated_at: now }, $inc: { retry_count: 1 } } as any,
        );
        if (claim && (claim as any).value) {
          // re-run in background — don't block the worker; next tick re-checks the outcome
          void recoverImageTask({ ...d, retry_count: retries + 1 }).catch(() => undefined);
          res.recovered.push(id);
        } else {
          res.stillRunning.push(id); // another tick holds the lease
        }
      } else if ((recoverable && retries >= MAX_IMG_RETRY) || ageMs > ORPHAN_MS) {
        await coll.updateOne({ _id: d._id } as any, {
          $set: {
            status: 'failed' as GenStatus,
            error: retries >= MAX_IMG_RETRY
              ? `failed after ${retries} recovery attempt(s) — image gen kept dying (process restart mid-gen?)`
              : 'orphaned: no upstream task id (sync request died before completion)',
            completed_at: now, updated_at: now,
          },
        } as any);
        res.failed.push(id);
      } else {
        res.stillRunning.push(id);
      }
      continue;
    }

    try {
      const t = await getVideoTask((doc as any).upstream_task_id);
      const status = mapStatus(t.status || 'running');
      const patch: any = {
        updated_at: now,
        progress: typeof t.progress === 'number' ? t.progress : (doc as any).progress,
      };
      if ((t as any).usage) patch.usage = (t as any).usage;

      if (status === 'completed') {
        const url = extractVideoUrl(t);
        if (url) {
          patch.upstream_url = url;
          try {
            patch.outputs = [await persistFromUrl(url, `studio_vid_${now.getTime()}.mp4`, 'video/mp4')];
          } catch (e: any) {
            // transfer failed — keep the (24h) upstream link so the asset isn't lost
            patch.outputs = [url];
            patch.error = `transcode failed: ${String(e?.message || e).slice(0, 300)}`;
          }
        }
        patch.status = 'completed';
        patch.completed_at = now;
        res.completed.push(id);
      } else if (status === 'failed') {
        patch.status = 'failed';
        patch.error = 'upstream failed';
        patch.completed_at = now;
        res.failed.push(id);
      } else if (ageMs > HARD_TIMEOUT_MS) {
        // upstream still not terminal long past any plausible gen time → give up
        patch.status = 'failed';
        patch.error = `timeout: upstream still ${t.status || 'running'} after ${Math.round(ageMs / 60000)}min`;
        patch.completed_at = now;
        res.failed.push(id);
      } else {
        res.stillRunning.push(id);
      }

      await coll.updateOne({ _id: (doc as any)._id } as any, { $set: patch } as any);
      // 客户端断线后由 worker 捞回的终态 → 也推飞书(reconciler 只扫 running,与轮询路由互斥不重复)
      if (patch.status === 'completed') void notifyGen(`✅ vibix 视频完成(后台补完) | ${d.username || '?'} | ${(patch.outputs && patch.outputs[0]) || ''}`);
      else if (patch.status === 'failed') void notifyGen(`❌ vibix 视频失败 | ${d.username || '?'} | ${patch.error || ''}`);
    } catch (e: any) {
      // upstream query failed — leave running, record soft error, retry next tick
      await coll.updateOne({ _id: (doc as any)._id } as any, {
        $set: { updated_at: now, poll_error: String(e?.message || e).slice(0, 200) },
      } as any);
      res.errors.push({ id, error: String(e?.message || e).slice(0, 200) });
    }
  }

  return res;
}

// A still-"running" clone task whose detached job never reported done → declared dead.
// readGenJob 自身 10min 无 report 已会判 failed;这里兜的是 marker 丢失(idle)或卡 running 的硬上限。
const CLONE_HARD_TIMEOUT_MS = 15 * 60_000;  // 15 min

export interface CloneReconcileResult {
  scanned: number;
  completed: string[];
  failed: string[];
  stillRunning: string[];
  errors: { id: string; error: string }[];
}

/**
 * Clone 任务收口:扫 kv_studio_clone_tasks 的 running,用 readGenJob(video) 查 detached
 * job 的文件状态。done → persistGenResults 转存 + 写回 completed(用户关页面后的孤儿也收口);
 * failed/超时 → failed。与 genstatus 实时收口并存(都只动 running,幂等)。
 */
export async function reconcileStuckCloneTasks(now: Date = new Date()): Promise<CloneReconcileResult> {
  const coll = await cloneTasksColl();
  const docs = await coll.find({ status: 'running' } as any).toArray();
  const res: CloneReconcileResult = { scanned: docs.length, completed: [], failed: [], stillRunning: [], errors: [] };

  for (const doc of docs) {
    const d: any = doc;
    const id = String(d._id);
    const ageMs = now.getTime() - new Date(d.created_at || now).getTime();
    try {
      const job = await readGenJob(d.video);
      if (job.state === 'done') {
        const runStem = path.basename(d.run_dir || runDirFor(d.video));
        const persisted = await persistGenResults(d.video, d.username, job.results, { mode: d.mode, runStem }).catch(() => []);
        const { results, score } = buildCloneResults(d.video, job.results, persisted);
        await coll.updateOne({ _id: d._id } as any, { $set: {
          status: 'completed', progress: 100, results, score, completed_at: now, updated_at: now,
        } } as any);
        res.completed.push(id);
        void notifyGen(`✅ vibix 克隆完成(后台补完) | ${d.username || '?'} | ${results.length}个单元 · ${score ?? '?'}分`);
      } else if (job.state === 'failed') {
        await coll.updateOne({ _id: d._id } as any, { $set: {
          status: 'failed', error: (job.error || '生成失败').slice(0, 600), completed_at: now, updated_at: now,
        } } as any);
        res.failed.push(id);
        void notifyGen(`❌ vibix 克隆失败 | ${d.username || '?'} | ${(job.error || '').slice(0, 120)}`);
      } else if (ageMs > CLONE_HARD_TIMEOUT_MS) {
        // marker 丢失(idle)或永卡 running 超 15min → 判 failed,不让永久"生成中"。
        await coll.updateOne({ _id: d._id } as any, { $set: {
          status: 'failed', error: `clone 超时:job ${job.state} 卡 ${Math.round(ageMs / 60000)}min`, completed_at: now, updated_at: now,
        } } as any);
        res.failed.push(id);
      } else {
        res.stillRunning.push(id);
      }
    } catch (e: any) {
      res.errors.push({ id, error: String(e?.message || e).slice(0, 200) });
    }
  }

  return res;
}
