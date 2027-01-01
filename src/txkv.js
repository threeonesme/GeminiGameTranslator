// Read top-level JSON string pairs in their actual file order, retaining the
// source spans so JSON escaping, numeric keys and unedited values stay intact.
const hasCJK=/[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}々]/u;
const kvPlaceholder=/\r\n[ \t\u3000]*|[\n\r][ \t\u3000]*|\\[A-Za-z]+\[[^\]\r\n]*\]|\\[A-Za-z.!^|><$\\{}]|<\/?[A-Za-z][^<>\n\r]*>|\{\{[^{}\r\n]*\}\}|\{[^{}\r\n]+\}|%[a-zA-Z_]\w*%|%\d+\$[a-zA-Z]|%(?:[+.#0-9-]*[a-zA-Z%]|\d+)|\t+|[ \u3000]{2,}/gu;
function readKV(d){
 workProgress(8,'检查 JSON 格式');
 const t=d.text;
 let value;
 try{value=JSON.parse(t)}catch{throw Error('JSON 语法有误。请使用原始的 MTool 导出文件。')}
 if(!value||Array.isArray(value)||typeof value!=='object'||Object.values(value).some(v=>typeof v!=='string'))
  throw Error('仅支持 MTool 单层 JSON，每一项都应为“原文字符串 → 译文字符串”。不能导入数组、嵌套对象或非字符串值。');
 const records=[],keys=new Set();
 let pos=t.indexOf('{')+1;
 const skip=()=>{while(pos<t.length&&/\s/.test(t[pos]))pos++};
 const str=()=>{
  skip();
  const start=pos++;
  if(t[start]!=='"')throw Error('读取字符串失败，请检查 JSON 格式。');
  // JSON.parse validated the syntax already. Avoid regexp backtracking
  // on multi-megabyte values or strings with many escaped quotes.
  while(pos<t.length){
   const ch=t[pos++];
   if(ch==='\\')pos++;
   else if(ch==='"')return JSON.parse(t.slice(start,pos));
  }
  throw Error('读取字符串失败，请检查 JSON 格式。');
 };
 skip();
 while(t[pos]!=='}'){
  if(records.length%256===0)workProgress(12+15*pos/t.length,'读取原文条目',records.length);
  const ks=pos,key=str(),raw=t.slice(ks,pos);
  if(keys.has(key))throw Error('第 '+(records.length+1)+' 项的键重复。请先修复，避免覆盖其他条目。');
  keys.add(key);skip();if(t[pos++]!==':')throw Error('缺少分隔符。');skip();
  const start=pos,old=str();
  records.push({key,old,start,end:pos,raw,index:records.length});
  skip();if(t[pos]!==',')break;pos++;skip();
 }
 if(!records.length)throw Error('这份 JSON 没有键值条目。');
 return records;
}
function kvProtected(s){
 return !s.trim()||/^(?:EV|MAP|EVENT|SE|BGM|BGS|ME|SFX)[_\s-]*\d+$/i.test(s)||
  /^(?:[.#$]?(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|[-+\d.:,/%\s]+)$/.test(s)||
  /^(?:https?:\/\/|www\.|(?:[a-zA-Z]:)?[\\/]{2}|BGS(?:[ _]|並行)|[a-zA-Z_][a-zA-Z0-9]*_\w+$)/i.test(s)||
  /\.(?:js|rpy|exe|woff2?|ttf|txt|md|csv|json|png|jpg|jpeg|webp|ogg|m4a|wav|mp[34]|rpgmvp)(?:$|[ \t\r\n])/i.test(s)||
  /(?:\$\s*(?:node|cmd|npm)\b|\b(?:function|void|var|const)\s+[a-zA-Z_$]|^(?:uniform|varying|precision)\s|=>|[;{}]\s*$\s*[\r\n])/im.test(s);
}
function kvRow(rec,scope){
 const text=rec.key;
 const managed=scope==='ai'||scope==='safe'||scope==='smart';
 let mid=text.trim(),left=text.slice(0,text.length-text.trimStart().length),right=text.slice(text.trimEnd().length);
 if(!managed&&kvProtected(mid))return;
 const pre=mid.match(/^[A-Za-z_][A-Za-z0-9_]{0,25}[:：][ \t]*/);
 if(pre&&(!managed||hasCJK.test(mid.slice(pre[0].length)))){left+=pre[0];mid=mid.slice(pre[0].length)}
 const end=mid.match(/[:：][Bb]?\d+[Ff]$/);
 if(end){right=end[0]+right;mid=mid.slice(0,-end[0].length)}
 const q=quotes[mid[0]];
 if(q&&mid.length>2&&mid.endsWith(q)&&!mid.slice(1,-1).includes(q)){
  left+=mid[0];right=mid.at(-1)+right;mid=mid.slice(1,-1);
 }
 if(/[⟦⟧]/.test(mid))throw Error('第 '+(rec.index+1)+' 项含预留符号 ⟦ ⟧，请先核对。');
 const slots=[];
 const masked=mid.replace(managed&&hasCJK.test(mid)?gameSlots:kvPlaceholder,s=>{
   slots.push(s);return (managed&&/^[\r\n]/.test(s)?'⟦N':'⟦P')+slots.length+'⟧';
 });
 const readable=masked.replace(mark,'');
 if(managed?!readable.trim():!hasCJK.test(readable)&&!(scope==='wide'&&/^[\p{L}][\p{L} \u3000'’&！!?,.？〜…-]*$/u.test(readable)))return;
 return {line:text,i:2*rec.index,left,right,slots,masked};
}
const gameSlots=new RegExp(kvPlaceholder.source+'|'+'(?<![a-zA-Z0-9_])(?:[Vv][0-9]+(?:\\.[0-9]+){1,4}|[A-Za-z][a-zA-Z_]{1,26}[0-9]+)(?![a-zA-Z0-9_])','gu');
// A game exporter can number variables in the value while keeping the key
// untouched. Count these independently of tabs, line breaks and other slots.
function gameValuePattern(text){
 let count=0;
 const value=text.replace(/\{[a-zA-Z_][a-zA-Z0-9_.]*\}/g,()=>'[[MGRPH_'+(++count)+']]');
 return {value,count};
}
function kvPlan(d,name,maxLines,maxChars,context,template,options){
 const records=readKV(d),ref=options.ref||new Map();
 workProgress(27,'识别版权、网址与变量',records.length,records.length);
 const credits=detectCredits(records.map(r=>r.key));
 const scope=options.scope,smart=scope==='smart',managed=scope==='ai'||scope==='safe'||smart;
 let reused=0,hits=0,protectedCount=0,eligible=0,aliasRows=0,aliasSlots=0;
 const aliases=options.aliases!==false;
 const rows=[],blocks=[];
 for(const rec of records){
  if(rec.index%512===0)workProgress(31+44*rec.index/records.length,'筛选并保护原文',rec.index,records.length);
  const key=rec.key;
  rec.referenced=ref.has(key);if(rec.referenced)hits++;
  const existing=rec.referenced?ref.get(key):rec.old;
  rec.base=(existing.trim()&&existing!==key)?existing:rec.old;
  if(aliases&&rec.old.includes('[[MGRPH_1]]')&&!key.includes('[[MGRPH_')){
   const pattern=gameValuePattern(key);
   if(pattern.count&&pattern.value===rec.old){
    rec.aliasCount=pattern.count;
    aliasRows++;aliasSlots+=pattern.count;
   }
  }
  rec.filled=!!rec.base.trim()&&rec.base!==key&&!(rec.aliasCount&&rec.base===rec.old);
  if(rec.filled)reused++;
  aiPlanMeta(rec,records,scope);
  if(smart)smartDecision(rec,records,options);
  // An old plan must keep its exact row layout. A fresh project can also
  // recover prose the old prefix filter would have discarded after a URL.
  const hit=credits[rec.index];
  const prose=!options.originalLayout&&hit?.kind==='mixed'&&!rec.role?.asset&&!rec.role?.code&&
    hasCJK.test(unlinkedText(key,hit.spans))&&!/[⟦⟧]/.test(key)&&
    (!rec.reason||['文件名、路径或链接','资源或代码','保留前缀','文件后缀','非日文或程序参数'].includes(rec.reason));
  if(prose){rec.reason='';rec.kind='含链接的正文'}
  if(options.onlyRef&&!rec.referenced){rec.reason='旧译范围外';rec.locked=true;rec.look=0;continue}
  rec.manual=smart&&options.overrides?.get(rec.index);
  if(rec.manual==='original'){rec.base=rec.key;rec.reason='手动还原原文';rec.inTable=true;continue}
  if(rec.manual==='keep'){rec.reason='手动保护';continue}
  if(rec.manual==='send'&&rec.canSend){rec.reason='';rec.kind='手动送译'}
  else if(!options.redo&&(rec.filled||(options.trust&&rec.referenced&&existing.trim()))){
   rec.reason='沿用已有译值';rec.inTable=true;continue;
  }
  if(managed&&rec.reason){protectedCount++;continue}
  const row=kvRow(rec,prose?'smart':scope);
  if(!row){rec.reason=rec.reason||(managed?'只有保护标记':'旧版规则保留');protectedCount++;continue}
  if(rec.aliasCount)row.aliasCount=rec.aliasCount;
  checkPlanSize(rows.length+1,0);
  eligible++;
  rec.reason='';rec.inTable=true;
  row.n=rows.length+1;rec.n=row.n;rows.push(row);
 }
 if(ref.size&&hits!==ref.size)throw Error('旧译中有 '+(ref.size-hits)+' 个键不属于原文。请核对所选游戏与版本，未导入不匹配的内容。');
 workProgress(75,'生成任务编号',records.length,records.length);
 const signature=managed?['MTool2',records.map(r=>r.key),rows.map(r=>[r.i,r.masked])]:['MTool',records.map(r=>r.key),rows.map(r=>r.i)];
 if(aliasRows)signature.push('MGRPH',records.filter(r=>r.aliasCount).map(r=>r.index));
 const id=makeId(JSON.stringify(signature));
 let group=[],chars=0;
 for(const r of rows){
  if((r.n-1)%256===0)workProgress(79+7*(r.n-1)/rows.length,'按行数和字符数切分',r.n-1,rows.length);
  r.tag='['+id+'-'+z(r.n,5)+']';r.send=r.tag+' '+r.masked;
  if(group.length&&(group.length>=maxLines||chars+r.send.length+1>maxChars)){blocks.push(group);group=[];chars=0}
  r.part=blocks.length+1;r.local=group.length+1;
  group.push(r);chars+=r.send.length+1;
 }
 if(group.length)blocks.push(group);
 checkPlanSize(rows.length,blocks.length);
 const accepted=records.filter(r=>r.accepted).length,table=records.filter(r=>r.inTable).length;
 return creditLayout({d,name,id,kv:true,scope,smart,managed,accepted,table,records,parts:[],rows,blocks,maxLines,maxChars,context,template,reused,hits,protectedCount,eligible,aliases,aliasRows,aliasSlots},credits,options);
}
function kvBuild(j,found=new Map(),mode='all'){
 const t=j.d.text,items=[],values=[];
 let prev=0;
 for(const r of j.records){
  const value=found.has(r.n)?found.get(r.n):r.base;
  if(mode==='all'){
   items.push(t.slice(prev,r.start),value===r.old?t.slice(r.start,r.end):JSON.stringify(value));prev=r.end;
  }else if(mode==='aiTable'?r.inTable:mode==='keys'?r.referenced:(r.filled||r.referenced||found.has(r.n))){
   items.push('    '+(mode==='aiTable'?JSON.stringify(r.key):r.raw)+': '+JSON.stringify(mode==='aiTable'&&!value.trim()?r.key:value));
  }else continue;
  values.push([r.key,mode==='aiTable'&&!value.trim()?r.key:value]);
 }
 if(mode==='all')items.push(t.slice(prev));
 const sep=mode==='aiTable'||t.includes('\r\n')?'\r\n':'\n';
 const output=mode==='all'?items.join(''):!items.length?'{}':'{'+sep+items.join(','+sep)+sep+'}';
 const obj=JSON.parse(output);
 if(values.length!==Object.keys(obj).length||values.some(([key,v])=>!Object.hasOwn(obj,key)||obj[key]!==v))
  throw Error('导出复核未通过，未写出 JSON。');
 return output;
}
function kvDownload(mode,initial=false){
 try{
  const data=kvBuild(job,initial?new Map():result.found,mode);
  const label=mode==='aiTable'?'_AiNiee':mode==='keys'?'_旧译范围':mode==='patch'?'_译项':initial?'_合并底稿':'_简中';
  save(job.name.replace(/\.json$/i,'')+label+(!initial&&reviewed()?'_校审':'')+'.json',mode==='aiTable'?enc.encode(data):repack(job.d,data),'application/json');
 }catch(e){$('alerts').textContent=e.message}
}
