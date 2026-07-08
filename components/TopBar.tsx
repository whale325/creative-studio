'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { Session } from '@/lib/auth';
import { useI18n } from '@/lib/i18n';

export default function TopBar({ session }: { session: Session }) {
  const pathname = usePathname();
  const router = useRouter();
  const { t, lang, setLang } = useI18n();
  const [menuOpen, setMenuOpen] = useState(false);
  const [pwdOpen, setPwdOpen] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const aiRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
      if (aiRef.current && !aiRef.current.contains(e.target as Node)) setAiOpen(false);
    };
    if (menuOpen || aiOpen) document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, [menuOpen, aiOpen]);

  async function logout() {
    await fetch('/api/logout', { method: 'POST' });
    router.push('/login');
    router.refresh();
  }

  async function switchAccount() {
    await fetch('/api/logout', { method: 'POST' });
    router.push('/login?switch=1');
    router.refresh();
  }

  // Admin's primary action is review/dispatch, not upload. Put library first so
  // the leftmost nav matches role-based landing (admin → /history, user → /upload).
  const navItems = session.role === 'admin'
    ? [
        { href: '/history', labelKey: 'nav.browse', hintKey: 'nav.browseHint', Icon: LibraryIcon },
        { href: '/dispatch', labelKey: 'nav.dispatch', hintKey: 'nav.dispatchHint', Icon: RocketIcon },
        { href: '/dispatch/insights', labelKey: 'nav.insights', hintKey: 'nav.insightsHint', Icon: RadarIcon },
        { href: '/studio', labelKey: 'nav.studio', hintKey: 'nav.studioHint', Icon: ScriptIcon },
        { href: '/create', labelKey: 'nav.create', hintKey: 'nav.createHint', Icon: SparkleIcon },
        { href: '/upload', labelKey: 'nav.upload', hintKey: 'nav.uploadHint', Icon: UploadIcon },
        { href: '/monitor', labelKey: 'nav.monitor', hintKey: 'nav.monitorHint', Icon: ChartIcon },
        { href: '/skills', labelKey: 'nav.skills', hintKey: 'nav.skillsHint', Icon: PlugIcon },
      ]
    : [
        { href: '/upload', labelKey: 'nav.upload', hintKey: 'nav.uploadHint', Icon: UploadIcon },
        { href: '/history', labelKey: 'nav.browse', hintKey: 'nav.browseHint', Icon: LibraryIcon },
        { href: '/dispatch', labelKey: 'nav.dispatch', hintKey: 'nav.dispatchHint', Icon: RocketIcon },
        // v2026-05-28 · /studio 对 user role 开放 — 所有用户都能进剧本工作台
        { href: '/studio', labelKey: 'nav.studio', hintKey: 'nav.studioHint', Icon: ScriptIcon },
        { href: '/create', labelKey: 'nav.create', hintKey: 'nav.createHint', Icon: SparkleIcon },
        { href: '/monitor', labelKey: 'nav.monitor', hintKey: 'nav.monitorHint', Icon: ChartIcon },
      ];

  return (
    <header className="sticky top-0 z-20 border-b border-hairline glass">
      <div className="max-w-[1600px] mx-auto px-6 py-3 flex items-center justify-between gap-4">
        {/* Brand — role-aware landing: admin → library (review queue), users → upload (primary action) */}
        <Link href={session.role === 'admin' ? '/history' : '/upload'} className="flex items-center gap-3 flex-shrink-0">
          <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-accent to-accent-soft flex items-center justify-center card-shadow">
            <svg className="w-5 h-5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5}
                d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
            </svg>
          </div>
          <div className="hidden sm:block">
            <div className="text-base font-semibold text-ink leading-tight">{t('brand')}</div>
          </div>
        </Link>

        {/* Main nav — compact pill buttons, no line-wrap (whitespace-nowrap keeps
            Chinese labels horizontal even when squeezed). max-w removed so the
            nav can expand naturally; flex-shrink-0 on each pill prevents shrinkage. */}
        <nav className="flex items-center gap-1.5 flex-1 justify-center min-w-0">
          {navItems.map(item => {
            const Icon = item.Icon;
            // Longest-prefix match — so on `/dispatch/insights`, only the
            // insights pill lights up, not /dispatch too.
            const candidates = navItems.filter(n => pathname === n.href || pathname.startsWith(n.href + '/'));
            const bestHref = candidates.reduce((best, n) => n.href.length > best.length ? n.href : best, '');
            const active = item.href === bestHref;
            return (
              <Link
                key={item.href}
                href={item.href}
                title={t(item.hintKey)}
                className={`group flex items-center gap-2 px-3.5 py-2 rounded-lg text-sm font-medium whitespace-nowrap flex-shrink-0 transition-all ${
                  active
                    ? 'bg-accent text-white shadow-sm shadow-accent/20'
                    : 'text-ink-muted hover:bg-surface-3 hover:text-ink'
                }`}
              >
                <Icon className={`w-4 h-4 ${active ? 'text-white' : 'text-ink-subtle group-hover:text-ink-muted'}`} />
                <span>{t(item.labelKey)}</span>
              </Link>
            );
          })}

          {/* AI Assistant dropdown — admin only. Universal entry to /monitor/ask + /dispatch/ask.
              Gradient bg makes this visually distinct from regular nav, signaling
              "AI 入口" without screaming. */}
          {session.role !== 'admin' && (
            <a
              href="/login?switch=1&from=/dispatch/ask"
              title="AI 助手仅 admin · 点击切换账号"
              className="flex items-center gap-2 px-3.5 py-2 rounded-lg text-sm font-medium whitespace-nowrap bg-surface-3 hover:bg-amber-50 text-ink-muted hover:text-amber-700 border border-hairline hover:border-amber-200 transition flex-shrink-0">
              <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" /></svg>
              <span>{t('nav.aiAssistant')}</span>
              <span className="text-[10px] opacity-70">需 admin →</span>
            </a>
          )}
          {session.role === 'admin' && (
            <div className="relative flex-shrink-0" ref={aiRef}>
              <button
                onClick={() => setAiOpen(v => !v)}
                title={t('nav.aiAssistantHint')}
                className={`group flex items-center gap-2 px-3.5 py-2 rounded-lg text-sm font-medium whitespace-nowrap transition-all ${
                  pathname.endsWith('/ask') || aiOpen
                    ? 'bg-accent text-white shadow-glow-accent'
                    : 'text-accent bg-accent/10 hover:bg-accent/20 border border-accent/30'
                }`}
              >
                <SparkleIcon className={`w-4 h-4 ${pathname.endsWith('/ask') || aiOpen ? 'text-white' : 'text-indigo-500'}`} />
                <span>{t('nav.aiAssistant')}</span>
                <svg className={`w-3 h-3 transition ${aiOpen ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeWidth={2} strokeLinecap="round" d="M19 9l-7 7-7-7" /></svg>
              </button>
              {aiOpen && (
                <div className="absolute top-full right-0 mt-2 w-72 bg-surface-1 border border-hairline rounded-xl shadow-elev2 overflow-hidden z-30 fade-in">
                  <div className="px-4 pt-3 pb-2 bg-accent/10 border-b border-hairline">
                    <div className="text-[10px] uppercase tracking-wider text-ink-tertiary font-semibold flex items-center gap-1.5">
                      <SparkleIcon className="w-3 h-3 text-indigo-400" />
                      AI 助手
                    </div>
                  </div>
                  <Link
                    href="/monitor/ask"
                    onClick={() => setAiOpen(false)}
                    className="flex items-start gap-3 px-4 py-3 hover:bg-accent/10 transition border-b border-hairline group"
                  >
                    <div className="w-9 h-9 rounded-lg bg-accent/15 hairline flex items-center justify-center flex-shrink-0 group-hover:scale-105 transition">
                      <svg className="w-5 h-5 text-accent" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" d="M3 3v18h18M7 14l4-4 4 4 5-5" />
                      </svg>
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-semibold text-ink">{t('nav.aiAssistant.monitor')}</div>
                      <div className="text-[11px] text-ink-subtle mt-0.5 leading-relaxed">{t('nav.aiAssistant.monitor.hint')}</div>
                    </div>
                  </Link>
                  <Link
                    href="/dispatch/ask"
                    onClick={() => setAiOpen(false)}
                    className="flex items-start gap-3 px-4 py-3 hover:bg-accent/10 transition group"
                  >
                    <div className="w-9 h-9 rounded-lg bg-accent/15 hairline flex items-center justify-center flex-shrink-0 group-hover:scale-105 transition">
                      <svg className="w-5 h-5 text-accent" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" d="M13 10V3L4 14h7v7l9-11h-7z" />
                      </svg>
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-semibold text-ink">{t('nav.aiAssistant.dispatch')}</div>
                      <div className="text-[11px] text-ink-subtle mt-0.5 leading-relaxed">{t('nav.aiAssistant.dispatch.hint')}</div>
                    </div>
                  </Link>
                </div>
              )}
            </div>
          )}
        </nav>

        {/* Right cluster */}
        <div className="flex items-center gap-2 flex-shrink-0">
          {/* Language toggle */}
          <div className="flex bg-surface-2 rounded-md p-0.5 border border-hairline text-xs font-medium">
            <button
              onClick={() => setLang('zh')}
              className={`px-2.5 py-1 rounded transition ${lang === 'zh' ? 'bg-white text-ink shadow-sm' : 'text-ink-subtle hover:text-ink-muted'}`}
            >中</button>
            <button
              onClick={() => setLang('en')}
              className={`px-2.5 py-1 rounded transition ${lang === 'en' ? 'bg-white text-ink shadow-sm' : 'text-ink-subtle hover:text-ink-muted'}`}
            >EN</button>
          </div>

          {/* User menu */}
          <div className="relative" ref={menuRef}>
            <button
              onClick={() => setMenuOpen(v => !v)}
              className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg hover:bg-surface-3 transition"
            >
              <div className="w-8 h-8 rounded-full bg-gradient-to-br from-accent to-accent-soft flex items-center justify-center text-sm font-semibold text-white shadow-sm">
                {session.username[0]?.toUpperCase()}
              </div>
              <div className="hidden sm:flex items-center gap-1.5">
                <span className="text-sm text-ink-muted font-medium">{session.username}</span>
                {session.role === 'admin' && (
                  <span className="text-[10px] px-1.5 py-0.5 bg-amber-100 text-amber-700 border border-amber-200 rounded font-semibold">{t('badge.admin')}</span>
                )}
              </div>
              <svg className={`w-3 h-3 text-ink-tertiary transition ${menuOpen ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeWidth={2} strokeLinecap="round" d="M19 9l-7 7-7-7" /></svg>
            </button>

            {menuOpen && (
              <div className="absolute right-0 mt-2 w-56 bg-surface-1 border border-hairline rounded-xl shadow-elev2 overflow-hidden z-30">
                <div className="px-4 py-3 bg-surface-2 border-b border-hairline">
                  <div className="text-[11px] uppercase tracking-wider text-ink-tertiary font-semibold">{t('nav.myAccount')}</div>
                  <div className="text-sm font-semibold text-ink mt-1 flex items-center gap-2">
                    {session.username}
                    {session.role === 'admin' && (
                      <span className="text-[10px] px-1.5 py-0.5 bg-amber-100 text-amber-700 border border-amber-200 rounded font-semibold">{t('badge.admin')}</span>
                    )}
                  </div>
                </div>
                <div className="py-1">
                  <button
                    onClick={() => { setMenuOpen(false); setPwdOpen(true); }}
                    className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-ink-muted hover:bg-accent/10 hover:text-accent transition text-left"
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" d="M15 7a2 2 0 012 2m4 0a6 6 0 01-7.743 5.743L11 17H9v2H7v2H4a1 1 0 01-1-1v-2.586a1 1 0 01.293-.707l5.964-5.964A6 6 0 1121 9z" /></svg>
                    {t('nav.changePassword')}
                  </button>
                  <button
                    onClick={() => { setMenuOpen(false); switchAccount(); }}
                    className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-ink-muted hover:bg-accent/10 hover:text-accent transition text-left"
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" d="M8 7h12m0 0l-4-4m4 4l-4 4m-4 6H4m0 0l4 4m-4-4l4-4" /></svg>
                    {t('nav.switchAccount')}
                  </button>
                  <Link
                    href="/history?trash=1"
                    onClick={() => setMenuOpen(false)}
                    className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-ink-muted hover:bg-accent/10 hover:text-accent transition text-left"
                    title="软删除的素材都在这里，可以恢复"
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6M1 7h22M9 7V4a2 2 0 012-2h2a2 2 0 012 2v3" /></svg>
                    🗑 回收站
                  </Link>
                  <button
                    onClick={() => { setMenuOpen(false); logout(); }}
                    className="w-full flex items-center gap-3 px-4 py-2.5 text-sm text-ink-muted hover:bg-red-50 hover:text-red-600 transition text-left"
                  >
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" /></svg>
                    {t('nav.logout')}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
      {pwdOpen && (
        <PasswordModal username={session.username} onClose={() => setPwdOpen(false)} />
      )}
    </header>
  );
}

function PasswordModal({ username, onClose }: { username: string; onClose: () => void }) {
  const { t } = useI18n();
  const [oldPwd, setOldPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    if (newPwd !== confirm) {
      setMsg({ ok: false, text: t('pwd.mismatch') });
      return;
    }
    if (newPwd.length < 4) {
      setMsg({ ok: false, text: t('pwd.tooShort') });
      return;
    }
    setBusy(true);
    try {
      const r = await fetch('/api/account/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ old_password: oldPwd, new_password: newPwd }),
      });
      const d = await r.json().catch(() => ({} as any));
      if (!r.ok) {
        setMsg({ ok: false, text: d?.error || `HTTP ${r.status}` });
      } else {
        setMsg({ ok: true, text: t('pwd.success') });
        setTimeout(onClose, 1500);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/30 backdrop-blur-md" onClick={onClose}>
      <form
        onClick={(e) => e.stopPropagation()}
        onSubmit={submit}
        className="bg-surface-1 rounded-2xl p-6 w-full max-w-sm card-shadow-lg space-y-3 mx-4"
      >
        <div className="flex items-center justify-between mb-1">
          <h2 className="text-base font-semibold text-ink">{t('pwd.title')}</h2>
          <button type="button" onClick={onClose} className="text-ink-tertiary hover:text-ink-muted text-xl leading-none">×</button>
        </div>
        <div className="text-[11px] text-ink-subtle mb-2">{t('pwd.subtitle', username)}</div>
        <input
          type="password" autoComplete="current-password"
          value={oldPwd} onChange={(e) => setOldPwd(e.target.value)}
          placeholder={t('pwd.oldPlaceholder')}
          className="w-full px-3 py-2 bg-surface-2 border border-hairline rounded text-sm focus:outline-none focus-ring"
          autoFocus
        />
        <input
          type="password" autoComplete="new-password"
          value={newPwd} onChange={(e) => setNewPwd(e.target.value)}
          placeholder={t('pwd.newPlaceholder')}
          className="w-full px-3 py-2 bg-surface-2 border border-hairline rounded text-sm focus:outline-none focus-ring"
        />
        <input
          type="password" autoComplete="new-password"
          value={confirm} onChange={(e) => setConfirm(e.target.value)}
          placeholder={t('pwd.confirmPlaceholder')}
          className="w-full px-3 py-2 bg-surface-2 border border-hairline rounded text-sm focus:outline-none focus-ring"
        />
        {msg && (
          <div className={`text-xs px-2 py-1.5 rounded ${msg.ok ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-red-50 text-red-700 border border-red-200'}`}>
            {msg.ok ? '✓ ' : '⚠ '}{msg.text}
          </div>
        )}
        <div className="flex items-center gap-2 pt-1">
          <button type="button" onClick={onClose} className="px-3 py-2 text-sm text-ink-muted hover:bg-surface-3 rounded transition">{t('pwd.cancel')}</button>
          <button type="submit" disabled={busy} className="ml-auto px-4 py-2 text-sm bg-accent hover:bg-accent-hover disabled:bg-surface-3 disabled:text-ink-tertiary text-white rounded font-medium transition card-shadow">
            {busy ? '⏳…' : t('pwd.submit')}
          </button>
        </div>
      </form>
    </div>
  );
}

function UploadIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"
        d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
    </svg>
  );
}

function LibraryIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"
        d="M4 6h16M4 12h16M4 18h7M14 18l3 3 5-5" />
    </svg>
  );
}

function RocketIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"
        d="M13 10V3L4 14h7v7l9-11h-7z" />
    </svg>
  );
}

