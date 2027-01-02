"""Exercise account handoff entirely in a disposable, offline browser profile."""
import os
import re
from pathlib import Path

from playwright.sync_api import expect, sync_playwright
from test_page import PAGE, render
from test_parallel import start
from ui_steps import open_project, reveal, run_action, wait_until


def snapshot(p):
    """Compare all inputs, outputs, manifests, glossary files and timestamps."""
    return p.evaluate("""async()=>{
      const tree={};
      async function visit(dir,path){
        for await(const h of dir.values()){
          const key=path+h.name;
          if(h.kind==='directory'){tree[key+'/']=null;await visit(h,key+'/');continue}
          const f=await h.getFile();
          tree[key]=[f.lastModified,Array.from(new Uint8Array(await f.arrayBuffer()))];
        }
      }
      await visit(await navigator.storage.getDirectory(),'');
      return tree;
    }""")


def seed(p, retry):
    if retry:
        run_action(p, '#folder', 'Source')
        p.evaluate(r"""async()=>{
          await writeLocalFile(folder,'part_0001.txt',job.rows[0].tag+' 这是初译中应当保留的一行。');
          await writeLocalFile(folder,'glossary.tsv','原文\t译名\t备注\nリナ\t莉娜\t人名\n');
        }""")
        run_action(p, '#readNow', 'Send')
        reveal(p, '#continueWorkers', 'Check', 'repairOptions').fill('3')
        p.fill('#continueBatchSize', '4')
        run_action(p, '#parallelContinue', 'Check')
        # Restoring an existing project must not require a new split or directory.
        wait_until(p, "async ()=>(await library('get',linked.name))?.links?.length===1")
        p.reload()
        open_project(p)
    else:
        p.fill('#startBatchSize', '4')
        run_action(p, '#parallelStart', 'Source')
    groups = p.evaluate(r"""async()=>{
      const run=activeTranslationRun();
      const groups=run.parallel.groups;
      const translated=['今夜的星星可真亮啊','快看那颗流星','明天再一起去吧'];
      window.emit=async(i,j,broken=false)=>{
        const g=groups[i],key=g.files[j],n=Number(key.slice(5,-4));
        const out=await(await run.dir.getDirectoryHandle(g.name)).getDirectoryHandle('output');
        const line=job.rows[n-1].tag+' 莉娜，'+translated[i]+'！第'+String(n).padStart(3,'0')+'夜。';
        await writeLocalFile(out,key,broken?'[尚未写完':line);
      };
      await emit(0,0);await emit(0,2);
      await emit(1,0);await emit(1,2,true);
      for(let j=0;j<4;j++)await emit(2,j);
      const out=await(await run.dir.getDirectoryHandle(groups[2].name)).getDirectoryHandle('output');
      const terms=await(await(await out.getFileHandle('glossary.tsv')).getFile()).text();
      await writeLocalFile(out,'glossary.tsv',terms.trimEnd()+'\n月の森\t月影森林\t地名\n');
      return groups.map(g=>g.files);
    }""")
    assert [len(g) for g in groups] == [6, 6, 6], groups
    # Never change the user's real clipboard in an offline test.
    p.evaluate("""()=>{
      Object.defineProperty(navigator,'clipboard',{value:{writeText:async t=>{window.lastCopy=t}}});
    }""")
    return groups


def preview(p,i):
    card=p.locator('#translationLanes .taskLane').nth(i)
    if not card.locator('details').evaluate('d=>d.open'):
        card.locator('summary').click()
    wait_until(p,'i=>!writing && !!document.querySelectorAll("#translationLanes .taskLane textarea")[i].value',arg=i)
    return card.locator('textarea').input_value()


def check_handoff(browser, retry):
    rows = [f'リナ、月の森で今夜はどんな星が見えるの？第{i:03}夜。'
            for i in range(1, 19 + int(retry))]
    p, errors = start(browser, rows, 1)
    groups = seed(p, retry)
    before = snapshot(p)
    reveal(p,'#translationLanes .batchAmount','Send')
    cards=p.locator('#translationLanes .taskLane')
    expect(cards.first.locator('button.laneCopy')).to_be_enabled()
    for i,indices in enumerate([[1,3,4,5],[1,3,4,5],[4,5]]):
        text=preview(p,i)
        assert re.findall(r'part_\d+\.txt',text)==[groups[i][j] for j in indices]
        assert ('月影森林' in text)==(i==2) and '尚未写完' not in text and '覆盖' in text
        assert ['今夜的星星','那颗流星','明天再一起去吧'][i] in text
    assert before==snapshot(p),'Preview must be read-only'
    # A file arriving after preview is never copied, even before manual refresh.
    p.evaluate('()=>emit(0,1)')
    cards.first.locator('button.laneCopy').click()
    wait_until(p,'!writing && !!window.lastCopy')
    assert re.findall(r'part_\d+\.txt',p.evaluate('window.lastCopy'))==groups[0][3:]
    # Clipboard rejection must offer the actual checked prompt for Ctrl+C.
    p.evaluate("()=>{navigator.clipboard.writeText=async()=>{throw Error('denied')}}")
    cards.nth(1).locator('button.laneCopy').click()
    expect(cards.nth(1)).to_contain_text('Ctrl+C')
    assert p.evaluate("""()=>document.activeElement.selectionEnd===document.activeElement.value.length""")
    p.evaluate('async()=>{for(let i=0;i<3;i++)for(const j of [1,3,4,5])await emit(i,j)}')
    run_action(p,'#readNow','Send')
    reveal(p,'#translationLanes .batchAmount','Send')
    for i in range(3):
        expect(cards.nth(i).locator('button.laneCopy')).to_be_disabled()
        assert not cards.nth(i).locator('textarea').input_value()
    assert not errors,errors
    p.close()
    print('PASS', 'restored retry' if retry else 'parallel start','preview, gaps, styles, clipboard fallback, no duplicate assignment')


