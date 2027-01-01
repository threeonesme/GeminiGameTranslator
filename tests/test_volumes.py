"""Offline MTool volume regression. Pass --large for a real >64 MiB input."""
import json
import os
import sys
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

from test_page import PAGE, render, source
from ui_steps import load_translations, run_action, wait_until


# The last volume contains only protected entries and existing translations.
# Include out-of-order integer keys, escapes, a line break, an alias and a BOM.
DATA = {
    '42': '42',
    'おはよう、\\N[1]！\n　空は青い。': '',
    'BGM/bell.ogg': 'BGM/bell.ogg',
    '2': '2',
    '「『おはよう、みんな！』」': '「『おはよう、みんな！』」',
    'おはよう、{actor}。': 'おはよう、[[MGRPH_1]]。',
    '🎯おはよう、第7日目。': '',
    '  おはよう、"海"！　': '  おはよう、"海"！　',
    'おはよう、第9日目。': '之前的译文。',
    'おはよう、第10日目。': 'おはよう、第10日目。',
    'BGM/end.ogg': 'BGM/end.ogg',
    'おはよう、第12日目。': '原有译文。',
    'EV_42': 'EV_42',
    '1': '',
}


def translate(text):
    return (text.replace('おはよう', '早安').replace('空は青い', '天空蔚蓝')
            .replace('みんな', '大家').replace('日目', '天'))


def document(done=False):
    data = DATA.copy()
    if done:
        for key, old in DATA.items():
            if 'おはよう' in (old or key):
                data[key] = translate(old or key)
    text = json.dumps(data, ensure_ascii=False, indent='\t', separators=(',', '  :  '))
    text = text.replace('"42"', r'"\u0034\u0032"', 1).replace('BGM/', r'BGM\/')
    return '\ufeff  ' + text.replace('\n', '\r\n') + '\r\n'


def ready(page, count, timeout=15000):
    expect(page.locator('#volumePanel')).to_be_visible(timeout=timeout)
    expect(page.locator('#volumeSelect option')).to_have_count(count, timeout=timeout)
    wait_until(page, '!!job && !activeSplit && !$("volumeSelect").disabled', timeout=timeout/1000)


def select(page, number, keys):
    page.select_option('#volumeSelect', str(number))
    wait_until(page, 'first => job?.records[0]?.key === first && !activeSplit', keys[0])
    expect(page.locator('#volumeSelect')).to_be_enabled()
    assert page.evaluate('job.records.map(r => r.key)') == keys


def save(page, number):
    page.click('#volumeSave')
    expect(page.locator(f'#volumeSelect option[value="{number}"]')).to_contain_text('已保存')
    expect(page.locator('#volumeSelect')).to_be_enabled()


def answer(page):
    text = page.evaluate(r"job.rows.map(r => r.send).reverse().join('\n')")
    return source('part_0001.txt', translate(text))


def export_book(page):
    with page.expect_download() as pending:
        page.click('#volumeExport')
    assert pending.value.suggested_filename == 'book_简中.json'
    return pending.value.path().read_bytes()


