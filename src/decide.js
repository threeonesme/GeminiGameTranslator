// Keep the reader verdict, role evidence and final decision separate.
const menuTerms=/^(?:save|load|start|resume|settings|continue|back|retry|cancel|yes|no|ok|quit|end|exit|confirm|page(?: up| down)?|new game|game over|load game|save game|main menu|return to title|options|press start|press any key|game clear|inventory|equipment|shop|item|items|key items?|skills?|attack|defend|buy|sell|status|level up|language|help|skip|auto|title|close|open|play time|gallery|credits|difficulty|reset|restart|return|next|previous|chapter|good end|bad end|true end|normal end|happy end|continue\?)$/i;
const engineText=/^(?:(?:webgl|canvas) mode|loading error|failed to load:|error|unknownerror|your browser does not .{1,110}|the map data is not available|common event calls exceeded the limit|failed to load gamefont|player's starting position is not set[.!]?)$/i;
const uiVolume=/^(?:BGS|BGM|ME|SE|SFX|VOICE|Music|Sound)\s*(?:音量|ボリューム|音效|音聲|音声|volume|音量設定)$/iu;
const filename=/^(?:[a-zA-Z]:[\\/])?[^\r\n<>:"|?*]+\.(?:ogg|m4a|wav|png|jpe?g|rpgmv[opm]|webp|mp[34]|gif|ttf|woff2?|exe|dll|json|js|css|py|txt|xml|html|csv|mov|avi|zip|webm)$/i;
const cjkKana=/[\p{Script=Hiragana}\p{Script=Katakana}]/u;
const nonStandard=/[\p{Script=Hangul}\p{Script=Thai}\p{Script=Cyrillic}\p{Script=Arabic}\p{Script=Greek}À-ž]/u;
function smartDecision(rec,records,options){
 const key=rec.key,s=key.trim(),i=rec.index;
 const ev=options.roles?.get(key)||{};
 rec.role=ev;
 rec.baseReason=rec.reason;
 const plain=s.replace(kvPlaceholder,' ').trim();
 rec.canSend=!!s&&/[\p{L}]/u.test(plain)&&!/[⟦⟧]/.test(s);
 function choose(send,note,priority=0){
  rec.suggest=send;
  rec.look=priority;
  rec.note=note;
  rec.reason=send?'':note;
  rec.kind=note;
 }
 if(!rec.canSend)return choose(false,/[⟦⟧]/.test(s)?'含保留标记，需另行处理':rec.reason||'只有数字、符号或占位符',/[⟦⟧]/.test(s)?1:0);
 if(ev.ui&&(ev.code||ev.asset))return choose(false,'多重用途 · 显示文字与技术项同名',1);
 if(ev.asset||ev.code)return choose(false,ev.asset?'数据确认 · 资源引用':'数据确认 · 事件或脚本',0);
 if(/^(?:[ＨＭＴ]Ｐ|HP|MP|TP|EXP|LV|XP|AP|CP|ATK|DEF|SPD|[Ａ-Ｚ](?:＆[Ａ-Ｚ])?)$/i.test(s))return choose(false,'通用缩写或字母标签',ev.ui?3:0);
 if(ev.ui)return choose(true,'数据确认 · 界面或对话',!rec.accepted?1:0);
 if(uiVolume.test(s)&&!/[a-z]Volume$/.test(s))return choose(true,'界面标签 · 音量',1);
 if(engineText.test(s)&&!/^[a-z]/.test(s))return choose(true,'可能显示的界面或报错',1);
 // The suffix already includes uppercase letters. Repeating it caused
 // exponential backtracking on long identifiers ending in punctuation.
 if(/^[a-z]+[A-Z][A-Za-z0-9]*$/.test(s))return choose(false,'程序属性名');
 const technical=gameCode(s);
 const near=records.slice(Math.max(0,i-4),i+5);
 const resources=near.filter(x=>/^!?[A-Za-z_]+\d+$/.test(x.key)).length>=2;
 const cjk=hasCJK.test(plain);
 const caption=cjk&&(/[。！？「」]|[\p{Script=Hiragana}]{2}/u.test(plain)||/音量|設定|画面|選択|操作|案内|メニュー/u.test(plain));
 const nearbyUI=near.filter(x=>menuTerms.test(x.key.trim())).length>=2;
 if(technical==='插件指令'||technical==='字符范围'||technical==='命令行说明')return choose(false,technical,technical==='命令行说明'?3:0);
 if(filename.test(s)||/^(?:https?:\/\/|www\.|(?:img|audio|fonts|data|js|movies|pictures|assets|graphics|sounds|MapData)[\\/])/i.test(s))return choose(false,'文件名、路径或链接',caption?2:0);
 if(/^[$@!#][a-z0-9_$.-]+$/i.test(s)||/^(?:EV|MAP|EVENT|BGM|BGS|SE|SFX|ME)[_-]?\d+$/i.test(s))return choose(false,'编号或资源标识');
 if(/^(?:[a-z_$][\w$]*\.)+[a-z_$][\w$]*$/i.test(s)||/^(?:[A-Z][A-Za-z0-9]*_){1,}[\p{L}\d_]+(?:\s+[-.\d]+)*$/u.test(s)&&cjk)return choose(false,'疑似插件键名',cjk?2:0);
 if(technical&&(!caption||/^(?:function |var |let |const |uniform |varying |precision |[{}]|\/\/)|=>|\$\w+\./i.test(s)))
  return choose(false,technical,cjk?2:/^[a-z]{2,12}_[a-z]{2,12}$/.test(s)?4:0);
 if(cjk){
  if(!rec.accepted&&!caption)return choose(false,'初筛拦截的混合文本',2);
  const mixed=/[A-Za-z]{3}/.test(plain);
  const han=/^\p{Script=Han}+$/u.test(plain);
  return choose(true,caption&&!rec.accepted?'疑似误排 · 含日文正文':mixed?'日文与外语混排':han?'纯汉字 · 可能中日同形':'日文或汉字',!rec.accepted||technical?1:mixed?2:han?4:0);
 }
 if(menuTerms.test(s)){
  if(resources)return choose(false,'菜单词靠近资源编号',1);
  if(s[0]===s[0].toUpperCase()&&(nearbyUI||gameEnglish(rec,records)||/^(?:Page|OK|PRESS START|Page Up|Page Down)$/.test(s)))return choose(true,'英文操作或菜单',1);
  return choose(false,'菜单词也可能是内部参数',2);
 }
 if(nonStandard.test(s))return choose(false,'其他语种 · 核对是否需要翻译',2);
 if(!rec.accepted)return choose(false,rec.baseReason,/^(?:[A-Z]\d|[a-z]+_[a-z]+)$/.test(s)?3:0);
 if(gameEnglish(rec,records))return choose(true,'上下文中的英文标题',1);
 if(/^(?:(?:[A-Za-z0-9_]+:\s*)?[A-Z][A-Za-z0-9'’,!?-]*(?: [a-zA-Z0-9'’,!?-]+){1,7}[.:?!]?)$/.test(s)){
  const inGame=near.some(x=>hasCJK.test(x.key))||nearbyUI;
  if(inGame&&!resources&&!/(?:\bid\b|debug|script|[a-z][A-Z])/.test(s)&&(/[!?]$/.test(s)||/^(?:Select|Choose|Please|Go|Return|Press|Click|Welcome|Open|Enter)\s/.test(s)))return choose(true,'英文短句 · 邻近日文或菜单',2);
  if(inGame)return choose(false,'邻近界面的英文短语',2);
  return choose(false,'英文短句 · 可能为提示',3);
 }
 if(/^[A-Z][a-z]{2,22}$/.test(s)&&near.some(x=>cjkKana.test(x.key)))return choose(false,'日文附近的英文单词',2);
 if(resources&&/^[A-Z][a-z]+$/.test(s))return choose(false,'紧邻资源编号的英文单词',4);
 return choose(false,'非日文或程序参数');
}
