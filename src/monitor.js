// Live observations are separate from the imported draft, review decisions and
// IndexedDB. Only the user's batch settings and sync checkpoints are persisted.
const monitorStates=new WeakMap();
const monitorInterval=30000,stallInterval=300000;
function monitorFor(run){
 let m=monitorStates.get(run);
 if(m)return m;
 const info=run.parallel,cfg=run.panel||{};
 const size=validBatchSize(cfg.size??info.batchSize);
 const bounded=(arr,i)=>Number.isInteger(arr?.[i])?Math.min(info.groups[i].files.length,Math.max(0,arr[i])):0;
 const lanes=info.groups.map((g,i)=>({
  group:g,anchor:bounded(cfg.anchors,i),synced:bounded(cfg.synced,i),points:[],changed:Date.now(),count:0,
  history:Array.isArray(cfg.history?.[i])?cfg.history[i].slice():[],
  seen:0,gap:0,invalid:[],waiting:false
 }));
 m={run,info,lanes,size,review:info.kind==='review',auto:cfg.auto!==false,cache:new Map(),seq:0,
    completed:new Set(),seen:new Set(),errors:new Map(),checked:0,lastFull:0,error:'',notice:'',warning:'',
    total:info.groups.reduce((n,g)=>n+g.files.length,0),busy:false,revision:0};
 monitorStates.set(run,m);
 recalcMonitor(m,false);
 return m;
}
async function savePanel(m){
 m.info.batchSize=m.size;
 m.run.panel={size:m.size,auto:m.auto,anchors:m.lanes.map(l=>l.anchor),history:m.lanes.map(l=>l.history),synced:m.lanes.map(l=>l.synced)};
 if(m.review){if(reviewRecord===m.run)await persistReview()}
 else if(activeTranslationRun()===m.run&&linked)await remember();
}
function nextBoundary(l,size){
 const n=l.group.files.length;
 if(l.synced>=n)return n;
 if(l.synced<l.anchor)return Math.min(n,l.anchor+size);
 return Math.min(n,l.anchor+(Math.floor((l.synced-l.anchor)/size)+1)*size);
}
function sampleLane(l,count,seen,now){
 if(count!==l.count||seen!==l.seen||!l.points.length)l.changed=now;
 if(count<l.count||now-(l.points.at(-1)?.time||now)>stallInterval)l.points=[];
 if(!l.points.length||count!==l.count||now-l.points.at(-1).time>10000)l.points.push({time:now,count});
 while(l.points.length>2&&l.points[1].time<=now-600000)l.points.shift();
}
function recalcMonitor(m,sample){
 const now=Date.now();
 let all=true,any=false;
 m.written=0;m.invalid=0;
 for(const l of m.lanes){
  const files=l.group.files;
  let count=0,seen=0,gap=files.length;
  l.invalid=[];
  for(let i=0;i<files.length;i++){
   const name=files[i];
   if(m.completed.has(name)){count++;seen++}
   else if(m.seen.has(name)){seen++;l.invalid.push(name)}
   else if(gap===files.length)gap=i;
  }
  if(sample)sampleLane(l,count,seen,now);
  l.count=count;l.seen=seen;l.gap=gap;l.target=nextBoundary(l,m.size);
  l.waiting=gap>=l.target;
  if(l.synced<files.length){any=true;all=all&&l.waiting}
  m.written+=seen;m.invalid+=l.invalid.length;
 }
 m.ready=any&&all&&!m.review&&!!m.checked;
 m.finished=!any&&!m.review;
}
function panelReport(m,data,full=false){
 const now=Date.now();
 const before=m.written;
 m.completed=data.completed;m.seen=data.seen;m.errors=data.errors;
 m.error='';m.checked=now;
 recalcMonitor(m,true);
 if(before!==m.written){
  m.preview=null;
  for(const id of ['translationLanes','checkLanes']){
   const v=$(id)._dashboard;
   if(v?.m===m&&v.confirm)v.confirm.checked=false;
  }
 }
 if(full){
  m.preview=null;
  m.lastFull=now;
  m.loaded=[m.completed,m.seen,m.errors];
  m.changed=false;
 }else{
  const same=(a,b)=>a&&a.size===b.size&&[...b].every(k=>a.has(k));
  m.changed=!m.loaded?!!m.written:!same(m.loaded[0],m.completed)||!same(m.loaded[1],m.seen);
 }
}
function capturePanelReport(m,completed){
 const seen=observedOutputs.get(m.info);
 // A re-render or change of tab should not erase a newer read-only scan.
 const source=m.review?reviewReport:result;
 if(!source||!seen||m.lastSeen===seen&&(!m.review||m.lastReport===source))return;
 m.seq++;m.busy=false;m.lastSeen=seen;
 if(m.review)m.lastReport=source;
 const errors=new Map();
 for(const name of seen)if(!completed.has(name))errors.set(name,m.review?'校审格式或内容有误':'有缺行或格式错误');
 panelReport(m,{completed,seen,errors},true);
}
function monitorActive(m){
 return job&&m.run===(m.review?reviewRecord:activeTranslationRun())&&m.info===m.run.parallel;
}
// Only open changed files. Never read job input, rewrite outputs, merge reviews
// or ask for permissions on a timer. The full import is still authoritative.
async function scanTaskProgress(m,active,observe=null,onlyGroup=null){
 const {run,info}=m,plan=job,completed=new Set(),seen=new Set(),errors=new Map();
 const cache=new Map();
 // A card refresh checks its own directory. Keep every other group's last
 // observation intact, even if another writer is halfway through a file.
 if(onlyGroup){
  const current=new Set(onlyGroup.files);
  for(const key of m.seen)if(!current.has(key))seen.add(key);
  for(const key of m.completed)if(!current.has(key))completed.add(key);
  for(const [key,value] of m.errors)if(!current.has(key))errors.set(key,value);
  for(const [key,value] of m.cache)if(!current.has(key))cache.set(key,value);
 }
 let bytes=0;
 const check=()=>{if(!active())throw new DOMException('任务已切换','AbortError')};
 for(const {name,files} of onlyGroup?[onlyGroup]:info.groups){
  check();
  const out=await (await run.dir.getDirectoryHandle(name)).getDirectoryHandle('output');
  const names=new Set(files);
  for await(const entry of out.values()){
   check();
   if(entry.kind!=='file'||!/\.(?:txt)$/i.test(entry.name))continue;
   const key=entry.name;
   if(!names.has(key))throw Error(name+' 中的 '+key+' 不在该任务清单中，请检查存放位置。');
   const file=await entry.getFile();
   if((bytes+=file.size)>projectLimits.translations)throw Error('本轮输出超出大小限制。请检查文件。');
   seen.add(key);
   const old=m.cache.get(key);
   let reason='',parsed=null;
   if(!observe&&old&&old.time===file.lastModified&&old.size===file.size)reason=old.reason;
   else{
    check();
    let text;
    try{text=unpack(await file.arrayBuffer()).text}
    catch{reason='无法读取，可能仍在写入'}
    if(!reason){
     const block=plan.blocks[Number(key.slice(5,-4))-1];
     parsed=parseTranslations(plan,[{name:key,text,strictPart:true}],run.allowed||null);
     const missing=block.filter(r=>!r.localOnly&&(!run.allowed||run.allowed.has(r.n))&&!parsed.found.has(r.n));
     reason=parsed.unassigned[0]?.message||parsed.blocked.values().next().value||
      (missing.length?'缺少 '+missing.length+' 行，最先缺 '+missing[0].tag:'');
    }
   }
   if(reason)errors.set(key,reason);else completed.add(key);
   if(observe)observe(name,file,reason,parsed);
   if(file.lastModified&&!reason)cache.set(key,{size:file.size,time:file.lastModified,reason});
  }
 }
 check();
 m.cache=cache;
 // A late original can fully satisfy a retry without creating a new output
 // here. Preserve only the gaps that the last full import proved covered.
 if(!observe&&info.kind==='retry'&&m.loaded){
  const [merged,files]=m.loaded;
  for(const key of merged)if(!files.has(key)&&!seen.has(key))completed.add(key);
 }
 return {completed,seen,errors};
}
async function readMonitor(m,manual=false){
 if(m.busy||writing||reading||reviewBusy||!monitorActive(m))return;
 const ticket=++m.seq,token=cycle;
 const active=()=>ticket===m.seq&&cycle===token&&monitorActive(m)&&!reading&&!writing&&!reviewBusy;
 m.busy=true;m.error='';
 paintMonitor(m);
 try{
  if(manual)await accessDir(m.run.dir);
  else if(m.run.dir.queryPermission&&await m.run.dir.queryPermission({mode:'read'})!=='granted')
   throw Error('需要目录读取权限。请点击“刷新进度”授权。');
  if(!active())return;
  const data=m.review?await scanReviewProgress(m.run,active):await scanTaskProgress(m,active);
  if(!active())return;
  panelReport(m,data);
  // Preview new vocabulary without persisting any decisions from a timer.
  // All terms are read again after the user confirms that writing stopped.
  if(m.ready&&active()){
   const preview=await viewRoundTerms(m.run,active);
   if(active())m.preview=preview;
  }
 }catch(e){
  if(active()&&e.name!=='AbortError')m.error='检查未完成。'+e.message;
 }finally{
  if(m.seq===ticket){m.busy=false;if(monitorActive(m))paintMonitor(m)}
 }
}
function monitorTick(){
 if(reading||writing||reviewBusy||retryFailure||switching||!job)return;
 const run=stage==='Review'&&reviewPlan?reviewRecord:['Send','Check'].includes(stage)?activeTranslationRun():null;
 if(!run?.parallel||!run.dir)return;
 const m=monitorFor(run);
 if(m.auto&&!m.busy)readMonitor(m);
}
setInterval(monitorTick,monitorInterval);
function laneMeasure(l,now){
 const first=l.points[0],elapsed=now-(first?.time||now);
 const stalled=l.gap<l.group.files.length&&l.points.length>0&&now-l.changed>=stallInterval;
 const speed=!stalled&&elapsed>=10000?(l.count-first.count)*60000/elapsed:0;
 const remaining=l.group.files.length-l.count;
 return {speed,remaining,stalled,minutes:speed>0?remaining/speed:0};
}
function batchStarts(l,size){
 const starts=l.history.slice();
 for(let i=l.anchor;i<l.group.files.length;i+=size)starts.push(i);
 return starts;
}
function changePanelSize(m,size){
 if(relayOpen(m))return;
 for(const l of m.lanes){
  // Realign future instructions on the first absent file. Earlier files keep
  // their IDs, output paths and exact bytes, even for a non-multiple change.
  l.history=batchStarts(l,m.size).filter(start=>start<l.gap);
  l.anchor=l.gap;
 }
 m.size=validBatchSize(size);
 recalcMonitor(m,false);
 m.revision++;
 m.notice='后续指令每个对话每批 '+m.size+' 份。请在当前批停止后复制新指令，已生成文件不变。';
 paintMonitor(m);
 return savePanel(m);
}
async function syncMonitorRound(m,confirmation){
 if(relayOpen(m))return;
 if(!confirmation.checked||m.busy||writing||reading||reviewBusy||m.review||!monitorActive(m))return;
 const token=cycle;
 const active=()=>cycle===token&&monitorActive(m);
 writing=true;
 m.busy=true;m.error='';m.notice='正在复核本批输出和术语表…';
 syncReview();inspectResults();paintMonitor(m);
 try{
  // This checkpoint is only a status hint. It never selects files to send.
  await accessDir(m.run.dir,'readwrite');
  if(!active())return;
  const latest=await scanTaskProgress(m,active);
  if(!active())return;
  panelReport(m,latest);
  m.preview=null;
  await syncProjectTerms(token);
  if(!active())return;
  const {summary}=await syncUncontestedTerms(m.run,active);
  if(!active())return;
  for(const l of m.lanes){
   l.synced=l.gap;
  }
  recalcMonitor(m,false);
  m.notice=summary;
  await savePanel(m);
 }catch(e){
  if(active()){m.notice='';m.error='未完成同步。'+e.message}
 }finally{
  confirmation.checked=false;writing=false;m.busy=false;
  if(active()){inspectResults();syncReview();paintMonitor(m)}
 }
}
