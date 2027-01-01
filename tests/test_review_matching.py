"""Offline tests for name matching, manual aliases and the read-only report."""
import os
from pathlib import Path

from playwright.sync_api import sync_playwright, expect
from test_page import PAGE, render
from test_parallel import start
from ui_steps import reveal, run_action


def matcher(page):
    page.evaluate("""()=>{
      const eq=(a,b)=>{if(JSON.stringify(a)!==JSON.stringify(b))throw Error(JSON.stringify({a,b}))};
      const pairs=[['星野ミオ','星野澪'],['ミオ','小澪'],['Alice','爱丽丝'],['Ice Cream','冰淇淋'],
        ['光','光'],['あい','爱'],['アイ','艾'],['ブック','书'],['森','森林']];
      const find=createReviewMatcher(pairs.map(([source,target])=>({source,target})));
      const show=s=>find(s).map(m=>[m.term.source,m.kind,m.count,s.slice(m.start,m.end)]);
      eq(show('星野　みおさん、ミオ！ミオ！'),[['星野ミオ','variant',1,'星野　みお'],['ミオ','exact',2,'ミオ']]);
      eq(show('星野⟦N2⟧ﾐｵ'),[['星野ミオ','variant',1,'星野⟦N2⟧ﾐｵ']]);
      eq(show('ミ⟦P1⟧オ'),[]);
      eq(show(reviewMatchText('ミ⟦P1⟧オ',{slots:['{player}']})),[]);
      eq(show(reviewMatchText('ミ⟦P1⟧オ',{slots:['　　']}))[0].slice(0,2),['ミオ','variant']);
      eq(show('ｱＬＩＣＥ Malice Alice2'),[]);
      eq(show('ＡＬＩＣＥ'),[['Alice','variant',1,'ＡＬＩＣＥ']]);
      eq(show('Ice⟦N1⟧Cream'),[['Ice Cream','variant',1,'Ice⟦N1⟧Cream']]);
      eq(show('ﾌﾞｯｸ'),[['ブック','variant',1,'ﾌﾞｯｸ']]);
      eq(show('日光'),[['光','ambiguous',1,'光']]);
      eq(show('アイ').map(x=>x[1]),['ambiguous','ambiguous']);
      eq(checkReviewNames(find('アイ'), '艾').map(x=>x.missing),[0,0]);
      eq(checkReviewNames(find('ミオとミオ'),'小澪和她')[0].missing,1);
      eq(checkReviewNames(find('ミオとミオ'),null)[0].missing,0);
      eq(checkReviewNames(find('ミオ'),'小⟦N2⟧澪')[0].missing,0);
      eq(checkReviewNames(find('ミオ'),'小⟦P2⟧澪')[0].missing,1);
      const alias=createReviewMatcher([{source:'アオ',target:'小蓝'},{source:'アオイ',target:'小蓝'}]);
      eq(checkReviewNames(alias('アオ、アオイ'),'小蓝')[0].expected,2);
    }""")


def coverage(browser):
    page, errors = start(browser, ['星野みおです。', 'ミオ、ミオ！', 'ミオです。', '日光が見える。'], 10)
    matcher(page)
    before = page.evaluate(r"""()=>{
      const lines=['我是星野澪。','小澪！','我是小澪。','看见日光了。'];
      consume([{name:'part_0001.txt',text:job.rows.map((r,i)=>r.tag+' '+lines[i]).join('\n')}]);
      for(const [source,target] of [['=灯台','灯塔'],['光','光'],['星野ミオ','星野澪']])setTerm({source,target,note:''});
      return [job.id,[...reviewDraft.found]];
    }""")
    reveal(page, '#termRows', 'Check', 'termsPanel')
    page.locator('.termRow').first.get_by_text('添加别名').click()
    page.fill('#aliasSource', '光')
    page.click('#aliasSave')
    expect(page.locator('#aliasHelp')).to_contain_text('已有词条')
    page.fill('#aliasSource', 'ミオ')
    page.fill('#aliasTarget', '小澪')
    page.click('#aliasSave')
    assert page.evaluate("agreedTerms().length===4 && agreedTerms()[0].note.includes('星野ミオ')")
    run_action(page, '#coverageScan', 'Review')
    expect(page.locator('#coverageSummary')).to_contain_text('命中 3 / 4 条 · 未命中 1 条 · 疑似漏用 1 条 · 歧义 1 条')
    page.select_option('#coverageFilter', 'mixed')
    expect(page.locator('#coverageRows > div')).to_have_count(1)
    expect(page.locator('#coverageRows')).to_contain_text('ミオ、ミオ')
    page.select_option('#coverageFilter', 'variant')
    expect(page.locator('#coverageRows')).to_contain_text('星野みお')
    for width in (390, 1280):
        page.set_viewport_size({'width': width, 'height': 900})
        assert page.evaluate('document.documentElement.scrollWidth') <= width
    with page.expect_download() as item:
        page.click('#coverageExport')
    tsv = item.value.path().read_text('utf-8-sig').splitlines()
    assert len(tsv) == 5 and any(row.startswith("'=灯台\t") for row in tsv)
    packet = page.evaluate("""async()=>JSON.parse((await makeReviewPlan('quick',agreedTerms())).parts[0].data)""")
    assert '原文 2 次，译名 1 次' in next(r['hint'] for r in packet['rows'] if r['source']=='ミオ、ミオ！')
    assert all(t['source'] != '=灯台' for t in packet['terms'])
    assert page.evaluate('[job.id,[...result.found]]') == before
    page.evaluate("setTerm({source:'港町',target:'港镇'})")
    expect(page.locator('#coverageReport')).to_be_hidden()
    # The real worker must receive enough information to distinguish a
    # whitespace mask from a variable, without exposing either original slot.
    assert page.evaluate(r"""async()=>{
      const raw={'星野　　ミオは誰？':'','星野{actor}ミオは誰？':''};
      await readSource(new File([JSON.stringify(raw)],'names.json'));
      consume([{name:'part_0001.txt',text:job.rows.map(r=>r.send.replace('は誰？','是谁？')).join('\n')}]);
      setTerm({source:'星野ミオ',target:'星野澪'});
      const task=await makeReviewPlan('full',agreedTerms());
      const packet=JSON.parse(task.parts[0].data);
      await scanCoverage();
      return packet.rows.length===2 && packet.rows.every(r=>r.source.includes('⟦P1⟧')) &&
        packet.rows[0].hint?.includes('星野澪') && !packet.rows[1].hint?.includes('星野澪') &&
        coverageData[0].lines===1 && coverageData[0].variant===1 && !task.parts[0].data.includes('actor');
    }""")
    assert not errors, errors
    page.close()


if __name__ == '__main__':
    assert PAGE.read_text(encoding='utf8') == render()
    chrome = Path(os.environ.get('PROGRAMFILES', 'C:/Program Files')) / 'Google/Chrome/Application/chrome.exe'
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=str(chrome) if chrome.exists() else None, headless=True)
        coverage(browser)
        browser.close()
    print('PASS review matcher, aliases, ambiguous and repeated names, coverage and unchanged drafts')
