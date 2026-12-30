"""Check exactly the files Git would publish. No model or network access."""
from io import BytesIO
from pathlib import Path, PurePosixPath
import re
import subprocess
import sys
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import build

PRIVATE = re.compile(
    r"(?:gh[pousr]_|github_pat_|oc_sk_|sk-(?:proj-)?)[\w-]{18,}"
    r"|AIza[\w-]{32,}|-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----"
    r"|[a-z]:[\\/]+Users[\\/]+|https?://[^/\s]+:[^/\s]+@"
    r"|[\w.+-]+@(?:gmail|outlook|qq|163|hotmail)\.com\b",
    re.IGNORECASE,
)


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT)


def paths(rules):
    names = set()
    for line in rules.splitlines():
        if not line.startswith("!/") or line.endswith("/"):
            continue
        name = line[2:]
        if (not re.fullmatch(r"[\w./-]+", name) or ".." in name
                or PurePosixPath(name).as_posix() != name or name.startswith("/")):
            raise ValueError("仅允许列出明确的相对路径")
        names.add(name)
    return names


def check(tree=None):
    """Check the working files or an exact Git tree before pushing it."""
    if tree:
        with ZipFile(BytesIO(git("archive", "--format=zip", tree))) as archive:
            files = {n: archive.read(n) for n in archive.namelist() if not n.endswith("/")}
    else:
        tracked = git("ls-files", "-z").decode().split("\0")[:-1]
        files = {}
        for name in tracked:
            path = ROOT / name
            if path.resolve() != path or not path.is_file():
                raise ValueError("文件缺失或为链接，请先检查 " + name)
            files[name] = path.read_bytes()
    allowed = paths(files[".gitignore"].decode("utf-8"))
    if allowed != files.keys():
        raise ValueError("公开清单与 Git 文件不一致，请检查 " + ", ".join(sorted(allowed ^ files.keys())))
    for name, raw in files.items():
        if name == "docs/home.png" and raw.startswith(b"\x89PNG\r\n\x1a\n"):
            continue
        if PRIVATE.search(raw.decode("utf-8-sig")):
            raise ValueError("文件中可能有密钥、个人邮箱或本机路径，请检查 " + name)
    page = files[build.PAGE.name]
    if page.count(b'<script id="seed" type="application/json">null</script>') != 1:
        raise ValueError("主页面中可能包含项目数据")
    if not tree and page != build.render().encode():
        raise ValueError("请运行 python -B -X utf8 build.py 更新主页面")
    print(f"已检查 {len(files)} 份文件，主页面未内嵌项目。")


if __name__ == "__main__":
    check()
