// resolveSafeVideo 安全单测:证伪「video 入参能注入 URL(SSRF)/穿越读任意文件」。
// 反向验证:这些断言对应真实攻击形状,函数必须拒。
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { resolveSafeVideo, readGenJob, runDirFor, persistGenResults, patchGenPlanFaces } from './clone-skill';

const ROOT = path.join(os.tmpdir(), 'clone-media-test');

beforeEach(() => { process.env.CLONE_MEDIA_ROOTS = ROOT; });

describe('resolveSafeVideo · 拒绝攻击', () => {
  it('拒绝 http(s) URL(防 SSRF)', () => {
    expect(resolveSafeVideo('http://evil.com/x.mp4')).toBeNull();
    expect(resolveSafeVideo('https://169.254.169.254/latest/meta-data')).toBeNull();
  });
  it('拒绝非 http 协议(file:// / data:)', () => {
    expect(resolveSafeVideo('file:///etc/passwd')).toBeNull();
    expect(resolveSafeVideo('data:text/plain,x')).toBeNull();
  });
  it('拒绝越出允许根(绝对路径)', () => {
    expect(resolveSafeVideo('/etc/passwd')).toBeNull();
    expect(resolveSafeVideo('/var/root/.ssh/id_rsa')).toBeNull();
  });
  it('拒绝 .. 穿越逃出根', () => {
    expect(resolveSafeVideo(path.join(ROOT, '..', '..', 'etc', 'passwd'))).toBeNull();
  });
  it('拒绝空/非字符串', () => {
    expect(resolveSafeVideo('')).toBeNull();
    // @ts-expect-error 测非法输入
    expect(resolveSafeVideo(null)).toBeNull();
  });
});

describe('resolveSafeVideo · 放行合法', () => {
  it('允许根内的视频,返回 resolve 后的绝对路径', () => {
    const p = path.join(ROOT, 'job1', 'src.mp4');
    expect(resolveSafeVideo(p)).toBe(path.resolve(p));
  });
  it('根目录本身也算合法', () => {
    expect(resolveSafeVideo(ROOT)).toBe(path.resolve(ROOT));
  });
  it('前缀相同但不在根内的目录不放行(防 /tmp/clone-media-test-evil 绕过)', () => {
    expect(resolveSafeVideo(ROOT + '-evil/x.mp4')).toBeNull();
  });
});

// readGenJob 状态机:真 fs(不 mock),证伪「无 job 误报 running / 有 report 不收尾 / 超时不判 failed」。
describe('readGenJob · 异步生成状态机', () => {
  const VIDEO = path.join(ROOT, 'genjob', `v-${process.pid}.mp4`);
  const rd = runDirFor(VIDEO);
  const writeJob = (startedAt: number, total: number) => { fs.mkdirSync(rd, { recursive: true }); fs.writeFileSync(path.join(rd, '.genjob.json'), JSON.stringify({ startedAt, total })); };
  const writeReport = (results: unknown[]) => { fs.mkdirSync(rd, { recursive: true }); fs.writeFileSync(path.join(rd, 'generation_report.json'), JSON.stringify({ video: VIDEO, mode: 'unit', results })); };
  const clean = () => fs.rmSync(rd, { recursive: true, force: true });

  beforeEach(clean);
  afterAll(clean);

  it('无 .genjob.json 且无 report → idle(没启动就别报 running)', async () => {
    expect((await readGenJob(VIDEO)).state).toBe('idle');
  });

  it('有 job + 部分 clip 落盘 + 无 report → running 且 done 计真 mp4 数', async () => {
    writeJob(Date.now(), 3);
    fs.mkdirSync(path.join(rd, 'generated'), { recursive: true });
    fs.writeFileSync(path.join(rd, 'generated', 'unit_01.mp4'), 'x');
    fs.writeFileSync(path.join(rd, 'generated', 'unit_02.mp4'), 'x');
    fs.writeFileSync(path.join(rd, 'generated', 'unit_01_frame.jpg'), 'x'); // jpg 不计
    const s = await readGenJob(VIDEO);
    expect(s.state).toBe('running');
    if (s.state === 'running') { expect(s.done).toBe(2); expect(s.total).toBe(3); }
  });

  it('report 存在 → done 且回 results(收尾优先于 running)', async () => {
    writeJob(Date.now(), 2);
    writeReport([{ unit_id: 1, mp4: 'x/unit_01.mp4', fidelity: { overall: 88 } }]);
    const s = await readGenJob(VIDEO);
    expect(s.state).toBe('done');
    if (s.state === 'done') expect(s.results).toHaveLength(1);
  });

  it('job 超时(startedAt 很久前)+ 无 report → failed(不无限挂起)', async () => {
    writeJob(Date.now() - 11 * 60_000, 2);   // 11min 前,默认 10min 超时
    const s = await readGenJob(VIDEO);
    expect(s.state).toBe('failed');
  });

  it('video 路径不合法 → idle(不崩)', async () => {
    expect((await readGenJob('https://evil/x.mp4')).state).toBe('idle');
  });
});