def run_round_trip(page):
    page.set_input_files('#source', source('book.json', document()))
    ready(page, 3)
    expect(page.locator('#volumeSummary')).to_contain_text('14 个原键 · 6 条待译 · 2 份 · 已保存 0 / 3 卷')
    keys = list(DATA)
    assert page.evaluate('job.records.map(r => r.key)') == keys[:5]
    assert page.evaluate('job.rows.length') == 2
    expect(page.locator('#volumeSave')).to_be_disabled()
    expect(page.locator('#volumeExport')).to_be_disabled()
    for width in (390, 1280):
        page.set_viewport_size({'width': width, 'height': 900})
        assert page.evaluate('document.documentElement.scrollWidth') <= width

    # Let the normal translation checker enforce the placeholder and task IDs.
    first = answer(page)
    assert '⟦P1⟧' in first['buffer'].decode()
    broken = {**first, 'buffer': first['buffer'].replace('⟦P1⟧'.encode(), b'')}
    load_translations(page, [broken])
    assert page.evaluate('!result.ok && result.blocked.size === 1')
    expect(page.locator('#volumeSave')).to_be_disabled()
    load_translations(page, [first])
    page.evaluate("setTerm({source:'朝日',target:'朝阳',note:'地名'})")
    save(page, 1)
    expect(page.locator('#volumeExport')).to_be_disabled()
    page.reload()
    page.click('#volumeResume')
    ready(page, 3)
    expect(page.locator('#volumeSelect option[value="1"]')).to_contain_text('已保存')
    expect(page.locator('#volumeExport')).to_be_disabled()
    assert page.evaluate('result.ok && result.found.size === 2')

    select(page, 2, keys[5:10])
    assert page.evaluate('job.rows.length') == 4
    assert page.evaluate('agreedTerms().map(termKey)') == ['朝日\t朝阳']
    load_translations(page, [first])
    assert page.evaluate('!result.ok && !result.found.size && result.unassigned.length === 2')
    expect(page.locator('#volumeSave')).to_be_disabled()
    load_translations(page, [answer(page)])
    page.evaluate("setTerm({source:'朝日',target:'朝阳',note:'村庄名'})")
    save(page, 2)
    assert page.evaluate("agreedTerms()[0].note") == "村庄名"
    expect(page.locator('#volumeExport')).to_be_disabled()
    select(page, 3, keys[10:])
    assert page.evaluate('!job.rows.length && result.ok')
    assert page.evaluate("agreedTerms()[0].note") == "村庄名"
    save(page, 3)
    expect(page.locator('#volumeSummary')).to_contain_text('已保存 3 / 3 卷')
    assert export_book(page) == document(done=True).encode()

    # After a fresh import, keep export locked until the revision is saved.
    select(page, 1, keys[:5])
    # Cross-volume checks must not switch projects, save a revision or change the export.
    page.evaluate("setTerm({source:'おはよう',target:'早安',note:''})")
    page.evaluate("async()=>{ $('coverageAll').checked=true;await scanCoverage() }")
    assert page.evaluate("coverageData?.find(t=>t.source==='おはよう')?.ok===6"), page.inner_text('#reviewMsg')
    assert page.evaluate("volumeSession.index===1 && !volumeChanged() && !reviewPlan")
    assert export_book(page) == document(done=True).encode()
    revised = first['buffer'].replace('早安'.encode(), '早上好'.encode())
    load_translations(page, [{**first, 'buffer': revised}])
    expect(page.locator('#volumeExport')).to_be_disabled()
    page.once('dialog', lambda dialog: dialog.dismiss())
    page.click('#volumeSave')
    expect(page.locator('#volumeExport')).to_be_disabled()
    page.once('dialog', lambda dialog: dialog.accept())
    save(page, 1)
    assert export_book(page) == document(done=True).replace('早安', '早上好', 2).encode()
    # Changing the source range to zero pending lines is still a revision.
    page.evaluate("""async()=>{
     prior=new Map([[job.records[1].key,'既存译文']]);
     $('onlyRef').checked=true;
     await configure();
    }""")
    assert page.evaluate("!sentCount(job)&&result.ok")
    expect(page.locator('#volumeExport')).to_be_disabled()
    page.once('dialog', lambda dialog: dialog.dismiss())
    page.click('#volumeSave')
    expect(page.locator('#volumeExport')).to_be_disabled()
    print('PASS volume selection, checks, reload, protected rows, revised answers and exact full JSON')


def run_linked(page):
    # Chrome's isolated origin-private file system gives us real directory
    # handles that survive an IndexedDB round trip without touching user files.
    for encoding in ('utf-16le', 'utf-16be'):
        page.set_input_files('#source', dict(name='book.json', mimeType='application/json',
                                             buffer=document().encode(encoding)))
        ready(page, 3)
        page.evaluate("()=>{window.showDirectoryPicker=()=>navigator.storage.getDirectory()}")
        run_action(page, '#folder', 'Source')
        task = page.evaluate('linked.name')
        page.evaluate("text => writeLocalFile(folder,'part_0001.txt',text)", answer(page)['buffer'].decode())
        run_action(page, '#pull', 'Check')
        save(page, 1)
        page.reload()
        page.select_option('#recentList', task)
        page.click('#openRecent')
        ready(page, 3)
        assert page.evaluate('linked?.volumeRef?.index === 1 && !!folder && result.ok && result.found.size === 2')
        page.click('#volumeNext')
        wait_until(page, 'first => job?.records[0]?.key === first && !activeSplit', list(DATA)[5])
        expect(page.locator('#volumeSelect')).to_be_enabled()
        assert page.evaluate('!linked && !folder && !result')
        load_translations(page, [answer(page)])
        page.evaluate("setTerm({source:'おはよう',target:'早安'})")
        save(page, 2)
        select(page, 3, list(DATA)[10:])
        save(page, 3)
        assert export_book(page) == document(done=True).encode(encoding)
        select(page, 1, list(DATA)[:5])
        expect(page.locator('#coverageScan')).to_be_enabled()
        expect(page.locator('#reviewHint')).to_contain_text('将使用 1 条术语')
        assert export_book(page) == document(done=True).encode(encoding)
        print(f'PASS {encoding} directory handles, recent task, next volume and byte-exact output')


def run_boundaries(page):
    # This sixth key is protected. Count original keys, not just sent rows.
    keys = [f'おはよう、第{i}日目。' for i in range(5)] + ['EV_6']
    page.set_input_files('#source', source('short.json', dict.fromkeys(keys[:5], '')))
    expect(page.locator('#stats')).to_contain_text('short.json')
    assert page.evaluate('job.rows.length === 5')
    expect(page.locator('#volumePanel')).to_be_hidden()
    large = source('six.json', dict.fromkeys(keys, ''))
    assert len(large['buffer']) < 256
    page.set_input_files('#source', large)
    ready(page, 2)
    select(page, 2, keys[5:])
    page.set_input_files('#source', source('simple.txt', '今日も元気です。\n'))
    expect(page.locator('#stats')).to_contain_text('simple.txt')
    expect(page.locator('#volumePanel')).to_be_hidden()
    assert page.evaluate('!job.kv && job.rows.length === 1')
    print('PASS ordinary source, row-limit fallback and return to TXT')


