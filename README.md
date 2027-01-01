# GeminiGameTranslator

配合 Gemini 将游戏文本、漫画提取稿和小说翻译成简体中文。支持分片、并行续翻、术语管理和双语校审，按原格式合并。

**[下载工作台 ZIP](https://github.com/threeonesme/GeminiGameTranslator/releases/download/v1.2.0/GeminiGameTranslator-v1.2.0.zip)**　·　**[详细教程](./docs/详细教程.md)**　·　[版本记录](https://github.com/threeonesme/GeminiGameTranslator/releases)　·　[反馈问题](https://github.com/threeonesme/GeminiGameTranslator/issues)

**文件格式**　[MTool](./docs/文件格式与回填.md#mtool) · [XUnity](./docs/文件格式与回填.md#xunity) · [漫画分框 TXT](./docs/文件格式与回填.md#漫画分框-txt) · [普通 TXT](./docs/文件格式与回填.md#普通-txt) · [Ren’Py 翻译文件夹](./docs/文件格式与回填.md#renpy)

## 快速入门

1. **打开工作台**　解压 ZIP，用桌面版 Chrome 或 Edge 打开 `Gemini_游戏翻译工作台.html`。
2. **创建任务**　选择原文文件或 Ren’Py 的单个语言文件夹。切分完成后点 **创建翻译项目（单对话）**，选择存放位置。
3. **交给 Gemini**　在 Gemini 的 **任务 → 文件夹** 中选刚生成的 `翻译_…` 文件夹。回工作台点 **复制任务指令**，粘贴到 Gemini 并发送。
4. **导出译文**　等 Gemini 写完，回工作台点 **读取项目译文**。检查通过后可做双语校审，再下载合并文件。Ren’Py 会按原目录打包为 ZIP。

MTool 格式的单层 JSON 原文最大支持 512 MiB。出现[大文件分卷](./docs/详细教程.md#大文件分卷)面板时，逐卷翻译并保存，最后点 **导出完整 JSON**。

工作台在本机运行，无需填写 API Key。翻译需要支持文件夹读写的 Gemini 客户端。请只共享本次任务文件夹。
