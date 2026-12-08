# ComfyUI视觉工作流统一路由实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 将所有可由 ComfyUI 负责的视觉生成和视觉后处理统一纳入工作流注册、能力检查、自动路由和可追溯执行记录。

**Architecture:** 文本解析、文案、声音、字幕剪辑和发布继续使用现有专用服务；ComfyUI 负责图片、视频、人物、商品、背景、抠像、增强和补帧。路由器只选择已注册且通过本机节点/模型检查的工作流，不满足条件时明确阻止提交。

**Tech Stack:** Node.js、ComfyUI HTTP API、现有 Electron IPC、Vue 设置页、Node test。

**Spec:** 用户已确认“能用 ComfyUI 生成的都用 ComfyUI”。

## Global Constraints

- 不伪造工作流已安装或生成成功；必须区分节点存在、模型存在、提交成功和质量验收。
- 优先复用项目已有 H3、Wan、SDXL、Z-Image 工作流。
- 不自动下载未知插件；新增开源工作流记录许可证、来源、版本、依赖和验证结果。
- 保护用户草稿、素材、声音、模型和配置。

---

### Task 1: 工作流注册与能力契约

**Files:**
- Create: `server/comfy-workflow-registry.cjs`
- Test: `tests/comfy-workflow-registry.test.cjs`

- [x] 定义视觉类型、输入要求、模型、节点、能力限制和质量检查。
- [x] 注册 H3、Wan 2.2、SDXL、Z-Image；背景替换和视频增强仅保留能力审计入口。
- [x] 实现按内容类型和参考素材选择候选工作流。
- [ ] 测试商品、剧情、口播、图片动画和节点缺失分支。

### Task 2: ComfyUI 本机能力探测

**Files:**
- Modify: `server/comfy-h3.cjs`
- Modify: `server/buyer-environment.cjs`
- Test: `tests/comfy-workflow-registry.test.cjs`

- [ ] 读取 `/object_info`，核对节点和模型文件名。
- [ ] 将“节点存在”“模型存在”“可提交”分开返回。
- [ ] 保留现有 H3 健康检查和任务恢复行为。

### Task 3: 统一视觉路由接入

**Files:**
- Modify: `server/story-generator.cjs`
- Modify: `server/video-routing.cjs`
- Test: `tests/video-routing.test.cjs`

- [x] 生成前调用注册表选择 ComfyUI 工作流。
- [x] 记录工作流 ID、版本、模型、节点快照和选择理由。
- [ ] 云端图片/视频桥仅在用户明确选择且本地 ComfyUI 不适用时保留。

### Task 4: 设置和任务证据

**Files:**
- Modify: `src/model-center.mjs`
- Modify: `src/components/ModelManagementPanel.vue`
- Test: `tests/model-center-ui.test.cjs`

- [x] 显示当前工作流、节点状态、模型状态和质量限制。
- [x] 明确哪些步骤走 ComfyUI，哪些步骤仍由专用服务处理。

### Task 5: 本地验证与清理

- [x] 运行定向测试和完整构建。
- [ ] 使用当前 ComfyUI 做最小图片、H3 视频和 Wan 视频验证。
- [ ] 清理仅由本批生成的可再生构建临时目录，保留证据和用户数据。
- [ ] 更新本地桌面应用并记录结果。
