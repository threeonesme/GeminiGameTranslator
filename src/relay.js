// Experimental relay: a worker can ONLY advance by reading the next go file.
// Nothing here launches a model, sends messages or writes to input or output.
function relayOpen(m){
 return !m.review&&['publishing','waiting'].includes(m.run.relay?.phase);
}
function currentRelay(){
 const run=activeTranslationRun();
 return run?.parallel&&relayOpen(monitorFor(run))?monitorFor(run):null;
}
function relayGo(round){return 'go_'+z(round,4)+'.json'}
async function relayRead(dir,name,max=2*1024*1024){
 let handle;
 try{handle=await dir.getFileHandle(name)}
 catch(e){if(e.name==='NotFoundError')return null;throw e}
 const f=await handle.getFile();
 if(f.size>max)throw Error(name+' 超出接力文件大小限制。');
 return f.text();
}
// All files are uniquely named under a new session prefix. A partial publish
// can only be replayed byte-for-byte. No incoming file controls a write path.
async function relayPut(dir,name,text,check){
 check();
 const old=await relayRead(dir,name,8388608);
 if(old===text)return;
 if(old!==null)throw Error(name+' 已存在且内容不同，请检查任务。');
 check();
 const handle=await dir.getFileHandle(name,{create:true});
 const writer=await handle.createWritable({mode:'exclusive'});
 try{
  await writer.write(text);check();
  if((await handle.getFile()).size)throw Error(name+' 已由其他程序写入。');
  check();await writer.close();
 }catch(e){try{await writer.abort()}catch{}throw e}
 if(await relayRead(dir,name,8388608)!==text)throw Error(name+' 未能通过写入核验。');
}
async function relayDir(m,s,i,create=false){
 if(!/^[a-f0-9]{16}$/.test(s.id)||s.jobId!==m.info.id)throw Error('接力编号与当前项目不同。');
 const g=m.info.groups[i];
 if(!g||g.name!=='任务'+z(i+1,2))throw Error('接力子任务编号有误。');
 const child=await m.run.dir.getDirectoryHandle(g.name);
 return child.getDirectoryHandle('relay_'+s.id,{create});
}
async function relayAccess(run){
 if(run.dir.queryPermission&&await run.dir.queryPermission({mode:'readwrite'})!=='granted')
  throw Error('当前任务目录缺少读写授权，请手动恢复接力。');
 const info=await readParallelInfo(run.dir,run.parallel.kind);
 if(!info||info.id!==job.id||JSON.stringify(info.groups)!==JSON.stringify(run.parallel.groups))
  throw Error('并行目录与原清单不一致，已停止放行。');
}
async function persistRelay(m){
 if(!linked)throw Error('请先关联原项目再使用接力。');
 // Store launch intent BEFORE issuing a go file. A reload does not start any
 // background writer until the user explicitly chooses to resume.
 const active=linked;
 try{
  const data={...active,links:links.filter(l=>l.dir)};
  if(active.volumeRef)await writeVolumeTask(active,data);
  else await library('put',data);
 }catch{throw Error('无法保存接力进度，请检查浏览器存储空间。')}
 if(active!==linked||!monitorActive(m))throw Error('项目已切换。');
}
// Each lane owns one independent queue. A fresh session ID on recovery
// prevents a delayed receipt from unlocking a replacement worker.
function relayId(){return crypto.randomUUID().replaceAll('-','').slice(0,16)}
function relayLane(m,id,i,previous=null){
 // A restart must stay inside the original two-batch trial, even after a
 // partial write. A fresh ID changes the receipt namespace, never the scope.
 return {id,jobId:m.info.id,size:previous?.size||m.lanes[i].size||m.size,
  round:0,phase:'initial',queue:previous?.queue||[],
  deferred:previous?.deferred||m.run.relay?.lanes?.[i]?.deferred||[],
  backfill:!!previous?.backfill};
}
function relayIssue(lane,group){
 const start=lane.round*lane.size;
 const files=lane.queue.slice(start,start+lane.size);
 lane.packet=makeRelayPacket(lane,group,++lane.round,files,!files.length);
 lane.phase='publishing';
}
async function relayLaneProgress(m,i,active){
 const data=await scanTaskProgress(m,active,null,m.info.groups[i]);
 if(!active())throw Error('项目已切换。');
 panelReport(m,data);
 return data;
}
async function beginRelayLane(m,s,i,active){
 const lane=s.lanes[i],group=m.info.groups[i];
 const data=await relayLaneProgress(m,i,active),merged=finishedTranslationFiles(m.run);
 const completed=new Set([...merged,...data.completed]);
 // On recovery the original queue is the upper bound, even if all its
 // entries have been filled in the meantime. Preserve deferred names across
 // distinct sessions so a broken connection cannot reissue old omissions.
 const pending=file=>!data.seen.has(file)&&!completed.has(file);
 let missing;
 if(lane.queue.length){
  const deferred=new Set(lane.deferred);
  missing=lane.queue.filter(file=>pending(file)&&(lane.backfill||!deferred.has(file)));
  lane.deferred=lane.deferred.filter(pending);
 }else{
  const {next,deferred}=translationQueue(m,i,data.seen,completed);
  // A repair pass can still be paused, stopped or limited to two batches.
  // Keep holes recorded until a validated file actually appears.
  lane.backfill=!next.length&&!!deferred.length;
  missing=lane.backfill?deferred:next;
  lane.deferred=deferred;
 }
 lane.queue=s.all?missing:missing.slice(0,2*lane.size);
 if(!lane.queue.length){lane.phase='complete';return}
 relayIssue(lane,group);
}
async function advanceRelayLane(m,s,i,active){
 const lane=s.lanes[i],p=lane.packet;
 const dir=await relayDir(m,lane,i);
 if(await relayRead(dir,'STOP.txt')!==null)throw Error('已停止，请确认本组停写后使用断线接续。');
 if(await relayRead(dir,relayGo(lane.round))!==JSON.stringify(p,null,2))
  throw Error('本组放行清单已变化。');
 const receipt=await relayRead(dir,p.receipt,8192);
 if(!receipt?.trim())return;
 const data=await relayLaneProgress(m,i,active);
 const omitted=p.files.filter(f=>!data.seen.has(f));
 checkRelayReceipt(p,receipt,p.files.length-omitted.length);
 // Only missing *current* outputs can be deferred, never malformed files,
 // previously validated files since deleted, or files assigned to a peer.
 const deferred=new Set([...(lane.deferred||[]),...omitted]);
 for(const f of lane.queue.slice(0,lane.round*lane.size)){
  if(data.seen.has(f)&&data.completed.has(f))continue;
  if(!data.seen.has(f)&&deferred.has(f))continue;
  throw Error(f+' 未通过检查。'+(data.errors.get(f)||'此前已写入的译文丢失。'));
 }
 for(let k=lane.round*lane.size;k<lane.queue.length;k++)if(data.seen.has(lane.queue[k]))
  throw Error(lane.queue[k]+' 已提前写入，请检查是否有其他对话正在处理。');
 lane.deferred=[...deferred].filter(f=>!data.seen.has(f)&&!data.completed.has(f));
 relayIssue(lane,m.info.groups[i]);
}
async function publishRelayLane(m,lane,i,check){
 const group=m.info.groups[i],folder={name:group.name,group};
 const p=lane.packet;
 const dir=await relayDir(m,lane,i,lane.round===1);
 const name=relayGo(lane.round),text=JSON.stringify(p,null,2);
 const prior=await relayRead(dir,name);
 if(prior===null&&lane.round===1)for await(const entry of dir.values())throw Error('接力目录已被占用。');
 if(!p.end&&prior===null){
  const available=await checkHandoffFolder(m,folder,check);
  await checkRelayGlossary(folder.out);
  for(const file of p.files){
   check();
   if(!available.has(file))throw Error('缺少原文 '+file+'。');
   try{await folder.out.getFileHandle(file);throw Error(file+' 已有输出，请检查本组后使用断线接续。')}
   catch(e){if(e.name!=='NotFoundError')throw e}
  }
 }
 if(await relayRead(dir,'STOP.txt')!==null)throw Error('本组接力已停止。');
 await relayPut(dir,name,text,check);
 check();
 lane.phase=p.end?'complete':'waiting';lane.issuedAt=Date.now();
}
async function stopRelayLane(m,lane,i,check){
 let dir;
 try{dir=await relayDir(m,lane,i)}
 catch(e){
  if(e.name==='NotFoundError'&&(lane.phase==='initial'||lane.phase==='publishing'&&lane.round===1))return;
  throw e;
 }
 await relayPut(dir,'STOP.txt','本次接力已停止。请停止处理，保留全部已写入文件。',check);
}
function relayMissing(m,lane){
 return (lane?.deferred||[]).filter(f=>!m.seen.has(f)&&!m.completed.has(f));
}
function relayFault(e){
 return e.name==='NotFoundError'?'本组所需的文件或目录缺失。':e.message||'请检查本组文件。';
}
async function relayStep(m,action,ticket,only){
 const run=m.run;
 const active=()=>monitorActive(m)&&ticket===cycle&&!retryFailure&&!!m.unlock;
 const check=()=>{if(!active())throw Error('已切换项目或暂停接力。')};
 let s=run.relay;
 if(action!=='poll')await accessDir(run.dir,'readwrite');
 check();
 if(action==='stop'){
  m.relayArmed=false;
  const missed=[];
  for(const [i,group] of m.info.groups.entries()){
   const lane=s.version===2?s.lanes[i]:s;
   if(s.version===2?lane.phase==='complete':!s.queues[i].length)continue;
   try{await stopRelayLane(m,lane,i,check)}
   catch{missed.push(group.name)}
  }
  check();s.phase='stopped';
  m.relayMessage='已停止放行。请在 Gemini 确认各对话已停止，再改用普通指令。'+
   (missed.length?'未写入停止标记的任务为 '+missed.join('、')+'。':'');
  await persistRelay(m);return;
 }
 await relayAccess(run);check();
 if(action==='start'){
  if(relayOpen(m)||m.review||!linked||manualRead)throw Error('请先读取原项目，并确认上一轮接力已结束。');
  const id=relayId();
  s={id,version:2,jobId:job.id,phase:'waiting',all:m.relayAll,revision:0,
   lanes:m.lanes.map((_,i)=>relayLane(m,id,i))};
  run.relay=s;
 }else if(!relayOpen(m)||s.version!==2)throw Error('请结束旧接力，确认停写后重新开始。');
 if(action==='recover'){
  const previous=s.lanes[only];
  if(!previous||previous.phase==='complete'||!m.relayArmed)throw Error('本组没有待接续的接力。');
  try{
   await stopRelayLane(m,previous,only,check);
   check();s.lanes[only]=relayLane(m,relayId(),only,previous);
  }catch(e){check();previous.error='未能停止本组旧接力。'+relayFault(e);return}
 }
 let changed=action==='start'||action==='recover';
 const publish=[];
 for(const [i,lane] of s.lanes.entries()){
  if(only!=null&&i!==only||lane.phase==='complete'||action==='poll'&&lane.error&&lane.phase==='publishing')continue;
  check();
  const prior=lane.error;
  try{
   if(lane.phase==='initial')await beginRelayLane(m,s,i,active);
   else if(lane.phase==='waiting')await advanceRelayLane(m,s,i,active);
   lane.error='';
   if(lane.phase==='publishing')publish.push(i);
   if(lane.phase!=='waiting')changed=true;
  }catch(e){check();lane.error=relayFault(e)}
  if(lane.error!==prior)changed=true;
 }
 check();
 // Persist all newly issued intents before writing a single go file. After
 // an interruption the same round can only be replayed byte-for-byte.
 if(publish.length){
  s.revision++;await persistRelay(m);
  for(const i of publish){
   check();
   try{await publishRelayLane(m,s.lanes[i],i,check)}
   catch(e){check();s.lanes[i].error=relayFault(e)}
  }
 }
 check();
 const done=s.lanes.every(l=>l.phase==='complete');
 s.phase=done?'complete':'waiting';
 m.relayArmed=!done;
 m.relayMessage=done?'接力已结束。请读取项目译文，检查剩余文件和异常。':
  '各组收到有效回执后独立放行。对话已结束时，请确认本组停写后单独接续。';
 if(changed){s.revision++;await persistRelay(m)}
}
// A single coordinator per project. Pausing the page or closing it releases the
// browser lock, but a reload requires another explicit Resume before writing.
async function acquireRelay(m){
 if(m.unlock)return;
 if(!navigator.locks)throw Error('浏览器不支持接力锁，请使用新版 Chrome 或 Edge。');
 await new Promise((resolve,reject)=>{
  navigator.locks.request('GeminiGameTranslator/relay/'+m.run.name,{ifAvailable:true},lock=>{
   if(!lock){reject(Error('另一个页面正在管理本次接力，请先在该页暂停。'));return}
   return new Promise(release=>{m.unlock=release;resolve()});
  }).catch(reject);
 });
}
function pauseRelay(m){
 m.relayArmed=false;
 if(m.unlock){m.unlock();m.unlock=null}
}
async function relayAction(m,action,only=null){
 if(!monitorActive(m)||m.review||writing||reading||reviewBusy||m.busy||retryFailure)return;
 if(action==='poll'&&(!relayOpen(m)||!m.relayArmed||!m.unlock))return;
 if(action==='pause'){
  pauseRelay(m);
  m.relayMessage='已暂停放行。已发布的工作仍可能继续，恢复后会核对本批回执。';
  paintMonitor(m);return;
 }
 const token=cycle;
 m.busy=true;writing=true;
 if(action!=='poll')m.relayError='';
 lockMonitorUI(m,true);
 try{
  if(action!=='poll'){
   await acquireRelay(m);
   if(!monitorActive(m)||token!==cycle)throw Error('任务已切换。');
   const saved=linked&&await library('get',linked.name);
   const prior=saved?.name===m.run.name?saved:saved?.links?.find(r=>r.name===m.run.name);
   const a=prior?.relay,b=m.run.relay;
   if(a?.id!==b?.id||a?.phase!==b?.phase||a?.round!==b?.round||a?.revision!==b?.revision)
    throw Error('其他页面已更新接力状态，请重新打开最近项目。');
  }
  await relayStep(m,action,token,only);
  m.relayError='';
 }catch(e){
  m.relayArmed=false;m.relayMessage='';
  m.relayError=e.name==='NotFoundError'?'接力所需文件或文件夹缺失，已暂停。请核对本轮目录。':e.message;
 }finally{
  if(!m.relayArmed||!monitorActive(m))pauseRelay(m);
  m.busy=false;writing=false;
  lockMonitorUI(m,false);
  if(monitorActive(m)&&(action!=='poll'||m.relayError||!m.relayArmed||$('reviewResolveTerms').disabled))syncReview();
 }
}
function lockMonitorUI(m,busy){
 $('tools').inert=busy;
 $('switchProject').disabled=busy;
 $('manualOptions').inert=busy||!!currentRelay();
 $('reviewOffer').inert=busy;
 $('settings').inert=busy;
 $('pull').disabled=$('readNow').disabled=busy;
 $('continueBox').inert=$('repairOptions').inert=busy||!!currentRelay();
 updateMonitorLocks(busy);
 if(monitorActive(m))paintMonitor(m);
}
function relayTick(){
 if(!job||!linked||switching||retryFailure||!['Send','Check'].includes(stage))return;
 const m=currentRelay();
 if(m?.relayArmed)return relayAction(m,'poll');
}
setInterval(relayTick,8000);
window.addEventListener('pagehide',()=>{const m=currentRelay();if(m)pauseRelay(m)});
