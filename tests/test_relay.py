"""Five simulated conversations in a disposable origin. No real Gemini task."""
import os
from pathlib import Path

from playwright.sync_api import expect, sync_playwright
from test_page import PAGE, render
from test_parallel import start
from ui_steps import run_action, open_project, reveal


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
      window.gate=async(i,id=linked.relay.lanes[i].id)=>
        (await linked.dir.getDirectoryHandle(linked.parallel.groups[i].name)).getDirectoryHandle('relay_'+id);
      window.reply=async(i,mode='',term='')=>{
        const relay=await gate(i),output=await out(i);
        const go=JSON.parse(await read(relay,relayGo(linked.relay.lanes[i].round)));
        if(go.end)return;
        for(const file of go.files){
          const n=+file.slice(5,-4);
          const answer=mode==='broken'?'[broken':job.rows[n-1].tag+' 译文'+n+'。';
          await writeLocalFile(output,file,answer);
          if(mode==='partial')return;
        }
        if(term)await writeLocalFile(output,'glossary.tsv',(await read(output,'glossary.tsv'))+term+'\r\n');
        if(mode==='stale')go.example.code='old';
        if(mode!=='absent')await writeLocalFile(relay,go.receipt,JSON.stringify(go.example));
      };
      window.pulse=async()=>{await relayTick();return [linked.relay?.phase,linked.relay.lanes.map(l=>l.round),monitorFor(linked).relayError]};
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
    assert p.evaluate('linked.relay.lanes[0].queue.join()==="part_0002.txt,part_0003.txt,part_0004.txt,part_0005.txt"')
    assert p.evaluate("Array.from(document.querySelectorAll('#translationLanes .taskLane textarea')).every(el=>el.value.includes('relay_'+linked.relay.id)&&el.value.includes('go_0001.json'))")
    expect(p.locator('.relayShared')).to_be_visible()
    p.evaluate(r"""async()=>{for(let i=0;i<4;i++)await reply(i,'','名前'+i+'\t名字'+i+'\t人名')}""")
    assert p.evaluate('pulse()')[:2]==['waiting',[2,2,2,2,1]]
    expect(p.locator('.relayShared')).to_be_hidden()
    assert p.evaluate("async()=>await relayRead(await gate(4),'go_0002.json')===null")
    assert p.evaluate('!glossaryTerms.length')
    p.evaluate('reply(4)')
    assert p.evaluate('pulse()')[:2]==['waiting',[2]*5], p.inner_text('.relayControls')
    assert p.evaluate(r"""async()=>{
      for(let i=0;i<5;i++){
        const d=await gate(i);
        for await(const entry of d.values())if(entry.name.endsWith('.tsv'))return false;
        if(JSON.parse(await read(d,'go_0002.json')).terms!=='output/glossary.tsv')return false;
        const terms=await read(await out(i),'glossary.tsv');
        for(let j=0;j<4;j++)if(terms.includes('名字'+j)!==(i===j))return false;
      }
      return (await read(await out(0),'part_0001.txt')).includes('早先已有');
    }""")
    run_action(p,'.relayPause')
    p.evaluate('async()=>{for(let i=0;i<5;i++)await reply(i)}')
    assert p.evaluate('pulse()')[:2]==['waiting',[2]*5]
    p.reload()
    open_project(p)
    init(p)
    reveal(p,'#translationLanes','Send')
    assert not p.evaluate('!!monitorFor(linked).relayArmed')
    assert p.evaluate('pulse()')[:2]==['waiting',[2]*5]
    run_action(p,'.relayResume')
    assert p.evaluate('linked.relay.lanes.every(l=>l.round===3) && linked.relay.lanes[0].packet.end'),p.inner_text('.relayControls')
    p.evaluate('async()=>{for(let i=1;i<5;i++)await reply(i)}')
    assert p.evaluate('pulse()')[:2]==['complete',[3,4,4,4,4]],p.inner_text('.relayControls')
    assert p.evaluate("async()=>JSON.parse(await read(await gate(1),'go_0004.json')).end")
    run_action(p,'#readNow')
    assert p.evaluate('result.ok&&result.found.size===25&&glossaryTerms.length===4')
    assert not errors, errors
    p.close()
    print('PASS 5 workers, uneven rounds, existing files retained, independent terms, pause, reload, final import')


