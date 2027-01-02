"""Offline tests for merging model-provided aliases across workers and volumes."""
import json
import os
from pathlib import Path

from playwright.sync_api import expect, sync_playwright
from test_page import PAGE, render, source
from test_parallel import download, start
from test_review_glossary import snapshot
from test_volumes import export_book, ready, save, select
from ui_steps import load_translations, open_project, reveal, run_action


MIO = 'ミオ\t小澪\t别名 · 星野ミオ'
FULL = '星野ミオ\t星野澪\t人名'
NANA = 'ナナ\t娜娜\t别名 · 月野ナナ'


def original_files(page):
    return page.evaluate("""async()=>{
      const files={};
      async function visit(dir,path){
        for await(const entry of dir.values()){
          const name=path+entry.name;
          if(entry.kind==='directory')await visit(entry,name+'/');
          else {
            const file=await entry.getFile();
            files[name]=[file.lastModified,await file.text()];
          }
        }
      }
      await visit(linked.dir,'');
      return files;
    }""")


def accepted(page):
    return page.evaluate(r"agreedTerms().map(t=>[t.source,t.target,t.note].join('\t')).sort()")


def parallel_aliases(browser):
    rows = ['ミオ、待って！', 'ナナが来た。', '先生の本だ。', 'リナの旅。', 'ユイの歌。', '星野ミオです。']
    translations = ['小澪，等等！', '娜娜来了。', '是老师的书。', '莉娜的旅程。', '由衣的歌。', '我是星野澪。']
    groups = [
        [MIO, NANA, '月野ナナ\t月野娜娜\t人名', 'ユイ\t由衣\t别名 · 夏目ユイ'],
        ['森ナナ\t森娜娜\t人名', 'ナナ\t娜娜\t别名 · 森ナナ', '泉リナ\t泉莉娜\t人名', 'リナ\t莉娜\t别名 · 泉リナ'],
        [FULL, MIO, '先生\t老师\t别名 · 星野ミオ', '泉リナ\t泉丽娜\t人名'],
    ]
    page, errors = start(browser, rows, 2)
    run_action(page, '#parallelStart', 'Source')
    page.evaluate(r"""async ([groups,translations])=>{
      for(const [i,g] of linked.parallel.groups.entries()){
        const dir=await linked.dir.getDirectoryHandle(g.name);
        const out=await dir.getDirectoryHandle('output');
        const seed=await (await (await out.getFileHandle('glossary.tsv')).getFile()).text();
        await writeLocalFile(out,'glossary.tsv',seed.trimEnd()+'\n'+groups[i].join('\n')+'\n');
        for(const file of g.files){
          const block=job.blocks[Number(file.match(/\d+/)[0])-1];
          await writeLocalFile(out,file,block.map(r=>r.tag+' '+translations[r.n-1]).join('\n'));
        }
      }
    }""", [groups, translations])
    before = original_files(page)
    run_action(page, '#readNow', 'Send')
    assert download(page) == translations
    base = [MIO, FULL, '月野ナナ\t月野娜娜\t人名', '森ナナ\t森娜娜\t人名']
    # An orphan, a generic title, a disputed full name and the two identical
    # source/target pairs referring to different people must all stay local.
    assert accepted(page) == sorted(base), accepted(page)
    manager = reveal(page, '#aliasManager', 'Check', 'termsPanel')
    if not manager.evaluate('e=>e.open'):
        page.click('#aliasManager > summary')
    aliases = page.locator('#aliasRows > div')
    for name in ('月野ナナ', '森ナナ'):
        expect(aliases.filter(has_text=name)).to_have_count(1)
    selected = aliases.filter(has_text='月野ナナ')
    expect(selected.get_by_role('button', name='忽略', exact=True)).to_be_visible()
    selected.get_by_role('button', name='采用', exact=True).click()
    run_action(page, '#pull', 'Check')
    expected = sorted(base + [NANA])
    assert accepted(page) == expected
    page.reload()
    open_project(page)
    assert accepted(page) == expected

    run_action(page, '#createReview', 'Review', 'setupOptions')
    review = snapshot(page)
    assert sorted(review['glossary.tsv'].splitlines()[1:]) == expected
    packet = json.loads(review['input/review_0001.json'])
    matches = {t['source']: t['note'] for t in packet['terms']}
    assert matches['ミオ'] == '别名 · 星野ミオ' and matches['ナナ'] == '别名 · 月野ナナ'
    assert not set(matches).intersection({'先生', 'リナ', 'ユイ'})
    assert download(page) == translations
    assert original_files(page) == before

    # Honor a removal recorded before alias keys distinguished the owner.
    assert page.evaluate(r"""async ([full,alias])=>{
      loadTerms({terms:[],ignored:['ミオ\t小澪']});
      await addTerms(new File([full+'\n'+alias],'glossary.tsv'),cycle);
      return agreedTerms().length===1 && !agreedTerms().some(t=>t.source==='ミオ');
    }""", [FULL, MIO])
    assert not errors, errors
    page.close()


