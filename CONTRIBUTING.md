# 交流与开发

## 反馈问题

请说明浏览器版本、输入格式、操作步骤、预期与实际结果。遇到格式问题时，附几行能复现的虚构文本，保留出错的标记和换行即可。请遮住个人路径、账号和项目编号，不要提交原游戏、翻译任务、真实词库、私钥或访问令牌。

## 从源码构建

在仓库根目录使用 Python 3.10 或以上版本。构建只依赖标准库。

```powershell
python -B -X utf8 build.py
```

编辑 `src/` 后重新构建，提交时一并更新根目录的主页面。直接编辑构建结果会在下次构建时丢失。程序入口和各模块职责见[使用指南末尾](./docs/使用指南.md#工程维护)。

## 验证修改

只核对公开文件清单、主页面和常见敏感信息，可在 Git 仓库里运行第一条命令。完整回归还需要 Node.js 和 Python Playwright。测试用浏览器打开本地页面，使用合成数据，不需要 Gemini 账号。

```powershell
python -B -X utf8 tools/check_public.py
python -m pip install playwright
python -m playwright install chromium
Get-ChildItem tests/test_*.py | ForEach-Object {
    python -B -X utf8 $_.FullName
    if ($LASTEXITCODE -ne 0) { throw $_.Name }
}
node tests/test_relaypacket.js
```

也可单独运行相关脚本，例如 `python -B -X utf8 tests/test_review.py`。新增格式请附一份合成测试，检查跳号、占位符、换行和未送译行能否原样保留。

## 公开文件与版本更新

仓库的 `.gitignore` 默认忽略新文件，仅放行逐个列出的路径。需要加入新模块时，先检查内容，再按同目录已有文件的写法添加完整路径，明确暂存该文件。不要用 `git add -f` 加入任务或备份。发布检查只覆盖若干常见错误，提交前仍需人工审阅差异。

维护者在已配置 GitHub 远程的 `main` 分支可以双击 `发布更新.cmd`。脚本重新构建，列出修改并等待确认。它只更新已经跟踪的文件，不会自动把新文件加入版本库。给出本次改动的简短说明，确认后才提交和推送。推送未成功时本地提交会保留，检查远程和网络后可以重试。参与讨论或本地测试无需运行发布脚本。

## 更新图文手册

首页只放项目简介、下载入口和快速入门。[文件格式与回填](./docs/文件格式与回填.md) 提供格式示例和上游操作说明，截图与操作示例集中在[详细教程](./docs/详细教程.md)，更多操作按主题放在 [准备与导出](./docs/准备与导出.md)、[并行与接续](./docs/并行与接续.md)、[术语与校审](./docs/术语与校审.md) 和 [使用指南](./docs/使用指南.md)。改动按钮或默认值后请同步更新对应说明，截图使用隔离浏览器和虚构的示例。逐张查看画面，避免出现真实账号、目录和文件名。检查器会拒绝含附加元数据的 PNG，无法判断像素内容是否合适。

[练习原文](./docs/练习/ManualTransFile.json) 应切出 6 行、1 份。按默认设置导入 [示例回复](./docs/练习/示例回复/part_0001.txt)，选择完整文件后，将结果与 [参考 JSON](./docs/练习/参考结果/ManualTransFile_简中.json) 比对。改变任务编号规则时请同步更新对应示例回复和截图。

修改解析、编号或输出格式后，运行 `python -B -X utf8 tests/test_guide_examples.py`。该脚本逐类载入 MTool、XUnity、漫画分框、普通 TXT 和 Ren’Py 的练习原文，用同组的示例回复导出并逐字节比较参考结果。保留样例文件的编码与行尾，不要混用分组。

Ren’Py 另运行 `python -B -X utf8 tests/test_renpy.py`。使用[文件夹练习](./docs/文件格式与回填.md#renpy)手动验证时，选择整个 `docs/练习/RenPy/schinese`，导入同组示例回复。解压译文 ZIP，核对两份脚本的相对路径、4 条新译和 1 条保留的旧译。

仅构建离线图文手册时需要安装 markdown-it-py。脚本读取指定的 Git 版本，核对截图和内部链接，再把图文手册及五组练习文件写入独立 ZIP。默认从 HEAD 构建，输出文件已存在时请指定新路径。

~~~powershell
python -m pip install markdown-it-py
python -B -X utf8 tools/build_guide.py HEAD --output 发布包/GeminiGameTranslator-Guide.zip
~~~

发布标题统一为 `GeminiGameTranslator vX.Y.Z`，正文简要说明功能和变更。主程序包命名为 `GeminiGameTranslator-vX.Y.Z.zip`，包含两个运行页面。手册和练习单独打包为 `GeminiGameTranslator-Guide.zip`，下载入口放在详细教程和格式说明中。发布前更新首页、详细教程和文件格式页中的版本链接，发布后验证两个附件。
