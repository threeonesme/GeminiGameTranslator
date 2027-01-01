// Multiple spaces can occupy a protected P slot. Share only flags with
// the worker, never slot contents. Keep UTF-16 offsets stable for snippets.
function reviewSpacing(row){
 if(row.spacing)return row.spacing;
 if(!row.slots?.length)return;
 const flags=row.slots.map(s=>/^[ \t　]+$/.test(s));
 return flags.some(Boolean)?flags:undefined;
}
function reviewMatchText(text,row){
 if(!text?.includes('⟦P'))return text;
 const flags=reviewSpacing(row);
 return flags?text.replace(/⟦P(\d+)⟧/g,(m,n)=>flags[n-1]?' '.repeat(m.length):m):text;
}

// The glossary and masked rows stay untouched. Offsets are half-open UTF-16
// ranges in the original row, even when one glyph folds to several characters.
function createReviewMatcher(terms){
 const root=new Map(),folded=new Map();
 const japanese=/[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}ー]/u;
 const word=/^[\p{sc=Latin}\p{N}_]$/u;
 const han=/\p{sc=Han}/u,kana=/[\p{sc=Hiragana}\p{sc=Katakana}ー]/u;
 const atoms=/⟦[PN]\d+⟧|[ 　]+|.[\p{M}ﾞﾟ]*/gsu;
 function fold(raw){
  let out=folded.get(raw);
  if(out===undefined){
   // Normalize a kana together with its voicing mark. Retain small kana,
   // punctuation and long vowels. Only ordinary katakana have this offset.
   out=raw.normalize('NFKC').replace(/[A-Z]/g,c=>c.toLowerCase())
    .replace(/[ァ-ヶヽヾ]/g,c=>String.fromCharCode(c.charCodeAt(0)-96));
   if(raw.length<=2)folded.set(raw,out);
  }
  return out;
 }
 function split(text){
  const chars=[],starts=[],ends=[];
  let m,space=-1;
  while((m=atoms.exec(text))){
   const raw=m[0];
   if(raw[0]===' '||raw[0]==='　'){
    if(space<0)space=m.index;
    continue;
   }
   if(raw.startsWith('⟦N'))continue;
   if(raw.startsWith('⟦P')){
    // null cannot be a trie edge. The digits inside a slot are never indexed.
    chars.push(null);starts.push(m.index);ends.push(atoms.lastIndex);
    space=-1;continue;
   }
   for(const c of fold(raw)){
    if(space>=0){
     if(!japanese.test(chars.at(-1))||!japanese.test(c)){
      chars.push(' ');starts.push(space);ends.push(m.index);
     }
     space=-1;
    }
    chars.push(c);starts.push(m.index);ends.push(atoms.lastIndex);
   }
  }
  return {chars,starts,ends};
 }
 for(const term of terms){
  if(!term.source||/⟦[PN]\d+⟧/.test(term.source))continue;
  const {chars}=split(term.source);
  if(!chars.length)continue;
  let node=root;
  for(const c of chars){
   if(!node.has(c))node.set(c,new Map());
   node=node.get(c);
  }
  if(!node.has(''))node.set('',{choices:[],conflict:false});
  const group=node.get('');
  if(group.choices.length&&group.choices[0].target!==term.target)group.conflict=true;
  group.choices.push(term);
 }
 // A single glyph embedded in a compound (日光) is weak evidence for a
 // personal name (光). Don't penalize a following honorific such as さん.
 function embedded(chars,starts,ends,i){
  const same=han.test(chars[i])?han:kana.test(chars[i])?kana:null;
  return same&&(starts[i]===ends[i-1]&&same.test(chars[i-1])||
                ends[i]===starts[i+1]&&same.test(chars[i+1]));
 }
 return text=>{
  if(!root.size||!text)return [];
  const {chars,starts,ends}=split(text),hits=new Map();
  function record(term,kind,start,end){
   const prev=hits.get(term);
   if(!prev||prev.kind==='ambiguous'&&kind!=='ambiguous'){
    hits.set(term,{term,kind,start,end,count:1});
   }else if(prev.kind==='ambiguous'||kind!=='ambiguous'){
    prev.count++;
    if(kind==='exact'&&prev.kind==='variant')Object.assign(prev,{kind,start,end});
   }
  }
  let group,last;
  function scan(node,j){
   // An English line break may split a word or take the place of a space.
   // Try both paths only at that gap, and only along known trie prefixes.
   for(;node;j++,node=node.get(chars[j])){
    if(ends[j]===ends[j+1])continue;
    if(word.test(chars[j])&&word.test(chars[j+1])){
     if(ends[j]===starts[j+1])continue;
     if(node.has(' '))scan(node.get(' ').get(chars[j+1]),j+1);
    }
    const candidate=node.get('');
    if(!candidate||j<last)continue;
    if(j===last){
     const choices=group.choices.concat(candidate.choices);
     group={choices,conflict:choices.some(t=>t.target!==choices[0].target)};
    }else{
     group=candidate;last=j;
    }
   }
  }
  for(let i=0;i<chars.length;i++){
   const node=root.get(chars[i]);
   if(!node||starts[i]===starts[i-1]||
      ends[i-1]===starts[i]&&word.test(chars[i])&&word.test(chars[i-1]))continue;
   // Prefer the longest complete spelling from this position. Never start
   // or end part-way through a compatibility character expanded by NFKC.
   group=null;last=-1;
   scan(node,i);
   if(!group)continue;
   const start=starts[i],end=ends[last],raw=text.slice(start,end);
   const exact=group.choices.find(t=>t.source===raw);
   const first=exact||group.choices[0];
   const unsure=group.conflict||last===i&&embedded(chars,starts,ends,i);
   record(first,unsure?'ambiguous':exact?'exact':'variant',start,end);
   if(group.conflict)for(const t of group.choices)if(t!==first)record(t,'ambiguous',start,end);
   i=last;
  }
  return [...hits.values()];
 };
}
