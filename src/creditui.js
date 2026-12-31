let creditPage=0;
function splitSummary(){
 if(job.renpy){
  return ['Ren’Py · '+job.language,job.d.layout.length+' 个脚本',job.records.length.toLocaleString()+' 条原文',
   sentCount(job)?sentCount(job).toLocaleString()+' 条待译，分成 '+job.sendBlocks+' 份':'没有待译项，可直接导出'].join('　·　');
 }
 if(job.xunity){
  const kept=job.records.length-sentCount(job);
  return ['XUnity 译表',job.records.length.toLocaleString()+' 行',sentCount(job).toLocaleString()+' 条重译',kept?kept.toLocaleString()+' 行保留':'',job.sendBlocks?'共 '+job.sendBlocks.toLocaleString()+' 份':'可直接导出'].filter(Boolean).join('　·　');
 }
 if(job.comic){
  const total=job.records.length,kept=total-job.reused-sentCount(job);
  return ['漫画 TXT',job.pages+' 页有文字',job.reused||kept?'共 '+total+' 框':'',job.reused?'沿用 '+job.reused+' 框旧译':'',kept?'跳过 '+kept+' 框':'',
   sentCount(job)?sentCount(job)+' 框待译，分成 '+job.sendBlocks+' 份':'没有待译项，可直接导出。'].filter(Boolean).join('　·　');
 }
 const source=job.kv?job.records.length.toLocaleString()+' 条原文':job.d.mode.toUpperCase();
 return source+'　·　'+(sentCount(job)?sentCount(job).toLocaleString()+' 条待译　·　分成 '+job.sendBlocks.toLocaleString()+' 份':'没有待译项，可直接导出。');
}
function renderCreditList(){
 const hits=job?.creditHits;
 $('creditPane').hidden=!hits?.length;
 if(!hits?.length){$('creditRows').replaceChildren();return}
 const kept=hits.filter(hit=>hit.localOnly).length;
 $('creditSummary').textContent='版权与网址保护　·　整条保留 '+kept+'　·　仅译正文 '+(hits.length-kept);
 if(!$('creditPane').open)return;
 $('creditInfo').textContent='其中 '+(kept-job.localCount)+' 条已由原筛选保留。'+(folder?'调整后重新读取项目译文，不改原文件。':manualRead?'调整后请重新导入译文。':'')+' 如有误判，可调整带编号的条目。网址始终锁定。';
 const query=$('creditQuery').value.trim().toLowerCase();
 const rows=[];
 for(const hit of hits){
  const r=job.rows[hit.n-1],text=job.kv||job.comic||job.xunity||job.renpy?job.records[hit.index].key:job.parts[2*hit.index];
  const label=(job.renpy?job.records[hit.index].pos:job.comic?'页框 '+job.records[hit.index].pos:'原序 '+(hit.index+1))+(r?' · part_'+z(r.part,4)+' · 第 '+r.local+' 行':' · 原筛选已保留');
  if(!query||[text,label,hit.reason,r?.tag||''].some(s=>s.toLowerCase().includes(query)))rows.push({hit,text,label,r});
 }
 const limit=15;
 creditPage=Math.max(0,Math.min(creditPage,Math.ceil(rows.length/limit)-1));
 const start=limit*creditPage;
 $('creditPrev').disabled=!start;$('creditNext').disabled=start+limit>=rows.length;
 $('creditCount').textContent=rows.length?(start+1)+'–'+Math.min(start+limit,rows.length)+' / '+rows.length:'没有匹配项';
 $('creditRows').replaceChildren(...rows.slice(start,start+limit).map(({hit,text,label,r})=>{
  const node=document.createElement('article'),head=document.createElement('div'),reason=document.createElement('b');
  head.className='flex';
  reason.textContent=hit.reason+(hit.localOnly?' · 本地保留':' · 仅译正文');
  if(!hit.localOnly)reason.className='partial';
  head.append(reason);
  if(hit.canSend){
   const select=document.createElement('select');
   select.dataset.credit=hit.index;select.setAttribute('aria-label','原序 '+(hit.index+1)+' 版权与网址保护');
   for(const [value,name] of [['','自动判断'],['keep','整条保留'],['body','送译正文，锁定网址']])select.add(new Option(name,value));
   select.value=job.credits.get(hit.index)||'';
   select.onchange=()=>changeCredit(hit,select);
   head.append(select);
  }
  const source=document.createElement('div'),detail=document.createElement('small');
  source.className='creditText';source.textContent=text;detail.textContent=label;
  node.append(head,source,detail);
  if(r&&!hit.localOnly){
   const line=document.createElement('div');line.className='muted creditText';
   line.textContent='实际送译　'+r.masked;node.append(line);
  }
  return node;
 }));
}
async function changeCredit(hit,select){
 if(!job?.creditHits.includes(hit))return;
 if(reading||writing||reviewBusy){select.value=job.credits.get(hit.index)||'';return}
 const plan=job,top=$('creditRows').scrollTop,preferences=new Map(job.credits);
 if(select.value)preferences.set(hit.index,select.value);else preferences.delete(hit.index);
 const reload=folder&&result,manual=manualRead&&result&&!folder;
 resetBilingual();
 current.credits=preferences;
 applyCreditChoices(job,preferences);
 if(linked)linked.creditChoices=[...preferences];
 baseResult=result=sentCount(job)?null:merge(job,[]);
 showSplit(100,'切分完成',splitSummary());
 refresh(manual&&sentCount(job)?'保护范围已更新，请重新导入译文。':'');
 if(reload)await scanOutputs();
 if(plan===job){$('creditRows').scrollTop=top;await remember()}
}
$('creditPane').ontoggle=renderCreditList;
$('creditQuery').oninput=()=>{creditPage=0;renderCreditList();$('creditRows').scrollTop=0};
$('creditPrev').onclick=()=>{creditPage--;renderCreditList();$('creditRows').scrollTop=0};
$('creditNext').onclick=()=>{creditPage++;renderCreditList();$('creditRows').scrollTop=0};
