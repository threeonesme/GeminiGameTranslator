"""Offline QA using synthetic game data. Run from the project root."""
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile
from tempfile import TemporaryDirectory
import json, os, sys
from playwright.sync_api import sync_playwright, expect
from ui_steps import wait_until, load_translations, reveal, run_action, set_lines

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from build import PAGE, render

def source(name, content):
    data = content if isinstance(content, str) else json.dumps(content, ensure_ascii=False)
    return dict(name=name, buffer=data.encode(), mimeType='text/plain' if name.endswith('.txt') else 'application/json')

def unpack(data):
    with ZipFile(BytesIO(data)) as z:
        assert z.testzip() is None
        return {n:z.read(n).decode() for n in z.namelist() if not n.endswith('/')}

def replies(files):
    responses=[]
    for name,text in files.items():
        if not name.startswith('input/'):continue
        lines=text.split('待译正文\r\n<textarea>\r\n')[-1].split('\r\n</textarea>')[0].splitlines()
        responses.append(source(name[6:],'<textarea>\n'+'\n'.join(lines[::-1])+'\n</textarea>'))
    return responses[::-1]

memory_picker="""()=>{
 class Folder{
  constructor(name){this.name=name;this.kind='directory';this.children=new Map()}
  values(){return this.children.values()}
  entries(){return this.children.entries()}
  async queryPermission(){return 'granted'}
  async requestPermission(){return 'granted'}
  async isSameEntry(other){return this===other}
  async getDirectoryHandle(name,opts){
   if(!this.children.has(name)&&opts?.create)this.children.set(name,new Folder(name))
   if(!this.children.has(name))throw new DOMException('missing','NotFoundError')
   if(this.children.get(name).kind!=='directory')throw new DOMException('file','TypeMismatchError')
   return this.children.get(name)
  }
  async getFileHandle(name,opts){
   if(!this.children.has(name)&&opts?.create){
    const f={kind:'file',name,text:'',writes:0,
     createWritable:async()=>({write:async v=>{f.text=typeof v==='string'?v:await new Blob([v]).text();f.writes++},close:async()=>{},abort:async()=>{}}),
     getFile:async()=>new File([f.text],name,{type:'text/plain'})}
    this.children.set(name,f)
   }
   if(!this.children.has(name))throw new DOMException('missing','NotFoundError')
   if(this.children.get(name).kind!=='file')throw new DOMException('directory','TypeMismatchError')
   return this.children.get(name)
  }
 }
 const root=window.qaRoot=new Folder('games')
 window.qaPicks=0
 window.showDirectoryPicker=async ()=>{window.qaPicks++;return root}
 window.qaSnapshot=i=>{
  const task=Array.from(root.values())[i]
  const files={},writes={}
  function walk(dir,prefix){
   for(const f of dir.values()){
    if(f.kind==='directory')walk(f,prefix+f.name+'/')
    else{files[prefix+f.name]=f.text;writes[prefix+f.name]=f.writes}
   }
  }
  walk(task,'')
  return {name:task.name,children:[...task.children.keys()].sort(),files,writes}
 }
 window.qaOutput=async ([i,answers])=>{
  const output=await Array.from(root.values())[i].getDirectoryHandle('output')
  for(const [name,text] of Object.entries(answers)){
   const file=await output.getFileHandle(name,{create:true})
   const writer=await file.createWritable()
   await writer.write(text);await writer.close()
  }
 }
}"""

def create_project(p):
    p.evaluate(memory_picker)
    run_action(p, '#folder', 'Source')
    assert p.evaluate('qaRoot.children.size===1 && qaPicks===1')
    project=p.evaluate('qaSnapshot(0)')
    assert project['name'].startswith('翻译_')
    assert project['children']==['TASK.txt','input','output']
    assert not any(k.startswith('output/') for k in project['files'])
    return project

