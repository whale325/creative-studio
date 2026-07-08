# 技术 Plan: 字幕模块 8 样式

**日期**: 2026-06-03
**对应 Spec**: docs/specs/subtitle-8-styles.md
**对应 AC**: x-dev-workspace/ac/subtitle-8-styles.md

> 本 plan 记录 8 样式的技术实现方案（已落地于 commit 4865ece），并定义 x-dev-team 后续步骤（核对/审查/测试/发版）的执行口径。

## 1. 实现架构

### 1.1 文件清单
| 文件 | 职责 |
|------|------|
| `remotion-composer/src/caption/presets.ts` | 三轴类型 + 8 预设映射表 + `resolvePreset()` |
| `remotion-composer/src/caption/CaptionOverlay.tsx` | 参数化渲染器：buildPages + WordSpan + `paintFor()` |
| `remotion-composer/src/CaptionComposition.tsx` | 宿主：视频层 + 字幕层，透传 style |
| `modules/post/subtitle/config.py` | `SUPPORTED_STYLES`(8) / `LIVE_STYLES` / `SubtitleConfig` |
| `modules/post/subtitle/props.py` | 逐词+样式→Remotion props（纯函数） |
| `modules/post/subtitle/render.py` | `npx remotion render` 驱动 |
| `modules/post/subtitle/module.py` | `SubtitleModule(ModuleBase)` 编排 |

### 1.2 三轴 → 渲染映射（`paintFor` + WordSpan）
- **Reveal**：WordSpan 控制 opacity（word_by_word/typewriter 隐藏未来词）与 content（typewriter 按 progress slice 字符）；karaoke_fill 在 paintFor 用两色 linear-gradient 填充当前词。
- **Emphasis**：WordSpan 控制 transform（pop 用 spring scale）与 fontWeight；highlight 在 paintFor 对当前词改色。
- **Decoration**：paintFor 输出 color/backgroundImage/WebkitTextStroke/textShadow（solid/outline_shadow/gradient/neon_glow）。

## 2. 实现步骤（已执行，Step 6 核对用）
1. ✅ presets.ts：定义 3 轴类型 + 8 预设 + resolvePreset
2. ✅ CaptionOverlay.tsx：buildPages / WordSpan / paintFor / Cursor，参数化覆盖任意组合
3. ✅ CaptionComposition.tsx：导入新渲染器，透传 style
4. ✅ config.py：LIVE_STYLES = SUPPORTED_STYLES（8 全开）
5. ✅ 测试：双注册表一致性 + validate 接受 8 预设

## 3. 测试策略（Step 9-11 执行口径）
- **单测（Step 9）**：pytest 全量（≥40），含 parity（Python 名==TS keys）、props 转换、module 编排（注入假 whisper/remotion）。
- **客观代理（Step 7/9）**：grep 渲染器源码断言各样式关键 CSS 机制存在（AC1'/4'/5'/6'/7'/8'）。
- **E2E（Step 10）**：对 8 样式各跑一次 `apps.run_subtitle`（真实 whisper + Remotion 渲染），ffprobe 校验 h264/尺寸/帧数。
- **UI（Step 11）**：抽取活跃词时刻帧，目检 karaoke 填充/neon 辉光/typewriter 揭示/gradient 渐变。
- **边界（Step 7）**：空 transcript props（AC15）、未来词占位（AC13）、karaoke progress 单调（AC14）。
- **类型**：`npx tsc --noEmit` clean。

## 4. 发版（Step 12 后）
- 确认 pyproject.toml / package.json 版本号 = 0.0.1
- `git tag -a v0.0.1` + `git push --tags`

## 5. 回退口径
- 客观代理或 e2e 任一样式失败 → 修 paintFor/WordSpan/presets → 重跑该样式 e2e + 单测。
