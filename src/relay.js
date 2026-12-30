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
  await library('put',{...active,links:links.filter(l=>l.dir)});
 }catch{throw Error('无法保存接力进度，请检查浏览器存储空间。')}
 if(active!==linked||!monitorActive(m))throw Error('项目已切换。');
}
function relayPlan(m,s,round,prepared){
 const offset=(round-1)*s.size;
 const packets=m.info.groups.map((g,i)=>{
  const queue=s.queues[i];
  if(!queue.length||round>1&&offset-s.size>=queue.length)return null;
  const files=round>s.limit?[]:queue.slice(offset,offset+s.size);
  return makeRelayPacket(s,g,round,files,!files.length);
 });
 return {...s,round,packets,phase:'publishing',terms:prepared.count,termSnapshot:prepared.snapshot,issuedAt:Date.now()};
}
async function publishRelay(m,s,prepared,active,initial=false){
 const check=()=>{if(!active())throw Error('接力已暂停。')};
 const dirs=[];
 if(s.termSnapshot!==prepared.snapshot)throw Error('待发布的术语已经变化。请结束本次接力后重新开始。');
 for(const [i,p] of s.packets.entries()){
  if(!p)continue;
  check();
  const dir=await relayDir(m,s,i,initial);
  if(initial)for await(const f of dir.values())throw Error('接力编号已被占用，请重试。');
  if(await relayRead(dir,'STOP.txt')!==null)throw Error('此接力已经停止。');
  dirs[i]=dir;
 }
 check();m.run.relay=s;await persistRelay(m);
 for(const [i,p] of s.packets.entries()){
  if(!p||p.end)continue;
  await relayPut(dirs[i],'terms_'+z(s.round,4)+'.tsv',prepared.text,check);
 }
 await verifyRelayTerms(m,prepared,active);
 // Verify everyone has a consistent glossary before making any work visible.
 for(const [i,p] of s.packets.entries()){
  if(!p)continue;
  if(await relayRead(dirs[i],'STOP.txt')!==null)throw Error('发现停止标记，已中止放行。');
  await relayPut(dirs[i],relayGo(s.round),JSON.stringify(p,null,2),check);
 }
 check();
 const finished=s.packets.every(p=>!p||p.end);
 s.phase=finished?'complete':'waiting';
 s.issuedAt=Date.now();
 m.relayArmed=!finished;
 m.relayReceipts=new Set();
 m.relayMessage=finished?'本次接力已结束。请读取项目译文，核对剩余和异常。':
  '第 '+s.round+' 批已放行，公共术语 '+s.terms+' 条。'+(prepared.conflicts.length?prepared.conflicts.length+' 个原词有分歧，留到校审前核对。':'')+(s.round===1?'复制一次通用指令，每个参与的对话各发送一次。':'只有已结束的对话才需要手动补发。');
 await persistRelay(m);
}
async function relayReceipts(m,s,active){
 const receipts=new Set();
 for(const [i,p] of s.packets.entries()){
  if(!active())throw Error('接力已暂停。');
  if(!p||p.end)continue;
  const dir=await relayDir(m,s,i);
  if(await relayRead(dir,'STOP.txt')!==null)throw Error('发现停止标记。');
  if(await relayRead(dir,relayGo(s.round))!==JSON.stringify(p,null,2))
   throw Error(p.group+' 的放行清单发生了变化。');
  const data=await relayRead(dir,'done_'+z(s.round,4)+'.json',8192);
  if(data===null||!data.trim())continue;
  try{checkRelayReceipt(p,data)}
  catch(e){throw Error(p.group+' 的回执校验失败。'+e.message)}
  receipts.add(i);
 }
 m.relayReceipts=receipts;
 return s.packets.every((p,i)=>!p||p.end||receipts.has(i));
}
function verifyRelayRound(m,s,data){
 for(const [i,queue] of s.queues.entries()){
  const upto=Math.min(queue.length,s.round*s.size);
  for(let k=0;k<upto;k++)if(!data.completed.has(queue[k]))
   throw Error(m.info.groups[i].name+' 的 '+queue[k]+' 未通过检查。'+(data.errors.get(queue[k])||'请确认文件已完整写入。'));
  for(let k=upto;k<queue.length;k++)if(data.seen.has(queue[k]))
   throw Error(m.info.groups[i].name+' 提前写入了 '+queue[k]+'，请检查是否有其他任务运行。');
 }
}
async function relayStep(m,action,ticket){
 const run=m.run;
 const active=()=>monitorActive(m)&&ticket===cycle&&!retryFailure;
 const check=()=>{if(!active())throw Error('已切换项目或关联目录异常。')};
 let s=run.relay;
 if(action!=='poll')await accessDir(run.dir,'readwrite');
 check();
 if(action==='stop'){
  m.relayArmed=false;
  const missed=[];
  for(const [i,queue] of s.queues.entries()){
   if(!queue.length)continue;
   try{
    const dir=await relayDir(m,s,i);
    await relayPut(dir,'STOP.txt','本次接力已停止。请停止处理，保留全部已写入文件。',check);
   }catch{missed.push(m.info.groups[i].name)}
  }
  check();s.phase='stopped';
  m.relayMessage='已停止放行。请在 Gemini 确认各对话已停止，再改用普通指令。'+
    (missed.length?'未写入停止标记的任务为 '+missed.join('、')+'。':'');
  await persistRelay(m);return;
 }
 await relayAccess(run);check();
 if(action==='start'){
  if(relayOpen(m)||m.review||!linked||manualRead)throw Error('请先读取原项目，并确认上一轮接力已结束。');
  const data=await scanTaskProgress(m,active);check();
  panelReport(m,data);
  const merged=finishedTranslationFiles(run);
  const queues=m.info.groups.map(g=>g.files.filter(f=>!data.seen.has(f)&&!merged.has(f)));
  const rounds=Math.max(...queues.map(q=>Math.ceil(q.length/m.size)));
  if(!rounds)throw Error('没有新的待写入分片。请先读取译文，异常文件可另建续翻。');
  s={id:crypto.randomUUID().replaceAll('-','').slice(0,16),jobId:job.id,size:m.size,queues,
     limit:m.relayAll?rounds:Math.min(2,rounds)};
  const prepared=await prepareRelayTerms(m,active);check();
  await publishRelay(m,relayPlan(m,s,1,prepared),prepared,active,true);
  return;
 }
 if(!relayOpen(m))throw Error('没有待恢复的接力。');
 if(s.phase==='publishing'){
  const prepared=await prepareRelayTerms(m,active);check();
  await publishRelay(m,s,prepared,active);
  return;
 }
 const ready=await relayReceipts(m,s,active);check();
 m.relayArmed=true;
 if(!ready){
  if(action==='resume')m.relayMessage='已恢复检查。对话仍在运行时不用重复发送。';
  return;
 }
 const data=await scanTaskProgress(m,active);check();
 panelReport(m,data);
 verifyRelayRound(m,s,data);
 const prepared=await prepareRelayTerms(m,active);check();
 await publishRelay(m,relayPlan(m,s,s.round+1,prepared),prepared,active);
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
async function relayAction(m,action){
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
   if(a?.id!==b?.id||a?.phase!==b?.phase||a?.round!==b?.round)
    throw Error('其他页面已更新接力状态，请重新打开最近项目。');
  }
  await relayStep(m,action,token);
  m.relayError='';
 }catch(e){
  m.relayArmed=false;m.relayMessage='';
  m.relayError=e.name==='NotFoundError'?'接力所需文件或文件夹缺失，已暂停。请核对本轮目录。':e.message;
 }finally{
  if(!m.relayArmed||!monitorActive(m))pauseRelay(m);
  m.busy=false;writing=false;
  lockMonitorUI(m,false);
  // A glossary conflict can make termsChanged render the page during the
  // write guard. Re-enable the resolution controls after releasing it.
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
