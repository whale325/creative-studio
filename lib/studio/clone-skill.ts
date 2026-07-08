// lib/studio/clone-skill.ts — Node 侧 subprocess 调 viral-shot-breakdown skill 的封装。
//
// 对齐 CLAUDE.md「bot ↔ skills-hub 走 CLI subprocess」。所有失败(key 缺失 / skill 报错 /
// 超时 / 产物缺失)一律**优雅返回错误对象,绝不抛崩**——本地 gateway key 已失效(见 spec
// 风险段),真 skill 端到端调用待有 key 的环境(EC2)验证;路由据此回退 fixture / 本地估算。

import { spawn } from 'node:child_process';
import { readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { openSync, readdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  BackendRunBundle, BackendBlueprint, BackendGenPlan, BackendBible,
} from './clone-types';
import { putS3, s3Configured } from './s3';
import { genTasksColl, cloneTasksColl } from './gen-mongo';
import type { CloneTaskDoc, CloneTaskMode, CloneTaskResultItem } from './gen-types';

// creative-studio 在 apps/creative-studio,skill 在 skills-hub/viral-shot-breakdown(上溯两级)。
export const SKILL_DIR = path.resolve(process.cwd(), '..', '..', 'skills-hub', 'viral-shot-breakdown');
export const SKILL_RUN = path.join(SKILL_DIR, 'run');

/**
 * 安全校验 `video`(来自 ?video= / body,不可信)→ 解析为绝对路径并限制在允许根内。
 * 防:① URL 注入 → SSRF(URL 投喂应走 ingest 的 allowlist,这层一律拒);② `..` 路径穿越读任意文件。
 * 允许根:env `CLONE_MEDIA_ROOTS`(逗号分隔)覆盖;默认 = monorepo 根 + 系统临时目录。
 * 非法 → null,调用方据此返回 ok:false。
 */
export function resolveSafeVideo(video: string): string | null {
  if (!video || typeof video !== 'string' || /^[a-z][a-z0-9+.-]*:\/\//i.test(video)) return null;
  const resolved = path.resolve(video);
  const roots = (process.env.CLONE_MEDIA_ROOTS
    ? process.env.CLONE_MEDIA_ROOTS.split(',')
    : [path.resolve(SKILL_DIR, '..', '..'), os.tmpdir()]
  ).map((r) => path.resolve(r.trim()));
  return roots.some((root) => resolved === root || resolved.startsWith(root + path.sep)) ? resolved : null;
}

/** 把 username 清洗成可作目录名的 owner 段(与 ingest 写盘命名空间一致)。login 已 toLowerCase。 */
export function ownerSlug(username: string): string {
  return (String(username || '').toLowerCase().replace(/[^a-z0-9_-]/g, '_').slice(0, 64)) || '_';
}

/**
 * owner 隔离(F2 IDOR):clone 产物落在 <root>/clone/<owner>/... 命名空间下(见 ingest)。
 * 校验 video 路径归属调用者——路径里必须含 `/clone/<owner>/` 段。admin 豁免;
 * 非法路径(resolveSafeVideo 拒)一律 false。不夹 owner 时任意登录用户可凭路径读/操作他人成片。
 */
export function isVideoOwnedBy(video: string, username: string, isAdmin = false): boolean {
  if (isAdmin) return true;
  const safe = resolveSafeVideo(video);
  if (!safe) return false;
  const seg = `${path.sep}clone${path.sep}${ownerSlug(username)}${path.sep}`;
  return safe.includes(seg);
}

export interface SkillResult {
  ok: boolean;
  code: number | null;
  stdout: string;
  stderr: string;
  error?: string;
}

/** skill run_dir 约定:<video.dir>/.vsb/<video.stem>/(见 scripts/common.py:run_dir)。 */
export function runDirFor(video: string): string {
  const p = path.parse(video);
  return path.join(p.dir, '.vsb', p.name);
}

/**
 * 调 `run <subcmd> <video> [args]`。失败(spawn 异常 / 非零退出 / 超时)→ ok:false,不抛。
 * VSB_PYTHON 经 env 透传(本机 /usr/bin/python3 装了 fal-client);skill 自己读 scripts/.env。
 */
export function runSkill(
  subcmd: string,
  video: string,
  args: string[] = [],
  opts: { timeoutMs?: number } = {},
): Promise<SkillResult> {
  const timeoutMs = opts.timeoutMs ?? 120_000;
  const safe = resolveSafeVideo(video);
  if (!safe) return Promise.resolve({ ok: false, code: null, stdout: '', stderr: '', error: 'video 路径不合法(URL 或越出允许根)' });
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    const done = (r: SkillResult) => { if (!settled) { settled = true; resolve(r); } };

    let child;
    try {
      child = spawn(SKILL_RUN, [subcmd, safe, ...args], { cwd: SKILL_DIR, env: { ...process.env } });
    } catch (e: any) {
      done({ ok: false, code: null, stdout: '', stderr: '', error: `spawn 失败: ${String(e?.message || e)}` });
      return;
    }

    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch { /* noop */ }
      done({ ok: false, code: null, stdout, stderr, error: `skill 超时 ${timeoutMs}ms` });
    }, timeoutMs);

    child.stdout?.on('data', (d) => { stdout += d.toString(); });
    child.stderr?.on('data', (d) => { stderr += d.toString(); });
    child.on('error', (e: any) => { clearTimeout(timer); done({ ok: false, code: null, stdout, stderr, error: String(e?.message || e) }); });
    child.on('close', (code) => {
      clearTimeout(timer);
      done({ ok: code === 0, code, stdout, stderr, error: code === 0 ? undefined : (stderr.trim() || `exit ${code}`) });
    });
  });
}

