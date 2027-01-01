"""Verify review glossary snapshots in isolated, offline Chromium storage."""
import json
import os
from pathlib import Path
from zipfile import ZipFile

from playwright.sync_api import sync_playwright
from test_page import PAGE, render
from test_parallel import start
from ui_steps import reveal, run_action


NAMES = [('リナ', '莉娜'), ('ミナ', '米娜'), ('ユナ', '尤娜')]
HEADER = '原文\t译名\t备注'
# The last two valid entries occur only in a translation or nowhere at all.
VALID = [f'{ja}\t{zh}\t人名' for ja, zh in NAMES] + ['莉娜\t莉娜小姐\t别称', '灯台\t灯塔\t地名']
TSV = '\r\n'.join([HEADER, *VALID, '旅\t旅程\t名词', '旅\t出游\t动词',
                   'の\t的\thttps://example.org/notes', '星霜工房\t星霜工作室\t署名', ''])


def snapshot(page):
    """Capture the actual directories, including empty output folders."""
    return page.evaluate("""async()=>{
      const entries={},utf8=new TextDecoder('utf-8',{fatal:true});
      async function visit(dir,prefix){
        for await(const item of dir.values()){
          const path=prefix+item.name;
          if(item.kind==='directory'){
            entries[path+'/']='';
            await visit(item,path+'/');
          }else entries[path]=utf8.decode(await (await item.getFile()).arrayBuffer());
        }
      }
      await visit(reviewDir,'');
      return entries;
    }""")


def review_packages(browser):
    rows = [f'{ja}の旅{i:03}。' for ja, _ in NAMES for i in range(1, 51)]
    draft = [f'{zh}旅行{i:03}。' for _, zh in NAMES for i in range(1, 51)]
    page, errors = start(browser, [*rows, '(C) 星霜工房'], 25)
    run_action(page, '#folder', 'Source')
    page.evaluate(r"""async ([draft,tsv])=>{
      for(const [i,block] of job.blocks.entries()){
        const lines=block.filter(r=>!r.localOnly).map(r=>r.tag+' '+draft[r.n-1]);
        if(lines.length)await writeLocalFile(folder,'part_'+z(i+1,4)+'.txt',lines.join('\n'));
      }
      await writeLocalFile(folder,'glossary.tsv',tsv);
    }""", [draft, TSV])
    run_action(page, '#readNow', 'Send')
    assert page.evaluate("""result.ok && job.excludedTerms.has('星霜工房') && conflictSources().has('旅')
        && agreedTerms().some(t=>t.note.includes('example.org'))""")
    run_action(page, '#createReview', 'Review', 'setupOptions')
    single = snapshot(page)
    parts = [f'input/review_{i:04}.json' for i in range(1, 4)]
    assert set(single) == {'TASK.txt', 'glossary.tsv', 'input/', 'output/', *parts}
    assert single['glossary.tsv'].splitlines() == [HEADER, *sorted(VALID)]
    assert 'glossary.tsv' in single['TASK.txt']
    for i, (ja, zh) in enumerate(NAMES):
        part = json.loads(single[parts[i]])
        assert part['terms'] == [{'source': ja, 'target': zh, 'note': '人名'}]
        assert [r['source'] for r in part['rows']] == rows[i*50:(i+1)*50]
        assert [r['target'] for r in part['rows']] == draft[i*50:(i+1)*50]

    with page.expect_download() as pending:
        run_action(page, '#reviewZip', 'Review', 'setupOptions')
    with ZipFile(pending.value.path()) as archive:
        assert archive.testzip() is None
        assert {n: archive.read(n).decode('utf8') for n in archive.namelist()} == single

    reveal(page, '#reviewWorkers', 'Review', 'setupOptions').fill('3')
    run_action(page, '#parallelReview', 'Review', 'setupOptions')
    parallel = snapshot(page)
    assert parallel['glossary.tsv'] == single['glossary.tsv']
    expected = {'TASK.txt', 'glossary.tsv', 'parallel.json'}
    for i, name in enumerate(parts, 1):
        prefix = f'任务{i:02}/'
        expected.update(prefix + path for path in ['', 'TASK.txt', 'glossary.tsv', 'input/', 'output/', name])
        assert parallel[prefix + 'glossary.tsv'] == single['glossary.tsv']
        assert parallel[prefix + name] == single[name]
        task = parallel[prefix + 'TASK.txt']
        assert all(word in task for word in ['terms', 'glossary.tsv', '只读'])
    assert set(parallel) == expected
    for text in [*single.values(), *parallel.values()]:
        assert all(s not in text for s in ['example.org', '星霜工房', '旅程', '出游'])

    # Each worker sees its own inputs, and writes only its assigned JSON replies.
    page.evaluate("""async()=>{
      for(const group of reviewRecord.parallel.groups){
        const child=await reviewDir.getDirectoryHandle(group.name);
        const input=await child.getDirectoryHandle('input'),output=await child.getDirectoryHandle('output');
        for(const name of group.files){
          const file=await (await input.getFileHandle(name)).getFile();
          const {reviewId,part,checked}=JSON.parse(await file.text());
          await writeLocalFile(output,name,JSON.stringify({reviewId,part,checked,changes:[]}));
        }
      }
    }""")
    run_action(page, '#readReview', 'Review')
    assert page.evaluate('reviewReport.completed===3 && reviewReport.checked===150 && !reviewReport.errors.length')

    # Adding a term on a later volume must not invalidate an issued folder.
    page.evaluate("""async()=>{
      const dir=reviewDir;
      window.showDirectoryPicker=async()=>dir;
      await setTerm({source:'港町',target:'港镇',note:''});
      reviewPlan=reviewRecord=reviewDir=reviewReport=null;
      syncReview();
    }""")
    run_action(page, '#attachReview', 'Review')
    assert page.evaluate("""reviewPlan.version===2 && reviewReport.checked===150 &&
        !reviewPlan.terms.some(t=>t.source==='港町') && agreedTerms().some(t=>t.source==='港町')""")
    assert snapshot(page)['glossary.tsv'] == single['glossary.tsv']

    # An older single task had a different review ID and no glossary file.
    page.evaluate("""async()=>{
      const legacy=prepareReview(job,reviewDraft,'full',agreedTerms(),1);
      const files=legacy.parts.map(p=>({name:'input/'+p.name,data:p.data}));
      files.push({name:'TASK.txt',data:legacy.task});
      const {dir,output}=await writeTaskTree(await navigator.storage.getDirectory(),'legacy',files,()=>{});
      for(const p of legacy.parts){
        const {reviewId,part,checked}=JSON.parse(p.data);
        await writeLocalFile(output,p.name,JSON.stringify({reviewId,part,checked,changes:[]}));
      }
      window.showDirectoryPicker=async()=>dir;
    }""")
    run_action(page, '#attachReview', 'Review')
    assert page.evaluate("reviewDir.name==='legacy' && reviewPlan.version===1 && reviewReport.checked===150")
    assert 'glossary.tsv' not in snapshot(page)
    assert page.evaluate("async()=> (await (await folder.getFileHandle('glossary.tsv')).getFile()).text()") == TSV
    assert not errors, errors
    page.close()


def main():
    assert PAGE.read_text(encoding='utf8') == render()
    chrome = Path(os.environ.get('PROGRAMFILES', 'C:/Program Files')) / 'Google/Chrome/Application/chrome.exe'
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=str(chrome) if chrome.exists() else None, headless=True)
        review_packages(browser)
        browser.close()
    print('PASS filtered review glossaries, source-only matching, serial, ZIP, parallel and legacy folders')


if __name__ == '__main__':
    main()
