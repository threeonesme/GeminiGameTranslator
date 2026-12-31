// This script is also embedded in the main page. Only the worker sends events.
function workProgress(percent,label,done,total,unit='条'){
 if(typeof document==='undefined')self.postMessage({type:'progress',percent:Math.floor(percent),label,done,total,unit});
}
if(typeof document==='undefined'){
 self.onmessage=async({data:{file,kv,args,options,review}})=>{
  try{
   if(review){
    const plan=prepareReview(review.job,review.base,review.mode,review.terms);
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
  }catch(e){self.postMessage({type:'error',message:e.message||'无法解析原文，请检查文件格式。'})}
 };
}
