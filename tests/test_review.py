"""Exercise bilingual review on synthetic drafts in an isolated Chromium origin."""
import json
import os
from pathlib import Path

from playwright.sync_api import expect, sync_playwright
from test_page import PAGE, render, source
from ui_steps import wait_until, open_project, reveal, run_action


JA = ['リナは北の塔にいる。', '「今夜は帰らない。」', r'\N[1]はまだ来ていない。', '宝箱を開く。']
DRAFT = ['丽娜在北塔。', '今晚不回家。', '⟦P1⟧已经到了。', '打开宝箱。']
FIX = ['莉娜在北塔。', '今晚回家。', '⟦P1⟧还没来。']
WHY = ['依据人名表统一译名', '拟更改台词含义', '原文表示尚未到达']
ASSET = 'BGM/night.ogg'


def plain(lines):
    return '\r\n\r\n'.join('  ' + line + ' ' for line in lines) + '\r\n'


def start(page, as_json):
    name = 'ManualTransFile.json' if as_json else 'dialogue.txt'
    data = {key: key for key in [*JA, ASSET]} if as_json else plain(JA)
    page.set_input_files('#source', source(name, data))
    expect(page.locator('#stats')).to_contain_text(name)
    assert page.evaluate('job.rows.length===4 && job.rows[2].masked.includes("⟦P1⟧")')
    return page.evaluate(r"""draft=>draft.map((line,i)=>job.rows[i].tag+' '+line).join('\n')""", DRAFT)


def check_download(page, as_json, lines):
    reveal(page, '#download', 'Check')
    if as_json:
        page.select_option('#jsonMode', 'all')
    with page.expect_download() as pending:
        page.click('#download')
    raw = pending.value.path().read_bytes()
    restored = [lines[0], '「' + lines[1] + '」', lines[2].replace('⟦P1⟧', r'\N[1]'), lines[3]]
    if as_json:
        obj = json.loads(raw)
        assert list(obj) == [*JA, ASSET]
        assert obj == {**dict(zip(JA, restored)), ASSET: ASSET}
    else:
        assert raw == plain(restored).encode()


def write_result(page, indices):
    page.evaluate("""async ([ids,fix,why])=>{
      const part=reviewPlan.parts[0],out=await reviewDir.getDirectoryHandle('output')
      const changes=ids.map(i=>({id:job.rows[i].tag,text:fix[i],reason:why[i]}))
      await writeLocalFile(out,part.name,JSON.stringify({
        reviewId:reviewPlan.id,part:1,checked:part.numbers.length,changes
      }))
    }""", [indices, FIX, WHY])
    run_action(page, '#readReview', 'Review')


def validate_protocol(page):
    # A completed reply without edits differs from an absent or broken file.
    page.evaluate("""()=>{
      const plan=reviewPlan,part=plan.parts[0],name=part.name
      const reply={reviewId:plan.id,part:1,checked:part.numbers.length,changes:[]}
      const read=patch=>readReview(job,result,plan,[{name,text:JSON.stringify({...reply,...patch})}])
      const empty=read({})
      if(empty.completed!==1||empty.errors.length||empty.checked!==4||empty.changes.length)
        throw Error('Valid no-change report was not accepted')
      if(readReview(job,result,plan,[]).completed)throw Error('Absent review counted as complete')
      const row={id:job.rows[2].tag,text:'⟦P1⟧还没来。',reason:'遗漏否定'}
      for(const patch of [{reviewId:'wrong'}, {part:2}, {checked:3}, {changes:[row,row]},
        {changes:[{...row,reason:''}]}, {changes:[{...row,text:'丢失占位符。'}]}]){
        const res=read(patch)
        if(res.completed||!res.errors.length||res.changes.length)throw Error('Invalid reply passed review')
      }
    }""")


