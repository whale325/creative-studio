'use client';

import { Suspense, useState } from 'react';
import { useRouter } from 'next/navigation';

function LoginInner() {
  const router = useRouter();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function submit(e?: React.FormEvent) {
    e?.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({} as any));
        setError(j.error || '登录失败');
        return;
      }
      router.push('/');
      router.refresh();
    } finally {
      setLoading(false);
    }
  }

  return (
    <main style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
      <form onSubmit={submit} style={{ width: 360, background: '#fff', borderRadius: 18, padding: 30, boxShadow: '0 8px 32px rgba(13,37,61,.1)', border: '1px solid #ebecef' }}>
        <div style={{ textAlign: 'center', marginBottom: 22 }}>
          <div style={{ width: 46, height: 46, borderRadius: 12, background: 'linear-gradient(135deg,#5b8cff,#7c6df2)', margin: '0 auto 14px', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', fontWeight: 800 }}>创</div>
          <h1 style={{ fontSize: 19, fontWeight: 700, margin: 0 }}>登录创作工坊</h1>
          <p style={{ fontSize: 13, color: '#86888f', marginTop: 6 }}>账号与素材库互通</p>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <input value={username} onChange={(e) => setUsername(e.target.value)} placeholder="用户名" autoFocus
            style={{ padding: '10px 14px', border: '1.5px solid #dcdee3', borderRadius: 10, fontSize: 14 }} />
          <input value={password} onChange={(e) => setPassword(e.target.value)} type="password" placeholder="密码"
            style={{ padding: '10px 14px', border: '1.5px solid #dcdee3', borderRadius: 10, fontSize: 14 }} />
          {error && <div style={{ fontSize: 12, color: '#ea2261', padding: '0 2px' }}>{error}</div>}
          <button type="submit" disabled={loading}
            style={{ padding: 11, background: '#533afd', color: '#fff', border: 'none', borderRadius: 10, fontSize: 14, fontWeight: 700, cursor: 'pointer', opacity: loading ? 0.6 : 1 }}>
            {loading ? '登录中…' : '登录'}
          </button>
        </div>
      </form>
    </main>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<main style={{ minHeight: '100vh' }} />}>
      <LoginInner />
    </Suspense>
  );
}
