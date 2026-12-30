"""Offline glossary revision import, conflict suppression and undo."""
import os
from pathlib import Path

from playwright.sync_api import expect, sync_playwright
from test_page import PAGE, render, source
from ui_steps import reveal, wait_until


HEADER = '校订项目\t原文\t原译名\t原备注\t新译名\t新备注\t修改理由'


def upload(page, text):
    page.evaluate("$('termMsg').textContent=''")
    page.set_input_files('#termFile', dict(name='terms.tsv', mimeType='text/tab-separated-values',
                                           buffer=text.encode('utf-8-sig')))
    wait_until(page, "!!$('termMsg').textContent", timeout=5)


def check(page):
    page.set_input_files('#source', source('demo.txt', 'リナは北の塔にいる。\n'))
    expect(page.locator('#splitStatus')).to_have_text('切分完成')
    reveal(page, '#termImport', panel='termsPanel')
    job_id = page.evaluate(r"""()=>{
      loadTerms({
        terms:[{source:'リナ',target:'丽娜',note:'名字'},
               {source:'塔',target:'塔',note:'建筑'},
               {source:'森',target:'森林',note:'人工备注'}],
        conflicts:[{source:'リナ',target:'莉纳',note:'角色',existingTarget:'丽娜'}],
        ignored:['霧\t雾','リナ\t丽纳']
      });
      return job.id;
    }""")
    before = page.evaluate('termState()')
    row = job_id + '\tリナ\t丽娜\t名字\t莉娜\t人名\t角色统一'
    other = '00000000' if job_id != '00000000' else 'FFFFFFFF'
    # The first valid row must not be applied if a later row invalidates the file.
    for bad in (row.replace(job_id, other), row.replace('莉娜', '黎娜')):
        upload(page, '\r\n'.join([HEADER, row, bad]))
        assert page.evaluate('termState()') == before
    patch = '\r\n'.join([HEADER, row,
        job_id + '\tリナ\t莉纳\t角色\t莉娜\t人名\t角色统一',
        job_id + '\t塔\t塔\t建筑\t塔\t地标\t仅改备注',
        job_id + '\t森\t森林\t地名\t树林\t地域\t已有手工备注',
        job_id + '\t霧\t雾\t场景\t迷雾\t天气\t本地已移除',
        job_id + '\t港\t\t\t港口\t地名\t新增', ''])
    upload(page, patch)
    updated = page.evaluate('termState()')
    assert not updated['conflicts']
    assert {t['source']: (t['target'], t['note']) for t in updated['terms']} == {
        'リナ': ('莉娜', '人名'), '塔': ('塔', '地标'), '森': ('森林', '人工备注'), '港': ('港口', '地名')}
    page.click('#undoTermRevision')
    assert page.evaluate('termState()') == before
    upload(page, patch)
    # A later read of worker TSVs must not reintroduce discarded names.
    upload(page, '原文\t译名\t备注\nリナ\t丽娜\t名字\nリナ\t莉纳\t角色\nリナ\t丽纳\t\n霧\t雾\t场景\n')
    assert page.evaluate('termState()') == updated
    upload(page, '原文\t译名\t备注\nリナ\t梨奈\t新分歧\n城\t城堡\t新词\n')
    assert page.evaluate("""glossaryTerms.some(t=>t.source==='城'&&t.target==='城堡') &&
        glossaryTerms.some(t=>t.source==='リナ'&&t.target==='莉娜') &&
        termConflicts.length===1 && termConflicts[0].target==='梨奈'""")


if __name__ == '__main__':
    assert PAGE.read_text(encoding='utf8') == render()
    with sync_playwright() as pw:
        chrome = Path(os.getenv('PROGRAMFILES', 'C:/Program Files')) / 'Google/Chrome/Application/chrome.exe'
        browser = pw.chromium.launch(executable_path=str(chrome) if chrome.exists() else None)
        page = browser.new_page(offline=True)
        errors = []
        page.on('pageerror', lambda exc: errors.append(str(exc)))
        page.set_default_timeout(6000)
        page.route('http://localhost:27048/**', lambda r: r.fulfill(
            status=200, content_type='text/html; charset=utf-8', body=PAGE.read_bytes()))
        page.goto('http://localhost:27048/')
        check(page)
        assert not errors, errors
        browser.close()
    print('PASS glossary revision, undo, protected choices, ordinary TSV')
