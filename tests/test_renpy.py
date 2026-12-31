"""Exercise folder import, translation, review and ZIP export with invented Ren'Py scripts."""
import os
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile

from playwright.sync_api import expect, sync_playwright
from test_page import PAGE, render, source, unpack
from ui_steps import load_translations, open_project, reveal, run_action, set_lines, wait_until


SCRIPT = '''\ufeff# game/private_scene.rpy:7
translate schinese dawn_acbd1234:

    # voice "private_voice.ogg"
    # guide @ happy "Come, [player!q]! {b}Hurry{/b}." nointeract
    voice "private_voice.ogg"
    guide @ happy "" nointeract  # local_note

translate schinese dawn_1234acbd:
    # voice sustain
    # "Look up!"
    voice sustain
    "Look up!"

translate schinese dawn_f00df00d:
    # "Guide" "Good morning."
    "向导" "早上好。"
'''.replace('\n', '\r\n')
STRINGS = '''translate schinese strings:

    old "Open the gate"
    new ""

    old "窓を閉める"
    new "窓を閉める"

    old 'Look at [items[index]!q]\\nThen wait.'
    new ''

    old "https://example.org/private_help"
    new ""

    old "Return home"
    new "回家"'''
STYLE = '''translate schinese python:
    gui.text_font = "private_font.ttf"
    old = "private_key"
    new = ""

translate schinese style default:
    font "private_font.ttf"
'''
FILES = {
    'script.rpy': SCRIPT.encode(),
    '第二章/script.rpy': STRINGS.encode(),
    'themes/style.rpy': STYLE.encode(),
    'script.rpyc': b'\x00\xff',
    '第二章/notes.txt': b'private_notes',
}
GREETING = 'Come, ⟦P1⟧! ⟦P2⟧Hurry⟦P3⟧.'
DRAFT = {
    GREETING: '快来，⟦P1⟧！⟦P2⟧快点⟦P3⟧。',
    'Look up!': '抬头看！',
    'Open the gate': '打开"大门"',
    '窓を閉める': '关窗',
    'Look at ⟦P1⟧⟦N2⟧Then wait.': '看⟦P1⟧⟦N2⟧稍等。',
}
REDO = {**DRAFT, 'Good morning.': '早安。', 'Return home': '返回家中'}
FIX = '快来，⟦P1⟧！⟦P2⟧抓紧时间⟦P3⟧。'


def expected(redo=False, reviewed=False):
    line = '快来，[player!q]！{b}' + ('抓紧时间' if reviewed else '快点') + '{/b}。'
    script = SCRIPT.replace('happy ""', f'happy "{line}"').replace('\r\n    "Look up!"', '\r\n    "抬头看！"')
    strings = STRINGS.replace('new ""', r'new "打开\"大门\""', 1).replace('new "窓を閉める"', 'new "关窗"')
    strings = strings.replace("new ''", r"new '看[items[index]!q]\n稍等。'")
    if redo:
        script = script.replace('早上好。', '早安。')
        strings = strings.replace('回家', '返回家中')
    return {'schinese/script.rpy': script.encode(), 'schinese/第二章/script.rpy': strings.encode(),
            'schinese/themes/style.rpy': STYLE.encode()}


def download(page, button='#download', step='Check', panel=None):
    action = reveal(page, button, step, panel)
    with page.expect_download() as pending:
        action.click()
    return pending.value.path().read_bytes()


def check_zip(page, redo=False, reviewed=False):
    raw = download(page, '#reviewDownload', 'Review') if reviewed else download(page)
    with ZipFile(BytesIO(raw)) as archive:
        assert archive.testzip() is None
        names = [n for n in archive.namelist() if not n.endswith('/')]
        files = expected(redo, reviewed)
        assert sorted(names) == sorted(files), names
        for name, body in files.items():
            assert archive.read(name) == body, name


