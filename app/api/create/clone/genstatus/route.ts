// GET /api/create/clone/genstatus?video=<path>&mode=baseline|render — 轮询异步生成 job。
//   running → { state:'running', done, total };failed → { state:'failed', error };idle → { state:'idle' }
//   done → 把 clip **持久化到 S3 + 资产库**(幂等),返回 { state:'done', score,
//          results:[{id,overall,verdict, clipUrl(S3 持久可播), frameUrl}] }
// 关键:done 时转存,clip 不再只活在容器 /tmp(防 /tmp 清空 = 钱白费),且进「视频创作」历史/资产。
import { NextRequest, NextResponse } from 'next/server';
import path from 'node:path';
import { getSession } from '@/lib/auth';
import { readGenJob, persistGenResults, runDirFor, isVideoOwnedBy, buildCloneResults, markCloneTaskDone, markCloneTaskFailed } from '@/lib/studio/clone-skill';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });

  const video = req.nextUrl.searchParams.get('video');
  const mode = req.nextUrl.searchParams.get('mode') === 'render' ? 'render' : 'baseline';
  if (!video) return NextResponse.json({ ok: false, error: '缺 video' }, { status: 400 });
  // owner 隔离(F2 IDOR):非 admin 只能轮询自己 owner 命名空间下的生成 job。
  // 否则攻击者凭他人 video 路径轮询,persistGenResults 会用攻击者 username 落库 = 归属劫持。
  if (!isVideoOwnedBy(video, session.username, session.role === 'admin')) {
    return NextResponse.json({ ok: false, error: '无权访问该生成任务' }, { status: 403 });
  }

  const job = await readGenJob(video);
  // 失败收口:把 running 的 clone 任务记录翻 failed(与 reconciler 兜底并存,幂等)。
  if (job.state === 'failed') {
    await markCloneTaskFailed(video, job.error).catch(() => undefined);
    return NextResponse.json({ ok: true, ...job });
  }
  if (job.state !== 'done') return NextResponse.json({ ok: true, ...job });

  // 完成:持久化(幂等)。runStem 用于 S3 key + 资产 batch_id 归类。
  const runStem = path.basename(runDirFor(video));
  const persisted = await persistGenResults(video, session.username, job.results, { mode, runStem }).catch(() => []);
  const { results, score } = buildCloneResults(video, job.results, persisted);
  // 完成收口:把 running 的 clone 任务记录翻 completed(进度 100 + 结果)。
  await markCloneTaskDone(video, results, score).catch(() => undefined);
  return NextResponse.json({ ok: true, state: 'done', score, results, persisted: persisted.length });
}
