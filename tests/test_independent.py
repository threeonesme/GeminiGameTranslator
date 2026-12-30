"""A restored five-way retry can switch accounts without waiting for a term decision."""
import os
import re
from pathlib import Path

from playwright.sync_api import expect, sync_playwright
from test_page import PAGE, render
from test_parallel import start
from ui_steps import open_project, reveal, run_action, wait_until


def seed(p):
    run_action(p, '#folder', 'Source')
    # Original results in the middle of the retry ranges force nonconsecutive IDs.
    p.evaluate(r"""async()=>{
      for(const n of [1,163,332,503,697,833])
        await writeLocalFile(folder,'part_'+z(n,4)+'.txt',job.rows[n-1].tag+' 初译保留'+n);
      await writeLocalFile(folder,'glossary.tsv','原文\t译名\t备注\nリナ\t莉娜\t人名\n');
    }""")
    run_action(p, '#readNow', 'Send')
    reveal(p, '#continueWorkers', 'Check', 'repairOptions').fill('5')
    p.fill('#continueBatchSize', '100')
    run_action(p, '#parallelContinue', 'Check')
    # Simulate a pre-upgrade project with one old synchronization checkpoint.
    p.evaluate("""async()=>{
      const r=activeTranslationRun();
      r.panel={size:100,auto:false,anchors:Array(5).fill(0),synced:Array(5).fill(100)};
      await remember();
    }""")
    p.reload()
    open_project(p)
    assert p.evaluate('activeTranslationRun().parallel.batchSize===100&&links.length===1')
    return p.evaluate(r"""async()=>{
      const r=activeTranslationRun(),lanes=[],counts=[152,141,132,145,100];
      const additions=['ミナ\t米娜\t人名','ミナ\t美娜\t人名','月の森\t月影森林\t地名',
                       '光の町\t光之镇\t地名','朝の星\t晨星\t道具'];
      for(const [i,g] of r.parallel.groups.entries()){
        const out=await(await r.dir.getDirectoryHandle(g.name)).getDirectoryHandle('output');
        const glossary=await(await(await out.getFileHandle('glossary.tsv')).getFile()).text();
        await writeLocalFile(out,'glossary.tsv',glossary.trimEnd()+'\n'+additions[i]+'\n');
        const seen=new Set(g.files.slice(0,counts[i]));
        // A skipped output, a later valid result and a partial file all precede
        // the end of the next twenty assignments.
        seen.add(g.files[counts[i]+2]);
        const damaged=g.files[counts[i]+5];seen.add(damaged);
        for(const name of seen){
          const n=+name.slice(5,-4),line=job.rows[n-1].tag+' 请看看明天的星空。第'+z(n)+'夜。';
          await writeLocalFile(out,name,name===damaged?'[尚未写完':line);
        }
        // One result was written into the original project after the retry began.
        if(i===1){
          const late=g.files[counts[i]+1],n=+late.slice(5,-4);
          await writeLocalFile(folder,late,job.rows[n-1].tag+' 迟到的初译。');
          seen.add(late);
        }
        lanes.push({name:g.name,damaged,pending:g.files.filter(f=>!seen.has(f))});
      }
      return {lanes,run:r.name};
    }""")


def snapshot(p):
    # Compare both trees in the disposable browser filesystem, including inputs,
    # malformed files, old glossary, directory layout and original timestamps.
    return p.evaluate(r"""async()=>{
      const body={},terms={},backups={},prefix=activeTranslationRun().name+'/';
      async function walk(dir,path){
        for await(const entry of dir.values()){
          const key=path+entry.name;
          if(entry.kind==='directory'){await walk(entry,key+'/');continue}
          const file=await entry.getFile(),bytes=await file.arrayBuffer();
          const hash=await roundTermHash(bytes);
          if(key.startsWith(prefix+'术语备份_'))backups[key]=hash;
          else if(key.startsWith(prefix)&&key.endsWith('/output/glossary.tsv'))
            terms[key.split('/')[1]]={hash,text:await file.text(),time:file.lastModified};
          else body[key]=[hash,file.lastModified];
        }
      }
      await walk(await navigator.storage.getDirectory(),'');
      return {body,terms,backups};
    }""")