def full_round(page, as_json):
    draft = start(page, as_json)
    run_action(page, '#folder', 'Source')
    page.evaluate(r"""async text=>{
      await writeLocalFile(folder,'part_0001.txt',text)
      await writeLocalFile(folder,'glossary.tsv','原文\t译名\t备注\nリナ\t莉娜\t人名\n')
    }""", draft)
    run_action(page, '#pull', 'Check')
    assert page.evaluate("result.ok && glossaryTerms.some(t=>t.source==='リナ'&&t.target==='莉娜')")
    reveal(page, '#reviewMode', 'Review', 'setupOptions')
    expect(page.locator('#reviewMode')).to_have_value('full')
    run_action(page, '#createReview', 'Review', 'setupOptions')
    plan_id = page.evaluate("""async()=>{
      const entries=[]
      for await(const f of reviewDir.values())entries.push(f.name)
      if(!reviewDir.name.startsWith('校审_')||entries.sort().join('/')!=='TASK.txt/glossary.tsv/input/output')
        throw Error('Unexpected review directory layout')
      const input=await reviewDir.getDirectoryHandle('input')
      const part=reviewPlan.parts[0],data=await (await input.getFileHandle(part.name)).getFile()
      const packet=JSON.parse(await data.text())
      if(reviewPlan.total!==4||reviewPlan.parts.length!==1||packet.rows.length!==4||
         packet.rows[0].source!=='リナは北の塔にいる。'||packet.rows[0].target!=='丽娜在北塔。'||
         !JSON.stringify(packet.terms).includes('莉娜'))throw Error('Bad review packet')
      return reviewPlan.id
    }""")
    validate_protocol(page)
    write_result(page, [0, 1, 2])
    items = page.locator('.review-item')
    expect(items).to_have_count(3)
    first = items.filter(has_text=WHY[0])
    expect(first).to_contain_text(DRAFT[0])
    expect(first).to_contain_text(FIX[0])
    first.locator('[data-action="accept"]').click()
    items.filter(has_text=WHY[1]).locator('[data-action="reject"]').click()
    page.click('#acceptAll')
    page.click('#applyReview')
    check_download(page, as_json, [FIX[0], DRAFT[1], FIX[2], DRAFT[3]])
    reveal(page, '#restoreDraft', 'Review').click()
    check_download(page, as_json, DRAFT)
    page.reload()
    expect(page.locator('#openRecent')).to_be_visible()
    open_project(page)
    assert page.evaluate('reviewPlan?.id') == plan_id
    run_action(page, '#readReview', 'Review')
    expect(items).to_have_count(3)
    assert page.evaluate("""async()=>{
      const f=await (await folder.getFileHandle('part_0001.txt')).getFile()
      return f.text()
    }""") == draft
    print('PASS', 'JSON' if as_json else 'TXT', 'full review, glossary, decisions, export, undo, reopen')


def legacy_round(page):
    broken = start(page, True).replace('⟦P1⟧', '')
    page.evaluate("""async text=>{
      const root=await navigator.storage.getDirectory()
      const old=await root.getDirectoryHandle('legacy',{create:true})
      const dir=await old.getDirectoryHandle('Gemini任务',{create:true})
      const out=await dir.getDirectoryHandle('output',{create:true})
      await writeLocalFile(old,'本地合并页.html',projectHTML())
      await writeLocalFile(dir,'TASK.txt',jobFiles(job).at(-1).data)
      await writeLocalFile(out,'part_0001.txt',text)
      window.showDirectoryPicker=async()=>old
    }""", broken)
    open_project(page, '#openProject')
    page.evaluate("()=>{window.showDirectoryPicker=()=>navigator.storage.getDirectory()}")
    assert page.evaluate("linked.legacy && result.blocked.has(3) && !result.ok")
    reveal(page, '#reviewGaps', 'Review', 'setupOptions').check()
    run_action(page, '#createReview', 'Review', 'setupOptions')
    assert page.evaluate("reviewPlan.parts[0].required.includes(3)")
    write_result(page, [2])
    page.click('#acceptAll')
    page.click('#applyReview')
    check_download(page, True, [*DRAFT[:2], FIX[2], DRAFT[3]])
    print('PASS legacy project without glossary, missing placeholder corrected by review')


def incremental_round(page):
    draft = start(page, True)
    run_action(page, '#folder', 'Source')
    page.evaluate(r"""async text=>{
      const brief=await (await linked.dir.getFileHandle('TASK.txt')).getFile()
      if(!(await brief.text()).includes('output/glossary.tsv'))throw Error('No glossary workflow')
      await writeLocalFile(folder,'part_0001.txt',text)
      const tsv='原文\t译名\t备注\nリナ\t莉娜\t人名\n'
      await writeLocalFile(folder,'glossary.tsv',tsv)
    }""", draft)
    run_action(page, '#pull', 'Check')
    page.evaluate(r"""async()=>{
      const tsv=await (await (await folder.getFileHandle('glossary.tsv')).getFile()).text()
      await writeLocalFile(folder,'glossary.tsv',tsv+'リナ\t丽娜\t别名\n宝箱\t宝箱\t物品\n')
    }""")
    run_action(page, '#pull', 'Check')
    page.evaluate("""()=>{
      if(glossaryTerms.length!==2||termConflicts.length!==1||glossaryTerms[0].target!=='莉娜')throw Error('Conflict silently replaced a translation')
      const quick=prepareReview(job,result,'quick',glossaryTerms)
      if(!quick.parts.some(p=>p.numbers.includes(1)))throw Error('Quick review missed an inconsistent name')
      const polish=prepareReview(job,result,'polish',glossaryTerms)
      if(polish.total!==job.rows.length||polish.id===quick.id)throw Error('Review modes were mixed')
    }""")
    run_action(page, '#createReview', 'Review', 'setupOptions')
    write_result(page, [0, 1, 2])
    page.locator('[data-action="accept"]').first.click()
    page.click('#applyReview')
    wait_until(page, "async () => (await library('get', linked.name))?.bilingual?.merged")
    page.reload()
    expect(page.locator('#openRecent')).to_be_visible()
    open_project(page)
    assert page.evaluate("reviewed() && glossaryTerms.length===2 && result.found.get(1)==='莉娜在北塔。'")
    page.evaluate(r"""async()=>{
      const text=await (await (await folder.getFileHandle('part_0001.txt')).getFile()).text()
      await writeLocalFile(folder,'part_0001.txt',text.replace('丽娜','已更新'))
    }""")
    run_action(page, '#pull', 'Check')
    assert page.evaluate("!reviewed()&&!reviewPlan&&result.found.get(1)==='已更新在北塔。'")
    print('PASS incremental glossary, quick terminology check, stored decision, stale draft isolation')


