"""Offline integration checks for independent Gemini folders, retries and review."""
import os
from pathlib import Path

from playwright.sync_api import expect, sync_playwright
from test_page import PAGE, render, source
from ui_steps import open_project, reveal, run_action, set_lines, wait_until


def start(browser, rows, lines):
    p = browser.new_page(offline=True)
    p.set_default_timeout(10000)
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    # A separate context for each test keeps the file handles and IndexedDB isolated.
    p.route('http://localhost:27042/**', lambda route: route.fulfill(
        status=200, content_type='text/html; charset=utf-8', body=PAGE.read_bytes()))
    p.add_init_script("window.showDirectoryPicker=()=>navigator.storage.getDirectory()")
    p.goto('http://localhost:27042/')
    p.set_input_files('#source', source('story.txt', '\r\n'.join(rows)))
    expect(p.locator('#splitStatus')).to_have_text('切分完成')
    set_lines(p, lines)
    return p, errors


def download(p):
    button = reveal(p, '#download', 'Check')
    with p.expect_download() as item:
        button.click()
    return item.value.path().read_bytes().decode('utf8').split('\r\n')


def respond(p, mode, count):
    # Simulate users opening only the individual folders. Read the actual files
    # so accidental duplicate assignments, renumbering and cross-folder leaks fail.
    return p.evaluate(r"""async ([mode,count])=>{
      const root=mode==='review'?reviewDir:mode==='retry'?links.at(-1).dir:linked.dir;
      const read=async(dir,name)=>(await (await dir.getFileHandle(name)).getFile()).text();
      const groups=[];
      for(let i=1;i<=count;i++){
        const child=await root.getDirectoryHandle('任务'+String(i).padStart(2,'0'));
        const input=await child.getDirectoryHandle('input'),out=await child.getDirectoryHandle('output');
        const task=await read(child,'TASK.txt'),files=[],ids=[];
        for await(const file of input.values())if(file.kind==='file')files.push(file.name);
        if(!files.length)throw Error('empty child');
        for(const name of files.sort()){
          const text=await read(input,name);
          if(!task.includes(name))throw Error('manifest misses '+name);
          let reply;
          if(mode==='review'){
            const {reviewId,part,checked,rows,terms}=JSON.parse(text);
            if(!terms.some(t=>t.source==='リナ'&&t.target==='莉娜'))throw Error('missing glossary term');
            ids.push(part);
            const first=rows[0];
            const changes=[{id:first.id,text:first.target.replace('旅行','之旅'),reason:'统一标题译法'}];
            reply=JSON.stringify({reviewId,part,checked,changes});
          }else{
            const body=text.split('<textarea>').at(-1).split('</textarea>')[0].trim();
            const lines=body.split(/\r?\n/).map(line=>{
              const [,tag,n,s]=line.match(/^\d+\.(\[[0-9A-F]{8}-(\d+)\]) (.*)$/);
              ids.push(Number(n));
              return tag+' '+s.replace('リナの旅','莉娜旅行');
            });
            reply=lines.reverse().join('\n');
          }
          await writeLocalFile(out,name,reply);
        }
        if(mode!=='review'){
          const seed=await read(out,'glossary.tsv');
          if(!seed.includes('リナ\t莉娜'))throw Error('missing seed glossary in '+child.name);
          const extra=['ミナ\t米娜\t人名','ミナ\t美娜\t人名','町\t小镇\t地点'];
          await writeLocalFile(out,'glossary.tsv',seed.trimEnd()+'\n'+extra[i-1]+'\n');
        }
        groups.push(ids);
      }
      return groups;
    }""", [mode, count])


