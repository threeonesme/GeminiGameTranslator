"""Offline Chromium storage, permission-handle and legacy migration regression."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
from test_page import PAGE, render, source
from ui_steps import wait_until, open_project, reveal, run_action


def main():
    assert PAGE.read_text(encoding='utf8') == render()
    with sync_playwright() as pw:
        chrome = Path(os.environ.get('PROGRAMFILES', 'C:/Program Files'))/'Google/Chrome/Application/chrome.exe'
        browser = pw.chromium.launch(executable_path=str(chrome) if chrome.exists() else None, headless=True)
        page = browser.new_page(offline=True)
        page.set_default_timeout(7000)
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        # Give the test its own secure origin so real OPFS handles can be
        # structured-cloned through IndexedDB. No server or network is used.
        page.route('http://localhost:27031/**',lambda r:r.fulfill(
            status=200,content_type='text/html; charset=utf-8',body=PAGE.read_bytes()))
        page.goto('http://localhost:27031/')
        doc = {s:s for s in ('おはよう！','おやすみ。','帰るよ。')}
        page.set_input_files('#source',source('ManualTransFile.json',doc))
        expect(page.locator('#stats')).to_contain_text('ManualTransFile')
        page.evaluate("()=>{window.showDirectoryPicker=()=>navigator.storage.getDirectory()}")
        run_action(page, '#folder', 'Source')
        page.evaluate("()=>writeLocalFile(folder,'part_0001.txt',job.rows[0].tag+' 早上好。')")
        run_action(page, '#pull', 'Check')
        run_action(page, '#retryTask', 'Check', 'repairOptions')
        assert page.evaluate("links.length===1 && chosen.size===2")
        page.reload()
        expect(page.locator('#openRecent')).to_be_visible()
        open_project(page)
        assert page.evaluate('links.length===1 && result.found.size===1')
        page.evaluate(r"""async()=>{
          const out=await links[0].dir.getDirectoryHandle('output')
          await writeLocalFile(out,'part_0001.txt',job.rows[1].tag+' 晚安。\n'+job.rows[2].tag+' 回去吧。')
        }""")
        run_action(page, '#pull', 'Check')
        assert page.evaluate("result.ok && result.applied===2 && result.found.size===3")
        for width in (1400,820,390):
            page.set_viewport_size({'width':width,'height':930})
            assert page.evaluate('document.documentElement.scrollWidth') <= width
        page.evaluate("()=>{const dir=links[0].dir;window.showDirectoryPicker=async()=>dir}")
        reveal(page, '#attached button', 'Check', 'repairOptions').click()
        wait_until(page, '!reading && result && !result.ok && !links.length')
        assert page.evaluate('!result.ok && !links.length'), 'unlink failed'
        reveal(page, '#attachRetry', 'Check', 'repairOptions').click()
        wait_until(page, '!reading && result?.ok && links.length===1')
        assert page.evaluate("result.ok && result.applied===2 && links.length===1")
        print('PASS native browser handles, project restoration, relink and mobile layout')
        page.evaluate("""async()=>{
          const root=await navigator.storage.getDirectory()
          const old=await root.getDirectoryHandle('legacy',{create:true})
          const dir=await old.getDirectoryHandle('Gemini任务',{create:true})
          const output=await dir.getDirectoryHandle('output',{create:true})
          await writeLocalFile(dir,'TASK.txt',jobFiles(job).at(-1).data)
          await writeLocalFile(output,'part_0001.txt',job.rows[2].tag+' 回去吧。')
          await writeLocalFile(old,'本地合并页.html',projectHTML()+'<script>window.doNotRun=true</script>')
          window.showDirectoryPicker=async()=>old
        }""")
        open_project(page, '#openProject')
        assert page.evaluate("!window.doNotRun && linked.legacy && !links.length && result.found.has(3) && !result.ok")
        assert not errors,errors
        print('PASS restoring legacy local plan without executing HTML')
        browser.close()


if __name__ == '__main__':
    main()