function ScriptIcon({ className }: { className?: string }) {
  // 剧本工作台 — clapperboard + spark, content-creation flavored
  return (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"
        d="M3 8h18M3 8l1.5-3.5h15L21 8M3 8v11a1 1 0 001 1h16a1 1 0 001-1V8M8 4.5L7 8m5-3.5L11 8m5-3.5L15 8" />
    </svg>
  );
}

function RadarIcon({ className }: { className?: string }) {
  // 📊-flavored insights icon: chart + magnifier(decision terminal)
  return (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"
        d="M9 19V13M13 19V9M17 19V5M5 19h16M5 19V5" />
    </svg>
  );
}

function ChartIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"
        d="M3 3v18h18M7 14l4-4 4 4 5-5" />
    </svg>
  );
}

function PlugIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeWidth={2} strokeLinecap="round" strokeLinejoin="round"
        d="M9 7V3M15 7V3M9 21h6M5 11h14a1 1 0 011 1v3a5 5 0 01-5 5h-6a5 5 0 01-5-5v-3a1 1 0 011-1z" />
    </svg>
  );
}

function SparkleIcon({ className }: { className?: string }) {
  return (
    <svg className={className} fill="currentColor" viewBox="0 0 24 24">
      <path d="M12 0l2.4 7.2L21.6 9.6 14.4 12l-2.4 7.2L9.6 12 2.4 9.6 9.6 7.2 12 0z" opacity=".9" />
      <path d="M19 13l1 3 3 1-3 1-1 3-1-3-3-1 3-1 1-3z" opacity=".7" />
      <path d="M5 16l.7 2.1 2.1.7-2.1.7L5 21.6 4.3 19.5 2.2 18.8l2.1-.7L5 16z" opacity=".5" />
    </svg>
  );
}

