'use client';

import { useEffect, useState, type CSSProperties } from 'react';
import StudioApp from '@/components/StudioApp';
import StudioWorkbench from '@/app/studio/StudioWorkbench';
import CloneStudio from '@/components/CloneStudio';

interface Caps { admin: boolean; generate: boolean; video: boolean; seeAll: boolean; dispatch: boolean }

type Tab = 'create' | 'script' | 'edit' | 'clone';

// 单页壳：视频创作 / 剧本创作 / 后期剪辑 三个 tab,只渲染当前(状态隔离、布局干净)。
// 切 tab 瞬时、不跳路由。后期剪辑复用历史生成库做源,成片落统一库(_edit 命名)。
export default function StudioShell({ username, role, caps }: { username: string; role: string; caps: Caps }) {
  const [tab, setTabState] = useState<Tab>('create');  // 默认视频创作
  const setTab = (next: Tab) => {
    setTabState(next);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      if (next === 'create') url.searchParams.delete('tab');
      else url.searchParams.set('tab', next);
      window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
    }
  };
  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get('tab') as Tab | null;
    if (q && ['create', 'script', 'edit', 'clone'].includes(q) && (q !== 'edit' || caps.video)) {
      setTabState(q);
    }
  }, [caps.video]);
  // 只渲染当前 tab：StudioApp 注入了全局 <style>,与 StudioWorkbench(Tailwind) 同时挂载会
  // 互相污染布局(中间栏被压成窄条)。条件渲染让非激活组件连同其 CSS 一起卸载,布局绝对干净。
  return (
    <>
      <StageSwitch tab={tab} setTab={setTab} canVideo={!!caps.video} />
      {tab === 'create' && <StudioApp username={username} role={role} caps={caps} onGoScript={() => setTab('script')} />}
      {tab === 'script' && <StudioWorkbench isAdmin={role === 'admin'} onGoCreate={() => setTab('create')} />}
      {tab === 'edit' && <StudioApp key="edit" username={username} role={role} caps={caps} onGoScript={() => setTab('script')} editMode />}
      {/* 爆款克隆:全员可用(投喂→拆解→蓝图→复刻基线→替换变种);无真 run 时回退 fixture */}
      {tab === 'clone' && <CloneStudio username={username} onExit={() => setTab('create')} />}
    </>
  );
}

// 顶部居中强切换 —— position:fixed 浮在最上层,不进文档流,所以两个子组件布局一行不碰
// (StudioApp 是 height:100vh,塞进文档流会撑出滚动条;剧本顶栏正中是空的,落点正好)。
// inline style 自包含,不吃 StudioApp 注入的全局 <style>。
function StageSwitch({ tab, setTab, canVideo }: { tab: Tab; setTab: (t: Tab) => void; canVideo: boolean }) {
  const wrap: CSSProperties = {
    position: 'fixed', top: 10, left: '50%', transform: 'translateX(-50%)', zIndex: 50,
    display: 'flex', gap: 4, padding: 4, borderRadius: 12,
    background: '#14141c', border: '1px solid #2a2a38', boxShadow: '0 8px 28px rgba(0,0,0,.35)',
  };
  const btn = (on: boolean): CSSProperties => ({
    border: 0, cursor: 'pointer', padding: '8px 18px', borderRadius: 9,
    fontWeight: 700, fontSize: 13.5, fontFamily: 'inherit', whiteSpace: 'nowrap',
    color: on ? '#fff' : '#8b8b9e',
    background: on ? 'linear-gradient(135deg,#7c6cff,#a78bfa)' : 'transparent',
    boxShadow: on ? '0 4px 14px rgba(124,108,255,.4)' : 'none',
    transition: 'all .18s',
  });
  return (
    <div style={wrap}>
      <button data-testid="stage-tab-create" style={btn(tab === 'create')} onClick={() => setTab('create')}>🎬 视频创作</button>
      <button data-testid="stage-tab-script" style={btn(tab === 'script')} onClick={() => setTab('script')}>✍️ 剧本创作</button>
      {canVideo && <button data-testid="stage-tab-edit" style={btn(tab === 'edit')} onClick={() => setTab('edit')}>✂️ 后期剪辑</button>}
      <button data-testid="stage-tab-clone" style={btn(tab === 'clone')} onClick={() => setTab('clone')}>🧬 爆款克隆</button>
    </div>
  );
}
