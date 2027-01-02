// Navigation is separate from the document, task handles and review decisions.
// Only an explicit user action or a completed operation advances the workflow.
let stage='Source',switching=false,zipTask=false,editingPlan=false;
let displayedDraft,displayedReview,nextBatchStart=0,nextBatchGaps=0;
const steps=['Source','Send','Check','Audit','Review'];
const linkedRun=()=>!!(folder||links.some(l=>l.dir));
const planLocked=()=>!!(linkedRun()||result&&sentCount(job))&&!editingPlan;

function resetFlow(){
 stage='Source';switching=zipTask=editingPlan=false;
 displayedDraft=displayedReview=null;
 for(const id of ['splitOptions','filterOptions','backupOptions','manualOptions','repairOptions','previewPanel','problemList','taskText','termsPanel','reviewText'])$(id).open=false;
 $('setupOptions').open=true;
 $('workspaceNote').textContent='';
 window.scrollTo(0,0);
}
function navigateTo(next){
 if(!steps.includes(next)||$('step'+next).disabled)return;
 stage=next;switching=false;
 syncFlow();
 window.scrollTo(0,0);
 $('step'+stage).focus({preventScroll:true});
}
function showTask(zip=false){
 stage='Send';zipTask=zip;editingPlan=false;
 $('taskText').open=false;
 $('msg').textContent=zip?'如需下次继续，请在页面下方展开“备份项目设置”，另存合并页。':'';
 $('workspaceNote').textContent='';
 syncFlow();
 window.scrollTo(0,0);
 $('stepSend').focus({preventScroll:true});
}
function waitingForFirstOutput(){
 return !!(result&&sentCount(job)&&!receivedCount(job,result)&&!result.blocked.size&&!result.unassigned.length);
}
function updateChecks(sent){
 const done=receivedCount(job,result),ok=!!result?.ok,empty=waitingForFirstOutput();
 const warnings=result?.warn.length||0,problems=result?.errors.length||0;
 const manual=$('pull').hidden;
 const missing=sent-done;
 const parallel=activeTranslationRun()?.parallel;
 const nextBatch=nextBatchStart&&!$('translationBatch').hidden&&(linkedRun()||zipTask);
 const batchNumber=nextBatchStart/serialBatchSize()+1;
 const pendingMerge=!!(ok&&reviewReport&&!reviewed()&&[...reviewRecord.choices.values()].some(c=>c.action==='accept'));
 $('checkTitle').textContent=reading?'正在读取译文':!sent?'没有待译项':pendingMerge?'校审修改尚未合并':
  ok?(reviewed()?'校审稿可以导出':'译文可以导出'):!result?'读取译文':empty?'等待首份译文':
  nextBatch?'可以继续下一批':parallel&&missing?'并行翻译进度':'译文还需要处理';
 $('checkGuide').textContent=reading?'正在核对行号、占位符和文件内容。':!sent?'所有条目都已保留或已有译文，核对导出范围后即可下载。':
  pendingMerge?'当前下载的是初译。要导出已接受的修改，请先回到双语校审，点击“合并已接受的修改”。':
  ok?(warnings?'有 '+warnings.toLocaleString()+' 条提醒，不影响下载。可展开“检查明细”核对。':job.comic?'编号与换行标记已通过检查。':'行号和格式已通过检查。下载后请在游戏里确认显示效果。'):
  !result?(manual?'选择翻译后的 output 文件夹，或一次导入所有初译 TXT。':'读取已关联的 output，检查漏行、重复编号和格式错误。'):
  empty?'暂未读到有效译文。请确认 Gemini 已把编号 TXT 写入 output，再重新读取。':
  nextBatch&&nextBatchGaps?'前 '+nextBatchStart+' 份已收齐 '+(nextBatchStart-nextBatchGaps)+' 份，另有 '+nextBatchGaps+' 份待补。继续用原文件夹复制第 '+batchNumber+' 批指令，最后在“续翻与修复”补齐。':
  nextBatch?'前 '+nextBatchStart+' 份已收齐。分批翻译时，继续用原文件夹，复制第 '+batchNumber+' 批指令即可。':
  parallel&&missing?'还有 '+missing.toLocaleString()+' 行待完成。点击“查看各任务指令”继续分批翻译。若需重新分配，请先停下所有对话。':
  missing?'还有 '+missing.toLocaleString()+' 行缺失或格式无效。若 Gemini 还在翻译，稍后重新读取。已经停下时，可用下方的续翻任务补齐。':
  '译文存在额外内容或编号问题。请查看检查明细，修正后重新读取。';
 $('download').classList.toggle('main',!pendingMerge);
 if(retryFailure){
  $('checkTitle').textContent='续翻目录需要处理';
  $('checkGuide').textContent='原任务可以读取。请核对下面这轮续翻的目录，再继续操作。';
 }
 $('unlinkMissing').disabled=$('recheckRetry').disabled=reading||writing||reviewBusy;
 $('jumpReview').classList.toggle('main',pendingMerge);
 $('manualOptions').hidden=!sent;
 const relay=!retryFailure&&currentRelay();
 $('manualOptions').inert=reading||writing||!!relay;
 $('continueBox').inert=$('repairOptions').inert=!!relay||reading||writing;
 $('reviewOffer').inert=reading||writing;
 $('readLine').hidden=!sent||manual&&!zipTask;
 $('toInstruction').hidden=!!retryFailure||!linkedRun()&&!zipTask;
 $('toInstruction').textContent=parallel?'查看各任务指令 →':nextBatch?'查看第 '+batchNumber+' 批指令 →':'查看任务指令';
 $('continueBox').hidden=!window.showDirectoryPicker||!result||!folder||manualRead||missing<=0||!!relay;
 $('parallelContinue').disabled=$('continueWorkers').disabled=$('continueBatchSize').disabled=reading||writing||reviewBusy;
 $('termWarning').hidden=!result||(!termConflicts.length&&!pendingAliasCount);
 $('termWarningText').textContent=(pendingAliasCount?'有 '+pendingAliasCount+' 个别名待核对，请在项目术语表中检查别名及译名。':conflictSources().size+' 个原词有多个译名，已留到校审前核对。')+'可继续翻译或换号。';
 $('jumpConflicts').textContent=pendingAliasCount?'核对项目术语':'核对译名冲突';
 $('toInstruction').classList.toggle('main',!!nextBatch);
 $('pull').classList.toggle('main',!ok&&!done);
 $('exportArea').hidden=!ok;
 $('unityPartial').hidden=!job?.xunity||!done||ok||reading||writing||reviewBusy;
 $('unityExport').hidden=!job?.xunity;
 $('bar').hidden=!sent;
 $('reviewOffer').hidden=!reviewReady()||(!ok&&(!missing||nextBatch)&&!reviewPlan);
 $('offerTitle').textContent=reviewed()?'已合并校审修改':reviewPlan?'已有关联的校审任务':ok?'还想再核对一遍？':'也可以在校审时补齐缺行';
 $('offerHint').textContent=reviewed()?'导出的是合并后的版本。可以回到校审查看建议或恢复初译。':reviewPlan?'继续读取校审结果，确认修改建议。':ok?'让 Gemini 对照原文提出修改建议，你来决定是否接受。':'适合只缺少量译文、准备同时核对全文的情况。';
 const offerAudit=!!(glossaryTerms.length&&!reviewPlan&&!auditApplied());
 $('jumpAudit').hidden=!offerAudit;
 if(offerAudit){
  $('offerTitle').textContent='先用一个对话审核术语';
  $('offerHint').textContent=parallelTermsPending()?'各组译完后再读取，一次汇总词表。':'合并各组译名和别名，一键应用后再做双语校审。也可直接校审。';
 }
 $('jumpReview').textContent=reviewPlan?'继续校审 →':'双语校审 →';
 $('problemList').hidden=!result||!(problems||warnings||result.notices?.length||$('pending').textContent);
 $('problemCount').textContent=problems?'有 '+problems.toLocaleString()+' 项需要处理':warnings?warnings.toLocaleString()+' 条提醒':'续翻记录';
 $('repairOptions').hidden=!sent||!(links.length||result&&issueItems.length);
 $('repairBrief').textContent=links.length?'已关联 '+links.length+' 轮续翻':'只处理未完成或有问题的行';
 if(displayedDraft!==result){
  displayedDraft=result;
  $('repairOptions').open=!!(result&&!ok&&!empty&&missing&&!nextBatch&&!parallel);
  $('problemList').open=!!(result&&!ok&&!empty&&!missing);
  if(result)$('manualOptions').open=false;
 }
 if(!result&&manual&&sent)$('manualOptions').open=true;
 if(!result&&links.length&&!reading)$('repairOptions').open=!retryFailure;
}
function syncFlow(){
 const sent=sentCount(job),hasTask=linkedRun()||zipTask||!!current?.seed,locked=planLocked();
 const busy=reading||writing||reviewBusy;
 syncVolumes(busy);
 const available=[true,!!sent&&hasTask,!!job,reviewReady(),reviewReady()];
 if(!available[steps.indexOf(stage)])stage=job?'Check':'Source';
 $('startPanel').hidden=!!current&&!switching;
 $('switchProject').hidden=!current;
 $('switchProject').disabled=busy;
 $('switchProject').setAttribute('aria-expanded',String(switching));
 $('switchProject').querySelector('span').textContent=switching?'返回项目':'切换项目';
 $('startTitle').textContent=current?'切换项目':'开始翻译';
 $('startDesc').textContent=current?'选另一份原文或打开已有项目。切换前请先下载未保存的译文。':'先在本机筛选和切分原文，再把生成的任务文件夹交给 Gemini。';
 $('browserTip').hidden=!!window.showDirectoryPicker;
 $('fileLine').hidden=!job||switching;
 $('projectStatus').hidden=!linked;
 $('tools').hidden=!job||switching;
 $('previewPanel').hidden=!job?.rows.length;
 $('previewTitle').textContent=result?'原文与译文对照':'预览待译分片';
 const decided=reviewReport?.completed&&!reviewReport.errors.length&&!reviewReport.missing.length&&reviewReport.changes.length===reviewRecord.choices.size;
 const complete=[!!job,!!result?.ok&&!!sent,!!result?.ok,!!auditApplied(),decided&&(reviewed()||![...reviewRecord.choices.values()].some(c=>c.action==='accept'))];
 steps.forEach((key,i)=>{
  const btn=$('step'+key),active=stage===key;
  btn.disabled=!available[i]||busy&&!active;
  if(active)btn.setAttribute('aria-current','step');else btn.removeAttribute('aria-current');
  const done=!!complete[i]&&!active;
  btn.classList.toggle('done',done);
  btn.querySelector('i').textContent=done?'✓':String(i+1);
  $(btn.getAttribute('aria-controls')).hidden=!current||switching||!active;
 });
 $('pickAgain').disabled=busy;
 $('buildActions').hidden=!job||!sent||locked;
 $('alreadyBuilt').hidden=!job||!!sent&&!locked;
 $('backToTask').hidden=!sent||!hasTask;
 $('backToCheck').classList.toggle('main',$('backToTask').hidden);
 $('backToCheck').textContent=!sent?'直接导出 →':'检查与导出 →';
 $('editGuard').hidden=!locked;
 $('planControls').hidden=locked;
 $('settings').inert=busy;
 $('buildActions').inert=busy;
 $('tools').inert=writing;
 $('serialAmountBox').inert=busy;
 updateMonitorLocks(busy);
 $('seedBar').inert=busy;
 $('settings').classList.toggle('locked',locked);
 for(const item of $('filterList').querySelectorAll('select'))item.inert=locked;
 $('resetManual').inert=locked;
 $('filterOptions').hidden=!current?.kv;
 const unit=job?.comic?'框':'行';
 $('splitUnit').textContent=$('contextUnit').textContent=unit;
 $('comicNote').hidden=$('comicExport').hidden=!job?.comic;
 $('renpyNote').hidden=$('renpyExport').hidden=!job?.renpy;
 $('renpyRedo').disabled=busy||locked;
 $('unityNote').hidden=!job?.xunity;
 $('unityLink').hidden=!job?.xunity||!window.showDirectoryPicker;
 $('unityLink').disabled=busy;
 $('splitBrief').textContent='每份最多 '+$('lines').value+' '+unit+' · 约 '+$('chars').value+' 字符 · 前文 '+$('context').value+' '+unit;
 $('filterBrief').textContent=[$('kvScope').selectedOptions[0]?.text,referenceCount?'已参考 '+referenceCount+' 个文件':'data 参考',prior?'已导入旧译':'导入旧译'].join(' · ');
 const parallel=activeTranslationRun()?.parallel;
 $('sendTitle').textContent=parallel?(parallel.kind==='retry'?'并行续翻管理':'并行翻译管理'):links.some(l=>l.dir)?'交给 Gemini 续翻':'交给 Gemini 翻译';
 $('readNow').closest('.instruction').querySelector('b').textContent=parallel?'✓':'3';
 $('taskGuide').hidden=!hasTask;

 $('targetHelp').textContent=zipTask&&!linkedRun()?'先解压 ZIP，再选择含 TASK.txt、input 和 output 的目录。':'选择任务文件夹，里面有 TASK.txt、input 和 output。';
 $('readNow').hidden=$('pull').hidden;
 $('readNow').disabled=busy;
 const copied=!!parallel||$('copyMsg').textContent.startsWith('已复制');
 $('readNow').classList.toggle('main',copied);
 $('toImport').classList.toggle('main',copied);
 $('copy').classList.toggle('main',!copied);
 $('toImport').hidden=!$('pull').hidden;
 $('returnNote').textContent=parallel?'各组独立维护术语。中途只检查译文，全部写完后再读取，统一汇总词表。':$('pull').hidden?'翻译完成后，手动导入 output 中的 TXT。':'等 Gemini 写入 output 后再读取。中途停下也可以先检查进度。';
 updateChecks(sent);
 syncAudit(busy);
 if(displayedReview!==reviewPlan){
  displayedReview=reviewPlan;
  $('setupOptions').open=!reviewPlan;
  $('setupTitle').textContent=reviewPlan?'重新生成校审任务':'选择校审方式';
  $('reviewText').open=false;
 }
 $('readReview').hidden=!reviewDir||!reviewPlan;
 if(reviewPlan){
  const copiedReview=!!reviewRecord?.parallel||$('copyReviewMsg').textContent.startsWith('已复制');
  $('readReview').classList.toggle('main',!reviewReport?.completed&&copiedReview);
  $('copyReview').classList.toggle('main',!reviewReport?.completed&&!copiedReview);
 }
}
steps.forEach(key=>$('step'+key).onclick=()=>navigateTo(key));
for(const button of document.querySelectorAll('[data-go]'))button.onclick=()=>navigateTo(button.dataset.go);
$('switchProject').onclick=()=>{switching=!switching;syncFlow();window.scrollTo(0,0)};
$('pickAgain').onclick=()=>$(current?.renpy?'renpyFolder':'source').click();
$('readNow').onclick=()=>{navigateTo('Check');return scanOutputs()};
$('jumpConflicts').onclick=$('reviewResolveTerms').onclick;
$('toInstruction').onclick=()=>{
 if(nextBatchStart&&!$('translationBatch').hidden){
  $('translationRange').value=String(nextBatchStart);
  $('translationRange').dispatchEvent(new Event('change'));
 }
 navigateTo('Send');
};
$('editPlan').onclick=()=>{
 editingPlan=true;
 $('msg').textContent='已解锁。修改筛选或切分参数后，需要重新创建任务。';
 $('filterOptions').open=!!current.kv;$('splitOptions').open=!current.kv;
 syncFlow();
};
$('helpButton').onclick=()=>$('help').showModal();
$('closeHelp').onclick=()=>$('help').close();
