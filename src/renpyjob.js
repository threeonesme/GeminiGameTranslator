const renpyGuide='Ren’Py 游戏翻译。根据实际原文语言（包括英语或日语）译成简体中文。界面用语简洁，对白保留语气。相邻编号可能来自不同脚本。只返回正文，保留全部 ⟦P数字⟧ 和 ⟦N数字⟧ 标记及顺序，不还原变量、格式或转义，不添加引号外壳、角色名、方括号或脚本。';

// A localized string can intentionally use different spacing and punctuation.
// Flag changes to runtime controls for inspection, never overwrite the old text.
function renpyControls(key){
 return renpyMask({key}).slots.filter(s=>/^(?:\[|\{|%|\\[rn])/.test(s)).join('\0');
}

// Validate relative names both on selection and when reopening a saved project.
function renpyCheckPaths(root,paths){
 const hint='请选择 game/tl 下单一语言的翻译文件夹，例如 schinese。';
 if(!paths.length)throw Error('未找到 .rpy 翻译脚本。'+hint+'编译后的 .rpyc 不能直接翻译。');
 if(paths.length>10000)throw Error('每个项目最多包含 10,000 个 .rpy 文件。');
 if(!root||/^(?:game|tl)$/i.test(root))throw Error(hint);
 const seen=new Set();
 for(const path of paths){
  if(typeof path!=='string'||!path.startsWith(root+'/')||!/^.+\.rpy$/i.test(path)||enc.encode(path).length>65535)throw Error(hint);
  const segments=path.split('/');
  if(segments.slice(1,-1).some(p=>/^tl$/i.test(p)))throw Error(hint);
  if(segments.some(p=>!p||/[\\:*?"<>|\x00-\x1f]|[. ]$/.test(p)||/^(?:com[1-9]|lpt[1-9]|con|prn|aux|nul)(?:\.|$)/i.test(p)))throw Error('脚本路径含不安全的目录或文件名，无法打包。');
  const key=path.normalize('NFC').toLowerCase();
  if(seen.has(key))throw Error('有同路径的重名脚本，请检查文件名大小写。');
  seen.add(key);
 }
}

// Keep the source byte budget independent of JSON escaping. Layout stores
// lengths in UTF-16 code units, the same units used by slice and the parser.
async function renpyRead(files,root){
 renpyCheckPaths(root,files.map(f=>f.path));
 if(files.reduce((n,f)=>n+f.file.size,0)>projectLimits.source)throw Error('所选 .rpy 文件合计超过 64 MiB，请分目录导入。');
 const texts=[],layout=[];
 files.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
 for(const [i,{file,path}] of files.entries()){
  if(i%8===0)workProgress(2+21*i/files.length,'读取 Ren’Py 翻译脚本',i,files.length,'个');
  const bytes=await file.arrayBuffer();
  let d;
  try{d=unpack(bytes)}catch{}
  if(d?.mode!=='utf-8'||d.text.startsWith('\uFEFF'))throw Error(path+' 需要使用 UTF-8 编码，可带一个 BOM。');
  texts.push(d.text);layout.push([path,d.text.length,!!d.bom.length]);
 }
 return {text:texts.join(''),mode:'utf-8',bom:new Uint8Array(),layout};
}
function renpyPlan(d,name,maxLines,maxChars,context,template,options){
 const layout=d.layout,renpyRedo=!!options.renpyRedo;
 if(!Array.isArray(layout)||d.mode!=='utf-8')throw Error('Ren’Py 项目缺少目录信息，请重新选择原翻译文件夹。');
 renpyCheckPaths(name,layout.map(it=>it[0]));
 const records=[],skipped=[],oldWarnings=[],languages=new Set(),rows=[],blocks=[],detections=[];
 let offset=0,existing=0;
 for(const [file,[path,length,bom]] of layout.entries()){
  if(!Number.isSafeInteger(length)||length<0||typeof bom!=='boolean')throw Error('脚本目录记录无效。');
  workProgress(24+35*offset/Math.max(1,d.text.length),'识别 Ren’Py 对白和界面文字',file+1,layout.length,'个文件');
  const parsed=renpyParse(d.text.slice(offset,offset+length));
  offset+=length;
  for(const language of parsed.languages)languages.add(language);
  if(languages.size>1)throw Error('检测到多个翻译语言，请只选择 game/tl 下的一个语言文件夹。');
  for(const item of parsed.skipped)skipped.push({path,...item});
  if(!parsed.records.length&&!parsed.skipped.length)skipped.push({path,line:1,reason:'无可识别的翻译条目，整份原样保留'});
  for(const rec of parsed.records){
   rec.file=file;rec.pos=path+' · '+rec.line;
   rec.existing=!!rec.base.trim()&&rec.base!==rec.key;
   if(rec.existing){
    existing++;
    if(renpyControls(rec.key)!==renpyControls(rec.base))oldWarnings.push(rec.pos);
   }
   records.push(rec);
  }
  // A credit section in one file must never suppress text in the next.
  const hits=detectCredits(parsed.records.map(r=>r.key)),start=records.length-parsed.records.length;
  hits.forEach((hit,i)=>{if(hit)detections[start+i]=hit});
 }
 if(offset!==d.text.length)throw Error('脚本和目录记录不一致，请重新选择原翻译文件夹。');
 if(!records.length)throw Error('未识别到成对的原文与译文。请选择 game/tl 下含 translate 对白或 old/new 的语言文件夹。');
 const id=makeId('RenPy1\0'+JSON.stringify([layout,renpyRedo])+'\0'+d.text);
 let group=[],chars=0;
 for(const [index,rec] of records.entries()){
  if(index%512===0)workProgress(60+25*index/records.length,'筛选并切分 Ren’Py 译文',index,records.length);
  if(rec.existing&&!renpyRedo)continue;
  const {key:line,pos,file}=rec;
  if(/[⟦⟧]/.test(line)){skipped.push({path:layout[file][0],line:rec.line,reason:'原文含保留标记，已跳过'});continue}
  const {masked,slots}=renpyMask(rec);
  if(!/\p{L}/u.test(masked.replace(mark,'')))continue;
  const n=rows.length+1,tag='['+id+'-'+z(n,5)+']',send=tag+' '+masked;
  if(group.length&&(group.length>=maxLines||chars+send.length+1>maxChars)){blocks.push(group);group=[];chars=0}
  checkPlanSize(n,blocks.length+1);
  const row={i:index*2,n,pos,file,line,masked,slots,left:'',right:'',tag,send,part:blocks.length+1,local:group.length+1};
  rec.n=n;
  rows.push(row);group.push(row);chars+=send.length+1;
 }
 if(group.length)blocks.push(group);
 return creditLayout({d,id,name,renpy:true,renpyRedo,language:[...languages][0],existing,skipped,oldWarnings,records,rows,parts:[],blocks,maxLines,maxChars,context,template},detections,options);
}
function renpyExport(job,found){
 const files=[];
 let offset=0,index=0;
 for(const [file,[name,length,bom]] of job.d.layout.entries()){
  const source=job.d.text.slice(offset,offset+length),chunks=[],expected=[];
  offset+=length;
  let cursor=0;
  while(job.records[index]?.file===file){
   const rec=job.records[index++];
   if(!rec.n||rec.localOnly){expected.push(rec.base);continue}
   if(!found.has(rec.n)||source.slice(rec.start,rec.end)!==rec.base||rec.start<cursor)throw Error('缺少译文或原位置不匹配，请检查 '+rec.pos);
   const value=renpyEncode(rec,found.get(rec.n));
   chunks.push(source.slice(cursor,rec.start),value);cursor=rec.end;
   expected.push(value);
  }
  chunks.push(source.slice(cursor));
  const text=chunks.join('');
  if(cursor){
   const check=renpyParse(text).records;
   if(check.length!==expected.length||check.some((r,i)=>r.base!==expected[i]))throw Error(name+' 回填后无法按原顺序读回，已取消导出。');
  }
  files.push({name,data:(bom?'\uFEFF':'')+text});
 }
 return makeZip(files);
}
