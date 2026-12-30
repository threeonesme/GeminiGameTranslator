"""Offline comic tests use invented dialogue and in-browser project folders."""
import os
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
from test_page import PAGE, render, source, unpack
from ui_steps import open_project, reveal, run_action, set_lines, wait_until

SAMPLE = (
    '[001-01-02a3f42b99dd] 秘密の画像 [1].png\r\n原文：「おはよう\r\n　□空だね♡」\r\n译文：\r\n\r\n'
    '[001-02-0012cccc654a] 秘密の画像 [1].png\n原文: はい\n译文: 已有译文\n旧译第二行\n\n'
    '[001-03-4321bbf98722] 秘密の画像 [1].png\n原文：はい\n译文：\n\n'
    '[005-01-1111aabbccdd] 秘密2.JPG\r\n原文：はい\r\n译文：  \r\n\r\n'
    '[005-02-d4a75075bb21] 秘密2.JPG\r\n原文：またね\r\n译文：\r\n\r\n'
    '[009-01-cccc8181cece] art.webp\r\n原文：© Studio Tests\r\n译文：\r\n\r\n'
    '[010-01-efefabccdcda] night.png\r\n原文：…！？\r\n译文：'
)
DRAFT = ['早啊⟦N1⟧⟦P2⟧天空呀⟦P3⟧', '对', '嗯', '再见']
EXPECTED = (SAMPLE.replace('」\r\n译文：', '」\r\n译文：「早啊\r\n　□天空呀♡」')
            .replace('はい\n译文：', 'はい\n译文：对')
            .replace('はい\r\n译文：  ', 'はい\r\n译文：  嗯')
            .replace('またね\r\n译文：', 'またね\r\n译文：再见'))


def download(page):
    button = reveal(page, '#download', 'Check')
    with page.expect_download() as item:
        button.click()
    return item.value.path().read_bytes()