async function readJson<T>(p: string): Promise<T | null> {
  try { return JSON.parse(await readFile(p, 'utf-8')) as T; } catch { return null; }
}

/** 读 <run>/{blueprint,gen_plan,character_bible}.json → BackendRunBundle。blueprint/gen_plan 缺一即 ok:false。 */
export async function readRunBundle(
  video: string,
): Promise<{ ok: true; bundle: BackendRunBundle } | { ok: false; error: string }> {
  const safe = resolveSafeVideo(video);
  if (!safe) return { ok: false, error: 'video 路径不合法(URL 或越出允许根)' };
  const rd = runDirFor(safe);
  const [blueprint, genPlan, bible] = await Promise.all([
    readJson<BackendBlueprint>(path.join(rd, 'blueprint.json')),
    readJson<BackendGenPlan>(path.join(rd, 'gen_plan.json')),
    readJson<BackendBible>(path.join(rd, 'character_bible.json')),
  ]);
  if (!blueprint || !genPlan) {
    return { ok: false, error: `run 产物缺失(${rd}):需先跑 probe→…→synthesize→bible→gen_plan` };
  }
  return { ok: true, bundle: { blueprint, genPlan, bible: bible ?? { characters: [] } } };
}

export interface GenReportItem {
  unit_id?: number;
  shot_id?: number;
  mp4?: string;      // 容器内绝对路径 <run>/generated/unit_XX.mp4
  frame?: string;    // 首帧 jpg
  attempt?: number;
  fidelity?: { overall?: number; verdict?: string } | null;
}

/** generate.py 写出的 generation_report.json = {video,mode,results:[...]}。读 .results;无 → null。 */
export async function readGenReport(video: string): Promise<GenReportItem[] | null> {
  const safe = resolveSafeVideo(video);
  if (!safe) return null;
  const rep = await readJson<{ results?: GenReportItem[] }>(path.join(runDirFor(safe), 'generation_report.json'));
  return Array.isArray(rep?.results) ? (rep!.results as GenReportItem[]) : null;
}

/** 生成产物目录 <run>/generated(clip mp4 + 首帧 jpg 落这)。 */
export function genDirFor(video: string): string { return path.join(runDirFor(video), 'generated'); }

export type GenJobState =
  | { state: 'idle' }
  | { state: 'running'; done: number; total: number }
  | { state: 'done'; results: GenReportItem[] }
  | { state: 'failed'; error: string; done: number; total: number };

/**
 * 启动**异步**真生成 job:detached spawn `run generate <video> --generate …`,日志落 <run>/.genjob.log,
 * 标记落 <run>/.genjob.json。立即返回,不阻塞(真出片分钟级 >> Cloudflare 100s)。
 * 起跑前清旧 report + generated/,保证干净重跑。前端轮询 readGenJob 拿进度/结果。
 */
