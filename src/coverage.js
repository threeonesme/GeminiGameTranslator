// Aliases are ordinary, user-confirmed glossary entries. Older workbenches
// can read them too. Never guess that two people with a shared name are one.
let aliasOf=null;
function closeTermAlias(){
 aliasOf=null;$('aliasEditor').hidden=true;
 $('aliasSource').value=$('aliasTarget').value='';
}
function openTermAlias(t){
 aliasOf=t;
 $('aliasEditor').hidden=false;
 $('aliasName').textContent='给“'+t.source+' → '+t.target+'”添加别名';
 $('aliasHelp').textContent='确认后将新增独立词条。简称可以使用不同的译名。';
 $('aliasSource').value='';$('aliasTarget').value=t.target;
 $('aliasSource').focus();
}
$('aliasCancel').onclick=closeTermAlias;
$('aliasSave').onclick=()=>{
 const t=aliasOf;
 if(!t)return;
 const source=$('aliasSource').value.trim(),target=$('aliasTarget').value.trim();
 const entry={source,target,note:'别名 · '+t.source};
 let reason='';
 if(aliasOwner(t)!==null)reason='请在本名词条上添加别名。';
 else if(!agreedTerms().some(v=>termKey(v)===termKey(t)))reason='请先核对当前原词和译名，再添加别名。';
 else if(!source||!target)reason='请填写别名原文和对应译名。';
 else if(glossaryTerms.some(v=>v.source===source)||conflictSources().has(source))reason='该原文已有词条，请在术语表中核对。现有词条未改动。';
 else if(cleanProjectTerms(job,[entry,t]).length<2)reason='受保护的内容不能用作别名。';
 else reason=combineGlossary([],[entry]).errors[0];
 if(reason){$('aliasHelp').textContent=reason;return}
 closeTermAlias();
 $('termQuery').value='';$('termTab').value='terms';termPage=0;
 return setTerm(entry);
};

let coverageData=null,coverageIndex=0;
function clearTermCoverage(){
 coverageData=null;coverageIndex=0;
 $('coverageReport').hidden=true;$('coverageRows').replaceChildren();
 $('coverageSummary').textContent=$('coverageQuery').value='';
 $('coverageFilter').value='all';$('coverageScan').textContent='术语覆盖报告';
}
$('coverageAll').onchange=clearTermCoverage;
$('coverageHide').onclick=()=>{
 $('coverageReport').hidden=true;
 $('coverageScan').textContent='展开术语覆盖报告';
};
function coverageFlags(t){
 const list=[];
 if(!t.lines)return '未命中';
 list.push('命中 '+t.lines+' 行 / '+t.count+' 次');
 if(t.issues)list.push((t.ok?'部分采用，':'')+'疑似漏用 '+t.issues+' 行');
 if(t.ambiguous)list.push('歧义 '+t.ambiguous+' 行');
 if(t.variant)list.push('变体 '+t.variant+' 行');
 if(t.gaps)list.push('待补译 '+t.gaps+' 行');
 return list.join(' · ');
}
function renderTermCoverage(){
 if(!coverageData)return;
 const filter=$('coverageFilter').value,q=$('coverageQuery').value.trim().toLowerCase();
 const items=coverageData.filter(t=>{
  if(q&&!termKey(t).toLowerCase().includes(q))return false;
  if(filter==='unused')return !t.lines;
  if(filter==='mixed')return t.ok&&t.issues;
  return filter==='all'||t[filter]>0;
 });
 const size=10;
 coverageIndex=Math.max(0,Math.min(coverageIndex,Math.ceil(items.length/size)-1));
 const start=coverageIndex*size;
 $('coveragePage').textContent=items.length?(start+1)+'–'+Math.min(start+size,items.length)+' / '+items.length:'没有符合条件的词条';
 $('coveragePrev').disabled=!start;$('coverageNext').disabled=start+size>=items.length;
 $('coverageRows').replaceChildren(...items.slice(start,start+size).map(t=>{
  const row=document.createElement('div'),name=document.createElement('strong'),flags=document.createElement('span');
  name.textContent=t.source+' → '+t.target;flags.textContent=coverageFlags(t);
  if(t.issues||t.ambiguous)flags.className='warn';
  row.append(name,flags);
  if(t.example){const sample=document.createElement('small');sample.textContent=t.example;row.append(sample)}
  return row;
 }));
}
$('coverageQuery').oninput=$('coverageFilter').onchange=()=>{coverageIndex=0;renderTermCoverage()};
$('coveragePrev').onclick=()=>{coverageIndex--;renderTermCoverage()};
$('coverageNext').onclick=()=>{coverageIndex++;renderTermCoverage()};
$('coverageExport').onclick=()=>{
 if(!coverageData)return;
 const safe=v=>String(v).replace(/[\r\n\t\u2028\u2029]/g,' ').replace(/^(\s*[=+@\-\uFF1D\uFF0B\uFF0D\uFF20])/,"'$1");
 const lines=['原文\t译名\t命中行\t出现次数\t变体行\t歧义行\t采用行\t疑似漏用行\t待补译行\t例句'];
 for(const t of coverageData)lines.push([t.source,t.target,t.lines,t.count,t.variant,t.ambiguous,t.ok,t.issues,t.gaps,t.example].map(safe).join('\t'));
 save('术语覆盖报告_'+job.id+'.tsv','\uFEFF'+lines.join('\r\n')+'\r\n','text/tab-separated-values;charset=utf-8');
};