def interrupt(browser,mode):
    p,errors=setup(browser)
    arm(p,False)
    p.evaluate(r"""async mode=>{
      for(let i=0;i<5;i++)await reply(i,i===0?mode:'',mode==='conflict'?'名前\t名字'+i+'\t人物':'');
    }""",mode)
    phase,n,problem=p.evaluate('pulse()')
    assert not problem and phase=='waiting',(phase,n,problem)
    if mode=='conflict':
        assert n==[2]*5
        assert p.evaluate('!termConflicts.length&&!glossaryTerms.length')
        p.evaluate('async()=>{for(let i=0;i<5;i++)await reply(i)}')
        assert p.evaluate('pulse()')[:2]==['complete',[3]*5]
        assert p.evaluate('async()=>await relayRead(await out(4),"part_0025.txt")===null')
    else:
        assert n==[1,2,2,2,2],(phase,n,problem)
        assert p.evaluate('!!linked.relay.lanes[0].error')==(mode in ['broken','stale'])
        assert p.evaluate("async()=>await relayRead(await gate(0),'go_0002.json')===null")
        if mode=='absent':
            # Restarting the two-batch trial must not silently add part 5.
            p.locator('.relayLaneStopped').first.check()
            run_action(p,'#translationLanes .taskLane:first-child .relayRecover')
            assert p.evaluate("linked.relay.lanes[0].queue.join()==='part_0003.txt,part_0004.txt'")
        run_action(p,'.relayStop')
        assert p.evaluate("async()=>linked.relay.phase==='stopped'&&!!(await read(await gate(0),'STOP.txt'))")
    assert not errors,errors
    p.close()
    print('PASS independent workers with',mode)


def recover(browser):
    p,errors=setup(browser)
    first=p.locator('#translationLanes .taskLane').first
    first.locator('.laneAmount').fill('3')
    first.locator('.laneAmount').blur()
    arm(p)
    p.evaluate(r"""async()=>{
      window.oldId=linked.relay.id;
      await reply(0,'partial');
      for(let i=1;i<5;i++)await reply(i);
    }""")
    assert p.evaluate('pulse()')[:2]==['waiting',[1,2,2,2,2]]
    expect(first.locator('.relayRecover')).to_be_disabled()
    first.locator('.relayLaneStopped').check()
    run_action(p,'#translationLanes .taskLane:first-child .relayRecover')
    assert p.evaluate(r"""async()=>{
      const [s,...rest]=linked.relay.lanes;
      return s.id!==oldId&&rest.every(l=>l.id===oldId&&l.round===2)&&
        !!(await read(await gate(0,oldId),'STOP.txt'))&&
        !(await relayRead(await gate(1),'STOP.txt'))&&
        s.packet.files.join()==='part_0002.txt,part_0003.txt,part_0004.txt'&&
        (await read(await out(0),'part_0001.txt')).includes('译文1。');
    }"""),first.inner_text()
    assert p.evaluate("document.querySelector('#translationLanes .taskLane textarea').value.includes('relay_'+linked.relay.lanes[0].id)")
    p.evaluate(r"""async()=>{
      const stale=await gate(0,oldId);
      const old=JSON.parse(await read(stale,'go_0001.json'));
      await writeLocalFile(stale,old.receipt,JSON.stringify(old.example));
      await reply(2);
    }""")
    assert p.evaluate('pulse()')[:2]==['waiting',[1,2,3,2,2]]
    p.evaluate("reply(0)")
    assert p.evaluate('pulse()')[:2]==['waiting',[2,2,3,2,2]]
    assert p.evaluate("linked.relay.lanes[0].packet.files.join()==='part_0005.txt'")
    run_action(p,'.relayStop')
    assert p.evaluate("async()=>!!(await read(await gate(0),'STOP.txt'))")
    assert not errors,errors
    p.close()
    print('PASS partial write, single-worker restart, custom batch, old receipt ignored and other workers free')


