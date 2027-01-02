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
 const detail=make('p','接力只在各子任务下另建 relay_… 目录。各组独立维护 output/glossary.tsv，按本组回执继续。收到停写回执后，本批至少一份通过且只漏写 1–2 份时可继续下一批，漏件单列待补。每组只开一个写入对话。断线时确认该对话已停止，在对应卡片点“断线接续”，只接着翻译尚未写入的文件。');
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
 pause.onclick=()=>relayAction(m,'pause');resume.onclick=()=>relayAction(m,'resume');
 stop.onclick=()=>relayAction(m,'stop');
 const shared=make('button','复制通用接力指令','relayShared main');
 const msg=make('small','','relayCopyStatus');
 const fallback=make('textarea','','relayCommonText');
 fallback.readOnly=true;fallback.rows=5;fallback.hidden=true;
 fallback.setAttribute('aria-label','通用接力指令');
 shared.onclick=async()=>{
  const s=m.run.relay;
  if(!canShareRelay(m))return;
  const text=relayInstruction(s,m.info.groups[0],1,true);
  try{await navigator.clipboard.writeText(text);msg.textContent='已复制。每个待启动对话只选自己的子文件夹，各粘贴一次。'}
  catch{fallback.value=text;fallback.hidden=false;fallback.focus();fallback.select();msg.textContent='按 Ctrl+C 复制，分别粘贴到各个待启动对话。'}
 };
 actions.append(shared,pause,resume,stop);
 const note=make('p','','relayNote');
 note.setAttribute('role','status');
 box.append(title,hint,detail,setup,status,note,actions,msg,fallback);
 v.relay={box,title,status,note,actions,setup,stop,pause,resume,shared,msg,fallback};
 return box;
}
function canShareRelay(m){
 const s=m.run.relay;
 return relayOpen(m)&&m.relayArmed&&s.version===2&&s.lanes.some(l=>l.phase==='waiting')&&
  s.lanes.every(l=>l.phase==='complete'||l.id===s.id&&l.round===1&&l.phase==='waiting'&&!l.error);
}
function buildRelayRecovery(m,x,i){
 const box=monitorElement('div',null,'actions');
 const {box:label,input}=monitorToggle('确认本组旧对话已停写','relayLaneStopped');
 const button=monitorElement('button','断线接续','relayRecover');
 box.append(label,button);x.details.after(box);
 const c={box,input,button};
 input.onchange=()=>{button.disabled=!input.checked};
 button.onclick=async()=>{
  const lane=m.run.relay?.lanes?.[i];
  if(!input.checked||m.busy||!relayOpen(m)||!m.relayArmed||!lane||c.key!==lane.id+'/'+lane.round)return;
  button.disabled=true;input.checked=false;
  await relayAction(m,'recover',i);
  const next=m.run.relay?.lanes?.[i];
  if(!monitorActive(m)||!m.relayArmed||!next||next.id===lane.id||next.error||next.phase!=='waiting')return;
  if(!x.copy.hidden)await x.copyExisting();
 };
 return c;
}
function paintRelayLane(m,x,l,i){
 const s=m.run.relay;
 if(!relayOpen(m)){
  if(x.relayMode){
   x.relayMode=false;x.copy.hidden=x.span.hidden=x.details.hidden=x.rangeBox.hidden=false;
   if(x.recovery)x.recovery.box.hidden=true;
   clearLanePreview(x);paintTranslationLane(x,l,m);
  }
  return;
 }
 if(!x.relayMode){clearLanePreview(x);x.details.open=false}
 x.relayMode=true;
 const lane=s.version===2?s.lanes[i]:null;
 const done=lane?.phase==='complete',waiting=lane?.phase==='waiting';
 const missing=relayMissing(m,lane);
 const show=m.relayArmed&&waiting&&!lane.error;
 const stalled=show&&Date.now()-Math.max(l.changed,lane.issuedAt)>=stallInterval;
 x.rangeBox.hidden=true;
 x.copy.hidden=x.details.hidden=x.span.hidden=!show;
 x.copy.disabled=m.busy||reading||writing||reviewBusy;
 x.badge.classList.toggle('alert',!!lane?.error||stalled||!!missing.length);
 x.badge.textContent=!lane?'旧接力':done?missing.length?'待补漏':'已结束':lane.error||stalled?'待检查':!m.relayArmed?'已暂停':waiting?'等回执':'核对中';
 x.time.textContent=!lane?'请先结束旧版接力。':done?'本组接力已结束':lane.error||
  (!m.relayArmed?'恢复前不放行新清单':waiting?'接力第 '+lane.round+' 批 · '+lane.packet.files.length+' 份'+
   (stalled?' · 5 分钟未更新，请检查本组连接。':''):'核对本组清单…');
 if(missing.length)x.time.textContent+=' · '+missing.length+' 份待补（'+missing.slice(0,2).join('、')+(missing.length>2?' 等':'')+'）';
 x.copy.textContent='复制'+l.group.name+'接力指令';
 const text=show?relayInstruction(lane,l.group,lane.round):'';
 if(x.text.value!==text){x.text.value=text;x.msg.textContent=''}
 if(show)x.span.textContent=laneRangeText(lane.packet.files);
 const c=x.recovery??=buildRelayRecovery(m,x,i);
 const key=lane&&lane.id+'/'+lane.round;
 c.box.hidden=!lane||done||!m.relayArmed;
 if(c.box.hidden||c.key!==key){c.key=key;c.input.checked=false}
 c.button.disabled=x.copy.disabled||!c.input.checked;
}
function paintRelay(v){
 const {m}=v,s=m.run.relay,open=relayOpen(m),legacy=open&&s.version!==2;
 const mode=legacy?'旧版接力':m.relayArmed?'各组独立放行':'已暂停';
 if(!v.command){
  if(!v.relayBrief){v.relayBrief=monitorElement('p',null,'relayNote');v.node.append(v.relayBrief)}
  v.relayBrief.hidden=!open;
  if(open)v.relayBrief.textContent='自动接力 · '+mode+'。'+(m.relayError||'点击“查看任务指令”管理接力。');
  return;
 }
 const r=v.relay;
 if(!r)return;
 r.box.hidden=!linked||manualRead||!!retryFailure;
 r.setup.hidden=open;r.actions.hidden=!open;
 r.pause.hidden=!open||legacy||!m.relayArmed;
 r.resume.hidden=!open||legacy||!!m.relayArmed;
 r.shared.hidden=!canShareRelay(m);
 if(r.shared.hidden||r.session!==s?.id){r.msg.textContent='';r.fallback.hidden=true;r.session=s?.id}
 r.title.textContent='自动接力试验'+(open?' · '+mode:'');
 if(open&&!r.wasOpen||m.relayError)r.box.open=true;
 r.wasOpen=open;
 r.status.hidden=!open;
 const left=s?.phase==='complete'&&s.version===2?s.lanes.reduce((n,l)=>n+relayMissing(m,l).length,0):0;
 const reminder=left?'本轮接力已结束，仍有 '+left+' 份待补。请读取项目译文，使用补漏指令或续翻任务。':'';
 r.note.textContent=m.relayError||reminder||m.relayMessage||'';
 r.note.hidden=!r.note.textContent;
 r.note.classList.toggle('monitorError',!!m.relayError);
 v.instructions.hidden=open;
 if(legacy)r.status.textContent='此项目仍是旧版同步接力。请结束接力并确认各对话停写，再开始独立接力。保留已有译文和术语。';
 else if(open){
  const done=s.lanes.filter(l=>l.phase==='complete').length;
  const errors=s.lanes.filter(l=>l.error).length;
  r.status.textContent='已结束 '+done+' / '+s.lanes.length+' 组 · 待检查 '+errors+' 组。'+
   (!m.relayArmed?'恢复前不会发出新清单。':'每组只等自己的回执，断线不会卡住其他组。');
 }
 m.lanes.forEach((l,i)=>paintRelayLane(m,v.lanes[i],l,i));
}
