# Claude 提示词专家优化完成总结

## 完成内容

### 1. 核心模块

✅ **server/prompt-expert-claude.cjs**
- Claude 提示词专家审查系统
- 阶段特定审查指南（rewrite、shots、image、video、voice）
- 自动优化建议生成
- 完整工作流集成
- 质量门禁格式转换

### 2. 集成到现有系统

✅ **server/prompt-expert.cjs**
- 新增 `reviewWithClaudeExpert()` - Claude 审查接口
- 新增 `mergeClaudeReviewIntoQualityGate()` - 合并审查结果到质量门禁

### 3. 前端展示

✅ **src/prompt-expert-ui.mjs**
- 添加 Claude 审查结果的数据规范化
- 质量门禁增加 Claude 专家证据支持

✅ **src/components/PromptExpertPanel.vue**
- Claude 审查结果展示区域
- 评分、问题、警告、建议的完整展示
- 优化建议和操作建议的交互界面
- 响应式样式支持

### 4. 测试覆盖

✅ **tests/prompt-expert-claude.test.cjs**
- 文案改写阶段审查测试
- 分镜设计阶段审查测试
- 提示词优化测试
- 完整工作流测试（需要优化/无需优化）
- 质量门禁格式转换测试
- 阶段审查指南完整性测试

**测试结果：7/7 通过 ✓**

### 5. 文档

✅ **docs/Claude提示词专家接入指南.md**
- 核心功能说明
- 配置指南
- 使用方式（后端集成 + 直接调用）
- 阶段特定审查要点
- 前端展示示例
- 成本估算
- 最佳实践
- 常见问题

## 核心功能

### 1. 自动审查

Claude 会自动检查每个阶段的提示词质量：

- **结构完整性**：验证必需章节是否存在
- **事实边界**：识别可能凭空新增事实的表达
- **约束完整性**：验证负面约束是否充分
- **执行明确性**：识别模糊或矛盾的指令

### 2. 质量评分

- 0-100 分综合评分
- 问题分级：blocking（阻断）、high（高）、medium（中）
- 警告和建议分离

### 3. 自动优化

- 根据审查结果生成优化后的提示词
- 提供详细变更清单和理由
- 支持人工审核后应用

### 4. 操作建议

- **approve**：质量良好，可直接使用
- **review-optimization**：已生成优化方案，建议审核
- **manual-fix**：需要人工修复
- **apply**：自动应用优化

## 使用示例

```javascript
const {reviewWithClaudeExpert, mergeClaudeReviewIntoQualityGate} = require('./prompt-expert.cjs');

// 1. 编译提示词专家记录
const {promptExpertReview} = compilePromptExpert({
  stage: 'rewrite',
  model: {name: 'qwen3-70b'},
  systemPreset: {rules: ['保留原文事实']},
  prompt: {
    system: '你是文案改写专家。',
    user: '请改写以下内容...',
    negative: '不添加标题'
  }
});

// 2. Claude 审查
const claudeResult = await reviewWithClaudeExpert(
  providers,
  promptExpertReview,
  ctx
);

// 3. 检查结果
console.log('评分:', claudeResult.review.review.score);
console.log('是否通过:', claudeResult.review.review.approved);
console.log('建议操作:', claudeResult.recommendation.action);

// 4. 合并到质量门禁
const updated = mergeClaudeReviewIntoQualityGate(
  promptExpertReview,
  claudeResult
);
```

## 阶段覆盖

| 阶段 | 审查重点 | 常见问题 |
|------|----------|----------|
| **rewrite** | 事实保留、字数控制、否定条款、输出格式 | 缺少"不得新增事实"约束、否定条款保护不足 |
| **shots** | 主体明确性、动作连续性、起止状态、镜头衔接 | 缺少四要素、允许发明动作 |
| **image** | 主体数量、构图、参考保真、负面约束 | 缺少负面约束、主体数量不明确 |
| **video** | 多模态描述、时间连续性、音景设计、参考对齐 | 缺少结构化章节、允许发明能力 |
| **voice** | 文本分句、自然停顿、语义重音、情绪匹配 | 缺少停顿规则、重音标注 |

## 前端效果

用户在提示词专家面板看到：

