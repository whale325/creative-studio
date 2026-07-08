# viral-clone-impl · 验收标准 (AC)

**来源:** `docs/specs/viral-clone-impl-spec.md`(2026-06-27 自动提取)

## 需求列表
- [ ] R1 前端按 baseline-first 5 步重建 CloneStudio(替换 Phase A 4 步版),集成在 StudioShell 的 admin-gated `clone` tab
- [ ] R2 第 3 步「蓝图」只读(原片 scene/vo 只读 + 角色识别只读 + 时间轴),不可编辑内容
- [ ] R3 第 4 步「复刻基线」:选 1–2 代表单元 → 调 skill 生成忠实复刻 + fidelity → 复刻度 vs 原片 + 达标 gate
- [ ] R4 第 5 步「替换变种」在基线达标前锁死;达标后开放完整富编辑器(场景/文案/删/加长/弱化/AI补镜 + 选脸接资产库 + 品牌)
- [ ] R5 后端 4 个 API 路由 subprocess 调 `viral-shot-breakdown/run`,admin-only,默认 dry-run
- [ ] R6 adapter 把 blueprint.json + gen_plan.json + character_bible.json 映射成前端 CloneRun
- [ ] R7 选脸结果(realperson/asset 的 url/asset_id)透传后端作 reference_image/asset_id 锁脸

## 验收标准(可观测、可验证)
- [ ] A1 非 admin 看不到 clone tab;clone API 路由非 admin 返回 403
- [ ] A2 5 步可走通;第 5 步在 `basePassed=false` 时步骤条锁死 + `go(5)` 被拦
- [ ] A3 第 3 步内容区只读(无 textarea 可编辑 scene/vo)
- [ ] A4 第 4 步生成基线后出复刻度分 + 达标/不达标判决;达标才解锁第 5 步
- [ ] A5 改代表单元 / 删单元 → basePassed 重置 → 第 5 步锁回(闸门不可绕过)
- [ ] A6 第 5 步点不同单元 → 角色卡数量/主配动态变(本单元视角);选脸选择重渲染不丢
- [ ] A7 adapter 对「真实形状的样本 skill JSON」单测:units/chars/origBeats 映射正确、无遗漏/越界(vitest 绿)
- [ ] A8 clone API 路由:无 session→401、非 admin→403、admin→正常;生成类默认 dry-run(无 --generate 不真花钱)
- [ ] A9 重走彻底还原(被删/AI补镜单元恢复);删单元不崩溃(无悬空引用)
- [ ] A10 harness:tsc + vitest(adapter+fidelity 单测) + next build 全绿
- [ ] A11 live skill 端到端(probe→…→gen_plan→generate→fidelity 真跑):在有 gateway key 的环境(EC2)验证 —— **本地因 key 失效标注为"待 EC2 验证",不阻塞本工作流其余 AC**

## 当前进度
- 2026-06-27: 从 spec 自动提取 AC。A11 为已知环境受限项(本地 key 失效)。