def omitted_files(browser):
    # Each worker has three batches of four. Leave both interior and trailing
    # holes, including in the final batch. Never count any as written.
    p, errors = setup(browser,60)
    p.fill('#translationLanes .batchAmount','4')
    run_action(p,'#translationLanes .batchApply')
    arm(p)
    p.evaluate(r"""async()=>{
      for(let i=0;i<5;i++){
        const {packet}=linked.relay.lanes[i],output=await out(i);
        const skipped=[[1],[0,3],[0,1,2],[],[1]][i];
        for(const [j,f] of packet.files.entries()){
          if(skipped.includes(j))continue;
          const n=+f.slice(5,-4);
          const text=(i===3&&j===1?job.rows[n].tag:job.rows[n-1].tag)+' 译文'+n+'。';
          await writeLocalFile(output,f,text);
        }
        const completed=[4,2,1,4,2][i];
        const receipt={...packet.example,completed};
        await writeLocalFile(await gate(i),packet.receipt,JSON.stringify(receipt));
      }
    }""")
    # Full-count legacy and exact partial receipts work. Too many holes,
    # wrong IDs or a partial count inconsistent with disk must stop the lane.
    assert p.evaluate('pulse()')[:2]==['waiting',[2,2,1,1,1]]
    assert p.evaluate("""()=>{
      const [a,b,...rest]=linked.relay.lanes,m=monitorFor(linked);
      return a.deferred.join()==='part_0002.txt'&&b.deferred.join()==='part_0013.txt,part_0016.txt'&&
        a.packet.files[0]==='part_0005.txt'&&b.packet.files[0]==='part_0017.txt'&&
        rest.every(l=>l.error)&&!m.completed.has(a.deferred[0])&&!m.seen.has(a.deferred[0]);
    }""")
    expect(p.locator('#translationLanes .taskLane').first).to_contain_text('1 份待补')
    run_action(p,'.relayPause')
    p.reload()
    open_project(p)
    init(p)
    reveal(p,'#translationLanes','Send')
    run_action(p,'.relayResume')
    p.evaluate("async()=>{await reply(0);await reply(1)}")
    assert p.evaluate('pulse()')[:2]==['waiting',[3,3,1,1,1]]
    p.evaluate(r"""async()=>{
      const a=linked.relay.lanes[0],output=await out(0);
      for(const f of a.packet.files.slice(0,-1)){
        const n=+f.slice(5,-4);
        await writeLocalFile(output,f,job.rows[n-1].tag+' 译文'+n+'。');
      }
      await writeLocalFile(await gate(0),a.packet.receipt,JSON.stringify({...a.packet.example,completed:3}));
      await reply(1);
    }""")
    assert p.evaluate('pulse()')[:2]==['waiting',[4,4,1,1,1]]
    assert p.evaluate("""async()=>{
      const [a,b]=linked.relay.lanes;
      return a.packet.end&&b.packet.end&&a.deferred.join()==='part_0002.txt,part_0012.txt'&&
        b.deferred.join()==='part_0013.txt,part_0016.txt'&&
        !await relayRead(await out(0),'part_0002.txt')&&!await relayRead(await out(0),'part_0012.txt');
    }""")
    expect(p.locator('#translationLanes .taskLane').first).to_contain_text('2 份待补')
    run_action(p,'.relayStop')
    run_action(p,'#readNow','Send')
    assert p.evaluate('!result.ok&&!result.found.has(2)&&!result.found.has(12)&&result.found.has(11)')
    assert not errors,errors
    p.close()
    print('PASS missing 1–2 receipts, final gaps, persistence and strict validation on other lanes')