def replies(page, translations):
    parts = page.evaluate('job.blocks.map(block=>block.filter(r=>!r.localOnly).map(r=>[r.tag,r.masked]))')
    assert sorted(key for part in parts for _, key in part) == sorted(translations), parts
    return {f'part_{i:04}.txt': '\n'.join(tag + ' ' + translations[key] for tag, key in reversed(part))
            for i, part in enumerate(parts, 1) if part}


def round_trip(page, root):
    page.set_input_files('#renpyFolder[webkitdirectory]', root)
    expect(page.locator('#splitStatus')).to_contain_text('切分完成')
    assert page.evaluate('job.renpy && !job.kv && !job.xunity && !job.comic')
    expect(page.locator('#renpyRedo')).not_to_be_checked()
    set_lines(page, 2)
    draft = replies(page, DRAFT)
    packet = unpack(download(page, '#pack', 'Source'))
    assert set(packet) == {'TASK.txt', *('input/' + name for name in draft)}
    payload = '\n'.join(packet.values())
    assert GREETING in payload
    for hidden in ('private_', 'local_note', '[player!q]', 'items[index]', 'guide @ happy', 'dawn_acbd1234', '早上好。', 'Return home'):
        assert hidden not in payload, hidden
    assert page.evaluate("""key=>{
        const r=job.rows.find(x=>x.masked===key);
        const blocked=t=>merge(job,[{name:'reply',text:r.tag+' '+t}]).blocked.has(r.n);
        return blocked('缺少标记') && blocked('⟦P1⟧⟦P3⟧乱序⟦P2⟧') &&
               blocked('⟦P1⟧⟦P2⟧新增[other]⟦P3⟧') && blocked('⟦P1⟧⟦P2⟧新增{w}⟦P3⟧');
    }""", GREETING)
    run_action(page, '#folder', 'Source')
    page.evaluate("""async files=>{
        for(const [name,text] of Object.entries(files))await writeLocalFile(folder,name,text)
    }""", draft)
    run_action(page, '#readNow', 'Send')
    assert page.evaluate('result.ok')
    check_zip(page)
    page.reload()
    open_project(page)
    assert page.evaluate('job.renpy && result.ok && job.maxLines===2')
    check_zip(page)
    print('PASS RenPy nested import, same-name scripts, protected slots, saved project and exact draft ZIP')

    run_action(page, '#createReview', 'Review', 'setupOptions')
    assert page.evaluate("""async ([key,draft,fix,count])=>{
        const out=await reviewDir.getDirectoryHandle('output');
        let changed=0;
        for(const part of reviewPlan.parts){
            const packet=JSON.parse(part.data), row=packet.rows.find(r=>r.source===key);
            if(part.data.includes('private_')||part.data.includes('[player!q]'))return false;
            if(row&&row.target!==draft)return false;
            const changes=row?[{id:row.id,text:fix,reason:'语气更贴切'}]:[];
            changed+=changes.length;
            await writeLocalFile(out,part.name,JSON.stringify({reviewId:reviewPlan.id,
                part:packet.part,checked:packet.checked,changes}));
        }
        return changed===1 && reviewPlan.total===count;
    }""", [GREETING, DRAFT[GREETING], FIX, len(DRAFT)])
    run_action(page, '#readReview', 'Review')
    expect(page.locator('#suggestions')).to_contain_text('语气更贴切')
    page.click('#acceptAll')
    run_action(page, '#applyReview', 'Review')
    check_zip(page, reviewed=True)
    reveal(page, '#restoreDraft', 'Review').click()
    check_zip(page)
    print('PASS RenPy bilingual review, changed target, preserved syntax and undo')


def redo_from_backup(page, root):
    page.reload()
    page.set_input_files('#renpyFolder', root)
    expect(page.locator('#splitStatus')).to_contain_text('切分完成')
    reveal(page, '#renpyRedo', 'Source', 'splitOptions').check()
    wait_until(page, 'job?.renpy && !activeSplit')
    draft = replies(page, REDO)
    job_id = page.evaluate('job.id')
    backup = download(page, '#saveProject', 'Source', 'backupOptions')
    page.route('http://localhost:27040/backup', lambda route: route.fulfill(
        status=200, content_type='text/html; charset=utf-8', body=backup))
    page.goto('http://localhost:27040/backup')
    expect(page.locator('#stats')).to_contain_text(job_id)
    expect(page.locator('#renpyRedo')).to_be_checked()
    load_translations(page, [source(name, text) for name, text in draft.items()])
    check_zip(page, redo=True)
    print('PASS RenPy explicit retranslation, restored backup and manual output import')


