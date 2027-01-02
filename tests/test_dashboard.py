"""Offline dashboard checks. All handles point into a disposable browser profile."""
import os
import re
from pathlib import Path

from playwright.sync_api import expect, sync_playwright
from test_page import PAGE, render
from test_parallel import start
from ui_steps import open_project, reveal, run_action, wait_until


LANES = '#translationLanes .taskLane'
TERMS = ['リナ\t莉娜\t人名', 'ミナ\t米娜\t人名', 'ユキ\t小雪\t人名', 'マキ\t真希\t人名']


def outputs(p):
    """Read actual files, including the original serial output for comparison."""
    return p.evaluate("""async()=>{
      const snapshot=async dir=>{
        const files={};
        for await(const h of dir.values())if(h.kind==='file')files[h.name]=await (await h.getFile()).text();
        return files;
      };
      const snapshots=[await snapshot(folder)];
      if(links.length)for(const name of ['任务01','任务02','任务03']){
        const child=await links.at(-1).dir.getDirectoryHandle(name);
        snapshots.push(await snapshot(await child.getDirectoryHandle('output')));
      }
      return snapshots;
    }""")


def check_batch(p, groups, offset, size):
    lanes = p.locator(LANES)
    expect(lanes).to_have_count(3)
    for i, files in enumerate(groups):
        lane = lanes.nth(i)
        expect(lane.locator('select')).to_have_count(0)
        lane.locator('summary').click()
        wait_until(p, 'i=>!!document.querySelectorAll("#translationLanes .taskLane textarea")[i].value&&!writing', arg=i)
        text = lane.locator('textarea').input_value()
        lane.locator('summary').click()
        # The command must bound the range within this worker's own manifest.
        expected = files[offset:offset + size]
        names = list(dict.fromkeys(re.findall(r'part_\d+\.txt', text)))
        assert names == expected and f'任务{i + 1:02}' in text, (expected, text)


def first_round(p):
    return p.evaluate(r"""async terms=>{
      const groups=[];
      for(const [i,term] of terms.entries()){
        const child=await links.at(-1).dir.getDirectoryHandle('任务0'+(i+1));
        const input=await child.getDirectoryHandle('input'),out=await child.getDirectoryHandle('output');
        const files=[];
        for await(const name of input.keys())files.push(name);
        groups.push(files.sort());
        const seed=await (await (await out.getFileHandle('glossary.tsv')).getFile()).text();
        if(!seed.includes('リナ\t莉娜'))throw Error('missing original term in '+child.name);
        for(const name of files.slice(0,2)){
          const text=await (await (await input.getFileHandle(name)).getFile()).text();
          const body=text.split('<textarea>').at(-1).split('</textarea>')[0].trim();
          await writeLocalFile(out,name,body.replace('リナの旅','莉娜旅行'));
        }
        await writeLocalFile(out,'glossary.tsv',seed.trimEnd()+'\n'+term+'\n');
      }
      return groups;
    }""", TERMS[1:])


def dashboard(browser):
    rows = [f'リナの旅{i:03}。' for i in range(1, 13)]
    p, errors = start(browser, rows, 1)
    run_action(p, '#folder', 'Source')
    p.evaluate(r"""async term=>{
      await writeLocalFile(folder,'part_0001.txt',job.rows[0].tag+' 保留001。');
      await writeLocalFile(folder,'glossary.tsv','原文\t译名\t备注\n'+term+'\n');
    }""", TERMS[0])
    original = outputs(p)[0]
    run_action(p, '#readNow', 'Send')
    reveal(p, '#continueWorkers', 'Check').fill('3')
    p.fill('#continueBatchSize', '2')
    run_action(p, '#parallelContinue', 'Check')
    assert p.evaluate('links.length===1 && result.found.size===1')
    groups = p.evaluate('links.at(-1).parallel.groups.map(g=>g.files)')
    assert sum(groups, []) == [f'part_{i:04}.txt' for i in range(2, 13)]
    assert sorted(map(len, groups)) == [3, 4, 4]
    check_batch(p, groups, 0, 2)
    assert first_round(p) == groups
    before = outputs(p)
    run_action(p, '#readNow', 'Send')
    assert p.evaluate('stage==="Check" && result.found.size===7 && glossaryTerms.length===1')
    assert outputs(p) == before, 'reading must not update worker glossaries'
    expect(p.locator('.roundSync,.roundStopped,.roundPanel')).to_have_count(0)
    assert before[0] == original
    print('PASS serial continuation, independent first batches, no live glossary imports')

    amount = reveal(p, '#translationLanes .batchAmount', 'Send')
    expect(amount).to_have_value('2')
    check_batch(p, groups, 2, 2)
    amount.fill('1')
    run_action(p, '#translationLanes .batchApply')
    check_batch(p, groups, 2, 1)
    # The next-files preview must not create another backup or edit a draft.
    assert outputs(p) == before
    wait_until(p, "async ()=>(await library('get',linked.name))?.links?.[0]?.parallel?.batchSize===1")
    p.reload()
    open_project(p)
    assert p.evaluate("result.found.size===7 && result.found.get(1)==='保留001。' && links.length===1")
    expect(reveal(p, '#translationLanes .batchAmount', 'Send')).to_have_value('1')
    check_batch(p, groups, 2, 1)
    print('PASS adjusted next batches and restored dashboard from recent projects')

    # An incomplete output should be detected without committing a new scan.
    i = next(i for i, group in enumerate(groups) if len(group) == 4)
    bad = groups[i][2]
    p.evaluate("""async ([i,name])=>{
      const child=await links.at(-1).dir.getDirectoryHandle('任务0'+(i+1));
      await writeLocalFile(await child.getDirectoryHandle('output'),name,'[incomplete');
      window.savedResult=result;
    }""", [i, bad])
    snapshot = outputs(p)
    p.click('#translationLanes .monitorRefresh')
    # A filename in the range selector or command alone is not a warning.
    wait_until(p, """([selector,i,bad])=>{
      const lane=document.querySelectorAll(selector)[i]?.cloneNode(true);
      if(!lane)return false;
      lane.querySelectorAll('select,textarea').forEach(el=>el.remove());
      return lane.textContent.includes(bad);
    }""", arg=[LANES, i, bad])
    assert p.evaluate('result===window.savedResult && result.found.size===7 && !result.notices.length')
    assert outputs(p) == snapshot and snapshot[0] == original
    assert not errors, errors
    p.close()
    print('PASS monitoring catches malformed files without changing the draft or outputs')


