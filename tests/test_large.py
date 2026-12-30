"""Offline large-file regression. Run with an optional untranslated MTool JSON path."""
import json
import os
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

from test_page import PAGE, ROOT, render, replies, unpack
from ui_steps import load_translations, reveal


def synthetic():
    # Each failed suffix used to trigger exponential regexp backtracking.
    keys = ['prefix' + 'AbC123' * 75 + '!', 'path' + '.a' * 180 + '.notAFile']
    for i in range(25998):
        keys.append('「今日は第%d日目だね。\\N[1]、また会おう！\n　明日もよろしく。」' % i
                    if i % 12 else 'EV_%06d' % i)
    text = json.dumps({k: k for k in keys}, ensure_ascii=False, indent=2)
    return text.replace('\n', '\r\n').encode('utf-8-sig')


# Observe actual DOM updates, not Playwright polling intervals. A separate
# heartbeat checks that the document stays responsive while the worker runs.
MONITOR = """cancel => {
    const bar = document.getElementById('splitProgress');
    const stop = document.getElementById('stopSplit');
    const status = document.getElementById('splitStatus');
    const run = window.splitTest = {values: [], beats: 0, maxGap: 0};
    let started, last;
    document.getElementById('source').addEventListener('change', () => {
        started = last = performance.now();
        const timer = setInterval(() => {
            const now = performance.now();
            run.maxGap = Math.max(run.maxGap, now - last);
            run.beats++;
            last = now;
        }, 16);
        const observer = new MutationObserver(() => {
            const v = bar.value;
            if (v !== run.values.at(-1)) run.values.push(v);
            if (cancel && v >= 30 && v < 100 && !stop.disabled && !stop.hidden) {
                cancel = false;
                stop.click();
            }
            if (/切分完成|已取消/.test(status.textContent)) {
                run.ms = performance.now() - started;
                run.maxGap = Math.max(run.maxGap, performance.now() - last);
                observer.disconnect();
                clearInterval(timer);
            }
        });
        observer.observe(bar, {attributes: true, attributeFilter: ['value']});
        observer.observe(status, {childList: true, characterData: true, subtree: true});
    }, {capture: true, once: true});
}"""


def main():
    assert PAGE.read_text(encoding='utf8') == render(), 'Run build.py first'
    raw = Path(sys.argv[1]).read_bytes() if len(sys.argv) > 1 else synthetic()
    data = json.loads(raw)
    payload = dict(name='ManualTransFile.json', mimeType='application/json', buffer=raw)
    with TemporaryDirectory(dir=ROOT/'tests') as tmp, sync_playwright() as pw:
        chrome = Path(os.environ.get('PROGRAMFILES', 'C:/Program Files'))/'Google/Chrome/Application/chrome.exe'
        browser = pw.chromium.launch(executable_path=str(chrome) if chrome.exists() else None, headless=True)
        page = browser.new_page(offline=True, accept_downloads=True)
        page.set_default_timeout(20000)
        workers, errors = [], []
        page.on('worker', lambda w: workers.append(w))
        page.on('pageerror', lambda e: errors.append(type(e).__name__))
        status = page.locator('#splitStatus')

        def ready():
            expect(status).to_contain_text('切分完成', timeout=20000)
            assert page.locator('#splitProgress').evaluate('bar => bar.value') == 100
            expect(page.locator('#pack')).to_be_enabled()
            return page.evaluate('[job.id,job.records.length,job.rows.length,job.blocks.length]')

        def download(button):
            if button == 'saveProject':
                reveal(page, '#saveProject', panel='backupOptions')
            else:
                reveal(page, '#' + button, 'Source' if button == 'pack' else 'Check')
            with page.expect_download() as pending:
                page.click('#' + button)
            return pending.value.path().read_bytes()

        page.goto(PAGE.as_uri())
        page.evaluate(MONITOR, False)
        page.set_input_files('#source', payload)
        summary = ready()
        run = page.evaluate('window.splitTest')
        assert workers and run['beats'] >= 1
        assert len({v for v in run['values'] if 0 < v < 100}) >= 3
        assert summary[1] == len(data) and 0 < summary[2] <= summary[1]
        print(f'PASS {summary[1]} keys, {summary[2]} rows, {summary[3]} parts, '
              f'{run["ms"]:.0f} ms, {run["beats"]} UI ticks, max gap {run["maxGap"]:.0f} ms, '
              f'{len(run["values"])} progress updates')

        page.evaluate(MONITOR, True)
        page.set_input_files('#source', payload)
        expect(status).to_contain_text('已取消', timeout=20000)
        expect(page.locator('#pack')).to_be_disabled()
        expect(page.locator('#download')).to_be_disabled()
        page.click('#retrySplit')
        assert ready() == summary
        print('PASS cancel while processing and retry')

        files = unpack(download('pack'))
        answers = replies(files)
        assert len(answers) == summary[3]
        resume = Path(tmp)/'resume.html'
        resume.write_bytes(download('saveProject'))
        page.goto(resume.as_uri())
        assert ready() == summary
        assert unpack(download('pack')) == files
        load_translations(page, answers)
        expect(page.locator('#download')).to_be_enabled(timeout=20000)
        page.select_option('#jsonMode', 'all')
        merged = download('download')
        if merged != raw:
            output = json.loads(merged)
            changed = [i for i, (k, v) in enumerate(data.items(), 1) if output.get(k) != v]
            raise AssertionError(f'Round trip changed {len(changed)} values, first indices {changed[:8]}, '
                                 f'same key order {list(output) == list(data)}')
        assert not errors, errors
        browser.close()
        print('PASS saved project, ZIP echo in reverse order and byte-identical full JSON')


if __name__ == '__main__':
    main()
