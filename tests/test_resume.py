"""Offline two-round repair tests. The folder picker only returns an in-memory tree."""
import json
import os
import re
from pathlib import Path

from playwright.sync_api import expect, sync_playwright
from test_page import PAGE, create_project, render, source
from ui_steps import reveal, run_action, set_lines


JA = [
    '昨日はよく眠れましたか？', '次の駅に着きました。', r'\N[1]さん、こんにちは！', '窓を開けて。',
    'ここで待っていて。', 'お腹が空いた。', '一緒に行こう！', '鍵を見つけた。', '入口', 'お疲れさまです！',
]
ZH = [
    '昨晚睡得好吗？', '到下一站了。', r'\N[1]，你好！', '打开窗户。', '在这里等我。', '我饿了。',
    '一起去吧！', '找到了钥匙。', '入口', '辛苦了！',
]


def text(lines):
    return '\r\n\r\n'.join('  ' + s + ' ' for s in lines) + '\r\n'


def part(n):
    return f'part_{n:04d}.txt'


def run_rounds(page, is_json):
    page.goto(PAGE.as_uri())
    name = 'ManualTransFile.json' if is_json else 'dialogue.txt'
    data = {**dict(zip(JA, JA)), 'BGM/opening.ogg': 'BGM/opening.ogg'} if is_json else text(JA)
    page.set_input_files('#source', source(name, data))
    expect(page.locator('#stats')).to_contain_text(name)
    set_lines(page, 2)
    expect(page.locator('#splitStatus')).to_contain_text('切分完成')
    assert page.evaluate('[job.rows.length,job.blocks.length]') == [10, 5]
    project = create_project(page)
    job_id = page.evaluate('job.id')
    assert job_id in project['files']['TASK.txt']

    def line(n, value=None):
        if value is None:
            value = ZH[n - 1].replace(r'\N[1]', '⟦P1⟧')
        return f'{1 + (n - 1) % 2}.[{job_id}-{n:05d}] {value}'

    def answer(*lines):
        return '<textarea>\n' + '\n'.join(lines) + '\n</textarea>'

    def refresh():
        reveal(page, '#pull', 'Check')
        expect(page.locator('#pull')).to_be_visible()
        run_action(page, '#pull')
        expect(page.locator('#qcLine')).to_be_visible()
        assert page.evaluate('qaPicks') == 1, 'Read the linked output without opening a second picker'

    def retry(index, expected):
        expect(page.locator('#retryTask')).to_be_enabled()
        run_action(page, '#retryTask', 'Check', 'repairOptions')
        assert page.evaluate('qaRoot.children.size') == index + 1
        assert page.evaluate('qaPicks') == 1
        task = page.evaluate('qaSnapshot', index)
        assert task['name'].startswith('续翻_')
        assert task['children'] == ['TASK.txt', 'input', 'output']
        assert set(task['files']) == {'TASK.txt'} | {'input/' + part(k) for k in expected}
        assert job_id in task['files']['TASK.txt']
        for k, numbers in expected.items():
            path = 'input/' + part(k)
            assert part(k) in task['files']['TASK.txt']
            original = project['files'][path].rsplit('<textarea>', 1)[1].split('</textarea>')[0]
            body = task['files'][path].rsplit('<textarea>', 1)[1].split('</textarea>')[0]
            ids = [int(n) for n in re.findall(r'\[' + job_id + r'-(\d{5})\]', body)]
            assert ids == numbers, (k, ids, numbers)
            assert all(s in original.splitlines() for s in body.strip().splitlines()), body

    # Part 2 has a missing placeholder and a repeated ID. Part 3 has one
    # missing row. Part 4 is absent. Part 5 contains a valid same-Han term
    # (never explicitly selected) and a Japanese echo (selected in round 2).
    page.evaluate('qaOutput', [0, {
        part(1): answer(line(1), line(2)),
        part(2): answer(line(3, '你好！'), line(4), line(4)),
        part(3): answer(line(6)),
        part(5): answer(line(9), line(10, JA[9])),
    }])
    original = page.evaluate('qaSnapshot(0)')
    refresh()
    expect(page.locator('#download')).to_be_disabled()
    assert page.evaluate('[...result.found.keys()].sort((a,b)=>a-b)') == [1, 2, 6, 9, 10]
    assert page.is_checked('#includeSuspect') and not page.is_checked('#includeMinor')
    reveal(page, '#includeSuspect', 'Check', 'repairOptions').uncheck()
    retry(1, {2: [3, 4], 3: [5], 4: [7, 8]})

    # A partial repair can fill only its own requested rows. A valid-looking
    # unsolicited copy of row 6 must not replace the original translation.
    page.evaluate('qaOutput', [1, {
        part(2): answer(line(3)),
        part(3): answer(line(6, '不应覆盖'), line(5)),
        part(4): answer(line(8)),
    }])
    first = page.evaluate('qaSnapshot(1)')
    refresh()
    expect(page.locator('#download')).to_be_disabled()
    assert page.evaluate('[...result.found.keys()].sort((a,b)=>a-b)') == [1, 2, 3, 5, 6, 8, 9, 10]
    assert page.evaluate('result.found.get(6)') == (ZH[5] if is_json else '  ' + ZH[5] + ' ')
    reveal(page, '#includeSuspect', 'Check', 'repairOptions').check()
    retry(2, {2: [4], 4: [7], 5: [10]})
    page.evaluate('qaOutput', [2, {
        part(2): answer(line(4)),
        part(4): answer(line(7), line(8, '也不应覆盖')),
        part(5): answer(line(10)),
    }])
    refresh()
    refresh()  # Refreshing a second time must not count any row twice.
    expect(page.locator('#download')).to_be_enabled()
    if is_json:
        page.select_option('#jsonMode', 'all')
    with page.expect_download() as pending:
        page.click('#download')
    merged = pending.value.path().read_bytes()
    if is_json:
        obj = json.loads(merged)
        assert list(obj) == list(data)
        assert obj == {**data, **dict(zip(JA, ZH))}
    else:
        assert merged == text(ZH).encode()
    assert page.evaluate('qaSnapshot(0)') == original
    assert page.evaluate('qaSnapshot(1)') == first
    print(f'PASS {name} linked output, selective retries, repair merge and unchanged source folders')


def main():
    assert PAGE.read_text(encoding='utf8') == render(), 'Run build.py first'
    with sync_playwright() as pw:
        chrome = Path(os.environ.get('PROGRAMFILES', 'C:/Program Files')) / 'Google/Chrome/Application/chrome.exe'
        browser = pw.chromium.launch(executable_path=str(chrome) if chrome.exists() else None, headless=True)
        for is_json in (True, False):
            p = browser.new_page(offline=True, accept_downloads=True)
            p.set_default_timeout(8000)
            errors = []
            p.on('pageerror', lambda e: errors.append(str(e)))
            run_rounds(p, is_json)
            assert not errors, errors
            p.close()
        browser.close()


if __name__ == '__main__':
    main()