export async function startGenJob(video: string, args: string[], total: number): Promise<{ ok: boolean; error?: string }> {
  const safe = resolveSafeVideo(video);
  if (!safe) return { ok: false, error: 'video 路径不合法' };
  const rd = runDirFor(safe);
  try {
    await rm(path.join(rd, 'generation_report.json'), { force: true });
    await rm(path.join(rd, 'generated'), { recursive: true, force: true });
    await mkdir(path.join(rd, 'generated'), { recursive: true });
    await writeFile(path.join(rd, '.genjob.json'), JSON.stringify({ startedAt: Date.now(), total, args }), 'utf-8');
    const logFd = openSync(path.join(rd, '.genjob.log'), 'a');
    const child = spawn(SKILL_RUN, ['generate', safe, ...args], {
      cwd: SKILL_DIR, env: { ...process.env }, detached: true, stdio: ['ignore', logFd, logFd],
    });
    child.unref();
    return { ok: true };
  } catch (e: any) {
    return { ok: false, error: String(e?.message || e) };
  }
}

/**
 * 轮询生成 job 状态。done = generation_report.json 存在(generate.py 收尾才写);running 用 generated/*.mp4 计数做进度;
 * 超时(默认 10min 无 report)判 failed。纯读,无副作用。
 */
export async function readGenJob(video: string, timeoutMs = 600_000): Promise<GenJobState> {
  const safe = resolveSafeVideo(video);
  if (!safe) return { state: 'idle' };
  const rd = runDirFor(safe);
  const report = await readJson<{ results?: GenReportItem[] }>(path.join(rd, 'generation_report.json'));
  if (Array.isArray(report?.results)) return { state: 'done', results: report!.results as GenReportItem[] };
  const job = await readJson<{ startedAt: number; total: number }>(path.join(rd, '.genjob.json'));
  if (!job) return { state: 'idle' };
  let done = 0;
  try { done = readdirSync(path.join(rd, 'generated')).filter((f) => /\.mp4$/.test(f)).length; } catch { /* 目录还没建 */ }
  if (Date.now() - job.startedAt > timeoutMs) return { state: 'failed', error: '生成超时(可能 key/额度/网络)', done, total: job.total };
  return { state: 'running', done, total: job.total };
}

export interface PersistedClip { id: number | string | undefined; clipUrl: string; frameUrl?: string; overall: number | null; verdict?: string }

/**
 * 把真生成的 clip **持久化到 S3 + 资产库**(否则只在容器 /tmp,/tmp 一清就钱白费)。
 * 幂等:产物落 <run>/.persisted.json,重复轮询直接读缓存不重传。每个 clip:
 *   ① 读 <run>/generated/unit_XX.mp4 → putS3(x-videos/clone/) → 公网 URL(可播、持久)
 *   ② 首帧 jpg 同样转存
 *   ③ 插一条 kv_studio_gen_tasks 完成态 video 任务 → 进「视频创作」历史/资产
 * S3 未配 / 文件缺失 → 跳过该 clip(不抛崩),返回能转存的部分。
 */
