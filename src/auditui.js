// Proposals stay in this tab. Keep only the folder handle with the saved
// project, so reopening never silently accepts a previously read decision.
const auditSessions=new WeakMap();
function auditSession(){
 if(!auditSessions.has(job))auditSessions.set(job,{page:0});
 return auditSessions.get(job);
}
function auditApplied(){
 const state=job&&auditSessions.get(job);
 return !!state?.done&&state.done===JSON.stringify(termState());
}
function auditMessage(text,bad=false){
 $('auditMsg').textContent=text;$('auditMsg').classList.toggle('bad',bad);
}
function showAuditRows(s){
 const rows=s.proposal?.changes||[],size=8;
 const page=s.page,offset=page*size;
 $('auditPreview').hidden=!rows.length;
 $('auditPages').hidden=rows.length<=size;
 $('auditPrev').disabled=page===0;$('auditNext').disabled=offset+size>=rows.length;
 $('auditPageNo').textContent=(page+1)+' / '+Math.ceil(rows.length/size);
 const label=t=>t.target+(t.note?'（'+t.note+'）':'');
 $('auditList').replaceChildren(...rows.slice(offset,offset+size).map(c=>{
  const item=document.createElement('article');
  const action=c.action==='use'?label(c.next):c.action==='exclude'?'排除':'暂缓处理';
  for(const [tag,value] of [['b',c.term.source],['span',c.term.options.map(label).join(' / ')],['strong','→ '+action],['small',c.reason]]){
   const node=document.createElement(tag);node.textContent=value;item.append(node);
  }
  return item;
 }));
}
let lastAuditSession;
function syncAudit(busy){
 if(stage!=='Audit'||!job)return;
 const s=auditSession(),record=s.record||linked?.termAudit;
 if(s!==lastAuditSession){
  lastAuditSession=s;auditMessage('');showAuditRows(s);
 }
 const info=glossaryReads.get(job),waiting=parallelTermsPending();
 const locked=busy||waiting||!glossaryTerms.length;
 $('auditVolumes').hidden=!volumeSession;
 $('auditTotal').textContent=glossaryTerms.length.toLocaleString();
 $('auditConflicts').textContent=conflictSources().size.toLocaleString();
 $('auditAliases').textContent=pendingAliasCount.toLocaleString();
 $('auditSource').textContent=waiting?'还有并行任务未结束。请等各组停写、结束接力后，再读取项目译文。':
  (info?.message||'使用本机已汇总的项目词表。')+(!glossaryTerms.length?' 暂无词条，可先导入术语表或跳过此步。':'');
 $('auditCreate').disabled=locked||!window.showDirectoryPicker;
 $('auditZip').disabled=$('auditImport').disabled=locked;
 $('auditCopy').disabled=busy||!record;
 $('auditFolder').textContent=record?record.name+'　·　'+record.count+' 份'+(record.dir?'':'　请解压后使用'):'';
 $('auditRead').disabled=locked||!record?.dir;
 const stale=s.proposal&&!s.done&&s.proposal.before!==JSON.stringify(termState());
 $('auditApply').disabled=locked||!s.proposal||!!s.done||!!stale;
 $('auditUndo').hidden=!revisionUndo?.audit||revisionUndo.after!==JSON.stringify(termState());
 $('auditUndo').disabled=busy||waiting;
 if(!busy&&stale)auditMessage('词表已有变化，请重新创建审核任务。',true);
}
function auditWork(message,run){
 if(!reviewReady()||reading||writing||reviewBusy||parallelTermsPending())return;
 const target=job,s=auditSession(),old=$('reviewMsg').textContent;
 return reviewWork(message,async valid=>{
  const active=()=>valid()&&job===target;
  $('auditProgress').hidden=false;
  auditMessage(message);
  try{await run(s,active)}
  catch(e){if(active())auditMessage(e.name==='AbortError'?'已取消。':e.message,true)}
  finally{
   $('auditProgress').hidden=true;
   if(active())$('reviewMsg').textContent=old;
  }
 });
}
function createTermAudit(zip){
 return auditWork('正在整理候选和原文例句…',async(s,active)=>{
  const parent=zip?null:await taskParent(true);
  if(!active())return;
  const plan=await makeTermAudit(),files=await termAuditFiles(plan,active);
  if(!active())return;
  const name=stampName(false,job.id).replace(/^翻译_/,'术语审核_');
  let dir=null;
  if(zip)save(name+'.zip',makeZip([{name:'input/',data:''},{name:'output/',data:''},...files]),'application/zip');
  else ({dir}=await writeTaskTree(parent,name,files,n=>auditMessage('正在写入 '+n+' / '+files.length+' 份…')));
  if(!active())return;
  s.record={name,dir,count:plan.parts.length,id:plan.id};
  s.proposal=s.done=null;s.page=0;showAuditRows(s);
  if(linked){linked.termAudit=s.record;await remember()}
  if(active())auditMessage('已整理 '+plan.records.length+' 个原词，需核对 '+plan.records.filter(r=>r.required).length+' 个。'+(plan.hidden?'已保护 '+plan.hidden+' 个原词。':'')+'请在新对话中选择审核目录并发送指令。');
 });
}
function readTermAudit(files=null){
 return auditWork('正在核对词表版本、文件和建议…',async(s,active)=>{
  s.proposal=null;s.page=0;showAuditRows(s);
  const record=s.record||linked?.termAudit;
  const streams=files?await readJSONFiles(files,active):await reviewStreams(record.dir,active,null);
  if(!active())return;
  const plan=await makeTermAudit();
  if(!active())return;
  const proposal=buildAuditProposal(plan,streams);
  s.proposal=proposal;s.done=null;
  showAuditRows(s);
  auditMessage('已核对 '+streams.length+' 份，'+plan.records.length+' 个原词。采用或修订 '+proposal.changes.filter(t=>t.action==='use').length+' 个，排除 '+proposal.changes.filter(t=>t.action==='exclude').length+' 个，暂缓 '+proposal.changes.filter(t=>t.action==='defer').length+' 个。尚未修改词表。');
 });
}
// Multi-volume projects share decisions through the book, never through a
// worker's TSV. Refuse to replace a newer book from another tab, even on undo.
async function updateAuditBook(s,expected,next){
 if(!s)return;
 await changeBook(s,b=>{
  if(JSON.stringify(b.terms)!==expected)throw Error('另一页面修改了分卷词表，请重新打开本卷后再审核。');
  b.terms=next;
 });
}
function applyTermAudit(){
 return auditWork('正在应用术语审核…',async(s,active)=>{
  const p=s.proposal;
  if(!p||s.done||p.before!==JSON.stringify(termState())||p.id!==(await makeTermAudit()).id)
   throw Error('词表已变化，请重读或重新创建审核任务。');
  if(!active())return;
  const volume=volumeSession,oldBook=volume?.book.terms;
  const candidates=termCandidates.slice();
  if(p.touched.size){
   await updateAuditBook(volume,JSON.stringify(oldBook),joinVolumeTerms(p.state,oldBook));
   if(!active())return;
   loadTerms(p.state);
   termCandidates=candidates.filter(t=>!p.touched.has(t.source));
   revisionUndo={audit:true,before:p.before,after:JSON.stringify(termState()),candidates,oldBook,bookAfter:JSON.stringify(volume?.book.terms)};
   await termsChanged('已批量应用术语审核。');
  }
  if(!active())return;
  s.done=JSON.stringify(termState());
  auditMessage('已完成审核，处理 '+p.touched.size+' 个原词。新建双语校审时将使用 '+cleanProjectTerms(job,agreedTerms()).length+' 个可用词条。未决冲突和存疑别名不会强行统一。');
 });
}
function undoAudit(){
 return auditWork('正在恢复词表…',async(s,active)=>{
  const u=revisionUndo;
  if(!u?.audit||u.after!==JSON.stringify(termState()))throw Error('词表已变化，无法撤销。');
  await updateAuditBook(volumeSession,u.bookAfter,u.oldBook);
  if(!active())return;
  loadTerms(JSON.parse(u.before));termCandidates=u.candidates;s.done=null;
  await termsChanged('已撤销本次术语审核。');
  if(active())auditMessage('已恢复审核前的项目词表。');
 });
}
$('auditCommand').value=termAuditCommand;
$('auditCopy').onclick=async()=>{
 try{await navigator.clipboard.writeText(termAuditCommand);auditMessage('已复制。请在 Gemini 新对话中发送。')}
 catch{$('auditCommand').closest('details').open=true;$('auditCommand').select();auditMessage('请按 Ctrl+C 复制选中的指令。')}
};
$('auditCreate').onclick=()=>createTermAudit(false);
$('auditZip').onclick=()=>createTermAudit(true);
$('auditRead').onclick=()=>readTermAudit();
$('auditImport').onclick=()=>$('auditFiles').click();
$('auditFiles').onchange=e=>{
 const files=[...e.target.files];e.target.value='';
 if(files.length)readTermAudit(files);
};
$('auditApply').onclick=applyTermAudit;
$('auditUndo').onclick=undoAudit;
$('auditPrev').onclick=()=>{const s=auditSession();s.page--;showAuditRows(s)};
$('auditNext').onclick=()=>{const s=auditSession();s.page++;showAuditRows(s)};
