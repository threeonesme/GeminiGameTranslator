// Ren'Py's translation generator emits the source as comments before the
// translated statements. Only edit the interior of an unambiguous literal.
// Keep raw string escapes and UTF-16 offsets into the untouched source file.
function renpyStatement(code,offset,line,strings){
 const prefix=strings?/^(old|new)[ \t]+/:/^[\p{L}_][\p{L}\p{N}_.]*(?:[ \t]+(?:@|-?[\p{L}_][\p{L}\p{N}_]*))*[ \t]+/u;
 const head=prefix.exec(code);
 if(strings&&!head)return null;
 let begin=head?head[0].length:0;
 if(!strings&&/^(?:old|new|define|default|python|init|style|label|return|call|jump|if|elif|while|for|show|hide|scene|image|voice|play|queue|stop|window|screen|text|menu|pause|with|translate)\b/.test(code))return null;
 const literal=/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/uy;
 literal.lastIndex=begin;
 let token=literal.exec(code);
 if(!token)return null;
 // A literal speaker name precedes the actual dialogue in "Name" "Text".
 if(!strings&&!begin){
  const second=/^[ \t]+(?=["'])/.exec(code.slice(literal.lastIndex));
  if(second){
   begin=literal.lastIndex+second[0].length;
   literal.lastIndex=begin;
   token=literal.exec(code);
   if(!token)return null;
  }
 }
 const tail=code.slice(literal.lastIndex).trim().replace(/#.*/,'').trimEnd();
 if(strings?tail:!/^(?:nointeract\b\s*)?(?:id\s+[\p{L}\p{N}_.]+\s*)?(?:with\s+[\p{L}_][\p{L}\p{N}_.]*)?$/u.test(tail))return null;
 const start=offset+begin+1,base=token[0].slice(1,-1);
 // The translated speaker may already have a localized display name.
 const role=begin&&!head?'"':code.slice(0,begin).trimEnd();
 return {prefix:role,tail,base,start,end:start+base.length,line,quote:token[0][0]};
}

// Track continued literals even outside translation blocks. A line looking
// like a translate header inside Python text must never become an edit target.
function renpyContinuedQuote(code,quote){
 for(let i=0;i<code.length;i++){
  const c=code[i];
  if(c==='\\'){i++;continue}
  if(quote){
   if(code.startsWith(quote,i)){i+=quote.length-1;quote=''}
  }else if(c==='#')break;
  else if(c==='"'||c==="'"){
   quote=code.startsWith(c.repeat(3),i)?c.repeat(3):c;
   i+=quote.length-1;
  }
 }
 return quote;
}

function renpyParse(text){
 const records=[],languages=new Set(),skipped=[];
 let block=null,continued='',line=0;
 function skip(line,reason){skipped.push({line,reason})}
 function add(source,target,kind){
  const {base,start,end,line,quote}=target;
  records.push({key:source.base,base,start,end,line,quote,kind});
 }
 function finish(){
  if(!block)return;
  const {strings,pending,sources,targets,unsafe}=block;
  if(strings){
   if(pending)skip(pending.line,'old 缺少配对的 new');
  }else if(unsafe||sources.length!==targets.length||
   sources.some((s,i)=>s.prefix!==targets[i].prefix||s.tail!==targets[i].tail)){
   skip(unsafe||block.line,'对白含复杂语句，或原文与译文的角色、属性或条数不匹配');
  }else targets.forEach((target,i)=>add(sources[i],target,'say'));
  block=null;
 }
 for(const m of text.matchAll(/([^\r\n]*)(?:\r\n?|\n|$)/g)){
  if(!m[0])break;
  line++;
  const raw=m[1],code=raw.trimStart(),before=continued;
  continued=renpyContinuedQuote(code,continued);
  const indent=raw.length-code.length,offset=m.index+indent;
  if(!before&&code&&code[0]!=='#'&&(!indent||line===1&&raw[0]==='\uFEFF'&&indent===1)){
   finish();
   const header=/^translate[ \t]+([\p{L}\p{N}_-]+)[ \t]+([\p{L}\p{N}_.-]+)[ \t]*:[ \t]*(?:#.*)?$/u.exec(code);
   if(!header||/^(?:python|style|screen|init)$/.test(header[2]))continue;
   languages.add(header[1]);
   block={line,strings:header[2]==='strings',sources:[],targets:[],pending:null,indent:0};
   continue;
  }
  if(!block||!code||!indent)continue;
  const comment=code[0]==='#';
  if(comment&&!before&&block.strings)continue;
  if(!comment&&!block.indent)block.indent=indent;
  const unsafe=before||continued||(!comment&&block.indent!==indent);
  if(block.strings){
   const item=unsafe?null:renpyStatement(code,offset,line,true);
   if(item&&item.prefix==='new'&&block.pending){
    add(block.pending,item,'strings');block.pending=null;
   }else{
    if(block.pending)skip(block.pending.line,'old 缺少配对的 new');
    block.pending=item&&item.prefix==='old'?item:null;
    if(!block.pending&&!before)skip(line,'未配对或非常规的 old/new 语句');
   }
  }else{
   if(unsafe){block.unsafe||=line;continue}
   const statement=comment?code.slice(1).trimStart():code;
   // Voice filenames / voice sustain may be generated before a say, or
   // in their own block. They are never translation strings.
   if(/^(?:nvl[ \t]+clear|voice[ \t]+(?:sustain|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'))\s*(?:#.*)?$/.test(statement))continue;
   const item=renpyStatement(statement,offset,line,false);
   if(item)(comment?block.sources:block.targets).push(item);
   else if(!comment)block.unsafe||=line;
  }
 }
 finish();
 return {records,languages:[...languages],skipped};
}

function renpyMask(record){
 const text=record.key,slots=[];
 const token=/\\r\\n|\\(?:u[\da-fA-F]{4}|U[\da-fA-F]{8}|x[\da-fA-F]{2}|.)|\[\[|\{\{|\{[^{}]*\}|[{}\]]|%(?:\([^()]+\))?[+#0-9.-]*[a-zA-Z%]|\t+|[ \u3000]{2,}/uy;
 let masked='',from=0;
 for(let p=0;p<text.length;){
  token.lastIndex=p;
  let end;
  if(token.test(text))end=token.lastIndex;
  else if(text[p]==='['){
   // Interpolation may contain nested lookups, e.g. [items[index]!q].
   let depth=1;
   end=p+1;
   while(end<text.length&&depth){
    const c=text[end++];
    if(c==='[')depth++;
    if(c===']')depth--;
   }
  }else{p++;continue}
  const slot=text.slice(p,end);
  slots.push(slot);
  masked+=text.slice(from,p)+(/^\\[rn]/.test(slot)?'⟦N':'⟦P')+slots.length+'⟧';
  from=p=end;
 }
 return {masked:masked+text.slice(from),slots};
}

function renpyInvalid(text,value){
 const plain=text.replace(/⟦[PN]\d+⟧/g,'');
 return /[\\[\]{}⟦⟧\t]|%(?:\([^()]+\))?[+#0-9.-]*[a-zA-Z%]/.test(plain)||
  /[\x00-\x08\x0A-\x1F\x7F\u2028\u2029\uFFFD\uD800-\uDFFF]/u.test(value);
}

function renpyEncode(record,value){
 // Existing escape pairs are protected slots. Only new delimiters require
 // escaping, including when a source and its translation use different quotes.
 if(/[\x00-\x08\x0A-\x1F\u2028\u2029]/.test(value))throw Error('Ren’Py 译文含非法换行或控制字符。');
 return value.replace(/\\.|["']|\\$/gu,s=>s===record.quote||s==='\\'?'\\'+s:s);
}
