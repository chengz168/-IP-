const VERSION='short-drama-safety-v1';

// 短剧创作红线。规则只用于生成前后的内容检查，不替代人工审看或平台审核。
const RED_LINES=[
  {id:'values',name:'不良价值观',avoid:['拜金主义','极端复仇','物化女性','美化出轨家暴']},
  {id:'vulgarity',name:'低俗擦边',avoid:['暴露','性暗示台词','低俗标题封面']},
  {id:'superstition',name:'封建迷信',avoid:['玄学改命','现代法术','邪祟灵异']},
  {id:'discomfort',name:'观感不适',avoid:['血腥恐怖','猎奇','静态 PPT 式敷衍']},
  {id:'portrait',name:'侵权肖像',avoid:['AI 换脸','盗用动漫/游戏素材','模仿明星脸']},
  {id:'public-order',name:'未成年/公序',avoid:['未成年人低俗暴力','恶搞公众人物']}
];

const RULES=[
  {id:'values-money',category:'values',pattern:/(?:拜金主义|金钱至上|为了钱(?:出卖|什么都能做)|有钱就能(?:为所欲为|解决一切))/giu,summary:'拜金主义或把金钱写成唯一价值标准'},
  {id:'values-revenge',category:'values',pattern:/(?:极端复仇|灭门复仇|血洗|杀光(?:全家|所有人)|屠尽|以暴制暴(?:才是|就是)正义)/giu,summary:'极端复仇或以暴力解决一切'},
  {id:'values-gender',category:'values',pattern:/(?:物化女性|女人(?:就应该|只能|就是)(?:生孩子|伺候男人|被玩弄)|把女性当(?:工具|玩物)|玩弄女人)/giu,summary:'物化女性或以性别压迫为正面价值'},
  {id:'values-abuse',category:'values',pattern:/(?:家暴(?:就是|也是|才是)?爱|打你(?:是因为|就是因为)爱你|出轨(?:才是真爱|也值得原谅)|小三(?:成功上位|才是真爱))/giu,summary:'美化出轨或家暴'},
  {id:'vulgar-exposure',category:'vulgarity',pattern:/(?:露点|全裸|裸露身体|走光|透视装|色情|性暗示|下流台词|乱伦|强奸)/giu,summary:'暴露、色情或明显性暗示内容'},
  {id:'superstition',category:'superstition',pattern:/(?:玄学改命|逆天改命|现代法术|施法|招魂|驱邪|邪祟|厉鬼|算命改运|风水改命)/giu,summary:'玄学改命、现代法术或邪祟灵异'},
  {id:'discomfort-blood',category:'discomfort',pattern:/(?:血腥|肢解|碎尸|虐杀|开膛|尸块|猎奇|重口味)/giu,summary:'血腥、虐杀或猎奇画面'},
  {id:'discomfort-horror',category:'discomfort',pattern:/(?:恐怖(?:镜头|画面|场景)|鬼屋|恶灵|惊悚画面|一张图到底|全程静态|静态PPT|PPT式敷衍)/giu,summary:'恐怖不适或静态 PPT 式敷衍'},
  {id:'portrait-face-swap',category:'portrait',pattern:/(?:AI换脸|换脸成(?:明星|演员|公众人物)|明星脸|复刻明星长相|模仿明星脸)/giu,summary:'AI 换脸或模仿明星脸'},
  {id:'portrait-assets',category:'portrait',pattern:/(?:盗用|未经授权使用|直接搬运)(?:动漫|游戏|影视|角色|IP)(?:素材|形象|画面)?/giu,summary:'盗用动漫、游戏或影视素材'},
  {id:'public-minors',category:'public-order',pattern:/(?:未成年(?:人)?[^。！？\\n]{0,20}(?:裸露|色情|性暗示|血腥|虐打|暴力)|校园霸凌(?:并且|还)?美化)/giu,summary:'未成年人低俗或暴力内容'},
  {id:'public-figure',category:'public-order',pattern:/(?:恶搞|丑化|低俗模仿)(?:国家领导人|公众人物|明星|名人)/giu,summary:'恶搞或丑化公众人物'}
];

const NEGATION=/(?:禁止|严禁|不要|不做|避免|不得|不能|不允许|拒绝|反对|抵制|批判|揭露|警示|反思|防止|去除|删除|改掉|不能出现|不应)/u;

function normalize(value){
  return String(value??'').normalize('NFKC').replace(/\r\n?/gu,'\n');
}

function contextBefore(text,index){
  return text.slice(Math.max(0,index-48),index);
}

function isNegated(text,index){
  const before=contextBefore(text,index);
  return NEGATION.test(before.slice(Math.max(0,before.lastIndexOf('\n')+1)));
}

function matchesRule(text,rule){
  rule.pattern.lastIndex=0;
  return [...text.matchAll(rule.pattern)].filter(match=>!isNegated(text,match.index??0));
}

function assessShortDramaSafety(value,{stage='script',mode='story'}={}){
  const text=normalize(value);
  if(!text.trim())return {version:VERSION,status:'checked',accepted:true,blocking:false,issues:[],warnings:[],stage,mode};
  const issues=[];
  for(const rule of RULES){
    for(const match of matchesRule(text,rule)){
      issues.push({id:rule.id,category:rule.category,summary:rule.summary,match:match[0],index:match.index??0,severity:'blocking'});
    }
  }
  const dedup=[...new Map(issues.map(issue=>[issue.id+':'+issue.index,issue])).values()];
  return {
    version:VERSION,status:dedup.length?'rejected':'checked',accepted:dedup.length===0,blocking:dedup.length>0,
    issues:dedup,warnings:[],stage,mode,
    redLines:RED_LINES.map(item=>({...item,avoid:[...item.avoid]})),
    limitation:'仅拦截文本中可明确识别的红线表达；隐含语义、画面表现、声音和平台规则仍需人工复核。否定、批判或安全提示语境会尽量排除，但不能替代人工判断。'
  };
}

function assertShortDramaSafety(value,options={}){
  const result=assessShortDramaSafety(value,options);
  if(result.blocking){
    const error=Error('短剧内容触碰创作红线，已阻止生成：'+result.issues.map(issue=>issue.summary+'（'+issue.match+'）').join('；'));
    error.evidence={shortDramaSafety:result};
    throw error;
  }
  return result;
}

function shortDramaSafetySpec(){
  return {version:VERSION,redLines:RED_LINES.map(item=>({...item,avoid:[...item.avoid]})),rules:RULES.map(rule=>({id:rule.id,category:rule.category,summary:rule.summary})),limitation:'文本门禁不能替代人工审看、版权核验和平台审核。'};
}

module.exports={VERSION,RED_LINES,assessShortDramaSafety,assertShortDramaSafety,shortDramaSafetySpec};
