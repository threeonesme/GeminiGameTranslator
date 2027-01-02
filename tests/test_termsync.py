"""Per-worker dictionaries stay private until collection. Only a fully
validated glossary review may change the project, never the worker files."""
import json
import os
from pathlib import Path

from playwright.sync_api import expect, sync_playwright
from test_auto_aliases import original_files
from test_page import PAGE, render, source, unpack
from test_parallel import start
from ui_steps import open_project, run_action, wait_until


def collect(browser):
    p, errors = start(browser, ['ミオの旅。', '星野ミオが来た。', '先生の声。',
                                '港町の朝。', 'ミオの歌。', '灯台の光。'], 2)
    run_action(p, '#parallelStart', 'Source')
    p.evaluate(r"""async()=>{
      const additions=['星野ミオ\t星野美绪\t人名\nミオ\t美绪\t别名 · 星野ミオ',
       '星野ミオ\t星野澪\t人名\n先生\t老师\t别名 · 星野ミオ',
       'ミオ\t小澪\t别名 · 星野ミオ\nそして\t然后\t连接词\n港町\t港镇\t地名'];
      const replies=['美绪的旅程。','星野美绪来了。','老师的声音。','港镇的清晨。','小澪的歌。','灯塔的光。'];
      for(const [i,g] of linked.parallel.groups.entries()){
       const out=await(await linked.dir.getDirectoryHandle(g.name)).getDirectoryHandle('output');
       await writeLocalFile(out,'glossary.tsv',glossaryHeader+'\n'+additions[i]+'\n');
       const reply=job.blocks[i].map(r=>r.tag+' '+replies[r.n-1]).join('\n');
       if(i===2)window.finishLast=()=>writeLocalFile(out,g.files[0],reply);
       else await writeLocalFile(out,g.files[0],reply);
      }
    }""")
    run_action(p, '#readNow', 'Send')
    assert p.evaluate('result.found.size===4&&parallelTermsPending()&&!glossaryTerms.length')
    p.click('#stepAudit')
    expect(p.locator('#auditCreate')).to_be_disabled()
    p.evaluate('finishLast()')
    run_action(p, '#pull', 'Check')
    assert p.evaluate('result.ok&&!parallelTermsPending()&&glossaryTerms.length===5&&termConflicts.length===2')
    return p, errors


def proposal(p):
    run_action(p, '#auditCreate', 'Audit')
    assert p.evaluate('!!linked.termAudit?.dir'), p.inner_text('#auditMsg')
    return p.evaluate(r"""async()=>{
      const dir=linked.termAudit.dir,input=await dir.getDirectoryHandle('input');
      const read=async name=>(await (await input.getFileHandle(name)).getFile()).text();
      const tsv=await read('glossary.tsv');
      if(!tsv.includes('星野美绪')||!tsv.includes('星野澪'))throw Error('lost alternative');
      const {auditId,part,checked,rows}=JSON.parse(await read('terms_0001.json'));
      const choices={
       '星野ミオ':['use','星野澪','人名','昵称和全名都使用“澪”，保持同一角色的译名一致。'],
       'ミオ':['use','小澪','别名 · 星野ミオ','朋友间使用昵称，保留亲昵语气。'],
       '先生':['defer','','','称呼可能指向多人，暂不指定本名。'],
       'そして':['exclude','','','普通连接词，无需固定译法。']
      };
      const changes=[];
      for(const row of rows){
       if(!choices[row.source])continue;
       const [action,target,note,reason]=choices[row.source];
       changes.push({id:row.id,action,target,note,reason});
      }
      if(!rows.some(t=>t.required&&t.example))throw Error('missing example');
      const reply={auditId,part,checked,changes};
      await writeLocalFile(await dir.getDirectoryHandle('output'),'terms_0001.json',JSON.stringify(reply));
      return reply;
    }""")


