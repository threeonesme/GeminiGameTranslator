// A glossary is a UTF-8, single-line TSV. Keep Japanese spelling intact, even
// where width or case variants might be intentional names in the same game.
const glossaryHeader='原文\t译名\t备注';
// Aliases use the same three columns as old manual entries. Keep the owner
// in the key, even when two characters share both a nickname and its translation.
function aliasOwner(t){
 const m=/^别名\s*·\s*(.*)$/u.exec((t.note||'').trim());
 return m?m[1].trim():null;
}
function glossaryKey(t){
 const owner=aliasOwner(t);
 return t.source+'\t'+t.target+(owner===null?'':'\t'+owner);
}
function combineGlossary(existing=[],addition=[]){
 const bySource=new Map(),conflicts=[],seenPairs=new Set(),errors=[];
 let index=0;
 for(const rows of [existing,addition])for(const row of rows){
  index++;
  if(row===null)continue; // Blank lines and headers still count for diagnostics.
  const fields=[row?.source,row?.target,row?.note??''];
  if(fields.some(v=>typeof v!=='string'||/[\u0000-\u001f\u007f\u2028\u2029\ufffd]/u.test(v))){
   errors.push('第 '+index+' 行需要用制表符分隔的原文和译名，可附一列备注。');continue;
  }
  const [source,target,note]=fields.map(v=>v.trim());
  if(!source||!target){
   errors.push('第 '+index+' 行缺少原文或译名。');continue;
  }
  if(source.length>128||target.length>128||note.length>256){
   errors.push('第 '+index+' 行过长，原文和译名各限 128 字符，备注限 256 字符。');continue;
  }
  const pair=glossaryKey({source,target,note});
  if(seenPairs.has(pair))continue;
  seenPairs.add(pair);
  const current=bySource.get(source);
  if(current)conflicts.push({source,target,note,existingTarget:current.target,existingNote:current.note});
  else bySource.set(source,{source,target,note});
 }
 return {terms:[...bySource.values()],conflicts,errors};
}
function parseGlossary(text){
 let first=true;
 const rows=String(text).replace(/^\uFEFF/,'').split(/\r\n?|\n/).map(line=>{
  if(!line.trim())return null;
  const cols=line.split('\t');
  const header=first&&/^(?:原文\t译名(?:\t备注)?|source\ttarget(?:\tnote)?)$/i.test(cols.map(v=>v.trim()).join('\t'));
  first=false;
  if(header)return null;
  if(cols.length!==2&&cols.length!==3)return {};
  return {source:cols[0],target:cols[1],note:cols[2]||''};
 });
 return combineGlossary([],rows);
}
function formatGlossary(terms){
 const valid=combineGlossary([],terms);
 if(valid.errors.length)throw Error(valid.errors[0]);
 if(valid.conflicts.length)throw Error('同一原文有多个译名，请确认后再导出术语表。');
 return [glossaryHeader,...valid.terms.map(t=>[t.source,t.target,t.note].join('\t')),''].join('\r\n');
}

// Old projects may not have a TSV. Offer possible names for explicit review,
// never whole dialogue, masked control codes or entries with competing readings.
function collectTermCandidates(job,base){
 const candidates=new Map();
 function offer(source,target,kind){
  if(!/^[\p{sc=Han}\p{sc=Katakana}\p{sc=Hiragana}々ー・]{2,16}$/u.test(source)||
     !/^[\p{sc=Han}·・]{1,20}$/u.test(target)||source===target)return;
  if(!candidates.has(source))candidates.set(source,{source,target,note:'候选 · '+kind});
  else if(candidates.get(source)?.target!==target)candidates.set(source,null);
 }
 for(const r of job.rows){
  if(r.localOnly||r.migration||!base.found.has(r.n)||base.recommended?.has(r.n))continue;
  const s=r.masked,t=base.masked?.get(r.n)??base.found.get(r.n).trim();
  const a=/^【([^】\r\n]{2,16})】/u.exec(s),b=/^【([^】\r\n]{1,20})】/u.exec(t);
  if(a&&b){offer(a[1],b[1],'说话人');continue}
  if(r.slots.length||s.length>16||t.length>20)continue;
  const evidence=job.kv&&job.records[r.i/2]?.role;
  if(evidence?.code||evidence?.asset)continue;
  const field=evidence?.ui||'';
  const entry=/^(Actors|Enemies|Weapons|Armors|Skills|States|Items|Classes)\.json · \[\d+\]\.(?:name|nickname)$/i.exec(field);
  if(entry)offer(s,t,entry[1].toLowerCase()==='actors'?'角色名':'数据库名称');
  else if(/^Map\d+\.json · displayName$/i.test(field))offer(s,t,'地图名');
  else if(/^[\p{sc=Katakana}][\p{sc=Katakana}ー・]{1,15}$/u.test(s)&&
          !/^(?:セーブ|ロード|スタート|オプション|キャンセル|アイテム|スキル|メニュー|ゲームオーバー|ステータス|タイトル|レベル|ヘルプ|ニューゲーム|コンティニュー)$/u.test(s))
   offer(s,t,'片假名名称');
 }
 return cleanProjectTerms(job,[...candidates.values()].filter(Boolean));
}
