const preset=JSON.parse($('seed').textContent);
let auditPage=0;
function rowType(r){return r.n&&!r.localOnly?'pass':r.accepted?'keep':'out'}
function reasonText(r){
 if(r.credit&&r.n)return (r.localOnly?'本地保留 · ':'正文送译 · ')+r.credit;
 const name=r.n?'送译':r.reason==='沿用已有译值'?'沿用':r.manual==='keep'||r.accepted?'保留':'排除';
 return name+' · '+(r.n?r.kind:r.reason);
}
function evidenceText(r){return Object.values(r.role||{}).join('　')}
function filterMode(r,k){
 if(k==='priority')return r.look===1;
 if(k==='suspect')return !r.n&&r.look>0&&r.look<=3&&!r.filled&&!r.locked;
 if(k==='secondary')return r.look>=2;
 if(k==='manual')return !!r.manual;
 if(k==='conflicts')return r.role?.ui&&(r.role.asset||r.role.code);
 if(k==='extra')return !r.accepted&&r.n&&!r.localOnly;
 return k==='any'||rowType(r)===k;
}
function renderAudit(){
 if(!job?.managed||!$('reviewBox').open)return;
 const query=$('query').value.toLowerCase().trim(),k=$('kind').value;
 const data=job.records.filter(r=>filterMode(r,k)&&(!query||String(r.index+1)===query||r.key.toLowerCase().includes(query)||reasonText(r).toLowerCase().includes(query)||evidenceText(r).toLowerCase().includes(query)));
 const len=40;
 auditPage=Math.max(0,Math.min(auditPage,Math.ceil(data.length/len)-1));
 const start=auditPage*len,rows=data.slice(start,start+len);
 $('hitCount').textContent=data.length?'第 '+(start+1)+'–'+(start+rows.length)+' 条，共 '+data.length+' 条':'没有匹配项';
 $('backPage').disabled=start===0;$('morePage').disabled=start+len>=data.length;
 $('filterList').replaceChildren(...rows.map(r=>{
  const row=document.createElement('div');
  row.className='match'+(r.n&&!r.localOnly?' sent':'')+(r.manual?' isManual':'');
  for(const text of [r.index+1,reasonText(r),r.key||'（空键）']){
   const s=document.createElement('span');s.textContent=text;row.append(s);
  }
  if(job.smart){
   const appendNote=(parent,t)=>{const x=document.createElement('small');x.textContent=t;parent.append(x)};
   if(r.note&&r.note!==r.reason&&(!r.n||r.manual))appendNote(row.children[1],r.note);
   if(!r.accepted&&r.baseReason&&(r.n||r.baseReason!==r.reason))appendNote(row.children[1],'初筛 · '+r.baseReason);
   if(evidenceText(r))appendNote(row.children[2],evidenceText(r));
   if(r.filled)appendNote(row.children[2],'已有译文　'+r.base);
   const select=document.createElement('select');
   select.setAttribute('aria-label','原序 '+(r.index+1)+' 处理方式');
   select.dataset.idx=r.index;
   for(const [v,label] of [['','自动'],['send','送译'],['keep','保留现值'],['original','还原原文']])select.add(new Option(label,v));
   select.options[1].disabled=!r.canSend;
   select.value=r.manual||'';select.inert=planLocked();select.disabled=r.locked||(!r.canSend&&!r.filled);
   select.onchange=async()=>{
    const top=$('filterList').scrollTop,page=auditPage;
    if(select.value)overrides.set(r.index,select.value);else overrides.delete(r.index);
    if(await configure()){auditPage=page;renderAudit();$('filterList').scrollTop=top}
   };
   if(r.credit&&r.n)appendNote(row,'在版权与网址保护中调整');
   else row.append(select);
  }
  return row;
 }));
 $('filterList').scrollTop=0;
}
function auditBody(j){
 return j.records.map(r=>[r.index+1,reasonText(r),r.inTable?'纳入':'不纳入',r.n?j.rows[r.n-1].tag:'—',r.n?'part_'+z(j.rows[r.n-1].part,4)+'.txt':'—',r.look===1?'优先检查':r.look?'可复核':'—',evidenceText(r)||'—',JSON.stringify(r.key)].join('\t')).join('\r\n');
}
function describeFilter(){
 const show=!!job?.managed;
 $('tableMode').hidden=$('aiSummary').hidden=$('reviewBox').hidden=!show;
 $('roleArea').hidden=$('editHint').hidden=!job?.smart;
 $('projectBar').hidden=!job;

 document.querySelectorAll('.smartOpt').forEach(el=>el.hidden=!job?.smart);
 if(!show)return;
 const extras=job.records.filter(r=>r.n&&!r.localOnly&&!r.accepted).length;
 $('filteredNum').textContent=job.records.length-job.accepted-extras;
 $('keptNum').textContent=job.accepted-sentCount(job)+extras;
 $('sentNum').textContent=sentCount(job);
 const extra=job.scope==='safe'?'再保留指令、代码和多数非日文。送译日文、汉字及部分英文标题和界面文字。':'纯占位符仍保留。送译范围可能含资源名与程序代码，请检查清单。';
 $('scopeNote').textContent='AiNiee 规则初筛候选 '+job.accepted+' 条。'+(job.smart?'补回 '+extras+' 条，建议先检查界面文字与资源名。':extra);
 $('openReview').textContent='优先复核 '+job.records.filter(r=>r.look===1).length+' 条 ↓';
 $('auditCounter').textContent='手动调整 '+overrides.size+' 条';
 $('resetManual').hidden=!job.smart||!overrides.size;
 $('clearRoles').hidden=!referenceCount;
 $('roleNote').textContent=job.smart&&referenceCount?'已核对 '+referenceCount+' 个文件，匹配 '+roleMap.size+' 个原键，发现 '+job.records.filter(r=>filterMode(r,'conflicts')).length+' 个同名冲突。':'';
 $('summaryLine').textContent='查看筛选清单　·　'+job.records.length.toLocaleString()+' 条';
 renderAudit();
}
$('kind').onchange=$('query').oninput=$('reviewBox').ontoggle=()=>{auditPage=0;renderAudit()};
$('backPage').onclick=()=>{if(auditPage>0){auditPage--;renderAudit()}};
$('morePage').onclick=()=>{auditPage++;renderAudit()};
$('exportAudit').onclick=()=>{if(job?.managed)save('筛选清单_'+job.id+'.txt','\uFEFF原序\t处理及原因\t兼容译表\t编号\t分片\t复核\t字段依据\t原键（JSON 转义）\r\n'+auditBody(job))};
$('openReview').onclick=()=>{$('kind').value=job.records.some(r=>r.look===1)?'priority':'any';$('query').value='';$('reviewBox').open=true;auditPage=0;renderAudit();$('reviewBox').scrollIntoView({block:'start'})};
$('resetManual').onclick=()=>{overrides.clear();configure()};
// Recommend a range only at a batch boundary. The imported draft and every
// missing ID stay untouched, including after the last batch or a later read.
function serialAdvance(delivered,limit){
 const end=delivered.lastIndexOf(true)+1;
 if(!end||end===delivered.length||end%limit)return;
 let gaps=0;
 for(let i=0;i<end;i+=limit){
  let absent=0;
  for(let j=i;j<i+limit;j++)if(!delivered[j])absent++;
  if(absent>2||absent===limit)return;
  gaps+=absent;
 }
 nextBatchStart=end;nextBatchGaps=gaps;
}
function describeQC(){
 nextBatchStart=nextBatchGaps=0;
 $('qcLine').hidden=!result||!sentCount(job);$('pending').textContent='';
 if($('qcLine').hidden)return;
 const missing=[],delivered=[];
 let partial=false;
 for(const [i,block] of job.blocks.entries()){
  let sent=0,n=0;
  for(const r of block)if(!r.localOnly){
   sent++;if(!result.found.has(r.n))n++;
  }
  if(!sent)continue;
  delivered.push(n===0);
  if(n&&n<sent)partial=true;
  if(n)missing.push('part_'+z(i+1,4)+'.txt（'+n+' 条）');
 }
 if(!partial&&!linked?.parallel&&!links.length&&!result.blocked.size&&!result.unassigned.length&&!result.placement?.size)
  serialAdvance(delivered,serialBatchSize());
 $('qcCount').textContent='已收齐 '+(job.sendBlocks-missing.length)+' / '+job.sendBlocks+' 份　·　需处理 '+result.errors.length+' 项　·　提醒 '+result.warn.length+' 项';
 if(missing.length)$('pending').textContent='尚缺或须修复　'+missing.slice(0,10).join('、')+(missing.length>10?' 等 '+missing.length+' 份。完整列表可下载。':'');
}
function rowPosition(r){return job.renpy?r.pos:'页框 '+r.pos}
$('qcSave').onclick=()=>{
 if(!result||!job)return;
 const a=['任务 '+job.id+'　'+$('qcCount').textContent,'','须先修复',...(result.errors.length?result.errors:['无']),'','缺失或无效的编号'];
 for(const r of job.rows)if(!result.found.has(r.n))a.push('part_'+z(r.part,4)+'.txt　'+r.tag+'　'+(r.pos?rowPosition(r)+'　':'')+JSON.stringify(r.line));
 if(result.applied)a.push('','已采用续翻 '+result.applied+' 行。');
 if(result.notices?.length)a.push('','续翻检查记录',...result.notices);
 a.push('','以下是建议复核的条目，提醒不等于误译。');
 for(const warn of result.warn){
  const id=warn.match(/^\[[0-9A-F]{8}-(\d{5,6})\]/),r=id&&job.rows[+id[1]-1];
  if(!r){a.push(warn);continue}
  a.push('',warn,'part_'+z(r.part,4)+'.txt　'+(r.pos?rowPosition(r):'原序 '+(r.i/2+1)),(job.renpy?'原　':'日　')+r.line,'中　'+(result.found.get(r.n)||'—'));
 }
 save('译文检查_'+job.id+'.txt','\uFEFF'+a.join('\r\n'));
};
