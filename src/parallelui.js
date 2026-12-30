// A single state model drives the send and check panels. Refresh only status
// text while a user is editing a number, selecting a range or reading a command.
function monitorElement(tag,label='',cls=''){
 const e=document.createElement(tag);
 if(cls)e.className=cls;
 if(label)e.textContent=label;
 return e;
}
function monitorToggle(label,cls,checked=false){
 const box=monitorElement('label','','monitorToggle'),input=monitorElement('input','',cls);
 input.type='checkbox';input.checked=checked;box.append(input,label);
 return {box,input};
}
function monitorClock(value){
 return new Date(value).toLocaleTimeString('zh-CN',{hour12:false});
}
function etaText(minutes){
 const t=Math.max(1,Math.ceil(minutes));
 return t>=60?Math.floor(t/60)+' 小时 '+t%60+' 分钟':t+' 分钟';
}
function speedText(n){return n?n.toFixed(n<1?2:1)+' 份/分':'统计中'}
function updateMonitorLocks(busy){
 for(const id of ['translationLanes','checkLanes','reviewLanes']){
  const node=$(id);
  node.inert=busy;
  const view=node._dashboard;
  if(view&&monitorActive(view.m))lockMonitor(view,busy);
 }
}
function lockMonitor(v,busy){
 const locked=v.m.busy||busy;
 v.refresh.disabled=locked;
 if(v.amount)v.amount.disabled=locked||relayOpen(v.m);
 if(v.apply)v.apply.disabled=locked||relayOpen(v.m);
 if(v.command&&!v.m.review)v.lanes.forEach((x,i)=>{
  const l=v.m.lanes[i];
  x.copy.disabled=locked||(!relayOpen(v.m)&&l.gap===l.group.files.length);
 });
 if(v.sync){
  v.confirm.disabled=locked;
  v.sync.disabled=locked||!v.confirm.checked;
  v.conflicts.hidden=!termConflicts.length;
 }
 if(v.relay)v.relay.conflicts.hidden=!termConflicts.length;
}
function renderParallelPanel(node,info,command,completed){
 node.hidden=!info;
 if(!info){node.replaceChildren();node._dashboard=null;return}
 const run=info.kind==='review'?reviewRecord:activeTranslationRun();
 if(!run||run.parallel!==info)return;
 const m=monitorFor(run);
 capturePanelReport(m,completed);
 if(node._dashboard?.m!==m||!node.childElementCount){
  node.replaceChildren();
  node._dashboard=buildMonitor(node,m,command);
 }
 paintMonitor(m);
}
function buildMonitor(node,m,command){
 const make=monitorElement,v={node,m,command,lanes:[]};
 node.classList.add('parallelPanel');
 if(!m.review&&(command||m.info.kind==='retry'))node.append(make('div',m.run.name,'parallelPath'));
 const top=make('div',null,'flex monitorHead');
 const right=make('div',null,'actions');
 const toggle=monitorToggle('每 30 秒刷新','autoMonitor',m.auto);
 v.auto=toggle.input;
 v.auto.onchange=()=>{
  m.auto=v.auto.checked;
  savePanel(m);paintMonitor(m);
  if(m.auto)readMonitor(m,true);
 };
 v.refresh=make('button','刷新进度','monitorRefresh');
 v.refresh.onclick=()=>readMonitor(m,true);
 right.append(toggle.box,v.refresh);
 if(!m.review&&!command){
  const go=make('button','查看任务指令 →','showLaneCommands');
  go.onclick=()=>navigateTo('Send');
  right.append(go);
 }
 top.append(make('h3',m.review?'并行校审管理':command?m.lanes.length+' 个子任务':'并行翻译管理'),right);
 node.append(top);
 const metrics=make('div',null,'monitorMetrics');
 for(const [key,label] of [['sum','检查通过'],['left','未写入'],['speed','近期速度'],['eta','预计剩余']]){
  const item=make('div');v[key]=make('b');
  item.append(make('small',label),v[key]);metrics.append(item);
 }
 node.append(metrics);
 v.status=make('p','','monitorStatus');
 v.status.setAttribute('role','status');node.append(v.status);
 if(command){
  const controls=make('div',null,'actions parallelControls rangeTools');
  const label=make('label','每个对话每批 ');
  v.amount=make('input','','batchAmount');
  Object.assign(v.amount,{type:'number',min:'1',max:'30000',required:true,value:m.size});
  label.append(v.amount,' 份');
  v.apply=make('button','应用批量','batchApply');
  v.apply.onclick=()=>{
   if(v.amount.reportValidity()&&!m.busy)changePanelSize(m,v.amount.value);
  };
  controls.append(label,v.apply,make('small',m.review?'仅调整后续校审指令。':'每组按清单取接下来的文件，跳过已有译文。'));
  node.append(controls);
  if(!m.review)node.append(buildRelayControls(v));
  v.instructions=make('p',m.review?'每个 Gemini 对话只选自己的任务子文件夹。每份校审材料已附匹配的术语。':
   '等该组停写后再复制。每次都会重新查缺、同步本组术语并附上近期译例。换账号也用同一个按钮。','muted');
  node.append(v.instructions);
 }
 const grid=make('div',null,command?'laneGrid':'laneGrid compactLanes');
 node.append(grid);
 m.lanes.forEach((l,i)=>{
  const x={},lane=make('div',null,'taskLane'),title=make('div',null,'flex');
  x.badge=make('span','','laneBadge');
  title.append(make('strong',l.group.name),x.badge);
  x.progress=make('progress');x.progress.max=l.group.files.length;
  x.progress.setAttribute('aria-label',l.group.name+' 进度');
  x.stats=make('small','','laneStats');x.time=make('small','','laneTime');x.invalid=make('small','','laneWarning');
  lane.append(title,x.progress,x.stats,x.time,x.invalid);
  grid.append(lane);v.lanes.push(x);
  if(!command)return;
  const files=l.group.files;
  x.rangeBox=make('div');
  if(m.review){
   x.select=make('select');x.select.setAttribute('aria-label',l.group.name+' 分批范围');
   x.rangeBox.append(x.select);
  }
  x.span=make('small','','fileRange');
  x.copy=make('button','复制'+l.group.name+'指令','main');
  x.msg=make('small');x.msg.setAttribute('role','status');
  const details=x.details=make('details');x.text=make('textarea');
  x.text.rows=6;x.text.readOnly=true;x.text.setAttribute('aria-label',l.group.name+'指令');
  details.append(make('summary','查看完整指令'),x.text);
  if(m.review){
   x.command=()=>{
    const start=x.select.value===''?0:Number(x.select.value);
    const index=x.starts.indexOf(start);
    const end=x.select.value===''?files.length-1:(x.starts[index+1]??files.length)-1;
    x.text.value='仅处理当前的「'+l.group.name+'」子文件夹。先确认 TASK.txt 对应此任务，不访问上级或其他任务。'+batchInstruction(command,files,start,end);
    x.span.textContent=files[start]+(start===end?'':' ～ '+files[end]);
    x.msg.textContent='';
   };
   x.select.onchange=x.command;
  }
  x.copyExisting=async()=>{
   try{
    await navigator.clipboard.writeText(x.text.value);
    x.msg.textContent='已复制 '+l.group.name+(x.relayMode?' 接力指令':' · '+x.select.selectedOptions[0].text.split(' · ')[0]);
   }catch{
    details.open=true;x.text.focus();x.text.select();x.msg.textContent='请按 Ctrl+C 复制。';
   }
  };
  if(m.review)x.copy.onclick=x.copyExisting;
  else{
   lane.classList.add('translationCard');
   x.issues=make('div',null,'laneIssues');x.issues.hidden=true;
   details.append(x.issues);
   configureTranslationLane(v,x,l,i);
  }
  if(m.review)lane.append(x.rangeBox,x.span,x.copy,x.msg,details);
  else lane.append(x.msg,x.rangeBox,x.span,x.copy,details);
 });
 if(!m.review){
  v.round=make('details',null,'roundPanel');
  v.hint=make('summary');v.note=make('p');
  const stop=monitorToggle('各对话已停止写入','roundStopped');
  v.confirm=stop.input;
  v.confirm.onchange=()=>lockMonitor(v,reading||writing||reviewBusy);
  v.sync=make('button','同步无冲突术语','roundSync');
  v.sync.onclick=()=>syncMonitorRound(m,v.confirm);
  v.conflicts=make('button','核对译名冲突','checkTerms');
  v.conflicts.onclick=()=>$('reviewResolveTerms').click();
  v.syncActions=make('div',null,'actions');
  v.syncActions.append(v.conflicts,stop.box,v.sync);
  v.round.append(v.hint,v.note,v.syncActions);
  node.append(v.round);
 }
 v.message=make('p','','monitorMessage');v.message.setAttribute('role','status');node.append(v.message);
 return v;
}
function setLaneRange(x,l,m){
 const files=l.group.files;
 const revision=m.revision+'/'+m.size;
 if(x.revision!==revision){
  x.starts=batchStarts(l,m.size);
  x.select.replaceChildren(new Option('全部 '+files.length.toLocaleString()+' 份',''),
   ...x.starts.map((start,i)=>{
    const end=(x.starts[i+1]??files.length)-1;
    return new Option('第 '+(i+1)+' 批 · '+files[start].split('.')[0]+(end===start?'':' 至 '+files[end].split('.')[0]),String(start));
   }));
  x.rangeBox.hidden=x.starts.length<=1;x.revision=revision;x.defaultRange=null;
 }
 const next=x.starts.findLast(start=>start<=l.gap)??0;
 const moved=x.defaultRange!==next;
 if(moved){x.select.value=String(next);x.defaultRange=next}
 if(moved)x.command();
 x.copy.classList.toggle('main',l.gap<files.length);
 x.copy.textContent=l.gap===files.length?'重新复制指令':'复制'+l.group.name+'指令';
}
function paintMonitor(m){
 if(!monitorActive(m))return;
 const now=Date.now();
 const results=m.lanes.map(l=>laneMeasure(l,now));
 const speed=results.reduce((s,v)=>s+v.speed,0);
 const running=results.filter((v,i)=>m.lanes[i].gap<m.lanes[i].group.files.length);
 const eta=running.length&&running.every(v=>v.minutes)?Math.max(...running.map(v=>v.minutes)):0;
 const anyStall=running.some(v=>v.stalled);
 for(const node of m.review?[$('reviewLanes')]:[$('translationLanes'),$('checkLanes')]){
  const v=node._dashboard;
  if(!v||v.m!==m||!node.childElementCount)continue;
  v.auto.checked=m.auto;
  v.sum.textContent=m.completed.size.toLocaleString()+' / '+m.total.toLocaleString()+' 份';
  v.left.textContent=(m.total-m.written).toLocaleString()+' 份';
  v.speed.textContent=speedText(speed);
  v.eta.textContent=m.completed.size===m.total?'已完成':eta?'约 '+etaText(eta):anyStall?'请检查':m.invalid&&!running.length?'待修复':'统计中';
  v.status.textContent=(m.busy?'正在核对…':m.checked?'上次检查 '+monitorClock(m.checked):'等待首次检查')+
   (m.errors.size?'　·　'+m.errors.size+' 份异常':'')+
   (m.errors.size>m.invalid?'　·　有清单外文件，请检查目录。':'')+
   (m.changed?'　·　新结果尚未合并，请点“'+(m.review?'读取校审结果':'读取项目译文')+'”。':'　·　只读检查进度，速度按本页近期通过的文件估算。');
  if(v.amount&&document.activeElement!==v.amount&&v.amount.dataset.size!==String(m.size)){
   v.amount.value=m.size;v.amount.dataset.size=m.size;
  }
  m.lanes.forEach((l,i)=>{
   const x=v.lanes[i],r=results[i],n=l.group.files.length;
   const done=l.count===n;
   const state=done?'已收齐':l.invalid.length?'待检查':r.stalled?'未更新':l.seen?'有进展':'等待输出';
   x.badge.textContent=state;x.badge.classList.toggle('alert',!done&&(!!l.invalid.length||r.stalled));
   x.progress.value=l.count;
   x.stats.textContent='通过 '+l.count+' / '+n+' 份　·　'+(done?'100%':speedText(r.speed));
   x.time.textContent=done?'已全部通过':l.gap===n?'已有输出，异常另行修复':r.stalled?'5 分钟未新增，请查看 Gemini':r.minutes?'剩余约 '+etaText(r.minutes):'还差 '+(n-l.count)+' 份';
   x.invalid.hidden=!l.invalid.length;
   if(l.invalid.length){
    const bad=l.invalid[0];
    x.invalid.textContent=bad+(l.invalid.length>1?' 等 '+l.invalid.length+' 份':'')+' · '+(m.errors.get(bad)||'未通过检查')+'。'+
     (m.review?'核对后重读。':'停写后仍有问题可单独续翻。');
   }
   if(v.command){
    if(m.review)setLaneRange(x,l,m);
    else paintTranslationLane(x,l,m);
   }
  });
  if(v.round){
   const pending=conflictSources().size;
   v.hint.textContent='更多术语选项'+(pending?' · '+pending+' 个原词留待校审前核对':'');
   v.note.textContent='复制时只更新所选组，其他组可以继续翻译。若要一次同步所有组，请等所有对话停写。';
   v.syncActions.hidden=!linked||manualRead||!!retryFailure;
  }
  v.message.textContent=m.error||m.notice;
  v.message.hidden=!v.message.textContent;
  v.message.classList.toggle('monitorError',!!m.error);
  lockMonitor(v,reading||writing||reviewBusy);
  if(!m.review)paintRelay(v);
 }
}