def keep_complete(page, tmp):
    page.reload()
    root = tmp / 'finished'
    root.mkdir()
    script = ('translate finished strings:\r'
              '    old "{b}Gate{/b}"\r'
              '    new "大门"\r'
              '    old "No paired target"\r').encode()
    (root / 'ui.rpy').write_bytes(script)
    page.set_input_files('#renpyFolder', root)
    expect(page.locator('#splitStatus')).to_have_text('切分完成')
    assert page.evaluate('job.sendCount===0 && result.ok')
    report = download(page, '#renpyOldReport', 'Source').decode('utf-8-sig')
    assert 'finished/ui.rpy · 3' in report and 'Gate' not in report
    report = download(page, '#renpyReport', 'Source').decode('utf-8-sig')
    assert 'finished/ui.rpy · 第 4 行' in report
    with ZipFile(BytesIO(download(page))) as archive:
        assert archive.read('finished/ui.rpy') == script
    print('PASS RenPy existing translation warnings, skipped line report and byte-identical export')


def reject_invalid(page, tmp):
    cases = {
        'mixed': {'one.rpy': SCRIPT, 'two.rpy': STRINGS.replace('schinese', 'french')},
        'scripts': {'game.rpy': 'label start:\n    "Not a translation."\n', 'style.rpy': STYLE},
        'compiled': {'script.rpyc': 'no source'},
    }
    for name, files in cases.items():
        page.reload()
        root = tmp / name
        root.mkdir()
        for path, text in files.items():
            (root / path).write_bytes(text.encode())
        page.set_input_files('#renpyFolder', root)
        expect(page.locator('#splitStatus')).to_contain_text('切分未完成')
        assert page.evaluate('!job && !result')
    page.evaluate("""()=>{
        for(const paths of [['schinese/../escape.rpy'],['schinese/a.rpy','schinese/A.rpy'],['other/script.rpy']]){
            try{renpyCheckPaths('schinese',paths)}catch{continue}
            throw Error('Unsafe output path accepted');
        }
    }""")
    print('PASS RenPy rejects mixed languages, ordinary scripts, compiled-only inputs and unsafe paths')


def main():
    assert PAGE.read_text(encoding='utf8') == render(), 'Run build.py first'
    chrome = Path(os.environ.get('PROGRAMFILES', 'C:/Program Files')) / 'Google/Chrome/Application/chrome.exe'
    with TemporaryDirectory() as tmp, sync_playwright() as pw:
        root = Path(tmp) / 'schinese'
        for name, raw in FILES.items():
            (root / name).parent.mkdir(parents=True, exist_ok=True)
            (root / name).write_bytes(raw)
        browser = pw.chromium.launch(executable_path=str(chrome) if chrome.exists() else None, headless=True)
        page = browser.new_page(offline=True, accept_downloads=True)
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.set_default_timeout(8000)
        page.route('http://localhost:27040/**', lambda route: route.fulfill(
            status=200, content_type='text/html; charset=utf-8', body=PAGE.read_bytes()))
        page.add_init_script('window.showDirectoryPicker=()=>navigator.storage.getDirectory()')
        page.goto('http://localhost:27040/')
        round_trip(page, root)
        redo_from_backup(page, root)
        keep_complete(page, Path(tmp))
        reject_invalid(page, Path(tmp))
        assert not errors, errors
        browser.close()
        assert {p.relative_to(root).as_posix(): p.read_bytes() for p in root.rglob('*') if p.is_file()} == FILES


if __name__ == '__main__':
    main()
