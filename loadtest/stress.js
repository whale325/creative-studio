// create.vibix 压测脚本 — 分享网址给别人之前先跑这个，拿到红/绿稳定性结论。
//
// 用法：
//   k6 run apps/creative-studio/loadtest/stress.js                       # 默认打 create.vibix.ai(经 Cloudflare,真实用户路径)
//   BASE_URL=http://18.119.240.110 k6 run apps/creative-studio/loadtest/stress.js   # 直打 EC2(绕开 CF,看 app 裸能力)
//   VUS=100 DURATION=2m k6 run apps/creative-studio/loadtest/stress.js   # 自定义并发/时长
//
// ⚠️ 安全：本脚本只压"便宜"路径——首页、登录、列任务、列素材(mongo 只读)。
//    绝不触发 POST /api/create/generate（每次真烧 icloudsky 钱 + 占满单网关）。
//    生成管线的稳定性靠服务端 reconciler 兜底(见 lib/studio/reconcile.ts)，不靠这里压。
//
// 阈值(thresholds)即"绿灯标准"：跑完 k6 退出码 0 = 达标可分享；非 0 = 红灯别分享。

import http from 'k6/http';
import { check, sleep, group } from 'k6';
import { Rate } from 'k6/metrics';

const BASE = __ENV.BASE_URL || 'https://create.vibix.ai';
const USER = __ENV.PUA_USER || 'admin';
const PASS = __ENV.PUA_PASS || 'admin-012';
const PEAK = parseInt(__ENV.VUS || '50', 10);

const authFail = new Rate('auth_failures');

export const options = {
  scenarios: {
    browse: {
      executor: 'ramping-vus',
      startVUs: 0,
      stages: [
        { duration: __ENV.RAMP || '20s', target: PEAK },   // 爬坡
        { duration: __ENV.HOLD || '40s', target: PEAK },   // 保压(找稳态)
        { duration: '10s', target: 0 },                    // 降压
      ],
      gracefulRampDown: '10s',
    },
  },
  thresholds: {
    // 绿灯标准：95% 请求 < 2s，失败率 < 1%，认证失败 < 1%
    http_req_duration: ['p(95)<2000'],
    http_req_failed: ['rate<0.01'],
    auth_failures: ['rate<0.01'],
  },
};

// 登录一次，全程复用 cookie（模拟一个已登录用户在站内浏览）
export function setup() {
  const res = http.post(`${BASE}/api/login`, JSON.stringify({ username: USER, password: PASS }), {
    headers: { 'Content-Type': 'application/json' },
  });
  check(res, { 'login 200': (r) => r.status === 200 });
  // k6 自动管理 cookie jar；这里把 token 取出来显式带上，跨 VU 共享同一会话
  const token = (res.cookies.token && res.cookies.token[0] && res.cookies.token[0].value) || '';
  return { token };
}

export default function (data) {
  const jar = { headers: { Cookie: `token=${data.token}` } };

  group('cheap-paths', () => {
    // 1) 首页(中间件 + jwt verify)
    const home = http.get(`${BASE}/`, { redirects: 0 });
    check(home, { 'home ok': (r) => r.status === 200 || r.status === 307 });

    // 2) 列生成任务(authed, mongo 只读)
    const tasks = http.get(`${BASE}/api/create/generate`, jar);
    check(tasks, { 'tasks 200': (r) => r.status === 200 }) || authFail.add(1);

    // 3) 列素材(authed, mongo 只读)
    const assets = http.get(`${BASE}/api/create/assets`, jar);
    check(assets, { 'assets 200': (r) => r.status === 200 }) || authFail.add(1);
  });

  sleep(Math.random() * 1.5 + 0.5); // 0.5~2s think-time，模拟真人节奏
}

export function handleSummary(data) {
  const p95 = data.metrics.http_req_duration.values['p(95)'].toFixed(0);
  const fail = (data.metrics.http_req_failed.values.rate * 100).toFixed(2);
  const rps = data.metrics.http_reqs.values.rate.toFixed(1);
  const verdict = (data.metrics.http_req_duration.values['p(95)'] < 2000 &&
                   data.metrics.http_req_failed.values.rate < 0.01) ? '🟢 GREEN — 可分享' : '🔴 RED — 别分享';
  return {
    stdout: `\n┌─ create.vibix 压测结论 ──────────────────\n` +
            `│ 目标   : ${BASE}\n` +
            `│ 峰值VU : ${PEAK}\n` +
            `│ RPS    : ${rps}\n` +
            `│ p95    : ${p95} ms\n` +
            `│ 失败率 : ${fail} %\n` +
            `│ 判定   : ${verdict}\n` +
            `└──────────────────────────────────────────\n`,
  };
}