def volume_aliases(browser):
    # Lower only the cutoffs inside this page's isolated response.
    html = PAGE.read_text(encoding='utf8').replace('trigger:64*1048576', 'trigger:128')
    html = html.replace('perVolume:100000', 'perVolume:2')
    page = browser.new_page(offline=True, accept_downloads=True)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    url = 'http://localhost:27042/'
    page.route(url, lambda route: route.fulfill(content_type='text/html; charset=utf-8', body=html))
    page.goto(url)
    keys = ['ミオの旅。'] + [f'港町の風景、第{i}話。' for i in range(1, 11)] + ['星野ミオの旅。']
    values = ['小澪的旅程。'] + [f'港镇风景，第{i}话。' for i in range(1, 11)] + ['星野澪的旅程。']
    page.set_input_files('#source', source('book.json', dict.fromkeys(keys, '')))
    ready(page, 6)
    for i in range(6):
        if i:
            select(page, i+1, keys[i*2:i*2+2])
        data = page.evaluate(r"v=>job.rows.map((r,n)=>r.tag+' '+v[n]).join('\n')", values[i*2:i*2+2])
        load_translations(page, [source('part_0001.txt', data)])
        if i in (0, 5):
            page.evaluate("""row=>addTerms(new File([row],'glossary.tsv'),cycle)""", MIO if i == 0 else FULL)
        save(page, i+1)
        if i < 5:
            assert MIO not in accepted(page)
    book = export_book(page)
    assert json.loads(book) == dict(zip(keys, values))
    page.reload()
    page.click('#volumeResume')
    ready(page, 6)
    select(page, 1, keys[:2])
    assert accepted(page) == sorted([MIO, FULL])
    assert page.evaluate("""async()=>{
      const plan=await makeReviewPlan('full',agreedTerms());
      return JSON.parse(plan.parts[0].data).terms.some(t=>t.source==='ミオ' && t.target==='小澪');
    }""")
    # An alias with no evidence in this volume can use the short masked
    # sample saved in volume 1. Applying and undoing must affect the book
    # glossary only. A reload must not revive an older volume's nickname.
    select(page, 6, keys[-2:])
    reply = page.evaluate("""async()=>{
      const files=await termAuditFiles(await makeTermAudit());
      const {rows,auditId,part,checked}=JSON.parse(files[0].data);
      const row=rows.find(r=>r.source==='ミオ');
      if(!row.example?.startsWith('第 1 卷 '))throw Error('missing volume 1 evidence');
      return {auditId,part,checked,changes:[{id:row.id,action:'use',target:'澪',note:'别名 · 星野ミオ',reason:'统一称呼'}]};
    }""")
    page.click('#stepAudit')
    page.set_input_files('#auditFiles', source('terms_0001.json', reply))
    expect(page.locator('#auditApply')).to_be_enabled()
    run_action(page, '#auditApply', 'Audit')
    new_alias = MIO.replace('小澪', '澪')
    assert accepted(page) == sorted([new_alias, FULL])
    run_action(page, '#auditUndo', 'Audit')
    assert accepted(page) == sorted([MIO, FULL])
    run_action(page, '#auditApply', 'Audit')
    page.reload()
    page.click('#volumeResume')
    ready(page, 6)
    select(page, 1, keys[:2])
    assert accepted(page) == sorted([new_alias, FULL])
    assert export_book(page) == book
    assert not errors, errors
    page.close()


if __name__ == '__main__':
    assert PAGE.read_text(encoding='utf8') == render()
    chrome = Path(os.environ.get('PROGRAMFILES', 'C:/Program Files'))/'Google/Chrome/Application/chrome.exe'
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=str(chrome) if chrome.exists() else None, headless=True)
        parallel_aliases(browser)
        volume_aliases(browser)
        browser.close()
    print('PASS alias merge, ambiguous owners, decisions, review, six volumes and unchanged translations')
