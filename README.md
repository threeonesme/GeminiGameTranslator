# GeminiGameTranslator

配合 Gemini 将游戏文本、漫画提取稿和小说翻译成简体中文。支持并行翻译、断线接续、术语审核和双语校审，按原格式导出。

**[下载工作台 ZIP](https://github.com/threeonesme/GeminiGameTranslator/releases/download/v1.6.0/GeminiGameTranslator-v1.6.0.zip)**　·　**[详细教程](./docs/详细教程.md)**　·　[版本记录](https://github.com/threeonesme/GeminiGameTranslator/releases)　·　[反馈问题](https://github.com/threeonesme/GeminiGameTranslator/issues)

**文件格式**　[MTool](./docs/文件格式与回填.md#mtool) · [XUnity](./docs/文件格式与回填.md#xunity) · [漫画分框 TXT](./docs/文件格式与回填.md#漫画分框-txt) · [普通 TXT](./docs/文件格式与回填.md#普通-txt) · [Ren’Py 翻译文件夹](./docs/文件格式与回填.md#renpy)

## 快速入门

1. **准备原文**　解压 ZIP，用桌面版 Chrome 或 Edge 打开 `Gemini_游戏翻译工作台.html`。选择原文或 Ren’Py 单个语言目录，切分后点 **创建翻译项目（单对话）**。
2. **交给 Gemini**　在 **任务 → 文件夹** 选择刚生成的 `翻译_…` 目录。回工作台点 **复制任务指令**，粘贴到 Gemini 并发送。长篇可改用[并行翻译](./docs/并行与接续.md)。
3. **检查与导出**　等初译写完，点 **读取项目译文**。检查通过即可下载合并文件。需要统一用词或逐句校对时，继续下面两步。
4. **术语审核（可选）**　[用一个新对话](./docs/术语与校审.md#用一个对话审核术语表)整理各组的译名和别名，预览后应用到项目词表。
5. **双语校审（可选）**　让 Gemini 对照原文和初译，确认建议，点 **合并已接受的修改**，再下载校审稿。

MTool 格式的单层 JSON 原文最大支持 512 MiB。出现[大文件分卷](./docs/详细教程.md#大文件分卷)面板时，逐卷翻译并保存，最后点 **导出完整 JSON**。

工作台在本机运行，无需填写 API Key。翻译需要支持文件夹读写的 Gemini 客户端。请只共享本次任务文件夹。
