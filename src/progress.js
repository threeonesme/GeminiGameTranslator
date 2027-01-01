// The page creates one local worker per run. No server, network or persistent process.
let activeSplit=null,splitStart=0,splitClock;
function elapsedSplit(){
 $('splitTime').textContent='用时 '+((performance.now()-splitStart)/1000).toFixed(2)+' 秒';
}
function showSplit(percent,label,detail){
 if($('splitStatus').textContent!==label)$('splitStatus').textContent=label;
 $('splitProgress').value=percent;
 $('splitPercent').textContent=percent+'%';
 $('splitDetail').textContent=detail;
}
function splitState(state){
 const busy=state==='busy';
 $('splitBox').hidden=false;
 $('splitBox').dataset.state=state;
 $('stopSplit').hidden=!busy;
 $('retrySplit').hidden=state!=='stopped'&&state!=='error';
 $('splitProgress').hidden=$('splitPercent').hidden=state==='error';
 $('reviewBox').inert=busy;
 $('openReview').disabled=$('saveProject').disabled=$('snapshot').disabled=busy;
 $('paste').disabled=$('oldLoad').disabled=$('roleFolderButton').disabled=$('loadRoles').disabled=busy;
 clearInterval(splitClock);
 if(busy){
  splitStart=performance.now();
  splitClock=setInterval(elapsedSplit,200);
 }
 elapsedSplit();
}
function startSplit(doc,args,options,delay){
 const file=doc.renpy?doc.files:doc.file;
 const description=doc.name+(doc.renpy?' · Ren’Py':file?' · '+(file.size/1048576).toFixed(2)+' MiB':'');
 splitState('busy');
 showSplit(1,doc.d?'准备重新切分':'读取原文',description);
 return new Promise((resolve,reject)=>{
  let worker,url,timer;
  const records=[],rows=[],parts=[],blocks=[];
  function finish(value,error){
   if(activeSplit!==stop)return;
   activeSplit=null;
   clearTimeout(timer);
   worker?.terminate();
   if(url)URL.revokeObjectURL(url);
   if(error)reject(error);else resolve(value);
  }
  const stop=()=>finish(null);
  activeSplit=stop;
  function launch(){
   try{
   url=URL.createObjectURL(new Blob([$('engine').textContent],{type:'text/javascript'}));
   worker=new Worker(url,{name:'本地原文筛选与切分'});
   worker.onerror=worker.onmessageerror=()=>finish(null,Error('后台切分中断。请重新切分，或用新版 Chrome / Edge 打开工作台。'));
   worker.onmessage=({data:m})=>{
    if(activeSplit!==stop)return;
    switch(m.type){
     case 'progress':{
      const count=m.done==null?'':m.done.toLocaleString()+(m.total==null?'':' / '+m.total.toLocaleString())+' '+m.unit;
      showSplit(m.percent,m.label,count||description);
      break;
     }
     case 'source':doc.d=m.d;break;
     case 'batch':
      records.push(...m.records);
      parts.push(...m.parts);
      for(const row of m.rows){
       rows.push(row);
       (blocks[row.part-1]??=[]).push(row);
      }
      break;
     case 'done':finish({...m.meta,d:doc.d,records,rows,parts,blocks});break;
     case 'error':finish(null,Object.assign(Error(m.message),{needsVolumes:m.needsVolumes}));break;
    }
   };
   worker.postMessage({file:doc.d?null:file,kv:doc.kv,probe:!!(doc.kv&&doc.file&&!doc.volume),args,options});
   console.info('[游戏翻译工作台] 已启动本机后台切分。');
   }catch{finish(null,Error('浏览器未能启动本机后台线程。请用新版 Chrome 或 Edge 打开工作台。'))}
  }
  if(delay)timer=setTimeout(launch,delay);else launch();
 });
}
$('stopSplit').onclick=()=>{
 if(!activeSplit)return;
 activeSplit();
 refresh();
 $('stats').textContent='';
 splitState('stopped');
 showSplit($('splitProgress').value,'已取消切分','可沿用当前设置重新切分，或选择另一份原文。');
 $('state').textContent='已取消';
 console.info('[游戏翻译工作台] 后台切分已取消。');
};
$('retrySplit').onclick=()=>configure();
