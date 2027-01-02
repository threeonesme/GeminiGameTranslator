// The same button is used for an initial batch, a continuation, or a new
// account. Preview never requests write permission and never syncs any file.
function laneSelection(m,l){
 const files=[];
 for(const file of l.group.files){
  if(m.seen.has(file)||m.completed.has(file))continue;
  files.push(file);
  if(files.length===l.size)break;
 }
 return files;
}
function laneRangeText(files){
 if(!files.length)return '无待写入文件';
 return files[0]+(files.length>1?' … '+files.at(-1):'');
}
function clearLanePreview(x){
 x.text.value='';x.text.placeholder='展开后重新检查本组待译文件…';
 x.msg.textContent='';x.msg.classList.remove('laneWarning');
 x.issues.hidden=true;x.issues.textContent='';
 x.copy.classList.remove('laneCopied');
 x.checked=null;x.copied=false;
}
function paintTranslationLane(x,l,m){
 if(x.relayMode||relayOpen(m))return;
 const files=laneSelection(m,l);
 if(document.activeElement!==x.amount&&x.amount.dataset.size!==String(l.size)){
  x.amount.value=l.size;x.amount.dataset.size=l.size;
 }
 const key=[l.size,l.seen,l.count,l.invalid.length,files.join(',')].join('/');
 if(x.key!==key){
  x.key=key;
  if(!x.scanning)clearLanePreview(x);
 }
 const resume=laneMeasure(l,Date.now()).stalled&&(!x.copied||Date.now()-x.copiedAt>=stallInterval);
 if(resume)x.copy.classList.remove('laneCopied');
 const selected=x.checked||files;
 x.rangeBox.textContent=selected.length?'下一批 · '+selected.length+' 份':'已无待翻文件';
 x.span.textContent=laneRangeText(selected);
 x.copy.disabled=!!(m.busy||reading||writing||reviewBusy||!files.length);
 x.copy.textContent=x.scanning?(x.preview?'正在预览…':'正在准备…'):
  !files.length?'无需发送':resume?'复制'+l.group.name+'接续指令':
  x.copied?'已复制 '+l.group.name+' ✓':'复制'+l.group.name+'指令';
 x.details.hidden=!files.length&&!x.issues.textContent;
}
function configureTranslationLane(v,x,l,i){
 const {m}=v;
 x.amount.onchange=()=>{
  if(x.amount.reportValidity()&&x.amount.valueAsNumber!==l.size)changeLaneSize(m,l,x.amount.valueAsNumber);
 };
 x.copy.classList.add('laneCopy');
 x.rangeBox.className='laneNext';
 x.details.ontoggle=()=>{
  if(!x.details.open||x.relayMode||relayOpen(m)||x.scanning||x.text.value)return;
  buildLanePrompt(v,x,l,i,true);
 };
 x.copy.onclick=()=>{
  if(x.relayMode){
   if(relayOpen(m)&&m.relayArmed&&!m.busy&&!x.copy.hidden)return x.copyExisting();
   return;
  }
  return buildLanePrompt(v,x,l,i,false);
 };
}
async function buildLanePrompt(v,x,l,i,preview){
 const {m}=v;
 if(m.busy||x.scanning||relayOpen(m))return;
 const blocked=handoffBlock(m);
 if(blocked){x.msg.textContent=blocked;return}
 if(!v.amount.reportValidity()||!x.amount.reportValidity())return;
 const globalChange=v.amount.valueAsNumber!==m.size;
 const limit=globalChange?v.amount.valueAsNumber:x.amount.valueAsNumber;
 // Preserve the shortcut for applying a new global amount by clicking Copy.
 if(!preview&&globalChange)changePanelSize(m,limit);
 else if(!preview&&limit!==l.size)changeLaneSize(m,l,limit);
 const token=cycle,revision=m.revision;
 const active=()=>token===cycle&&revision===m.revision&&monitorActive(m)&&!relayOpen(m)&&
     !retryFailure&&x.copy.isConnected&&v.node._dashboard===v;
 let selectText=false;
 clearLanePreview(x);
 x.preview=preview;x.scanning=true;m.busy=true;m.error='';m.notice='';
 const progress=msg=>{if(active())x.msg.textContent=msg};
 writing=true;
 syncReview();paintMonitor(m);
 try{
  const lane=await planLaneCommand(m,i,active,progress,limit,!preview);
  if(!active())return;
  x.checked=lane.files;
  if(lane.issues.length){
   x.issues.textContent=lane.issues.join('\n');x.issues.hidden=false;
  }
  if(!lane.prompt){
   x.msg.textContent=lane.issues.length?'没有可直接翻译的文件，请查看待查清单。':'本组已收齐，无需发送。';
   x.text.placeholder='没有可复制的待译内容。';
   return;
  }
  x.text.value=lane.prompt;
  const notes=[lane.terms.length+' 条本组匹配术语',
   lane.samples.length?lane.samples.length+' 组译例':'暂无可用译例'];
  if(lane.conflicts)notes.push(lane.conflicts+' 个疑义词留待校审前核对');
  if(lane.warning){notes.push(lane.warning);x.msg.classList.add('laneWarning')}
  if(preview){
   x.msg.textContent='只读预览 · '+notes.join(' · ');
  }else{
   try{
    await navigator.clipboard.writeText(lane.prompt);
    x.copied=true;x.copiedAt=Date.now();x.copy.classList.add('laneCopied');
    x.msg.textContent=notes.join(' · ');
   }catch{
    x.details.open=true;selectText=true;
    x.msg.textContent='指令已准备好，按 Ctrl+C 复制选中的文字。'+(lane.warning||'');
   }
  }
 }catch(e){
  if(active()){
   x.msg.classList.add('laneWarning');
   x.msg.textContent='未复制。'+(e.name==='NotFoundError'?'任务目录或文件缺失，请先读取项目译文。':e.message);
   x.text.placeholder='请确认本组已停写，核对后重试。';
  }
 }finally{
  // Accept the scan as the latest card view. Background refresh will clear
  // this exact preview as soon as the remaining list changes.
  writing=false;m.busy=false;
  if(monitorActive(m)){syncReview();paintMonitor(m)}
  x.scanning=false;
  if(active()){
   paintTranslationLane(x,l,m);
   if(selectText){x.text.focus();x.text.select()}
  }
 }
}
