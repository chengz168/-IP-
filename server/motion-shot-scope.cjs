const shotNumberToken='(?:\\d+|[一二三四五六七八九十两]+)';
const numberedShotHeader=new RegExp('^\\s*第\\s*('+shotNumberToken+'(?:\\s*[、，,和与及]\\s*(?:第\\s*)?'+shotNumberToken+')*)\\s*镜(?:头)?','u');
const additionalShotNumber=new RegExp('(?:第\\s*)?'+shotNumberToken+'\\s*镜(?:头)?','u');
const storyCountHeader=new RegExp('^\\s*(?:共|总共|全片共|整集共|全剧共)\\s*('+shotNumberToken+')\\s*(?:个)?镜(?:头)?\\s*[，,。！？；;\\n]','u');

function parseShotNumber(value){
 const text=value.trim();
 if(/^\d+$/u.test(text)){const number=Number(text);return Number.isSafeInteger(number)&&number>0?number:null;}
 // 仅识别常用的一至九十九；不猜读百位、范围或省略写法。
 const digits={一:1,二:2,两:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9};
 if(digits[text])return digits[text];
 const tens=text.match(/^([一二两三四五六七八九])?十([一二三四五六七八九])?$/u);
 return tens?(tens[1]?digits[tens[1]]:1)*10+(tens[2]?digits[tens[2]]:0):null;
}

function numberedShotScope(clause,currentShotNumber){
 const header=clause.match(numberedShotHeader);
 // 有编号外观却无法完整确定范围时，连旧的整集启发式也不能代为猜删。
 if(!header)return /^\s*第/u.test(clause)?'ambiguous':null;
 const numbers=header[1].split(/[、，,和与及]/u).map(value=>parseShotNumber(value.replace(/^\s*第\s*/u,'')));
 if(numbers.some(value=>value===null))return 'ambiguous';
 if(numbers.includes(currentShotNumber))return 'current';
 const body=clause.slice(header[0].length);
 // 后续编号、全局约束或条件关系可能把要求重新关联到本镜，保守保留整句。
 if(additionalShotNumber.test(body)||/(?:本镜|当前(?:的)?镜|本次(?:的)?镜|这(?:一)?镜|(?:所有|全部|各个|每个|任何)(?:的)?镜|各镜|每一?镜|全片|整片|整集|全剧|跨镜|镜头之间|前后镜|相邻镜|(?:其他|其余)(?:的)?(?:镜|场景)|如果|假如|除非|倘若|否则|或者|取决于|视情况|可能|如需|如遇|即使|即便|无论|不论|假设|是否|若|当)/u.test(body))return 'ambiguous';
 return 'other';
}

// 整集编排保留在审计原文中，不能反复追加成当前单镜的画面指令。
function scopeMotionSource(source,options={}){
 const effective=structuredClone(source),omitted=[];
 const currentShotNumber=Number.isSafeInteger(options?.currentShotNumber)&&options.currentShotNumber>0?options.currentShotNumber:null;
 const localRequirements=[source.visual,source.instruction].filter(value=>typeof value==='string').join('\n');
 const screenExcluded=/(?:不出现|不展示|不显示|不包含|没有|禁止出现|禁止展示)(?:电脑|屏幕|显示器|文档窗口)(?:[、，。；\s]|$)/u.test(localRequirements);
 for(const field of ['style','storyInstructions']){
  if(typeof effective[field]!=='string')continue;
  const clauses=effective[field].match(/[^。！？；;\n]+[。！？；;\n]?/gu)||[];
  effective[field]=clauses.map(clause=>{
   if(currentShotNumber!==null){
    const numbered=numberedShotScope(clause,currentShotNumber);
    if(numbered==='other'){omitted.push({field,text:clause.trim(),reason:'明确仅属于其他编号镜头'});return '';}
    if(numbered==='current'||numbered==='ambiguous')return clause;
    const count=clause.match(storyCountHeader),total=count&&parseShotNumber(count[1]);
    // 总镜数不进入单镜执行，后面的每镜时长等共同要求仍保留；矛盾总数不静默删除。
    if(count&&total!==null&&currentShotNumber<=total){omitted.push({field,text:count[0].trim(),reason:'整集镜头总数'});return clause.slice(count[0].length);}
   }
   // 只有明确的多场景编排才移开；“全片围绕某个主题”等普通内容要求仍保留。
   const wholeStory=/(?:整集|整片|全片|全剧).{0,10}(?:围绕|依次|包含|分为).{0,160}(?:[二三四五六七八九十两多]|[2-9]\d*)个(?:具体)?(?:情境|场景|镜头|部分)|(?:[一二三四五六七八九十两多各]|\d+)个?镜头.{0,14}(?:分别|不同景别|依次|：|:)|(?:只需|共用).{0,160}(?:这[一二三四五六七八九十两\d]+项资产|这些资产)/u.test(clause);
   const alternating=clause.match(/(?:中景|近景|远景|特写)(?:和|与|、)(?:中景|近景|远景|特写)(?:镜头)?(?:交替|切换)/u);
   // 不删除明确的禁止性规则，也不按普通的“然后”误删本镜连续动作。
   const protectedConstraint=/(?:不要|不得|禁止|避免|不允许|不能|必须|保持|保留)/u.test(clause);
   // 否定可隔着“出现、在本镜使用”等谓语；逗号前的独立禁令不保护后面的正向切换。
   const alternationPrefix=alternating?clause.slice(0,alternating.index).split(/[，,]/u).at(-1):'';
   const negativeAlternation=alternating&&/(?:不要|不得|禁止|避免|不允许|不能)/u.test(alternationPrefix);
   // 本镜明确排除显示设备时，整集的屏幕内容描述不能反向要求生成一个窗口；后面的禁令保留。
   const screenDescription=screenExcluded&&!protectedConstraint&&clause.match(/^\s*(?:电脑屏幕|显示器屏幕|屏幕|文档窗口)(?:为|是|呈现|显示)[^，,。！？；;\n]+[，,]?/u);
   if(screenDescription){omitted.push({field,text:screenDescription[0].trim(),reason:'本镜明确排除的显示设备内容'});return clause.slice(screenDescription[0].length).replace(/^[，,\s]+/u,'');}
   if(!protectedConstraint&&wholeStory){omitted.push({field,text:clause.trim(),reason:'跨镜头编排或整集资产清单'});return '';}
   if(!negativeAlternation&&alternating){omitted.push({field,text:alternating[0],reason:'跨镜头景别切换'});return clause.replace(alternating[0],'').replace(/([，,])\s*[，,]/gu,'$1').replace(/^[，,\s]+/u,'');}
   return clause;
  }).join('').trim();
 }
 return {effective,omitted};
}
module.exports={scopeMotionSource};