def check_stale_and_prior(browser):
    rows = [f'リナ、月の森で今夜はどんな星が見えるの？第{i:03}夜。' for i in range(1, 20)]
    p, errors = start(browser, rows, 1)
    groups = seed(p, True)
    p.evaluate(r"""async name=>{
      const run=activeTranslationRun(),n=Number(name.slice(5,-4));
      await writeLocalFile(folder,name,job.rows[n-1].tag+' 初译稍后写入。');
      const dir=await(await run.dir.getDirectoryHandle(run.parallel.groups[0].name)).getDirectoryHandle('output');
      const before=await(await(await dir.getFileHandle('glossary.tsv')).getFile()).text();
      await writeLocalFile(dir,'glossary.tsv',before.trimEnd()+'\n月の森\t月光森林\t另一种译法\n月の森で\t月影之森\thttps://example.com\n');
    }""",groups[0][1])
    before=snapshot(p)
    amount=reveal(p,'#translationLanes .batchAmount','Send')
    text=preview(p,0)
    assert re.findall(r'part_\d+\.txt',text)==groups[0][3:]
    assert '月光森林' in text and all(t not in text for t in ('月影森林','月影之森','example.com'))
    assert before==snapshot(p)
    amount.fill('1')
    card=p.locator('#translationLanes .taskLane').first
    card.locator('button.laneCopy').click()
    wait_until(p,'!writing && !!window.lastCopy')
    assert re.findall(r'part_\d+\.txt',p.evaluate('window.lastCopy'))==[groups[0][3]]
    assert p.evaluate('monitorFor(activeTranslationRun()).size===1 && !termConflicts.length')
    # Simulate an output created during a scan. Nothing stale reaches the clipboard.
    p.evaluate("""()=>{
       window.lastCopy=null;
       const scan=scanTaskProgress;
       scanTaskProgress=async(...args)=>{const data=await scan(...args);await emit(0,3);return data};
    }""")
    card.locator('button.laneCopy').click()
    expect(card).to_contain_text('未复制')
    assert p.evaluate('!window.lastCopy')
    assert not errors,errors
    p.close()
    print('PASS late original, changing files, private terms and URL exclusion, directly typed batch amount')


def check_damaged_glossary(browser):
    rows = [f'リナ、月の森で今夜はどんな星が見えるの？第{i:03}夜。' for i in range(1, 19)]
    p, errors = start(browser, rows, 1)
    groups = seed(p, False)
    p.evaluate(r"""async()=>{
      const run=activeTranslationRun(),out=await(await run.dir.getDirectoryHandle('任务01')).getDirectoryHandle('output');
      await writeLocalFile(out,'glossary.tsv','原文\t译名\t备注\n月の森\t月光森林\t地名\n断线残缺');
    }""")
    before=snapshot(p)
    reveal(p,'#translationLanes .batchAmount','Send')
    card=p.locator('#translationLanes .taskLane').first
    card.locator('.laneCopy').click()
    wait_until(p,'!writing && !!window.lastCopy')
    text=p.evaluate('window.lastCopy')
    assert re.findall(r'part_\d+\.txt',text)==[groups[0][j] for j in [1,3,4,5]]
    assert '不写入' in text and all(t not in text for t in ('月影森林','月光森林','断线残缺'))
    assert snapshot(p)==before
    assert not errors,errors
    p.close()
    print('PASS interrupted glossary, isolated fallback, no writes or sibling imports')


def main():
    assert PAGE.read_text(encoding='utf8') == render()
    chrome = Path(os.environ.get('PROGRAMFILES', 'C:/Program Files'))/'Google/Chrome/Application/chrome.exe'
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=str(chrome) if chrome.exists() else None, headless=True)
        check_handoff(browser, False)
        check_handoff(browser, True)
        check_stale_and_prior(browser)
        check_damaged_glossary(browser)
        browser.close()


if __name__ == '__main__':
    main()
