"""Isolated Chromium OPFS tests. No build or local project handles required."""
import os
from pathlib import Path

from playwright.sync_api import sync_playwright

SRC = Path(__file__).resolve().parents[1] / 'src'


def source(name, first='', stop=None):
    text = (SRC / (name + '.js')).read_text(encoding='utf-8')
    return text[text.index(first):text.index(stop) if stop else None]


def run(page):
    # Load only logic, not the application's DOM bindings.
    code = '\n'.join([
        source('txsplit'), source('credits'), source('protection'), source('glossary'),
        source('parallel'), source('workspace', 'async function accessDir', 'function stateDoc'),
        source('resume', 'async function writeLocalFile', 'async function taskParent'),
        source('terms', stop="$('termTab').onchange"), source('termsync'), source('relayterms')
    ])
    page.evaluate("async()=>{\n" + code + r"""
      const root=await navigator.storage.getDirectory();
      let cycle=1,linked,folder,links=[],job={id:'8A123456',excludedTerms:new Set(['制作者'])};
      const read=async(d,n='glossary.tsv')=>(await(await d.getFileHandle(n)).getFile()).text();
      const put=(d,v)=>writeLocalFile(d,'glossary.tsv',v);
      const sub=(d,n)=>d.getDirectoryHandle(n,{create:true});
      const expect=(ok,msg)=>{if(!ok)throw Error(msg)};
      const reject=async(action,message)=>{
        try{await action()}catch(e){if(e.message.includes(message))return;throw e}
        throw Error('expected rejection: '+message);
      };
      const base=await sub(root,'original');
      folder=await sub(base,'output');
      linked={dir:base,name:'original'};
      const dir=await sub(root,'retry');
      const parallel={version:1,id:job.id,kind:'retry',groups:[
        {name:'任务01',files:['part_0001.txt']},{name:'任务02',files:['part_0002.txt']}]};
      const run={dir,name:'retry',parallel};
      links.push(run);
      await writeLocalFile(dir,'parallel.json',JSON.stringify(parallel));
      const a=await sub(await sub(dir,'任务01'),'output');
      const b=await sub(await sub(dir,'任务02'),'output');
      await writeLocalFile(a,'part_0001.txt','unchanged');
      const first='\uFEFFリナ\t莉娜\r\n',second='ナナ\t娜娜\n';
      await put(a,first);
      await reject(()=>broadcastRoundTerms(run),'任务02');
      await put(b,second);
      // The unattended relay uses read-only file snapshots, even with a
      // serial parent. New names join the handoff but not the local choices.
      const monitor={run,info:parallel},active=()=>true;
      const relay=await prepareRelayTerms(monitor,active);
      expect(relay.count===2&&relay.conflicts.length===0&&relay.text.includes('ナナ\t娜娜'),'fresh terms');
      expect(glossaryTerms.length===0,'unattended preview mutated choices');
      await verifyRelayTerms(monitor,relay,active);
      await reject(()=>verifyRelayTerms(monitor,relay,()=>false),'切换');
      cycle++;
      await reject(()=>verifyRelayTerms(monitor,relay,active),'切换');
      const old=await prepareRelayTerms(monitor,active);
      let requests=0;
      folder.queryPermission=async()=>'prompt';
      folder.requestPermission=async()=>{requests++;return 'granted'};
      await reject(()=>prepareRelayTerms(monitor,active),'权限');
      await reject(()=>verifyRelayTerms(monitor,old,active),'权限');
      expect(requests===0,'relay prompted for permission');
      delete folder.queryPermission;delete folder.requestPermission;
      let queries=0;
      dir.queryPermission=async()=>++queries===1?'granted':'prompt';
      dir.requestPermission=async()=>{requests++;return 'granted'};
      await reject(()=>prepareRelayTerms(monitor,active),'权限');
      expect(requests===0,'linked source prompted for permission');
      delete dir.queryPermission;delete dir.requestPermission;
      await put(folder,'制作者\t制作人\nURL\thttps://example.org/\n');
      await reject(()=>verifyRelayTerms(monitor,old,active),'变化');
      const filtered=await prepareRelayTerms(monitor,active);
      expect(filtered.text===relay.text,'relay leaked excluded names');
      ignoredTerms.add('ナナ\t娜娜');
      await reject(()=>verifyRelayTerms(monitor,filtered,active),'变化');
      expect((await prepareRelayTerms(monitor,active)).count===1,'relay ignored manual decision');
      ignoredTerms.clear();
      glossaryTerms=[{source:'リナ',target:'莉娜',note:'已确认'}];
      expect((await prepareRelayTerms(monitor,active)).text.includes('莉娜\t已确认'),'local note was overwritten');
      glossaryTerms=[];
      await put(b,second+'リナ\t莉纳\n');
      let panelUpdates=0;
      termsChanged=async()=>{panelUpdates++};
      const deferred=await prepareRelayTerms(monitor,active);
      expect(deferred.conflicts.length===1&&!deferred.text.includes('リナ')&&deferred.text.includes('ナナ'),'deferred conflict');
      await verifyRelayTerms(monitor,deferred,active);
      expect(panelUpdates===1&&termConflicts.length===1&&termConflicts[0].origins[0].includes('任务02'),'conflict panel');
      expect(await read(b)===second+'リナ\t莉纳\n','relay modified a worker TSV');
      glossaryTerms=[];termConflicts=[];
      await put(b,second);
      const before=await roundTermSnapshot(run);
      await reject(()=>broadcastRoundTerms(run),'尚未合并');
      glossaryTerms=parseGlossary(first+second+'制作者\t制作人\nURL\thttps://example.org/\n').terms;
      await reject(()=>broadcastRoundTerms(run,before),'术语表已变化');
      await put(b,'リナ\t莉纳\n');
      await reject(()=>broadcastRoundTerms(run),'冲突');
      ignoredTerms.add('リナ\t莉纳');
      await put(b,second+'リナ\t莉纳\n');
      parallel.batchSize=75; // The panel can adjust even a legacy manifest.
      const snap=await roundTermSnapshot(run);
      job.excludedTerms.add('リナ');
      await reject(()=>broadcastRoundTerms(run,snap),'已变化');
      job.excludedTerms.delete('リナ');
      await put(b,'');
      await reject(()=>broadcastRoundTerms(run),'为空');
      await put(b,'bad');
      await reject(()=>broadcastRoundTerms(run),'格式异常');
      await put(b,second+'リナ\t莉纳\n\n');
      await reject(()=>broadcastRoundTerms(run,snap),'已变化');
      const oldA=await roundTermFile(a),oldB=await roundTermFile(b);
      const backups=async()=>{const result=[];for await(const d of dir.values())
        if(d.name.startsWith('术语备份_'))result.push(d);return result};
      expect(!(await backups()).length,'invalid operation wrote files');
      const summary=await broadcastRoundTerms(run,await roundTermSnapshot(run));
      const expected='原文\t译名\t备注\r\nリナ\t莉娜\t\r\nナナ\t娜娜\t\r\n';
      expect((await read(a))===expected&&(await read(b))===expected,'unified filtered TSV');
      const [backup]=await backups();
      expect(summary.includes(backup.name),'missing backup path');
      expect((await roundTermFile(backup,'任务01.tsv')).hash===oldA.hash,'backup missing BOM');
      expect((await roundTermFile(backup,'任务02.tsv')).hash===oldB.hash,'backup changed');
      expect((await broadcastRoundTerms(run)).includes('无需写入'),'skipped no-op');
      expect((await backups()).length===1,'extra backups');
      await put(folder,'ルカ\t卢卡\n');
      await reject(()=>broadcastRoundTerms(run),'尚未合并');
      glossaryTerms.push({source:'ルカ',target:'卢卡',note:''});
      const originalReplace=replaceRoundTerm;
      replaceRoundTerm=async(t,...args)=>{
        if(t.name==='任务02')throw Error('injected failure');
        return originalReplace(t,...args);
      };
      await reject(()=>broadcastRoundTerms(run),'已回滚');
      expect(await read(a)===expected&&await read(b)===expected,'failed rollback');
      replaceRoundTerm=async(t,...args)=>{
        if(t.name==='任务02')await put(b,'other editor');
        return originalReplace(t,...args);
      };
      await reject(()=>broadcastRoundTerms(run),'已回滚');
      expect(await read(a)===expected&&await read(b)==='other editor','concurrent overwrite');
      expect((await read(folder))==='ルカ\t卢卡\n','modified original');
      expect((await read(a,'part_0001.txt'))==='unchanged','modified text');
      replaceRoundTerm=originalReplace;
      await put(b,expected);
      links=[];
      await reject(()=>broadcastRoundTerms(run),'切换');
      parallel.kind='translation';
      parallel.batchSize=50;
      linked=run;folder=dir;
      await writeLocalFile(dir,'parallel.json',JSON.stringify(parallel));
      await broadcastRoundTerms(run,await roundTermSnapshot(run));
      expect((await read(a)).includes('ルカ\t卢卡'),'new parallel project');
    }""")


if __name__ == '__main__':
    chrome = Path(os.environ.get('PROGRAMFILES', 'C:/Program Files')) / 'Google/Chrome/Application/chrome.exe'
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=str(chrome) if chrome.exists() else None, headless=True)
        page = browser.new_page(offline=True)
        page.route('http://localhost:27042/**', lambda route: route.fulfill(
            status=200, content_type='text/html', body='<div id="promptdata"></div>'))
        page.goto('http://localhost:27042/')
        run(page)
        browser.close()
    print('PASS round glossary preflight, backup, broadcast, rollback, passive relay and concurrent edits')