def recover_with_gap(browser):
    p, errors = setup(browser)
    arm(p)
    p.evaluate(r"""async()=>{
      const lane=linked.relay.lanes[0];
      await reply(0,'partial');
      await writeLocalFile(await gate(0),lane.packet.receipt,JSON.stringify(lane.packet.example));
    }""")
    assert p.evaluate('pulse()')[:2]==['waiting',[2,1,1,1,1]]
    p.evaluate("reply(0,'partial')")
    p.locator('.relayLaneStopped').first.check()
    run_action(p,'#translationLanes .taskLane:first-child .relayRecover')
    assert p.evaluate("""()=>{
      const lane=linked.relay.lanes[0];
      return lane.deferred.join()==='part_0002.txt'&&lane.packet.files.join()==='part_0004.txt,part_0005.txt';
    }""")
    p.evaluate('async()=>{for(let i=0;i<5;i++)await reply(i)}')
    p.evaluate('pulse()')
    for _ in range(2):
        p.evaluate('async()=>{for(let i=1;i<5;i++)await reply(i)}')
        p.evaluate('pulse()')
    assert p.evaluate("linked.relay.phase==='complete'&&monitorFor(linked).completed.size===24")
    expect(p.locator('#translationLanes .relayNote')).to_contain_text('1 份待补')
    run_action(p,'#readNow','Send')
    assert p.evaluate('!result.ok&&result.found.size===24&&!result.found.has(2)')
    reveal(p,'#translationLanes','Send')
    if not p.locator('#translationLanes .relayControls').evaluate('el=>el.open'):
        p.click('#translationLanes .relayControls summary')
    p.check('.relayStopped')
    run_action(p,'.relayStart')
    assert p.evaluate("linked.relay.lanes[0].packet.files.join()==='part_0002.txt'")
    assert p.evaluate("linked.relay.lanes[0].deferred.join()==='part_0002.txt'")
    run_action(p,'.relayStop')
    assert p.evaluate("translationQueue(monitorFor(linked),0).deferred.join()==='part_0002.txt'")
    p.check('.relayStopped')
    run_action(p,'.relayStart')
    p.locator('.relayLaneStopped').first.check()
    run_action(p,'#translationLanes .taskLane:first-child .relayRecover')
    assert p.evaluate("linked.relay.lanes[0].packet.files.join()==='part_0002.txt'")
    p.evaluate('reply(0)')
    assert p.evaluate('pulse()')[0]=='complete'
    assert p.evaluate('!linked.relay.lanes[0].deferred.length')
    expect(p.locator('#translationLanes .relayNote')).not_to_contain_text('份待补')
    run_action(p,'#readNow','Send')
    assert p.evaluate('result.ok&&result.found.size===25')
    assert not errors,errors
    p.close()
    print('PASS a previously deferred file stays out of recovery and is the only follow-up job')


def switch_with_gaps(browser):
    p,errors=setup(browser,40)
    first='#translationLanes .taskLane:first-child '
    p.evaluate("async()=>writeLocalFile(await out(0),'part_0001.txt',job.rows[0].tag+' 译文1。')")
    p.evaluate("readMonitor(monitorFor(linked),true)")
    run_action(p,first+'.gapHold')
    arm(p)
    assert p.evaluate("linked.relay.lanes[0].packet.files.join()==='part_0003.txt,part_0004.txt'")
    p.evaluate("""async()=>{
      const lane=linked.relay.lanes[0];
      await reply(0,'partial');
      await writeLocalFile(await gate(0),lane.packet.receipt,JSON.stringify({...lane.packet.example,completed:1}));
    }""")
    assert p.evaluate('pulse()')[:2]==['waiting',[2,1,1,1,1]]
    run_action(p,'.relayStop')
    p.reload()
    open_project(p)
    init(p)
    reveal(p,'#translationLanes','Send')
    assert p.evaluate("translationQueue(monitorFor(linked),0).deferred.join()==='part_0002.txt,part_0004.txt'")
    run_action(p,first+'.laneCopy')
    assert p.locator(first+'textarea').evaluate(r"el=>el.value.match(/part_\d+\.txt/g)")==['part_0005.txt','part_0006.txt']
    run_action(p,first+'.gapRepair')
    assert p.locator(first+'textarea').evaluate(r"el=>el.value.match(/part_\d+\.txt/g)")==['part_0002.txt','part_0004.txt']
    arm(p)
    assert p.evaluate("""()=>{
      const lane=linked.relay.lanes[0];
      return lane.queue.join()==='part_0005.txt,part_0006.txt,part_0007.txt,part_0008.txt'&&
        lane.deferred.join()==='part_0002.txt,part_0004.txt';
    }""")
    run_action(p,'.relayStop')
    assert not errors,errors
    p.close()
    print('PASS ordinary > relay > ordinary > relay, both sets of omissions stay available')


def local_failures(browser):
    p,errors=setup(browser)
    arm(p)
    p.evaluate(r"""async()=>{
      for(let i=0;i<5;i++)await reply(i);
      await writeLocalFile(await out(0),'glossary.tsv','bad format');
      await writeLocalFile(await out(1),'part_0008.txt','already here');
      await writeLocalFile(await gate(2),'go_0002.json','unrelated');
    }""")
    p.evaluate('pulse()')
    assert p.evaluate(r"""async()=>!await relayRead(await gate(0),'go_0002.json')
      &&!await relayRead(await gate(1),'go_0002.json')
      &&(await read(await gate(2),'go_0002.json'))==='unrelated'
      &&(await read(await out(0),'glossary.tsv'))==='bad format'
      &&(await read(await out(1),'part_0008.txt'))==='already here'
      &&!!(await read(await gate(3),'go_0002.json'))
      &&!!(await read(await gate(4),'go_0002.json'))
    """)
    run_action(p,'.relayStop')
    assert not errors,errors
    p.close()
    print('PASS malformed local glossary, early output and preexisting go isolated and retained')


