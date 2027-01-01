// Scan in file order. Retain only the current string, a compact index of key
// offsets and the ranges to copy. Nothing is emitted until the entire file passes.
async function splitLargeJSON(file,emit,progress=()=>{}){
 const chunk=1048576,target=20*chunk,limit=projectLimits.source;
 if(file.size>volumeLimits.source)throw Error('分卷原文不能超过 512 MiB。');
 if(!file.size)throw Error('这份 JSON 没有键值条目。');
 const sig=new Uint8Array(await file.slice(0,3).arrayBuffer());
 const mode=sig[0]===255&&sig[1]===254?'utf-16le':sig[0]===254&&sig[1]===255?'utf-16be':'utf-8';
 const width=mode==='utf-8'?1:2;
 const bom=width===2?2:sig[0]===239&&sig[1]===187&&sig[2]===191?3:0;
 const decoder=new TextDecoder(mode,{fatal:true,ignoreBOM:true});
 const ranges=[];
 let count=0,start=0,previous=0,rows=0;
 function finishPair(end,last){
  // A cut removes exactly one comma. Whitespace on either side belongs
  // to the neighbouring ranges, as do the original outer braces and BOM.
  const tail=last?0:width;
  if(rows&&(rows>=volumeLimits.perVolume||end-start+(start?bom+width:0)+tail>target)){
   ranges.push({start,end:previous,count:rows});
   start=previous+width;rows=0;
  }
  if(end-start+(start?bom+width:0)+tail>limit)tooLarge();
  count++;rows++;previous=end;
  if(last)ranges.push({start,end,count:rows});
 }
 function tooLarge(){
  throw Error('第 '+(count+1)+' 项连同周围格式超过 64 MiB，无法在保留完整条目的情况下分卷。');
 }
 // Two 32-bit words per occupied slot. Grow small shards independently
 // to avoid retaining every decoded key or resizing a file-sized hash table.
 // Zero is a safe empty offset because every key follows an opening brace.
 const tables=new Array(4096),used=new Uint32Array(tables.length);
 function place(table,hash,offset){
  const mask=table.length-1;
  let pos=hash*2&mask,matches;
  while(table[pos+1]){
   if(table[pos]===hash)(matches??=[]).push(table[pos+1]);
   pos=(pos+2)&mask;
  }
  table[pos]=hash;table[pos+1]=offset;
  return matches;
 }
 function remember(key,offset){
  let h=2166136261,g=0;
  for(let i=0;i<key.length;i++){
   const c=key.charCodeAt(i);
   h=Math.imul(h^c,16777619);g=Math.imul(g,31)+c;
  }
  const shard=(g^(g>>>16))&(tables.length-1);
  let table=tables[shard];
  if(!table)table=tables[shard]=new Uint32Array(16);
  if(++used[shard]*3>table.length){
   const old=table;
   table=tables[shard]=new Uint32Array(old.length*2);
   for(let i=0;i<old.length;i+=2)if(old[i+1])place(table,old[i],old[i+1]);
  }
  return place(table,(h^(h>>>16))>>>0,offset);
 }
 async function sameKey(offset,key){
  // A matching fingerprint is only a candidate. Re-read up to six JSON
  // characters per UTF-16 code unit, allowing alternate escape spellings.
  // Streaming mode tolerates a partial character beyond the closing quote.
  const length=Math.min(limit,(key.length*6+2)*width);
  const bytes=await file.slice(offset,offset+length).arrayBuffer();
  const raw=new TextDecoder(mode,{ignoreBOM:true}).decode(bytes,{stream:true});
  for(let i=1;i<raw.length;i++){
   if(raw[i]==='\\')i++;
   else if(raw[i]==='"')return JSON.parse(raw.slice(0,i+1))===key;
  }
  return false;
 }
 function invalid(){
  throw Error('第 '+(count+1)+' 项附近的 JSON 格式有误。仅支持单层 JSON 对象，原文和译文都应为字符串。');
 }
 // Decode strictly across chunk boundaries. Track byte positions separately
 // from JS string indices so each range can be copied straight from the Blob.
 let state='open',byte=bom,inside=false,escape=false,escaped=false,token='',offset=0;
 progress(0,0);
 for(let from=bom;from<file.size;from+=chunk){
  const end=Math.min(from+chunk,file.size);
  const bytes=await file.slice(from,end).arrayBuffer();
  let text;
  try{text=decoder.decode(bytes,{stream:end<file.size})}
  catch{throw Error('请使用 UTF-8 或带 BOM 的 UTF-16 原文。')}
  let begin=0;
  for(let i=0;i<text.length;i++){
   const c=text.charCodeAt(i),pos=byte;
   // The decoder never produces unpaired surrogates. Count a UTF-8
   // supplementary character as four bytes at the high surrogate.
   byte+=width===2?2:c<128?1:c<2048?2:c<0xd800||c>=0xe000?3:c<0xdc00?4:0;
   if(inside){
    if(c<32)invalid();
    if(escape){escape=false;continue}
    if(c===92){escape=escaped=true;continue}
    if(c!==34)continue;
    if(state==='key'||escaped){
     const raw=token+text.slice(begin,i+1);
     let value;
     try{value=escaped?JSON.parse(raw):raw.slice(1,-1)}catch{invalid()}
     if(state==='key'){
      const matches=remember(value,offset);
      if(matches)for(const prev of matches)if(await sameKey(prev,value))
       throw Error('第 '+(count+1)+' 项的键重复。请先修复，避免覆盖其他条目。');
     }
    }
    token='';inside=false;state=state==='key'?'colon':'comma';continue;
   }
   if(c===32||c===9||c===13||c===10)continue;
   if(state==='open'&&c===123)state='key';
   else if((state==='key'||state==='value')&&c===34){
    begin=i;offset=pos;inside=true;escaped=false;
   }else if(state==='colon'&&c===58)state='value';
   else if(state==='comma'&&c===44){finishPair(pos,false);state='key'}
   else if(state==='comma'&&c===125){finishPair(file.size,true);state='done'}
   else if(state==='key'&&!count&&c===125)throw Error('这份 JSON 没有键值条目。');
   else invalid();
  }
  if(byte-previous>limit+width)tooLarge();
  if(inside)token+=text.slice(begin);
  progress(Math.floor(95*end/file.size),count);
 }
 if(state!=='done'||byte!==file.size)invalid();
 tables.length=0;
 const punctuation=c=>new Uint8Array(width===1?[c]:mode==='utf-16le'?[c,0]:[0,c]);
 const prefix=new Blob([sig.slice(0,bom),punctuation(123)]),suffix=punctuation(125);
 const volumes=ranges.length;
 for(let i=0;i<volumes;i++){
  const range=ranges[i],head=i?prefix.size:0,tail=i+1<volumes?width:0;
  const parts=[file.slice(range.start,range.end)];
  if(head)parts.unshift(prefix);
  if(tail)parts.push(suffix);
  const blob=new Blob(parts,{type:'application/json'});
  await emit({blob,index:i+1,count:range.count,head,tail,mode});
  progress(95+Math.floor(5*(i+1)/volumes),count);
 }
 return {count,volumes,mode};
}
