"""Offline credit/link tests. Only synthetic input and its unmodified echo are used."""
import os
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

from test_page import PAGE, render, source
from ui_steps import open_project, reveal, run_action, set_lines


LINES = [
    'お客様、足元にお気をつけください。',
    '素材提供：サークル様（https',
    'example.org/credits）',
    '(C) 星霜工房',
    'https://static.example.org/files',
    '詳しくは https://example.org/path を見てください。',
    'お姫様が戻ってきました！',
    '夜が明けるまで待とう。',
]


CHECK = r"""async lines=>{
  const check=(ok,why)=>{if(!ok)throw Error(why)};
  const rowFor=source=>job.rows.find(r=>r.line===source);
  const publicLines=[lines[0],...lines.slice(5)];
  const credits=lines.slice(1,5);
  const omitted=job.rows.filter(r=>r.localOnly);
  const visible=job.rows.filter(r=>!r.localOnly);
  // The MTool reader can exclude a bare domain before it is even numbered.
  check(credits.every(t=>!rowFor(t)||rowFor(t).localOnly),'Credit text entered the translation queue');
  check(omitted.length>0,'No protected rows in fixture');
  check(visible.length===publicLines.length&&publicLines.every(t=>rowFor(t)&&!rowFor(t).localOnly),
        'Normal lines containing an honorific or inline link were lost');
  const mixed=rowFor(lines[5]),gap=rowFor(lines[6]);
  check(mixed.masked.includes('詳しくは')&&mixed.masked.includes('を見てください。')&&
        /⟦P\d+⟧/.test(mixed.masked),'Missing prose or slot around inline address');
  const protectedText=/サークル様|星霜工房|example\.org|（https/i;
  const clean=(text,stage)=>check(!protectedText.test(text),stage+' leaked a credit or URL');
  const ids=new Set(job.rows.map(r=>r.n));
  const terms=[{source:'お客様',target:'お客様',note:'https://static.example.org/files'}];
  const verifyTask=text=>checkManifest({
    getFileHandle:async name=>{
      check(name==='TASK.txt','Unexpected file request');
      return {getFile:async()=>new File([text],name)};
    },
  },job);
  for(const selected of [null,ids]){
    const files=jobFiles(job,selected,terms);
    const body=[];
    for(const file of files){
      clean(file.data,selected?'retry':'first pass');
      if(file.name.startsWith('input/')&&file.name.endsWith('.txt'))
        body.push(...file.data.split('待译正文\r\n<textarea>\r\n').at(-1).split('\r\n</textarea>')[0].split(/\r?\n/));
    }
    check(body.length===visible.length,'Unexpected number of outgoing rows');
    check(visible.every(r=>body.includes(r.local+'.'+r.tag+' '+r.masked)),'Source ID or local numbering changed');
    if(!selected){
      const task=files.find(f=>f.name==='TASK.txt').data;
      if(!job.kv){
        check(!files.some(f=>f.name==='input/part_0002.txt')&&files.some(f=>f.name==='input/part_0003.txt'),
              'A fully protected block should leave a hole in the manifest');
        check(job.blocks[0][1].localOnly&&job.blocks[0][2].local===3,'Sparse block lost its old numbering');
      }
      await verifyTask(task);
      let rejected=false;
      try{await verifyTask(task.replace(/^part_\d+\.txt/m,'part_9999.txt'))}catch{rejected=true}
      check(rejected,'A mismatched manifest was accepted');
      const legacy=job.blocks.map((block,i)=>'part_'+z(i+1,4)+'.txt    '+block.length+' 行    '+
          block[0].tag+' — '+block.at(-1).tag).join('\r\n');
      await verifyTask(task.slice(0,task.indexOf('文件清单')+4)+'\r\n'+legacy+'\r\n');
    }
  }
  // Exclude an ordinary dialogue row and every protected line from the echo.
  const echo=(rows,mutate=r=>r.masked)=>[{name:'echo.txt',text:rows.map(r=>r.tag+' '+mutate(r)).join('\n')}];
  const draft=merge(job,echo(visible.filter(r=>r!==gap)));
  check(!draft.ok&&!draft.found.has(gap.n),'Missing dialogue was treated as complete');
  for(const mode of ['full','quick','polish']){
    const plan=prepareReview(job,draft,mode,terms);
    clean(plan.task,mode+' review instructions');
    for(const part of plan.parts){
      clean(part.data,mode+' review rows or context');
      check(!omitted.some(r=>part.numbers.includes(r.n)),'Protected credit was reviewed');
    }
    const required=plan.parts.flatMap(p=>p.required);
    check(required.length===1&&required[0]===gap.n,'Required fixes must include only the missing dialogue');
    if(mode!=='quick')check(plan.total===visible.length,'Full review count is wrong');
  }
  const complete=merge(job,echo(visible));
  const build=r=>job.kv?kvBuild(job,r.found,'all'):r.merged;
  check(complete.ok&&build(complete)===job.d.text,'Echo failed to restore the original credits or URL');
  const old=merge(job,echo(job.rows,r=>r.line));
  check(old.ok&&build(old)===job.d.text,'Unchanged links from older jobs must survive');
  check(old.masked.get(mixed.n)===mixed.masked,'Raw URL leaked into the review draft');
  const repaired=combineResults(job,draft,[{streams:echo([gap]),allowed:new Set([gap.n])}]);
  check(repaired.ok&&build(repaired)===job.d.text,'A retry changed a protected line');
  for(const unsafe of [
    mixed.masked.replace(/⟦P\d+⟧/,'https://other.example.org/path'),
    mixed.masked+' https://other.example.org/path',
  ]){
    const bad=merge(job,echo(visible,r=>r===mixed?unsafe:r.masked));
    check(!bad.ok&&!bad.found.has(mixed.n),'An altered link passed validation');
  }
}"""


