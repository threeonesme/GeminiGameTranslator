// Keep the reversible plan and granted directory handles in this browser only.
// The folder shared with the model contains no seed, local paths or old values.
let linked=null,links=[],baseResult=null,manualRead=false,libraryDB;
function openLibrary(){
 if(!libraryDB)libraryDB=new Promise((resolve,reject)=>{
  const req=indexedDB.open('GeminiGameTranslator-Projects',1);
  req.onupgradeneeded=()=>req.result.createObjectStore('tasks',{keyPath:'name'});
  req.onerror=()=>reject(req.error);
  req.onsuccess=()=>resolve(req.result);
 });
 return libraryDB;
}
async function library(action,key){
 const db=await openLibrary();
 return new Promise((resolve,reject)=>{
  const tx=db.transaction('tasks',action==='put'?'readwrite':'readonly');
  const store=tx.objectStore('tasks');
  const req=action==='getAllKeys'?store.getAllKeys():store[action](key);
  tx.oncomplete=()=>resolve(req.result);
  tx.onabort=()=>reject(tx.error);
 });
}
async function listProjects(){
 try{
  const names=(await library('getAllKeys')).sort().reverse();
  $('recentList').replaceChildren(...names.map(name=>new Option(name,name)));
  if(linked&&names.includes(linked.name))$('recentList').value=linked.name;
  $('recentRow').hidden=$('recentList').hidden=$('openRecent').hidden=!names.length;
 }catch{$('workspaceNote').textContent='浏览器无法保存项目记录。请另存备份合并页，保管好原文和任务文件夹。'}
}
// Prevent an older tab from replacing new review choices or retry links.
// For a volume-backed directory compare the task revision in the same IDB
// transaction as the write. Queue updates from this particular open task.
const volumeTaskWrites=new WeakMap();
function writeVolumeTask(active,data){
 const pending=volumeTaskWrites.get(active)||Promise.resolve();
 const next=pending.catch(()=>{}).then(async()=>{
  const db=await openLibrary();
  return new Promise((resolve,reject)=>{
   const tx=db.transaction('tasks','readwrite'),store=tx.objectStore('tasks');
   const read=store.get(active.name);
   const revision=active.taskRevision||0;
   let stale=false;
   read.onsuccess=()=>{
    if((read.result?.taskRevision||0)!==revision){stale=true;tx.abort();return}
    try{store.put({...data,taskRevision:revision+1})}catch{tx.abort()}
   };
   tx.oncomplete=()=>{active.taskRevision=revision+1;resolve()};
   tx.onabort=()=>reject(stale?Error('另一页面已更新任务，请重新打开大文件。'):tx.error);
  });
 });
 volumeTaskWrites.set(active,next);
 return next;
}
async function remember(){
 const active=linked;
 if(!active)return;
 try{
  // Only directory-backed patches can be reopened. Manual imports are transient.
  const data={...active,links:links.filter(l=>l.dir)};
  if(active.volumeRef)await writeVolumeTask(active,data);
  else await library('put',data);
  if(linked===active)await listProjects();
 }catch(e){
  if(linked===active){
   if(active.volumeRef)$('volumeNote').textContent=e?.message||'任务记录保存失败。请保留原文和任务目录。';
   $('workspaceNote').textContent='项目已关联，但浏览器未能保存记录。关闭前请备份合并页，下次手动关联目录。';

  }
 }
}
// Scope a copyable instruction to a range of actual manifest entries. Neither
// the project file, the IDs nor the directory for the next batch change.
const batchSize=100;
function validBatchSize(value){
 const n=Number(value);
 return Number.isInteger(n)&&n>=1&&n<=30000?n:batchSize;
}
let localSerialSize=batchSize;
function serialBatchSize(){return validBatchSize(linked?linked.serialLimit:localSerialSize)}
function batchInstruction(content,files,start,end){
 const range='本轮仅处理 TASK.txt 清单中从 '+files[start]+' 到 '+files[end]+' 的 '+(end-start+1)+' 份文件，含首尾。按清单顺序执行，不补造跳号。';
 return range+content.replace('全部 TXT','本批 TXT').replace('连续处理到最后','连续处理到本批末尾')+' 本批完成后停止，报告本批的完成和遗漏情况，不进入下一批。';
}
function batchCommand(select,box,content,files,key,limit=batchSize){
 const count=files.length;
 box.hidden=count<=limit;
 const chosen=select.dataset.project===key&&select.options.length?select.value:job?.xunity?'0':'';
 select.dataset.project=key;
 if(box.hidden){select.replaceChildren();return content}
 const choices=[new Option('全部 '+count.toLocaleString()+' 份','')];
 for(let i=0;i<count;i+=limit){
  const last=Math.min(i+limit,count)-1;
  const names=[files[i],files[last]].map(f=>f.split('.')[0]);
  const progress=names[0]===names[1]?names[0]:names[0]+' 至 '+names[1];
  choices.push(new Option('第 '+(i/limit+1)+' 批 · '+progress,String(i)));
 }
 select.replaceChildren(...choices);
 if(chosen!==''&&+chosen<count)select.value=chosen;
 if(select.value==='')return content;
 const start=Number(select.value),end=Math.min(count,start+limit)-1;
 return batchInstruction(content,files,start,end);
}
let lastBatchResult=null;
function showBinding(){
 $('projectStatus').textContent=linked?'当前项目　'+linked.name:'新项目';
 $('pull').hidden=!(folder||links.length&&baseResult);

 const info=linked?linked.name+(linked.legacy?' / Gemini任务':'')+' / ':'';
 $('boundOutput').textContent=(manualRead&&folder?'当前为手动译文，点击“读取项目译文”可重新读取目录。':'')+
  (folder?'已关联　'+info+(linked?.parallel?linked.parallel.groups.length+' 个并行目录':'output'):'')+(links.length?'　·　续翻 '+links.length+' 轮':'');
 const target=links.filter(l=>l.dir).at(-1);
 const run=target||linked,parallel=run?.parallel,done=finishedTranslationFiles(run);
 $('serialGuide').hidden=!!parallel;
 renderParallelPanel($('translationLanes'),parallel,commands,done);
 renderParallelPanel($('checkLanes'),parallel,null,done);
 if(parallel){
  $('translationBatch').hidden=true;
  $('task').value='';
  return;
 }
 $('targetDir').hidden=!linked&&!target;
 $('targetDir').textContent=target?'本轮请选择　'+target.name:linked?'请选择　'+linked.name+(linked.legacy?' / Gemini任务':''):'';
 const cmd=target?commands+' 这是一份续翻任务，分片与行号可能不连续，只处理清单中实际列出的编号，保留所有原编号。':commands;
 const limit=serialBatchSize(),files=job?.sendBlocks>1?translationFileNames(job,target?.allowed):[];
 $('serialAmountBox').hidden=files.length<2;
 $('serialAmount').value=limit;
 const key=(target?.name||job?.id||'')+'/'+limit;
 $('task').value=batchCommand($('translationRange'),$('translationBatch'),cmd,files,key,limit);
 if(result!==lastBatchResult&&nextBatchStart&&!$('translationBatch').hidden){
  $('translationRange').value=String(nextBatchStart);
  $('task').value=batchCommand($('translationRange'),$('translationBatch'),cmd,files,key,limit);
 }
 lastBatchResult=result;
}
$('translationRange').onchange=()=>{$('copyMsg').textContent='';showBinding();syncFlow()};
$('serialApply').onclick=async()=>{
 if(!$('serialAmount').reportValidity()||reading||writing||reviewBusy)return;
 const limit=validBatchSize($('serialAmount').value);
 if(linked)linked.serialLimit=limit;else localSerialSize=limit;
 lastBatchResult=null;describeQC();showBinding();
 if(!$('translationBatch').hidden){
  const files=translationFileNames(job,links.filter(l=>l.dir).at(-1)?.allowed);
  const next=files.findIndex(name=>job.blocks[+name.slice(5,-4)-1].some(r=>!r.localOnly&&!result?.found.has(r.n)));
  $('translationRange').value=String(nextBatchStart||Math.floor(Math.max(0,next)/limit)*limit);
  showBinding();
 }
 $('copyMsg').textContent='已调整。请复制新指令，已生成的文件不变。';
 syncFlow();
 if(linked)await remember();
};
function detachProject(keepTerms=false){
 const before=linked;
 const relay=currentRelay();
 if(relay)pauseRelay(relay);
 clearRetryFailure();
 resetBilingual();
 linked=null;links=[];folder=null;baseResult=null;manualRead=false;
 $('continueStatus').textContent='';
 if(!keepTerms)loadTerms(null);
 $('scanState').textContent=$('retryStatus').textContent='';
 $('includeMissing').checked=$('includeBroken').checked=$('includeSuspect').checked=true;
 $('includeMinor').checked=false;
 $('issueList').open=false;
 if(before)$('workspaceNote').textContent='已离开上一项目。修改设置后请创建新任务，历史项目可从列表恢复。';
 showBinding();
}
async function accessDir(dir,mode='read'){
 if(!dir)throw Error('请重新选择项目文件夹。');
 if(dir.queryPermission&&await dir.queryPermission({mode})!=='granted'){
  if(!dir.requestPermission||await dir.requestPermission({mode})!=='granted')throw Error('需要目录访问权限，请重新打开项目并允许读取。');
 }
 return dir;
}
function stateDoc(state){
 if(!state||typeof state.name!=='string'||typeof state.content!=='string'||state.content.length>4*Math.ceil(projectLimits.source/3)||
    !/^[0-9A-F]{8}$/.test(state.id)||typeof state.template!=='string')throw Error('本地项目记录无效。请检查备份。');
 const bytes=readProjectBytes(state.content);
 return {name:state.name,d:unpack(bytes),kv:state.kv!==false,state};
}
async function legacyPlan(root){
 const file=await (await root.getFileHandle('本地合并页.html')).getFile();
 if(file.size>projectLimits.backup)throw Error('旧合并页过大。');
 // Read only the inert JSON payload. Never load the HTML as a document.
 const match=/<script\s+id="seed"\s+type="application\/json">([^<]*)<\/script>/i.exec(await file.text());
 if(!match)throw Error('旧合并页缺少原文记录。');
 return JSON.parse(match[1]);
}
async function checkManifest(dir,plan){
 const file=await (await dir.getFileHandle('TASK.txt')).getFile();
 if(file.size>projectLimits.manifest)throw Error('任务清单过大。');
 const text=await file.text();
 const lines=list(text),start=lines.lastIndexOf('文件清单');
 const actual=lines.slice(start+1).filter(s=>s.trim());
 // Legacy manifests cover all original IDs. New ones omit local rows and
 // whole protected blocks but never renumber anything that follows them.
 const matches=legacy=>{
  let i=0;
  for(const [part,block] of plan.blocks.entries()){
   const group=legacy?block:block.filter(r=>!r.localOnly);
   if(group.length&&taskManifestLine(part+1,group)!==actual[i++])return false;
  }
  return i===actual.length&&i>0;
 };
 if(start<0||(!matches(false)&&!matches(true)))throw Error('清单的编号或分片与当前方案不符，未关联。请选原任务的文件夹和备份。');
}
async function connectProject(record,volume=null){
 const {dir,state}=record;
 const expected=cycle;
 await accessDir(dir);
 const parallel=await readParallelInfo(dir,'translation');
 const output=parallel?dir:await dir.getDirectoryHandle('output');
 if(cycle!==expected)return;
 if(!await setDocument({...stateDoc(state),volume}))return;
 const plan=job;
 if(plan.id!==state.id)throw Error('恢复后的编号与原项目不同，已停止关联。请检查原项目备份。');
 await checkManifest(dir,plan);
 if(plan!==job)return;
 if(parallel)verifyParallelFiles(parallel,translationFileNames(plan),plan.id);
 record.parallel=parallel;
 if(record.creditChoices)applyCreditChoices(plan,current.credits=new Map(record.creditChoices));
 linked=record;folder=output;links=record.links||[];
 loadTerms(record.glossary||state.glossary);
 showBinding();
 $('workspaceNote').textContent='';
 await remember();
 if(linked===record){
  navigateTo('Check');
  await scanOutputs();
  if(linked===record&&waitingForFirstOutput())navigateTo('Send');
 }
}
async function openSaved(pick){
 const expected=cycle;
 $('openProject').disabled=$('openRecent').disabled=true;
 try{
  let record;
  if(pick){
   const root=await window.showDirectoryPicker({id:'open-translation',mode:'read'});
   const saved=await library('get',root.name).catch(()=>null);
   let dir=root,legacy=false;
   try{dir=await root.getDirectoryHandle('Gemini任务');legacy=true}
   catch(e){if(e.name!=='NotFoundError')throw e}
   const identical=saved&&(!dir.isSameEntry||await dir.isSameEntry(saved.dir));
   const state=legacy?await legacyPlan(root):identical?saved.state:job?projectState():null;
   if(!state)throw Error('没有这份原文记录。请先载入对应的备份合并页，或用相同原文和设置重新切分后再打开项目。旧版请选择含本地合并页的外层目录。');
   record={...(identical?saved:{}),name:root.name,root,dir,legacy,state};
   if(!identical&&!legacy&&volumeSession&&job?.kv){
    record.volumeRef={id:volumeSession.book.id,index:volumeSession.index};
   }
  }else{
   record=await library('get',$('recentList').value);
   if(!record)throw Error('本机未找到项目记录，请手动打开项目文件夹。');
  }
  if(cycle!==expected)return;
  $('workspaceNote').textContent='正在恢复项目设置和译文…';
  if(record.volumeRef&&await volumeGet('books',record.volumeRef.id)){
   await runVolume(async()=>{
    await openVolume(record.volumeRef.id,record.volumeRef.index,record);
    if(linked===record&&volumeSession)await trackVolumeTask(record);
   });
  }else await connectProject(record);
 }catch(e){
  if(e.name!=='AbortError')$('workspaceNote').textContent=e.name==='NotFoundError'?'未找到完整项目。请选择含 TASK.txt 的目录，旧版请选择含本地合并页的外层目录。':e.message;
 }finally{$('openProject').disabled=$('openRecent').disabled=false}
}
$('openProject').hidden=!window.showDirectoryPicker;
$('openProject').onclick=()=>openSaved(true);
$('openRecent').onclick=()=>openSaved(false);
