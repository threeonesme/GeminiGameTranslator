"""Read-only parallel review progress against a synthetic, browser-local project."""
import os
from pathlib import Path

from playwright.sync_api import expect, sync_playwright
from test_parallel import respond, start
from ui_steps import reveal, run_action


def check_review_monitor(browser):
    p, errors = start(browser, [f'リナの旅{i:03}。' for i in range(1, 301)], 25)
    p.evaluate("()=>setTerm({source:'リナ',target:'莉娜',note:'人名'})")
    run_action(p, '#parallelStart', 'Source')
    respond(p, 'translation', 3)
    run_action(p, '#readNow', 'Send')
    size = reveal(p, '#reviewBatchSize', 'Review', 'setupOptions')
    expect(size).to_have_value('100')
    for invalid in ('0', '30001', '1.5'):
        size.fill(invalid)
        assert not size.evaluate('input=>input.checkValidity()')
    size.fill('1')
    run_action(p, '#parallelReview', 'Review', 'setupOptions')
    assert p.evaluate('reviewRecord.parallel.batchSize===1')
    expect(p.locator('#reviewLanes .batchAmount')).to_have_value('1')
    expect(p.locator('#reviewLanes .taskLane')).to_have_count(3)
    expect(p.locator('#reviewSingle')).to_be_hidden()
    assert respond(p, 'review', 3) == [[1, 2], [3, 4], [5, 6]]
    # Both the progress panel and the explicit import accept missing brackets
    # only when the full original row ID still belongs to this part.
    p.evaluate("""async()=>{
      const out=await (await reviewDir.getDirectoryHandle('任务01')).getDirectoryHandle('output');
      const [a,b]=reviewRecord.parallel.groups[0].files;
      const read=async name=>JSON.parse(await (await (await out.getFileHandle(name)).getFile()).text());
      const reply=await read(a),change=reply.changes[0],bare=change.id.slice(1,-1);
      const foreign=(await read(b)).changes[0].id.slice(1,-1);
      const wrong=(bare[0]==='A'?'B':'A')+bare.slice(1);
      for(const id of [foreign,wrong,'['+bare,bare+']',bare.slice(9),bare+' ']){
        const body={...reply,changes:[{...change,id}]};
        const invalid=readReview(job,reviewDraft,reviewPlan,[{name:a,text:JSON.stringify(body)}]);
        if(!invalid.errors.length||invalid.changes.length)throw Error('accepted invalid ID '+id);
      }
      const plain={id:bare,text:change.text,reason:change.reason};
      const both={...reply,changes:[change,plain]};
      const duplicate=readReview(job,reviewDraft,reviewPlan,[{name:a,text:JSON.stringify(both)}]);
      if(!duplicate.errors[0]?.includes('重复'))throw Error('missed duplicate ID');
      reply.changes=[plain];
      await writeLocalFile(out,a,JSON.stringify(reply));
      const status=await scanReviewProgress(reviewRecord,()=>true);
      if(!status.completed.has(a)||status.errors.size)throw Error('bare ID rejected');
      window.bareUnchanged=async()=>(await read(a)).changes[0].id===bare;
    }""")
    run_action(p, '#readReview', 'Review')
    assert p.evaluate('async()=>reviewReport.completed===6 && reviewReport.changes.length===6 && await bareUnchanged()')
    p.click('#acceptAll')
    run_action(p, '#applyReview', 'Review')

    # Start with accepted proposals. A background poll must never replace them,
    # including while a child is half-way through replacing an output file.
    p.evaluate("""async()=>{
      const original=reviewReport,choices=reviewRecord.choices,merged=result;
      const dir=async i=>(await reviewDir.getDirectoryHandle('任务0'+i)).getDirectoryHandle('output');
      const first=await dir(1),second=await dir(2);
      const [a,b]=reviewRecord.parallel.groups[0].files;
      const read=async name=>(await (await first.getFileHandle(name)).getFile()).text();
      const one=await read(a),two=await read(b);
      const scan=async()=>{
        const {completed,seen,errors}=await scanReviewProgress(reviewRecord,()=>true);
        if(reviewReport!==original||reviewRecord.choices!==choices||result!==merged||
           !reviewed()||choices.size!==6||original.completed!==6)throw Error('poll changed review state');
        return [completed.size,seen.size,[...errors.keys()].sort()];
      };
      window.pollTest={scan,a,b,first,second,one,two,read};
    }""")
    scan = '()=>pollTest.scan()'
    assert p.evaluate(scan) == [6, 6, []]
    p.evaluate("""async()=>{
      const {a,b,first,second,two}=pollTest;
      await writeLocalFile(first,a,'{');
      await writeLocalFile(second,b,two);
    }""")
    assert p.evaluate(scan) == [4, 6, ['review_0001.json', 'review_0002.json']]
    assert p.evaluate('()=>pollTest.read(pollTest.a)') == '{'
    p.evaluate("""async()=>{
      const {a,b,first,second,one}=pollTest;
      await writeLocalFile(first,a,one);
      await second.removeEntry(b);
    }""")
    assert p.evaluate(scan) == [6, 6, []]
    assert not errors, errors
    p.close()
    print('PASS review batch size, partial and duplicate outputs, independent monitoring')


if __name__ == '__main__':
    chrome = Path(os.environ.get('PROGRAMFILES', 'C:/Program Files'))/'Google/Chrome/Application/chrome.exe'
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=str(chrome) if chrome.exists() else None, headless=True)
        check_review_monitor(browser)
        browser.close()
