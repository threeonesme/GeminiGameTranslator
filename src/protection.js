// Number and group the original rows first. Local-only rows must never be
// removed from that index: earlier releases have already handed those IDs out.
function cleanProjectTerms(j,terms=[]){
 return terms.filter(t=>![t.source,t.target,t.note].some(v=>v&&(hasAddress(v)||j.excludedTerms?.has(v.trim()))));
}
function rememberCreditNames(set,text){
 set.add(text.trim());
 for(const line of text.split(/[\r\n]+/)){
  const plain=unlinkedText(line,addressSpans(line)).replace(/[（(【\[〈<]\s*[）)】\]〉>]/gu,'').replace(/^[)）\s]+|[（(\s]+$/gu,'');
  const name=plain.replace(/^.{1,18}[：:]\s*/u,'').replace(/^(?:©|Ⓒ|\(c\)|copyright)\s*(?:\d{4}[-–\d]*)?\s*/iu,'').trim();
  for(const value of [plain,name,name.replace(/(?:様|さま|先生|氏)$/u,'').trim()])if(value)set.add(value);
 }
}
function sentCount(j){return j?.sendCount??j?.rows.length??0}
function receivedCount(j,res){return res?Math.max(0,res.found.size-(j?.localCount||0)):0}
function creditLayout(j,detections,options={}){
 const byIndex=new Map();
 for(const r of j.rows)if(detections[r.i/2])byIndex.set(r.i/2,r);
 j.creditHits=[];
 j.originalLayout=!!options.originalLayout;
 detections.forEach((hit,index)=>{
  if(!hit)return;
  const row=byIndex.get(index);
  const text=j.kv||j.comic||j.xunity||j.renpy?j.records[index].key:j.parts[2*index];
  const rest=unlinkedText(text,addressSpans(text));
  const canSend=!!row&&hit.kind!=='url'&&/[\p{L}]/u.test(rest.replace(kvPlaceholder,''));
  j.creditHits.push({...hit,index,n:row?.n,canSend});
  if(row)row.beforeCredit={left:row.left,right:row.right,masked:row.masked,slots:row.slots};
 });
 applyCreditChoices(j,new Map(options.credits||[]));
 return j;
}
function unlinkedText(text,spans){
 let last=0,plain='';
 for(const [a,b] of spans){plain+=text.slice(last,a);last=b}
 return plain+text.slice(last);
}
// Rebuild the opaque slots from source offsets. A URL can include sequences
// already marked as controls, numeric filenames or %-escapes by the old parser.
function protectFragments(r,spans){
 const original=r.beforeCredit,start=original.left.length,end=r.line.length-original.right.length;
 // Older JSON readers treated an initial "https:" as a game field prefix.
 // Bind it to its URL so moving the slot cannot separate scheme from host.
 const leading=spans.find(([a,b])=>a<start&&b>start);
 if(leading)r.left=r.line.slice(0,leading[0]);
 let pos=start,cursor=0,num=0;
 const events=[];
 for(const match of original.masked.matchAll(mark)){
  pos+=match.index-cursor;
  const token=original.slots[num++];
  events.push({a:pos,b:pos+token.length,old:match[0],kind:match[0][1]});
  pos+=token.length;cursor=match.index+match[0].length;
 }
 if(pos+original.masked.length-cursor!==end)return false;
 const spansWithSlots=events.concat(spans.map(([a,b])=>({a:Math.max(start,a),b:Math.min(end,b),kind:'P',link:true})).filter(x=>x.a<x.b));
 spansWithSlots.sort((x,y)=>x.a-y.a||y.b-x.b);
 const merged=[];
 for(const e of spansWithSlots){
  const last=merged.at(-1);
  if(last&&e.a<last.b){
   last.b=Math.max(last.b,e.b);last.link=true;last.kind='P';
  }else merged.push({...e});
 }
 const slots=[],migration=[];
 let masked='',last=start,eventIndex=0;
 for(const e of merged){
  const raw=r.line.slice(leading&&e.a===start?leading[0]:e.a,e.b);
  slots.push(raw);
  const next='⟦'+e.kind+slots.length+'⟧';
  masked+=r.line.slice(last,e.a)+next;
  let old='',p=e.a;
  while(eventIndex<events.length&&events[eventIndex].a<e.b){
   const v=events[eventIndex++];
   old+=r.line.slice(p,v.a)+v.old;p=v.b;
  }
  old+=r.line.slice(p,e.b);
  migration.push({old,next,link:e.link});
  last=e.b;
 }
 masked+=r.line.slice(last,end);
 if(hasAddress(masked)||!/\p{L}/u.test(masked.replace(mark,'')))return false;
 r.masked=masked;r.slots=slots;r.migration=migration;
 return true;
}
// Accept legacy replies only when the original URL is intact. No fuzzy
// replacement: altered, missing or added addresses must be checked again.
function normalizeCreditReply(r,text){
 if(!r.migration||!r.migration.some(m=>m.link&&m.old!==m.next&&text.includes(m.old)))return text;
 if(!hasAddress(text)&&(text.match(mark)||[]).join()===(r.masked.match(mark)||[]).join())return text;
 const raw=s=>addressSpans(s).map(([a,b])=>s.slice(a,b));
 if(JSON.stringify(raw(text))!==JSON.stringify(raw(r.beforeCredit.masked)))return text;
 let pos=0,out='';
 for(const {old,next} of r.migration){
  const at=text.indexOf(old,pos);
  if(at<0)return text;
  out+=text.slice(pos,at)+next;pos=at+old.length;
 }
 return out+text.slice(pos);
}
function applyCreditChoices(j,choices){
 j.credits=choices;j.excludedTerms=new Set();j.localCount=0;j.mixedCount=0;
 for(const hit of j.creditHits){
  const r=hit.n?j.rows[hit.n-1]:null;
  const rec=j.kv||j.comic||j.xunity||j.renpy?j.records[hit.index]:null;
  const text=rec?rec.key:j.parts[2*hit.index];
  const action=choices.get(hit.index);
  const spans=action==='body'&&hit.canSend?addressSpans(text):hit.spans;
  let keep=action==='keep'||(hit.kind!=='mixed'&&!(action==='body'&&hit.canSend));
  if(r){
   Object.assign(r,r.beforeCredit);r.migration=null;
   if(!keep&&spans.length)keep=!protectFragments(r,spans);
   if(!keep&&hasAddress(r.masked))keep=true;
   if(keep){r.masked='';r.migration=null;j.localCount++}
   else if(spans.length)j.mixedCount++;
   r.localOnly=keep;r.send=keep?'':r.tag+' '+r.masked;
  }
  hit.localOnly=keep||!r;
  if(rec){rec.credit=hit.reason;rec.localOnly=hit.localOnly}
  if(hit.localOnly)rememberCreditNames(j.excludedTerms,text);
  else for(const [a,b] of spans)rememberCreditNames(j.excludedTerms,text.slice(a,b));
 }
 j.sendCount=j.rows.length-j.localCount;
 j.sendBlocks=j.blocks.filter(block=>block.some(r=>!r.localOnly)).length;
}
function taskManifestLine(part,group){
 const ids=group.at(-1).n-group[0].n+1===group.length?group[0].tag+' — '+group.at(-1).tag:group.map(r=>r.tag).join(' ');
 return 'part_'+z(part,4)+'.txt    '+group.length+' 行    '+ids;
}