def check_saved_choices(page):
    # Keep all handles in this test's private OPFS. Chromium is offline and
    # the synthetic localhost origin is fulfilled directly by Playwright.
    origin = 'http://localhost:27034/'
    page.route(origin+'**', lambda route: route.fulfill(
        status=200, content_type='text/html; charset=utf-8', body=PAGE.read_bytes()))
    page.goto(origin)
    page.set_input_files('#source', source('choices.json', {s:s for s in LINES}))
    expect(page.locator('#stats')).to_contain_text('choices.json')
    reveal(page, '#creditSummary', 'Source').click()
    mixed = page.locator('#creditPane [data-credit="5"]')
    expect(mixed).to_have_value('')
    signature = '() => [job.id, job.rows.map(r=>[r.tag, r.part, r.local])]'
    baseline = page.evaluate(signature)
    for action in ('keep', 'body', ''):
        mixed.select_option(action)
        expect(mixed).to_have_value(action)
        assert page.evaluate(signature) == baseline
        assert page.evaluate(r"""keep=>{
          const row=job.rows.find(r=>r.i===10);
          return !!row.localOnly===keep && (keep ? !row.send :
             /⟦P\d+⟧/.test(row.send)&&!row.send.includes('example.org'));
        }""", action == 'keep')

    # Save the original automatic manifest. Later changes to the protection
    # settings must persist independently of that immutable manifest.
    page.evaluate("() => {window.showDirectoryPicker=()=>navigator.storage.getDirectory()}")
    run_action(page, '#folder', 'Source')
    page.evaluate(r"""async ()=>{
      const echo=job.rows.filter(r=>!r.localOnly&&r.i!==12).map(r=>r.send).join('\n');
      await writeLocalFile(folder,'part_0001.txt',echo);
    }""")
    run_action(page, '#pull', 'Check')
    reveal(page, '#creditPane [data-credit="5"]', 'Source', 'creditPane')
    mixed.select_option('keep')
    page.evaluate("""async ()=>{
      const deadline=performance.now()+5000;
      while(performance.now()<deadline){
        if(!reading&&result){
          const record=await library('get',linked.name);
          if(record.creditChoices?.some(([i,v])=>i===5&&v==='keep'))return;
        }
        await new Promise(requestAnimationFrame);
      }
      throw Error('Protection override was not saved in the project');
    }""")
    page.reload()
    expect(page.locator('#openRecent')).to_be_visible()
    open_project(page)
    expect(page.locator('#stats')).to_contain_text('choices.json')
    reveal(page, '#creditSummary', 'Source').click()
    expect(mixed).to_have_value('keep')
    assert page.evaluate(signature) == baseline
    assert page.evaluate("""() => !!linked && job.rows.find(r=>r.i===10).localOnly &&
        !result.ok && issueItems.every(it=>!it.row.localOnly)""")
    reveal(page, '#reviewGaps', 'Review', 'setupOptions')
    expect(page.locator('#gapText')).to_contain_text('1 条')
    expect(page.locator('#createReview')).to_be_disabled()
    page.check('#reviewGaps')
    expect(page.locator('#createReview')).to_be_enabled()

    # Use the actual worker and validation path, with no review files on disk.
    page.evaluate(r"""async ()=>{
      const plan=await makeReviewPlan('full',glossaryTerms);
      const p=plan.parts[0],gap=job.rows.find(r=>r.i===12),kept=job.rows.find(r=>r.i===10);
      if(plan.parts.length!==1||p.required.length!==1||p.required[0]!==gap.n||
         p.numbers.some(n=>job.rows[n-1].localOnly)||p.data.includes(kept.tag)||p.data.includes('example.org'))
        throw Error('Worker included a protected row or missed a required row');
      const payload=JSON.parse(p.data);
      if(!payload.rows.some(r=>r.id===gap.tag&&r.target===null&&r.hint.includes('必补')))
        throw Error('Required dialogue is not identified for the reviewer');
      activateReview(plan,'Synthetic only',null);
      const report=changes=>showReviewReport([{name:p.name,text:JSON.stringify({
        reviewId:plan.id,part:1,checked:p.numbers.length,changes
      })}]);
      const echo={id:gap.tag,text:gap.masked,reason:'synthetic echo'};
      for(const [changes,why] of [
        [[], '必须补译'],
        [[echo,{...echo,id:kept.tag}], '本机保留'],
      ]){
        report(changes);
        if(reviewReport.completed||reviewReport.changes.length||!reviewReport.errors.some(e=>e.includes(why)))
          throw Error('Expected atomic rejection for '+why);
      }
      report([echo]);
    }""")
    reveal(page, '#acceptAll', 'Review').click()
    page.click('#applyReview')
    expect(page.locator('#mergedStatus')).to_contain_text('已合并 1 条')
    assert page.evaluate("""() => result.ok && kvBuild(job,result.found,'all')===job.d.text &&
        !reviewDraft.ok && !reviewDraft.found.has(job.rows.find(r=>r.i===12).n)""")
    print('PASS credit choices, project restore, worker validation and synthetic review merge')


