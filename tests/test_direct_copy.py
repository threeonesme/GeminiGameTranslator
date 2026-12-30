"""Direct copy from a restored parallel retry. Uses only an offline test origin."""
import os
import re
from pathlib import Path

from playwright.sync_api import expect, sync_playwright
from test_independent import seed, snapshot
from test_page import PAGE, render
from test_parallel import start
from ui_steps import open_project, reveal, wait_until


PANEL = '#translationLanes'


def set_amount(p, amount):
    reveal(p, PANEL + ' .batchAmount', 'Send').fill(str(amount))
    p.click(PANEL + ' .batchApply')
    wait_until(p, 'n=>monitorFor(activeTranslationRun()).size===n', arg=amount)


def copy_lane(p, data, i, amount):
    info = data['lanes'][i]
    card = p.locator(PANEL + ' .taskLane').nth(i)
    expect(card).to_contain_text(info['name'])
    button = card.locator('button.laneCopy')
    expect(button).to_be_enabled()
    p.evaluate('window.clipboardWrites=[]')
    button.click()
    wait_until(p, 'window.clipboardWrites.length>0||!!document.querySelector("dialog[open]")')
    assert p.locator('dialog[open]').count() == 0, 'Copy must not require opening a handoff dialog'
    wait_until(p, '!monitorFor(activeTranslationRun()).busy && !writing && !reading')
    text, = p.evaluate('window.clipboardWrites')
    assert info['name'] in text and 'TASK.txt' in text and 'glossary.tsv' in text
    assert '覆盖' in text and '尚未写完' not in text and info['damaged'] not in text
    names = re.findall(r'part_\d+\.txt', text)
    assert names == info['pending'][:amount], (info['name'], names, info['pending'][:amount])
    assert '米娜' not in text and '美娜' not in text
    examples = re.findall(r'请看看明天的星空。第(\d+)夜。', text)
    assert 1 <= len(examples) <= 3, (info['name'], examples)
    own = p.evaluate('i=>activeTranslationRun().parallel.groups[i].files', i)
    assert all(f'part_{int(n):04}.txt' in own for n in examples), (info['name'], examples)
    return names


def lane_tables(p):
    """Small per-click snapshot to catch writes into already-running siblings."""
    return p.evaluate(r"""async()=>{
      const run=activeTranslationRun(),terms={},backups={};
      for(const g of run.parallel.groups){
        const out=await(await run.dir.getDirectoryHandle(g.name)).getDirectoryHandle('output');
        const f=await(await out.getFileHandle('glossary.tsv')).getFile();
        terms[g.name]={hash:await roundTermHash(await f.arrayBuffer()),text:await f.text(),time:f.lastModified};
      }
      for await(const d of run.dir.values()){
        if(d.kind!=='directory'||!d.name.startsWith('术语备份_'))continue;
        for await(const h of d.values())if(h.kind==='file')
          backups[run.name+'/'+d.name+'/'+h.name]=await roundTermHash(await(await h.getFile()).arrayBuffer());
      }
      return {terms,backups};
    }""")


def check_sync(before, after, data, i):
    name = data['lanes'][i]['name']
    for other, table in before['terms'].items():
        if other != name:
            assert after['terms'][other] == table, (name, 'modified a different lane', other)
    added = set(after['backups']) - set(before['backups'])
    assert len(added) == 1, (name, added)
    key, = added
    assert key.endswith('/' + name + '.tsv')
    assert after['backups'][key] == before['terms'][name]['hash']
    assert all(after['backups'][k] == v for k, v in before['backups'].items())
    text = after['terms'][name]['text']
    pairs = [tuple(row.split('\t')[:2]) for row in text.splitlines()[1:] if row]
    for term in [('リナ', '莉娜'), ('月の森', '月影森林'), ('光の町', '光之镇'), ('朝の星', '晨星')]:
        assert pairs.count(term) == 1, (name, term, pairs)
    assert [v for k, v in pairs if k == 'ミナ'] == {0: ['米娜'], 1: ['美娜']}.get(i, [])


def main():
    assert PAGE.read_text(encoding='utf8') == render()
    chrome = Path(os.environ.get('PROGRAMFILES', 'C:/Program Files')) / 'Google/Chrome/Application/chrome.exe'
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=str(chrome) if chrome.exists() else None, headless=True)
        rows = [f'リナとミナ、月の森で朝の星を見よう。第{i:03}夜。' for i in range(1, 907)]
        p, errors = start(browser, rows, 1)
        p.set_default_timeout(30000)
        data = seed(p)
        p.evaluate("""()=>{
          Object.defineProperty(navigator,'clipboard',{value:{
            writeText:async text=>{window.clipboardWrites.push(text)}
          }});
        }""")
        initial = snapshot(p)
        set_amount(p, 20)
        expect(p.locator(PANEL + ' .taskLane')).to_have_count(5)
        before = lane_tables(p)
        assert before['terms'] == initial['terms'] and before['backups'] == initial['backups']
        for i in range(5):
            copy_lane(p, data, i, 20)
            after = lane_tables(p)
            check_sync(before, after, data, i)
            before = after
        assert snapshot(p)['body'] == initial['body'], 'Original draft, inputs or worker outputs changed'
        assert p.evaluate("termConflicts.some(t=>t.source==='ミナ')")

        # Add a valid result without importing or refreshing. The second
        # click must not reuse the previous list or rewrite identical TSVs.
        first = data['lanes'][0]['pending'].pop(0)
        p.evaluate("""async name=>{
          const run=activeTranslationRun(),n=+name.slice(5,-4);
          const dir=await(await run.dir.getDirectoryHandle('任务01')).getDirectoryHandle('output');
          await writeLocalFile(dir,name,job.rows[n-1].tag+' 请看看明天的星空。第'+z(n)+'夜。');
        }""", first)
        assert first not in copy_lane(p, data, 0, 20)
        set_amount(p, 7)
        copy_lane(p, data, 0, 7)
        assert before == lane_tables(p), 'Unchanged vocabulary caused redundant backups or writes'
        latest = snapshot(p)
        added = set(latest['body']) - set(initial['body'])
        assert added == {data['run'] + '/任务01/output/' + first}
        assert all(latest['body'][k] == v for k, v in initial['body'].items())
        p.reload()
        open_project(p)
        assert p.evaluate("termConflicts.some(t=>t.source==='ミナ')")
        assert p.evaluate("monitorFor(activeTranslationRun()).size===7")
        assert not errors, errors
        browser.close()
        print('PASS direct copy, five independent lanes, glossary isolation, style samples, live gaps and reload')


if __name__ == '__main__':
    main()
