# 二次剪辑全功能测试日志

日期：2026-07-12

## 测试素材

- 主视频：`/Users/kv/Desktop/视频/b02.mp4`
- 附件视频：`/Users/kv/Desktop/视频/s01.mp4`
- CTA 落地页：`/Users/kv/Desktop/2026-07-07_213422_210.mp4`

## 测试入口

- 页面：`http://localhost:3002/?tab=edit`
- 引擎：`http://127.0.0.1:8000`
- 证据目录：`/tmp/creative-second-edit-full-20260712`

## 执行结果

整体结果：通过。

最终产物：

- `/Users/kv/Desktop/project/creative-studio/public/uploads/video_agent_d3657604543d4e8f98613f1d405b8c7a.mp4`
- 任务 ID：`d3657604543d4e8f98613f1d405b8c7a`
- 页面/API 结果：`/tmp/creative-second-edit-full-20260712/result.json`
- 最终任务状态：`/tmp/creative-second-edit-full-20260712/06-second-edit-status.json`

## 覆盖动作

| 动作 | 结果 | 证据 |
| --- | --- | --- |
| 打开后期剪辑页面 | 通过 | `result.json` |
| 上传主视频、附件视频、CTA 落地页 | 通过 | `02-uploaded-materials.png` |
| 打开二次剪辑轨道 | 通过 | `03-timeline-open.png` |
| 素材库显示当前成片、b02、s01、CTA | 通过 | `result.json` assetTexts |
| 轨道启停 | 通过 | `result.json` |
| 字幕开始/结束时间修改 | 通过 | steps 中 `caption_windows=[2-4,4-9]` |
| 字幕位置修改为 center | 通过 | steps 中 `position=center`，6s 抽帧可见 |
| 剪开片段 | 通过 | clip 数 `1 -> 2` |
| 复制片段 | 通过 | clip 数 `2 -> 3` |
| 删除片段 | 通过 | clip 数 `3 -> 2` |
| 单片段停用/启用 | 通过 | `result.json` |
| 附件视频拖入 V3 生成 PIP | 通过 | steps 中 `pip_overlay` |
| PIP 属性修改 | 通过 | `start=5,end=11,position=top_right,width_ratio=0.33` |
| CTA 视频拖入 CTA 轨道 | 通过 | steps 中 `cta_overlay` |
| 新增片段下拉五类动作 | 通过 | `control-surface-result.json`，clip 数 `4 -> 9` |
| 时间线缩放滑杆 | 通过 | `control-surface-result.json`，值改为 `80` |
| 片段右侧拉伸手柄 | 通过 | `control-surface-result.json`，触发 resize 后时间线 DOM 发生更新 |
| 播放按钮 | 通过 | `play-button-result.json` |
| 保存并启动二次剪辑 | 通过 | job id `d3657604543d4e8f98613f1d405b8c7a` |
| video_agent 完成渲染 | 通过 | `status=completed` |
| timeline 元数据保留 | 通过 | `edit_operation.timeline.clips` 和 `generated_steps` 存在 |

## 产物检查

`ffprobe` 结果：

- 视频：H.264，`720x1280`
- 时长：约 `16.08s`
- 音频：AAC 双声道，原音轨保留

关键帧：

- `1s`：`/tmp/creative-second-edit-full-20260712/frames/frame-1s.jpg`
- `6s`：`/tmp/creative-second-edit-full-20260712/frames/frame-6s.jpg`
- `14.5s`：`/tmp/creative-second-edit-full-20260712/frames/frame-14_5s.jpg`
- 控件面补测：`/tmp/creative-second-edit-full-20260712/control-surface-result.json`
- 播放按钮补测：`/tmp/creative-second-edit-full-20260712/play-button-result.json`
- 控件面截图：`/tmp/creative-second-edit-full-20260712/08-control-surface-check.png`
- 播放按钮截图：`/tmp/creative-second-edit-full-20260712/09-play-button-check.png`

视觉确认：

- `6s`：字幕居中显示；附件视频 `s01.mp4` 作为 PIP 出现在右上角。
- `14.5s`：CTA 落地页素材显示在右下区域；字幕和 PIP 已结束。

## 发现的问题

本轮测试发现并修复 1 个阻断性问题。

### BUG-001：CTA 尾段追加/替换启动失败

- 入口：二次剪辑轨道中新增 `CTA 尾段`，选择 `/Users/kv/Desktop/2026-07-07_213422_210.mp4`，保存并启动剪辑。
- 初始结果：失败。
- 报错：`module 'cta_overlay' failed validation: ffprobe not found on PATH`
- 原因：`cat_overlay/replace.py` 的可用性检查只使用 `shutil.which("ffprobe")`，但本地 video_agent 使用的是 `FFPROBE_BIN` 环境变量指向的 bundled ffprobe。
- 修复：`cat_overlay/replace.py` 支持 `FFMPEG_BIN` / `FFPROBE_BIN` 环境变量，并在校验时使用解析后的命令路径。
- 复测结果：通过。
- 复测任务：`8c33d50e33fc400f90f21b1428a758dd`
- 复测产物：`/Users/kv/Desktop/project/creative-studio/public/uploads/video_agent_8c33d50e33fc400f90f21b1428a758dd.mp4`
- 复测状态：`/tmp/creative-second-edit-full-20260712/11-cta-tail-fix-status.json`
- 产物检查：输出时长 `18.12s`，视频 `720x1280`，AAC 双声道音频存在。
- 尾段抽帧：`/tmp/creative-second-edit-full-20260712/frames/cta-tail-16_5s.jpg`，16.5s 画面为 CTA 落地页。

测试过程中有两个自动化脚本选择器问题，已在测试脚本层规避：

- 页面中 toolbar 和 inspector 都有“删除”按钮，自动化需要限定 toolbar 范围。
- 删除复制片段后选中态为空，测试单片段启停前需要重新选中一个片段。

这两个问题不影响用户实际操作，但如果后续要固化成 E2E 测试，建议给 toolbar 按钮补充稳定的 `data-testid`。
