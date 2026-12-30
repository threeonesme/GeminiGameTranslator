"""Recover one missing retry handle using synthetic OPFS folders only."""
import os
from pathlib import Path

from playwright.sync_api import expect, sync_playwright
from test_page import PAGE, render
from test_parallel import start
from ui_steps import open_project, run_action, wait_until


def snapshot(page):
    """Compare all synthetic inputs, outputs and manifests across unlink/reopen."""
    return page.evaluate("""async()=>{
      const contents={};
      async function visit(dir,path){
        contents[path]=null;
        for await(const item of dir.values()){
          if(item.kind==='directory')await visit(item,path+item.name+'/');
          else contents[path+item.name]=await (await item.getFile()).text();
        }
      }
      await visit(await navigator.storage.getDirectory(),'');
      return contents;
    }""")


def check_links(page, expected):
    assert page.evaluate('links.map(l=>l.name)') == expected
    assert page.evaluate("async ()=>(await library('get',linked.name)).links.map(l=>l.name)") == expected


def recover(browser, missing):
    p, errors = start(browser, [f'旅の記録{i}。' for i in range(1, 5)], 1)
    run_action(p, '#folder', 'Source')
    p.evaluate("()=>writeLocalFile(folder,'part_0001.txt',job.rows[0].tag+' 初译1。')")
    run_action(p, '#readNow', 'Send')
    run_action(p, '#retryTask', 'Check', 'repairOptions')
    if missing != 0:
        p.evaluate("""async()=>{
          const out=await links[0].dir.getDirectoryHandle('output');
          await writeLocalFile(out,'part_0002.txt',job.rows[1].tag+' 单次续翻2。');
        }""")
    run_action(p, '#readNow', 'Send')
    p.fill('#continueWorkers', '2')
    run_action(p, '#parallelContinue', 'Check')
    if missing != 1:
        p.evaluate("""async()=>{
          const run=links[1],name='part_0003.txt';
          const group=run.parallel.groups.find(g=>g.files.includes(name));
          const child=await run.dir.getDirectoryHandle(group.name);
          await writeLocalFile(await child.getDirectoryHandle('output'),name,job.rows[2].tag+' 并行续翻3。');
        }""")
    run_action(p, '#readNow', 'Send')
    names = p.evaluate('links.map(l=>l.name)')
    assert len(names) == 2 and p.evaluate('result.found.size===2 && result.applied===1')
    expect(p.locator('#retryRecovery')).to_be_hidden()
    check_links(p, names)

    # Swap only the saved handle. A real getDirectoryHandle lookup now raises
    # NotFoundError for the missing output/ or 任务01/, without removing anything.
    p.evaluate("""async index=>{
      const root=await navigator.storage.getDirectory();
      links[index].dir=await root.getDirectoryHandle('empty-handle',{create:true});
      await remember();
    }""", missing)
    run_action(p, '#pull', 'Check')
    recovery = p.locator('#retryRecovery')
    expect(recovery).to_be_visible()
    expect(recovery).to_contain_text(names[missing])
    check_links(p, names)
    p.reload()
    open_project(p)
    expect(recovery).to_be_visible()
    expect(recovery).to_contain_text(names[missing])
    check_links(p, names)

    # A late file distinguishes a real rescan from restoring an old draft.
    p.evaluate("()=>writeLocalFile(folder,'part_0004.txt',job.rows[3].tag+' 初译4。')")
    before = snapshot(p)
    p.click('#unlinkMissing')
    wait_until(p, '!reading && !writing && links.length===1 && result?.found.size===3')
    expected = {'1': '初译1。', '4': '初译4。'}
    expected.update({'2': '单次续翻2。'} if missing else {'3': '并行续翻3。'})
    for reopen in (False, True):
        if reopen:
            p.reload()
            open_project(p)
        expect(recovery).to_be_hidden()
        check_links(p, [names[1 - missing]])
        assert p.evaluate('Object.fromEntries(result.found)') == expected
        assert p.evaluate('result.applied===1 && !result.ok')
        assert snapshot(p) == before
    assert not errors, errors
    p.close()
    print('PASS missing retry', missing + 1, 'detached explicitly, other round and files intact')


def main():
    assert PAGE.read_text(encoding='utf8') == render()
    chrome = Path(os.environ.get('PROGRAMFILES', 'C:/Program Files'))/'Google/Chrome/Application/chrome.exe'
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=str(chrome) if chrome.exists() else None, headless=True)
        recover(browser, 0)
        recover(browser, 1)
        browser.close()


if __name__ == '__main__':
    main()