def audit_after_relay(browser):
    p,errors=setup(browser,150)
    p.fill('#translationLanes .batchAmount','10')
    run_action(p,'#translationLanes .batchApply')
    arm(p)
    p.evaluate(r"""async()=>{
      for(let i=0;i<5;i++)await reply(i,'','リナ\t'+(i?'丽娜':'莉娜')+'\t人物');
    }""")
    p.evaluate('pulse()')
    run_action(p,'#readNow','Send')
    assert p.evaluate("parallelTermsPending()&&!glossaryTerms.length&&!termConflicts.length")
    expect(reveal(p,'#auditCreate','Audit')).to_be_disabled()
    reveal(p,'#translationLanes','Send')
    for _ in range(2):
        p.evaluate('async()=>{for(let i=0;i<5;i++)await reply(i)}')
        p.evaluate('pulse()')
    run_action(p,'#readNow','Send')
    assert p.evaluate("!parallelTermsPending()&&glossaryTerms.length===1&&termConflicts.length===1")
    run_action(p,'#auditCreate','Audit')
    p.evaluate(r"""async()=>{
      const {dir}=linked.termAudit;
      const d=JSON.parse(await read(await dir.getDirectoryHandle('input'),'terms_0001.json'));
      if(d.rows.length!==1||d.rows[0].options.length!==2||!d.rows[0].required)throw Error('missing conflict');
      const {auditId,part,checked}=d;
      await writeLocalFile(await dir.getDirectoryHandle('output'),'terms_0001.json',JSON.stringify({
        auditId,part,checked,changes:[{id:d.rows[0].id,action:'use',target:'莉娜',note:'人物',reason:'沿用首组写法'}]
      }));
    }""")
    run_action(p,'#auditRead','Audit')
    run_action(p,'#auditApply','Audit')
    assert p.evaluate("!termConflicts.length&&glossaryTerms[0].target==='莉娜'&&auditApplied()")
    run_action(p,'#parallelReview','Review','setupOptions')
    assert p.evaluate(r"""async()=>{
      for(let i=0;i<5;i++)if(!(await read(await out(i),'glossary.tsv')).includes(i?'丽娜':'莉娜'))return false;
      if(reviewRecord.parallel.groups.length!==3)return false;
      for(const g of reviewRecord.parallel.groups){
        const dir=await reviewDir.getDirectoryHandle(g.name);
        const input=await dir.getDirectoryHandle('input');
        if(!(await read(dir,'glossary.tsv')).includes('莉娜'))return false;
        for(const f of g.files){
          const data=JSON.parse(await read(input,f));
          if(!data.terms.some(t=>t.source==='リナ'&&t.target==='莉娜'))return false;
        }
      }
      return true;
    }""")
    assert not errors,errors
    p.close()
    print('PASS 5 workers > merged terms > audit > 3 review folders with corrected terms')


def legacy(browser):
    p,errors=setup(browser)
    arm(p)
    p.evaluate(r"""async()=>{
      const s=linked.relay,m=monitorFor(linked);
      pauseRelay(m);
      linked.relay={phase:'waiting',id:s.id,jobId:s.jobId,queues:s.lanes.map(l=>l.queue),round:1};
      await persistRelay(m);paintMonitor(m);
    }""")
    expect(p.locator('.relayResume')).to_be_hidden()
    expect(p.locator('.relayShared')).to_be_hidden()
    run_action(p,'.relayStop')
    assert p.evaluate("async()=>!!(await read(await gate(0,linked.relay.id),'STOP.txt'))")
    assert not errors,errors
    p.close()
    print('PASS older sessions can end safely without mixing protocols')


def main():
    assert PAGE.read_text(encoding='utf8')==render()
    chrome=Path(os.environ.get('PROGRAMFILES','C:/Program Files'))/'Google/Chrome/Application/chrome.exe'
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=str(chrome) if chrome.exists() else None,headless=True)
        full(browser)
        for mode in ['broken','stale','absent','conflict']:
            interrupt(browser,mode)
        recover(browser)
        omitted_files(browser)
        recover_with_gap(browser)
        switch_with_gaps(browser)
        local_failures(browser)
        audit_after_relay(browser)
        legacy(browser)
        browser.close()


if __name__=='__main__':
    main()
