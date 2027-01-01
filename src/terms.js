// Imported rows are suggestions for a local copy. A refresh never overwrites
// a manual translation, resurrects a removed name or edits Gemini's file.
let glossaryTerms=[],termCandidates=[],termConflicts=[],termPage=0,ignoredTerms=new Set();
let revisionUndo=null;
const termKey=t=>t.source+'\t'+t.target;
function conflictSources(extra=[]){
 return new Set([...termConflicts,...extra].map(t=>t.source));
}
function agreedTerms(terms=glossaryTerms,extra=[]){
 const disputed=conflictSources(extra);
 return terms.filter(t=>!disputed.has(t.source)&&!ignoredTerms.has(termKey(t)));
}
function termState(){
 return {terms:glossaryTerms,conflicts:termConflicts,ignored:[...ignoredTerms]};
}
function loadTerms(state){
 if(typeof clearTermCoverage==='function'){clearTermCoverage();closeTermAlias()}
 revisionUndo=null;
 glossaryTerms=combineGlossary([],state?.terms||[]).terms;
 termCandidates=[];termConflicts=state?.conflicts||[];ignoredTerms=new Set(state?.ignored||[]);
 $('termTab').value='terms';$('termMsg').textContent=$('termQuery').value='';
 $('termSource').value=$('termTarget').value=$('termNote').value='';
 termPage=0;renderTerms();
}
function termButton(text,fn){
 const b=document.createElement('button');
 b.type='button';b.textContent=text;b.onclick=fn;return b;
}
function termOriginText(labels){
 if(!labels?.length)return '';
 const shown=labels.slice(0,3).join('、');
 return '（'+shown+(labels.length>3?' 等 '+labels.length+' 处':'')+'）';
}
function renderTerms(){
 $('undoTermRevision').hidden=!revisionUndo||revisionUndo.after!==JSON.stringify(termState());
 $('termCount').textContent=glossaryTerms.length+' 条已采用'+(termConflicts.length?'　·　'+termConflicts.length+' 个冲突':'')+(termCandidates.length?'　·　'+termCandidates.length+' 条候选':'');
 $('termRead').disabled=(!folder&&!linked&&!links.some(l=>l.dir))||reading;
 $('termDownload').disabled=!glossaryTerms.length;
 $('termExtract').disabled=!receivedCount(job,result);
 const type=$('termTab').value,query=$('termQuery').value.trim().toLowerCase();
 const list=type==='terms'?glossaryTerms:type==='candidates'?termCandidates:termConflicts;
 const items=query?list.filter(t=>[termKey(t),t.note,t.existingTarget,...(t.origins||[]),...(t.existingOrigins||[])].join('\t').toLowerCase().includes(query)):list;
 const limit=20;
 termPage=Math.max(0,Math.min(termPage,Math.ceil(items.length/limit)-1));
 const start=termPage*limit;
 $('termPrev').disabled=!start;
 $('termNext').disabled=start+limit>=items.length;
 $('termPage').textContent=items.length?(start+1)+'–'+Math.min(start+limit,items.length)+' / '+items.length:'暂无条目';
 $('termRows').replaceChildren(...items.slice(start,start+limit).map(t=>{
  const row=document.createElement('div'),actions=document.createElement('div');
  row.className='termRow';
  const hint=type==='conflicts'?'当前采用“'+t.existingTarget+'”'+termOriginText(t.existingOrigins)+'　':'';
  for(const value of [t.source,t.target+termOriginText(t.origins),hint+t.note]){
   const span=document.createElement('span');span.textContent=value;
   if(type==='conflicts')span.title=[t.source,t.target,...(t.origins||[]),'当前采用“'+t.existingTarget+'”',...(t.existingOrigins||[])].join(' · ');
   row.append(span);
  }
  if(type==='terms'){
   actions.append(termButton('编辑',()=>{
    $('termSource').value=t.source;$('termTarget').value=t.target;$('termNote').value=t.note;
    $('termTarget').focus();
   }),termButton('移除',()=>{
    // A known alternative should not silently take over on the next refresh.
    for(const c of termConflicts)if(c.source===t.source)ignoredTerms.add(termKey(c));
    ignoredTerms.add(termKey(t));glossaryTerms=glossaryTerms.filter(v=>v.source!==t.source);
    termConflicts=termConflicts.filter(v=>v.source!==t.source);termsChanged('已从本项目移除该译名。');
   }),termButton('添加别名',()=>openTermAlias(t)));
  }else{
   actions.append(termButton('采用',()=>setTerm(t)),termButton(type==='conflicts'?'沿用原译':'忽略',()=>{
    ignoredTerms.add(termKey(t));
    termConflicts=termConflicts.filter(v=>termKey(v)!==termKey(t));
    termCandidates=termCandidates.filter(v=>termKey(v)!==termKey(t));
    termsChanged('已保留原设置。');
   }));
  }
  row.append(actions);return row;
 }));
}
function termsChanged(message){
 if(typeof clearTermCoverage==='function')clearTermCoverage();
 $('termMsg').textContent=message+(reviewPlan?' 当前校审使用生成时的术语快照，新改动将在下次生成时生效。':'');
 renderTerms();syncReview();
 if(linked){linked.glossary=termState();return remember()}
}
function setTerm(t){
 const checked=combineGlossary([],[t]);
 if(checked.errors.length){$('termMsg').textContent=checked.errors[0];return}
 const item=checked.terms[0];
 const priorTerm=glossaryTerms.find(v=>v.source===item.source);
 if(priorTerm)ignoredTerms.add(termKey(priorTerm));
 ignoredTerms.delete(termKey(item));
 glossaryTerms=[item,...glossaryTerms.filter(v=>v.source!==item.source)];
 termConflicts=termConflicts.filter(v=>termKey(v)!==termKey(item)).map(v=>v.source!==item.source?v:{...v,existingTarget:item.target,existingNote:item.note,existingOrigins:t.origins||[]});
 termCandidates=termCandidates.filter(v=>v.source!==item.source);
 $('termSource').value=$('termTarget').value=$('termNote').value='';
 return termsChanged('已采用“'+item.source+' → '+item.target+'”。');
}
// Read snapshots in project order. Never write back to a worker's file.
// Keep provenance off the exported TSV and the glossary used to hash reviews.
async function mergeTermSources(sources,ticket){
 const pairs=new Map(),warnings=[];
 let loaded=0,skipped=0;
 for(const {dir,file,label} of sources){
  if(ticket!==cycle)return;
  try{
   const f=file||await (await dir.getFileHandle('glossary.tsv')).getFile();
   if(f.size>8*1024*1024)throw Error('术语表超过 8 MB，请分批导入。');
   const text=unpack(await f.arrayBuffer()).text;
   if(ticket!==cycle)return;
   const parsed=parseGlossary(text);
   loaded++;skipped+=parsed.errors.length;
   if(parsed.errors.length)warnings.push(label+'　'+parsed.errors.slice(0,3).join(' '));
   for(const rows of [parsed.terms,parsed.conflicts])for(const term of rows){
    const key=termKey(term);
    if(!pairs.has(key))pairs.set(key,{term,origins:new Set()});
    pairs.get(key).origins.add(label);
   }
  }catch(e){
   if(file)throw e;
   if(e.name!=='NotFoundError')warnings.push(label+' 未能读取。'+e.message);
  }
 }
 if(ticket!==cycle)return;
 const warning=(skipped?' 已跳过 '+skipped+' 行。':'')+warnings.slice(0,3).join(' ');
 if(!loaded){
  $('termMsg').textContent=warning||'项目没有 glossary.tsv，可从现有初译提取候选，或直接生成无术语表的校审。';
  return;
 }
 // Make decisions against the latest local state, including edits made while
 // directories were being read. Shared seed rows only enter the merge once.
 const before=glossaryTerms.length,previous=new Map(termConflicts.map(t=>[termKey(t),t]));
 const incoming=[...termConflicts];
 for(const [key,{term}] of pairs)if(!ignoredTerms.has(key))incoming.push(term);
 const merged=combineGlossary(glossaryTerms,incoming);
 for(const c of merged.conflicts){
  const key=termKey(c),old=previous.get(key);
  c.origins=[...(pairs.get(key)?.origins||old?.origins||[])];
  c.existingOrigins=[...(pairs.get(c.source+'\t'+c.existingTarget)?.origins||old?.existingOrigins||[])];
 }
 const updated=merged.terms.length!==before||JSON.stringify(merged.conflicts)!==JSON.stringify(termConflicts);
 glossaryTerms=merged.terms;termConflicts=merged.conflicts;
 const names=new Set(glossaryTerms.map(t=>t.source));
 termCandidates=termCandidates.filter(t=>!names.has(t.source));
 const info='已读取 '+loaded+' 份术语表，新增 '+(glossaryTerms.length-before)+' 条，冲突 '+termConflicts.length+' 条。'+warning;
 if(updated)await termsChanged(info);
 else{$('termMsg').textContent=info;renderTerms()}
}
// A revision has an explicit project and a complete list of known old values.
// Validate the entire file before changing anything. Plain TSVs remain additive.
const revisionHeader='校订项目\t原文\t原译名\t原备注\t新译名\t新备注\t修改理由';
function applyGlossaryRevision(text){
 if(!job||reading||writing||reviewBusy)throw Error('请等当前项目读取完成再导入校订。');
 const edits=new Map();
 for(const [i,line] of list(text).entries()){
  if(!i||!line.trim())continue;
  const cols=line.split('\t').map(v=>v.trim());
  const [id,source,old,oldNote,target,note,reason]=cols;
  if(id!==job.id)throw Error('校订表与当前项目编号不同，未导入。');
  if(cols.length!==7||!source||!target||!reason||(!old&&oldNote))
   throw Error('校订表第 '+(i+1)+' 行不完整，未导入。');
  const next={source,target,note},prior={source,target:old,note:oldNote};
  if(combineGlossary([],old?[prior,next]:[next]).errors.length)
   throw Error('校订表第 '+(i+1)+' 行的术语格式无效，未导入。');
  const edit=edits.get(source)||{next,previous:new Set(),add:!old};
  if(edit.add!==!old||edit.next.target!==target||edit.next.note!==note)
   throw Error('同一原词有相互矛盾的校订，未导入。');
  if(old)edit.previous.add(old+'\t'+oldNote);
  edits.set(source,edit);
 }
 if(!edits.size)throw Error('校订表为空。');
 const before=JSON.stringify(termState()),nextTerms=new Map(glossaryTerms.map(t=>[t.source,t]));
 const ignored=new Set(ignoredTerms),removed=new Set([...ignored].map(k=>k.split('\t')[0]));
 const conflicts=new Map(),applied=new Set(),skipped=[];
 for(const c of termConflicts){
  if(!conflicts.has(c.source))conflicts.set(c.source,[]);
  conflicts.get(c.source).push(c);
 }
 let added=0;
 for(const [source,{next,previous,add}] of edits){
  const current=nextTerms.get(source);
  const known=t=>(t.target===next.target&&t.note===next.note)||previous.has(t.target+'\t'+(t.note||''));
  if((current?!known(current):!add||removed.has(source))||!(conflicts.get(source)||[]).every(known)){
   skipped.push(source);continue;
  }
  if(!current)added++;
  nextTerms.set(source,next);
  // Suppress only known superseded spellings on later reads of the same files.
  for(const pair of previous){
   const old=pair.split('\t')[0];
   if(old!==next.target)ignored.add(source+'\t'+old);
  }
  ignored.delete(termKey(next));
  applied.add(source);
 }
 const state={terms:[...nextTerms.values()],conflicts:termConflicts.filter(c=>!applied.has(c.source)),ignored:[...ignored]};
 const after=JSON.stringify(state);
 const note=skipped.length?' 保留 '+skipped.length+' 条本机差异或缺项（'+skipped.slice(0,4).join('、')+(skipped.length>4?' 等':'')+'）。':'';
 if(before===after){$('termMsg').textContent='没有需更新的条目。'+note;return}
 revisionUndo={before,after,candidates:termCandidates.slice()};
 glossaryTerms=state.terms;termConflicts=state.conflicts;ignoredTerms=ignored;
 termCandidates=termCandidates.filter(c=>!applied.has(c.source));
 $('termTab').value='terms';$('termQuery').value='';termPage=0;
 return termsChanged('校订已应用，核对 '+applied.size+' 条，其中新增 '+added+' 条。'+note+' 可在本页继续编辑或刷新前撤销。');
}
function undoTermRevision(){
 if(!revisionUndo||reading||writing||reviewBusy||revisionUndo.after!==JSON.stringify(termState()))return;
 const {before,candidates}=revisionUndo;
 loadTerms(JSON.parse(before));termCandidates=candidates;
 return termsChanged('已撤销本次校订，恢复导入前的术语及冲突选择。');
}
async function addTerms(file,ticket){
 if(file.size>8*1024*1024)throw Error('术语表超过 8 MB，请分批导入。');
 const text=unpack(await file.arrayBuffer()).text;
 if(ticket!==cycle)return;
 if(text.startsWith('校订项目\t')){
  if(list(text)[0]!==revisionHeader)throw Error('校订表列名不完整，未导入。');
  return applyGlossaryRevision(text);
 }
 return mergeTermSources([{file,label:'手动导入'}],ticket);
}
async function syncOutputTerms(dir,ticket){
 if(dir)await mergeTermSources([{dir,label:'初译'}],ticket);
}
async function syncProjectTerms(ticket){
 try{
  const sources=await translationTermSources();
  if(ticket===cycle)await mergeTermSources(sources,ticket);
 }catch(e){
  if(ticket===cycle)$('termMsg').textContent='术语表未更新，已保留本机版本。'+e.message;
 }
}
$('termTab').onchange=$('termQuery').oninput=()=>{termPage=0;renderTerms()};
$('undoTermRevision').onclick=undoTermRevision;
$('termNext').onclick=()=>{termPage++;renderTerms();$('termRows').scrollTop=0};
$('termPrev').onclick=()=>{termPage--;renderTerms();$('termRows').scrollTop=0};
$('termAdd').onclick=()=>setTerm({source:$('termSource').value,target:$('termTarget').value,note:$('termNote').value});
$('termImport').onclick=()=>$('termFile').click();
$('termFile').onchange=async()=>{
 const f=$('termFile').files[0];$('termFile').value='';
 if(f)try{await addTerms(f,cycle)}catch(e){$('termMsg').textContent=e.message||'请检查 TSV 文件和编码。'}
};
$('termDownload').onclick=()=>{
 save('glossary.tsv',formatGlossary(agreedTerms()),'text/tab-separated-values;charset=utf-8');
 if(termConflicts.length)$('termMsg').textContent='已导出无冲突术语，'+conflictSources().size+' 个原词留在项目中待核对。';
};
$('termRead').onclick=()=>syncProjectTerms(cycle);
$('termExtract').onclick=()=>{
 if(!job||!result)return;
 const names=new Set(glossaryTerms.map(t=>t.source));
 termCandidates=collectTermCandidates(job,reviewDraft||result).filter(t=>!names.has(t.source)&&!ignoredTerms.has(termKey(t)));
 $('termTab').value='candidates';$('termQuery').value='';termPage=0;
 $('termMsg').textContent='提取出 '+termCandidates.length+' 条可能的名称。仅在点击“采用”后用于校审。';
 renderTerms();
};
