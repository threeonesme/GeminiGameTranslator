// Every run writes into a fresh sibling. All previous outputs are read-only.
let reading=false,issueIndex=0,issueSource=null,issueItems=[],chosen=new Set(),adjustments=new Map();
const groups=['missing','broken','suspect','minor'];
const checkFor=type=>$('include'+type[0].toUpperCase()+type.slice(1));
function stampName(retry,id){
 const d=new Date();
 const stamp=[d.getFullYear(),z(d.getMonth()+1,2),z(d.getDate(),2),'_',z(d.getHours(),2),z(d.getMinutes(),2),z(d.getSeconds(),2),z(d.getMilliseconds(),3)].join('');
 return (retry?'续翻_':'翻译_')+stamp+'_'+id;
}
async function writeLocalFile(dir,name,data){
 const file=await dir.getFileHandle(name,{create:true});
 const writer=await file.createWritable();
 try{await writer.write(data);await writer.close()}
 catch(e){try{await writer.abort()}catch{}throw e}
}
async function taskParent(reuse){
 const parent=reuse&&linked?.parent?await accessDir(linked.parent,'readwrite'):await window.showDirectoryPicker({id:'game-projects',mode:'readwrite'});
 for(const h of [linked?.root||linked?.dir,folder,reviewDir,...links.map(l=>l.dir)]){
  if(!h)continue;
  if((parent.isSameEntry&&await parent.isSameEntry(h))||(h.resolve&&await h.resolve(parent)!==null))
   throw Error('请选上一级“游戏任务”目录，新任务应放在原任务外。');
 }
 return parent;
}
async function writeTaskTree(parent,name,files,progress){
 const dir=await parent.getDirectoryHandle(name,{create:true});
 for await(const existing of dir.values())throw Error('同名任务已存在，请重试。');
 const input=await dir.getDirectoryHandle('input',{create:true});
 const output=await dir.getDirectoryHandle('output',{create:true});
 let n=0;
 for(const item of files){
  const destination=item.name.startsWith('input/')?input:dir;
  await writeLocalFile(destination,item.name.split('/').at(-1),item.data);
  progress(++n);
 }
 return {dir,output};
}
async function createRun(retry,parallelMode=false){
 if(!sentCount(job)||writing||reading||reviewBusy||retry&&!parallelMode&&!chosen.size)return;
 const countInput=$(retry?'continueWorkers':'workers');
 const amountInput=$(retry?'continueBatchSize':'startBatchSize');
 if(parallelMode&&(!countInput.reportValidity()||!amountInput.reportValidity()))return;
 const amount=validBatchSize(amountInput.value);
 const plan=job,previous=result,automatic=retry&&parallelMode;
 if(automatic&&(!folder||manualRead||!result))return;
 let selected=retry&&!automatic?new Set(chosen):null;
 const message=$(automatic?'continueStatus':retry?'retryStatus':'msg');
 const name=(parallelMode?'并行':'')+stampName(retry,plan.id);
 const count=parallelMode?parallelCount(countInput.value):1;
 message.textContent='';
 writing=$('folder').disabled=$('retryTask').disabled=true;syncFlow();
 try{
  // An imported legacy task only grants access to that task, not its parent.
  const parent=await taskParent(retry);
  if(plan!==job||retry&&result!==previous)return;
  if(automatic){
   message.textContent='正在重新检查初译和历次续翻…';
   await scanOutputs(null,false,true);
   if(plan!==job||!result||manualRead)return;
   selected=new Set();
   for(const row of plan.rows)if(!row.localOnly&&!result.found.has(row.n))selected.add(row.n);
   if(!selected.size){$('scanState').textContent='已全部收齐，无需新建续翻任务。';return}
  }
  const files=jobFiles(plan,selected,parallelMode?[]:agreedTerms(),parallelMode).filter(f=>!f.name.endsWith('/'));
  const state=retry?null:projectState();
  $('writeBox').hidden=retry;
  const progress=$(automatic?'continueProgress':'writeProgress');
  progress.value=0;
  if(automatic)progress.hidden=false;
  const update=(n,total=files.length)=>{
   if(plan!==job)return;
   (retry?message:$('writeStatus')).textContent='正在写入 '+name+'　·　'+n+' / '+total+' 个文件';
   progress.max=total;progress.value=n;
  };
  update(0);
  const {dir,output,parallel}=parallelMode?
   await writeParallelRun(parent,name,files,retry?'retry':'translation',plan.id,count,agreedTerms(),update,amount):
   await writeTaskTree(parent,name,files,update);
  if(plan!==job)return;
  if(retry){
   links.push({name,dir,allowed:selected,parallel});
   if(linked)linked.parent=parent;
   message.textContent=parallel?'':'已生成 '+name+'，共 '+selected.size+' 行。请将该目录交给 Gemini，完成后点击“读取项目译文”。';
  }else{
   detachProject(true);
   linked={name,dir,parent,state,parallel,serialLimit:amount};
   if(volumeSession)linked.volumeRef={id:volumeSession.book.id,index:volumeSession.index};
   folder=parallel?dir:output;
   result=null;
   $('paste').value='';
   $('workspaceNote').textContent='项目设置仅保存在此浏览器。下次从列表中选择项目即可继续。';
   message.textContent='';
  }
  refresh();

  showTask();
  await remember();
  if(!retry&&linked?.volumeRef){
   try{await trackVolumeTask(linked)}catch(e){$('volumeNote').textContent='任务已创建，但总项目未能关联。'+volumeProblem(e)}
  }
 }catch(e){
  if(plan===job&&e.name!=='AbortError')message.textContent='写入未完成。'+e.message+' 请确认保存位置和目录权限。';
 }finally{
  $('continueProgress').hidden=true;
  writing=false;$('writeBox').hidden=true;$('folder').disabled=!sentCount(job);inspectResults();syncReview();
 }
}
// A directory handle can outlive its folder. Only an explicit unlink removes
// the selected reference. A failed read must not discard the other rounds.
let retryFailure=null;
function clearRetryFailure(){
 retryFailure=null;
 $('retryRecovery').hidden=true;
 $('retryRecoveryTitle').textContent=$('retryRecoveryDetail').textContent='';
}
function showRetryFailure(link,base,error){
 const missing=error.name==='NotFoundError';
 retryFailure=link;
 $('retryRecoveryTitle').textContent=(missing?'找不到续翻目录或其中的输出':'无法读取续翻目录')+'　'+link.name;
 $('retryRecoveryDetail').textContent='已读取原任务 '+receivedCount(job,base).toLocaleString()+' 行有效译文。'+
  (missing?'本轮目录可能被删除、改名或移动。':'请检查目录权限和输出文件。'+error.message);
 $('retryRecovery').hidden=false;
}
async function unlinkRetry(link){
 const index=links.indexOf(link);
 if(index<0||reading||writing||reviewBusy)return;
 links.splice(index,1);clearRetryFailure();showBinding();
 // Start the authoritative scan in the same click. No stale rows are
 // exportable while the updated project record is being saved.
 const plan=job,project=linked;
 const saved=remember();
 await scanOutputs(null,true);
 await saved;
 if(plan===job&&project===linked&&result&&!retryFailure){
  $('scanState').textContent='已取消关联 '+link.name+'。已重读其余译文，磁盘文件未改动。'+$('scanState').textContent;
 }
}
$('unlinkMissing').onclick=()=>unlinkRetry(retryFailure);
$('recheckRetry').onclick=()=>scanOutputs(null,true);
function inspectResults(){
 $('retryBox').hidden=(!result&&!links.length)||!sentCount(job);
 $('retryHint').textContent=linked?.parent?'续翻将另建同级目录。原任务仍在运行时，建议等它停下再生成。':'首次生成续翻时，请选“游戏任务”作为保存位置。请勿放进原任务内。';
 if(issueSource!==result){
  issueSource=result;issueIndex=0;adjustments.clear();chosen.clear();issueItems=[];
  $('issueFilter').value='all';
  $('issueRows').replaceChildren();
  if(result&&job?.rows.length){
   const byType={missing:[],broken:[],suspect:[],minor:[]};
   for(const row of job.rows){
    if(row.localOnly)continue;
    const n=row.n;
    const type=result.blocked.has(n)?'broken':!result.found.has(n)?'missing':result.recommended.has(n)?'suspect':result.suspect.has(n)?'minor':null;
    if(type)byType[type].push({row,type,reason:result.blocked.get(n)||result.suspect.get(n)||'缺少译文'});
   }
   for(const type of groups)$(type+'Num').textContent=byType[type].length.toLocaleString();
   issueItems=[...byType.broken,...byType.suspect,...byType.missing,...byType.minor];
  }
 }
 updateChoices();
 $('attached').replaceChildren(...links.map((l,i)=>{
  const div=document.createElement('div'),b=document.createElement('button');
  div.append('第 '+(i+1)+' 轮　'+l.name+'　·　'+l.allowed.size+' 行');
  b.textContent='取消关联';b.disabled=reading||writing;
  b.onclick=()=>unlinkRetry(l);
  div.append(b);
  return div;
 }));
}
function updateChoices(){
 if(!job||!result||!job.rows.length)return;
 const enabled=Object.fromEntries(groups.map(t=>[t,checkFor(t).checked]));
 chosen=new Set();const files=new Set();
 for(const {row,type} of issueItems)if(adjustments.get(row.n)??enabled[type]){chosen.add(row.n);files.add(row.part)}
 $('retryCount').textContent=chosen.size?'将续翻 '+chosen.size.toLocaleString()+' 行　·　'+files.size+' 份':issueItems.length?'未选择续翻行':'没有待续翻行';
 $('retryTask').disabled=$('retryZip').disabled=reading||writing||!chosen.size;
 $('addRetryFiles').disabled=$('attachRetry').disabled=reading||writing;
 renderIssues();
}
function renderIssues(){
 if(!$('issueList').open||!result)return;
 const type=$('issueFilter').value,items=type==='all'?issueItems:issueItems.filter(r=>r.type===type);
 const limit=30,start=issueIndex*limit;
 $('issuePage').textContent=items.length?(start+1)+'–'+Math.min(items.length,start+limit)+' / '+items.length:'没有匹配项';
 $('issuePrev').disabled=start===0;
 $('issueNext').disabled=start+limit>=items.length;
 $('issueRows').replaceChildren(...items.slice(start,start+limit).map(({row,reason})=>{
  const line=document.createElement('label'),check=document.createElement('input'),label=document.createElement('span');
  line.className='issue';check.type='checkbox';check.checked=chosen.has(row.n);
  check.onchange=()=>{adjustments.set(row.n,check.checked);const top=$('issueRows').scrollTop;updateChoices();$('issueRows').scrollTop=top};
  label.append(check,' 第 '+row.part+' 份 · '+(row.pos?rowPosition(row)+' · ':'')+row.tag+'\n'+reason.replace(row.tag+' ',''));
  line.append(label);
  for(const v of [row.line,result.found.get(row.n)||'未取得有效译文']){
   const t=document.createElement('span');t.textContent=v;line.append(t);
  }
  return line;
 }));
}
for(const type of groups)checkFor(type).onchange=()=>{
 for(const x of issueItems)if(x.type===type)adjustments.delete(x.row.n);
 updateChoices();
};
$('issueFilter').onchange=()=>{issueIndex=0;renderIssues();$('issueRows').scrollTop=0};
$('issueList').ontoggle=renderIssues;
$('issuePrev').onclick=()=>{issueIndex--;renderIssues();$('issueRows').scrollTop=0};
$('issueNext').onclick=()=>{issueIndex++;renderIssues();$('issueRows').scrollTop=0};
$('folder').onclick=()=>createRun(false);
$('parallelStart').onclick=()=>createRun(false,true);
$('parallelContinue').onclick=()=>createRun(true,true);
$('parallelSetup').hidden=!window.showDirectoryPicker;
$('retryTask').onclick=()=>createRun(true);
$('retryTask').hidden=$('attachRetry').hidden=!window.showDirectoryPicker;
$('retryZip').onclick=()=>{
 if(!chosen.size)return;
 try{
  save(stampName(true,job.id)+'.zip',makeZip(jobFiles(job,chosen,agreedTerms())),'application/zip');
  $('retryStatus').textContent='解压后把续翻目录交给 Gemini。完成后关联解压的续翻目录，或导入本轮续翻 TXT。';
 }catch(e){$('retryStatus').textContent=e.message}
};

