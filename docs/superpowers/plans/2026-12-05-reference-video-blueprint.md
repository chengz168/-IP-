# 参考视频蓝图与持续学习 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将任意类型参考视频解析为可验证的视频蓝图，并驱动原创短视频生产与持续技能学习。

**Architecture:** 在现有 `reference-analysis` 报告上增加兼容的 `referenceBlueprint`，由解析器、蓝图校验器、技能库和后续创作链路分别负责。蓝图只传递结构方法与证据引用，不传递原片事实；技能库以候选、用户复核、待改进状态管理版本。

**Tech Stack:** Node.js、Vue 3、Electron IPC、现有 ASR/媒体检查、ComfyUI 工作流路由、Node test。

**Spec:** `docs/superpowers/specs/2026-12-05-reference-video-blueprint-design.md`

## Global Constraints

- 所有用户交流和代码注释使用中文。
- 不将模型推断、节点存在或采样观察称为真实完整事实。
- 保留旧报告字段和历史工作区数据。
- 不提交密钥、用户素材、模型和本机证据。
- 新增能力优先复用现有解析、提示词专家、技能库和 ComfyUI 路由。
- 每批修改后运行定向测试、完整测试、构建并更新本地工作台。

---

### Task 1: 蓝图契约与解析输出

**Files:**
- Modify: `server/reference-analysis.cjs`
- Create: `server/reference-blueprint.cjs`
- Test: `tests/reference-blueprint.test.cjs`

**Interfaces:**
- `buildReferenceBlueprint({source, transcript, analysis, visual, media, ocr, audio}) -> blueprint`
- `validateReferenceBlueprint(blueprint) -> blueprint`
- `blueprintEvidence(value) -> {status, coverage, missing}`

- [ ] **Step 1: Write failing tests** for five content types, missing visual evidence, invalid time order, and legacy report compatibility.
- [ ] **Step 2: Run `node --test tests/reference-blueprint.test.cjs` and verify failure.**
- [ ] **Step 3: Implement the blueprint schema, evidence references, uncertainty fields, beat/shot mapping and conservative defaults.
- [ ] **Step 4: Attach the validated blueprint to successful reference analysis output without changing existing `analysis`, `transcript`, `visual` fields.
- [ ] **Step 5: Run the focused tests and `node --check` on both files.

### Task 2: Media evidence extraction

**Files:**
- Modify: `server/reference-source.cjs`
- Modify: `server/media.cjs`
- Test: `tests/reference-source.test.cjs`

**Interfaces:**
- `collectMediaEvidence(asset, ctx) -> {media, shots, ocr, audio}`

- [ ] **Step 1: Add tests for duration/size/fps, audio presence, silent video and unavailable OCR.
- [ ] **Step 2: Run the tests to verify the new contract fails.
- [ ] **Step 3: Reuse existing FFprobe and frame sampling; add only bounded metadata and evidence records.
- [ ] **Step 4: Keep OCR and shot boundaries optional; return `unavailable` with a reason instead of guessing.
- [ ] **Step 5: Run focused source tests and existing reference analysis tests.

### Task 3: Blueprint-driven script and shot planning

**Files:**
- Modify: `server/reference-analysis.cjs`
- Modify: `server/video-production-plan.cjs`
- Modify: `server/story-generator.cjs`
- Test: `tests/reference-analysis.test.cjs`
- Test: `tests/video-production-plan.test.cjs`

- [ ] **Step 1: Add tests proving a created script preserves blueprint structure while replacing source facts.
- [ ] **Step 2: Add tests proving shot planning carries blueprint version and mapping evidence.
- [ ] **Step 3: Include only abstract methods, verified user facts and selected assets in generation prompts.
- [ ] **Step 4: Route visual steps through the existing ComfyUI registry and store workflow evidence in the blueprint instance.
- [ ] **Step 5: Run focused tests and ensure old transcript selection remains unchanged.

### Task 4: Learning loop and feedback promotion

**Files:**
- Modify: `server/reference-techniques.cjs`
- Modify: `server/creative-feedback.cjs`
- Create: `server/blueprint-learning.cjs`
- Test: `tests/reference-techniques.test.cjs`
- Test: `tests/blueprint-learning.test.cjs`

- [ ] **Step 1: Add tests for candidate creation, successful application, pass promotion, fail quarantine, source mutation and rejected media.
- [ ] **Step 2: Implement versioned blueprint methods with `candidate`, `user-reviewed`, and `needs-improvement` states.
- [ ] **Step 3: Require output hash, source lineage, model execution receipt and user verdict before promotion.
- [ ] **Step 4: Feed only promoted methods into later prompts; keep candidate methods explicitly labeled as unverified.
- [ ] **Step 5: Run learning and existing skill tests.

### Task 5: UI and model/workflow transparency

**Files:**
- Modify: `src/components/ReferenceAnalysis.vue`
- Modify: `src/reference-analysis.css`
- Modify: `src/workflow-models.mjs`
- Test: `tests/reference-analysis-ui.test.cjs`
- Test: `tests/workflow-models.test.cjs`

- [ ] **Step 1: Add tests for evidence tabs, blueprint summary, uncertainty labels and skill status.
- [ ] **Step 2: Add a compact blueprint panel showing content type, timing, shots, audio, visual, packaging, CTA and evidence coverage.
- [ ] **Step 3: Distinguish “观察到”“模型推断”“人工确认”“已验证技能” in Chinese UI.
- [ ] **Step 4: Show the selected blueprint/workflow/model in later steps without duplicating controls.
- [ ] **Step 5: Run UI-focused tests and build.

### Task 6: Full verification and local update

**Files:**
- Modify: `docs/当前阶段交付状态.md`
- Create: `docs/参考视频蓝图与持续学习验收.md`

- [ ] **Step 1: Run focused tests, then `npm test`.
- [ ] **Step 2: Run `npm run build`.
- [ ] **Step 3: Inspect ComfyUI status; run only available real media checks and record unavailable services.
- [ ] **Step 4: Clean only temporary artifacts created by this batch; preserve user media, models, configs and evidence.
- [ ] **Step 5: Restart the local workbench and record exact test/build/update results without claiming quality acceptance.