function mergeCoverage(bySource,stats){
 for(const row of stats){
  const prev=bySource.get(row.source);
  if(!prev){bySource.set(row.source,row);continue}
  for(const k of ['lines','count','variant','ambiguous','ok','issues','gaps'])prev[k]+=row[k];
  if(row.priority>prev.priority){prev.priority=row.priority;prev.example=row.example}
 }
}
async function savedTermCoverage(s,slot,terms,active){
 const index=slot.index,key=[s.book.id,index];
 const [draft,blob]=await Promise.all([volumeGet('drafts',key),volumeGet('originals',key)]);
 if(!active())return;
 if(!draft?.result?.masked||!blob||draft.state.id!==slot.id)throw Error('第 '+index+' 卷快照缺失或不匹配，请重新打开核对。');
 return reviewWorker({coverage:{index,blob,state:draft.state},terms,base:{masked:draft.result.masked}});
}
function scanCoverage(){
 if(coverageData&&$('coverageReport').hidden){
  $('coverageReport').hidden=false;$('coverageScan').textContent='重新检查术语';return;
 }
 return reviewWork('正在本机检查术语覆盖情况…',async active=>{
  clearTermCoverage();
  const s=volumeSession,terms=cleanProjectTerms(job,agreedTerms());
  const slots=s&&$('coverageAll').checked?s.book.slots.filter(v=>v.saved&&v.index!==s.index):[];
  const bySource=new Map(),total=slots.length+1;
  let rows=0,done=0;
  function collect(data){
   rows+=data.rows;
   mergeCoverage(bySource,data.stats);
   $('reviewProgress').value=100*(++done)/total;
  }
  const current=await makeReviewPlan('full',terms,2,{index:s?.index||0});
  if(!active())return;
  collect(current);
  // Keep at most one extra draft in memory. Never open the saved task
  // folders or switch the active book just to collect statistics.
  for(const slot of slots){
   $('reviewMsg').textContent='正在检查第 '+slot.index+' 卷的快照，已完成 '+done+' / '+total+' 卷…';
   const data=await savedTermCoverage(s,slot,terms,active);
   if(!active())return;
   collect(data);
  }
  coverageData=[...bySource.values()].sort((a,b)=>b.issues-a.issues||b.ambiguous-a.ambiguous||b.lines-a.lines);
  const hit=coverageData.filter(t=>t.lines).length,count=k=>coverageData.filter(t=>t[k]>0).length;
  const scope=s?'第 '+s.index+' 卷初译'+(slots.length?'及其他 '+slots.length+' 卷已保存译文':''):'当前初译';
  $('coverageSummary').textContent=scope+' · '+rows.toLocaleString()+' 行｜命中 '+hit+' / '+coverageData.length+' 条 · 未命中 '+(coverageData.length-hit)+' 条 · 疑似漏用 '+count('issues')+' 条 · 歧义 '+count('ambiguous')+' 条';
  $('coverageReport').hidden=false;$('coverageScan').textContent='重新检查术语';
  renderTermCoverage();
  $('reviewMsg').textContent='已完成术语检查，未修改译文或校审任务。';
 });
}
$('coverageScan').onclick=scanCoverage;
