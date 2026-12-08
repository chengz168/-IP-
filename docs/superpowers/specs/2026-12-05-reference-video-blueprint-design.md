# 参考视频蓝图与持续学习设计

## 目标

将任意类型的参考短视频解析为可追溯、可执行的视频蓝图，并让文案、分镜、资产、声音、ComfyUI 工作流和剪辑共同消费同一份蓝图。系统学习参考视频的制作方法，不复制原片事实、原台词、人物经历或隐藏提示词；只有经过真实成片反馈验证的方法才提升为稳定技能。

## 核心原则

1. **证据优先**：原始媒体、ASR、OCR、抽帧、音频特征和人工核对分别标记来源；模型推断不能伪装成媒体事实。
2. **类型无关**：口播、剧情、商品、教程、测评、知识、Vlog、访谈、音乐画面、混剪和未知类型统一使用蓝图，差异通过内容类型和制作模块表达。
3. **结构同源、内容原创**：复用节奏、段落功能、镜头组织、声音关系和包装方法；替换主题、人物、商品、场景、台词和事实。
4. **学习可回滚**：参考分析先形成候选技能；后续任务绑定技能版本；真实成片通过媒体完整性和内容血缘校验后，用户反馈才会改变技能状态。
5. **失败透明**：节点存在、模型存在、任务提交、任务完成、媒体可解码和人工质量通过分开记录。

## 蓝图数据

`referenceBlueprint` 挂在成功的 `reference-analysis` 报告中，至少包括：

- `version`、`inputSignature`、`sourceSha256`
- `media`: duration、width、height、fps、aspect、audio、subtitle、mediaEvidence
- `content`: type、confidence、audioRole、topic、audience、conversionGoal
- `timeline`: beats、shots、averageShotDuration、cutRate、informationDensity、pacingEvidence
- `script`: hook、sections、ending、claims、cta、speakerTurns、transcriptEvidence
- `visual`: subjects、scenes、shotSizes、cameraMoves、composition、lighting、palette、transitions、ocr、visualEvidence
- `audio`: speakers、speechRate、pauses、emotion、music、soundEffects、audioEvidence
- `packaging`: captionStyle、titleStyle、stickers、progressBar、watermark、captionEvidence
- `mapping`: beatToShot、scriptToVisual、scriptToAudio、assetRoles
- `uncertainties`: 未核实事实、采样缺口、模型推断和待人工确认项
- `quality`: technicalStatus、evidenceCoverage、humanReviewStatus、qualityAccepted

每个推断字段都带 `basis`、`confidence`、`evidenceRefs` 和 `limitations`。没有证据时保留空值或 `unknown`，不能按默认值补造。

## 执行链路

1. 收集原视频、音频、字幕和媒体规格。
2. 语音识别、静音/音乐检测、抽帧、OCR、镜头边界候选和音频特征提取。
3. 文本模型生成结构分析，提示词专家审核输出契约。
4. 蓝图校验器检查证据引用、时间顺序、字段范围和不确定项。
5. 用户确认商品、人物、道具和关键实体事实。
6. 生成原创脚本和蓝图实例，保留参考结构但替换全部事实。
7. 按蓝图自动拆集、拆镜、提取资产，匹配 ComfyUI 图片/视频工作流和可选声音工具。
8. 生成、剪辑、字幕和包装后进行技术检查与人工质量检查。
9. 将结果和用户反馈回写到技能候选；通过血缘、哈希和质量门后才提升技能状态。

## 验收标准

- 旧版参考解析报告仍可读取和选用。
- 至少覆盖口播、商品展示、剧情对白、纯画面和混合音画五类夹具。
- 任何没有真实依据的镜头动作、字幕、音乐和商品事实都不能进入已确认蓝图。
- 后续创作请求能携带蓝图版本、技能版本和来源证据。
- 失败任务、无效媒体、来源变化和负面反馈不会污染技能库。
- UI 明确区分原始证据、模型推断、人工确认和技能状态。
- 不宣称达到原视频质量；质量结论必须来自实际成片验收。
