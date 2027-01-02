"""Chapter dictionary conventions, saved workspaces and bounded instructions."""
import os
from pathlib import Path
from playwright.sync_api import expect, sync_playwright
from test_page import PAGE, render, source
from ui_steps import reveal, set_lines

def serial_gaps(p):
    """Recommend the next range without losing missing, partial or bad rows."""
    p.evaluate(r"""()=>{
      const files=job.blocks.map((rows,i)=>({
        name:'part_'+z(i+1,4)+'.txt',text:rows.map(r=>r.send).join('\n')
      }));
      window.sampleBatch=(n,skip=[],partial=false)=>{
        const streams=files.slice(0,n).filter((_,i)=>!skip.includes(i+1));
        if(partial)streams[0]={...streams[0],text:streams[0].text.split('\n').slice(1).join('\n')};
        consume(streams);
      };
      sampleBatch(100,[22,67]);
    }""")
    p.click('#stepCheck')
    expect(p.locator('#toInstruction')).to_contain_text('第 2 批')
    expect(p.locator('#checkGuide')).to_contain_text('已收齐 98 份，另有 2 份待补')
    expect(p.locator('#qcCount')).to_contain_text('98 / 102 份')
    for name in ('part_0022.txt', 'part_0067.txt'):
        expect(p.locator('#pending')).to_contain_text(name)
    expect(p.locator('#download')).to_be_disabled()
    p.click('#toInstruction')
    expect(p.locator('#translationRange')).to_have_value('100')
    p.select_option('#translationRange','0')
    expect(p.locator('#translationRange')).to_have_value('0')
    p.fill('#serialAmount','50')
    p.click('#serialApply')
    expect(p.locator('#translationRange')).to_have_value('100')
    assert 'part_0101.txt' in p.locator('#task').input_value()
    p.click('#stepCheck')
    expect(p.locator('#toInstruction')).to_contain_text('第 3 批')
    for args in ('100,[3,4,5]', '100,[23],true', '99,[22]', '100,[100]'):
        p.evaluate('sampleBatch('+args+')')
        assert p.evaluate('nextBatchStart===0&&!result.ok')
    p.evaluate('sampleBatch(100,[6,7,67,72])')
    expect(p.locator('#checkGuide')).to_contain_text('已收齐 96 份，另有 4 份待补')
    p.evaluate('sampleBatch(102,[22,67])')
    assert p.evaluate('nextBatchStart===0&&!result.ok')
    expect(p.locator('#retryTask')).to_be_visible()
    expect(p.locator('#download')).to_be_disabled()
    p.evaluate('sampleBatch(102)')
    expect(p.locator('#download')).to_be_enabled()
    assert p.evaluate("result.ok&&!$('pending').textContent")
    print('PASS serial batch gaps, manual range, resized batches, partial output and final repair')

    # Count only files on the outgoing manifest. The protected second block
    # never goes to Gemini, so the first batch is 0001, 0003, 0004.
    p.goto(PAGE.as_uri())
    p.set_input_files('#source',source('story.txt','朝です。\nhttps://example.org\n昼です。\n夕方です。\n夜です。'))
    expect(p.locator('#stats')).to_contain_text('story.txt')
    set_lines(p, 1)
    with p.expect_download():
        p.click('#pack')
    p.fill('#serialAmount','3')
    p.click('#serialApply')
    assert p.evaluate(r"""()=>{
      const files=job.blocks.map((rows,i)=>({name:'part_'+z(i+1,4)+'.txt',text:rows[0].send}));
      const [a,,c,d]=files;
      consume([a,{...d,name:c.name}]);
      if(nextBatchStart||!result.placement.size)return false;
      consume([a,{...c,text:job.blocks[2][0].tag+' ⟦P1⟧'},d]);
      if(nextBatchStart||!result.blocked.size)return false;
      consume([a,d]);
      return nextBatchStart===3&&nextBatchGaps===1&&job.sendBlocks===4;
    }""")
    expect(p.locator('#translationRange')).to_have_value('3')
    assert 'part_0005.txt' in p.locator('#task').input_value()
    print('PASS serial protection gaps, misplaced rows and invalid markers')

