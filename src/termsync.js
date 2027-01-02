// Glossaries belong to individual conversations. No refresh, handoff or
// relay operation distributes words to another output folder.
async function roundTermHash(bytes){
 const digest=await crypto.subtle.digest('SHA-256',bytes);
 return Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join('');
}
async function roundTermFile(dir,name='glossary.tsv'){
 const handle=await dir.getFileHandle(name),file=await handle.getFile();
 if(file.size>8*1024*1024)throw Error('术语表超过 8 MB。');
 const bytes=await file.arrayBuffer();
 return {handle,source:file,bytes,hash:await roundTermHash(bytes)};
}
function assertRoundRun(run,ticket){
 if(cycle!==ticket||activeTranslationRun()!==run||!job||!run?.dir||
    !['translation','retry'].includes(run.parallel?.kind)||run.parallel.id!==job.id)
  throw Error('项目或任务已切换，请重新打开当前并行翻译任务。');
}

const glossaryReads=new WeakMap();
function parallelTermsPending(draft=result){
 // A later retry can cover a part that was never written by the original
 // worker. Bad markers inside an existing file belong to translation repair.
 const runs=[linked,...links].filter(r=>r?.parallel);
 if(!runs.length)return false;
 if(currentRelay())return true;
 for(const run of runs){
  const seen=observedOutputs.get(run.parallel);
  for(const group of run.parallel.groups)for(const name of group.files){
   if(seen?.has(name))continue;
   const part=job?.blocks[Number(name.slice(5,-4))-1];
   if(!part||part.some(r=>!r.localOnly&&(!run.allowed||run.allowed.has(r.n))&&!draft?.found?.has(r.n)))return true;
  }
 }
 return false;
}
async function collectFinishedTerms(ticket,draft=result){
 if(!job||ticket!==cycle)return;
 const plan=job;
 if(parallelTermsPending(draft)){
  const message='还有并行任务未结束。各组独立维护词表，全部写完并结束接力后再读取项目译文汇总。';
  glossaryReads.set(plan,{waiting:true,message});$('termMsg').textContent=message;
  return;
 }
 try{
  const sources=await translationTermSources();
  if(ticket!==cycle||job!==plan)return;
  const info=await mergeTermSources(sources,ticket);
  if(ticket!==cycle||job!==plan)return;
  const count=info?.loaded||0,partial=count<sources.length||!!info?.warning;
  const message='已读取 '+count+' / '+sources.length+' 份术语表。'+(partial?'有词表缺失或内容未读全，请查看项目术语表。':'原任务文件保持不变。');
  glossaryReads.set(plan,{message,partial});
 }catch(e){
  if(ticket===cycle&&job===plan){
   const message='术语表未更新，已保留本机版本。'+e.message;
   glossaryReads.set(plan,{message,partial:true});$('termMsg').textContent=message;
  }
 }
}
