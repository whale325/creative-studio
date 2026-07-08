// 生成并发压测 — 回答"同时 N 个人点生成会不会互相拖死 / icloudsky 网关饱和点在哪"。
//
// 打 budget-exempt 的内部 canary 端点(每次真出一张便宜图),所以成本可控、不污染用户额度。
// ⚠️ 每个请求 = 1 次 icloudsky 出图(真烧钱)。默认硬上限 15 次 ~$0.6。别乱放大 TOTAL。
//
//   SECRET=<RECONCILE_SECRET> k6 run apps/creative-studio/loadtest/gen-stress.js
//   SECRET=xxx CONC=8 TOTAL=24 BASE_URL=http://18.119.240.110 k6 run apps/creative-studio/loadtest/gen-stress.js
//
// 看什么:gen 成功率(http_req_failed)、出片 p95(gen_p95)、并发上去后 p95 是否暴涨=网关/单实例饱和。

import http from 'k6/http';
import { check } from 'k6';
import { Trend, Rate } from 'k6/metrics';

const BASE = __ENV.BASE_URL || 'http://18.119.240.110';   // 默认裸 IP 绕 CF(避免 100s 截断长出图)
const SECRET = __ENV.SECRET || '';
const CONC = parseInt(__ENV.CONC || '5', 10);
const TOTAL = Math.min(parseInt(__ENV.TOTAL || '15', 10), 40);  // 硬上限 40,防成本失控

const genMs = new Trend('gen_ms_observed');
const genFail = new Rate('gen_failures');

export const options = {
  scenarios: {
    gen: { executor: 'shared-iterations', vus: CONC, iterations: TOTAL, maxDuration: '10m' },
  },
  thresholds: {
    http_req_failed: ['rate<0.10'],   // 生成失败率 <10% 算可接受(网关偶发)
    gen_ms_observed: ['p(95)<150000'], // 出片 p95 <150s(超了=并发饱和/网关拥塞)
  },
};

export default function () {
  if (!SECRET) { throw new Error('需要 SECRET=<RECONCILE_SECRET>'); }
  const res = http.post(`${BASE}/api/internal/canary`, null, {
    headers: { 'x-reconcile-secret': SECRET },
    timeout: '180s',
  });
  const ok = res.status === 200;
  genFail.add(!ok);
  try {
    const b = res.json();
    if (typeof b.gen_ms === 'number') genMs.add(b.gen_ms);
  } catch { /* ignore */ }
  check(res, { 'gen 200': () => ok });
}

export function handleSummary(data) {
  const p95 = (data.metrics.gen_ms_observed?.values?.['p(95)'] || 0).toFixed(0);
  const med = (data.metrics.gen_ms_observed?.values?.med || 0).toFixed(0);
  const fail = ((data.metrics.gen_failures?.values?.rate || 0) * 100).toFixed(1);
  return {
    stdout:
      `\n┌─ 生成并发压测结论 ─────────────────────\n` +
      `│ 并发 VU : ${CONC}   总请求: ${TOTAL}\n` +
      `│ 出片中位: ${med} ms\n` +
      `│ 出片 p95: ${p95} ms\n` +
      `│ 失败率  : ${fail} %\n` +
      `│ 判读   : ${p95 > 150000 || fail > 10 ? '🔴 并发下饱和/拥塞,需异步队列+限流' : '🟢 当前并发可承载'}\n` +
      `└────────────────────────────────────────\n`,
  };
}
