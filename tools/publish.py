"""Interactive updates for an existing public GitHub repository."""
import re
import subprocess
import sys
from check_public import ROOT, build, check, git


def run(*command):
    subprocess.run(command, cwd=ROOT, check=True)


def main():
    if git("branch", "--show-current").strip() != b"main":
        raise ValueError("仅支持在 main 分支发布。")
    url = git("remote", "get-url", "--push", "--all", "origin").decode().strip()
    if not re.fullmatch(r"(?:https://github\.com/|git@github\.com:)[\w.-]+/[\w.-]+", url):
        raise ValueError("请先核实 origin 指向单个 GitHub 仓库。")
    print("即将检查本地修改。发布目标为", url, "的 main 分支。", flush=True)
    if git("diff", "--cached", "--name-only"):
        raise ValueError("已有暂存的改动，请先检查并手动提交，避免混入本次发布。")
    if git("ls-files", "--others", "--exclude-standard"):
        raise ValueError("有新增的公开文件，请先核实并手动提交。")
    # Protect an edited page or an accidentally copied project before rebuilding.
    if git("diff", "--name-only", "--", build.PAGE.name):
        if build.PAGE.read_bytes() != build.render().encode():
            raise ValueError("主页面有独立修改，未覆盖。请先备份检查，再从源码构建。")
    run(sys.executable, "-B", "-X", "utf8", "build.py")
    check()
    pending = git("rev-list", "--reverse", "origin/main..HEAD").decode().splitlines()
    if pending:
        print("以下本地提交也将推送。", flush=True)
        run("git", "--no-pager", "log", "--oneline", "origin/main..HEAD")
        for commit in pending:
            check(commit)
    changed = bool(git("diff", "--name-only"))
    if not changed and not pending:
        print("没有需要发布的更新。")
        return
    if changed:
        run("git", "--no-pager", "diff", "--stat")
        message = input("输入更新说明，直接回车取消发布 > ").strip()
        if not message:
            return
    if input("请核对文件内容与目标仓库。确认公开推送请输入 YES > ").strip() != "YES":
        print("已取消，未推送。")
        return
    if changed:
        run("git", "add", "-u")
        check(git("write-tree").decode().strip())
        run("git", "commit", "-m", message)
    check("HEAD")
    run("git", "push", "origin", "main")
    print("已推送到 GitHub 的 main 分支。")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, KeyError, subprocess.CalledProcessError) as exc:
        sys.exit(str(exc))
