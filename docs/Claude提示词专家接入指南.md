# Claude 提示词专家接入指南

## 概述

Claude 提示词专家是一个自动化的提示词质量审查和优化系统，使用 Claude 模型审查生产流程中各个阶段（文案改写、分镜设计、图片生成、视频生成、配音等）的提示词，识别质量风险并提供优化建议。

## 核心功能

### 1. 自动审查

- **结构完整性检查**：验证阶段要求的章节是否完整
- **事实边界检查**：识别可能导致凭空新增事实的表达
- **约束完整性检查**：验证负面约束是否充分
- **执行明确性检查**：识别模糊或相互矛盾的指令

### 2. 质量评分

- 0-100 分综合评分
- 阻断性问题（blocking）：必须修复才能提交
- 高优先级问题（high）：强烈建议修复
- 中等问题（medium）：建议优化

### 3. 自动优化

- 根据审查结果生成优化后的提示词
- 提供详细的变更清单和理由
- 支持人工审核后应用优化

### 4. 操作建议

- **approve**：质量良好，可直接使用
- **review-optimization**：已生成优化方案，建议人工审核
- **manual-fix**：需要人工修复
- **apply**：自动应用优化（需显式启用）

## 配置

### 1. 配置 Claude 模型

在**设置 → 模型设置 → 分阶段模型配置**中，为 `review` 角色配置 Claude 模型：

```json
{
  "textRoles": {
    "enabled": true,
    "review": {
      "protocol": "anthropic",
      "baseUrl": "https://api.anthropic.com/v1",
      "model": "claude-sonnet-4-20250514"
    }
  }
}
```

### 2. 配置 API 密钥

在**设置 → 密钥管理 → 文案审核（textReview）**中填入 Anthropic API Key。

## 使用方式

### 方式一：后端自动调用

在生产流程代码中集成：

```javascript
const {reviewWithClaudeExpert, mergeClaudeReviewIntoQualityGate} = require('./prompt-expert.cjs');

// 1. 编译提示词专家记录
const {promptCompilation, promptExpertReview} = compilePromptExpert({
  stage: 'rewrite',
  route: 'story-rewrite',
  model: {name: 'qwen3-70b', protocol: 'ollama'},
  systemPreset: {...},
  projectOverride: {...},
  prompt: {system: '...', user: '...', negative: '...'}
});

// 2. Claude 审查
const claudeResult = await reviewWithClaudeExpert(
  providers,
  promptExpertReview,
  ctx
);

// 3. 合并审查结果到质量门禁
const updated = mergeClaudeReviewIntoQualityGate(
  promptExpertReview,
  claudeResult
);

// 4. 检查是否通过
if (updated.qualityGate.status === 'rejected') {
  throw new Error('提示词质量未通过：' + updated.qualityGate.blockingIssues.join('; '));
}

// 5. 如果有优化建议，可选择应用
if (claudeResult.optimization && claudeResult.recommendation.action === 'review-optimization') {
  // 展示优化建议给用户，或自动应用
  const optimizedPrompt = claudeResult.optimization.optimization.optimized;
  // ...
}
```

### 方式二：直接调用完整工作流

```javascript
const {runClaudeExpertWorkflow} = require('./prompt-expert-claude.cjs');

const result = await runClaudeExpertWorkflow(
  providers,
  'rewrite',  // 阶段
  promptRecord,  // 提示词记录
  ctx,
  {
    autoOptimize: true,  // 自动生成优化方案
    autoApply: false     // 不自动应用（需要人工审核）
  }
);

console.log('审查结果:', result.review.review.summary);
console.log('质量评分:', result.review.review.score);
console.log('建议操作:', result.recommendation.action);

if (result.optimization) {
  console.log('优化建议:', result.optimization.optimization.summary);
}
```

## 阶段特定审查要点

### 文案改写（rewrite）

**审查重点：**
- 事实保留规则
- 字数控制
- 否定条款保护
- 输出格式约束

**常见问题：**
- 缺少"不得新增事实"的明确约束
- 缺少否定条款保护机制
- 字数目标与原文差异过大但未说明如何展开

### 分镜设计（shots）

**审查重点：**
- 主体明确性
- 动作连续性
- 起止状态描述
- 镜头衔接

**常见问题：**
- 缺少"主体、起始状态、主要动作、结束状态"四要素
- 未要求保持主体在整个镜头中可见
- 允许"发明动作"或"创意演绎"

### 图片生成（image）

**审查重点：**
- 主体数量
- 构图描述
- 参考保真
- 负面约束

**常见问题：**
- 缺少负面约束（水印、字幕、重影、分屏等）
- 未明确主体数量
- 参考图约束不足

### 视频生成（video）

**审查重点：**
- 多模态描述
- 时间连续性
- 音景设计
- 参考对齐