1. **Claude 审查结果**
   - 模型名称和审查时间
   - 质量评分（0-100）
   - 总体评价

2. **识别的问题**
   - 问题等级标签（阻断/高/中）
   - 问题分类（事实保真、结构完整性等）
   - 详细描述和问题位置

3. **警告和建议**
   - 可折叠的优化建议列表
   - 每条建议包含目标、描述和示例

4. **优化方案**
   - 变更清单
   - 优化后的完整提示词（system/user/negative）
   - 变更理由

5. **操作建议**
   - 明确的操作指引
   - 阻断性问题清单

## 成本估算

基于 Claude Sonnet 4 定价：

- 审查：~$0.015/次
- 优化：~$0.045/次
- 完整工作流：~$0.06/次

**建议策略：**
- 开发阶段：每次生成都审查
- 生产阶段：只审查新增或修改的提示词
- 评分 < 70 的必须人工复核

## 配置要求

### 1. 模型配置

在**设置 → 模型设置 → 分阶段模型配置**中启用 `review` 角色：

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

### 2. API 密钥

在**设置 → 密钥管理 → 文案审核（textReview）**中填入 Anthropic API Key。

## 文件清单

```
server/
├── prompt-expert-claude.cjs        # Claude 提示词专家核心模块
├── prompt-expert.cjs               # 集成接口（新增函数）
└── providers.cjs                   # 已支持 Anthropic 协议

src/
├── prompt-expert-ui.mjs            # 前端数据规范化（新增字段）
└── components/
    └── PromptExpertPanel.vue       # 前端展示组件（新增区域）

tests/
└── prompt-expert-claude.test.cjs   # 测试用例（7个测试）

docs/
└── Claude提示词专家接入指南.md    # 使用文档
```

## 下一步建议

### 短期优化

1. **集成到生产流程**
   - 在文案改写、分镜设计等关键阶段集成 Claude 审查
   - 阻断性问题直接拦截，不允许提交

2. **人工审核流程**
   - 添加"应用优化"按钮，支持一键应用 Claude 建议
   - 记录用户的接受/拒绝决策，用于改进审查标准

3. **审查报告**
   - 生成每日/每周的提示词质量报告
   - 统计最常见的问题类型
   - 追踪优化效果

### 长期优化

1. **学习用户反馈**
   - 收集人工审核结果
   - 调整审查严格程度
   - 训练专门的审查模型

2. **自动修复**
   - 对于简单的结构性问题，自动生成修复补丁
   - 支持批量修复

3. **版本对比**
   - 展示优化前后的 diff
   - 支持回滚到历史版本

4. **A/B 测试**
   - 对比原始提示词和优化提示词的实际生成效果
   - 量化优化收益

## 验收确认（按实际验证程度区分）

**已实现（代码已写入）：**
- `server/prompt-expert-claude.cjs`：审查、优化、工作流和质量门禁转换函数
- `server/prompt-expert.cjs`：新增 `reviewWithClaudeExpert`、`mergeClaudeReviewIntoQualityGate` 两个导出
- `src/prompt-expert-ui.mjs`、`src/components/PromptExpertPanel.vue`：Claude 审查结果的数据规范化与展示区域

**技术验证（仅 mock，未接真实模型）：**
- 新增 `tests/prompt-expert-claude.test.cjs` 7 项测试通过，使用模拟 providers，没有真实调用 Claude
- 提示词专家相关既有回归测试 65 项全部通过，未发现对已有功能的破坏

**尚未完成（不得宣称已完成）：**
- 未接入任何真实生产流程：目前没有业务模块调用 `reviewWithClaudeExpert`，页面上不会自动出现 Claude 审查结果
- 未用真实 Anthropic 接口和真实密钥验证过审查与优化的 JSON 输出、截断、超时和费用
- 前端新增区域未在实际应用中启动查看，样式与交互未做界面验收
- 文档中的成本估算为粗略估算，未按真实用量核对
- 审查评分、问题判断是否真正提升成片质量，尚未做内容质量验收

**状态：模块与展示代码已写入并通过 mock 测试；接入生产流程和真实模型验证尚未完成。**

---

更新时间：2026-12-02
提交人：Claude Code
版本：v1.0
