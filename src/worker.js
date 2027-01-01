// Inspect one bounded volume at a time. Only immutable Blob snapshots and
// small counters travel back to the UI, never an all-book row array.
async function prepareVolumes(file){
 const slots=[];
 let pending=0,scanned=0;
 const header=await splitLargeJSON(file,async item=>{
  const bytes=await item.blob.arrayBuffer();
  const snapshot=new Blob([bytes],{type:'application/json'});
  const plan=kvPlan(unpack(bytes),'volume.json',80,4000,4,'',{scope:'smart'});
  pending+=sentCount(plan);scanned+=snapshot.size;
  if(pending>volumeLimits.rows)throw Error('合计超过 200 万条待译，请按章节分成多个大文件。');
  slots.push({...item,blob:snapshot,rows:sentCount(plan),parts:plan.sendBlocks});
  self.postMessage({type:'volumeStatus',percent:Math.max(25,Math.min(94,25+Math.floor(69*scanned/file.size))),label:'核对第 '+item.index+' 卷',done:pending});
 },(p,n)=>{
  if(!slots.length&&p<=95)self.postMessage({type:'volumeStatus',percent:Math.floor(p/4),label:'按原键检查大文件',done:n});
 });
 self.postMessage({type:'volumes',slots,header});
}
// This script is also embedded in the main page. Only the worker sends events.
function workProgress(percent,label,done,total,unit='条'){
 if(typeof document==='undefined'&&!self.volumeScan)self.postMessage({type:'progress',percent:Math.floor(percent),label,done,total,unit});
}
if(typeof document==='undefined'){
 self.onmessage=async({data:{file,kv,args,options,review,volumes,probe}})=>{
  try{
   if(volumes){self.volumeScan=true;await prepareVolumes(file);return}
   if(review){
    if(review.coverage){
     self.volumeScan=true;
     const stats=await scanReviewTerms(review);
     self.postMessage({type:'review',plan:stats});return;
    }
    const plan=prepareReview(review.job,review.base,review.mode,review.terms,review.version);
    self.postMessage({type:'review',plan});return;
   }
   if(!args[0]&&options.renpy){
    args[0]=await renpyRead(file,args[1]);
    self.postMessage({type:'source',d:args[0]});
   }else if(!args[0]){
    const bytes=await file.arrayBuffer();
    workProgress(5,'识别文件编码');
    try{args[0]=unpack(bytes)}catch{throw Error('请使用 UTF-8 或带 BOM 的 UTF-16 原文。')}
    self.postMessage({type:'source',d:args[0]});
   }
   // Avoid building a giant object just to discover a short-key book.
   if(probe){
    const text=args[0].text;
    if(text.length>=6*projectLimits.rows){
     let quotesSeen=0;
     for(let i=0;i<text.length;i++){
      if(text.charCodeAt(i)===92){i++;continue}
      if(text.charCodeAt(i)===34&&++quotesSeen>4*projectLimits.rows)
       throw Object.assign(Error('原键超过普通项目上限。'),{needsVolumes:true});
     }
    }
   }
   const planned=kv?kvPlan(...args,options):plan(...args,options);
   // Send short batches so the page can process clicks between deliveries.
   // A row is sent once. The receiver rebuilds block membership from row.part.
   const {d,records=[],parts,rows,blocks,...meta}=planned;
   const count=Math.max(records.length,rows.length,parts.length),size=768;
   for(let i=0;i<count;i+=size){
    workProgress(86+13*i/count,'整理筛选清单与预览');
    self.postMessage({type:'batch',records:records.slice(i,i+size),rows:rows.slice(i,i+size),parts:parts.slice(i,i+size)});
   }
   self.postMessage({type:'done',meta});
  }catch(e){self.postMessage({type:'error',needsVolumes:!!e.needsVolumes,message:e.message||'无法解析原文，请检查文件格式。'})}
 };
}
