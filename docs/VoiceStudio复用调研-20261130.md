# VoiceStudio 复用调研（2026-11-30）

## 需求与范围

用户要求将 `debpalash/VoiceStudio` 用于本项目的声音生成，以改善配音自然度，同时保留现有本地 IndexTTS、Qwen VoiceDesign 和 Windows 系统配音。此次只接入本机服务适配层，不复制 VoiceStudio 的界面或 AGPL 代码。

## 官方仓库与固定版本

- 仓库：<https://github.com/debpalash/VoiceStudio>
- 固定版本：`v0.5.9-beta.11`（官方 `package.json` 版本字段为 `0.5.9-beta.11`）。
- 代码许可证：`AGPL-3.0-only`。
- 默认 OmniVoice 模型权重：官方文档注明需要单独核对模型权利，默认权重不是本项目可以直接假设商用的资源。
- 本调研读取的官方资料：`README.md`、`docs/api-auth.md`、`docs/production-private-api.md`、`docs/speech-platform.md`、`docs/voice-design.md`、`docs/audio-quality.md`、`docs/expressive-speech.md`、`docs/engines/omnivoice-subprocess.md`。

## 可复用接口

官方文档把 VoiceStudio 描述为本机回环服务，默认端口为 `3900`，本机客户端无需密钥；远程服务才需要 API key 或 PIN。与本项目最匹配的是 OpenAI 兼容语音接口：

- 健康检查：`GET /health`
- 能力发现：`GET /.well-known/voicestudio-speech`
- 模型/引擎发现：`GET /engines`、`GET /models`
- 声音生成：`POST /v1/audio/speech`
- 典型 JSON 字段：`model`、`voice`、`input`、`response_format`；固定输出文件后还要用本项目的 FFprobe/FFmpeg 复核真实音轨。

VoiceStudio 文档还说明，`omnivoice-subprocess` 可以在生成超时时杀掉子进程，适合无人值守任务；这对本项目的“停止立即生效”要求有参考价值，但不能据此推断本机已安装或已拥有模型。

## 兼容性与质量边界

- Windows 支持、模型是否已经安装、CUDA/CPU 可用性和中文模型是否可用，必须通过本机 `GET /health`、`GET /engines` 与最小中文短句实际核验；本机当前 `127.0.0.1:3900` 连接被拒绝，因此尚未完成真实生成。
- VoiceStudio 的默认 OmniVoice 设计接口使用 `instruct` 描述说话人属性；官方文档明确可用属性受模型词表限制，不能把任意 `[happy]`、`[sad]` 等标签当作通用情绪控制。
- 官方文档把参考录音的表现方式视为重要的韵律条件；因此接入后仍需做停顿、语调、情绪、音色和人物匹配的人审，不能以 HTTP 200、文件可播放或 ASR 文本正确代替声音质量验收。
- 模型权重和第三方引擎许可需要单独核对。当前不下载 VoiceStudio 模型、不把其默认模型标为商用可用，也不覆盖用户已有音色或正式草稿。

## 采用决定

**采用适配方法，不直接复制代码。**

理由：VoiceStudio 的 AGPL 代码直接嵌入会改变本项目的许可证与分发义务；官方提供的本机 OpenAI 兼容 HTTP 接口足以作为外部本地引擎边界，适配器只发送文本和用户显式配置的模型/声音 ID，并保存协议、模型、版本、请求摘要、输出哈希和技术检查结果。

接入状态分为：

1. `未配置`：没有 VoiceStudio 地址或模型/声音 ID，不创建任务。
2. `不可用`：地址已配置但健康检查失败，显示可操作错误，不回退伪造成功。
3. `可用未验收`：健康检查和最小请求通过，但还没有人工声音质量结论。
4. `质量已验收`：短句、长文、情绪/停顿、与 C 音色和人物画面匹配均有真实媒体证据；目前尚未达到此状态。

## 最小验证计划

1. 启动并配置本机 VoiceStudio，确认 `GET /health`、`GET /engines`。
2. 使用中文问句、转折、短停和自然收尾的短句生成 WAV。
3. 使用约 1000 字长文生成长音频，检查时长、静音、削波、音轨和完整播放。
4. 用同一正文与当前 C 音色、IndexTTS、VoiceStudio 做盲听对照；只在人工听审通过后允许设为默认。
5. 将 VoiceStudio 音频进入现有字幕、口型、剪辑和 30 秒视频链路，检查音画同步。

## 当前结论

VoiceStudio 可以作为新的可选本地声音后端，但截至本记录写入时本机服务未启动，不能声称已经真实接入、音质已提升或已完成真人感验收。现有 IndexTTS/C 音色继续作为可用基线，VoiceStudio 只作为待配置、待验证的独立选项。
