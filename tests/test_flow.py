"""Guided navigation and fallbacks, using an isolated, offline browser."""
from pathlib import Path
import os
from playwright.sync_api import sync_playwright, expect
from test_page import PAGE, render, source
from ui_steps import wait_until


def main():
    assert PAGE.read_text(encoding='utf8') == render()
    chrome = Path(os.environ.get('PROGRAMFILES', 'C:/Program Files'))/'Google/Chrome/Application/chrome.exe'
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=str(chrome) if chrome.exists() else None, headless=True)
        p = browser.new_page(offline=True)
        p.set_default_timeout(5000)
        errors = []
        p.on('pageerror', lambda error: errors.append(str(error)))
        p.route('http://localhost:27038/**', lambda r: r.fulfill(
            status=200, content_type='text/html; charset=utf-8', body=PAGE.read_bytes()))
        p.goto('http://localhost:27038/')

        def step(name):
            expect(p.locator('#step'+name)).to_have_attribute('aria-current', 'step')
            expect(p.locator('main > section:visible')).to_have_count(1)
            for width in (390, 820, 1360):
                p.set_viewport_size(dict(width=width, height=860))
                assert p.evaluate('document.documentElement.scrollWidth') <= width, (name, width)

        def choose(data):
            with p.expect_file_chooser() as picker:
                p.click('#pick')
            picker.value.set_files(source('manual.json', data))
            expect(p.locator('#splitStatus')).to_have_text('切分完成')

        def click(key):
            p.click('#'+key)
            wait_until(p, '!writing && !reading && !reviewBusy')

        def block_clipboard():
            p.evaluate("""()=>Object.defineProperty(navigator,'clipboard',
                {value:{writeText:async()=>{throw Error('permission denied')}}})""")

        expect(p.locator('#startPanel')).to_be_visible()
        expect(p.locator('#tools')).to_be_hidden()
        expect(p.locator('#stepSend')).to_be_disabled()
        expect(p.locator('#stepReview')).to_be_disabled()
        expect(p.locator('#steps .done')).to_have_count(0)
        p.click('#helpButton')
        expect(p.locator('#help')).to_be_visible()
        p.keyboard.press('Escape')
        expect(p.locator('#help')).to_be_hidden()
        p.evaluate("()=>{window.showDirectoryPicker=()=>navigator.storage.getDirectory()}")
        choose({'今日は晴れです。':'','また明日。':''})
        step('Source')
        expect(p.locator('#lines')).to_be_hidden()
        expect(p.locator('#folder')).to_be_visible()
        click('folder')
        step('Send')
        expect(p.locator('#task')).to_be_hidden()
        block_clipboard()
        click('copy')
        expect(p.locator('#task')).to_be_focused()
        assert p.evaluate("$('task').selectionEnd===$('task').value.length")
        click('stepSource')
        expect(p.locator('#editGuard')).to_be_visible()
        expect(p.locator('#splitOptions')).to_be_hidden()
        click('backToTask')
        click('readNow')
        step('Check')
        expect(p.locator('#checkTitle')).to_contain_text('等待首份')
        expect(p.locator('#exportArea')).to_be_hidden()
        expect(p.locator('#stepReview')).to_be_disabled()
        p.reload()
        expect(p.locator('#openRecent')).to_be_visible()
        p.click('#openRecent')
        expect(p.locator('#copy')).to_be_visible()
        step('Send')
        p.evaluate("()=>writeLocalFile(folder,'part_0001.txt',job.rows[0].tag+' 今天晴天。')")
        click('readNow')
        step('Check')
        expect(p.locator('#retryTask')).to_be_visible()
        expect(p.locator('#download')).to_be_hidden()
        click('retryTask')
        step('Send')
        expect(p.locator('#targetDir')).to_contain_text('续翻_')
        p.evaluate("""async()=>writeLocalFile(await links[0].dir.getDirectoryHandle('output'),
            'part_0001.txt',job.rows[1].tag+' 明天见。')""")
        click('readNow')
        expect(p.locator('#download')).to_be_visible()
        expect(p.locator('#retryTask')).to_be_hidden()
        click('switchProject')
        expect(p.locator('#startPanel')).to_be_visible()
        click('switchProject')
        step('Check')
        expect(p.locator('#download')).to_be_enabled()
        click('jumpReview')
        step('Review')
        expect(p.locator('#reviewMode')).to_have_value('full')
        click('createReview')
        expect(p.locator('#createReview')).to_be_hidden()
        block_clipboard()
        click('copyReview')
        expect(p.locator('#reviewCommand')).to_be_focused()
        p.evaluate("""async()=>writeLocalFile(await reviewDir.getDirectoryHandle('output'),
            reviewPlan.parts[0].name,JSON.stringify({reviewId:reviewPlan.id,part:1,checked:2,changes:[]}))""")
        click('readReview')
        step('Review')
        expect(p.locator('#reviewMsg')).to_contain_text('无需修改')
        expect(p.locator('#reviewDownload')).to_be_enabled()
        click('stepCheck')
        expect(p.locator('#stepReview.done')).to_have_count(1)
        click('switchProject')
        choose({'おはよう。':'早上好。'})
        step('Source')
        expect(p.locator('#folder')).to_be_hidden()
        click('backToCheck')
        step('Check')
        expect(p.locator('#download')).to_be_enabled()
        expect(p.locator('#stepReview')).to_be_disabled()
        print('PASS guided project, help, empty output, recovery, repair, suggestions, protected-only export')

        p.add_init_script("Object.defineProperty(window,'showDirectoryPicker',{value:undefined})")
        p.reload()
        expect(p.locator('#browserTip')).to_be_visible()
        choose({'今日も晴れです。':''})
        expect(p.locator('#folder')).to_be_hidden()
        with p.expect_download():
            click('pack')
        step('Send')
        expect(p.locator('#targetHelp')).to_contain_text('解压')
        click('toImport')
        step('Check')
        expect(p.locator('#load')).to_be_visible()
        p.click('#manualOptions details > summary')
        p.fill('#paste', p.evaluate("job.rows[0].tag")+' 今天也是晴天。')
        click('validate')
        expect(p.locator('#download')).to_be_enabled()
        assert not errors, errors
        print('PASS folderless ZIP and paste fallback, layout at 390, 820 and 1360 px')
        browser.close()


if __name__ == '__main__':
    main()