**常见问题：**
- 缺少 integrated_multimodal_description、overall_soundscape、non_diegetic_music 结构化章节
- 未明确首尾帧对齐关系
- 允许"发明产品能力"或"性能测试"

### 配音（voice）

**审查重点：**
- 文本分句
- 自然停顿
- 语义重音
- 情绪匹配

**常见问题：**
- 缺少中文自然停顿规则
- 未要求语义重音标注
- 未要求情绪与文本内容匹配

## 前端展示

用户在提示词专家面板中可以看到：

```
┌─ Claude 提示词专家审查 ─────────────────┐
│ claude-sonnet-4-20250514                │
│ 评分 65/100 ❌                          │
│                                         │
│ 提示词存在事实保真风险，需要加强约束     │
│                                         │
│ ■ 识别的问题（2）                       │
│   [阻断] 事实保真                       │
│   缺少"不得新增事实"的明确约束          │
│   位置: system                          │
│                                         │
│   [高] 否定条款                         │
│   缺少否定条款保护机制                  │
│   位置: user                            │
│                                         │
│ ▲ 警告（1）                             │
│   字数目标与原文差异较大，建议说明展开  │
│                                         │
│ ▼ 优化建议（2）                         │
│   [system] 明确添加"不得新增事实"约束   │
│   [user] 添加否定条款保护说明           │
└─────────────────────────────────────────┘

┌─ Claude 优化建议 ───────────────────────┐
│ 已修复2个阻断性问题，强化了事实保真     │
│                                         │
│ ▼ 变更清单（2）                         │
│   [system] 添加"不得新增事实"约束       │
│   原因：修复阻断性问题                  │
│                                         │
│ ▼ 优化后的提示词                        │
│   系统提示词 / 用户请求 / 负面约束      │
└─────────────────────────────────────────┘

┌─ Claude 操作建议 ───────────────────────┐
│ 建议：查看优化建议                       │
│ 发现 2 个阻断性问题，已生成优化方案     │
│ - 缺少"不得新增事实"的明确约束          │
│ - 缺少否定条款保护机制                  │
└─────────────────────────────────────────┘
```

## 测试

运行测试验证功能：

```bash
node --test tests/prompt-expert-claude.test.cjs
```

## 成本估算

- **审查**：~500 input tokens + ~1000 output tokens = 约 $0.015/次（Sonnet 4）
- **优化**：~1000 input tokens + ~2000 output tokens = 约 $0.045/次
- **完整工作流**（审查+优化）：约 $0.06/次

建议策略：
- **开发阶段**：每次提交都审查，发现问题立即优化
- **生产阶段**：只审查新增或修改的提示词
- **人工复核**：Claude 评分 < 70 分的必须人工审核

## 最佳实践

1. **提示词编写规范**
   - 系统规则和用户任务分离
   - 阶段要求章节显式包含
   - 负面约束明确完整

2. **审查结果处理**
   - 阻断性问题必须修复
   - 高优先级问题强烈建议修复
   - 评分 < 70 分的必须人工审核

3. **优化方案应用**
   - 自动优化建议人工审核后应用
   - 记录每次优化的理由和效果
   - 定期回顾优化效果，调整审查标准

4. **质量门禁集成**
   - 生成前检查：阻断不合格的提交
   - 生成后复核：验证实际输出质量
   - 人工复核：最终质量把关

## 常见问题

### Q: Claude 审查失败怎么办？

A: 检查以下几点：
1. API 密钥是否正确配置
2. 网络连接是否正常
3. 模型配置是否正确（protocol: 'anthropic'）
4. 是否超出使用额度

### Q: 如何调整审查严格程度？

A: 修改 `server/prompt-expert-claude.cjs` 中的 `STAGE_REVIEW_GUIDELINES`，增加或减少各阶段的审查要点和常见问题。

### Q: 能否使用其他模型代替 Claude？

A: 理论上可以，但需要修改 `buildClaudeExpertRequest` 函数的 schema 和审查逻辑，确保模型能够理解审查要求并返回结构化结果。

### Q: 审查结果不准确怎么办？

A:
1. 检查提示词专家的系统提示词是否明确
2. 增加阶段特定的审查要点和常见问题示例
3. 收集错误案例，优化审查指南
4. 考虑使用更强的模型（如 Opus）

## 未来优化方向

1. **学习用户反馈**：记录人工审核结果，训练专门的审查模型
2. **自动修复**：对于简单的结构性问题，自动生成修复补丁
3. **版本对比**：展示优化前后的 diff，便于人工审核
4. **批量审查**：一次性审查多个阶段的提示词
5. **审查报告**：生成整个项目的提示词质量报告

---

更新时间：2026-12-02
版本：prompt-expert-claude-v1