def run_invalid(page):
    # The first key is escaped. A literal spelling in the final volume is a duplicate.
    for text, reason in ((document().replace('"1"  :  ""', '"42"  :  ""'), '重复'),
                         (document().replace('"1"  :  ""', '"1"  :  1'), '单层 JSON'),
                         (document(), '合计超过')):
        page.set_input_files('#source', source('broken.json', text))
        expect(page.locator('#splitStatus')).to_contain_text('分卷未完成')
        expect(page.locator('#splitDetail')).to_contain_text(reason)
        assert page.evaluate('!job && !activeSplit')
        expect(page.locator('#pack')).to_be_disabled()
        expect(page.locator('#volumePanel')).to_be_hidden()
        expect(page.locator('#volumeResume')).to_be_hidden()
    print('PASS duplicate keys across volumes, non-string values and total pending limit')


def run_large(page):
    # Build locally in Chrome, without sending a 64+ MiB buffer over Playwright.
    # The first cut is by key count. Subsequent cuts are by byte size.
    size = page.evaluate(r"""() => {
        const chunks = ['{\n"おはよう、第0日目。":""'];
        const padding = 'x'.repeat(40960);
        for (let i=1; i<101700; i++)
            chunks.push(',\n"EV_'+i+'":"'+(i<100000?'':padding)+'"');
        chunks.push(',\n"おはよう、第101700日目。":""\n}\n');
        const file = new File(chunks, 'stress.json', {type:'application/json'});
        const transfer = new DataTransfer();
        transfer.items.add(file);
        $('source').files = transfer.files;
        $('source').dispatchEvent(new Event('change'));
        return file.size;
    }""")
    assert size > 64*1048576
    ready(page, 5, timeout=120000)
    assert page.evaluate('job.records.length') == 100000
    total = 0
    for number in range(1, 6):
        if number > 1:
            page.select_option('#volumeSelect', str(number))
            wait_until(page, 'i => job?.records[0]?.key === "EV_"+i && !activeSplit', total, timeout=90)
        total += page.evaluate('job.records.length')
        if number in (1, 5):
            assert page.evaluate('job.rows.length') == 1
            load_translations(page, [answer(page)])
        save(page, number)
    assert total == 101701
    with page.expect_download(timeout=90000) as pending:
        page.click('#volumeExport')
    padding = b'x'*40960
    with pending.value.path().open('rb') as output:
        assert next(output) == b'{\n'
        assert next(output) == '"おはよう、第0日目。":"早安、第0天。",\n'.encode()
        for i in range(1, 101700):
            value = b'' if i < 100000 else padding
            assert next(output) == f'"EV_{i}":"'.encode() + value + b'",\n', i
        assert output.read() == '"おはよう、第101700日目。":"早安、第101700天。"\n}\n'.encode()
    print(f'PASS unmodified local page, {size:,} bytes, {total:,} keys, five volumes, exact output')


def main():
    html = PAGE.read_text(encoding='utf8')
    assert html == render(), 'Run build.py first'
    # Exercise production code in an isolated browser. Scale only the limits in
    # the intercepted HTML so the regular suite needs no big files on disk.
    for old, new in (('trigger:64*1048576', 'trigger:256'), ('perVolume:100000', 'perVolume:5')):
        assert old in html, old
        html = html.replace(old, new)
    with sync_playwright() as pw:
        chrome = Path(os.environ.get('PROGRAMFILES', 'C:/Program Files'))/'Google/Chrome/Application/chrome.exe'
        browser = pw.chromium.launch(executable_path=str(chrome) if chrome.exists() else None, headless=True)
        errors = []
        tests = [(run_round_trip, html), (run_linked, html),
                 (run_boundaries, html.replace('rows:500000', 'rows:5')),
                 (run_invalid, html.replace('rows:2000000', 'rows:5'))]
        if '--large' in sys.argv:
            tests.append((run_large, None))
        for test, body in tests:
            page = browser.new_page(offline=True, accept_downloads=True)
            page.on('pageerror', lambda e: errors.append(str(e)))
            if body is None:
                page.set_default_timeout(90000)
                page.goto(PAGE.as_uri())
            else:
                page.set_default_timeout(15000)
                origin = 'http://localhost:27039/'
                page.route(origin, lambda r: r.fulfill(content_type='text/html; charset=utf-8', body=body))
                page.goto(origin)
            test(page)
            assert not errors, errors
            page.close()
        browser.close()


if __name__ == '__main__':
    main()
