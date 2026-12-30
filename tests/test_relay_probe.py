"""Offline Chromium probe. All mock file activity is restricted to fresh browser OPFS."""
import os
import re
from pathlib import Path
from time import monotonic

from playwright.sync_api import expect, sync_playwright

HTML = Path(__file__).resolve().parents[1] / '接力试验' / '单对话测试.html'
ORIGIN = 'http://localhost:27043/'
TEXT = ['白猫在窗边睡觉。', '一只蓝色的小鸟在天空飞翔。']
# Testing uses a separate file writer, never the page's internal functions or handles.
MOCK = r"""
const now=Date.now;
window.shift=0;
Date.now=()=>now()+shift;
window.showDirectoryPicker=()=>navigator.storage.getDirectory();
window.put=async (dir,name,text)=>{
  const writer=await (await dir.getFileHandle(name,{create:true})).createWritable();
  await writer.write(text);
  await writer.close();
};
window.get=async (dir,name)=>{
  try{return await (await (await dir.getFileHandle(name)).getFile()).text()}
  catch(e){if(e.name==='NotFoundError')return null;throw e}
};
window.openMock=async name=>{
  const root=await navigator.storage.getDirectory();
  const task=await (await root.getDirectoryHandle(name)).getDirectoryHandle('任务01');
  window.trial={task,input:await task.getDirectoryHandle('input'),output:await task.getDirectoryHandle('output')};
  return [await get(task,'TASK.txt'),await get(task,'GATE.txt'),await get(trial.input,'01.txt'),await get(trial.input,'02.txt')];
};
"""


def stage(page, target, timeout=5000):
    expect(page.locator('#watch')).to_have_attribute('data-stage', target, timeout=timeout)


def begin(page):
    page.click('#create')
    stage(page, 'first')
    name = page.locator('#path').inner_text().split(' / ')[0]
    assert re.fullmatch(r'接力测试_\d{8}_\d{9}_[A-F0-9]+', name)
    task, gate, first, second = page.evaluate('name=>openMock(name)', name)
    assert gate == 'WAIT' and second is None
    assert 'GATE.txt' in task and '01.done.txt' in task and '02.done.txt' in task
    assert first.splitlines()[1] == '白い猫が窓辺で眠っています。'
    expect(page.locator('#confirm')).to_be_hidden()
    return name


def reply(page, n, *, text=None, receipt=True, wrong_code=False, wrong_receipt=False):
    return page.evaluate(r"""async ([id,translation,receipt,wrongCode,wrongReceipt])=>{
      const [code,source]=(await get(trial.input,id+'.txt')).split(/\r?\n/);
      await put(trial.output,id+'.txt',(wrongCode?'INVALID':code)+'\n'+(translation||source));
      if(receipt)await put(trial.output,id+'.done.txt','DONE '+id+' '+(wrongReceipt?'INVALID':code));
      return code;
    }""", [f'{n:02}', TEXT[n-1] if text is None else text, receipt, wrong_code, wrong_receipt])


def gate(page):
    return page.evaluate("()=>get(trial.task,'GATE.txt')")


def skip(page, seconds):
    page.evaluate('ms=>{window.shift+=ms}', seconds*1000)


def run(page):
    page.evaluate("async()=>put(await navigator.storage.getDirectory(),'existing.txt','untouched')")
    old = begin(page)
    # The first output alone must not start the timer.
    code = reply(page, 1, receipt=False)
    page.wait_for_timeout(1100)
    stage(page, 'first')
    start = monotonic()
    page.evaluate("code=>put(trial.output,'01.done.txt','DONE 01 '+code)", code)
    stage(page, 'delay')
    assert gate(page) == 'WAIT' and page.evaluate("()=>get(trial.input,'02.txt')") is None
    # Real, unaccelerated delay on the happy path.
    stage(page, 'second', timeout=17000)
    assert monotonic()-start >= 12
    new_code, sentence = page.evaluate("()=>get(trial.input,'02.txt')").splitlines()
    assert sentence == '青い鳥が空を飛んでいます。'
    assert new_code != code and gate(page) == 'READY 02 '+new_code
    reply(page, 2)
    stage(page, 'verified')
    assert gate(page) == 'STOP'
    expect(page.locator('#outcome')).to_have_text('')
    page.check('input[value=assisted]')
    expect(page.locator('#outcome')).to_contain_text('人工介入')
    page.check('input[value=single]')
    expect(page.locator('#outcome')).to_contain_text('接力成功')
    print('PASS both rounds with real 12-second delay, unique tokens and manual confirmation', flush=True)

    assert begin(page) != old
    page.click('#stop')
    stage(page, 'stopped')
    assert gate(page) == 'STOP'
    begin(page)
    skip(page, 301)
    stage(page, 'timeout')
    assert gate(page) == 'STOP'
    begin(page)
    reply(page, 1)
    stage(page, 'delay')
    skip(page, 13)
    stage(page, 'second')
    skip(page, 108)
    stage(page, 'timeout')
    assert gate(page) == 'STOP'
    print('PASS stop, first- and second-round timeouts', flush=True)

    begin(page)
    reply(page, 1, text='')  # Submit the unmodified Japanese.
    stage(page, 'failed')
    expect(page.locator('#details')).to_contain_text('日文')
    begin(page)
    page.evaluate("()=>put(trial.output,'02.txt','premature')")
    stage(page, 'failed')
    expect(page.locator('#details')).to_contain_text('放行前')
    for problem in ['wrong_code', 'wrong_receipt', 'changed_first']:
        begin(page)
        reply(page, 1)
        stage(page, 'delay')
        skip(page, 13)
        stage(page, 'second')
        if problem == 'changed_first':
            page.evaluate("()=>put(trial.output,'01.done.txt','changed')")
        else:
            reply(page, 2, **{problem: True})
        stage(page, 'failed')
        expect(page.locator('#confirm')).to_be_hidden()
        assert gate(page) == 'STOP'
    assert page.evaluate("async()=>get(await navigator.storage.getDirectory(),'existing.txt')") == 'untouched'
    assert page.evaluate("async name=>{await openMock(name);return get(trial.output,'02.txt')}", old).endswith(TEXT[1])
    print('PASS copied source, premature output, bad codes/receipts and previous-run isolation', flush=True)


def main():
    chrome = Path(os.environ.get('PROGRAMFILES', 'C:/Program Files')) / 'Google/Chrome/Application/chrome.exe'
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=str(chrome) if chrome.exists() else None, headless=True)
        page = browser.new_page(offline=True, viewport={'width': 1100, 'height': 900})
        page.set_default_timeout(6000)
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.route(ORIGIN+'**', lambda r: r.fulfill(content_type='text/html; charset=utf-8', body=HTML.read_bytes()))
        page.add_init_script(MOCK)
        page.goto(ORIGIN)
        run(page)
        page.set_viewport_size({'width': 375, 'height': 812})
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
        assert not errors, errors
        browser.close()


if __name__ == '__main__':
    main()
