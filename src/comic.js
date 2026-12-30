// Comic OCR exports contain an immutable image header, a source (possibly
// multiline), then a target field. Keep offsets into d.text, never reserialize.
const comicHeader=/^[ \t\u3000]*\[(\d+)-(\d+)-([0-9a-f]+)\][ \t\u3000]+\S.*\.(?:png|jpe?g|webp|bmp|tiff?|gif|avif|jfif|heic|jxl)[ \t\u3000]*$/i;
const comicPrefix=/^[ \t\u3000]*\[\d+-\d+-/;
const comicLabel=/^[ \t\u3000]*(原文|译文|譯文)[ \t\u3000]*[：:]/;
const comicSlots=new RegExp(kvPlaceholder.source+'|[□♡♥♂♀]+','gu');
const comicGuide='漫画文字。一个编号对应一个完整文本框，可能是对话、旁白或拟声词。先通读上下文，再用简短自然的简体中文表达原意、语气和称呼。相邻框不一定是同一个人说话。不要拆框、合框、调换台词或添加人物名。⟦N数字⟧ 表示框内换行，⟦P数字⟧ 可能是特殊符号或无法辨认的字。照抄全部标记并保持顺序，断行两侧意思要完整，不猜测缺字。每框只输出一行带编号的译文，不加字段名、页码或说明。';
function looksLikeComic(text){
 if(!/^[ \t\u3000]*\[\d+-\d+-/m.test(text))return false;
 return new RegExp(comicHeader.source,'im').test(text)||
  (/^[ \t\u3000]*原文[ \t\u3000]*[：:]/m.test(text)&&/^[ \t\u3000]*(?:译文|譯文)[ \t\u3000]*[：:]/m.test(text));
}
function readComic(text){
 const records=[],ids=new Set(),pages=new Set();
 let rec=null;
 const fail=(pos,reason)=>{
  const line=list(text.slice(0,pos)).length;
  throw Error('漫画 TXT 第 '+line+' 行'+(rec?'（'+rec.pos+'）':'')+'，'+reason+'。请核对提取文件。');
 };
 function close(){
  if(!rec)return;
  if(rec.from==null)fail(rec.header,'缺少原文字段');
  if(rec.at==null)fail(rec.header,'缺少译文字段');
  // A label on its own line does not require a blank first line in the target.
  rec.key=text.slice(rec.from,rec.sourceEnd).replace(/^\s*[\r\n]/,'');
  rec.base=text.slice(rec.at,rec.targetEnd);
  records.push(rec);
 }
 // Whitespace-only lines are still in the original buffer. The last content
 // line determines the end of each value, irrespective of separator count.
 for(const m of text.matchAll(/[^\r\n]+/g)){
  const line=m[0],start=m.index,end=start+line.length;
  if(!line.trim())continue;
  const h=line.match(comicHeader);
  if(h){
   close();
   const pos=h[1]+'-'+h[2],id=pos+'-'+h[3].toLowerCase();
   rec={pos,page:h[1],header:start};
   if(ids.has(id))fail(start,'文本框编号重复');
   ids.add(id);pages.add(h[1]);
   if(records.length%256===0)workProgress(10+36*start/text.length,'识别漫画页与文本框',records.length,undefined,'框');
   continue;
  }
  if(!rec||comicPrefix.test(line))fail(start,'无法识别文本框编号或图片文件名');
  const label=line.match(comicLabel);
  if(label?.[1]==='原文'){
   if(rec.from!=null)fail(start,'原文字段重复或前面缺少文本框编号');
   rec.from=start+label[0].length;rec.sourceEnd=end;
  }else if(label){
   if(rec.from==null)fail(start,'译文前缺少原文字段');
   if(rec.at!=null)fail(start,'译文字段重复');
   rec.at=start+label[0].length;
   while(rec.at<end&&/[ \t\u3000]/.test(text[rec.at]))rec.at++;
   rec.targetEnd=end;
  }else if(rec.at!=null)rec.targetEnd=end;
  else if(rec.from!=null)rec.sourceEnd=end;
  else fail(start,'编号后应为原文字段');
 }
 close();
 if(!records.length)fail(0,'未找到完整的文本框');
 return {records,pages:pages.size};
}
function comicPlan(d,name,maxLines,maxChars,context,template,options){
 const {records,pages}=readComic(d.text);
 const id=makeId('ComicTXT1\0'+d.text),rows=[],blocks=[];
 let reused=0,unclear=0;
 for(const [index,rec] of records.entries()){
  if(index%256===0)workProgress(46+23*index/records.length,'筛选已有译文，保护框内换行',index,records.length,'框');
  if(rec.base.trim()){reused++;continue}
  const line=rec.key;
  if(!line.trim())continue;
  if(/[⟦⟧]/.test(line))throw Error('漫画文本框 '+rec.pos+' 含预留符号 ⟦ ⟧，请先核对。');
  let mid=line.trim(),left=line.slice(0,line.length-line.trimStart().length),right=line.slice(line.trimEnd().length);
  const q=quotes[mid[0]];
  if(q&&mid.length>2&&mid.endsWith(q)&&!mid.slice(1,-1).includes(q)){
   left+=mid[0];right=mid.at(-1)+right;mid=mid.slice(1,-1);
  }
  const slots=[];
  const masked=mid.replace(comicSlots,s=>{
   slots.push(s);return (/^[\r\n]/.test(s)?'⟦N':'⟦P')+slots.length+'⟧';
  });
  if(!/\p{L}/u.test(masked.replace(mark,'')))continue;
  if(line.includes('□'))unclear++;
  const n=rows.length+1,tag='['+id+'-'+z(n,5)+']';
  checkPlanSize(n,0);
  rec.n=n;
  rows.push({i:2*index,n,tag,line,left,right,slots,masked,send:tag+' '+masked,pos:rec.pos,page:rec.page});
 }
 workProgress(70,'检查漫画正文中的署名和网址');
 const credits=detectCredits(records.map(rec=>rec.key));
 // Prefer an entire page in a part. Only split an oversized page between
 // bubbles. Even an oversized individual bubble is atomic.
 let group=[],chars=0;
 const flush=()=>{if(group.length)blocks.push(group);group=[];chars=0};
 const length=(r,local)=>String(local).length+1+r.send.length+2;
 for(let a=0;a<rows.length;){
  let b=a,cost=0;
  while(b<rows.length&&rows[b].page===rows[a].page){
   cost+=length(rows[b],group.length+b-a+1);b++;
  }
  if(group.length+b-a>maxLines||chars+cost>maxChars)flush();
  for(;a<b;a++){
   const r=rows[a];
   if(a%256===0)workProgress(75+11*a/rows.length,'按页切分漫画',a,rows.length,'框');
   if(group.length>=maxLines||chars+length(r,group.length+1)>maxChars)flush();
   r.part=blocks.length+1;r.local=group.length+1;
   group.push(r);chars+=length(r,r.local);
  }
 }
 flush();
 checkPlanSize(rows.length,blocks.length);
 return creditLayout({d,name,id,comic:true,records,pages,reused,unclear,rows,blocks,parts:[],maxLines,maxChars,context,template},credits,options);
}
function comicPageGuide(group){
 const spans=[];
 for(const row of group){
  const span=spans.at(-1);
  if(span&&span.page===row.page&&span.end+1===row.local)span.end=row.local;
  else spans.push({page:row.page,start:row.local,end:row.local});
 }
 return '本份同页分组（按行首序号，仅供参考，不输出）　'+spans.map(s=>s.start===s.end?s.start:s.start+'–'+s.end).join(' / ');
}
function invalidComicValue(value,reply,source){
 if(comicLabel.test(reply)||comicPrefix.test(reply)||/[\u2028\u2029]/.test(value))return true;
 const original=list(source);
 return list(value).some((line,i)=>comicPrefix.test(line)||comicLabel.test(line)||(!line.trim()&&original[i]?.trim()));
}
function comicBuild(job,found){
 const text=job.d.text,out=[];
 let prev=0;
 for(const r of job.rows){
  if(r.localOnly||!found.has(r.n))continue;
  const rec=job.records[r.i/2];
  out.push(text.slice(prev,rec.at),found.get(r.n));
  prev=rec.at;
 }
 out.push(text.slice(prev));
 return out.join('');
}