def main():
    assert PAGE.read_text(encoding='utf8') == render(), 'Rebuild the offline page first'
    with sync_playwright() as pw:
        chrome = Path(os.environ.get('PROGRAMFILES', 'C:/Program Files'))/'Google/Chrome/Application/chrome.exe'
        browser = pw.chromium.launch(executable_path=str(chrome) if chrome.exists() else None, headless=True)
        page = browser.new_page(offline=True)
        page.set_default_timeout(8000)
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        # TXT block 1 has a gap, block 2 is entirely local, block 3 contains a mixed URL.
        txt = ''.join(LINES[i]+'\r\n' for i in [0, 4, 6, 1, 2, 3, 5, 7])
        for name, data in [('credits.json', {t:t for t in LINES}), ('credits.txt', txt)]:
            page.goto(PAGE.as_uri())
            page.set_input_files('#source', source(name, data))
            expect(page.locator('#stats')).to_contain_text(name)
            # Exercise gaps across part boundaries and the four-row reference context.
            set_lines(page, 3)
            expect(page.locator('#stats')).to_contain_text('任务编号')
            expect(page.locator('#splitStatus')).to_contain_text('切分完成')
            page.evaluate(CHECK, LINES)
            assert not errors, errors
            print('PASS', name, 'credit filtering, context, retries, review, round trip and link validation')
        mixed = [
            'https://example.org/素材/画像.png を見てください。',
            '案内は https://例え.jp/配布 から。',
            'https://example.jp/をクリック。',
            '詳しくはＨＴＴＰＳ：／／www.example.org/page を確認。',
            'お知らせは test@example.jp に送信。',
            'リンク https://example.net/Q23?q=1%20abc と \\N[1]。',
            '素材提供：サークル様（https://example.com）\r\nお店を出ますか？',
            '主題歌\r\n©2024 Test Inc.\r\n開始する',
        ]
        page.goto(PAGE.as_uri())
        page.set_input_files('#source', source('mixed.json', {t:t for t in mixed}))
        expect(page.locator('#stats')).to_contain_text('mixed.json')
        page.evaluate(r"""size=>{
          if(sentCount(job)!==size||job.mixedCount!==size)throw Error('Lost mixed dialogue');
          for(const legacy of [false,true]){
            const echo=job.rows.map(r=>r.tag+' '+(legacy?r.beforeCredit.masked:r.masked)).join('\n');
            const base=merge(job,[{name:'echo.txt',text:echo}]);
            if(!base.ok||kvBuild(job,base.found,'all')!==job.d.text)throw Error('Unicode or slot mismatch');
            const terms=[{source:'サークル',target:'サークル',note:''}];
            const inputs=[...jobFiles(job,null,terms),...prepareReview(job,base,'full',terms).parts];
            if(inputs.some(f=>/example\.|例え\.jp|配布|画像\.png|Test Inc|サークル|ＨＴＴＰＳ/i.test(f.data)))
              throw Error('A mixed-line credit was sent');
          }
        }""", len(mixed))
        page.set_input_files('#source', source('local.txt', '© 2025 Test Inc.\r\nhttps://example.org/\r\n'))
        expect(page.locator('#stats')).to_contain_text('local.txt')
        reveal(page, '#download', 'Check')
        expect(page.locator('#download')).to_be_enabled()
        expect(page.locator('#pack')).to_be_disabled()
        expect(page.locator('#createReview')).to_be_disabled()
        assert page.evaluate("result.ok && result.merged===job.d.text && !sentCount(job)")
        print('PASS Unicode links, mixed multiline credits, legacy slot conversion and fully protected file')
        check_saved_choices(page)
        assert not errors, errors
        browser.close()


if __name__ == '__main__':
    main()
