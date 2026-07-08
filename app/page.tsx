import { redirect } from 'next/navigation';
import { getSession } from '@/lib/auth';
import { capsFor } from '@/lib/studio/perms';
import StudioShell from '@/components/StudioShell';

export const dynamic = 'force-dynamic';

// 单页：创作/生成 + 剧本工作台 两个 tab,同页切换不跳路由。
export default async function Page() {
  const session = await getSession();
  if (!session) redirect('/login');
  const caps = capsFor(session);
  return <StudioShell username={session.username} role={session.role} caps={caps} />;
}