def main():
    assert PAGE.read_text(encoding='utf8') == render()
    chrome = Path(os.environ.get('PROGRAMFILES', 'C:/Program Files'))/'Google/Chrome/Application/chrome.exe'
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=str(chrome) if chrome.exists() else None, headless=True)
        p, errors = collect(browser)
        before = p.evaluate('termState()')
        files = original_files(p)
        reply = proposal(p)
        run_action(p, '#auditRead', 'Audit')
        assert p.evaluate('!$("auditApply").disabled'), p.inner_text('#auditMsg')
        expect(p.locator('#auditList')).to_contain_text('亲昵语气')
        assert p.evaluate('termState()') == before
        assert p.evaluate(r"""async reply=>{
          const plan=await makeTermAudit(),name=plan.parts[0].name,good={name,text:JSON.stringify(reply)};
          const rejects=files=>{
            try{buildAuditProposal(plan,files);return false}catch{return true}
          };
          const bad=values=>rejects([{name,text:JSON.stringify({...reply,...values})}]);
          const changes=reply.changes,replace=patch=>bad({changes:changes.map(c=>c.target==='小澪'?{...c,...patch}:c)});
          return rejects([])&&rejects([good,good])&&rejects([good,{...good,name:'other.json'}])&&
            rejects([{name,text:good.text.replace('{"auditId"', '{"part":1,"auditId"')}])&&
            bad({checked:0})&&bad({part:2})&&bad({auditId:'xxxx'})&&bad({changes:[]})&&
            bad({changes:[...changes,changes[0]]})&&replace({id:'T123456'})&&replace({note:'别名 · 作者'})&&
            replace({target:'https://example.invalid'})&&replace({target:'<tag>'})&&replace({target:''});
        }""", reply)
        run_action(p, '#auditApply', 'Audit')
        assert p.evaluate('auditApplied() && agreedTerms().length===3 && !termConflicts.length'), p.inner_text('#auditMsg')
        after = p.evaluate('termState()')
        run_action(p, '#auditUndo', 'Audit')
        assert p.evaluate('termState()') == before
        with p.expect_download() as item:
            run_action(p, '#auditZip', 'Audit')
        archive = unpack(item.value.path().read_bytes())
        assert sorted(archive) == ['TASK.txt', 'input/glossary.tsv', 'input/terms_0001.json']
        assert json.loads(archive['input/terms_0001.json'])['auditId'] == reply['auditId']
        p.set_input_files('#auditFiles', source('terms_0001.json', reply))
        wait_until(p, '!reviewBusy')
        run_action(p, '#auditApply', 'Audit')
        assert p.evaluate('termState()') == after
        run_action(p, '#pull', 'Check')
        assert p.evaluate('termState()') == after
        p.reload()
        open_project(p)
        assert p.evaluate('termState()') == after
        run_action(p, '#parallelReview', 'Review', 'setupOptions')
        assert p.evaluate(r"""async()=>{
          const read=async dir=>(await (await dir.getFileHandle('glossary.tsv')).getFile()).text();
          const text=await read(reviewDir);
          for(const g of reviewRecord.parallel.groups)if(await read(await reviewDir.getDirectoryHandle(g.name))!==text)return false;
          return text.includes('ミオ\t小澪\t别名 · 星野ミオ')&&text.includes('星野ミオ\t星野澪')&&!/先生|そして|美绪/.test(text);
        }""")
        assert original_files(p) == files
        assert not errors, errors
        p.close()
        print('PASS delayed merge, audit validation, undo, ZIP, repeat scan and review snapshots')
        p, errors = collect(browser)
        proposal(p)
        p.reload()
        open_project(p)
        run_action(p, '#auditRead', 'Audit')
        expect(p.locator('#auditApply')).to_be_enabled()
        p.evaluate("()=>setTerm({source:'港町',target:'港口小镇',note:'地名'})")
        expect(p.locator('#auditApply')).to_be_disabled()
        run_action(p, '#auditRead', 'Audit')
        expect(p.locator('#auditMsg')).to_contain_text('版本')
        assert p.evaluate("agreedTerms().some(t=>t.target==='港口小镇')")
        assert not errors, errors
        # A missing or malformed late part must not apply an earlier edit.
        p.evaluate("""()=>setTerm({source:'海岸',target:'海边',note:'地名'})""")
        assert p.evaluate(r"""async()=>{
          for(let n=1;n<=118;n++)glossaryTerms.push({source:'地名'+n,target:'村落'+n,note:''});
          const before=JSON.stringify(termState()),plan=await makeTermAudit();
          if(plan.parts.length!==3)return false;
          const files=plan.parts.map(p=>({name:p.name,text:JSON.stringify({
            auditId:plan.id,part:p.part,checked:p.rows.length,
            changes:p.rows.filter((r,i)=>!i||r.required).map(r=>({id:r.id,
              action:r.required?'defer':'use',target:r.required?'':'新术语',note:'',reason:'核实用法'}))
          })}));
          for(const test of [files.slice(0,-1),files.map((v,i)=>i!==2?v:{...v,text:'{'})]){
            try{buildAuditProposal(plan,test);return false}catch{}
          }
          const ok=buildAuditProposal(plan,files.reverse());
          return ok.touched.size>=2 && before===JSON.stringify(termState());
        }""")
        print('PASS restored task, stale snapshot rejection and all-or-nothing multi-part read')
        browser.close()


if __name__ == '__main__':
    main()
