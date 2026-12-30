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
