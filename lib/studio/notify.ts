// lib/studio/notify.ts — 把生成事件实时推到飞书(复用 ALERT_WEBHOOK)。
//
// 铁律:fire-and-forget,吞掉一切错误。通知失败绝不能影响生成本身——
// 所有调用方用 `void notifyGen(...)`,本函数内部 try/catch 全包,永不抛。
//
// 开关:设了 ALERT_WEBHOOK(或 GEN_NOTIFY_WEBHOOK)即开;GEN_NOTIFY=0 可关。

function hook(): string | undefined {
  return process.env.GEN_NOTIFY_WEBHOOK || process.env.ALERT_WEBHOOK || undefined;
}

export async function notifyGen(text: string): Promise<void> {
  try {
    const h = hook();
    if (!h || process.env.GEN_NOTIFY === '0') return;
    const body = /feishu|larksuite|lark/i.test(h)
      ? { msg_type: 'text', content: { text } }
      : { text };
    await fetch(h, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    /* never break generation on a notify failure */
  }
}

/** 截断 prompt,避免刷屏 */
export function snippet(s: string | undefined, n = 40): string {
  const t = (s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n) + '…' : t || '(无 prompt)';
}
