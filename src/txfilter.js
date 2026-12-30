// Independent browser implementation of the deterministic selection steps.
// AiNiee 7.3.0 reader_util, GeneralTextFilter and MTool reader/writer.
// It does not ship a language model or a Magika classifier.
const aiExt=new Set('mp3 wav png jpg gif rar zip json ogg txt mps woff webp jpg) doc html bmp pic aac flac avi py c cpp js java css xml jpeg mov mkv flv'.split(' '));
const aiPrefix=/^(?:MapData\/|SE\/|BGS|0=|BGM\/|FIcon\/|<input type=|width:|<div |EV0|\\img)/;
const aiId=/^(?:(?=[\p{Nd}A-Za-zＡ-Ｚａ-ｚ_$]*[_$])(?=.*[\p{Nd}A-Za-zＡ-Ｚａ-ｚ])[\p{Nd}A-Za-zＡ-Ｚａ-ｚ_$]+|\[[\p{Nd}A-Za-zＡ-Ｚａ-ｚ_$]+\]|\{[\p{Nd}A-Za-zＡ-Ｚａ-ｚ_$]+\}|(?=.*\p{Nd})(?=.*[a-zA-ZＡ-Ｚａ-ｚ])[\p{Nd}a-zA-ZＡ-Ｚａ-ｚ]+|dummy)$/u;
const aiProperty=/(?<![\w$])(?:[a-z_$][a-z0-9_$]*|Math|Event|Date|JSON|Array|Object|Error|Number|String|Promise|RegExp|Window|Function|Map|Set|Reflect|Symbol|Node|URL|Proxy|Element|Document|File|Image|FormData|Blob|Intl|Buffer|WeakMap|WeakSet|React|Vue)(?:\.[a-z_$][a-z0-9_$]*)+/g;
function aiReason(key){
 const trim=key.trim();
 if(!trim||/^(?:\\[nr])$/.test(trim))return '空白或换行';
 if(aiId.test(trim))return '编号或标识符';
 if(/^\p{Nd}+$/u.test(trim))return '纯数字';
 if(!/[\p{L}\p{N}]/u.test(trim))return '纯符号';
 // Compute a disposable detection string. Never change the actual source.
 let t=trim.replace(/⟦EPUB_\d+⟧/g,'').replace(/\r\n?|\n/g,' ').replace(aiProperty,'')
   .replace(/\[[a-zA-Z][\w\p{L}]*(?:\s+[\w\p{L}]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s\]]+))*\s*\]/gu,
    x=>' '+[...x.matchAll(/=\s*(["'])(.*?)\1/g)].map(m=>m[2]).join(' ')+' ')
   .replace(/<[^:<>]+:([^<>]+)>/g,(_,x)=>aiId.test(x.trim())?' ':' '+x+' ')
   .replace(/<!--.*?-->|<\/?[a-z][^<>]*>/gi,'')
   .replace(/\\{1,2}[A-Za-zＡ-Ｚａ-ｚ]{1,2}\[\p{Nd}+\]|if\(.{0,16}[vs]\[\p{Nd}+\].{0,16}\)|\\n|[A-Za-zＡ-Ｚａ-ｚ]+\p{Nd}+(?!\p{Nd}*[A-Za-zＡ-Ｚａ-ｚ])/gu,' ')
   .replace(/[^\p{L}\p{N}_\s「」『』，。、〜？,.'-]/gu,'').replace(/\p{Nd}/gu,'')
   .replace(/([\s「」『』，。、〜？,.-])[\s「」『』，。、〜？,.-]*/gu,'$1 ').trim().replace(/\s+/gu,' ');
 const letters=t.match(/[\p{L}\p{N}]/gu);
 if(!letters)return '清理后无有效文字';
 if(letters.length<=5)t=t.replace(/[^\p{L}\p{N}\s]/gu,'').trim();
 if(aiId.test(t))return '清理后为标识符';
 const tail=trim.lastIndexOf('.');
 if(tail>=0&&aiExt.has(trim.slice(tail+1)))return '文件后缀';
 if(aiPrefix.test(key))return '保留前缀';
 return '';
}
function gameCode(key){
 const t=key.trim();
 if(/^(?:PB_|(?:[A-Z0-9]+_)+)(?:BGS|BGM|SE|ME|SFX)_/i.test(t)||/^(?:[A-Z]{2,}_){2,}[\p{L}]+(?:\s+[-\d.]+)*$/u.test(t))return '插件指令';
 if(/^(?:[^\s-]-[^\s-]){2,}$/u.test(t))return '字符范围';
 if(/(?:^|\s)(?:\$\s*)?(?:node|npm|cmd|python)\s+[^\r\n]*\.(?:js|bat|py)\b/im.test(t))return '命令行说明';
 if(kvProtected(t))return '资源或代码';
 return '';
}
function gameEnglish(rec,records){
 const s=rec.key.trim();
 // English labels embedded in Japanese prose, and conservative UI phrases.
 // Do not translate short sound/asset names mixed with numbered resources.
 if(!/^[A-Z][A-Za-z]+(?: [A-Za-z]+){0,4}[!?:.]?$/.test(s))return false;
 const i=rec.index,near=records.slice(Math.max(0,i-4),i+5);
 if(near.filter(x=>/^!?[A-Za-z_]+\d+$/.test(x.key)).length>=2)return false;
 if(/^(?:Save|Load|Quit|Exit|Options|Retry|New Game|Continue|Load Game|Save Game|Game Over|Loading Error|Failed to load:|Back|Cancel|Return to Title|Settings|Yes|No|Start Game|Resume|Main Menu|Title Screen|End Game|Inventory|Equipment|Level Up|Game Clear|Good END|Bad END|Happy END|True END|Normal END)$/i.test(s))return true;
 const context=x=>x&&hasCJK.test(x.key)&&x.key.length>=10;
 return s.includes(' ')&&(context(records[i-1])||context(records[i+1]))&&
   [records[i-1],records[i+1]].every(x=>x&&hasCJK.test(x.key));
}
function aiPlanMeta(rec,records,scope){
 rec.reason=aiReason(rec.key);
 rec.accepted=!rec.reason;
 rec.inTable=rec.accepted||rec.filled;
 if(!rec.accepted||scope==='smart')return;
 rec.kind=gameCode(rec.key)||(hasCJK.test(rec.key)?'日文与汉字':gameEnglish(rec,records)?'英文标题或界面':'其他非日文');
 if(scope==='safe'&&!['日文与汉字','英文标题或界面'].includes(rec.kind))rec.reason=rec.kind;
}
