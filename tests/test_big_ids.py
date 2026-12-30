"""Offline synthetic MTool regression across the 99,999 / 100,000 ID boundary."""
import os
from pathlib import Path

from playwright.sync_api import sync_playwright

from test_page import PAGE, memory_picker, render


# Build and consume the fixture entirely in Chromium. Only counts cross the
# Playwright connection. The retry directory is an in-memory test double.
CHECK = r"""async () => {
  const check=(ok,why)=>{if(!ok)throw Error(why)};
  const total=100003;
  const source='{\r\n'+Array.from({length:total},(_,i)=>{
    const n=i+1;
    const key=JSON.stringify('第'+n+'章です。'+(n===100000?'\r\n\\N[1]へ。':''));
    return '  '+key+': '+key;
  }).join(',\r\n')+'\r\n}\r\n';
  const name='boundary.json';
  const doc={name,kv:true,file:new File([source],name,{type:'application/json'})};
  const j=await startSplit(doc,[null,name,10,4000,4,'Synthetic fixture'],{scope:'smart'},0);
  splitState('done');
  check(j.rows.length===total&&j.blocks.length===10001,'Wrong split size');
  const row=n=>j.rows[n-1];
  for(const n of [1,99998,99999,100000,100001,total]){
    check(row(n).tag==='['+j.id+'-'+String(n).padStart(5,'0')+']','Bad ID '+n);
    check(row(n).part===Math.ceil(n/10),'Wrong part '+n);
  }
  check(row(100000).masked.includes('⟦N1⟧'),'Fixture lost its line break marker');

  // Echo out of order, omit one item on each side of the boundary, and
  // duplicate the six-digit ID in between. All three must remain unresolved.
  const missing=new Set([99999,100000,100001]);
  const draft=merge(j,j.blocks.map((block,i)=>({
    name:'part_'+String(i+1).padStart(4,'0')+'.txt',
    text:block.flatMap(r=>r.n===100000?[r.send,r.send]:missing.has(r.n)?[]:[r.send]).join('\n')
  })).reverse());
  check(!draft.ok&&draft.found.size===total-3,'Missing or duplicate IDs were accepted');
  check(draft.blocked.size===1&&draft.blocked.has(100000),'Six-digit duplicate was not blocked');
  check(!draft.unassigned.length&&!draft.placement.size,'A valid ID or file number did not parse');
  check([...missing].every(n=>!draft.found.has(n)),'A missing row was filled from its neighbour');
  check(draft.found.get(total)===row(total).line,'Last row shifted');
  const joined=parseTranslations(j,[{name:'echo.txt',text:row(99999).send+' '+row(100000).send}]);
  check(!joined.found.size&&joined.blocked.has(99999),'Joined six-digit ID was not detected');

  const files=jobFiles(j,missing).filter(f=>!f.name.endsWith('/'));
  check(files.some(f=>f.name==='input/part_10000.txt')&&
        files.some(f=>f.name==='input/part_10001.txt'),'Wrong retry part names');
  const {dir}=await writeTaskTree(window.qaRoot,'retry',files,()=>{});
  const allowed=await recoverSelection(dir,j);
  check(allowed.size===3&&[...missing].every(n=>allowed.has(n)),'Reopened retry changed IDs');
  const streams=files.filter(f=>f.name.startsWith('input/')).map(f=>({
    name:f.name.slice(6),text:f.data.split('待译正文\r\n<textarea>\r\n').at(-1).split('\r\n</textarea>')[0]
  }));
  const verify=(result,stage)=>{
    check(result.ok&&result.applied===3&&result.found.size===total,stage+' did not fix all gaps');
    check(kvBuild(j,result.found,'all')===source,stage+' changed source or formatting');
  };
  verify(combineResults(j,draft,[{streams,allowed}]),'Retry');

  // The same unfinished first pass can be given straight to bilingual review.
  // Only the three required rows should yield changes, even in full mode.
  const review=prepareReview(j,draft,'full',[]);
  check(review.total===total&&review.parts.flatMap(p=>p.required).join(',')==='99999,100000,100001',
        'Mandatory review IDs did not match the draft');
  const reports=review.parts.map((p,i)=>({name:p.name,text:JSON.stringify({
    reviewId:review.id,part:i+1,checked:p.numbers.length,
    changes:p.required.map(n=>({id:row(n).tag,text:row(n).masked,reason:'Synthetic echo'}))
  })}));
  const report=readReview(j,draft,review,reports.reverse());
  check(!report.errors.length&&!report.missing.length&&report.checked===total,
        report.errors[0]||'Incomplete review');
  check(report.changes.map(c=>c.n).join(',')==='99999,100000,100001','Review target shifted');
  const text=report.changes.map(c=>row(c.n).tag+' '+c.text).join('\n');
  verify(combineResults(j,draft,[{streams:[{name:'review',text}],allowed}]),'Review');
  return [total,j.blocks.length,review.parts.length];
}"""


def main():
    assert PAGE.read_text(encoding='utf8') == render(), 'Rebuild the offline page first'
    with sync_playwright() as pw:
        chrome = Path(os.environ.get('PROGRAMFILES', 'C:/Program Files'))/'Google/Chrome/Application/chrome.exe'
        browser = pw.chromium.launch(executable_path=str(chrome) if chrome.exists() else None, headless=True)
        page = browser.new_page(offline=True)
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.goto(PAGE.as_uri())
        page.evaluate(memory_picker)
        rows, parts, reviews = page.evaluate(CHECK)
        assert not errors, errors
        browser.close()
        print(f'PASS {rows} rows, {parts} parts, {reviews} reviews, mixed-width IDs, '
              'duplicate/missing detection, retry relink and identical JSON round trips')


if __name__ == '__main__':
    main()
