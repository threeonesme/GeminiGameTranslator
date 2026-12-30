"""Confirm the same review instructions reach a single task and parallel lanes."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright
from test_page import PAGE, render, source
from ui_steps import wait_until


def main():
    assert PAGE.read_text(encoding='utf8') == render()
    chrome = Path(os.environ.get('PROGRAMFILES','C:/Program Files'))/'Google/Chrome/Application/chrome.exe'
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=str(chrome) if chrome.exists() else None, headless=True)
        p = browser.new_page(offline=True)
        p.goto(PAGE.as_uri())
        # The last missing row is also context for the preceding part.
        p.set_input_files('#source', source('ManualTransFile.json', {f'リナの薬草{i}個': '' for i in range(51)}))
        wait_until(p, '!!job && !activeSplit')
        p.evaluate(r"""async()=>{
          const check=(ok,why)=>{if(!ok)throw Error(why)};
          const terms=[{source:'リナ',target:'莉娜',note:'人名'}];
          const draft=job.rows.slice(0,-1).map((r,i)=>r.tag+' 莉娜的药草'+i+'个');
          reviewDraft=merge(job,[{name:'part_0001.txt',text:draft.join('\n')}]);
          const prefix='逐份审阅 input 中的 ';
          for(const mode of ['full','quick','polish']){
            const plan=await makeReviewPlan(mode,terms);
            const inputs=plan.parts.map(p=>({name:'input/'+p.name,data:p.data}));
            const info={kind:'review',id:plan.id,groups:splitParallelFiles(inputs,2)};
            const texts=parallelTaskTexts(plan.task,info,inputs);
            const last=JSON.parse(inputs.at(-1).data);
            check(last.rows.at(-1).target===null && last.terms[0].target==='莉娜','lost gap or glossary');
            check(plan.total===(mode==='quick'?1:51),'review scope');
            if(mode!=='quick'){
              check(texts.length===2 && JSON.parse(inputs[0].data).context.some(r=>r.target===null),'context');
              check(texts[0].includes(prefix+'1 份 JSON，共 50 行') && !texts[0].includes('review_0002.json'),'first lane');
              check(texts[1].includes(prefix+'1 份 JSON，共 1 行') && !texts[1].includes('review_0001.json'),'last lane');
            }
            for(const t of [plan.task,...texts]){
              check(t.includes(reviewModes[mode]) && t.includes('游戏译表'),'mode and format');
              check(t.includes('target 为 null') && t.includes('context') && t.includes('hint'),'scope');
              check(t.includes('id、text、reason') && t.includes('方括号') && t.includes('前导零'),'schema');
              check(!t.includes('"changes":[]'),'no copyable empty response for required rows');
            }
          }
          check(reviewCommand.includes('TASK.txt') && reviewCommand.includes('id、text、reason'),'clipboard');
        }""")
        browser.close()
    print('PASS review prompts for full, quick, polish and parallel tasks with required rows')


if __name__ == '__main__':
    main()
