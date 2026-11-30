# 模型路径与 E 盘约定

应用新增模型、模型缓存和本地推理运行时统一放在 `E:\AI-Runtimes`：

- `E:\AI-Runtimes\super-ip\indextts-2.5`：IndexTTS
- `E:\AI-Runtimes\super-ip\musetalk-1.5`：MuseTalk
- `E:\AI-Runtimes\super-ip\qwen3-tts-voice-design`：自主音色
- `E:\AI-Runtimes\super-ip\portrait-matting`：人像抠像权重
- `E:\AI-Runtimes\super-ip\whisper\small`：本地 Whisper 模型
- `E:\AI-Runtimes\super-ip\link-extractor`：链接解析依赖
- `E:\AI-Runtimes\VoiceStudio\data`：VoiceStudio 数据
- `E:\AI-Runtimes\VoiceStudio\models-cache`：VoiceStudio 模型缓存
- `E:\AI-Runtimes\VoiceStudio\engines`：VoiceStudio 本地运行时

ComfyUI 的模型目录已经通过目录联接指向 `E:\ComfyUI-Models`。应用启动时会把历史配置中的旧 `D:\AI-Runtimes\super-ip` 和用户 Whisper 缓存路径映射到上述 E 盘位置；历史运行记录中的凭据和证据路径不会被批量改写。

VoiceStudio 的应用本体不属于模型目录。它当前仍可安装在独立应用目录，但数据、引擎和缓存必须使用 E 盘。首次运行向导仍需在 VoiceStudio 内完成，未完成向导前不能宣称本地语音服务可用。
