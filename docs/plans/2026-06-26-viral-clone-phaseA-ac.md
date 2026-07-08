# 爆款克隆 Phase A · 验收标准 (AC)

**Created:** 2026-06-26
**App:** apps/creative-studio(对外 AWS 部署)
**阶段:** Phase A(数据走 mock fixture,Phase B 接真后端 skill)
**Spec:** apps/agentic_asset/docs/plans/2026-06-26-viral-clone-step3-design.md(设计真源)

## 需求列表
- [ ] R1 爆款克隆作为 creative-studio StudioShell 第四个 tab,**admin-only**(外部匿名用户看不到 mock)
- [ ] R2 5 步流程(投喂/拆解/蓝图/角色/出片)可走通,可跨步跳转
- [ ] R3 第 3 步三轨时间轴(原片/克隆/角色)上下对齐,克隆轨块 = 生成单元(非原始镜头)
- [ ] R4 单元编辑器:选中单元编辑视觉/场景 + 口播文案;VO 超时实时预警
- [ ] R5 删单元 / AI 加镜 实时重算时间轴 + 成本 + 复刻度
- [ ] R6 角色映射:换替换源、锁/不锁切换、配角漂移预警
- [ ] R7 复刻度 gauge 4 维,花钱前(第 3 步)即可见
- [ ] R8 数据走 mock(loadCloneRun fixture);Phase B 接缝(clone/run 路由 + adapter)就位

## 验收标准(可观测、可点验证)
- [ ] A1 非 admin 用户在 create studio **看不到**「🧬 爆款克隆」tab(StageSwitch isAdmin gate)
- [ ] A2 admin 点 tab → 进入 5 步流程,默认 step1;切「视频/图片」按钮回创作 tab
- [ ] A3 第 3 步点克隆单元 A/B/C/D → 左侧切单元编辑器,对应原片块对齐高亮(hl)
- [ ] A4 单元 A 的 VO 框输入超长 → 标尺变红「会吞字」+ 复刻度·文案维下降;点「缩文案」→ 转绿回升
- [ ] A5 删单元 → 时间轴重排 + 底部「已删 beat ✕」+ ¥与复刻度重算 + 结构维扣分
- [ ] A6 单元 B(女1+男2 同框)显示 ⚠ 配角漂移;点「把男2也锁脸」→ 角色维 67→90
- [ ] A7 第 4 步角色映射:改替换源 / 锁切换即时生效;选「保留原片脸」→ 自动不锁
- [ ] A8 复刻度 gauge 第 3 步即点亮(非「—」);点开展开 4 维分解(结构/节奏/角色/文案)
- [ ] A9 第 5 步 DRY-RUN → 验 2 镜(出现 82 / 75 黄卡 + 重试)→ 放量 → 右栏落「克隆资产包」
- [ ] A10 编辑 textarea(场景/VO)时**不失焦、状态不丢**
- [ ] A11 harness:tsc ✓ / vitest(clone-fidelity 16 + 既有共 60)✓ / next build ✓
- [ ] A12 mock 不对外:`/api/create/clone/run` 带 getSession 鉴权;tab admin-gated;无路径让外部匿名用户进到 mock 流程

## 当前进度
- 2026-06-26: 从 step3-design.md 提取 AC;A11 已自动验证通过(tsc/vitest60/build 全绿);A12 代码层已实现(admin gate + getSession)。A1-A10 待 UI 烟雾测试 + 人工验收。
