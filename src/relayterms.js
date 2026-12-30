// A relay publishes a separate snapshot. No worker glossary is ever opened
// for writing. Bind the prepared text to the exact live task and project.
const relayTermPlans=new WeakMap();
async function prepareRelayTerms(m,active){
 const ticket=cycle;
 if(!active()||m.review||m.info!==m.run.parallel)throw Error('当前并行翻译任务已切换，请重新检查接力。');
 let {snapshot,merged,originals}=await readRoundTerms(m.run,true,{passive:true,preview:true,active})
  .catch(e=>{throw Error('接力术语汇总失败。'+e.message)});
 assertRoundRun(m.run,ticket);
 if(!active())throw Error('接力已暂停，未下发术语。');
 if(merged.conflicts.length||termConflicts.length){
  // Reuse the checked File snapshots for the local conflict panel. Reopening
  // a directory through syncProjectTerms could prompt on a background timer.
  try{await mergeTermSources(originals,ticket)}
  catch(e){throw Error('检测到译名冲突，无法刷新冲突列表。请手动读取术语。'+e.message)}
  // Recording a conflict changes the local portion of the snapshot.
  // Re-read before publishing, retaining all non-conflicting terms only.
  ({snapshot,merged}=await readRoundTerms(m.run,true,{passive:true,preview:true,active}));
 }
 const terms=cleanProjectTerms(job,agreedTerms(merged.terms,merged.conflicts));
 const text=formatGlossary(terms);
 if(enc.encode(text).byteLength>8*1024*1024)throw Error('合并后的公共术语表超过 8 MB，请精简后再继续。');
 const prepared=Object.freeze({text,count:terms.length,snapshot,conflicts:Object.freeze([...conflictSources(merged.conflicts)])});
 relayTermPlans.set(prepared,{ticket,run:m.run});
 return prepared;
}
async function verifyRelayTerms(m,prepared,active){
 const state=relayTermPlans.get(prepared);
 if(!state||state.run!==m.run||state.ticket!==cycle||!active()||m.info!==m.run.parallel)
  throw Error('项目或接力任务已切换，请重新汇总术语。');
 const {snapshot}=await readRoundTerms(m.run,false,{passive:true,active})
  .catch(e=>{throw Error('接力术语复核失败。'+e.message)});
 assertRoundRun(m.run,state.ticket);
 if(!active()||snapshot!==prepared.snapshot)throw Error('术语或保护规则已变化，请重新汇总后再放行。');
}
