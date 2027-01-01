let job,result,part=0,current,folder=null,cycle=0,prior=null,writing=false;
// Keep this tab's prompt for new sources separate from restored project settings.
let newSourcePrompt=originalPrompt;
function setDocument(doc){
 volumeSession=doc.volume||null;
 resetFlow();
 const presetTerms=!current&&!doc.seed&&!doc.state?termState():null;
 if(current&&!current.state&&!current.seed)newSourcePrompt=$('template').value.trim()||originalPrompt;
 current=doc;prior=null;roleMap=new Map();overrides=new Map();referenceCount=0;
 const cfg=doc.state||(doc.seed?preset:null);
 current.originalLayout=!!cfg&&(cfg.originalLayout??!cfg.creditVersion);
 current.credits=new Map(cfg?.credits||[]);
 current.aliases=cfg?!!cfg.aliases:true;
 // Saved TXT jobs predating comic support keep their line-based IDs.
 current.renpy=!!(cfg?cfg.renpy:doc.renpy);
 if(current.renpy&&cfg)current.d.layout=cfg.renpyLayout;
 $('renpyRedo').checked=!!cfg?.renpyRedo;
 current.comic=cfg?!!cfg.comic:undefined;
 current.xunity=cfg?!!cfg.xunity:xunityFile(doc.name);
 $('creditPane').open=false;$('creditQuery').value='';creditPage=0;
 const profile=doc.kv;
 $('onlyRef').checked=$('redo').checked=$('trust').checked=false;$('kvScope').value=profile?'smart':'jp';$('jsonMode').value=profile?'aiTable':'all';
 $('context').value=4;$('chars').value=profile?4000:3000;$('lines').value=profile?80:50;
 if(current.xunity){$('lines').value=100;$('chars').value=6000}
 $('reviewBox').open=false;$('kind').value=profile?'priority':'keep';$('query').value='';
 if(preset)$('seedText').textContent=doc.seed?'已载入保存的筛选方案。':'当前已切换文件。若要合并原任务，请重新载入。';
 if(cfg)restoreSettings(cfg);
 else $('template').value=newSourcePrompt;
 loadTerms(doc.state?.glossary||(doc.seed?preset.glossary:presetTerms));
 return configure({newSource:true});
}
function describeKV(){
 const kv=!!current?.kv;
 describeFilter();
 $('kvPane').hidden=$('exportLine').hidden=!kv;
 $('onlyRefLabel').hidden=$('keysMode').hidden=$('oldRemove').hidden=!prior;
 $('trustLabel').hidden=!prior||$('redo').checked;
 $('snapshot').hidden=!(prior&&job?.kv);
 $('lhs').textContent=kv?'日文原键（保持不变）':job?.renpy?'脚本原文':job?.comic?'框内原文':'日语原文';
 $('rhs').textContent=kv?'简中译文（写入值）':job?.comic?'回填译文':'简体中文';
 $('numberTitle').textContent=kv?'原序':job?.renpy?'文件 · 行号':job?.comic?'页-框':'行号';
 $('oldHeading').hidden=!(job?.xunity||job?.renpy);
 $('previewPanel').classList.toggle('unityGrid',!!(job?.xunity||job?.renpy));
 $('previewPanel').classList.toggle('renpyGrid',!!job?.renpy);
 if(job?.renpy){
  $('rhs').textContent='本轮译文';
  $('renpyStats').textContent='已有 '+job.existing.toLocaleString()+' 条译文与原文不同。';
  $('renpyHint').textContent=(job.renpyRedo?'按原文重新翻译，旧译留在本机对照。':'只翻译空白或与原文相同的条目，保留其他旧译。')+'导出 ZIP 保留原文件名和子目录。';
  $('renpyWarning').hidden=!job.skipped.length;
  $('renpyOldWarning').hidden=!job.oldWarnings.length;
  $('renpyOldCount').textContent=job.oldWarnings.length+' 条旧译的变量、标签或换行与原文不同，建议核对。';
  $('renpySkipCount').textContent=job.skipped.length+' 处未识别或需人工检查，将原样保留。';
 }
 if(job?.xunity){
  $('rhs').textContent='本轮译文';
  $('unityStats').textContent='已有 '+job.existing.toLocaleString()+' 条旧译。'+(job.broken?job.broken.toLocaleString()+' 行格式异常，已保留。':'');
  $('unityReport').hidden=job.records.length===sentCount(job);
 }
 $('comicCheck').textContent=job?.unclear?'原文有 '+job.unclear+' 框含「□」，已保护。建议对照图片核实 '+job.rows.filter(r=>r.line.includes('□')).slice(0,5).map(r=>r.pos).join('、')+(job.unclear>5?' 等位置。':'。'):'';
 $('priorStatus').textContent=!job?.kv?'':(prior?'旧译命中 '+job.hits+' 条，未覆盖 '+(job.records.length-job.hits)+' 条。':'')+
  (job.aliasRows?'识别到 '+job.aliasRows.toLocaleString()+' 条仅替换了游戏变量的原文，按未译筛选。导出时保留右侧的 '+job.aliasSlots.toLocaleString()+' 个 MGRPH 标记。':'')+
  (job.reused?'已找到 '+job.reused+' 个与原文不同的译值。':'')+
  (job.managed?'':'本次保留 '+(job.records.length-sentCount(job))+' 条不送译。')+(!sentCount(job)?'当前没有待译项，可直接导出。':'');
 $('exportNote').textContent='';
 if(job?.kv){
  let count=job.records.length;
  if($('jsonMode').value==='patch')count=job.records.filter(r=>r.filled||r.referenced||r.n).length;
  if($('jsonMode').value==='keys')count=job.hits;
  if($('jsonMode').value==='aiTable')count=job.table;
   const omitted=job.records.length-count;
  $('exportNote').textContent='将导出 '+count.toLocaleString()+' 项。'+(omitted?'另有 '+omitted.toLocaleString()+' 项不会写入。需要全部原键时，请选“完整文件”。':$('jsonMode').value==='all'?'保留原文件的键和顺序。':'');
 }
}
function save(name,bytes,type='text/plain'){
 const url=URL.createObjectURL(new Blob([bytes],{type})),a=document.createElement('a');
 a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),10000);
}
function preview(){
 const group=job?.blocks[part]||[];
 $('prev').disabled=part<=0;$('next').disabled=!job||part>=job.blocks.length-1;
 $('part').textContent=job?.blocks.length?(part+1)+' / '+job.blocks.length:'—';
 const rows=group.map(r=>{
  const el=document.createElement('div');el.className='row';
  const cells=[r.pos||String(1+r.i/2),r.line];
  if(job.xunity||job.renpy)cells.push(job.records[r.i/2].base||'—');
  cells.push(r.localOnly?(job.xunity||job.renpy?'沿用旧译':'本地保留原文'):result?.found.get(r.n)||'—');
  for(const v of cells){const c=document.createElement('span');c.textContent=v;el.append(c)}
  return el;
 });
 $('rows').replaceChildren(...rows);
}
function refresh(message='',keepLayout=false){
 if(!keepLayout)describeKV();
 describeQC();

 $('preview').hidden=$('rows').hidden=document.querySelector('.row.head').hidden=!job?.rows.length;
 $('download').textContent=job?job.renpy?'下载 Ren’Py 翻译 ZIP':job.kv?(volumeSession?'仅下载当前卷 JSON':'下载合并后的 JSON'):job.xunity?'下载重译后的 XUnity 译表':job.comic?'下载回填后的漫画 TXT':'下载合并后的中文 TXT':'下载合并文件';
 $('copyMsg').textContent='';
 const sent=sentCount(job),done=receivedCount(job,result);
 $('state').textContent=!job?'请检查输入':(result?.ok?'已对齐':result?'已读入':'等待译文')+'　'+done.toLocaleString()+' / '+sent.toLocaleString()+' 行';
 $('bar').firstChild.style.width=(job&&result?(sent?done*100/sent:100):0)+'%';
 $('download').disabled=$('parallel').disabled=!result?.ok;
 $('load').disabled=$('pack').disabled=$('validate').disabled=$('chooseOutput').disabled=!sent;
 $('folder').disabled=writing||!sent;
 renderCreditList();
 showBinding();inspectResults();syncReview();
 const groups=result?[result.errors,result.notices||[],result.warn]:[];
 const count=groups.reduce((n,g)=>n+g.length,0);
 const issues=groups.flatMap(g=>g.slice(0,15)).slice(0,15);
 if(count>15)issues.push('其他 '+(count-15)+' 处请一并检查。');
 $('alerts').textContent=issues.join('\n');
 if(message&&job)$('msg').textContent=message;
 preview();
}
async function configure({newSource=false,delay=0}={}){
 if(!current)return false;
 const ticket=++cycle;
 const keepLayout=!newSource&&!!(job||activeSplit);
 activeSplit?.();
 stage='Source';editingPlan=zipTask=false;
 detachProject(true);
 job=null;result=null;folder=null;part=0;auditPage=0;$('msg').textContent='';$('paste').value='';
 $('stats').textContent=keepLayout?current.name+'　·　正在应用新设置…':'';
 refresh('',keepLayout);

 $('state').textContent='正在切分原文';
 try{
  if(current.kv&&!current.volume&&current.file&&current.file.size>volumeLimits.trigger)return await beginVolumes(current,ticket);
  if(current.file&&(current.file.size>projectLimits.source||!/\.(?:json|txt)$/i.test(current.name)))throw Error('请选择 64 MiB 以内的 TXT，或 512 MiB 以内的单层 JSON。');
  for(const k of ['lines','chars','context'])if(!$(k).checkValidity()||!$(k).value)throw Error('请检查每份行数、字符数和前文行数。');
  if(!$('template').value.trim())throw Error('提示词不能为空。');
  const args=[current.d,current.name,+$('lines').value,+$('chars').value,+$('context').value,$('template').value.trim()];
  const options={scope:$('kvScope').value,ref:prior,roles:roleMap,overrides,redo:$('redo').checked,trust:!!prior&&$('trust').checked,onlyRef:!!prior&&$('onlyRef').checked};
  options.renpy=current.renpy;options.renpyRedo=$('renpyRedo').checked;
  options.comic=current.comic;options.xunity=current.xunity;options.aliases=current.aliases;options.originalLayout=current.originalLayout;options.credits=current.credits;
  const planned=await startSplit(current,args,options,delay);
  if(ticket!==cycle||!planned)return false;
  job=planned;
  if(current.volume)$('jsonMode').value='all';
  if(job.aliasRows&&newSource&&!current.state&&!current.seed)$('jsonMode').value='all';
  if(preset&&current.seed&&preset.id)$('seedText').textContent=job.id===preset.id?'已载入 '+preset.id+' 的原文和筛选方案。翻译完成后可直接读取 output。':'筛选范围已改变。如需合并原任务，请先点“重新载入本次原文”。';
  if(!sentCount(job))result=merge(job,[]);
  $('stats').textContent=job.name+'　·　任务编号 '+job.id;
  refresh();
  showSplit(100,'切分完成',splitSummary());
  splitState('done');
  console.info('[游戏翻译工作台] 切分完成',sentCount(job),'行',job.sendBlocks,'份',$('splitTime').textContent);
  return true;
 }catch(e){
  if(ticket!==cycle)return false;
  if(e.needsVolumes&&current.kv&&current.file&&!current.volume)return beginVolumes(current,ticket);
  job=null;result=null;
  $('stats').textContent='';
  refresh(e.message);
  splitState('error');
  showSplit(0,'切分未完成',e.message);
  $('splitTime').textContent='';
  return false;
 }
}
$('jsonMode').onchange=describeKV;
$('redo').onchange=$('onlyRef').onchange=$('trust').onchange=configure;
$('kvScope').onchange=()=>{const sc=$('kvScope').value;$('jsonMode').value=['ai','safe','smart'].includes(sc)?'aiTable':'all';$('kind').value=sc==='smart'?'priority':sc==='ai'?'pass':'keep';$('query').value='';configure()};
$('oldLoad').onclick=()=>$('oldFile').click();
$('oldRemove').onclick=()=>{prior=null;$('onlyRef').checked=false;$('jsonMode').value='all';configure()};
$('snapshot').onclick=()=>{if(job?.kv&&prior)kvDownload('all',true)};
$('oldFile').onchange=async()=>{
 const f=$('oldFile').files[0];$('oldFile').value='';if(!f||!current?.kv||activeSplit||!current.d)return;
 const ticket=++cycle;
 try{
  if(f.size>projectLimits.source||!/\.json$/i.test(f.name))throw Error('请选择 64 MiB 以内的旧译 JSON。');
  const rows=readKV(unpack(await f.arrayBuffer()));if(ticket!==cycle)return;
  const originals=new Set((job?.records||readKV(current.d)).map(r=>r.key));
  const extras=rows.filter(r=>!originals.has(r.key));
  if(extras.length)throw Error('旧译中有 '+extras.length+' 个键不属于这份原文。请核对游戏与版本。');
  prior=new Map(rows.map(r=>[r.key,r.old]));$('onlyRef').checked=$('redo').checked=$('trust').checked=false;$('jsonMode').value='all';configure();
 }catch(e){if(ticket===cycle)$('msg').textContent='旧译没有载入。'+e.message}
};
$('task').value=commands;
$('restore').onclick=()=>{$('template').value=originalPrompt;configure()};
$('pick').onclick=()=>$('source').click();$('load').onclick=()=>$('results').click();
$('renpyPick').hidden=!('webkitdirectory' in $('renpyFolder'));
$('renpyPick').onclick=()=>$('renpyFolder').click();
$('renpyFolder').onchange=()=>{
 const input=$('renpyFolder'),entries=Array.from(input.files);
 input.value='';
 if(!entries.length)return;
 const name=entries[0].webkitRelativePath.split('/')[0];
 const files=entries.filter(file=>/\.rpy$/i.test(file.name)).map(file=>({path:file.webkitRelativePath,file}));
 return setDocument({name,files,renpy:true,kv:false});
};
$('renpyRedo').onchange=()=>{if(current?.renpy)configure()};
$('renpyOldReport').onclick=()=>{
 if(!job?.renpy)return;
 const report=['原文件 · 译文行号（变量、标签或换行与原文不同，仅供核对）',...job.oldWarnings];
 save(job.name+'_旧译检查清单.txt','\uFEFF'+report.join('\r\n')+'\r\n');
};
$('renpyReport').onclick=()=>{
 if(!job?.renpy)return;
 const report=job.skipped.map(s=>s.path+' · 第 '+s.line+' 行　'+s.reason);
 save(job.name+'_跳过清单.txt','\uFEFF'+report.join('\r\n')+'\r\n');
};
$('source').onchange=()=>readSource($('source').files[0]);
const drop=$('dropArea');
for(const e of ['dragover','drop'])window.addEventListener(e,event=>event.preventDefault());
drop.ondragover=e=>{e.preventDefault();drop.classList.add('hover')};
drop.ondragleave=()=>drop.classList.remove('hover');
drop.ondrop=e=>{
 e.preventDefault();drop.classList.remove('hover');
 const files=e.dataTransfer.files;
 if(files.length!==1){$('msg').textContent='一次请拖入一份原文。多份译文请在“检查与导出”中载入。';return}
 readSource(files[0]);
};
function readSource(f){
 if(volumeBusy)return;
 if(!f)return;
 $('source').value='';
 if(/\.rpyc?$/i.test(f.name)){$('msg').textContent='请点击“选择 Ren’Py 翻译文件夹”，选取含 .rpy 的整个语言目录。';return}
 return setDocument({name:f.name,file:f,kv:/\.json$/i.test(f.name)});
};
for(const k of ['lines','chars','context','template'])$(k).oninput=()=>configure({delay:160});
$('prev').onclick=()=>{if(part>0){part--;preview()}};
$('next').onclick=()=>{if(job&&part<job.blocks.length-1){part++;preview()}};
$('pack').onclick=()=>{if(job)try{save('Gemini_'+job.id+'_任务包.zip',makeZip(jobFiles(job,null,agreedTerms())),'application/zip');showTask(true)}catch(e){$('msg').textContent=e.message}};
$('folderTip').hidden=$('folder').hidden=!window.showDirectoryPicker;
if($('folder').hidden)$('pack').classList.add('main');
$('copy').onclick=async()=>{
 try{await navigator.clipboard.writeText($('task').value);$('copyMsg').textContent='已复制，在 Gemini 任务中粘贴即可。';syncFlow()}
 catch{$('taskText').open=true;$('task').focus();$('task').select();$('copyMsg').textContent='请按 Ctrl+C 复制已选中的指令。'}
};
$('paste').oninput=()=>{if(!job||reading||writing)return;cycle++;result=null;refresh()};
$('validate').onclick=()=>{if(job&&!reading&&!writing)consume([{name:'粘贴内容',text:$('paste').value}])};
$('unityLink').onclick=async()=>{
 $('unityLink').disabled=true;
 try{await openSaved(true)}finally{$('unityLink').disabled=false}
};
$('unityReport').onclick=()=>{
 if(!job?.xunity)return;
 const lines=['原文件行号\t保留原因'];
 job.records.forEach((r,i)=>{if(!r.n||r.localOnly)lines.push((i+1)+'\t'+(r.reason||r.credit||'本机保留'))});
 save('XUnity_保留行_'+job.id+'.txt','\uFEFF'+lines.join('\r\n')+'\r\n');
};
function downloadUnity(partial=false){
 if(!job?.xunity||!result||(!result.ok&&!partial))return;
 try{
  const label=partial?'阶段':reviewed()?'校审':'重译';
  const output=xunityBuild(job,result.found,partial);
  save(job.name.replace(/\.txt$/i,'')+'_'+label+'.txt',repack(job.d,output));
 }catch(e){$('msg').textContent='译表导出失败。'+e.message}
}
$('unityTrial').onclick=()=>downloadUnity(true);
function downloadRenpy(){
 try{save(job.name+(reviewed()?'_简中_校审.zip':'_简中.zip'),renpyExport(job,result.found),'application/zip')}
 catch(e){$('msg').textContent='导出失败。'+e.message;$('msg').scrollIntoView({block:'center'})}
}
$('download').onclick=()=>{if(result?.ok){if(job.renpy)downloadRenpy();else if(job.kv)kvDownload($('jsonMode').value);else if(job.xunity)downloadUnity();else save(job.name.replace(/\.txt$/i,'')+(reviewed()?'_简中_校审.txt':'_简中.txt'),repack(job.d,result.merged))}};
$('parallel').onclick=()=>{if(result?.ok){
 if(job.xunity){
  const lines=['原文件行号\t日文原文\t旧译\t本轮译文（含保留项）'];
  for(const [i,r] of job.records.entries())if(r.key)lines.push([i+1,r.key,r.base,xunityValue(job,r,result.found)].map(s=>String(s).replace(/\t/g,'\\t')).join('\t'));
  save('XUnity_新旧对照_'+job.id+'.txt','\uFEFF'+lines.join('\r\n')+'\r\n');return;
 }
 const pairs=job.kv||job.comic||job.renpy?job.records.map(r=>[r.pos||r.index+1,r.key,r.localOnly&&job.comic?r.base:result.found.get(r.n)??r.base]):job.rows.map(r=>[1+r.i/2,r.line,result.found.get(r.n)]);
 save(job.name.replace(/\.(?:txt|json)$/i,'')+'_对照.txt','\uFEFF'+pairs.map(([n,k,v])=>'['+n+'] '+k+'\r\n'+v).join('\r\n\r\n')+'\r\n')
}};
function loadSeed(){
 $('template').value=originalPrompt;
 const bytes=readProjectBytes(preset.content);
 setDocument({name:preset.name,d:unpack(bytes),kv:preset.kv!==false,seed:true});
}
if(preset){$('seedBar').hidden=false;$('resetSeed').onclick=loadSeed;loadSeed()}else{
 $('template').value=originalPrompt;$('stats').textContent='';
 refresh();$('state').textContent='等待原文';
}
listProjects();
