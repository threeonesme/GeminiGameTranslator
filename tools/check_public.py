"""Check exactly the files Git would publish. No model or network access."""
from io import BytesIO
from pathlib import Path, PurePosixPath
import re
import subprocess
import sys
from zlib import crc32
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


def check_screenshot(name, raw):
    """Only accept plain, metadata-free browser PNGs. Review the pixels separately."""
    if not re.fullmatch(r"docs/[a-z0-9-]+\.png", name) or not raw.startswith(b"\x89PNG\r\n\x1a\n"):
        raise ValueError("文档截图路径或签名不正确 " + name)
    offset, parts = 8, []
    while offset + 12 <= len(raw):
        size = int.from_bytes(raw[offset:offset+4], "big")
        end = offset + 8 + size
        kind = raw[offset+4:offset+8]
        if end + 4 > len(raw) or crc32(raw[offset+4:end]) != int.from_bytes(raw[end:end+4], "big"):
            raise ValueError("截图校验失败 " + name)
        parts.append(kind)
        offset = end + 4
        if kind == b"IEND":
            break
    if (offset != len(raw) or len(parts) < 3 or parts[0] != b"IHDR"
            or parts[-1] != b"IEND" or set(parts[1:-1]) != {b"IDAT"}):
        raise ValueError("截图带有附加数据或缺少必要内容 " + name)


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
        if name.endswith(".png"):
            check_screenshot(name, raw)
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
