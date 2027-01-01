// One small index per book. Blobs live separately so opening a book never
// fetches other volumes' rows, drafts or task folder handles.
let volumeSession=null,volumeBusy=false,volumeDB;
function openVolumes(){
 if(!volumeDB)volumeDB=new Promise((resolve,reject)=>{
  const req=indexedDB.open('GeminiGameTranslator-Volumes',1);
  req.onupgradeneeded=()=>{for(const name of ['books','originals','outputs','drafts'])req.result.createObjectStore(name)};
  req.onsuccess=()=>resolve(req.result);
  req.onerror=()=>reject(req.error);
 });
 return volumeDB;
}
async function volumeTx(names,write,fn){
 const db=await openVolumes();
 return new Promise((resolve,reject)=>{
  const tx=db.transaction(names,write?'readwrite':'readonly');
  const store=n=>tx.objectStore(n);
  let data,problem;
  const abort=e=>{problem=e;tx.abort()};
  tx.oncomplete=()=>resolve(data);
  tx.onabort=()=>reject(problem||tx.error||Error('本地保存失败。'));
  try{fn(store,x=>{data=x},abort)}catch(e){abort(e)}
 });
}
function volumeGet(name,key){
 return volumeTx([name],false,(store,ok)=>{
  const req=key===undefined?store(name).getAll():store(name).get(key);
  req.onsuccess=()=>ok(req.result);
 });
}
function volumeProblem(e){
 return e.name==='QuotaExceededError'?'浏览器本地空间不足，请释放空间并重试。':e.message||'请使用可保存本地记录的 Chrome 或 Edge。';
}
async function listVolumeBooks(){
 try{
  const books=await volumeGet('books');
  books.sort((a,b)=>b.time-a.time);
  $('volumeList').replaceChildren(...books.map(b=>new Option(b.name+' · '+b.slots.filter(v=>v.saved).length+'/'+b.slots.length+' 卷 · '+new Date(b.time).toLocaleString(),b.id)));
  $('volumeRecent').hidden=!books.length;
 }catch{$('volumeRecent').hidden=true}
}
function volumeTotals(b){
 return b.slots.reduce((a,v)=>({rows:a.rows+v.rows,parts:a.parts+v.parts,saved:a.saved+Number(!!v.saved)}),{rows:0,parts:0,saved:0});
}
function volumePendingReview(){
 return !!(reviewReport&&!reviewed()&&reviewRecord?.choices&&[...reviewRecord.choices.values()].some(c=>c.action==='accept'));
}
function volumeChanged(){
 const s=volumeSession;
 return !!(s&&s.book.slots[s.index-1].saved&&result?.ok&&result!==s.savedResult);
}
function syncVolumes(busy=reading||writing||reviewBusy,keepNote=false){
 const s=volumeSession;
 $('volumePanel').hidden=!s||switching;
 $('volumeResume').disabled=!!(busy||volumeBusy||activeSplit);
 if(!s)return;
 const {book:b,index}=s;
 const {rows,parts,saved}=volumeTotals(b);
 const locked=!!(busy||volumeBusy||activeSplit);
 const slot=b.slots[index-1];
 $('volumeTitle').textContent=b.name;
 $('volumeSummary').textContent=b.count.toLocaleString()+' 个原键 · '+rows.toLocaleString()+' 条待译 · '+parts.toLocaleString()+' 份 · 已保存 '+saved+' / '+b.slots.length+' 卷';
 $('volumeProgress').max=b.slots.length;$('volumeProgress').value=saved;
 const select=$('volumeSelect');
 select.replaceChildren(...b.slots.map(v=>new Option('第 '+v.index+' 卷 · '+v.count.toLocaleString()+' 项 · '+(v.saved?'已保存':v.task?'已建任务':'待处理'),v.index)));
 select.value=index;
 select.disabled=locked;
 $('volumeNext').disabled=locked||!b.slots.some(v=>!v.saved&&v.index!==index);
 $('volumeSave').disabled=locked||!job?.kv||!result?.ok||volumePendingReview();
 $('volumeExport').disabled=locked||saved!==b.slots.length||volumeChanged()||volumePendingReview();
 if(!locked&&!keepNote){
  if(volumePendingReview())$('volumeNote').textContent='请先合并已接受的校审修改，再保存本卷。';
  else if(volumeChanged())$('volumeNote').textContent='本卷已重新读取或修改，请核对后重新保存，整本将使用最新保存的译文。';
  else if(!slot.saved&&job&&result?.ok)$('volumeNote').textContent='本卷已通过检查。可先校审再保存，或直接保存本卷。';
  else if(!slot.saved&&job&&!result?.ok&&(!$('volumeNote').textContent||$('volumeNote').textContent.startsWith('本卷已通过')))$('volumeNote').textContent='请先完成第 '+index+' 卷的翻译和检查。每卷使用各自的任务文件夹。';
 }
}
function splitVolumesInWorker(file){
 return new Promise((resolve,reject)=>{
  const url=URL.createObjectURL(new Blob([$('engine').textContent],{type:'text/javascript'}));
  let worker;
  const finish=(data,error)=>{
   if(activeSplit!==stop)return;
   activeSplit=null;worker?.terminate();URL.revokeObjectURL(url);
   if(error)reject(error);else resolve(data);
  };
  const stop=()=>finish(null);
  activeSplit=stop;
  try{
   worker=new Worker(url,{name:'本地大文件分卷'});
   worker.onerror=worker.onmessageerror=()=>finish(null,Error('分卷线程中断，请检查浏览器内存。'));
   worker.onmessage=({data:m})=>{
    if(activeSplit!==stop)return;
    if(m.type==='volumeStatus')showSplit(m.percent,m.label,m.done.toLocaleString()+' 条');
    if(m.type==='error')finish(null,Error(m.message));
    if(m.type==='volumes')finish(m);
   };
   worker.postMessage({file,volumes:true});
  }catch(e){finish(null,e)}
 });
}
async function beginVolumes(doc,ticket){
 splitState('busy');showSplit(0,'准备自动分卷',doc.name);
 try{
  if(doc.file.size>volumeLimits.source)throw Error('单层 JSON 大文件上限为 512 MiB。');
  doc.d=null;
  const prepared=await splitVolumesInWorker(doc.file);
  if(!prepared||ticket!==cycle)return false;
  const {header,slots}=prepared;
  const book={...header,name:doc.name,time:Date.now(),id:crypto.randomUUID(),last:1,
   slots:slots.map(({blob,...v})=>({...v,saved:false,rev:0})),terms:termState()};
  showSplit(96,'正在本机保存原文分卷',slots.length+' 卷');
  $('stopSplit').hidden=true;
  await volumeTx(['books','originals'],true,store=>{
   for(const v of slots)store('originals').add(v.blob,[book.id,v.index]);
   store('books').add(book,book.id);
  });
  listVolumeBooks();
  if(ticket!==cycle)return false;
  return await openVolume(book.id,1);
 }catch(e){
  if(ticket!==cycle)return false;
  splitState('error');showSplit(0,'分卷未完成',volumeProblem(e));$('msg').textContent=volumeProblem(e);
  syncVolumes();return false;
 }
}
// A write may touch several stores. Check the observed revision inside the
// transaction, so a stale tab cannot overwrite a newer saved translation.
async function changeBook(s,update,stores=[],last=s.index){
 const {book,index}=s;
 const latest=await volumeTx(['books',...stores],true,(store,ok,abort)=>{
  const books=store('books'),read=books.get(book.id);
  read.onsuccess=()=>{
   try{
    const b=read.result,v=b?.slots[index-1];
    if(!v||v.rev!==book.slots[index-1].rev)throw Error('另一页面已保存此卷，请从最近大文件重新打开。');
    update(b,v,store);
    if(volumeTotals(b).rows>volumeLimits.rows)throw Error('各卷待译合计超过 200 万条，请缩小筛选范围。');
    b.time=Date.now();b.last=last;
    books.put(b,b.id);ok(b);
   }catch(e){abort(e)}
  };
 });
 s.book=latest;
 if(s===volumeSession)syncVolumes();
 listVolumeBooks();
}
// The newer state can deliberately re-adopt a deleted name or edit its note.
function joinVolumeTerms(preferred,older){
 const ignored=new Set([...(preferred?.ignored||[]),...(older?.ignored||[])]);
 for(const t of preferred?.terms||[])ignored.delete(termKey(t));
 const rows=[...(preferred?.terms||[]),...(preferred?.conflicts||[]),...(older?.terms||[]),...(older?.conflicts||[])];
 const confirmed=new Set([...savedAliasChoices(preferred),...savedAliasChoices(older)]);
 const merged=combineGlossary([],rows.filter(t=>!ignoredTerm(t,ignored,confirmed)));
 return {terms:merged.terms,conflicts:merged.conflicts,ignored:[...ignored],confirmedAliases:[...confirmed].filter(k=>!ignored.has(k))};
}
async function trackVolumeTask(record){
 const s=volumeSession;
 if(!s||!record.volumeRef||record!==linked)return;
 await changeBook(s,(b,v)=>{
  v.task=record.name;v.id=record.state.id;
  v.rows=sentCount(job);v.parts=job.sendBlocks;
  b.terms=joinVolumeTerms(termState(),b.terms);
 });
}
async function openVolume(id,number,exactRecord=null){
 const book=await volumeGet('books',id);
 if(!book)throw Error('找不到大文件记录。请重新选择原始 JSON。');
 const index=Number(number||book.last),slot=book.slots[index-1];
 if(!slot)throw Error('分卷不存在。');
 const source=await volumeGet('originals',[id,index]);
 if(!source)throw Error('本卷原文记录缺失，请重新导入原文件。');
 const s={book,index,source,savedResult:null};
 const name=book.name.replace(/\.json$/i,'')+'_卷'+z(index)+'.json';
 const record=exactRecord||(slot.task&&await library('get',slot.task));
 const draft=slot.saved&&await volumeGet('drafts',[id,index]);
 $('volumeNote').textContent='';
 let warning='';
 if(record?.volumeRef?.id===id&&record.volumeRef.index===index){
  try{
   await connectProject(record,s);
   if(volumeSession===s&&job?.id===record.state.id&&linked===record){
    loadTerms(joinVolumeTerms(book.terms,termState()));
    // Other volumes may have added the first usable terms or new conflicts.
    syncReview();
    if(draft&&result?.ok&&sameVolumeSettings(draft.state,record.state)&&sameAnswers(draft.result,result))s.savedResult=result;
    if(!slot.saved&&result?.ok)$('volumeNote').textContent='本卷已通过检查，可以直接保存或先做双语校审。';
    syncVolumes();return true;
   }
  }catch(e){warning='未能重连任务目录，请重新授权或手动读取译文。'+e.message}
 }
 const d=unpack(await source.arrayBuffer());
 const state=draft?.state;
 const ok=await setDocument({d,name,kv:true,volume:s,state});
 if(!ok||volumeSession!==s)return false;
 loadTerms(joinVolumeTerms(book.terms,state?.glossary));
 if(draft&&state.id===job.id){
  s.savedResult=draft.result;
  baseResult=draft.result;displayResult(draft.result);
  navigateTo('Check');
 }
 $('volumeNote').textContent=warning||(draft?'已恢复第 '+index+' 卷保存的译文。':!sentCount(job)?'本卷没有待译项，请直接保存本卷。':'本卷共 '+sentCount(job).toLocaleString()+' 条待译。创建任务时，请为本卷使用独立的任务目录。');
 syncVolumes();
 return true;
}
function sameVolumeSettings(a,b){
 return ['id','scope','trust','onlyRef','redo','prior','overrides','roles','credits','aliases'].every(k=>JSON.stringify(a[k])===JSON.stringify(b[k]));
}
function sameAnswers(a,b){
 if(a?.found?.size!==b?.found?.size)return false;
 for(const [k,v] of a.found)if(b.found.get(k)!==v)return false;
 return true;
}
async function runVolume(action){
 if(volumeBusy||activeSplit||reading||writing||reviewBusy)return;
 volumeBusy=true;syncVolumes();
 const main=$('steps').parentElement;
 main.inert=true;
 try{await action()}
 catch(e){
  const target=!volumeSession||switching?'workspaceNote':'volumeNote';
  $(target).textContent=volumeProblem(e);
 }finally{
  volumeBusy=false;main.inert=false;syncVolumes(undefined,true);
 }
}
async function switchVolume(n){
 const s=volumeSession;
 if(!s||s.index===n)return;
 if((volumeChanged()||(!s.book.slots[s.index-1].saved&&sentCount(job)&&result?.ok)||volumePendingReview()||((!linked||manualRead||links.some(l=>!l.dir))&&result&&!result.ok&&receivedCount(job,result)))&&
    !confirm('本卷有未保存的译文或校审修改。切卷会离开当前预览，仍要切换吗？'))return;
 const local=termState();
 await changeBook(s,b=>{b.terms=joinVolumeTerms(local,b.terms)},[],n);
 await openVolume(s.book.id,n);
}
async function saveVolume(){
 const s=volumeSession,plan=job,answer=result;
 if(!s||!plan?.kv||!answer?.ok||volumePendingReview())return;
 const {book,index}=s,slot=book.slots[index-1];
 if(slot.saved&&volumeChanged()&&!confirm('用当前通过检查的译文替换本卷已保存的版本？原任务目录保持不变。'))return;
 $('volumeNote').textContent='正在核对本卷原文与译文…';
 const original=unpack(await s.source.arrayBuffer());
 if(s!==volumeSession||plan!==job||result!==answer||original.text!==plan.d.text||
   original.mode!==plan.d.mode||original.bom.length!==plan.d.bom.length||slot.count!==plan.records.length)
  throw Error('原文、设置或译文发生变化，请重新打开这一卷。');
 const output=new Blob([repack(plan.d,kvBuild(plan,answer.found,'all'))],{type:'application/json'});
 const state=projectState();delete state.content;
 const key=[book.id,index];
 const notes=termState();
 await changeBook(s,(b,v,store)=>{
  store('outputs').put(output,key);
  store('drafts').put({state,result:answer},key);
  v.rev++;v.saved=true;v.bytes=output.size;v.rows=sentCount(plan);v.parts=plan.sendBlocks;
  v.id=plan.id;v.task=linked?.name||(s.savedResult===answer?v.task:null);
  b.terms=joinVolumeTerms(notes,b.terms);
 },['outputs','drafts']);
 s.savedResult=answer;
 loadTerms(s.book.terms);syncReview();
 const remaining=s.book.slots.filter(v=>!v.saved).length;
 $('volumeNote').textContent='第 '+index+' 卷已保存。'+(remaining?'还剩 '+remaining+' 卷，可切换到下一卷。':'全部保存完毕，可以导出完整 JSON。');
}
async function exportVolumes(){
 const s=volumeSession;
 if(!s||volumeChanged()||volumePendingReview())return;
 // Read one consistent snapshot. Blob slicing does not decode or concatenate
 // hundreds of megabytes of text on the renderer's JS heap.
 const parts=await volumeTx(['books','outputs'],false,(store,ok,abort)=>{
  const index=store('books').get(s.book.id);
  index.onsuccess=()=>{
   const b=index.result;
   if(!b||b.slots.some(v=>!v.saved||v.rev!==s.book.slots[v.index-1].rev)||
     b.count!==b.slots.reduce((n,v)=>n+v.count,0)){
    abort(Error('尚有未保存的卷，或其他页面修改了记录。请重新打开总项目。'));return;
   }
   const blobs=[];
   const comma=new Uint8Array(b.mode==='utf-8'?[44]:b.mode==='utf-16le'?[44,0]:[0,44]);
   for(const v of b.slots){
    const q=store('outputs').get([b.id,v.index]);
    q.onsuccess=()=>{
     const out=q.result;
     if(!out||out.size!==v.bytes||out.size<=v.head+v.tail){abort(Error('第 '+v.index+' 卷保存不完整，请重新保存。'));return}
     if(v.index>1)blobs.push(comma);
     blobs.push(out.slice(v.head,out.size-v.tail));
    };
   }
   ok(blobs);
  };
 });
 const name=s.book.name.replace(/\.json$/i,'')+'_简中.json';
 save(name,new Blob(parts,{type:'application/json'}),'application/json');
 $('volumeNote').textContent='已生成 '+name+'，按原顺序保留全部 '+s.book.count.toLocaleString()+' 个键。';
}
$('volumeSelect').onchange=()=>{const n=Number($('volumeSelect').value);runVolume(()=>switchVolume(n))};
$('volumeNext').onclick=()=>{
 const {index,book}=volumeSession;
 const next=book.slots.slice(index).concat(book.slots.slice(0,index-1)).find(v=>!v.saved);
 if(next)runVolume(()=>switchVolume(next.index));
};
$('volumeResume').onclick=()=>runVolume(()=>openVolume($('volumeList').value));
$('volumeSave').onclick=()=>runVolume(saveVolume);
$('volumeExport').onclick=()=>runVolume(exportVolumes);
listVolumeBooks();