export async function persistGenResults(
  video: string, username: string, results: GenReportItem[], meta: { mode: 'baseline' | 'render'; runStem: string },
): Promise<PersistedClip[]> {
  const safe = resolveSafeVideo(video);
  if (!safe) return [];
  const rd = runDirFor(safe);
  const markerPath = path.join(rd, '.persisted.json');
  const cached = await readJson<PersistedClip[]>(markerPath);
  if (Array.isArray(cached)) return cached;            // 幂等:已转存过直接返回
  if (!s3Configured()) return [];                       // 无 S3 → 不转存(钱已花,但至少 /clip 路由还能临时播)

  const genDir = genDirFor(safe);
  const coll = await genTasksColl().catch(() => null);
  const out: PersistedClip[] = [];
  const ts = Date.now();
  for (const r of results) {
    const clipName = r.mp4 ? path.basename(r.mp4) : '';
    if (!clipName) continue;
    let clipUrl = '';
    let frameUrl: string | undefined;
    try {
      const buf = await readFile(path.join(genDir, clipName));
      clipUrl = await putS3(buf, `x-videos/clone/${ts}_${meta.runStem}_${clipName}`, 'video/mp4');
    } catch { continue; }                                // clip 读/传失败 → 跳过
    if (r.frame) {
      try {
        const fbuf = await readFile(path.join(genDir, path.basename(r.frame)));
        frameUrl = await putS3(fbuf, `x-videos/clone/${ts}_${meta.runStem}_${path.basename(r.frame)}`, 'image/jpeg');
      } catch { /* 首帧可选 */ }
    }
    const overall = r.fidelity?.overall ?? null;
    if (coll) {
      try {
        await coll.insertOne({
          kind: 'video', mode: 't2v', model: 'seedance-clone',
          prompt: `爆款克隆 · ${meta.mode === 'baseline' ? '复刻基线' : '替换变种'} · 单元 ${r.unit_id ?? r.shot_id ?? ''}${overall != null ? ` · 复刻度 ${overall}` : ''}`,
          params: {}, references: [],
          status: 'completed', progress: 100, outputs: [clipUrl],
          username, batch_id: `clone:${meta.runStem}`,
          created_at: new Date(), updated_at: new Date(),
        } as any);
      } catch { /* mongo 隧道抖动 → clip 已上 S3,资产 doc 失败不致命 */ }
    }
    out.push({ id: r.unit_id ?? r.shot_id, clipUrl, frameUrl, overall, verdict: r.fidelity?.verdict });
  }
  await writeFile(markerPath, JSON.stringify(out), 'utf-8').catch(() => { /* 标记失败下次重传,可接受 */ });
  return out;
}

/* ============ 异步阶段 job(慢阶段绕 Cloudflare 100s)============
 * bible 阶段每个角色串行 gpt-image-2 生图(~40-139s)+ createAsset 轮询 → 分钟级,
 * 同步 /analyze 的 95s 墙必爆(见现场超时)。改 detached spawn + 前端轮询产物文件,
 * 与 startGenJob/readGenJob 同范式。其它快阶段仍走同步 /analyze,不动。 */

// stage → 收尾产物文件(存在 = 该阶段完成的判定锚点,与 skills-hub/.../run 各脚本写出对齐)。
const STAGE_PRODUCT: Record<string, string> = {
  probe: 'meta.json', transcribe: 'transcript.json', vision: 'vision.json',
  synthesize: 'blueprint.json', bible: 'character_bible.json', gen_plan: 'gen_plan.json',
};

export type StageJobState =
  | { state: 'idle' }
  | { state: 'running' }
  | { state: 'done' }
  | { state: 'failed'; error: string };

/**
 * 启动**异步**阶段 job:detached spawn `run <stage> <video>`,日志落 <run>/.stage-<stage>.log,
 * 标记落 <run>/.stage-<stage>.json。立即返回。起跑前删旧产物 + 旧 log,保证干净重跑、
 * readStageJob 不会读到上次的残留误判 done。
 */
export async function startStageJob(video: string, stage: string): Promise<{ ok: boolean; error?: string }> {
  const product = STAGE_PRODUCT[stage];
  if (!product) return { ok: false, error: `未知 stage:${stage}` };
  const safe = resolveSafeVideo(video);
  if (!safe) return { ok: false, error: 'video 路径不合法' };
  const rd = runDirFor(safe);
  try {
    await mkdir(rd, { recursive: true });
    await rm(path.join(rd, product), { force: true });            // 删旧产物:防上次残留被误判 done
    await rm(path.join(rd, `.stage-${stage}.log`), { force: true });
    await writeFile(path.join(rd, `.stage-${stage}.json`), JSON.stringify({ startedAt: Date.now(), stage }), 'utf-8');
    const logFd = openSync(path.join(rd, `.stage-${stage}.log`), 'a');
    const child = spawn(SKILL_RUN, [stage, safe], {
      cwd: SKILL_DIR, env: { ...process.env }, detached: true, stdio: ['ignore', logFd, logFd],
    });
    child.unref();
    return { ok: true };
  } catch (e: any) {
    return { ok: false, error: String(e?.message || e) };
  }
}

