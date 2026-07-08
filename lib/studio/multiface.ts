// lib/studio/multiface.ts — 视频创作台「多真人无脑锁脸」:用户选多个真人资产即可,
// 提交时自动在 prompt 注入「图片N=@某人」绑定,无需手写。
//
// 顺序对齐(关键):后端 create-task 的 content image_url 最终顺序 =
//   [非真人图(buildVideoContent mm 先 push reference_image), 真人图(createVideoTask append asset://)]。
// Seedance「图片N」按 image_url 出现顺序 1-indexed,所以这里编号必须同序,否则绑错脸。
//
// 仅 ≥2 真人且用户没手写「图片N/imageN」时注入(单真人单 asset 自动锁,不需编号;尊重手写)。

export interface RefLike { type: string; url?: string; realperson_id?: string; label?: string }

export function withMultiFaceBinding(text: string, refs: RefLike[], submode: string): string {
  if (submode !== 'mm') return text;
  const imgs = refs.filter((r) => r.type === 'image' && !!r.url?.trim());
  const persons = imgs.filter((r) => r.realperson_id);
  if (persons.length < 2) return text;                          // 单真人:单 asset 自动锁,无需编号
  if (/图片\s*\d|image\s*\d/i.test(text)) return text;          // 用户已手写,尊重不覆盖
  // content image_url 顺序 = 非真人图在前 + 真人 asset:// 在后,编号据此对齐。
  const ordered = [...imgs.filter((r) => !r.realperson_id), ...persons];
  const bindings = persons.map((p) => `图片${ordered.indexOf(p) + 1}=${p.label || '该角色'}`);
  return `${text}\n\n参考图绑定：${bindings.join('，')}，画面中各人各自保持其脸。`;
}
