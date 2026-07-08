// GET /api/create/clone/tasks — 列我可见的爆款克隆任务(running + 历史)。
// 异步持久化契约的「退出可查」环节:刷新/关页后凭此重新发现进行中任务,点回继续轮询
// genstatus。非 admin 只看自己(owner 夹 username);admin 看全部。按 created_at desc。
import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { listCloneTasks } from '@/lib/studio/clone-skill';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  try {
    const items = await listCloneTasks(session.username, session.role === 'admin');
    return NextResponse.json({ items });
  } catch (e: any) {
    // mongo 隧道抖动 → 不裸 500,返回空列表 + 提示,前端降级到本地兜底(localStorage)。
    return NextResponse.json(
      { items: [], error: '任务列表暂时不可用(数据库连接异常),请稍后刷新', detail: String(e?.message || e).slice(0, 200) },
      { status: 200 },
    );
  }
}