/**
 * 轮询阶段 job。判定优先级:产物文件存在 → done;log 尾含 `❌`(common.die 的标志)且无产物 → failed(快速失败,
 * 不等超时);标记存在 + 未超时 → running;超时无产物 → failed;无标记 → idle。纯读,无副作用。
 */
export async function readStageJob(video: string, stage: string, timeoutMs = 290_000): Promise<StageJobState> {
  const product = STAGE_PRODUCT[stage];
  if (!product) return { state: 'failed', error: `未知 stage:${stage}` };
  const safe = resolveSafeVideo(video);
  if (!safe) return { state: 'idle' };
  const rd = runDirFor(safe);
  const job = await readJson<{ startedAt: number }>(path.join(rd, `.stage-${stage}.json`));
  if (!job) return { state: 'idle' };
  // 产物存在 = 完成(脚本收尾才 write_json,半成品不会有)。
  const done = await readFile(path.join(rd, product), 'utf-8').then(() => true).catch(() => false);
  if (done) return { state: 'done' };
  // 快速失败:die() 打印 `❌ ...` 到 stderr→log。读 log 尾发现 ❌ → 不等超时直接判失败。
  const log = await readFile(path.join(rd, `.stage-${stage}.log`), 'utf-8').catch(() => '');
  const errLine = log.split('\n').reverse().find((l) => l.includes('❌'));
  if (errLine) return { state: 'failed', error: errLine.replace(/^❌\s*/, '').slice(0, 300) };
  if (Date.now() - job.startedAt > timeoutMs) {
    return { state: 'failed', error: `${stage} 超时(>${Math.round(timeoutMs / 1000)}s,可能 key/额度/网络)` };
  }
  return { state: 'running' };
}

export interface FacePick { charId: string; faceUrl?: string; assetId?: string }

/**
 * 锁脸透传:把前端选脸写回 gen_plan.json 的 units。多人同框 → 遍历单元 ref_chars[],
 * 按 charId 各自写回 asset_id/ref_url(generate 据此组多 asset://,各锁各脸)。同步主角单字段
 * (ref_char/ref_url/ref_asset_id)向后兼容。旧 plan 无 ref_chars → 退回原单角色逻辑。
 * 无产物 / 无 faces → 安全空操作。返回 patched=被改动的单元数。
 */
export async function patchGenPlanFaces(
  video: string,
  faces: FacePick[],
): Promise<{ ok: boolean; patched: number; error?: string }> {
  if (!faces?.length) return { ok: true, patched: 0 };
  const safe = resolveSafeVideo(video);
  if (!safe) return { ok: false, patched: 0, error: 'video 路径不合法' };
  const gpPath = path.join(runDirFor(safe), 'gen_plan.json');
  const gp = await readJson<BackendGenPlan>(gpPath);
  if (!gp || !Array.isArray(gp.units)) return { ok: false, patched: 0, error: 'gen_plan.json 不存在或无 units' };

  const byChar = new Map(faces.map((f) => [f.charId, f]));
  let patched = 0;
  for (const u of gp.units) {
    const refcs = Array.isArray(u.ref_chars) ? u.ref_chars : null;
    if (refcs?.length) {
      let hit = false;
      for (const rc of refcs) {
        const f = byChar.get(rc.char_id);
        if (!f) continue;
        if (f.faceUrl) rc.ref_url = f.faceUrl;
        if (f.assetId) rc.asset_id = f.assetId;
        hit = true;
      }
      // 同步主角(ref_chars[0])到单字段:_unit_refs 旧回退 + clone_blueprint 显示仍读它。
      const lead = refcs[0];
      if (lead) {
        u.ref_char = lead.char_id;
        if (lead.ref_url) u.ref_url = lead.ref_url;
        if (lead.asset_id) u.ref_asset_id = lead.asset_id;
      }
      if (hit) patched += 1;
    } else {
      // 旧 plan(无 ref_chars):保留原单角色写回。
      const f = u.ref_char ? byChar.get(u.ref_char) : undefined;
      if (!f) continue;
      if (f.faceUrl) u.ref_url = f.faceUrl;
      if (f.assetId) u.ref_asset_id = f.assetId;
      patched += 1;
    }
  }
  try { await writeFile(gpPath, JSON.stringify(gp, null, 2), 'utf-8'); }
  catch (e: any) { return { ok: false, patched: 0, error: String(e?.message || e) }; }
  return { ok: true, patched };
}

