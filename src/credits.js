// All ranges index the original string in UTF-16. Only fold single code units;
// NFKC can change the length and would make non-ASCII offsets unreliable.
function creditFold(s){
 return s.replace(/[！-～]/g,c=>String.fromCharCode(c.charCodeAt(0)-0xfee0));
}
function addressSpans(s){
 if(!s||!/[.．:：@＠hHｈＨ]/.test(s))return [];
 const text=creditFold(s),ranges=[];
 // Bare host names need a plausible TLD. A dot alone is common in script
 // expressions, asset names and version numbers. Bound each DNS label.
 const start=/(?:https?|ftps?):\/{0,2}|mailto:|(?<![A-Za-z0-9_@.-])(?:[a-z0-9_+%-][a-z0-9_.+%-]{0,63}@)?(?:www\.[a-z0-9-][a-z0-9.-]*|(?:[a-z0-9][a-z0-9-]{0,62}\.)+(?:com|net|org|jp|me|io|info|co|us|uk|cn|tw|hk|kr|fr|de|it|ca|ru|au|tv|to|cc|ly|be|biz|ne|edu|gov|ac|site|online|blog|work|dev|games|cloud|xyz|one|pro|art|store|shop|studio|digital|link|space|wiki|moe|tech|live|world|test|example|invalid))(?![A-Za-z0-9_-]|\.[a-z0-9])|(?<![a-z0-9_])https?(?=[\s)】」』]*$)/gim;
 let hit;
 while((hit=start.exec(text))){
  let a=hit.index,b=start.lastIndex;
  const prefix=hit[0],scheme=/^(?:(?:https?|ftps?):|mailto:)/i.test(prefix);
  if(/^https?$/i.test(prefix)&&a>0&&!/[(\s【「『:]/.test(text[a-1]))continue;
  if(!scheme&&/^(?:this|window|document|obj|console|self|globalThis|module)\./i.test(prefix))continue;
  // Shader vector swizzles such as "res.xyz = ..." are common game assets.
  if(!scheme&&/\.xyz$/i.test(prefix)&&/^\s*(?:[=*+;]|-=)/.test(text.slice(b,b+12)))continue;
  if(!scheme&&a>=2&&text.slice(a-2,a)==='//')a-=2;
  if(!scheme&&a>0&&text[a-1]===':'&&text[a]==='/')a--;
  if(scheme||/[/?#:]/.test(text[b]||'')){
   // Non-ASCII domains and paths are common on Japanese credit screens.
   // Do not swallow a Japanese sentence after an ordinary ASCII host.
   const idn=scheme&&/^[\p{L}\p{N}.-]*[^\x00-\x7f][\p{L}\p{N}-]*\.[\p{L}\p{N}-]+/u.test(text.slice(b,b+255));
   let pairs=0,path=false;
   for(;b<text.length;b++){
    const c=text[b];
    if(c==='('){pairs++;continue}
    if(c===')'){if(!pairs)break;pairs--;continue}
    if(/[/?#]/.test(c))path=true;
    if(path&&/[をへにかではの]/.test(c)&&/^(?:を|へ|に|から|では?|は|の)(?:クリック|ご?覧|見て|確認|参照|開|移動|アクセス|ダウンロード|登録|詳細|お知|使|選|利用|入力|コピー|チェック|どうぞ)/u.test(text.slice(b,b+16)))break;
    if((path||idn)&&/[\p{L}\p{M}\p{N}]/u.test(c))continue;
    if(!/[a-z0-9._~:/?#@!$&'*+,;=%-]/i.test(c))break;
   }
  }
  while(b>a&&/[.,;!?'"]/.test(text[b-1]))b--;
  if(b>a)ranges.push([a,b]);
  start.lastIndex=Math.max(start.lastIndex,b);
 }
 return ranges;
}
function hasAddress(s){return addressSpans(s).length>0}

function detectCredits(lines){
 // Split physical lines separately: a key may contain a previous host, an
 // author and an unfinished scheme, or a real sentence beside an attribution.
 const out=new Array(lines.length).fill(null),pieces=[];
 const heading=/^(?:クレジット|スタッフロール|制作協力|使用素材|素材提供|素材協力|スペシャルサンクス|special\s+thanks|credits?|著作権|版权|版權|鸣谢|鳴謝|素材|音楽|効果音|画像素材|BGM|SE)$/i;
 const byline=/^(?:(?:制作|製作|作者|原作|提供|著作|著作者|素材(?:提供|協力)?|画像素材|音楽|楽曲|作曲|作詞|声優|ボイス|イラスト|キャラクターデザイン|プラグイン|グラフィック|効果音|背景素材|シナリオ|協力|鸣谢|鳴謝|美术|製作者|作者名|版权|版權|作者署名|素材作者|special\s+thanks)(?:\s*[:|]\s*|\s+)|(?:creator|illustration|music|author|art|sound|credits?|graphics|BGM|SE|CV)\s*:\s*|(?:written|illustrated|created|developed|music|graphics|art|sound|design|made)\s+by\s+)\S/i;
 const legal=/^(?:©|Ⓒ|\(\s*c\s*\)|copyright\b|all rights reserved\b|版权所有|版權所有|著作権[者表記]*\s*[:©]|(?:license|licence|ライセンス|许可证)\s*:\s*\S|(?:MIT|Apache|BSD|GNU|Creative Commons)\s+licen[cs]e\b|CC[- ](?:BY|0)(?:[- ](?:NC|ND|SA))*\b)/i;
 const speech=/[!?、。「」…]|(?:です|ます|する|した|ください|下さい|だよ|だろ|について|こちら|ダウンロード|クリック|アクセス|確認|参照|開く|詳細|下载|点击|请看|更多|详情|查看|访问|链接)|\b(?:visit|click|read|see|open|go to|download|follow)\b/i;
 for(let i=0;i<lines.length;i++){
  const line=lines[i];
  if(!line)continue;
  for(const part of line.matchAll(/[^\r\n]+/g)){
   const raw=part[0],s=creditFold(raw).trim();
   if(!s)continue;
   const spans=addressSpans(raw);
   let plain='',last=0;
   for(const [a,b] of spans){plain+=raw.slice(last,a);last=b}
   plain=creditFold(plain+raw.slice(last)).trim();
   let left=0,right=plain.length;
   while(left<right&&/[\s*#◆◇■□★☆【】─―・\-]/.test(plain[left]))left++;
   while(right>left&&/[\s*#◆◇■□★☆【】─―・\-:]/.test(plain[right-1]))right--;
   const label=plain.slice(left,right);
   const short=plain.length<=120,head=short&&heading.test(label);
   const named=short&&/(?:様|さま|氏|先生)\s*(?:\([^)]{0,36}\)?)?$/.test(plain);
   const prose=speech.test(plain);
   const signed=short&&byline.test(label)&&!prose&&!/^(?:音楽|効果音|BGM|SE|music|sound)\s*:?\s*(?:[0-9%]+|音量|ボリューム|volume|on|off)$/i.test(label);
   const copyright=legal.test(label)||short&&/(?:\ball rights reserved\.?$|(?:©|Ⓒ|\(c\))\s*(?:19|20)\d\d\b)/i.test(label);
   const linkOnly=spans.length&&(!/[\p{L}\p{N}]/u.test(plain)||/^(?:URL|web(?:site)?|HP|ホームページ|サイト)\s*[:(]?\s*\)?$/i.test(plain));
   const credit=copyright||signed||named&&spans.length&&(!prose||/様\s*\($/.test(plain)&&!/[!?「」]/.test(plain));
   const attribution=named&&!prose&&!/^(?:お?[父母兄姉爺婆嬢客]|王|女王|殿|姫|神|ご?主人|皆)?(?:様|さま|氏|先生)$/.test(label);
   pieces.push({i,start:part.index,end:part.index+raw.length,spans,credit:!!credit,head,attribution,linkOnly,
    bracket:short&&spans.length&&!prose&&/\(\s*\)?$/.test(plain),
    bareName:short&&plain.length<=45&&!prose&&/^(?:[@*・\-]\s*)?[\p{L}\p{N}_ー・.' -]+$/u.test(plain)});
  }
 }
 const anchor=p=>!!p&&(p.credit||p.linkOnly||p.bracket);
 // Require direct evidence on either side. Do not propagate a protected state
 // along the file: story dialogue frequently follows a credits block.
 for(let k=0;k<pieces.length;k++){
  const p=pieces[k],prev=pieces[k-1],next=pieces[k+1];
  const near=anchor(prev)||anchor(next);
  const credit=p.credit||p.head&&near||p.bracket&&near||
   p.attribution&&(prev?.head||anchor(prev)&&anchor(next))||
   p.bareName&&prev?.head&&anchor(next);
  const whole=credit||p.linkOnly;
  if(!whole&&!p.spans.length)continue;
  const i=p.i,entry=out[i]??={kind:'url',reason:'网址或网址片段',spans:[]};
  if(credit){entry.kind='credit';entry.reason='版权或素材署名'}
  if(whole)entry.spans.push([p.start,p.end]);
  else for(const [a,b] of p.spans)entry.spans.push([p.start+a,p.start+b]);
 }
 for(let i=0;i<out.length;i++){
  const entry=out[i];if(!entry)continue;
  let cursor=0,mixed=false;
  for(const [a,b] of entry.spans){
   if(/[\p{L}\p{N}]/u.test(lines[i].slice(cursor,a)))mixed=true;
   cursor=b;
  }
  if(mixed||/[\p{L}\p{N}]/u.test(lines[i].slice(cursor))){
   entry.kind='mixed';entry.reason='正文中含网址或署名';
  }else entry.spans=[[0,lines[i].length]];
 }
 return out;
}
