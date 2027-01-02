// The workbench owns the parent and its manifest. Gemini sees one independent
// child at a time, with the original part names, row IDs and a private TSV.
function parallelCount(value){
 const n=Number(value);
 if(!Number.isInteger(n)||n<1||n>15)throw Error('并行数量请填 1 到 15 之间的整数。');
 return n;
}
function splitParallelFiles(inputs,count){
 if(!inputs.length)throw Error('没有需要分配的分片。');
 // Keep adjacent dialogue together and avoid stranding the last group. The
 // nearest cumulative character count balances long and short parts.
 const n=Math.min(parallelCount(count),inputs.length),groups=[];
 let rest=inputs.reduce((sum,f)=>sum+f.data.length,0),cursor=0;
 for(let g=0;g<n;g++){
  const size=rest/(n-g),limit=inputs.length-(n-g-1);
  let used=0;
  const files=[];
  while(cursor<limit){
   const f=inputs[cursor];
   if(files.length&&g<n-1&&used+f.data.length/2>size)break;
   files.push(f.name.slice(6));used+=f.data.length;cursor++;
  }
  rest-=used;
  groups.push({name:'任务'+z(g+1,2),files});
 }
 return groups;
}
function verifyParallelFiles(info,expected,id){
 if(info.id!==id||!Array.isArray(info.groups)||!info.groups.length||info.groups.length>15)throw Error('并行任务编号或数量不匹配。请核对原项目和所选目录。');
 let pos=0;
 const regex=info.kind==='review'?/^review_\d{4,}\.json$/:/^part_\d{4,}\.txt$/;
 for(const [i,g] of info.groups.entries()){
  if(g?.name!=='任务'+z(i+1,2)||!Array.isArray(g.files)||!g.files.length)throw Error('并行任务子目录清单无效。');
  for(const file of g.files){
   if(!regex.test(file)||file!==expected[pos++]||pos>1&&Number(file.match(/\d+/)[0])<=Number(expected[pos-2].match(/\d+/)[0]))
    throw Error('并行分片清单有缺失、重复或顺序错误。请核对原项目。');
  }
 }
 if(pos!==expected.length)throw Error('并行任务没有覆盖全部指定分片，请检查项目设置。');
}
async function readParallelInfo(dir,kind){
 let handle;
 try{handle=await dir.getFileHandle('parallel.json')}
 catch(e){
  if(e.name!=='NotFoundError')throw e;
  // A worker folder also has TASK.txt, input and output. Do not silently
  // attach it as a serial run and lose the rest of its manifest.
  if(/^任务\d{2}$/.test(dir.name)){
   const task=await (await dir.getFileHandle('TASK.txt')).getFile();
   if(/^任务\d{2} · 只处理本目录清单/m.test(await task.slice(0,512).text()))
    throw Error('这是并行子任务。请返回上一级，选择包含 parallel.json 的并行总目录。');
  }
  return null;
 }
 const file=await handle.getFile();
 if(file.size>projectLimits.manifest)throw Error('并行清单过大。');
 const info=JSON.parse(await file.text());
 if(info?.version!==1||info.kind!==kind||!/^[A-F0-9]{8}(?:[A-F0-9]{8})?$/.test(info.id)||!Array.isArray(info.groups))throw Error('请选对应类型的并行任务总目录。');
 verifyParallelFiles(info,info.groups.flatMap(g=>g.files),info.id);
 return info;
}
function parallelTaskTexts(task,info,inputs){
 const review=info.kind==='review',lines=list(task);
 const start=lines.lastIndexOf(review?'分片清单':'文件清单');
 const manifest=lines.slice(start+1).filter(s=>s.trim());
 if(start<0||manifest.length!==inputs.length)throw Error('任务清单与输入文件数量不符。');
 let from=0;
 return info.groups.map(group=>{
  const first=inputs[from],subset=manifest.slice(from,from+group.files.length);
  from+=group.files.length;
  let rows=0;
  for(const [i,line] of subset.entries()){
   const m=/^(\S+)\s+(\d+) 行/.exec(line);
   if(!m||m[1]!==group.files[i])throw Error('分片与分组清单不一致。');
   rows+=Number(m[2]);
  }
  const header=lines.slice(0,start);
  const firstId=review?'':first.data.slice(first.data.lastIndexOf('<textarea>')).match(/\d+\.\[[A-F0-9]{8}-\d+\]/)?.[0];
  for(const [i,line] of header.entries()){
   if(review){
    if(line.startsWith('逐份审阅 input'))header[i]=line.replace(/\d+ 份 JSON，共 \d+ 行/,subset.length+' 份 JSON，共 '+rows+' 行');
   }else{
    if(line.startsWith('按清单顺序逐份处理 input'))header[i]=line.replace(/\d+ 个文件，共 \d+ 行/,subset.length+' 个文件，共 '+rows+' 行');
    if(line.startsWith('翻译时遵循')&&firstId)header[i]=line.replace(/\d+\.\[[A-F0-9]{8}-\d+\]/,firstId);
   }
  }
  header.splice(1,0,group.name+' · 只处理本目录清单中的 '+subset.length+' 份文件。若本轮指令指定范围，仅处理该范围内的清单，保存后停止，等待下一轮。编号可能从中间开始或跳号，不补造其他分片，不访问上级或相邻目录。'+
   (review?'优先参考每份 JSON 内的 terms。遇到人名异写或漏词时，按需查阅本子任务根目录的 glossary.tsv。术语表只读，不要修改。保持各份的原始 part 和 checked。':'只维护本组 output/glossary.tsv，沿用已有译名，新词仅追加到本表。无需等待其他组或同步词表。断开后先检查已写文件，跳过已有译文，存疑的文件只报告不覆盖。'));
  return [...header,lines[start],...subset,''].join('\r\n');
 });
}
async function writeParallelRun(parent,name,files,kind,id,count,terms,progress,amount=batchSize){
 const inputs=files.filter(f=>f.name.startsWith('input/')&&!f.name.endsWith('/'));
 const source=files.find(f=>f.name==='TASK.txt').data;
 const parallel={version:1,kind,id,batchSize:validBatchSize(amount),groups:splitParallelFiles(inputs,count)};
 verifyParallelFiles(parallel,inputs.map(f=>f.name.slice(6)),id);
 const texts=parallelTaskTexts(source,parallel,inputs);
 const review=kind==='review';
 // Reuse the review snapshot in every folder. Only translation workers update their own output glossary.
 const snapshot=review?files.find(f=>f.name==='glossary.tsv')?.data:null;
 const glossary=snapshot??formatGlossary(cleanProjectTerms(job,terms));
 const total=2+inputs.length+texts.length*2+(review?1:0);
 let done=0,cursor=0;
 const dir=await parent.getDirectoryHandle(name,{create:true});
 for await(const prior of dir.values())throw Error('同名并行任务已存在，请重试。');
 async function put(folder,name,data){
  await writeLocalFile(folder,name,data);
  progress(++done,total);
 }
 for(const [index,group] of parallel.groups.entries()){
  const child=await dir.getDirectoryHandle(group.name,{create:true});
  const input=await child.getDirectoryHandle('input',{create:true});
  const output=await child.getDirectoryHandle('output',{create:true});
  for(const file of group.files)await put(input,file,inputs[cursor++].data);
  await put(review?child:output,'glossary.tsv',glossary);
  await put(child,'TASK.txt',texts[index]);
 }
 // Mark complete only after all children are ready. Never store user paths,
 // original files, handles or the translation draft in this descriptor.
 if(review)await put(dir,'glossary.tsv',glossary);
 await put(dir,'TASK.txt','这是工作台总目录。请为每个任务单独打开对应的子文件夹。\r\n'+source);
 await put(dir,'parallel.json',JSON.stringify(parallel));
 return {dir,parallel};
}
const observedOutputs=new WeakMap();
async function parallelOutputFiles(dir,info,active){
 await accessDir(dir);
 const files=[],review=info.kind==='review';
 for(const g of info.groups){
  const allowed=new Set(g.files);
  const child=await dir.getDirectoryHandle(g.name);
  const output=await child.getDirectoryHandle('output');
  for await(const entry of output.values()){
   if(!active())throw new DOMException('项目已切换','AbortError');
   if(entry.kind!=='file'||!(review?/\.json$/i:/\.txt$/i).test(entry.name))continue;
   if(!allowed.has(entry.name))throw Error(g.name+' 的 output 里有未分配给它的 '+entry.name+'。请检查是否放错目录。');
   files.push(await entry.getFile());
  }
 }
 if(active())observedOutputs.set(info,new Set(files.map(f=>f.name)));
 return files;
}
async function translationTermSources(access=accessDir){
 const sources=[];
 const runs=[{parallel:linked?.parallel,dir:folder},...links];
 for(const [i,r] of runs.entries()){
  if(!r.dir)continue;
  const prefix=i?'续翻 '+i:'初译';
  if(!r.parallel){
   if(!i)sources.push({dir:r.dir,label:prefix});
   continue;
  }
  await access(r.dir);
  for(const g of r.parallel.groups){
   const dir=await (await r.dir.getDirectoryHandle(g.name)).getDirectoryHandle('output');
   sources.push({dir,label:prefix+' · '+g.name});
  }
 }
 return sources;
}
function activeTranslationRun(){
 return links.filter(l=>l.dir).at(-1)||linked;
}
function translationFileNames(plan,allowed=null){
 return plan.blocks.flatMap((b,i)=>b.some(r=>!r.localOnly&&(!allowed||allowed.has(r.n)))?['part_'+z(i+1,4)+'.txt']:[]);
}
async function readTranslationOutputs(dir,info,ticket){
 if(!info)return readDirectory(dir,ticket);
 const files=await parallelOutputFiles(dir,info,()=>ticket===cycle);
 const inputs=await readStreams(files,ticket);
 for(const s of inputs)s.strictPart=true;
 return inputs;
}
function finishedTranslationFiles(run){
 const complete=new Set();
 if(!result||!run?.parallel)return complete;
 for(const g of run.parallel.groups)for(const name of g.files){
  const block=job.blocks[Number(name.slice(5,-4))-1];
  if(block?.every(r=>r.localOnly||run.allowed&&!run.allowed.has(r.n)||result.found.has(r.n)))complete.add(name);
 }
 return complete;
}