async function readStreams(files,ticket){
 if(files.reduce((s,f)=>s+f.size,0)>projectLimits.translations)throw Error('单轮译文总量超过 192 MiB，请核对所选的输出目录。');
 const inputs=[];
 for(const f of files){
  if(ticket!==cycle)throw Error('已切换任务。');
  if(!/\.txt$/i.test(f.name))throw Error('仅支持纯文本 TXT 回复。');
  const bytes=await f.arrayBuffer();
  let text;
  try{text=unpack(bytes).text}
  catch{text='[无法解码此文件，请检查编码]'}
  inputs.push({name:f.name,text});
  if(inputs.length%10===0)$('scanState').textContent='正在读取译文　'+inputs.length+' / '+files.length+' 份';
 }
 return inputs;
}
async function readDirectory(dir,ticket){
 await accessDir(dir);
 const files=[];
 for await(const item of dir.values()){
  if(ticket!==cycle)throw Error('已切换任务。');
  if(item.kind==='file'&&/\.txt$/i.test(item.name)){
   files.push(await item.getFile());
   if(files.length%100===0)$('scanState').textContent='正在查找译文　'+files.length.toLocaleString()+' 份';
  }
 }
 return readStreams(files,ticket);
}
function displayResult(res){
 setReviewDraft(res);
 result=res;
 part=(job.rows.find(r=>!result.found.has(r.n))?.part||1)-1;
 $('scanState').textContent=result.applied?'已采用 '+result.applied+' 行有效续翻，原目录保持不变。':'';
 refresh();
}
function consume(inputs){
 manualRead=true;baseResult=merge(job,inputs);
 displayResult(baseResult);
}
// Keep the same maps across batches so duplicates in different files are
// still rejected. Avoid an unresponsive page during long imports.
async function readDraft(plan,streams,ticket,allowed=null){
 if(plan.rows.length<12000||!streams.length)return allowed?parseTranslations(plan,streams,allowed):merge(plan,streams);
 let state=null,last=performance.now();
 for(let i=0;i<streams.length;i++){
  state=parseTranslations(plan,[streams[i]],allowed,state);
  if(performance.now()-last>=25){
   $('scanState').textContent='正在核对译文和保护标记　'+(i+1).toLocaleString()+' / '+streams.length.toLocaleString()+' 份';
   await new Promise(resolve=>setTimeout(resolve,0));
   if(ticket!==cycle||job!==plan)throw Error('已切换项目。');
   last=performance.now();
  }
 }
 return allowed?state:finishDraft(plan,state);
}
async function scanOutputs(manualFiles=null,reuseManual=false,forSplit=false){
 if(!job||reading||writing&&!forSplit||reviewBusy)return;
 clearRetryFailure();
 if(!forSplit)$('continueStatus').textContent='';
 const ticket=++cycle,plan=job;
 reading=true;
 $('pull').disabled=$('folder').disabled=$('load').disabled=$('chooseOutput').disabled=true;
 $('download').disabled=$('parallel').disabled=true;
 $('paste').value='';$('retryStatus').textContent='';
 $('scanState').textContent='正在检查原任务和续翻…';
 updateChoices();syncReview();
 try{
  let base=baseResult;
  if(manualFiles){
   const streams=await readStreams(manualFiles,ticket);
   if(ticket!==cycle)return;
   base=await readDraft(plan,streams,ticket);
   if(ticket!==cycle)return;
   manualRead=true;
  }else if(folder&&!(reuseManual&&manualRead&&base)){
   const streams=await readTranslationOutputs(folder,linked?.parallel,ticket);
   if(ticket!==cycle)return;
   base=await readDraft(plan,streams,ticket);
   if(ticket!==cycle)return;
   manualRead=false;
  }
  if(!base)throw Error('请先读取原任务译文。');
  const patches=[];
  for(const l of links){
   let streams;
   try{
    streams=l.parallel?await readTranslationOutputs(l.dir,l.parallel,ticket):
     l.dir?await readDirectory(await (await accessDir(l.dir)).getDirectoryHandle('output'),ticket):l.streams;
   }catch(e){
    if(ticket===cycle&&l.dir&&links.includes(l)){
     baseResult=base;
     showRetryFailure(l,base,e);
    }
    throw e;
   }
   if(ticket!==cycle)return;
   // A valid original that appeared after a retry was issued takes precedence.
   const allowed=l.parallel?l.allowed:new Set([...l.allowed].filter(n=>!base.found.has(n)||base.suspect.has(n)));
   const parsed=await readDraft(plan,streams,ticket,allowed);
   patches.push({parsed,allowed,missingOnly:!!l.parallel});
  }
  const combined=patches.length?combineResults(plan,base,patches):base;
  if(ticket===cycle&&!manualRead&&folder&&!forSplit)await collectFinishedTerms(ticket,combined);
  if(ticket!==cycle)return;
  baseResult=base;
  displayResult(combined);
  await restoreBilingual();
 }catch(e){
  if(ticket===cycle){
   $('scanState').textContent=retryFailure?'本轮续翻未能读入，尚未合并。':'读取未完成。'+e.message+' 请核对目录与访问权限后重试。';
   result=null;refresh();
  }
 }finally{
  reading=false;
  $('pull').disabled=false;
  $('folder').disabled=$('chooseOutput').disabled=$('load').disabled=!sentCount(job);
  inspectResults();syncReview();
 }
}
$('results').onchange=async()=>{
 const files=Array.from($('results').files);$('results').value='';
 if(files.length)await scanOutputs(files);
};
$('pull').onclick=()=>scanOutputs();
$('chooseOutput').hidden=!window.showDirectoryPicker;
$('chooseOutput').onclick=async()=>{
 const plan=job;
 try{
  let f=await window.showDirectoryPicker({mode:'read'});
  if(plan!==job)return;
  if(f.name!=='output'){
   try{f=await f.getDirectoryHandle('output')}
   catch(e){if(e.name!=='NotFoundError')throw e;const dir=await f.getDirectoryHandle('Gemini任务');f=await dir.getDirectoryHandle('output')}
  }
  if(plan!==job)return;
  if(!folder||!f.isSameEntry||!await f.isSameEntry(folder)){
   detachProject(true);folder=f;showBinding();
  }
  await scanOutputs();
 }catch(e){if(e.name!=='AbortError')$('scanState').textContent='请选择任务文件夹或其中的 output 文件夹。'}
};
// A detached retry carries its own allow-list. Reject a foreign plan, altered
// source row or original full task before considering any of its translations.
async function recoverSelection(dir,plan){
 const task=await (await dir.getFileHandle('TASK.txt')).getFile();
 if(task.size>projectLimits.manifest||!(await task.text()).includes('这是续翻任务。'))throw Error('请选择含 TASK.txt 的续翻任务文件夹。');
 const input=await dir.getDirectoryHandle('input'),selected=new Set();
 let bytes=0;
 for await(const entry of input.values()){
  if(entry.kind!=='file'||!/^part_\d{4,}\.txt$/i.test(entry.name))continue;
  const file=await entry.getFile();
  if((bytes+=file.size)>projectLimits.retry)throw Error('续翻输入文件合计超过 384 MiB。');
  const lines=list((await file.text()).trim()),start=lines.lastIndexOf('<textarea>');
  if(start<0||lines.at(-1)!=='</textarea>')throw Error('续翻输入格式不正确。');
  for(const line of lines.slice(start+1,-1)){
   const m=/^\d+\.\[[0-9A-F]{8}-(\d{5,6})\]/.exec(line);
   const r=m&&plan.rows[+m[1]-1];
   const prior=r?.beforeCredit&&line===r.local+'.'+r.tag+' '+r.beforeCredit.masked;
   if(!r||(!prior&&line!==r.local+'.'+r.send)||entry.name!=='part_'+z(r.part,4)+'.txt'||selected.has(r.n))throw Error('续翻分片的原文或编号不匹配。');
   if(r.localOnly)continue;
   selected.add(r.n);
  }
 }
 if(!selected.size)throw Error('没有可用的续翻输入。');
 return selected;
}
$('attachRetry').onclick=async()=>{
 const plan=job;
 try{
  const dir=await window.showDirectoryPicker({id:'open-repair',mode:'read'});
  const parallel=await readParallelInfo(dir,'retry');
  const allowed=new Set();
  if(parallel&&parallel.id!==plan.id)throw Error('并行续翻与当前原文编号不符。');
  for(const group of parallel?.groups||[null]){
   const child=group?await dir.getDirectoryHandle(group.name):dir;
   const rows=await recoverSelection(child,plan);
   await child.getDirectoryHandle('output');
   const names=group&&new Set(group.files);
   for(const n of rows){
    const part='part_'+z(plan.rows[n-1].part,4)+'.txt';
    if(allowed.has(n)||names&&!names.has(part))throw Error('有重复或放错目录的续翻输入。');
    allowed.add(n);
   }
  }
  if(parallel)verifyParallelFiles(parallel,translationFileNames(plan,allowed),plan.id);
  if(job!==plan)return;
  for(const l of links)if(l.dir&&await dir.isSameEntry(l.dir))throw Error('本轮已关联，请点击“读取项目译文”。');
  links.push({name:dir.name,dir,allowed,parallel});showBinding();
  await remember();await scanOutputs(null,true);
 }catch(e){if(e.name!=='AbortError')$('retryStatus').textContent='关联失败。'+e.message}
};
$('addRetryFiles').onclick=()=>$('retryFiles').click();
$('retryFiles').onchange=async()=>{
 const files=Array.from($('retryFiles').files),ticket=cycle;
 $('retryFiles').value='';
 if(!files.length)return;
 try{
  if(!chosen.size)throw Error('请勾选本次允许替换的疑点行。');
  const allowed=new Set(chosen);
  const streams=await readStreams(files,ticket);
  if(ticket!==cycle)return;
  links.push({name:'手动导入（仅本页有效）',streams,allowed});
  await scanOutputs(null,true);
 }catch(e){$('retryStatus').textContent=e.message}
};
