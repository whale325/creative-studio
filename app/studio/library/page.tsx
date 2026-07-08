// /studio/library — Linear 风格剧本库全表视图。
// 提供 9 列默认 + 4 维筛选 + inline dropdown enum 编辑 + ✏️ Modal 长文本编辑。
// 数据复用现有 GET /api/studio/scripts (含 admin 看全部 / user 看自己+被分享的)。

import { redirect } from 'next/navigation';
import { getSession } from '@/lib/auth';
import TopBar from '@/components/TopBar';
import LibraryTable from './LibraryTable';

export const dynamic = 'force-dynamic';

export default async function StudioLibraryPage() {
  const session = await getSession();
  if (!session) redirect('/login');
  return (
    <>
      <TopBar session={session} />
      <LibraryTable isAdmin={session.role === 'admin'} username={session.username} />
    </>
  );
}
