# 后期剪辑操作记录入口 Spec

## Clarify

- 入口范围: 只在「后期剪辑」上下文展示操作记录,优先放在右侧「编辑库」每条剪辑成片卡片上。
- 记录对象: 记录用户点击「确认剪辑」时的确认参数,而不是每次临时勾选或识别中的草稿。
- 必看字段: 源视频、确认时间、剪辑动作、可执行 steps、参考图片识别出的 action_results、缺失/不支持参数、任务状态和输出。
- 权限范围: 复用现有任务列表权限,用户只能看到自己可见的编辑任务记录。
- 失败策略: 老任务没有 `edit_operation` 时,从 `edit_steps` 兜底展示动作和参数。

## Plan

1. API/数据模型
   - `POST /api/create/edit/jobs` 接收可选 `operation`.
   - `createEditTask` 将 `operation` 规范化后写入 `kv_studio_gen_tasks.edit_operation`。
   - 保留 `edit_steps` 兼容旧逻辑。

2. 前端确认链路
   - `confirmPlan` 提交剪辑时携带确认快照: source、steps、action ids、reference image style、reference style summary。
   - 多个源视频批量确认时,每个目标写入对应 source 信息。

3. 前端查看入口
   - 右侧「编辑库」剪辑卡片增加「操作记录」按钮。
   - 详情弹窗展示确认参数、动作 chip、steps、参考图片识别卡、原始 JSON 摘要。
   - 无记录的历史任务从 `edit_steps` 生成兜底记录。

4. 验收
   - `npx tsc --noEmit --pretty false` 通过。
   - 在网页上确认「编辑库」卡片可打开操作记录。

## Tasks

- [x] 新增 spec 文档作为本需求唯一规格记录。
- [x] 扩展 `CreateEditInput` 和 `createEditTask` 的 operation 保存。
- [x] 扩展 `POST /api/create/edit/jobs` 入参透传 operation。
- [x] 扩展 `StudioApp` 任务类型、确认提交体和操作记录弹窗。
- [x] 运行 TypeScript 检查。

## Implement Notes

- `edit_operation.confirmed_at` 使用前端确认时间,后端兜底补当前时间。
- `edit_operation.actions` 优先来自 `reference_image_style.action_results[].action_id`,否则由 `steps[].module` 生成。
- `edit_operation.confirmed_params.steps` 保存用户确认时的可执行 steps。
- `edit_operation.reference_image_style` 原样保留,便于复盘识别参数和缺口。
