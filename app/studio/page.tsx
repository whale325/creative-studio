import { redirect } from 'next/navigation';

// 剧本工作台已合并为首页的一个 tab,这里统一重定向到首页(不再独立成页,避免跳来跳去)。
export const dynamic = 'force-dynamic';

export default function StudioPage() {
  redirect('/');
}
