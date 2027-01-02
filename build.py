"""Assemble the offline page from src/. Only the Python standard library is required."""
from pathlib import Path
import re
from html.parser import HTMLParser

ROOT = Path(__file__).resolve().parent
SRC = ROOT / "src"
PAGE = ROOT / "Gemini_游戏翻译工作台.html"
ENGINE = ("zipjob", "txsplit", "txfilter", "decide", "roles", "txkv", "comic", "xunity", "renpy", "renpyjob", "credits", "protection", "glossary", "reviewmatch", "reviewstats", "reviewcore", "volsplit", "worker")
UI = ("txaudit", "projects", "progress", "parallel", "workspace", "resume", "terms", "termsync", "bilingual", "creditui", "flow", "monitor", "relaypacket", "relayterms", "relay", "relayui", "handoff", "handoffui", "parallelui", "volumes", "coverage", "aliasui", "termaudit", "auditui", "txui")

def render():
    shell = (SRC / "txshell.html").read_text(encoding="utf-8")
    for marker, filename in (("@@AUDIT@@", "termaudit.html"), ("@@AUDIT_CSS@@", "termaudit.css"), ("@@REVIEW@@", "reviews.html"), ("@@REVIEW_CSS@@", "reviews.css"), ("@@FLOW_CSS@@", "flow.css")):
        shell = shell.replace(marker, (SRC / filename).read_text(encoding="utf-8"))
    prompt = (SRC / "prompt.txt").read_text(encoding="utf-8-sig").strip()
    def bundle(modules):
        return "\n".join((SRC / (n + ".js")).read_text(encoding="utf-8") for n in modules)
    engine, scripts = bundle(ENGINE), bundle(UI)
    if re.search(r"</script\b", engine + scripts + prompt, re.I):
        raise ValueError("Unexpected closing script tag in source")
    if not prompt:
        raise ValueError("The translation prompt is empty")
    page = shell.replace("@@SEED@@", "null").replace("@@PROMPT@@", prompt).replace("@@ENGINE@@", engine).replace("@@JS@@", scripts)
    forbidden = ("@@", "sampledata", "gameExample", "试填", "oc_sk_", "AppData", "api_key")
    if any(x in page for x in forbidden):
        raise ValueError("Page contains an unfinished template or private data")
    ids = set()
    class Check(HTMLParser):
        def handle_starttag(self, tag, attrs):
            key = dict(attrs).get("id")
            if key:
                if key in ids:
                    raise ValueError("Duplicate id " + key)
                ids.add(key)
    Check().feed(page)
    missing = set(re.findall(r"\$\('([A-Za-z0-9_-]+)'\)", engine + scripts)) - ids
    if missing:
        raise ValueError("Missing DOM elements: " + str(missing))
    return page

if __name__ == "__main__":
    html = render()
    PAGE.write_text(html, encoding="utf-8", newline="\n")
    print(PAGE.name, PAGE.stat().st_size, "bytes")