// persistGenResults:证伪「重复轮询重传/重插(钱/库污染)」「无 S3 配置时崩」「非法路径崩」。
describe('persistGenResults · 幂等转存', () => {
  const VIDEO = path.join(ROOT, 'persist', `v-${process.pid}.mp4`);
  const rd = runDirFor(VIDEO);
  const RESULTS = [{ unit_id: 1, mp4: 'unit_01.mp4', fidelity: { overall: 88 } }];
  const clean = () => fs.rmSync(rd, { recursive: true, force: true });
  const noS3 = () => { delete process.env.AWS_ACCESS_KEY_ID; delete process.env.AWS_SECRET_ACCESS_KEY; delete process.env.AWS_S3_BUCKET; };

  beforeEach(() => { clean(); noS3(); });
  afterAll(clean);

  it('已有 .persisted.json 标记 → 直接返回缓存,不重传(幂等防重复烧/污染库)', async () => {
    fs.mkdirSync(rd, { recursive: true });
    const cached = [{ id: 1, clipUrl: 'https://s3/x.mp4', overall: 88 }];
    fs.writeFileSync(path.join(rd, '.persisted.json'), JSON.stringify(cached));
    const r = await persistGenResults(VIDEO, 'u', RESULTS as any, { mode: 'baseline', runStem: 'v' });
    expect(r).toEqual(cached);   // 命中缓存,原样返回
  });

  it('无 .persisted.json + 未配 S3 → 返回 [](不崩,不传)', async () => {
    expect(await persistGenResults(VIDEO, 'u', RESULTS as any, { mode: 'baseline', runStem: 'v' })).toEqual([]);
  });

  it('video 路径不合法 → [](不崩)', async () => {
    expect(await persistGenResults('https://evil/x.mp4', 'u', RESULTS as any, { mode: 'render', runStem: 'v' })).toEqual([]);
  });
});

describe('patchGenPlanFaces · 多人锁脸写回', () => {
  const VIDEO = path.join(ROOT, 'patch', `v-${process.pid}.mp4`);
  const rd = runDirFor(VIDEO);
  const gpPath = path.join(rd, 'gen_plan.json');
  const writeGP = (units: any[]) => { fs.mkdirSync(rd, { recursive: true }); fs.writeFileSync(gpPath, JSON.stringify({ video: 'v', spec: {}, units })); };
  const readGP = () => JSON.parse(fs.readFileSync(gpPath, 'utf-8')).units;
  const clean = () => fs.rmSync(rd, { recursive: true, force: true });
  beforeEach(clean); afterAll(clean);

  it('双人单元 → 各自 charId 写回 ref_chars 的 asset_id/ref_url', async () => {
    writeGP([{ unit_id: 1, ref_char: 'f1', ref_chars: [
      { char_id: 'f1', asset_id: null, ref_url: null },
      { char_id: 'm2', asset_id: null, ref_url: null },
    ] }]);
    const r = await patchGenPlanFaces(VIDEO, [
      { charId: 'f1', assetId: 'asset-f', faceUrl: 'http://f' },
      { charId: 'm2', assetId: 'asset-m', faceUrl: 'http://m' },
    ]);
    expect(r.patched).toBe(1);
    const rc = readGP()[0].ref_chars;
    expect(rc.map((c: any) => c.asset_id)).toEqual(['asset-f', 'asset-m']);  // 两人都写回
    expect(rc.map((c: any) => c.ref_url)).toEqual(['http://f', 'http://m']);
  });

  it('同步主角(ref_chars[0])到单字段,向后兼容 _unit_refs', async () => {
    writeGP([{ unit_id: 1, ref_char: 'f1', ref_asset_id: null, ref_url: null, ref_chars: [
      { char_id: 'f1', asset_id: null, ref_url: null },
    ] }]);
    await patchGenPlanFaces(VIDEO, [{ charId: 'f1', assetId: 'asset-f', faceUrl: 'http://f' }]);
    const u = readGP()[0];
    expect(u.ref_asset_id).toBe('asset-f');  // 主角同步到单字段
    expect(u.ref_url).toBe('http://f');
  });

  it('旧 plan 无 ref_chars → 退回单角色写回(不崩)', async () => {
    writeGP([{ unit_id: 1, ref_char: 'f1', ref_asset_id: null, ref_url: null }]);
    const r = await patchGenPlanFaces(VIDEO, [{ charId: 'f1', assetId: 'asset-f' }]);
    expect(r.patched).toBe(1);
    expect(readGP()[0].ref_asset_id).toBe('asset-f');
  });

  it('faces 只命中部分角色 → 命中的写回,未命中的保持', async () => {
    writeGP([{ unit_id: 1, ref_char: 'f1', ref_chars: [
      { char_id: 'f1', asset_id: 'old-f', ref_url: null },
      { char_id: 'm2', asset_id: 'old-m', ref_url: null },
    ] }]);
    await patchGenPlanFaces(VIDEO, [{ charId: 'f1', assetId: 'new-f' }]);  // 只换 f1
    const rc = readGP()[0].ref_chars;
    expect(rc[0].asset_id).toBe('new-f');   // 命中 → 换
    expect(rc[1].asset_id).toBe('old-m');   // 未命中 → 保持
  });

  it('空 faces → 安全空操作', async () => {
    writeGP([{ unit_id: 1, ref_char: 'f1', ref_chars: [{ char_id: 'f1', asset_id: 'x', ref_url: null }] }]);
    expect(await patchGenPlanFaces(VIDEO, [])).toEqual({ ok: true, patched: 0 });
  });
});
