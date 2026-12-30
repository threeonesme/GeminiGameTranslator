"""Build an offline Chinese guide and sample files from a public Git revision.

Requires markdown-it-py. The workbench itself has no such dependency.
"""
from argparse import ArgumentParser
from base64 import b64encode
from html import escape
from io import BytesIO
from pathlib import Path
import posixpath
import re
from urllib.parse import unquote
from zipfile import ZipFile, ZIP_DEFLATED

from markdown_it import MarkdownIt
from check_public import ROOT, check, git

PAGES = {
    "README.md": "快速入门",
    "docs/详细教程.md": "详细教程",
    "docs/准备与导出.md": "准备与导出",
    "docs/并行与接续.md": "并行与接续",
    "docs/术语与校审.md": "术语与校审",
    "docs/使用指南.md": "格式与细节",
}
SAMPLE = ("练习/ManualTransFile.json", "练习/示例回复/part_0001.txt",
          "练习/参考结果/ManualTransFile_简中.json")
REPO = "https://github.com/threeonesme/GeminiGameTranslator"
STYLE = """
*{box-sizing:border-box}
html{scroll-padding-top:88px}
body{margin:0;color:#183949;background:#f2f7f6;font:16px/1.8 system-ui,"Microsoft YaHei",sans-serif;overflow-wrap:anywhere}
nav{position:sticky;top:0;background:#103e40;z-index:2;overflow:auto;white-space:nowrap}
nav div, main{max-width:990px;margin:auto}
nav a{display:inline-block;color:white;padding:13px 18px;font-weight:600;text-decoration:none}
nav a:hover,nav a:focus{background:#13695e}
article,header{margin:24px 12px;background:white;border:1px solid #dbe6e5;padding:clamp(16px,3vw,36px);border-radius:15px}
header{margin-bottom:0;background:#e2f5ef;border-left:5px solid #087663;padding-block:18px}
a{color:#00665a;text-underline-offset:4px}
h1,h2,h3{line-height:1.45;color:#102e3c}
h1{font-size:1.8em;margin:0 0 15px}h2{margin:36px 0 14px;border-top:1px solid #e1eae9;padding-top:20px;font-size:1.36em}
h3{color:#09675e;margin-top:28px}
ol,ul{padding-left:1.6em}li{margin-block:.55em}
blockquote,pre{margin:16px 0;padding:10px 20px;border-radius:7px;background:#edf7f5}
blockquote{border-left:4px solid #279984}
blockquote p{margin:4px 0}
code{font:0.92em/1.65 Consolas,monospace;background:#f0f4f3;padding:.08em .22em;border-radius:4px}
pre code{background:none;white-space:pre-wrap}
img{display:block;max-width:100%;height:auto;margin:20px auto;border:1px solid #dce7e6;border-radius:9px}
table{border-collapse:collapse;width:100%;font-size:.95em}th,td{border:1px solid #d6e4e1;padding:9px 13px;text-align:left;vertical-align:top}th{background:#e6f2f0}td:first-child{min-width:6em}
@media(max-width:620px){body{font-size:15px}nav a{font-size:13px;padding:12px 6px}article,header{margin:8px 0;border-radius:0}td,th{padding:6px}}
@media print{nav{display:none}article{break-before:page;padding:0;border:0}img,pre,tr{break-inside:avoid}}
"""


def render(files):
    markdown = MarkdownIt("commonmark", {"html": False}).enable("table")
    sections = {path: f"chapter-{i}" for i, path in enumerate(PAGES)}
    ids, refs, screenshots = set(), set(), set()
    links, pages = [], []
    for path, label in PAGES.items():
        part = sections[path]
        ids.add(part)
        links.append(f'<a href="#{part}">{escape(label)}</a>')
        tokens = markdown.parse(files[path].decode("utf-8-sig"))
        for i, token in enumerate(tokens):
            if token.type == "heading_open":
                title = tokens[i + 1].content.lower().replace(" ", "-")
                anchor = part + "-" + re.sub(r"[^\w-]", "", title)
                if anchor in ids:
                    raise ValueError("重复标题 " + anchor)
                ids.add(anchor)
                token.attrSet("id", anchor)
            for item in token.children or ():
                if item.type not in ("link_open", "image"):
                    continue
                key = "src" if item.type == "image" else "href"
                url = unquote(item.attrGet(key))
                if url.startswith("https://") and key == "href":
                    continue
                rel, _, anchor = url.partition("#")
                dest = posixpath.normpath(posixpath.join(posixpath.dirname(path), rel)) if rel else path
                if dest not in files:
                    raise ValueError("缺少引用 " + dest)
                if key == "src":
                    if not re.fullmatch(r"docs/[a-z0-9-]+\.png", dest):
                        raise ValueError("仅嵌入已审阅的文档截图")
                    screenshots.add(dest)
                    item.attrSet(key, "data:image/png;base64," + b64encode(files[dest]).decode())
                elif dest in sections:
                    ref = sections[dest] + ("-" + anchor if anchor else "")
                    refs.add(ref)
                    item.attrSet(key, "#" + ref)
                elif dest.endswith(".html"):
                    item.attrSet(key, REPO + "/releases/latest")
                else:
                    item.attrSet(key, REPO + "/blob/main/" + dest + ("#" + anchor if anchor else ""))
        body = markdown.renderer.render(tokens, markdown.options, {})
        pages.append(f'<article id="{part}">{body}<a href="#top">回到顶部 ↑</a></article>')
    if refs - ids:
        raise ValueError("失效的章节链接 " + str(refs - ids))
    if screenshots != {name for name in files if name.endswith(".png")}:
        raise ValueError("请检查是否存在未引用的截图")
    print(f"已核对 {len(screenshots)} 张截图和 {len(refs)} 个章节目标。")
    return f"""<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>Gemini 游戏翻译工作台 · 离线图文手册</title><style>{STYLE}</style></head>
<body id="top"><nav><div>{''.join(links)}</div></nav><main>
<header><strong>离线图文手册 · 港町灯塔</strong><br>示例文件在本手册旁的“练习”文件夹。另用浏览器打开工作台，照下方步骤操作即可。</header>
{''.join(pages)}</main></body></html>"""


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("revision", nargs="?", default="HEAD")
    parser.add_argument("--output", type=Path, default=ROOT / "发布包" / "GeminiGameTranslator-Guide.zip")
    args = parser.parse_args()
    tree = git("rev-parse", "--verify", "--end-of-options", args.revision + "^{tree}").decode().strip()
    check(tree)
    with ZipFile(BytesIO(git("archive", "--format=zip", tree))) as archive:
        files = {name: archive.read(name) for name in archive.namelist() if not name.endswith("/")}
    page = render(files)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with ZipFile(args.output, "x", compression=ZIP_DEFLATED, compresslevel=9) as package:
        package.writestr("离线图文手册.html", page.encode())
        for name in SAMPLE:
            package.writestr(name, files["docs/" + name])
    print(args.output.name, args.output.stat().st_size, "bytes")


if __name__ == "__main__":
    main()
