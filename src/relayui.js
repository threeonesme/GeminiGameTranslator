// Off by default. A local task must remain alive in Gemini to pick up go files.
function buildRelayControls(v){
 const {m}=v,make=monitorElement;
 const box=make('details',null,'relayControls');
 const title=make('summary','自动接力试验');
 const status=make('p',null,'relayState');
 status.setAttribute('role','status');
 const hint=make('p','请先做单对话测试。接力期间保持“Gemini 翻译”或“检查与导出”打开。已结束的 Gemini 对话仍需手动补发。');
 const demo=make('a','打开两句小测试 ↗');
 demo.href='./接力试验/单对话测试.html';demo.target='_blank';demo.rel='noopener';hint.append(' ',demo);
 const detail=make('p','接力只在子任务下另建 relay_… 目录，各批使用独立的公共术语表。新清单只分配尚未写入的文件。任务全数交回停写回执，译文和术语通过检查后，工作台才会放行下一批。');
 const setup=make('div',null,'actions');
 const stopped=monitorToggle('原对话已停写，允许工作台自动放行','relayStopped');
 const limit=make('select',null,'relayLimit');
 limit.setAttribute('aria-label','接力批数');
 limit.append(new Option('先试 2 批','2'),new Option('剩余全部','all'));
 const start=make('button','开始接力','relayStart main');
 start.disabled=true;
 stopped.input.onchange=()=>{start.disabled=!stopped.input.checked};
 start.onclick=async()=>{
  if(!stopped.input.checked||relayOpen(m))return;
  m.relayAll=limit.value==='all';
  await relayAction(m,'start');
  stopped.input.checked=false;start.disabled=true;
 };
 setup.append(stopped.box,limit,start);
 const actions=make('div',null,'actions');
 const pause=make('button','暂停放行','relayPause');
 const resume=make('button','恢复接力','relayResume main');
 const stop=make('button','结束接力','relayStop');
 const conflicts=make('button','核对译名冲突','relayConflicts');
 pause.onclick=()=>relayAction(m,'pause');resume.onclick=()=>relayAction(m,'resume');
 stop.onclick=()=>relayAction(m,'stop');
 conflicts.onclick=()=>$('reviewResolveTerms').click();
 const shared=make('button','复制通用接力指令','relayShared main');
 const msg=make('small','','relayCopyStatus');
 const fallback=make('textarea','','relayCommonText');
 fallback.readOnly=true;fallback.rows=5;fallback.hidden=true;
 fallback.setAttribute('aria-label','通用接力指令');
 shared.onclick=async()=>{
  const s=m.run.relay;
  if(!relayOpen(m)||s.phase!=='waiting'||!m.relayArmed)return;
  const text=relayInstruction(s,m.info.groups[0],s.round,true);
  try{await navigator.clipboard.writeText(text);msg.textContent='已复制。每个待启动对话只选自己的子文件夹，各粘贴一次。'}
  catch{fallback.value=text;fallback.hidden=false;fallback.focus();fallback.select();msg.textContent='按 Ctrl+C 复制，分别粘贴到各个待启动对话。'}
 };
 actions.append(shared,pause,resume,stop,conflicts);
 const note=make('p','','relayNote');
 note.setAttribute('role','status');
 box.append(title,hint,detail,setup,status,note,actions,msg,fallback);
 v.relay={box,title,status,note,actions,setup,stop,pause,resume,conflicts,shared,msg,fallback};
 return box;
}
function paintRelay(v){
 const {m}=v;
 const s=m.run.relay,open=relayOpen(m);
 if(v.round)v.round.hidden=open;
 if(!v.command){
  if(!v.relayBrief){v.relayBrief=monitorElement('p',null,'relayNote');v.node.append(v.relayBrief)}
  v.relayBrief.hidden=!open;
  if(open)v.relayBrief.textContent='自动接力第 '+s.round+' 批 · '+(m.relayArmed?'正在检查':'暂停放行')+'。'+(m.relayError||'点击“查看各任务指令”管理接力。');
  return;
 }
 const r=v.relay;
 if(!r)return;
 r.box.hidden=!linked||manualRead||!!retryFailure;
 r.setup.hidden=open;
 r.actions.hidden=!open&&!termConflicts.length;
 r.pause.hidden=!open||!m.relayArmed;
 r.stop.hidden=!open;
 r.resume.hidden=!open||!!m.relayArmed;
 r.shared.hidden=!open||!m.relayArmed||s.phase!=='waiting';
 if(r.shared.hidden||r.round!==s?.round){r.msg.textContent='';r.fallback.hidden=true;r.round=s?.round}
 r.conflicts.hidden=!termConflicts.length;
 r.title.textContent='自动接力试验'+(open?' · '+(m.relayArmed?'已开启':'已暂停'):'');
 if(open&&!r.wasOpen||m.relayError)r.box.open=true;
 r.wasOpen=open;
 r.status.hidden=!open;
 r.note.hidden=!m.relayError&&!m.relayMessage;
 r.note.textContent=m.relayError||m.relayMessage||'';
 r.note.classList.toggle('monitorError',!!m.relayError);
 v.instructions.hidden=open;
 v.amount.disabled=open||m.busy||reading||writing||reviewBusy;
 v.apply.disabled=open||m.busy||writing||reading||reviewBusy;
 if(open){
  const total=s.packets.filter(p=>p&&!p.end).length;
  const count=m.relayReceipts?.size||0;
  r.status.textContent=s.phase==='publishing'?'正在核对本轮放行文件…':
   '第 '+s.round+' / '+s.limit+' 批　·　停写回执 '+count+' / '+total+'　·　公共术语 '+s.terms+' 条。'+
   (!m.relayArmed?'恢复前不会发出新清单。':count&&count<total?'等待其他任务。若 Gemini 已超时结束，下一批发布后只需给退出的对话补发指令。':'');
 }
 m.lanes.forEach((l,i)=>{
  const x=v.lanes[i];
  if(!open){
   if(x.relayMode){
    x.relayMode=false;x.copy.hidden=x.span.hidden=x.details.hidden=x.rangeBox.hidden=false;
    clearLanePreview(x);
    paintTranslationLane(x,l,m);
   }
   return;
  }
  if(!x.relayMode){clearLanePreview(x);x.details.open=false}
  x.relayMode=true;
  x.copy.disabled=m.busy||reading||writing||reviewBusy;
  const p=s.packets[i],done=!p||p.end,received=m.relayReceipts?.has(i);
  x.rangeBox.hidden=true;
  x.copy.hidden=x.text.parentElement.hidden=done||received||!m.relayArmed||s.phase==='publishing';
  x.badge.textContent=done?'无需接力':received?'已交回执':m.relayArmed?'等回执':'已暂停';
  x.time.textContent=done?'本轮无需发送':received?'等待本轮汇总':'接力第 '+s.round+' 批 · '+p.files.length+' 份';
  x.span.hidden=done;
  x.copy.textContent='复制'+l.group.name+'接力指令';
  x.copy.classList.toggle('main',!received&&m.relayArmed);
  if(!done){
   x.span.textContent=p.files[0]+(p.files.length>1?' ～ '+p.files.at(-1):'');
   const text=relayInstruction(s,l.group,s.round);
   if(x.text.value!==text){x.text.value=text;x.msg.textContent=''}
  }
 });
}