def partial_round(page):
    data = '\n'.join(f'おはよう、第{i}日。' for i in range(103))
    page.set_input_files('#source',source('many.txt',data))
    expect(page.locator('#stats')).to_contain_text('many.txt')
    run_action(page, '#folder', 'Source')
    page.evaluate(r"""async()=>{
      for(const [i,block] of job.blocks.entries())
        await writeLocalFile(folder,'part_'+z(i+1,4)+'.txt',block.map(r=>r.tag+' 早上好，第'+(r.n-1)+'日。').join('\n'))
    }""")
    run_action(page, '#pull', 'Check')
    run_action(page, '#createReview', 'Review', 'setupOptions')
    page.evaluate("""async()=>{
      const out=await reviewDir.getDirectoryHandle('output')
      for(const [i,part] of reviewPlan.parts.entries()){
        if(i===2)continue
        const changes=i?[]:[{id:job.rows[0].tag,text:'早上好，第0天。',reason:'天数用语统一'}]
        await writeLocalFile(out,part.name,JSON.stringify({reviewId:reviewPlan.id,part:i+1,checked:part.numbers.length,changes}))
      }
    }""")
    run_action(page, '#readReview', 'Review')
    assert page.evaluate('reviewPlan.parts.length>=3&&reviewReport.missing.length===1&&reviewReport.changes.length===1')
    page.click('#acceptAll')
    expect(page.locator('#applyReview')).to_be_disabled()
    page.check('#applyPartial')
    page.click('#applyReview')
    assert page.evaluate("reviewed()&&result.found.get(1)==='早上好，第0天。'")
    page.evaluate("""async()=>{
      const dir=reviewDir
      window.showDirectoryPicker=async()=>dir
      const out=await dir.getDirectoryHandle('output'),part=reviewPlan.parts[2]
      await writeLocalFile(out,part.name,JSON.stringify({reviewId:reviewPlan.id,part:3,checked:part.numbers.length,changes:[]}))
    }""")
    run_action(page, '#attachReview', 'Review')
    assert page.evaluate("reviewReport.checked===103&&!reviewReport.missing.length&&reviewRecord.choices.size===1")
    print('PASS multi-part review, no-change reports, explicit partial merge and relink')


def main():
    assert PAGE.read_text(encoding='utf8') == render()
    with sync_playwright() as pw:
        chrome = Path(os.environ.get('PROGRAMFILES', 'C:/Program Files'))/'Google/Chrome/Application/chrome.exe'
        browser = pw.chromium.launch(executable_path=str(chrome) if chrome.exists() else None, headless=True)
        for case in ('json', 'txt', 'legacy', 'incremental', 'partial'):
            page = browser.new_page(offline=True, accept_downloads=True)
            errors = []
            page.on('pageerror', lambda e: errors.append(str(e)))
            page.set_default_timeout(8000)
            page.add_init_script('window.showDirectoryPicker=()=>navigator.storage.getDirectory()')
            page.route('http://localhost:27032/**', lambda r: r.fulfill(
                status=200, content_type='text/html; charset=utf-8', body=PAGE.read_bytes()))
            page.goto('http://localhost:27032/')
            if case == 'partial':
                partial_round(page)
            elif case == 'incremental':
                incremental_round(page)
            elif case == 'legacy':
                legacy_round(page)
            else:
                full_round(page, case == 'json')
            assert not errors, errors
            page.close()
        browser.close()


if __name__ == '__main__':
    main()
