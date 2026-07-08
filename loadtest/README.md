# create.vibix 压测 / 稳定性验证

**分享网址给别人之前先跑 `stress.js`，绿灯再发。** 用业界标准 [k6](https://github.com/grafana/k6) + 一次性裸压用 [hey](https://github.com/rakyll/hey)。

## 跑法

```bash
brew install k6 hey   # 一次性

# 场景压测(登录→浏览→轮询 ramp，带红绿判定)
k6 run apps/creative-studio/loadtest/stress.js                      # 真实路径(经 Cloudflare)
BASE_URL=http://18.119.240.110 k6 run apps/creative-studio/loadtest/stress.js  # app 裸能力(绕 CF)
VUS=100 HOLD=2m k6 run apps/creative-studio/loadtest/stress.js      # 加压

# 单端点裸压(找击穿点)
hey -n 12000 -c 400 http://18.119.240.110/
```

绿灯标准（k6 thresholds）：p95 < 2s、失败率 < 1%。退出码 0 = 可分享。

## 基线数据（2026-06-17，t3.large 单 Next 实例）

| 路径 | 并发 | RPS | p99 | 错误 |
|---|---|---|---|---|
| `/` 经 Cloudflare | 50 | 85 | 1.2s | 0 |
| `/` 裸 IP(绕 CF) | 100 | 182 | 1.05s | 0 |
| `/` 裸 IP | 200 | 290 | 1.9s | 0 |
| `/` 裸 IP | 400 | 354 | 1.85s | **0 / 12000** |
| `/api/create/assets`(authed, mongo) | 100 | 209 | 1.85s | 0 |
| `/api/create/generate`(authed, mongo) | 100 | 260 | 1.1s | 0 |
| k6 场景(login+浏览+轮询, CF) | 50VU | 59 | p95 247ms | **0%** 🟢 |

**结论**：Web / 鉴权 / Mongo 只读层在 400 并发 / 350 RPS 下零错误、优雅降级——**"系统不稳定"不在这一层**。

## ⚠️ 唯一的不稳定源 + 为什么不在这压

视频生成(`POST /api/create/generate`)是**长同步调用**(seedance 视频常 >Cloudflare 100s 上限)+ 单 icloudsky 网关，是历史"卡住"的根因。**故意不在压测里触发它**——每次真烧钱、且会占满网关。它的稳定性靠：
- 服务端 reconciler 兜底(`lib/studio/reconcile.ts` + EC2 cron 每 2min)：客户端断/超时也能把任务收敛到终态，不再无限"生成中"。
- 回归网 `lib/studio/reconcile.test.ts`(14 用例，真实内存 mongo)锁死全部中断失败模式。

要压生成并发，得先把生成改成异步(提交→轮询)解耦 CF，再单独设计带成本上限的生成压测——不要直接 `hey` 打它。
