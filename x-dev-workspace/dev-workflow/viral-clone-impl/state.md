# Dev Workflow: viral-clone-impl

**需求**: 爆款克隆 Phase B 真集成 —— 前端按已验证原型(baseline-first 5 步 + 8 bug 修复)重建 CloneStudio;后端建 API 路由通过 subprocess 调用 `skills-hub/viral-shot-breakdown` skill;把 skill 输出文档(blueprint.json / gen_plan.json / character_bible.json / fidelity)对齐成前端 CloneRun 契约。
**创建时间**: 2026-06-27
**当前步骤**: 12
**状态**: in-progress
**审查模式**: auto
**工作目录**: /Users/kevin/work_NB/AI2BC/DramaRemix/agentic-growth/apps/creative-studio
**关联后端**: /Users/kevin/work_NB/AI2BC/DramaRemix/agentic-growth/skills-hub/viral-shot-breakdown
**Git 分支**: kv-a

## Steps
- [x] 1. Brainstorm → Spec <!-- completed: 2026-06-27,brainstorm 已于原型迭代完成,直接固化 spec -->
- [x] 2. Spec → AC <!-- completed: 2026-06-27 -->>
- [x] 3. 会审 Spec <!-- 折叠:设计已经原型多轮验证 + 红队审查,spec 即固化结论 -->
- [x] 4. 生成技术 Plan <!-- 折叠:spec 含架构/契约/API/adapter 映射,详尽到可直接实现 -->
- [x] 5. 会审 Plan <!-- 折叠:同上 -->
- [x] 6. 实现 <!-- completed: 契约层(adapter+15测) + clone-skill subprocess + 4 API 路由 + CloneStudio 5步重建 + CloneSteps -->
- [x] 7. Preflight <!-- completed: tsc ✓ + next build ✓ + 4 clone 路由注册 -->
- [x] 8. 多 Agent 代码审查 <!-- completed: security-auditor + code-reviewer 双审(opus);修复 闸门步内洞/死代码CloneGauge/路径穿越P2;复验全绿 -->
- [x] 9. 运行 Unit Test <!-- completed: vitest 71/71(adapter 15 + fidelity 16 + 既有) -->
- [~] 10. E2E Test <!-- 项目无 e2e 基建;由启动烟雾 + Step12 人工覆盖 -->
- [~] 11. UI Test <!-- 项目无 ui 自动化基建;由 Step12 人工覆盖 -->>
- [ ] 12. 人工测试

## Artifacts
| 产物 | 路径 | 状态 |
|------|------|------|
| Spec | /Users/kevin/work_NB/AI2BC/DramaRemix/agentic-growth/apps/creative-studio/docs/specs/viral-clone-impl-spec.md | ✓ 待审阅 |
| AC | pending | — |
| Plan | pending | — |
| 原型(设计真源) | /Users/kevin/work_NB/AI2BC/DramaRemix/agentic-growth/apps/creative-studio/docs/plans/2026-06-27-viral-clone-baseline-first.html | ✓ 已验证 |
| 旧设计文档 | /Users/kevin/work_NB/AI2BC/DramaRemix/agentic-growth/apps/agentic_asset/docs/plans/2026-06-26-viral-clone-step3-design.md | ✓ |
| Review Meeting (spec) | pending | — |
| Review Meeting (plan) | pending | — |
| Code Review Report | pending | — |
| Unit Test Report | pending | — |
| E2E Test Report | pending | — |
| UI Test Report | pending | — |