/* ============ clone 任务异步持久层(kv_studio_clone_tasks)============
 * 契约对齐 kv_studio_gen_tasks:进行中即落库(genstart)→ 列表/单查可发现(tasks 路由)→
 * 完成/失败收口(genstatus 实时 + reconciler 兜底)。文件系统那套(.genjob.json / generated/)
 * 不动,本层只额外记录任务句柄(video)+ 终态结果,使刷新/退页后能重新接回 detached job。 */

const CLONE_LIST_LIMIT = 100;

/**
 * 把 generate.py 的 report 结果 + S3 转存结果合成给前端的 result item(genstatus 与
 * reconciler 共用,保证两条收口路径形状一致)。clipUrl 优先 S3 持久 URL,回退临时 /clip 路由。
 */
export function buildCloneResults(
  video: string,
  jobResults: GenReportItem[],
  persisted: PersistedClip[],
): { results: CloneTaskResultItem[]; score: number | null } {
  const byId = new Map(persisted.map((p) => [String(p.id), p]));
  const results: CloneTaskResultItem[] = jobResults.map((r) => {
    const id = r.unit_id ?? r.shot_id;
    const p = byId.get(String(id));
    return {
      id,
      overall: r.fidelity?.overall ?? null,
      verdict: r.fidelity?.verdict,
      clipUrl: p?.clipUrl || (r.mp4 ? `/api/create/clone/clip?video=${encodeURIComponent(video)}&name=${encodeURIComponent(path.basename(r.mp4))}` : undefined),
      frameUrl: p?.frameUrl,
    };
  });
  const nums = results.map((r) => r.overall).filter((n): n is number => typeof n === 'number');
  const score = nums.length ? Math.round(nums.reduce((a, b) => a + b, 0) / nums.length) : null;
  return { results, score };
}

/** genstart 起 detached job 成功后落一条 running 记录(带 video 句柄 + owner + total)。 */
export async function createCloneTask(
  username: string,
  input: { video: string; mode: CloneTaskMode; total: number },
): Promise<CloneTaskDoc> {
  const now = new Date();
  const doc: CloneTaskDoc = {
    username,
    video: input.video,
    run_dir: runDirFor(input.video),
    kind: 'clone',
    mode: input.mode,
    total: input.total,
    status: 'running',
    progress: 0,
    created_at: now,
    updated_at: now,
    completed_at: null,
  };
  const coll = await cloneTasksColl();
  const r = await coll.insertOne(doc as any);
  return { ...doc, _id: String((r as any).insertedId) };
}

/** 列我可见的 clone 任务(running + 历史)。非 admin 夹 username;按 created_at desc。 */
export async function listCloneTasks(username: string, isAdmin = false, limit = CLONE_LIST_LIMIT): Promise<CloneTaskDoc[]> {
  const coll = await cloneTasksColl();
  const query = isAdmin ? {} : { username };
  const docs = await coll.find(query as any).sort({ created_at: -1 } as any).limit(limit).toArray();
  return docs.map((d: any) => ({ ...d, _id: String(d._id) }));
}

/** 把该 video 最近一条 running 任务标记 completed(genstatus 实时收口)。无 running → 空操作。 */
export async function markCloneTaskDone(
  video: string, results: CloneTaskResultItem[], score: number | null,
): Promise<void> {
  const coll = await cloneTasksColl();
  const now = new Date();
  await coll.findOneAndUpdate(
    { video, status: 'running' } as any,
    { $set: { status: 'completed', progress: 100, results, score, completed_at: now, updated_at: now } } as any,
    { sort: { created_at: -1 } } as any,
  );
}

/** 把该 video 最近一条 running 任务标记 failed。无 running → 空操作。 */
export async function markCloneTaskFailed(video: string, error?: string): Promise<void> {
  const coll = await cloneTasksColl();
  const now = new Date();
  await coll.findOneAndUpdate(
    { video, status: 'running' } as any,
    { $set: { status: 'failed', error: String(error || '生成失败').slice(0, 600), completed_at: now, updated_at: now } } as any,
    { sort: { created_at: -1 } } as any,
  );
}
