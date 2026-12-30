"""Five simulated conversations in a disposable origin. No real Gemini task."""
import os
from pathlib import Path

from playwright.sync_api import expect, sync_playwright
from test_page import PAGE, render
from test_parallel import start
from ui_steps import run_action, open_project, reveal, wait_until


def setup(browser, total=25):
    p, errors = start(browser, [f'リナの旅{i:03}。' for i in range(1, total+1)], 1)
    p.fill('#workers','5')
    p.fill('#startBatchSize','2')
    run_action(p,'#parallelStart','Source')
    init(p)
    return p, errors


def init(p):
    p.evaluate(r"""()=>{
      window.out=async i=>(await linked.dir.getDirectoryHandle(linked.parallel.groups[i].name)).getDirectoryHandle('output');
      window.read=async(d,name)=>(await(await d.getFileHandle(name)).getFile()).text();
      window.gate=async i=>(await linked.dir.getDirectoryHandle(linked.parallel.groups[i].name)).getDirectoryHandle('relay_'+linked.relay.id);
      window.reply=async(i,mode='',term='')=>{
        const relay=await gate(i),output=await out(i);
        const go=JSON.parse(await read(relay,relayGo(linked.relay.round)));
        if(go.end)return;
        for(const file of go.files){
          const n=+file.slice(5,-4);
          const answer=mode==='broken'?'[broken':job.rows[n-1].tag+' 译文'+n+'。';
          await writeLocalFile(output,file,answer);
        }
        if(term)await writeLocalFile(output,'glossary.tsv',(await read(output,'glossary.tsv'))+term+'\r\n');
        if(mode==='stale')go.example.code='old';
        if(mode!=='absent')await writeLocalFile(relay,go.receipt,JSON.stringify(go.example));
      };
      window.pulse=async()=>{await relayTick();return [linked.relay?.phase,linked.relay?.round,monitorFor(linked).relayError]};
    }""")


def arm(p, all_batches=True):
    p.click('#translationLanes .relayControls summary')
    expect(p.locator('.relayStart')).to_be_disabled()
    if all_batches:
        p.select_option('.relayLimit','all')
    p.check('.relayStopped')
    run_action(p,'.relayStart')
    assert p.evaluate('linked.relay?.phase==="waiting"'),p.inner_text('.relayControls')


def full(browser):
    p, errors=setup(browser)
    p.evaluate("async()=>writeLocalFile(await out(0),'part_0001.txt',job.rows[0].tag+' 早先已有。')")
    arm(p)
    assert p.evaluate('linked.relay.queues[0].length===4&&linked.relay.queues[0][0]==="part_0002.txt"')
    assert p.evaluate("Array.from(document.querySelectorAll('#translationLanes .taskLane textarea')).every(el=>el.value.includes('relay_'+linked.relay.id)&&el.value.includes('go_0001.json'))")
    p.evaluate(r"""async()=>{for(let i=0;i<4;i++)await reply(i,'','名前'+i+'\t名字'+i+'\t人名')}""")
    assert p.evaluate('pulse()')[:2]==['waiting',1]
    assert p.evaluate("async()=>await relayRead(await gate(0),'go_0002.json')===null")
    p.evaluate('reply(4)')
    assert p.evaluate('pulse()')[:2]==['waiting',2], p.inner_text('.relayControls')
    assert p.evaluate(r"""async()=>{
      for(let i=0;i<5;i++){
        const d=await gate(i);
        const table=await read(d,'terms_0002.tsv');
        if(!table.includes('名前0\t名字0')||!table.includes('名前3\t名字3'))return false;
        if((await read(await out(i),'glossary.tsv')).includes('名字'+((i+1)%4)))return false;
      }
      return (await read(await out(0),'part_0001.txt')).includes('早先已有');
    }""")
    run_action(p,'.relayPause')
    p.evaluate('async()=>{for(let i=0;i<5;i++)await reply(i)}')
    assert p.evaluate('pulse()')[:2]==['waiting',2]
    p.reload()
    open_project(p)
    init(p)
    reveal(p,'#translationLanes','Send')
    assert not p.evaluate('!!monitorFor(linked).relayArmed')
    assert p.evaluate('pulse()')[:2]==['waiting',2]
    run_action(p,'.relayResume')
    assert p.evaluate('linked.relay.round===3 && linked.relay.packets[0].end'),p.inner_text('.relayControls')
    p.evaluate('async()=>{for(let i=1;i<5;i++)await reply(i)}')
    assert p.evaluate('pulse()')[:2]==['complete',4],p.inner_text('.relayControls')
    assert p.evaluate("async()=>JSON.parse(await read(await gate(1),'go_0004.json')).end")
    run_action(p,'#readNow')
    assert p.evaluate('result.ok&&result.found.size===25&&glossaryTerms.length===4')
    assert not errors, errors
    p.close()
    print('PASS 5-way, no premature release, 3 rounds, earlier file retained, common terms, pause, reload, final shorter lanes')


def interrupt(browser,mode):
    p,errors=setup(browser)
    arm(p,False)
    p.evaluate(r"""async mode=>{
      for(let i=0;i<5;i++)await reply(i,i===0?mode:'',mode==='conflict'?'名前\t名字'+i+'\t人物':'');
    }""",mode)
    phase,n,problem=p.evaluate('pulse()')
    if mode=='conflict':
        assert n==2 and phase=='waiting' and not problem,(phase,n,problem)
        assert p.evaluate("async()=>!(await relayRead(await gate(0),'terms_0002.tsv')).includes('名前')")
        assert p.evaluate('termConflicts.length===4')
        p.click('.relayConflicts')
        expect(p.locator('#termTab')).to_have_value('conflicts')
        while p.evaluate('termConflicts.length'):
            p.locator('#termRows button').nth(1).click()
        assert p.evaluate('linked.relay.round===2'),p.inner_text('.relayControls')
        p.evaluate('async()=>{for(let i=0;i<5;i++)await reply(i)}')
        assert p.evaluate('pulse()')[:2]==['complete',3]
        assert p.evaluate('async()=>await relayRead(await out(4),"part_0025.txt")===null')
    else:
        assert n==1 and phase=='waiting' and problem,(phase,n,problem)
        assert p.evaluate("async()=>await relayRead(await gate(0),'go_0002.json')===null")
        run_action(p,'.relayStop')
        assert p.evaluate("async()=>linked.relay.phase==='stopped'&&!!(await read(await gate(0),'STOP.txt'))")
    assert not errors,errors
    p.close()
    print('PASS', 'defer conflict and continue' if mode=='conflict' else 'pause on '+mode)


def main():
    assert PAGE.read_text(encoding='utf8')==render()
    chrome=Path(os.environ.get('PROGRAMFILES','C:/Program Files'))/'Google/Chrome/Application/chrome.exe'
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=str(chrome) if chrome.exists() else None,headless=True)
        full(browser)
        for mode in ['broken','stale','conflict']:
            interrupt(browser,mode)
        browser.close()


if __name__=='__main__':
    main()