def main():
    assert PAGE.read_text(encoding='utf8') == render()
    key = '（{G_PlayerName} さん、\r\n　{g_playername} さん、出発です。 ）'
    original = '（[[MGRPH_1]] さん、\r\n　[[MGRPH_2]] さん、出発です。 ）'
    data = {
        key: original,
        '会えたね、{G_PlayerName}。': '见面了，[[MGRPH_1]]。',
        'おはよう、{G_PlayerName}。': 'おはよう、[[MGRPH_2]]。',
        'それでは。': '那么再见。',
        '{G_PlayerName}…': '[[MGRPH_1]]…',
    }
    data.update({s:s for s in ('出発の朝です。第%d回。'%i for i in range(5050))})
    chrome=Path(os.environ.get('PROGRAMFILES','C:/Program Files'))/'Google/Chrome/Application/chrome.exe'
    with sync_playwright() as pw:
        b=pw.chromium.launch(executable_path=str(chrome) if chrome.exists() else None,headless=True)
        p=b.new_page(offline=True)
        errors=[]
        p.on('pageerror',lambda e:errors.append(str(e)))
        p.goto(PAGE.as_uri())
        p.set_input_files('#source',source('chapters.json',data))
        expect(p.locator('#stats')).to_contain_text('chapters.json')
        expect(p.locator('#jsonMode')).to_have_value('all')
        set_lines(p, 50)
        with p.expect_download():
            p.click('#pack')
        expect(p.locator('#translationRange')).to_be_visible()
        p.select_option('#translationRange','100')
        assert p.evaluate("$('task').value.includes('part_0101.txt')&&$('task').value.includes('part_0102.txt')")
        p.evaluate(r"""async ([key,old])=>{
          const check=(v,message)=>{if(!v)throw Error(message)};
          check(job.aliasRows===2&&job.aliasSlots===3&&job.reused===3,'Existing and alias values conflated');
          const row=job.rows[0];
          check(row.line===key&&row.aliasCount===2&&row.masked.includes('⟦N2⟧'),'Source masking');
          check(!job.records[4].n,'Pure marker sent');
          const saved=projectState();
          const reconstructed=stateDoc(saved);
          check(reconstructed.d.text===job.d.text&&saved.aliases,'Backup lost variable mode');
          const opts={scope:'smart',aliases:false};
          const legacy=kvPlan(job.d,job.name,50,4000,4,'test',opts);
          check(!legacy.records[0].n&&!legacy.aliasRows,'Existing version forcibly migrated');
          const files=jobFiles(job).filter(f=>f.name.startsWith('input/')&&f.name.endsWith('.txt'));
          check(!files.some(f=>/G_PlayerName|\[\[MGRPH_/i.test(f.data)),'Raw variable sent');
          const echo=job.blocks.map((block,i)=>({name:'part_'+z(i+1,4)+'.txt',
            text:block.filter(r=>!r.localOnly).map(r=>r.send).join('\n')}));
          const base=merge(job,echo);
          check(base.ok&&kvBuild(job,base.found,'all')===job.d.text,'Byte round-trip failed');
          const accepted='⟦P1⟧，⟦N2⟧⟦P3⟧，出发了。';
          const patch=text=>combineResults(job,base,[{streams:[{name:'manual',text:row.tag+' '+text}],allowed:new Set([row.n])}]);
          const changed=patch(accepted);
          const obj=JSON.parse(kvBuild(job,changed.found,'all'));
          check(obj[key]==='（[[MGRPH_1]]，\r\n　[[MGRPH_2]]，出发了。 ）','Newline counted as a variable');
          check(patch(accepted+'[[MGRPH_1]]').found.get(row.n)===old,'Manually added variable accepted');
          check(patch(accepted.replace('⟦P3⟧','')).found.get(row.n)===old,'Missing variable accepted');
          displayResult(base);
          const review=await makeReviewPlan('full',[]);
          check(!review.parts.some(p=>/G_PlayerName|\[\[MGRPH_/i.test(p.data)),'Review leaked game variables');
          activateReview(review,'Synthetic review',null);
          check(review.parts.length===102,'Review count');
        }""",[key,original])
        reveal(p, '#reviewRange', 'Review').select_option('100')
        assert p.evaluate("$('reviewCommand').value.includes('review_0101.json')&&$('reviewCommand').value.includes('review_0102.json')")
        p.select_option('#reviewRange','')
        assert p.evaluate("$('reviewCommand').value===reviewCommand")
        p.click('#stepSend')
        p.select_option('#translationRange','0')
        p.evaluate(r"""()=>{
          const first = job.blocks.slice(0,100).map((block,i)=>({
            name:'part_'+z(i+1,4)+'.txt', text:block.map(r=>r.tag+' '+r.masked).join('\n')
          }))
          consume(first)
        }""")
        p.click('#stepCheck')
        expect(p.locator('#toInstruction')).to_contain_text('第 2 批')
        expect(p.locator('#retryTask')).to_be_hidden()
        p.click('#toInstruction')
        expect(p.locator('#translationRange')).to_have_value('100')
        assert p.evaluate("$('task').value.includes('part_0101.txt')&&$('task').value.includes('part_0102.txt')")
        serial_gaps(p)
        assert not errors,errors
        print('PASS mixed variable numbering, genuine prior translations, legacy compatibility, copy ranges and exact output')
        b.close()

if __name__=='__main__':
    main()
