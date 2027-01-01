// A snapshot covers both sides of a round: every linked TSV and the local
// choices. Reading it never imports terms, changes a project or writes files.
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
async function readRoundTerms(run,check=false,{passive=false,preview=false,deferConflicts=false,active=()=>true}={}){
 const ticket=cycle;
 assertRoundRun(run,ticket);
 // Unattended checks may only use permissions already granted by the user.
 const access=passive?async dir=>{
  if(!active())throw Error('接力已暂停，未继续读取术语。');
  if(dir.queryPermission&&await dir.queryPermission({mode:'read'})!=='granted')
   throw Error('术语目录读取权限已失效，请重新打开项目并授权。');
 }:accessDir;
 const localState=()=>JSON.stringify([termState(),Array.from(job.excludedTerms||[])]);
 const info=run.parallel,local=localState();
 const checkCurrent=()=>{
  assertRoundRun(run,ticket);
  if(!active())throw Error('任务已切换或暂停，请重新检查。');
  if(local!==localState())throw Error('本机术语或保护规则已变化，请重新刷新进度。');
 };
 await access(run.dir);
 const manifest=await readParallelInfo(run.dir,info.kind);
 // A user can change the panel's batch size without rewriting parallel.json.
 // Only the original project and immutable file assignments must match.
 if(!manifest||manifest.id!==info.id||JSON.stringify(manifest.groups)!==JSON.stringify(info.groups))
  throw Error('并行清单已变化，请重新打开该项目。');
 // Only the final run's children are writable. Resolve them again from the
 // manifest and compare handles before treating them as write destinations.
 const sources=await translationTermSources(access),start=sources.length-info.groups.length;
 if(start<0)throw Error('未找到当前并行任务的全部术语表。');
 const hashes=[],targets=[],incoming=new Map(),originals=[],pending=new Set();
 for(const [i,{dir,label}] of sources.entries()){
  assertRoundRun(run,ticket);
  if(passive)await access(dir);
  const group=info.groups[i-start];
  if(group){
   const out=await (await run.dir.getDirectoryHandle(group.name)).getDirectoryHandle('output');
   if(dir!==out&&!(await dir.isSameEntry?.(out)))throw Error('术语目录与当前并行任务不符，请重新打开项目。');
  }
  let file;
  try{file=await roundTermFile(dir)}
  catch(e){
   // Older serial projects were allowed to have no glossary at all.
   if(e.name==='NotFoundError'&&!group&&!i&&!linked?.parallel&&dir===folder){
    hashes.push([label,null]);continue;
   }
   throw Error(label+' 的 glossary.tsv 无法读取，请检查文件和权限。'+e.message);
  }
  hashes.push([label,file.hash]);
  if(!check)continue;
  let text;
  try{text=unpack(file.bytes).text}
  catch{throw Error(label+' 的 glossary.tsv 编码异常，请检查后刷新。')}
  if(group&&!text.trim())throw Error(label+' 的 glossary.tsv 为空，请确认已写完再刷新。');
  const parsed=parseGlossary(text);
  if(parsed.errors.length)throw Error(label+' 的 glossary.tsv 格式异常。'+parsed.errors[0]);
  for(const rows of [parsed.terms,parsed.conflicts])for(const term of rows){
   const key=termKey(term);
   if(!ignoredTerm(term)&&!incoming.has(key))incoming.set(key,term);
  }
  if(preview)originals.push({file:file.source,label});
  else if(group)targets.push({...file,dir,name:group.name,index:i});
 }
 const fingerprint=()=>roundTermHash(enc.encode(JSON.stringify([run.name,manifest,local,hashes])));
 const snapshot=await fingerprint();
 checkCurrent();
 if(check){
  // The normal progress refresh imports additions and records conflicts.
  // This final read is deliberately stricter, and cannot accept a late edit.
  const merged=combineGlossary(glossaryTerms,incoming.values());
  if(merged.errors.length)throw Error('本机术语表格式异常。'+merged.errors[0]);
  if(preview)return {snapshot,merged,originals,hashes};
  for(const c of [...termConflicts,...merged.conflicts])pending.add(c.source);
  if(!deferConflicts&&pending.size)throw Error('术语仍有冲突，请刷新进度并在术语表中确认译名。');
  for(const source of aliasReport(merged.terms,[...termConflicts,...merged.conflicts]).pending)pending.add(source);
  if(merged.terms.length!==glossaryTerms.length)throw Error('出现尚未合并的术语，请刷新进度，确认后再同步。');
 }
 return {snapshot,checkCurrent,targets,hashes,fingerprint,pending};
}
async function roundTermSnapshot(run){
 return (await readRoundTerms(run)).snapshot;
}
async function viewRoundTerms(run,active){
 const fresh=[],ticket=cycle;
 for(const g of run.parallel.groups){
  if(!active())return;
  assertRoundRun(run,ticket);
  const out=await (await run.dir.getDirectoryHandle(g.name)).getDirectoryHandle('output');
  let parsed;
  try{
   const file=await (await out.getFileHandle('glossary.tsv')).getFile();
   if(file.size>8*1024*1024)throw Error('术语表超过 8 MB');
   const text=unpack(await file.arrayBuffer()).text;
   if(!text.trim())throw Error('文件为空');
   parsed=parseGlossary(text);
   if(parsed.errors.length)throw Error(parsed.errors[0]);
  }catch(e){throw Error(g.name+' 的术语表暂时无法合并。'+e.message)}
  for(const entries of [parsed.terms,parsed.conflicts])for(const term of entries){
   if(!ignoredTerm(term))fresh.push(term);
  }
 }
 const merged=combineGlossary(glossaryTerms,fresh);
 return {added:merged.terms.length-glossaryTerms.length,conflicts:merged.conflicts.length};
}
// createWritable uses a temporary file. Re-read the destination after staging
// and right before close to avoid replacing a newer version from an editor.
async function replaceRoundTerm(target,expected,bytes,guard){
 const writer=await target.handle.createWritable({mode:'exclusive'});
 try{
  await writer.write(bytes);
  const current=await roundTermFile(target.dir);
  if(current.hash!==expected||target.handle.isSameEntry&&!await target.handle.isSameEntry(current.handle))
   throw Error(target.name+' 的术语表在同步期间发生变化，请停止写入并刷新进度。');
  guard();
  await writer.close();
 }catch(e){try{await writer.abort()}catch{}throw e}
}
async function broadcastRoundTerms(run,expectedSnapshot){
 return (await writeRoundGlossaries(run,{expectedSnapshot})).summary;
}
async function syncUncontestedTerms(run,active=()=>true){
 return writeRoundGlossaries(run,{deferConflicts:true,active});
}
// A copy on one card reads the entire project, but only this lane has
// stopped writing. Never request a sibling's output for writing or backup.
async function syncLaneTerms(run,name,active=()=>true,expectedSnapshot){
 assertRoundRun(run,cycle);
 if(typeof name!=='string'||!run.parallel.groups.some(g=>g.name===name))
  throw Error('未找到要同步的子任务，请重新打开项目。');
 return writeRoundGlossaries(run,{lane:name,deferConflicts:true,active,expectedSnapshot});
}
// A source with multiple translations has no shared winner. Keep all of this
// lane's unresolved entries (including distinct notes on duplicate pairs),
// never introducing these entries into a lane that didn't already have them.
// Every non-empty row has passed parseGlossary in the checked snapshot.
function localConflictRows(target,pending){
 if(!pending.size)return '';
 let first=true;
 const local=[];
 for(const line of unpack(target.bytes).text.replace(/^\uFEFF/,'').split(/\r\n?|\n/)){
  if(!line.trim())continue;
  const cols=line.split('\t').map(s=>s.trim());
  const header=first&&/^(?:原文\t译名(?:\t备注)?|source\ttarget(?:\tnote)?)$/i.test(cols.join('\t'));
  first=false;
  const [source,targetText,note='']=cols;
  if(header||!pending.has(source))continue;
  const row={source,target:targetText,note};
  if(!ignoredTerm(row))local.push(row);
 }
 return cleanProjectTerms(job,local).map(t=>[t.source,t.target,t.note].join('\t')+'\r\n').join('');
}
async function writeRoundGlossaries(run,{expectedSnapshot,deferConflicts=false,active=()=>true,lane=null}={}){
 const ticket=cycle;
 assertRoundRun(run,ticket);
 if(!active())throw Error('任务已切换或暂停，请重新检查。');
 try{await accessDir(run.dir,'readwrite')}
 catch{throw Error('需要当前并行总目录的读写权限，请重新打开项目并授权。')}
 assertRoundRun(run,ticket);
 const {snapshot,targets:allTargets,hashes,fingerprint,checkCurrent,pending}=await readRoundTerms(run,true,{deferConflicts,active});
 const targets=lane===null?allTargets:allTargets.filter(t=>t.name===lane);
 if(lane!==null&&targets.length!==1)throw Error('子任务术语表与清单不符，请重新打开项目。');
 if(expectedSnapshot!==undefined&&expectedSnapshot!==snapshot)throw Error('刷新后术语表已变化，请重新刷新进度后再同步。');
 const approved=cleanProjectTerms(job,agreedTerms()).filter(t=>!pending.has(t.source));
 const common=formatGlossary(approved);
 const commonBytes=enc.encode(common),commonHash=await roundTermHash(commonBytes);
 const changed=[];
 for(const t of targets){
  const local=localConflictRows(t,pending);
  t.nextBytes=local?enc.encode(common+local):commonBytes;
  if(t.nextBytes.byteLength>8*1024*1024)throw Error('合并后的术语表超过 8 MB，请精简后再同步。');
  t.nextHash=local?await roundTermHash(t.nextBytes):commonHash;
  if(t.hash!==t.nextHash)changed.push(t);
 }
 const report=summary=>({count:approved.length,changed:changed.length,conflicts:pending.size,
  ...(lane===null?{}:{targetHash:targets[0].nextHash}),
  summary:summary+(pending.size?' '+pending.size+' 个原词的译名冲突已保留，校审前再确认。':'')});
 checkCurrent();
 if(!changed.length)return report('已共享 '+approved.length+' 条术语，无需写入。');
 for(const t of targets)await accessDir(t.dir,'readwrite');
 checkCurrent();
 const name='术语备份_'+new Date().toISOString().replace(/\D/g,'')+'_'+crypto.randomUUID().slice(0,8);
 const path=run.name+'/'+name;
 const backup=await run.dir.getDirectoryHandle(name,{create:true});
 for await(const entry of backup.values())throw Error('术语备份目录已存在，请重新同步。');
 try{
  for(const t of targets){
   checkCurrent();
   const file=t.name+'.tsv';
   await writeLocalFile(backup,file,t.bytes);
   if((await roundTermFile(backup,file)).hash!==t.hash)throw Error(t.name+' 的备份校验失败。');
  }
 }catch(e){throw Error('原表未修改，无法完成备份。'+e.message)}
 const committed=[];
 try{
  await accessDir(run.dir,'readwrite');
  if(await roundTermSnapshot(run)!==snapshot)throw Error('备份期间术语发生变化，请重新刷新进度。');
  for(const t of changed){
   checkCurrent();
   await replaceRoundTerm(t,t.hash,t.nextBytes,checkCurrent);
   committed.push(t);
   hashes[t.index][1]=t.nextHash;
  }
  const expected=await fingerprint();
  if(await roundTermSnapshot(run)!==expected)throw Error('同步期间有术语表被其他程序改动。');
  checkCurrent();
 }catch(e){
  const failed=[];
  for(const t of committed.reverse()){
   try{
    await replaceRoundTerm(t,t.nextHash,t.bytes,()=>{});
    if((await roundTermFile(t.dir)).hash!==t.hash)failed.push(t.name);
   }catch{failed.push(t.name)}
  }
  const rollback=failed.length?'请人工核对 '+failed.join('、')+'。':committed.length?'写入的表已回滚。':'';
  throw Error('术语同步中止。'+e.message+' '+rollback+'原表备份在 '+path+'。');
 }
 const label=lane===null?targets.length+' 个任务':lane;
 return report('已为 '+label+' 同步 '+approved.length+' 条术语。原表备份在 '+path+'。');
}