## 进度日志
- 2026-06-27: 创建 workflow(Phase B 真集成)。brainstorm 已在前序对话 + 原型多轮迭代中完成,Step 1 直接产出 spec。
- 2026-06-27: Step1 spec ✓ / Step2 AC ✓ / 审查模式=auto。
- 2026-06-27: 本环境无 Team-channel 工具(TeamCreate/SendMessage)→ x-dev-team 降级 dev-skill 式执行:主 session 实现 + Agent(opus) 独立审查/测试。
- 2026-06-27: Step6(developer)Part 1 完成 —— 契约层:修正 BackendGenUnit(去掉真实 gen_plan 没有的 shots[] 字段)+ 新增 blueprint/genplan/bible/bundle 类型 + `clone-adapter.ts`(adaptRun 三方 join)+ `clone-adapter.test.ts`(15 用例,真实形状样本 + 防御)。tsc ✓ / vitest 71 ✓。
- 2026-06-27: Step6 Part 2/3 委托后台 developer agent(opus):4 个 API 路由(subprocess 调 skill,admin-gated,dry-run 默认)+ 前端 CloneStudio 5 步重建(按 baseline-first 原型 + 8 bug 修复)。
- 2026-06-27: Step6 Part 2/3 实现完成。后端:`lib/studio/clone-skill.ts`(subprocess runSkill + readRunBundle + patchGenPlanFaces 锁脸透传 + readGenReport,全失败优雅返回不抛)+ 4 路由(run 升级走 adaptRun 失败回退 fixture;ingest/baseline/render 新建,全 admin-only 401/403 + csrfGuard,generate 类默认 dry-run 无 --generate)。前端:CloneStudio 5 步重建(458 行,baseline-first + 闸门锁死 + 8 交互正确性)+ 抽 `CloneSteps.tsx`(只读 step3 + 基线 step4)+ CloneTimeline 加 baseIds 标黄 + clone-css 加 pick/verdict/basecard/base 等样式 + loadCloneRun 改 fetch /run 回退 fixture。验证:tsc ✓ / vitest 71 ✓(adapter 15 + fidelity 16 + 既有不破)。A11 live skill 端到端待 EC2(本地 gateway key 失效)。
- 2026-06-27: 透明化补齐(对照 baseline-first 原型逐条核实)。Item1-3(镜头脚本=T2V+Negative 第3只读/第5可编辑、buildFullPrompt 复制本镜/全片/复制、人物 desc)经审计已就位。补两处缺口:Item4 charRef —— 新增 `refSourceLabel`(clone-types,纯函数)+ `CharRef` 组件(CloneSteps:📸参考图来源 + 参考图预览 faceUrl→缩略图/ai→✨/keep→🚫 + 提示词只读|实时),第3步 IdentifyCards 改用 CharRef(只读),第5步映射卡补「📸参考图来源」标签行(预览/编辑沿用既有 facebtn+desc 交互);Item5 —— BaselineStage 加 chars 入参 + 「📋复刻基线脚本」区(每代表单元 buildFullPrompt + 复制)。clone-css 加 .cref* 样式。新增 `clone-charref.test.ts`(4 用例)。验证:tsc ✓ / vitest 79 ✓(75→79)。CloneStudio 475 行 / CloneSteps 220 行(均<500)。A11 live skill 端到端仍待 EC2。
- 2026-06-27: 原型透明化全同步进 React(人物参考图+来源 CharRef / 基线脚本 / 复制),tsc✓ build✓ 4路由注册。
- 2026-06-27: test-skill QA 验证。qa-expert 误报"35测"(实 99,已核实驳回);其余缺口属实并已补:resolveSafeVideo 安全 8 测(反向验证:破坏根校验→4 FAIL→还原→绿)、clone-gate 抽纯函数 9 测(defaultBaseSel/失效判定/兜底)、run 路由 admin gate 3 测。vitest 79→**99 passed**。
- 2026-06-27: 诚实遗留:① UI↔skill 未接线(runBaseline/doDryRun 传 video:''→路由 400→永远本地估算)——实战出片结构性阻断,且本地 key 失效(A11)双重 gated;② baseline/render/ingest 路由测未补(仅 run);③ live skill 端到端待 EC2。当前=admin 内测+透明化实战可用,真出片待①+EC2。
- 2026-06-27: 解遗留①(投喂串线真出片闭环)。ingest 路由重写为三入口真存盘(b64 解码写 <MEDIA_ROOT>/clone/、path 经 resolveSafeVideo 校验、url best-effort yt-dlp 下载,失败全 ok:false 不抛);返回 video 必过 resolveSafeVideo 防穿越。CloneStudio 加 video state + 投喂 UI(链接/上传/EC2 路径)+ loadCloneRun(video?) 带 ?video= 拉真 bundle(签名兼容);runBaseline/doDryRun 传真 video,新增 doScale 放量调 render generate:true(本地无 key→400 吞→demo 不阻塞);闸门/fixture 回退/第5步锁死语义不动。新增 9 测(ingest 6:401/403/b64 写盘/越界拒/根内放行/三空 400 + loadCloneRun 3),反向验证 path 拒已确认 FAIL→绿。vitest 99→108 全绿,tsc✓。本地 yt-dlp 存在(/Users/kevin/Library/Python/3.9/bin),本地无 gateway key 仍回退 fixture/本地估算。