def multiple_rounds(browser):
    p, errors = start(browser, [f'ミナの旅{i:03}。' for i in range(1, 16)], 1)
    p.fill('#startBatchSize', '2')
    run_action(p, '#parallelStart', 'Source')
    p.evaluate(r"""()=>{
      const base=Date.now();
      window.t=0;Date.now=()=>base+window.t;
      window.produce=async(i,begin,end,term='')=>{
        const group=linked.parallel.groups[i];
        const out=await(await linked.dir.getDirectoryHandle(group.name)).getDirectoryHandle('output');
        for(const key of group.files.slice(begin,end)){
          const n=+key.slice(5,-4);
          await writeLocalFile(out,key,job.rows[n-1].tag+' 旅行'+n+'。');
        }
        if(term){
          const handle=await out.getFileHandle('glossary.tsv');
          await writeLocalFile(out,'glossary.tsv',(await(await handle.getFile()).text())+term+'\r\n');
        }
      };
    }""")

    def tick(ms=30000):
        p.evaluate('ms=>{window.t+=ms;monitorTick()}', ms)
        wait_until(p, '!monitorFor(linked).busy')

    tick()
    p.evaluate(r"""async()=>{
      await produce(0,0,2,'ミナ\t米娜\t人名');
      await produce(1,0,2,'ミナ\t美娜\t人名');
    }""")
    tick()
    assert p.evaluate('monitorFor(linked).completed.size===4&&!result')
    assert '份/分' in p.inner_text('#translationLanes .monitorMetrics')
    expect(p.locator('#translationLanes .roundSync')).to_have_count(0)
    tick(310000)
    stale = p.locator(LANES).nth(2)
    assert '未更新' in stale.inner_text()
    expect(stale.locator('.laneCopy')).to_contain_text('接续指令')
    expect(stale).to_contain_text('确认本组停写')
    # While a sibling is stalled or even inaccessible, an active worker can
    # obtain a fresh assignment. An already-created file gets no second copy.
    p.evaluate("""async()=>{
      await produce(0,2,3);
      const proto=FileSystemDirectoryHandle.prototype,original=proto.getDirectoryHandle;
      window.restoreAccess=()=>{proto.getDirectoryHandle=original};
      proto.getDirectoryHandle=function(name,...args){
        if(name==='任务02'||name==='任务03')throw Error('unexpected sibling access');
        return original.call(this,name,...args)
      };
      Object.defineProperty(navigator,'clipboard',{value:{writeText:async t=>{window.lastCopy=t}}});
    }""")
    p.click('#translationLanes .monitorRefresh')
    wait_until(p, '!monitorFor(linked).busy')
    assert p.evaluate('monitorFor(linked).completed.size===5 && monitorFor(linked).unavailable.size===2')
    expect(stale).to_contain_text('读取失败')
    p.locator(LANES).first.locator('.laneCopy').click()
    wait_until(p, '!writing && !!window.lastCopy')
    assert re.findall(r'part_\d+\.txt', p.evaluate('window.lastCopy')) == ['part_0004.txt', 'part_0005.txt']
    p.evaluate('restoreAccess()')
    p.evaluate('()=>produce(2,0,2)')
    p.uncheck('#translationLanes .autoMonitor')
    tick()
    assert p.evaluate('monitorFor(linked).completed.size===5')
    p.check('#translationLanes .autoMonitor')
    wait_until(p, '!monitorFor(linked).busy')
    assert p.evaluate('monitorFor(linked).completed.size===7&&!result&&!termConflicts.length&&!monitorFor(linked).unavailable.size')
    expect(p.locator(LANES).first.locator('.laneCopy')).to_be_enabled()
    p.evaluate("async()=>{await produce(0,3,4);for(let i=1;i<3;i++)await produce(i,2,4)}")
    tick()
    assert p.evaluate('monitorFor(linked).completed.size===12&&!termConflicts.length')
    p.evaluate("async()=>{for(let i=0;i<3;i++)await produce(i,4,5)}")
    tick()
    assert p.evaluate('monitorFor(linked).completed.size===15&&!termConflicts.length')
    run_action(p, '#readNow','Send')
    assert p.evaluate('result.ok&&result.found.size===15&&termConflicts.some(t=>t.source==="ミナ")')
    assert not errors,errors
    p.close()
    print('PASS three rounds, conflicts, metrics, stalled tasks, pause/resume and final short batch')


def main():
    assert PAGE.read_text(encoding='utf8') == render()
    chrome = Path(os.environ.get('PROGRAMFILES', 'C:/Program Files'))/'Google/Chrome/Application/chrome.exe'
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=str(chrome) if chrome.exists() else None, headless=True)
        dashboard(browser)
        multiple_rounds(browser)
        browser.close()


if __name__ == '__main__':
    main()
