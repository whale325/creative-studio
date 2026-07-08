// 后期剪辑本地导入:上传 File → 可被 video_agent 读取的 URL。
// 用 multipart 避免大视频先转 b64 后撑爆 Next dev/proxy body。

/** 上传一个本地视频文件,返回可用的 s3 URL(供后期剪辑作 source）。 */
export async function uploadVideoForEdit(file: File): Promise<string> {
  if (!file.type.startsWith('video/')) throw new Error('请选视频文件');

  const form = new FormData();
  form.append('file', file);
  form.append('kind', 'video');
  form.append('name', file.name);
  const r = await fetch('/api/create/assets', { method: 'POST', body: form });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j?.error || `HTTP ${r.status}`);
  const url = j?.url || j?.asset?.url;
  if (!url) throw new Error('上传无返回 url');
  return url;
}
