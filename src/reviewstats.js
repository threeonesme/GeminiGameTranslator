// Use the same conservative check for JSON hints and the local coverage report.
// A missing spelling is a question for a reviewer, never a replacement rule.
function checkReviewNames(matches,target){
 if(!matches.length)return [];
 const key=s=>s.normalize('NFKC').replace(/⟦N\d+⟧/g,'').replace(/⟦P\d+⟧/g,'\0')
  .replace(/(\p{sc=Han}) +(?=\p{sc=Han})/gu,'$1').toLowerCase();
 const groups=new Map();
 for(const m of matches){
  if(m.kind==='ambiguous')continue;
  const name=key(m.term.target);
  if(!groups.has(name))groups.set(name,{name,expected:0,actual:0});
  groups.get(name).expected+=m.count;
 }
 // One occurrence of a long name must not also satisfy a separate short name.
 const text=target===null?'':key(target);
 const used=groups.size>1?new Uint8Array(text.length):null;
 for(const g of [...groups.values()].sort((a,b)=>b.name.length-a.name.length)){
  if(!g.name||g.name.includes('\0'))continue;
  let at=0;
  while((at=text.indexOf(g.name,at))>=0){
   const end=at+g.name.length;
   if(used&&used.subarray(at,end).includes(1)){at++;continue}
   used?.fill(1,at,end);g.actual++;at=end;
  }
 }
 return matches.map(m=>{
  const g=m.kind==='ambiguous'?null:groups.get(key(m.term.target));
  return {...m,expected:g?.expected||0,actual:g?.actual||0,missing:g&&target!==null?Math.max(0,g.expected-g.actual):0};
 });
}

// Reconstruct a saved volume from its own immutable source and settings.
// Only aggregates and short, already masked snippets leave this worker.
async function scanReviewTerms({coverage,job,base,terms}){
 const {blob,state,index}=coverage;
 if(blob){
  const d=unpack(await blob.arrayBuffer());
  job=kvPlan(d,state.name,state.lines,state.chars,state.context,state.template,{
   ...state,ref:new Map(state.prior||[]),roles:new Map(state.roles||[]),
   overrides:new Map(state.overrides||[]),credits:new Map(state.credits||[])
  });
  if(job.id!==state.id)throw Error('第 '+index+' 卷的原文与快照不一致，请重新打开核对。');
 }
 const list=reviewTerms(cleanProjectTerms(job,terms));
 const find=createReviewMatcher(list),stats=new Map();
 for(const term of list)stats.set(term,{source:term.source,target:term.target,lines:0,count:0,variant:0,ambiguous:0,ok:0,issues:0,gaps:0,example:'',priority:0});
 let rows=0;
 for(const r of job.rows){
  if(r.localOnly||hasAddress(r.masked))continue;
  rows++;
  const hits=find(reviewMatchText(r.masked,r));
  if(!hits.length)continue;
  const value=base.masked?.get(r.n);
  const target=value&&!hasAddress(value)?value:null;
  for(const m of checkReviewNames(hits,reviewMatchText(target,r))){
   const t=stats.get(m.term);
   t.lines++;t.count+=m.count;
   if(m.kind==='variant')t.variant++;
   if(m.kind==='ambiguous')t.ambiguous++;
   else if(target===null)t.gaps++;
   else if(m.missing)t.issues++;
   else t.ok++;
   const priority=m.missing?5:m.kind==='ambiguous'?4:target===null?3:m.kind==='variant'?2:1;
   if(priority<=t.priority)continue;
   t.priority=priority;
   const pos=Math.max(0,m.start-14);
   const src=(pos?'…':'')+r.masked.slice(pos,pos+60)+(r.masked.length>pos+60?'…':'');
   const dst=target===null?'待补译':target.slice(0,60)+(target.length>60?'…':'');
   t.example=(index?'第 '+index+' 卷 ':'')+r.tag+' '+src+' → '+dst;
  }
 }
 return {rows,stats:[...stats.values()]};
}