def main():
    assert PAGE.read_text(encoding='utf8')==render()
    with TemporaryDirectory(dir=ROOT/'tests') as tmp,sync_playwright() as pw:
        chrome=Path(os.environ.get('PROGRAMFILES','C:/Program Files'))/'Google/Chrome/Application/chrome.exe'
        browser=pw.chromium.launch(executable_path=str(chrome) if chrome.exists() else None,headless=True)
        p=browser.new_page(offline=True,accept_downloads=True)
        p.set_default_timeout(6000)
        errors=[]
        p.on('pageerror',lambda e:errors.append(str(e)))
        def visit(path):
            p.goto(path.as_uri())
            assert not errors,errors
        def doc(name,value):
            p.set_input_files('#source',source(name,value))
            expect(p.locator('#stats')).to_contain_text(name)
        def get(button):
            if button=='saveProject':
                reveal(p, '#saveProject', panel='backupOptions')
            elif button=='pack':
                reveal(p, '#pack', 'Source')
            else:
                reveal(p, '#download', 'Check')
            with p.expect_download() as d:p.click('#'+button)
            return d.value.path().read_bytes()
        def feed(v):
            load_translations(p, v)
            expect(p.locator('#qcLine')).to_be_visible()
        def layout():
            for w in [1400,820,390]:
                p.set_viewport_size(dict(width=w,height=900))
                assert p.evaluate('document.documentElement.scrollWidth')<=w,w
            p.set_viewport_size(dict(width=1400,height=900))
        visit(PAGE)
        assert p.evaluate('!job&&!current&&!preset') and p.is_disabled('#pack')
        assert not p.locator('#sampledata,#gameExample,#demo,#fixture').count()
        layout()
        for i,g in enumerate(json.loads((ROOT/'tests/generic_cases.json').read_bytes())):
            doc(f'synthetic-{i}.json',g['data'])
            states=p.evaluate("job.records.map(r=>[r.key,!!r.n,r.look||0])")
            for k,on,look in states:
                if k in g['review']:assert look,k
                else:assert on==(k in g['mustSend']),k
            feed(replies(unpack(get('pack'))))
            p.select_option('#jsonMode','all')
            merged=json.loads(get('download'))
            assert list(merged)==list(g['data'])
            assert all(merged[k]==(k if on else g['data'][k]) for k,on,_ in states)
        print('PASS clean startup and 95 synthetic entries')
        d=Path(tmp)/'data';d.mkdir()
        raw={'Save':'Save','Load':'Load','BGS 音量':'BGS 音量','入口':'入口','魔法\n取得！':'魔法\n取得！','BGM/port.ogg':'BGM/port.ogg','表示名':'表示名','鍵':'鍵'}
        doc('ManualTransFile.json',raw)
        system={'terms':{'commands':['Save','表示名'],'messages':{'bgsVolume':'BGS 音量'}},'sounds':[{'name':'Save'},{'name':'Load'}]}
        (d/'System.json').write_text(json.dumps(system),encoding='utf-8')
        (d/'unrelated.json').write_text('ignore this',encoding='utf-8')
        (d/'backup').mkdir();(d/'backup'/'System.json').write_text('skip nested file',encoding='utf-8')
        reveal(p, '#roleFolderButton', 'Source', 'filterOptions')
        p.set_input_files('#roleFolder',str(d))
        expect(p.locator('#roleNote')).to_contain_text('1 个同名冲突')
        wait_until(p, '!!job && !activeSplit')
        assert p.evaluate("referenceCount===1&&!job.records[0].n&&!job.records[1].n&&!!job.records[2].n")
        reveal(p, '#openReview', 'Source', 'filterOptions').click()
        p.select_option('#kind','conflicts')
        assert p.locator('.match').count()==1
        p.select_option('select[data-idx="0"]','send');layout()
        expect(p.locator('#splitStatus')).to_contain_text('切分完成')
        reveal(p, '#oldLoad', 'Source', 'filterOptions')
        p.set_input_files('#oldFile',source('prior.json',{'入口':'之前的译文'}))
        expect(p.locator('#priorStatus')).to_contain_text('命中 1')
        set_lines(p, 2)
        bundle=unpack(get('pack'))
        assert '之前的译文' not in str(bundle) and not any(x.endswith('.html') for x in bundle)
        project=create_project(p)
        assert project['files']==bundle
        assert p.evaluate("$('writeProgress').value===$('writeProgress').max&&$('writeProgress').value===job.blocks.length+1")
        resume=Path(tmp)/'saved.html'
        resume.write_bytes(get('saveProject'))
        visit(resume)
        expect(p.locator('#splitStatus')).to_contain_text('切分完成')
        assert p.evaluate("!!prior&&overrides.size===1&&job.maxLines===2&&referenceCount===1")
        assert unpack(get('pack'))==bundle
        results=replies(bundle)
        feed(results[1:]);assert p.is_disabled('#download')
        feed(results+[results[0]]);assert p.is_disabled('#download')
        bad=[{**f,'buffer':f['buffer'].replace('⟦N1⟧'.encode(),b'')} for f in results]
        feed(bad);assert p.is_disabled('#download')
        good=[{**f,'buffer':f['buffer'].replace('魔法⟦N1⟧取得！'.encode(),'学会了⟦N1⟧魔法！'.encode())} for f in results]
        feed(good);assert p.is_enabled('#download')
        p.select_option('#jsonMode','all')
        output=json.loads(get('download'))
        assert list(output)==list(raw) and output['入口']=='之前的译文' and output['魔法\n取得！']=='学会了\n魔法！'
        print('PASS data directory, review, simulated folder creation, resume, missing/duplicate/invalid and translated round trip')
        visit(PAGE);doc('test.txt','今日です。\r\n\r\n\\N[1]は誰？\r\n')
        saved=get('saveProject');resume.write_bytes(saved);visit(resume)
        expect(p.locator('#splitStatus')).to_contain_text('切分完成')
        assert p.evaluate('!job.kv')
        feed(replies(unpack(get('pack'))))
        assert get('download').decode()=='今日です。\r\n\r\n\\N[1]は誰？\r\n'
        print('PASS TXT project and layout')
        visit(PAGE)
        p.set_input_files('#source',source('invalid.json','{"日本語": 3}'))
        expect(p.locator('#splitStatus')).to_contain_text('切分未完成')
        expect(p.locator('#splitDetail')).to_contain_text('单层 JSON')
        assert p.is_disabled('#pack') and p.is_disabled('#download')
        p.evaluate("""()=>{
          readSource(new File(['大きい原稿です。\\n'.repeat(40000)],'first.txt'))
          readSource(new File(['小さい原稿です。\\n'.repeat(51)],'second.txt'))
        }""")
        expect(p.locator('#stats')).to_contain_text('second.txt')
        assert p.evaluate("job.rows.length===51&&job.blocks.length===2")
        reveal(p, '#lines', 'Source', 'splitOptions')
        p.evaluate("""()=>{
          for(const n of [1,10,25]){
            $('lines').value=n
            $('lines').dispatchEvent(new Event('input'))
          }
        }""")
        expect(p.locator('#splitStatus')).to_contain_text('切分完成')
        assert p.evaluate("job.name==='second.txt'&&job.maxLines===25&&job.blocks.length===3")
        layout()
        assert not errors,errors
        print('PASS malformed JSON, file switch while busy and rapid parameter changes')
        browser.close()

if __name__=='__main__':main()
