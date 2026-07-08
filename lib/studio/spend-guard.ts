// lib/studio/spend-guard.ts — 共享成本闸:限流 + 全局日预算。
//
// 红蓝对抗 2026-06-29 F3:checkGlobalBudget + 限流原本只装在单发 generate,batch / clone
// baseline / clone render(generate=true)全部绕过 → 可无限烧 icloudsky/seedance token(key 曾被耗尽)。
// 本模块把"限流 + 全局预算"收口成单一函数,所有真烧钱的入口共用,杜绝旁路。
import { check } from '@/lib/rate-limit';
import { checkGlobalBudget } from '@/lib/budget';

export interface SpendGuardOpts {
  rlKey: string;            // 限流键(通常含 username)
  rlLimit: number;          // 窗口内允许次数
  rlWindowMs: number;       // 窗口长度
  exemptBudget?: boolean;   // 是否豁免全局日预算(如 clone 路径的 admin);限流始终生效
}

export interface SpendDenied { status: number; error: string; extra?: Record<string, unknown> }

/**
 * 成本闸:① 限流(始终)② 全局日预算(exemptBudget 时跳过)。
 * 通过 → null;拒绝 → SpendDenied(由调用方包成各自的响应体)。
 * 预算查询失败(mongo 隧道抖动)按 fail-open 处理,不阻塞合法生成。
 */
export async function spendGuard(opts: SpendGuardOpts): Promise<SpendDenied | null> {
  const rl = check(opts.rlKey, opts.rlLimit, opts.rlWindowMs);
  if (!rl.allowed) {
    return { status: 429, error: '请求过于频繁,稍后再试', extra: { retry_after_ms: rl.retryAfterMs } };
  }
  if (!opts.exemptBudget) {
    const budget = await checkGlobalBudget().catch(() => ({ ok: true, used: 0, cap: 0 }));
    if (!budget.ok) {
      return { status: 429, error: '今日生成额度已用完,请明天再来', extra: { used: budget.used, cap: budget.cap } };
    }
  }
  return null;
}