def check_lanes(dialog, data, limit):
    expect(dialog.locator('.taskLane')).to_have_count(5, timeout=30000)
    for i, expected in enumerate(data['lanes']):
        lane = dialog.locator('.taskLane').nth(i)
        lane.locator('.laneCopy').click()
        expect(lane.locator('.laneCopied')).to_be_visible(timeout=30000)
        expect(lane).to_contain_text(expected['name'])
        expect(lane.locator('.laneIssues')).to_contain_text(expected['damaged'])
        expect(lane.locator('.laneCopy')).to_be_enabled()
        text = lane.locator('textarea').input_value()
        assert re.findall(r'part_\d+\.txt', text) == expected['pending'][:limit], (i, text)
        assert '米娜' not in text and '美娜' not in text
        assert '尚未写完' not in text


def check_terms(before, after, data):
    assert before['body'] == after['body'], 'A source, translation or original glossary changed'
    assert len(before['terms']) == len(after['terms']) == 5
    assert len(after['backups']) == 5
    for i, lane in enumerate(data['lanes']):
        name = lane['name']
        backups = [value for key, value in after['backups'].items()
                   if key.startswith(data['run'] + '/') and key.endswith('/' + name + '.tsv')]
        assert backups == [before['terms'][name]['hash']], name
        rows = [line.split('\t') for line in after['terms'][name]['text'].splitlines()[1:] if line]
        pairs = [(r[0], r[1]) for r in rows]
        for entry in [('リナ', '莉娜'), ('月の森', '月影森林'), ('朝の星', '晨星'), ('光の町', '光之镇')]:
            assert pairs.count(entry) == 1, (name, pairs)
        # Unresolved names stay local. Neither spelling leaks to a third lane.
        assert [v for k, v in pairs if k == 'ミナ'] == {0: ['米娜'], 1: ['美娜']}.get(i, [])


def main():
    assert PAGE.read_text(encoding='utf8') == render()
    chrome = Path(os.environ.get('PROGRAMFILES', 'C:/Program Files'))/'Google/Chrome/Application/chrome.exe'
    with sync_playwright() as pw:
        b = pw.chromium.launch(executable_path=str(chrome) if chrome.exists() else None, headless=True)
        rows = [f'リナとミナ、月の森で朝の星を見よう。第{i:03}夜。' for i in range(1, 907)]
        p, errors = start(b, rows, 1)
        p.set_default_timeout(30000)
        data = seed(p)
        assert min(len(l['pending']) for l in data['lanes']) >= 20
        before = snapshot(p)
        p.evaluate("Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.lastCopy=text}}})")
        amount = reveal(p, '#translationLanes .batchAmount', 'Send')
        dialog = p.locator('#translationLanes')
        expect(amount).to_have_value('100')
        amount.fill('20')
        dialog.locator('.batchApply').click()
        check_lanes(dialog, data, 20)
        after = snapshot(p)
        check_terms(before, after, data)
        assert p.evaluate("termConflicts.some(t=>t.source==='ミナ')")
        amount.fill('7')
        dialog.locator('.batchApply').click()
        check_lanes(dialog, data, 7)
        assert snapshot(p) == after, 'An unchanged second sync must not rewrite the glossaries'
        p.reload()
        open_project(p)
        wait_until(p, "termConflicts.some(t=>t.source==='ミナ')")
        assert snapshot(p)['body'] == before['body']
        assert not errors, errors
        b.close()
        print('PASS restored five-lane retry, 100 to 20 to 7, stale gaps, term backups, deferred conflicts')


if __name__ == '__main__':
    main()
