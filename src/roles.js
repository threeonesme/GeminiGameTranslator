// Optional RPG Maker MV/MZ evidence. Never run scripts, open references, or
// retain database records. The result contains only matching keys and field paths.
async function readRpgRoles(files,keySet){
 const roles=new Map(), selected=[], ids=new Set();
 const MB=1024*1024, single=32*MB, total=256*MB;
 const recognized=/^(system|actors|armors|classes|commonevents|enemies|items|skills|states|troops|weapons|animations|animationsmv|tilesets|mapinfos|map(\d{1,6}))\.json$/i;
 const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
 const arr=x=>Array.isArray(x)?x:[];
 let ignored=0, declared=0, folder='', longest=0;
 for(const k of keySet)if(typeof k==='string'&&k.length>longest)longest=k.length;
 for(const f of Array.from(files||[])){
  const path=String(f?.webkitRelativePath||f?.name||'').replace(/\\/g,'/');
  const name=String(f?.name||'').split(/[\\/]/).pop();
  const match=recognized.exec(name);
  if(!match){ignored++;continue}
  const type=match[2]?'map':match[1].toLowerCase();
  const id=type==='map'?'map'+Number(match[2]):type;
  const dir=path.slice(0,path.lastIndexOf('/')+1).toLowerCase();
  if(ids.has(id))throw Error('重复选择了 '+name+' 或同编号的文件。请只选择一个游戏版本的 data 文件。');
  if(dir&&folder&&dir!==folder)throw Error('检测到多个数据目录。请只选择同一游戏同一版本 data 目录中的 JSON。');
  if(dir)folder=dir;
  ids.add(id);
  if(ids.size>2048)throw Error('识别到超过 2,048 个游戏数据文件，请缩小选择范围。');
  const size=Number(f.size||0);
  if(!Number.isFinite(size)||size<0||size>single)throw Error(name+' 的大小异常或超过 32 MB，请单独检查。');
  declared+=size;
  if(declared>total)throw Error('游戏数据合计超过 256 MB，请优先选择 System、物品、角色及相关地图文件。');
  selected.push({f,name,type,id});
 }
 // Stable first citation per role, regardless of the order of the file picker.
 selected.sort((a,b)=>(a.type!=='system')-(b.type!=='system')||a.id.localeCompare(b.id,'en'));
 let loaded=0;
 for(const {f,name,type} of selected){
  let data;
  try{
   let text;
   if(typeof f.arrayBuffer==='function'){
    const bytes=await f.arrayBuffer();
    loaded+=bytes.byteLength;
    if(bytes.byteLength>single||loaded>total)throw Error();
    text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
   }else{
    text=await f.text();
    const size=new TextEncoder().encode(text).length;
    loaded+=size;
    if(size>single||loaded>total)throw Error();
   }
   data=JSON.parse(text.replace(/^\uFEFF/,''));
  }catch{
   throw Error(name+' 读取失败。请检查文件大小和 UTF-8 JSON 格式，使用未压缩的 RPG Maker MV/MZ 数据文件。');
  }
  function invalid(){throw Error(name+' 的结构与 RPG Maker MV/MZ 数据不符，请检查游戏版本及所选文件。')}
  function add(value,role,field){
   if(typeof value!=='string'||!keySet.has(value)||!value.trim())return;
   let info=roles.get(value);
   if(!info){info={};roles.set(value,info)}
   if(!info[role])info[role]=name+' · '+field;
  }
  function fields(o,p,names,role='ui'){
   for(const k of names)add(o?.[k],role,p+k);
  }
  function group(o,p,role='ui'){
   if(Array.isArray(o))o.forEach((s,i)=>add(s,role,p+'['+i+']'));
   else if(obj(o)){
    for(const k of Object.keys(o)){
     const path=/^[a-zA-Z_]\w{0,69}$/.test(k)?p+'.'+k:p;
     add(o[k],role,path);
    }
   }
  }
  function sound(audio,p){add(audio?.name,'asset',p+'.name')}
  function move(c,p){
   const args=arr(c?.parameters);
   if(c?.code===41)add(args[0],'asset',p+'.parameters[0]');
   if(c?.code===44)sound(args[0],p+'.parameters[0]');
   if(c?.code===45)add(args[0],'code',p+'.parameters[0]');
  }
  function route(r,p){arr(r?.list).forEach((c,i)=>move(c,p+'.list['+i+']'))}
  function events(commands,p){
   // A dialogue block ends at a new 101/105 command, even when another
   // message immediately follows. Check individual lines and whole blocks.
   let run;
   function flush(){
    if(run&&run.lines.length>1&&run.length<=longest){
     for(const sep of ['\n','\r\n','\r'])add(run.lines.join(sep),run.role,run.field+' 起多行');
    }
    run=null;
   }
   arr(commands).forEach((c,i)=>{
    const code=c?.code, a=arr(c?.parameters);
    const field=p+'.list['+i+']', arg=field+'.parameters';
    const put=(j,role)=>add(a[j],role,arg+'['+j+']');
    if((code===401||code===405||code===355||code===655)&&typeof a[0]==='string'){
     const role=code===401||code===405?'ui':'code';
     put(0,role);
     if(!run||run.next!==code||run.indent!==c.indent){
      flush();
      run={next:code===355?655:code,indent:c.indent,role,field,lines:[],length:0};
     }
     run.length+=a[0].length+(run.lines.length?1:0);
     if(run.length<=longest)run.lines.push(a[0]);
     return;
    }
    flush();
    switch(code){
     case 101:put(0,'asset');put(4,'ui');break;
     case 102:group(a[0],arg+'[0]');break;
     case 402:case 320:case 324:case 325:put(1,'ui');break;
     case 132:case 133:case 139:case 241:case 245:case 249:case 250:sound(a[0],arg+'[0]');break;
     case 140:sound(a[1],arg+'[1]');break;
     case 205:route(a[1],arg+'[1]');break;
     case 505:move(a[0],arg+'[0]');break;
     case 231:case 323:put(1,'asset');break;
     case 261:case 284:put(0,'asset');break;
     case 283:put(0,'asset');put(1,'asset');break;
     case 322:put(1,'asset');put(3,'asset');put(5,'asset');break;
     case 111:if(a[0]===12)put(1,'code');break;
     case 122:if(a[3]===4)put(4,'code');break;
     case 356:put(0,'code');break;
     case 357:put(0,'code');put(1,'code');group(a[3],arg+'[3]','code');break;
    }
   });
   flush();
  }
  function pages(o,p){
   arr(o?.pages).forEach((page,j)=>{
    const f=p+'.pages['+j+']';
    add(page?.image?.characterName,'asset',f+'.image.characterName');
    route(page?.moveRoute,f+'.moveRoute');
    events(page?.list,f);
   });
  }
  if(type==='system'){
   const ui=['gameTitle','currencyUnit'];
   const labels=['armorTypes','elements','equipTypes','skillTypes','weaponTypes'];
   const images=['battleback1Name','battleback2Name','battlerName','title1Name','title2Name'];
   const music=['battleBgm','defeatMe','gameoverMe','titleBgm','victoryMe','battleEndMe'];
   const vehicles=['airship','boat','ship'];
   if(!obj(data)||![...ui,...labels,...images,...music,...vehicles,'terms','sounds','advanced','versionId','locale'].some(k=>Object.hasOwn(data,k)))invalid();
   if(data.terms!=null&&!obj(data.terms)||data.sounds!=null&&!Array.isArray(data.sounds))invalid();
   fields(data,'',ui);
   for(const k of labels)group(data[k],k);
   for(const k of ['basic','commands','params','messages'])group(data.terms?.[k],'terms.'+k);
   fields(data,'',images,'asset');
   fields(data.advanced,'advanced.',['mainFontFilename','numberFontFilename'],'asset');
   for(const k of music)sound(data[k],k);
   for(const k of vehicles){
    sound(data[k]?.bgm,k+'.bgm');
    add(data[k]?.characterName,'asset',k+'.characterName');
   }
   arr(data.sounds).forEach((v,i)=>sound(v,'sounds['+i+']'));
  }else if(type==='map'){
   if(!obj(data)||!['events','displayName','bgm','bgs','battleback1Name','battleback2Name','parallaxName','tilesetId'].some(k=>Object.hasOwn(data,k)))invalid();
   if(data.events!=null&&!Array.isArray(data.events))invalid();
   add(data.displayName,'ui','displayName');
   fields(data,'',['battleback1Name','battleback2Name','parallaxName'],'asset');
   sound(data.bgm,'bgm');sound(data.bgs,'bgs');
   arr(data.events).forEach((event,i)=>pages(event,'events['+i+']'));
  }else{
   if(!Array.isArray(data)||data.some(v=>v!=null&&!obj(v)))invalid();
   data.forEach((v,i)=>{
    if(!v)return;
    const p='['+i+']';
    // Editor labels (map tree, event names, troop names, etc.) are not
    // evidence of what the player sees, so they are deliberately omitted.
    switch(type){
     case 'actors':
      fields(v,p+'.',['name','nickname','profile']);
      fields(v,p+'.',['faceName','characterName','battlerName'],'asset');break;
     case 'classes':add(v.name,'ui',p+'.name');break;
     case 'enemies':add(v.name,'ui',p+'.name');add(v.battlerName,'asset',p+'.battlerName');break;
     case 'armors':case 'items':case 'weapons':fields(v,p+'.',['name','description']);break;
     case 'skills':fields(v,p+'.',['name','description','message1','message2']);break;
     case 'states':fields(v,p+'.',['name','message1','message2','message3','message4']);break;
     case 'commonevents':events(v.list,p);break;
     case 'troops':pages(v,p);break;
     case 'tilesets':group(v.tilesetNames,p+'.tilesetNames','asset');break;
     case 'animations':case 'animationsmv':
      fields(v,p+'.',['animation1Name','animation2Name','effectName'],'asset');
      for(const k of ['timings','soundTimings'])arr(v[k]).forEach((t,j)=>sound(t?.se,p+'.'+k+'['+j+'].se'));
      break;
    }
   });
  }
 }
 return {roles,count:selected.length,ignored};
}
