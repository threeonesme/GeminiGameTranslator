let roleMap=new Map(),overrides=new Map(),referenceCount=0;
const skeleton=document.documentElement.cloneNode(true);
skeleton.querySelector('#seed').textContent='null';
function readProjectBytes(content){
 if(typeof content!=='string'||content.length>4*Math.ceil(projectLimits.source/3))throw Error('原文备份超过 64 MiB。');
 let bytes;
 if(typeof Uint8Array.fromBase64==='function')bytes=Uint8Array.fromBase64(content);
 else{
  const raw=atob(content);
  bytes=new Uint8Array(raw.length);
  for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);
 }
 if(bytes.length>projectLimits.source)throw Error('原文备份超过 64 MiB。');
 return bytes;
}
function encodeProjectBytes(bytes){
 if(typeof bytes.toBase64==='function')return bytes.toBase64();
 // Encode multiples of three separately, so padding only appears at the end.
 const chunks=[],size=3*8192;
 for(let i=0;i<bytes.length;i+=size)chunks.push(btoa(String.fromCharCode(...bytes.subarray(i,i+size))));
 return chunks.join('');
}
function projectState(){
 if(!job)throw Error('请先选择原文。');
 const content=encodeProjectBytes(repack(job.d,job.d.text));
 return {name:job.name,content,id:job.id,kv:!!job.kv,comic:!!job.comic,xunity:!!job.xunity,renpy:!!job.renpy,renpyRedo:!!job.renpyRedo,renpyLayout:job.d.layout,aliases:!!job.aliases,scope:job.scope||'jp',prior:prior?[...prior]:null,
  creditVersion:1,originalLayout:job.originalLayout,credits:[...job.credits],
  roles:[...roleMap],referenceCount,overrides:[...overrides],glossary:termState(),lines:job.maxLines,chars:job.maxChars,context:job.context,
  template:job.template,mode:$('jsonMode').value,trust:$('trust').checked,redo:$('redo').checked,onlyRef:$('onlyRef').checked};
}
function projectHTML(){
 const state=projectState();
 // Serialize only the local plan. Keep all user-controlled data in a JSON text node.
 const page=skeleton.cloneNode(true);
 page.querySelector('#seed').textContent=JSON.stringify(state).replace(/</g,'\\u003c').replace(/>/g,'\\u003e').replace(/&/g,'\\u0026');
 page.querySelector('title').textContent='合并与检查 · '+job.id;
 return '<!doctype html>\n'+page.outerHTML;
}
$('saveProject').onclick=()=>{
 try{save('本地合并页_'+job.id+'.html',projectHTML(),'text/html;charset=utf-8');
 $('msg').textContent='已保存本次分片设置。请把合并页留在本机，不要放入 Gemini 共享文件夹。'}
 catch(e){$('msg').textContent='保存失败。'+e.message}
};
$('loadRoles').onclick=()=>$('roleFiles').click();
$('roleFolderButton').hidden=!('webkitdirectory' in $('roleFolder'));
$('roleFolderButton').onclick=()=>$('roleFolder').click();
$('clearRoles').onclick=()=>{roleMap.clear();referenceCount=0;configure()};
$('roleFiles').onchange=$('roleFolder').onchange=async event=>{
 const field=event.currentTarget,fromFolder=field.id==='roleFolder';
 const files=Array.from(field.files);field.value='';
 if(!files.length||!job?.smart)return;
 const id=++cycle;
 $('roleNote').textContent='正在核对显示字段和资源名…';
 try{
  const selected=fromFolder?files.filter(f=>/^[^/]+\/[^/]+\.json$/i.test(f.webkitRelativePath.replace(/\\/g,'/'))):files;
  if(!selected.length)throw Error('当前目录没有 JSON。请直接选择含 System.json 的 data 文件夹。');
  const {roles,count,ignored}=await readRpgRoles(selected,new Set(job.records.map(r=>r.key)));
  if(id!==cycle)return;
  if(!count||!roles.size)throw Error('没有匹配的游戏字段。请选同一版本的 System.json、Items.json 或地图等游戏数据。');
  referenceCount=count;roleMap=roles;if(!await configure())return;
  if(ignored)$('roleNote').textContent+=' 跳过 '+ignored+' 个非标准文件。';
 }catch(e){if(id===cycle)$('roleNote').textContent='参考未更新。'+e.message}
};
function restoreSettings(v){
 referenceCount=v.referenceCount||0;
 roleMap=new Map(v.roles||[]);
 overrides=new Map(v.overrides||[]);
 prior=v.prior?new Map(v.prior):null;
 for(const k of ['lines','chars','context','template'])$(k).value=v[k];
 for(const k of ['trust','redo','onlyRef'])$(k).checked=!!v[k];
 $('kvScope').value=v.scope;$('jsonMode').value=v.mode;
 $('kind').value=v.scope==='smart'?'priority':'keep';
}