def full_round(browser):
    rows = [f'リナの旅{i:03}。' for i in range(1, 151)]
    p, errors = start(browser, rows, 25)
    p.evaluate("()=>setTerm({source:'リナ',target:'莉娜',note:'人名'})")
    expect(p.locator('#workers')).to_have_value('3')
    run_action(p, '#parallelStart', 'Source')
    groups = respond(p, 'translation', 3)
    assert sum(groups, []) == list(range(1, 151))
    assert [len(g) for g in groups] == [50, 50, 50]
    run_action(p, '#readNow', 'Send')
    assert p.evaluate('result.ok && result.found.size===150 && termConflicts.length===1')
    assert p.evaluate("glossaryTerms.some(t=>t.source==='町'&&t.target==='小镇')")
    assert p.evaluate("termConflicts[0].source==='ミナ'")
    p.evaluate("()=>setTerm({source:'ミナ',target:'美娜',note:'人名'})")
    run_action(p, '#pull', 'Check')
    assert p.evaluate("!termConflicts.length && glossaryTerms.some(t=>t.source==='ミナ'&&t.target==='美娜')")
    p.reload()
    open_project(p)
    assert p.evaluate("result.ok && glossaryTerms.length===3 && !termConflicts.length")
    translated = [s.replace('リナの旅', '莉娜旅行') for s in rows]
    assert download(p) == translated
    print('PASS balanced translation, independent glossaries, conflict resolution and reload')

    expect(reveal(p, '#reviewWorkers', 'Review', 'setupOptions')).to_have_value('3')
    run_action(p, '#parallelReview', 'Review', 'setupOptions')
    assert respond(p, 'review', 3) == [[1], [2], [3]]
    run_action(p, '#readReview', 'Review')
    assert p.evaluate('reviewReport.checked===150 && reviewReport.completed===3 && reviewReport.changes.length===3')
    p.click('#acceptAll')
    run_action(p, '#applyReview', 'Review')
    for i in (0, 50, 100):
        translated[i] = translated[i].replace('旅行', '之旅')
    assert download(p) == translated
    wait_until(p, "async ()=>(await library('get',linked.name))?.bilingual?.merged")
    p.reload()
    open_project(p)
    assert p.evaluate('reviewed() && reviewReport.completed===3')
    assert download(p) == translated
    assert not errors, errors
    p.close()
    print('PASS joint review, merged changes and persisted decisions')


def continue_round(browser):
    rows = [f'リナの旅{i:03}。' for i in range(1, 9)]
    rows[1] += r'\N[1]'
    p, errors = start(browser, rows, 2)
    run_action(p, '#folder', 'Source')
    p.evaluate(r"""async()=>{
      await writeLocalFile(folder,'part_0001.txt',job.rows[0].tag+' 保留001。\n'+job.rows[1].tag+' 缺标记002。');
      await writeLocalFile(folder,'glossary.tsv','原文\t译名\t备注\nリナ\t莉娜\t人名\n');
    }""")
    run_action(p, '#readNow', 'Send')
    assert p.evaluate('result.found.size===1 && result.blocked.has(2)')
    # A late result before the user stops the single run must not be translated twice.
    p.evaluate("()=>writeLocalFile(folder,'part_0002.txt',job.rows[2].tag+' 保留003。')")
    workers = reveal(p, '#continueWorkers', 'Check', 'repairOptions')
    expect(workers).to_have_value('3')
    workers.fill('2')
    run_action(p, '#parallelContinue', 'Check')
    assert sum(respond(p, 'retry', 2), []) == [2, 4, 5, 6, 7, 8]
    run_action(p, '#pull', 'Check')
    expected = [s.replace('リナの旅', '莉娜旅行') for s in rows]
    expected[0], expected[2] = '保留001。', '保留003。'
    assert download(p) == expected
    assert p.evaluate("termConflicts.length===1 && links.length===1")
    p.reload()
    open_project(p)
    assert download(p) == expected
    assert p.evaluate(r"""async()=>{
      const read=async name=>(await (await folder.getFileHandle(name)).getFile()).text();
      return (await read('part_0001.txt')).includes('缺标记002。') &&
        (await read('part_0002.txt')).includes('保留003。') &&
        !(await read('glossary.tsv')).includes('ミナ') && termConflicts.length===1;
    }""")
    assert not errors, errors
    p.close()
    print('PASS single to parallel retry, fresh scan, partial files, preserved original and relink')


def main():
    assert PAGE.read_text(encoding='utf8') == render()
    chrome = Path(os.environ.get('PROGRAMFILES', 'C:/Program Files'))/'Google/Chrome/Application/chrome.exe'
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=str(chrome) if chrome.exists() else None, headless=True)
        full_round(browser)
        continue_round(browser)
        browser.close()


if __name__ == '__main__':
    main()
