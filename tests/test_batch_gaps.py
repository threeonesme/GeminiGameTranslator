"""Offline fixtures for omissions, delayed files, old projects and per-lane batch boundaries."""
import os
import re
from pathlib import Path

from playwright.sync_api import expect, sync_playwright
from test_handoff import snapshot
from test_page import PAGE, render
from test_parallel import start
from ui_steps import open_project, reveal, run_action, wait_until

ROOT = '#translationLanes'


def install(p):
    p.evaluate(r"""()=>{
      Object.defineProperty(navigator,'clipboard',{value:{writeText:async t=>{window.lastCopy=t}}});
      window.produce=async(i,indices,bad=[])=>{
        const g=linked.parallel.groups[i];
        const out=await(await linked.dir.getDirectoryHandle(g.name)).getDirectoryHandle('output');
        for(const j of indices){
          const name=g.files[j],n=+name.slice(5,-4);
          const value=job.rows[n-1].tag+' 旅途第'+z(n,4)+'天。'+(bad.includes(j)?'⟦P1⟧':'');
          await writeLocalFile(out,name,value);
        }
      };
    }""")


def setup(browser, count=120, size=40):
    p, errors = start(browser, [f'旅の第{i:04}日。' for i in range(1, count*2+1)], 1)
    p.fill('#workers', '2')
    p.fill('#startBatchSize', str(size))
    run_action(p, '#parallelStart', 'Source')
    install(p)
    p.uncheck(ROOT+' .autoMonitor')
    groups = p.evaluate("linked.parallel.groups.map(g=>g.files)")
    assert list(map(len, groups)) == [count, count]
    return p, errors, groups


def refresh(p):
    reveal(p, ROOT+' .monitorRefresh', 'Send').click()
    wait_until(p, '!monitorFor(linked).busy')


def copy(p, i=0, repair=False):
    p.evaluate('window.lastCopy=null')
    p.locator(ROOT+' .taskLane').nth(i).locator('.gapRepair' if repair else '.laneCopy').click()
    wait_until(p, '!writing&&!monitorFor(linked).busy')
    text = p.evaluate('window.lastCopy') or ''
    if text:
        assert '严禁覆盖' in text and '任务0'+str(i+1) in text
        assert ('本次仅补漏' in text) == repair or not repair
    return re.findall(r'part_\d+\.txt', text)


def existing_project(browser):
    p, errors, (a, b) = setup(browser)
    # The previous release stored just the size, not the last issued batch.
    p.evaluate('async()=>{linked.panel={size:40,auto:false};await remember()}')
    p.evaluate('v=>produce(0,v,[39])', [j for j in range(40) if j != 15])
    p.evaluate('v=>produce(1,v)', list(range(38)))
    before = snapshot(p)
    p.reload()
    open_project(p)
    install(p)
    refresh(p)
    cards = p.locator(ROOT+' .taskLane')
    first, second = cards.nth(0), cards.nth(1)
    expect(first.locator('.gapNote')).to_contain_text(a[15])
    expect(first.locator('.laneStats')).to_contain_text('38 / 120')
    expect(first.locator('.fileRange')).to_contain_text(a[40])
    assert copy(p) == a[40:80]
    assert copy(p, repair=True) == [a[15]]
    assert copy(p) == a[40:80]
    # A missing tail is indistinguishable from a disconnect until the user
    # chooses to hold it. Ordinary resume still starts at the first gap.
    expect(second.locator('.fileRange')).to_contain_text(b[38])
    expect(second.locator('.gapHold')).to_contain_text('余下 2 份')
    second.locator('.gapHold').click()
    expect(second.locator('.gapNote')).to_contain_text(b[39])
    assert copy(p, 1) == b[40:80]
    assert snapshot(p) == before
    p.evaluate('v=>produce(0,v)', [j for j in range(40, 80) if j not in [45, 66]])
    # No refresh: the actual copy must recheck the disk.
    assert copy(p) == a[80:]
    wait_until(p, "async()=> (await library('get',linked.name))?.panel?.held?.[0]?.length===3")
    p.reload()
    open_project(p)
    install(p)
    refresh(p)
    assert copy(p, 1, True) == b[38:40]
    assert copy(p, 0, True) == [a[15], a[45], a[66]]
    first.locator('.laneAmount').fill('7')
    selected = copy(p)
    assert selected == a[80:87], (selected, first.inner_text(),errors)
    p.evaluate('v=>produce(0,v)', list(range(80, 120)))
    refresh(p)
    expect(first.locator('.laneCopy')).to_contain_text('补漏指令')
    # Late writer, including one just before a user clicks the repair button.
    p.evaluate('()=>produce(0,[45])')
    assert copy(p) == [a[15], a[66]]
    p.evaluate('()=>produce(0,[15,66])')
    refresh(p)
    expect(first.locator('.laneGaps')).to_be_hidden()
    expect(first.locator('.laneCopy')).to_be_disabled()
    expect(first.locator('.laneStats')).to_contain_text('119 / 120')
    expect(first).to_contain_text(a[39])
    assert not errors, errors
    p.close()
    print('PASS old project, changing batch size, two omissions, late writes and malformed files')


def final_gaps(browser):
    p, errors, (a, b) = setup(browser, 12, 4)
    p.evaluate('async()=>{await produce(0,[0,2,3]);await produce(1,[3])}')
    refresh(p)
    assert copy(p, 1) == [b[0], b[1], b[2], b[4]]  # three absent: no implicit deferral
    assert copy(p) == a[4:8]
    p.evaluate('async()=>{await produce(0,[4,5,7]);await produce(1,[0,1,2,4,5,6,7,8,9,10,11])}')
    refresh(p)
    assert copy(p) == a[8:]
    p.evaluate('()=>produce(0,[8,9,10,11])')
    run_action(p, '#readNow', 'Send')
    assert p.evaluate('!result.ok && result.found.size===22 && parallelTermsPending()')
    expect(p.locator('#checkLanes .gapNote').first).to_contain_text(a[6])
    refresh(p)
    assert copy(p) == [a[1], a[6]]
    p.evaluate('()=>produce(0,[1,6])')
    run_action(p, '#readNow', 'Send')
    assert p.evaluate('result.ok && result.found.size===24 && !parallelTermsPending()')
    assert not errors, errors
    p.close()
    print('PASS progress and glossary collection wait for real files, all complete after repair')


def late_before_repair(browser):
    p, errors, (a, _) = setup(browser, 9, 3)
    p.evaluate('()=>produce(0,[0,2])')
    refresh(p)
    p.evaluate('()=>produce(0,[1])')
    assert copy(p, repair=True) == []  # must not copy the following batch instead
    assert copy(p) == a[3:6]
    assert not errors, errors
    p.close()
    print('PASS repair cannot leak into later batches')


if __name__ == '__main__':
    assert PAGE.read_text(encoding='utf8') == render()
    chrome = Path(os.environ.get('PROGRAMFILES', 'C:/Program Files')) / 'Google/Chrome/Application/chrome.exe'
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=str(chrome) if chrome.exists() else None, headless=True)
        existing_project(browser)
        final_gaps(browser)
        late_before_repair(browser)
        browser.close()
