// POST /api/create/clone/ingest — 投喂:把一条爆款视频落成**服务器本地真实路径**,供后续
// loadCloneRun / baseline / render 串用(EC2 上 key 后能真出片)。三选一入口:
//   { b64, name } 上传   → 解码写到 <MEDIA_ROOT>/clone/<ts>_<safeName>
//   { path }     本地路径 → resolveSafeVideo 校验(EC2 场景,文件已在盘上)
//   { url }      链接     → best-effort yt-dlp 下载到 MEDIA_ROOT(无 yt-dlp 优雅返回)
// MEDIA_ROOT = CLONE_MEDIA_ROOTS 第一项,否则 os.tmpdir()。返回的 video 必须过 resolveSafeVideo,
// 确保不被 baseline/render 的安全门拒。所有失败 → { ok:false, error },不抛崩。admin-only + csrf。
import { NextRequest, NextResponse } from 'next/server';
import { spawn } from 'node:child_process';
import { mkdir, writeFile, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { getSession } from '@/lib/auth';
import { csrfGuard } from '@/lib/csrf';
import { resolveSafeVideo, runDirFor, ownerSlug } from '@/lib/studio/clone-skill';
import { assertPublicUrl } from '@studio/core/net-guard';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/** 写盘 / 下载根:CLONE_MEDIA_ROOTS 第一项(与 resolveSafeVideo 的允许根对齐),否则系统临时目录。 */
function mediaRoot(): string {
  const first = process.env.CLONE_MEDIA_ROOTS?.split(',')[0]?.trim();
  return first || os.tmpdir();
}

/** 清洗用户给的文件名:去目录分隔符与异常字符,防穿越;空则兜底。 */
function safeFileName(name: string): string {
  const base = path.basename(String(name || '')).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120);
  return base || 'upload.mp4';
}

type SpawnOutcome = 'enoent' | { ok: true } | { ok: false; error: string };

/** 试着 spawn 一个 yt-dlp 二进制;ENOENT(不存在)→ 'enoent' 让上层换下一个候选。 */
function trySpawn(bin: string, args: string[], cwd: string): Promise<SpawnOutcome> {
  return new Promise((resolve) => {
    let err = '';
    let child;
    try { child = spawn(bin, args, { cwd }); }
    catch { resolve('enoent'); return; }
    let settled = false;
    const done = (v: SpawnOutcome) => { if (!settled) { settled = true; resolve(v); } };
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* noop */ } done({ ok: false, error: 'yt-dlp 超时' }); }, 240_000);
    child.stderr?.on('data', (d) => { err += d.toString(); });
    child.on('error', (e: any) => { clearTimeout(timer); done(e?.code === 'ENOENT' ? 'enoent' : { ok: false, error: String(e?.message || e) }); });
    child.on('close', (code) => { clearTimeout(timer); done(code === 0 ? { ok: true } : { ok: false, error: err.trim().slice(-400) || `yt-dlp exit ${code}` }); });
  });
}

/** best-effort yt-dlp 下载到 destDir。yt-dlp 不存在 → ok:false(不崩),提示装在 EC2。 */
async function downloadWithYtDlp(url: string, destDir: string): Promise<{ ok: true; file: string } | { ok: false; error: string }> {
  await mkdir(destDir, { recursive: true });
  const prefix = `${Date.now()}_dl`;
  const outTmpl = path.join(destDir, `${prefix}.%(ext)s`);
  const args = ['--no-playlist', '-f', 'mp4/bestvideo*+bestaudio/best', '-o', outTmpl, url];
  const bins = [process.env.YT_DLP_BIN, 'yt-dlp', '/home/ubuntu/.local/bin/yt-dlp', '/usr/local/bin/yt-dlp'].filter(Boolean) as string[];
  for (const bin of bins) {
    const r = await trySpawn(bin, args, destDir);
    if (r === 'enoent') continue;                       // 这个候选不存在 → 试下一个
    if (r.ok) {
      const files = (await readdir(destDir)).filter((f) => f.startsWith(prefix));
      if (files.length) return { ok: true, file: path.join(destDir, files[0]) };
      return { ok: false, error: 'yt-dlp 完成但未找到产物文件' };
    }
    return { ok: false, error: r.error };               // 起来了但失败(网络/链接)→ 不再换二进制
  }
  return { ok: false, error: '链接下载需服务器装 yt-dlp(EC2)' };
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const csrf = csrfGuard(req);
  if (csrf) return csrf;

  let body: any;
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'invalid json' }, { status: 400 }); }

  // owner 命名空间(F2 IDOR):写盘产物落 <root>/clone/<owner>/,run/clip/genstatus 据此校验归属。
  const cloneDir = path.join(mediaRoot(), 'clone', ownerSlug(session.username));

  // ① 服务器本地路径(EC2:文件已在盘上)→ 只校验,不写盘。
  const localPath = typeof body?.path === 'string' ? body.path.trim() : '';
  if (localPath) {
    const safe = resolveSafeVideo(localPath);
    if (!safe) return NextResponse.json({ ok: false, error: 'path 不合法(越出允许根或为 URL)' });
    return NextResponse.json({ ok: true, video: safe, kind: 'path', runDir: runDirFor(safe) });
  }

  // ② 上传(b64)→ 解码写到 <MEDIA_ROOT>/clone/<ts>_<safeName>。
  const b64 = typeof body?.b64 === 'string' ? body.b64 : '';
  if (b64) {
    try {
      await mkdir(cloneDir, { recursive: true });
      const dest = path.join(cloneDir, `${Date.now()}_${safeFileName(body?.name)}`);
      await writeFile(dest, Buffer.from(b64.replace(/^data:[^;]+;base64,/, ''), 'base64'));
      const safe = resolveSafeVideo(dest);
      if (!safe) return NextResponse.json({ ok: false, error: '写盘路径越出允许根(检查 CLONE_MEDIA_ROOTS)' });
      return NextResponse.json({ ok: true, video: safe, kind: 'upload', runDir: runDirFor(safe) });
    } catch (e: any) {
      return NextResponse.json({ ok: false, error: `写盘失败: ${String(e?.message || e).slice(0, 300)}` });
    }
  }

  // ③ 链接 → best-effort yt-dlp 下载到 MEDIA_ROOT。
  const url = typeof body?.url === 'string' ? body.url.trim() : '';
  if (url) {
    if (!/^https?:\/\//i.test(url)) return NextResponse.json({ ok: false, error: 'url 需为 http(s) 链接' });
    // SSRF guard(2026-06-29):yt-dlp 会去 GET 这个 URL,先拦内网/元数据地址(169.254/RFC1918/loopback)。
    try { await assertPublicUrl(url); }
    catch (e: any) { return NextResponse.json({ ok: false, error: `url 被 SSRF 防护拒绝: ${String(e?.message || e).slice(0, 200)}` }); }
    const dl = await downloadWithYtDlp(url, cloneDir);
    if (!dl.ok) return NextResponse.json({ ok: false, error: dl.error });
    const safe = resolveSafeVideo(dl.file);
    if (!safe) return NextResponse.json({ ok: false, error: '下载路径越出允许根' });
    return NextResponse.json({ ok: true, video: safe, kind: 'url', runDir: runDirFor(safe) });
  }

  return NextResponse.json({ error: 'expected { b64, name } | { path } | { url }' }, { status: 400 });
}