def main():
    assert PAGE.read_text(encoding='utf8') == render()
    chrome = Path(os.environ.get('PROGRAMFILES', 'C:/Program Files')) / 'Google/Chrome/Application/chrome.exe'
    with sync_playwright() as pw:
        b = pw.chromium.launch(executable_path=str(chrome) if chrome.exists() else None, headless=True)
        p = b.new_page(offline=True)
        p.set_default_timeout(5000)
        errors = []
        p.on('pageerror', lambda e: errors.append(str(e)))
        p.route('http://localhost:27039/**', lambda r: r.fulfill(
            status=200, content_type='text/html; charset=utf-8', body=PAGE.read_bytes()))
        p.add_init_script('window.showDirectoryPicker=()=>navigator.storage.getDirectory()')
        p.goto('http://localhost:27039/')
        p.set_input_files('#source', source('comic_汉化.txt', SAMPLE))
        expect(p.locator('#splitDetail')).to_contain_text('漫画 TXT')
        expect(p.locator('#comicCheck')).to_contain_text('001-01')
        assert p.evaluate('job.pages===4 && job.records.length===7 && job.reused===1 && job.sendCount===4 && job.localCount===1')
        set_lines(p, 3)
        assert p.evaluate('job.blocks.map(b=>b.map(r=>r.pos))') == [['001-01', '001-03'], ['005-01', '005-02', '009-01']]
        p.screenshot(path=str(PAGE.parent/'tests'/'comic-check.png'))
        p.click('#previewPanel > summary')
        expect(p.locator('#rows')).to_contain_text('001-03')
        p.click('#previewPanel > summary')
        for width in (390, 820, 1360):
            p.set_viewport_size(dict(width=width, height=860))
            assert p.evaluate('document.documentElement.scrollWidth') <= width
        with p.expect_download() as item:
            p.click('#pack')
        files = unpack(item.value.path().read_bytes())
        assert set(files) == {'TASK.txt', 'input/part_0001.txt', 'input/part_0002.txt'}
        payload = '\n'.join(files.values())
        for hidden in ('秘密', 'Studio Tests', '已有译文', '旧译第二行', '02a3f42b99dd', '译文：', '原文：', '□'):
            assert hidden not in payload, hidden
        assert '同页分组' in payload and '⟦N1⟧⟦P2⟧' in payload
        assert p.evaluate(r"""()=>{
          const row=job.rows[0], t=row.tag+' ', check=x=>merge(job,[{name:'reply',text:t+x}]).blocked.has(1);
          return check('早上好') && check('译文：早⟦N1⟧⟦P2⟧好⟦P3⟧') && check('早⟦P2⟧⟦N1⟧好⟦P3⟧');
        }""")
        print('PASS detection, page boundaries, protected metadata, multi-line text, duplicate dialogue and bad replies')
        run_action(p, '#folder', 'Source')
        p.evaluate(r"""async values=>{
          for(const [i,block] of job.blocks.entries()){
            const replies=block.filter(r=>!r.localOnly && r.n!==2).map(r=>r.tag+' '+values[r.n-1]);
            await writeLocalFile(folder,'part_'+z(i+1,4)+'.txt',replies.reverse().join('\n'));
          }
        }""", DRAFT)
        run_action(p, '#readNow', 'Send')
        assert p.evaluate('!result.ok && chosen.size===1 && chosen.has(2)')
        run_action(p, '#retryTask', 'Check', 'repairOptions')
        p.evaluate("""async v=>{
          const retry=links.at(-1);
          const selected=await recoverSelection(retry.dir,job);
          if(selected.size!==1 || !selected.has(2))throw Error('wrong retry');
          await writeLocalFile(await retry.dir.getDirectoryHandle('output'),'part_0001.txt',job.rows[1].tag+' '+v);
        }""", DRAFT[1])
        run_action(p, '#readNow', 'Send')
        assert download(p) == EXPECTED.encode()
        p.reload()
        open_project(p)
        assert p.evaluate('job.comic && result.ok && job.maxLines===3 && result.applied===1')
        assert download(p) == EXPECTED.encode()
        run_action(p, '#createReview', 'Review', 'setupOptions')
        assert p.evaluate("""()=>reviewPlan.total===4 && reviewPlan.task.includes('漫画') &&
          reviewPlan.parts.every(p=>!p.data.includes('秘密')&&!p.data.includes('Studio Tests')&&
          JSON.parse(p.data).rows.every(r=>r.pageGroup))""")
        p.evaluate("""async()=>{
          const part=reviewPlan.parts[0], reply={reviewId:reviewPlan.id,part:1,checked:part.numbers.length,
             changes:[{id:job.rows[2].tag,text:'好的',reason:'语气更自然'}]};
          await writeLocalFile(await reviewDir.getDirectoryHandle('output'),part.name,JSON.stringify(reply));
        }""")
        run_action(p, '#readReview', 'Review')
        expect(p.locator('#suggestions')).to_contain_text('005-01')
        p.click('#acceptAll')
        run_action(p, '#applyReview', 'Review')
        assert download(p) == EXPECTED.replace('嗯','好的').encode()
        print('PASS project reopen, retry, bilingual review and exact target-only output')
        p.evaluate(r"""([sample,values,expected])=>{
          for(const [mode,bom] of [['utf-8',[239,187,191]],['utf-16le',[255,254]],['utf-16be',[254,255]]]){
            const d=unpack(repack({mode,bom},sample)),j=plan(d,'unknown.txt',50,3000);
            const res=merge(j,[{name:'reply',text:values.map((v,i)=>j.rows[i].tag+' '+v).join('\n')}]);
            const done=plan(unpack(repack(d,res.merged)),'finished.txt',50,3000);
            if(!res.ok||res.merged!==expected||sentCount(done)||merge(done,[]).merged!==expected||done.reused!==5)throw Error('round trip '+mode);
          }
          const d={text:sample},legacy=plan(d,'old.txt',50,3000,4,'old',{comic:false});
          if(legacy.comic||legacy.id!==makeId(sample)||job.id===legacy.id)throw Error('compatibility');
          if(plan({text:'原文：\nこれは普通のテキストです\n译文：'},'book_汉化.txt',50,3000).comic)throw Error('false positive');
          const linked=plan({text:'[1-2-123abc] img.png\n原文：詳細は https://example.org/abc へ\n译文：'},'url.txt',50,3000);
          if(linked.mixedCount!==1||jobFiles(linked).some(f=>f.data.includes('example.org')))throw Error('link leak');
          for(const t of [sample+('\n'+sample),sample.replace('译文：',''),sample.replace('原文：',''),sample.replace('001-03','bad-header')]){
            let raised=false;
            try{plan({text:t},'bad.txt',50,3000)}catch(e){raised=e.message.includes('漫画 TXT 第')}
            if(!raised)throw Error('malformed frame accepted');
          }
        }""", [SAMPLE,DRAFT,EXPECTED])
        assert not errors, errors
        print('PASS UTF BOMs, existing translations, mixed URL, old TXT projects and malformed input')
        b.close()


if __name__ == '__main__':
    main()
