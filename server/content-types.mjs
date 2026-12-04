// 统一来源和内容类型画像。它只做可解释的路由建议，不把类型猜测当成内容事实。
export const contentTypeVersion='2026-12-03.v2';

// v2 字段说明：
// status: 'ready'=已完成端到端验收（目前没有类型达到）；'candidate'=v2 字段已挂但端到端验收未通过，仍可调用；'draft'=空壳，调用报错退出；'draft-v2'=现有类型保留，beats 待补
// beats: [{atSec:[min,max], name}] 按秒区间定义，切片时外部按目标时长重排，不用固定百分比
// scoreWeights: 打分器未实现前只存档不生效，compliance 仍按 negativeConstraints 硬规则判定
// requiredAssets: 缺料时调用方应报缺料退出，不许模型补填
// forbidden: 追加到 negativeConstraints 的增量项（生成路由时合并）
// T1–T4 字段已挂好，端到端验收通过前统一为 candidate，不得标 ready。
const v2candidate=(fields)=>({...fields,status:'candidate'});
const v2draftV2=(fields)=>({...fields,status:'draft-v2'});
const v2draft=(id,name)=>({
 id,name,status:'draft',
 durationRange:[30,90],generationMode:'TODO',
 requiredAssets:['TODO'],beats:[],typeParams:{},forbidden:[],
 promptTemplate:'TODO',
 scoreWeights:{hook:0,beatDensity:0,ending:0,compliance:0}
});

const definitions=[
 {id:'talking-head',name:'口播表达',presetId:'general',outputMode:'spoken',aliases:['口播','讲解','出镜'],requires:['已确认正文','可选人物视频或配音'],pipeline:['script','rewrite','voice','avatar','subtitle','edit'],rules:['台词是主叙事，画面只承担人物表达、示范或辅助信息。'],
  v2:v2candidate({durationRange:[30,90],generationMode:'script_only',
   requiredAssets:['真人出镜素材（用户自备；无素材可选数字人，需打 digital-human 标记）'],
   beats:[{atSec:[1,3],name:'抛观点'},{atSec:[9,27],name:'论据1'},{atSec:[18,54],name:'论据2/反常识'},{atSec:[27,81],name:'收金句'}],
   typeParams:{观点句:true,论据数:'2–3',金句位置:true,提词版分段:true},
   forbidden:['编造数据与履历','绝对化承诺','医疗金融荐言'],
   requiredOutputs:['脚本','分镜','提词版','出镜标记'],
   digitalHumanRule:'用户已提供真人素材时禁止用数字人冒充；无素材且用户显式选数字人时允许，成片打 digital-human 标记',
   scoreWeights:{hook:.30,beatDensity:.25,ending:.25,compliance:.20}})},
 {id:'product-promo',name:'商品宣传',presetId:'product',outputMode:'product',aliases:['商品','产品','带货','种草','详情页'],requires:['商品详情或已核实商品图','商品卖点依据','可选图标素材'],pipeline:['product-script','voice','product-video','subtitle','edit'],rules:['商品外观、规格和功效边界必须来自已核实资料；原图和动态镜头分开核对。'],negativeConstraints:['不补充资料未提供的价格、优惠、配件、材质、规格、功效或保证。','不把商品图外的展示道具、背景物或图标当作商品组成。','不让动态镜头改变商品的颜色、结构、比例、包装或标识。','不把生成画面写成真实测试、亲测体验或效果证明。'],
  v2:v2candidate({durationRange:[30,60],generationMode:'asset_montage',
   requiredAssets:['商品实拍图（≥3张）','使用场景图','用户提供的真实价格信息'],
   beats:[{atSec:[1,3],name:'痛点句'},{atSec:[8,15],name:'产品出场'},{atSec:[15,30],name:'对比/演示'},{atSec:[24,48],name:'价格锚点'},{atSec:[29,57],name:'行动指令'}],
   typeParams:{痛点句:true,价格锚点:'来自用户输入',对比项:true,卖点排序:'≤3',口播语速:true},
   priceRule:'价格锚点只能来自用户输入；未提供真实价格时报缺料退出，禁止模型生成任何价格数字',
   forbidden:['虚假原价','疗效功效','绝对化用语','诱导私下交易'],
   scoreWeights:{hook:.30,beatDensity:.25,ending:.20,compliance:.25}})},
 {id:'tutorial',name:'操作教程',presetId:'tutorial',outputMode:'spoken',aliases:['教程','步骤','操作','安装','设置'],requires:['完整步骤或可复现素材'],pipeline:['script','shots','assets','voice','video','subtitle','edit'],rules:['每镜只完成一个动作，保留前置条件和检查结果。'],
  v2:v2draftV2({durationRange:[30,120],generationMode:'ai_video',requiredAssets:['完整步骤素材或可复现操作记录'],beats:[],typeParams:{},forbidden:[],scoreWeights:{hook:0,beatDensity:0,ending:0,compliance:0}})},
 {id:'knowledge',name:'知识讲解',presetId:'knowledge',outputMode:'spoken',aliases:['科普','原理','解释','解析','知识'],requires:['可核实资料和适用范围'],pipeline:['script','voice','assets','video','subtitle','edit'],rules:['区分资料事实、解释和推测，不把相关性写成因果。'],negativeConstraints:['不编造资料未提供的数字、日期、来源、因果或结论。','不把推测、示例或生成示意图写成已证实事实。','不使用”一定””绝对”等超出证据范围的断言。','不以无依据的个人经历或亲测包装知识解释。'],
  v2:v2candidate({durationRange:[30,90],generationMode:'ai_video',
   requiredAssets:['主题图/示意图'],
   beats:[{atSec:[1,5],name:'抛问题/反常识'},{atSec:[9,27],name:'给答案'},{atSec:[20,59],name:'举例子'},{atSec:[28,83],name:'一句总结+提问'}],
   typeParams:{知识点数量:'≤3',类比开关:true,图示数:true,专业词替换表:true},
   forbidden:['伪科学','无来源绝对结论','疗效暗示'],
   aiImageNote:'ai_image 模式（图片序列+配音不生成视频）为后续扩展项，当前首期仍走 ai_video pipeline',
   scoreWeights:{hook:.30,beatDensity:.20,ending:.20,compliance:.30}})},
 {id:'review',name:'测评对比',presetId:'review',outputMode:'spoken',aliases:['测评','评测','对比','横评','优缺点'],requires:['比较对象和同口径证据'],pipeline:['script','shots','assets','voice','video','subtitle','edit'],rules:['先锁定比较维度，再给条件性结论，不虚构亲测数据。'],
  v2:v2draftV2({durationRange:[30,120],generationMode:'ai_video',requiredAssets:['比较对象素材或同口径证据'],beats:[],typeParams:{},forbidden:[],scoreWeights:{hook:0,beatDensity:0,ending:0,compliance:0}})},
 {id:'data-explainer',name:'数据解读',presetId:'data',outputMode:'spoken',aliases:['数据','财报','营收','同比','统计','产业链'],requires:['指标、单位、时点和来源'],pipeline:['script','assets','voice','video','subtitle','edit'],rules:['精确数字和图表由后期叠加，生成模型不能代替事实图表。'],
  v2:v2draftV2({durationRange:[30,120],generationMode:'ai_video',requiredAssets:['指标数据及来源'],beats:[],typeParams:{},forbidden:[],scoreWeights:{hook:0,beatDensity:0,ending:0,compliance:0}})},
 {id:'story-drama',name:'故事短剧',presetId:'story',outputMode:'narrative',aliases:['故事','剧情','短剧','对白','角色'],requires:['人物目标、场景和事件边界'],pipeline:['episodes','shots','assets','image','video','subtitle','edit'],rules:['保持角色、服装、道具和场景连续，每镜只推进一个叙事变化。'],negativeConstraints:['不新增未确认的人物、对白、事件、结局或时间线。','不跳过当前动作起点，也不提前呈现后续镜头的结果。','不改变角色服装、道具、场景、左右关系和持物状态。','不把多个独立事件压进一个镜头，也不把前后剧情拼贴到当前镜头。'],
  v2:v2candidate({durationRange:[60,90],generationMode:'ai_video',
   clipLengths:[15,30,60],
   requiredAssets:['人物立绘/定妆图','场景图'],
   beats:[{atSec:[3,8],name:'冲突建立'},{atSec:[21,35],name:'升级'},{atSec:[42,63],name:'反转'},{atSec:[57,86],name:'下集钩子'}],
   clipBeats:{15:['冲突建立','下集钩子'],30:['冲突建立','升级'],60:['冲突建立','升级','反转','下集钩子']},
   typeParams:{冲突建立秒数:true,反转次数:true,身份反差类型:true,结尾钩子类型:true},
   forbidden:['霸总标签','重生标签','穿越标签','甜宠标签','血腥','低俗擦边'],
   scoreWeights:{hook:.30,beatDensity:.30,ending:.25,compliance:.15}})},
 {id:'lifestyle-vlog',name:'生活记录',presetId:'lifestyle',outputMode:'spoken-or-narrative',aliases:['日常','生活记录','vlog','旅行','探店'],requires:['真实场景或可核实观察'],pipeline:['script','shots','assets','voice','video','subtitle','edit'],rules:['用具体观察组织内容，不把模型推测写成亲历事实。'],
  v2:v2draftV2({durationRange:[30,120],generationMode:'ai_video',requiredAssets:['真实场景素材或可核实观察记录'],beats:[],typeParams:{},forbidden:[],scoreWeights:{hook:0,beatDensity:0,ending:0,compliance:0}})},
 {id:'pet-animal',name:'宠物与动物',presetId:'lifestyle',outputMode:'narrative',aliases:['宠物','猫咪','小猫','狗狗','萌宠','动物'],requires:['动物真实素材或明确生成参考'],pipeline:['script','shots','assets','image','video','subtitle','edit'],rules:['保持动物外观和行为连续，不让动物承担人类对白或未经支持的产品测评。'],
  v2:v2draftV2({durationRange:[15,90],generationMode:'ai_video',requiredAssets:['动物真实素材或明确生成参考'],beats:[],typeParams:{},forbidden:[],scoreWeights:{hook:0,beatDensity:0,ending:0,compliance:0}})},
 {id:'non-verbal-visual',name:'非口播画面叙事',presetId:'general',outputMode:'visual',aliases:['非口播','画面展示','氛围','音乐视频','纯画面'],requires:['参考画面或分镜文字','可选音乐/音效'],pipeline:['episodes','shots','assets','image','video','subtitle','edit'],rules:['以画面和动作推进，不把歌词、画面观察或模型推测冒充口播事实。'],negativeConstraints:['不自动添加口播、角色对白或与画面无依据的旁白。','不把歌词、画面观察或模型推测写成事实文案。','不生成字幕、水印、界面文字、拼贴或分屏来代替真实画面。','不凭提示词声称已经锁定未提供的人物、商品或场景身份。'],
  v2:v2draftV2({durationRange:[15,180],generationMode:'ai_video',requiredAssets:['参考画面或分镜文字'],beats:[],typeParams:{},forbidden:[],scoreWeights:{hook:0,beatDensity:0,ending:0,compliance:0}})},
 // 7 个新增 draft 类型（空壳，调用时报错退出）
 {id:'store-visit',name:'探店测评',presetId:'review',outputMode:'spoken',aliases:['探店','到店','实地','现场测评'],requires:['真实地点/环境资料'],pipeline:['script','shots','assets','voice','video','subtitle','edit'],rules:['用真实地点和可核实观察组织内容，不虚构亲测经历。'],
  v2:v2draft('store-visit','探店测评')},
 {id:'workplace',name:'职场话题',presetId:'general',outputMode:'spoken',aliases:['职场','上班','同事','老板','升职','跳槽'],requires:['具体职场场景或可核实观点'],pipeline:['script','rewrite','voice','avatar','subtitle','edit'],rules:['区分个人观点与普遍规律，不把经验当成通用建议。'],
  v2:v2draft('workplace','职场话题')},
 {id:'parenting',name:'亲子育儿',presetId:'knowledge',outputMode:'spoken',aliases:['育儿','亲子','宝宝','孩子','早教','幼儿'],requires:['可核实育儿资料或真实场景观察'],pipeline:['script','voice','assets','video','subtitle','edit'],rules:['区分育儿建议与医疗意见，不代替专业诊断。'],
  v2:v2draft('parenting','亲子育儿')},
 {id:'emotional',name:'情感共鸣',presetId:'story',outputMode:'narrative',aliases:['情感','共鸣','心情','情绪','感受','治愈'],requires:['具体情感情境或真实素材'],pipeline:['script','shots','assets','image','video','subtitle','edit'],rules:['用具体细节承载情绪，不用空泛感叹替代叙事。'],
  v2:v2draft('emotional','情感共鸣')},
 {id:'suspense-story',name:'悬念故事',presetId:'story',outputMode:'narrative',aliases:['悬念','反转','谜题','推理','悬疑'],requires:['人物、谜题和线索设定'],pipeline:['episodes','shots','assets','image','video','subtitle','edit'],rules:['线索必须在故事内有据可查，不用信息缺口冒充悬念。'],
  v2:v2draft('suspense-story','悬念故事')},
 {id:'graphic-card',name:'图文卡片',presetId:'general',outputMode:'visual',aliases:['图文','卡片','配图','图片流','静图'],requires:['图文内容或分镜文字'],pipeline:['shots','assets','image','subtitle','edit'],rules:['文字与图片各自完整表达，不互相依赖补全。'],
  v2:v2draft('graphic-card','图文卡片')},
 {id:'food',name:'美食制作',presetId:'lifestyle',outputMode:'spoken-or-narrative',aliases:['美食','烹饪','食谱','做饭','料理','餐厅'],requires:['食材、步骤或餐饮场景素材'],pipeline:['script','shots','assets','voice','video','subtitle','edit'],rules:['步骤完整可复现，食材和分量来自用户提供的资料。'],
  v2:v2draft('food','美食制作')}
];

const normalize=value=>String(value||'').trim().toLowerCase();
// 生成限制不是题材证据；只移除当前否定分句，保留逗号后的正向正文。
export const contentTopicText=value=>normalize(value).replace(/(?:禁止|不要|避免|无需|不得|不能|不包含|不生成|不出现|无对白|无台词|无口播)[^，,。！？；;\n]*/g,'').replace(/日常(?=(?:应该|需要|要|的)?(?:怎样|如何|怎么)?(?:清洁|清理|保养|维护|使用))/g,'');
const textOf=input=>[...new Set([input?.title,input?.description,input?.brief,input?.text,input?.sourceText,input?.transcript?.text,input?.analysis?.summary].filter(value=>typeof value==='string'))].join('\n');
const scoreDefinition=(definition,text,input)=>{
 let score=0;const hits=[];for(const alias of definition.aliases){if(text.includes(normalize(alias))){score+=alias.length>2?3:1;hits.push(alias);}}
 // 设备或板材与选购/规格介绍共同出现才提供商品上下文；单个设备名不代表带货。
 if(definition.id==='product-promo'&&/(?:扒炉|烤炉|板材|板面)/.test(text)&&/(?:选购|厂家|咱们厂|我们厂|规格|厚度|毫米)/.test(text)){score+=2;hits.push('设备或板材的选购与规格介绍');}
 if(definition.id==='product-promo'&&(input?.sourceKind==='product-page'||input?.hasProductFacts===true)){score+=20;hits.push('商品资料来源');}
 if(definition.id==='non-verbal-visual'&&['music-visual','visual'].includes(input?.analysis?.contentType)){score+=20;hits.push('画面主体分析');}
 if(definition.id==='talking-head'&&input?.analysis?.contentType==='spoken'){score+=4;hits.push('主体台词分析');}
 if(definition.id==='lifestyle-vlog'&&input?.analysis?.contentType==='mixed')score+=2;
 return {id:definition.id,score,hits:[...new Set(hits)]};
};

export function contentTypeCatalog(){return structuredClone(definitions);}
export function contentTypeById(id){const item=definitions.find(row=>row.id===id);return item?structuredClone(item):null;}

// draft 类型拦截：在生成入口调用；返回 null 表示可正常进行，返回错误字符串表示该类型未接入
const candidateTypeIds=['story-drama','talking-head','knowledge','product-promo'];
const candidateTypeNames={
 'story-drama':'T1 剧情短剧（story-drama）',
 'talking-head':'T2 口播观点（talking-head）',
 'knowledge':'T3 知识科普（knowledge）',
 'product-promo':'T4 好物带货（product-promo）'
};
export function checkTypeAvailability(typeId){
 const definition=definitions.find(item=>item.id===typeId);
 if(!definition)return `未知类型（${typeId}），当前可调用（尚未通过端到端验收）：\n${candidateTypeIds.map(id=>candidateTypeNames[id]).join('\n')}`;
 const status=definition.v2?.status;
 // 只拦截 draft 空壳；draft-v2 是保留现有行为的旧类型，不能拦截。
 if(status==='draft'){
  return `该类型（${definition.name}，${typeId}）未接入，当前可调用（尚未通过端到端验收）：\n${candidateTypeIds.map(id=>candidateTypeNames[id]).join('\n')}`;
 }
 return null; // 可正常调用
}

// 获取类型的 v2 完整字段（含 beats/scoreWeights/forbidden 等），未定义时返回 null
export function contentTypeV2(id){
 const item=definitions.find(row=>row.id===id);
 return item?.v2?structuredClone(item.v2):null;
}

// 检查必要资产是否已提供（仅做字段在位判断，实际文件存在由调用方校验）
// missing: 缺失的资产名称数组；若为空则返回 null
export function checkRequiredAssets(typeId,providedAssetLabels=[]){
 const item=definitions.find(row=>row.id===typeId);
 if(!item?.v2?.requiredAssets)return null;
 const required=item.v2.requiredAssets.filter(a=>!a.startsWith('可选'));
 const missing=required.filter(label=>!providedAssetLabels.some(provided=>provided.includes(label)||label.includes(provided)));
 return missing.length?missing:null;
}
export function detectContentProfile(input={}){
 if(!input||typeof input!=='object'||Array.isArray(input))throw Error('内容类型输入无效');
 const sourceKind=input.sourceKind||'text';
 // 配乐歌词不能成为题材判断依据；只用经过依据校验的画面分析摘要。
 const visual=['music-visual','visual'].includes(input?.analysis?.contentType);
 const text=contentTopicText(visual?input?.analysis?.summary:textOf(input));
 // draft 空壳类型未接入，不参与自动识别打分，避免把原本可用的输入路由到未接入类型；仍保留在目录中供手动选择时提示。
 const ranked=definitions.filter(item=>item.v2?.status!=='draft').map(item=>scoreDefinition(item,text,input)).sort((a,b)=>b.score-a.score||a.id.localeCompare(b.id));
 const top=ranked[0],second=ranked[1];
 // 没有任何命中依据时使用通用口播候选，避免按字母排序误判为数据解读。
 const fallback=definitions.find(item=>item.id==='talking-head')||definitions[0];
 const tied=top.score>0&&top.score===second.score;
 const definition=input.sourceKind==='product-page'||input.hasProductFacts===true?definitions.find(item=>item.id==='product-promo'):visual?definitions.find(item=>item.id==='non-verbal-visual'):top.score>0&&!tied?definitions.find(item=>item.id===top.id)||fallback:fallback;
 const selected=ranked.find(item=>item.id===definition.id);
 const explicitSource=input.sourceKind==='product-page'||input.hasProductFacts===true||visual;
 // 单个弱关键词只能给低置信度；领先分数不能凭空增加命中证据。
 const confidence=explicitSource?'high':top.score>=4&&top.hits.length>=2&&top.score>second.score*1.8?'high':top.score>=2&&top.score>second.score?'medium':'low';
 const candidates=ranked.filter(item=>item.score>0).slice(0,4).map(item=>({id:item.id,name:definitions.find(row=>row.id===item.id).name,score:item.score,hits:item.hits}));
 const reason=tied&&!explicitSource?'类型待确认：多种类型命中依据同分，暂用通用候选；请核对候选类型后手动选择。':selected.hits.length?('命中：'+selected.hits.join('、')):(input?.analysis?.contentType?('依据参考视频分析类型：'+input.analysis.contentType):'没有命中明确类型词，采用通用候选。');
 return {version:contentTypeVersion,sourceKind,type:definition.id,name:definition.name,presetId:definition.presetId,outputMode:definition.outputMode,confidence,reason,candidates,requires:[...definition.requires],pipeline:[...definition.pipeline],rules:[...definition.rules],negativeConstraints:[...(definition.negativeConstraints||[])],needsUserConfirmation:confidence!=='high'};
}

export function contentTypePrompt(profile){
 if(!profile)return '';
 const names={script:'文案',rewrite:'改写',voice:'配音',avatar:'人物口型',subtitle:'字幕',edit:'剪辑',shots:'分镜',assets:'资产',episodes:'拆集',image:'图片',video:'视频','product-script':'商品脚本','product-video':'商品视频'};
 const definition=definitions.find(item=>item.id===profile.type),negative=Array.isArray(profile.negativeConstraints)?profile.negativeConstraints:definition?.negativeConstraints||[];
 const lowConfidence=profile.confidence==='low';
 const pipeline=lowConfidence?'类型未确认，不据此推断旁白、出镜、配音或人物口型；按用户明确指定的镜头和声音要求执行。':`建议制作链路：${profile.pipeline.map(step=>names[step]||'制作步骤').join('→')}。`;
 const typeNote=lowConfidence?'该类型名称只是通用兜底占位，不能视为已识别为口播。':'';
 return `\n自动识别的内容类型画像（只用于路由建议，不是事实）：${profile.name}（置信度${{high:'高',medium:'中',low:'低'}[profile.confidence]}）。\n${typeNote}\n来源：${{'product-page':'商品资料','reference-video':'参考视频',text:'当前正文'}[profile.sourceKind]||'当前资料'}。${pipeline}\n当前类型约束：${lowConfidence?'路由规则待确认，用户明确要求优先。':profile.rules.join('；')}\n负面约束（本阶段不得出现）：${negative.join('；')}\n识别结果仍需核对；如果素材与类型不符，应保留不确定性并要求补充素材。`;
}

export function validateContentProfile(profile){
 if(!profile||profile.version!==contentTypeVersion||!definitions.some(item=>item.id===profile.type)||typeof profile.sourceKind!=='string')throw Error('内容类型画像无效');
 if(!['low','medium','high'].includes(profile.confidence)||!Array.isArray(profile.pipeline)||!Array.isArray(profile.rules))throw Error('内容类型画像缺少路由信息');
 const definition=definitions.find(item=>item.id===profile.type);
 for(const key of ['name','presetId','outputMode','pipeline','rules','requires'])if(JSON.stringify(profile[key])!==JSON.stringify(definition[key]))throw Error('内容类型画像与系统类型目录不一致');
 if(profile.negativeConstraints!==undefined&&JSON.stringify(profile.negativeConstraints)!==JSON.stringify(definition.negativeConstraints||[]))throw Error('内容类型画像的负面约束与系统类型目录不一致');
 if(profile.needsUserConfirmation!==(profile.confidence!=='high')||typeof profile.reason!=='string'||!Array.isArray(profile.candidates)||profile.candidates.some(row=>!definitions.some(item=>item.id===row.id&&item.name===row.name)||!Number.isFinite(row.score)||row.score<=0||!Array.isArray(row.hits)||row.hits.some(hit=>typeof hit!=='string')))throw Error('内容类型画像的识别依据无效');
 // v2 字段校验：draft 类型允许 beats/scoreWeights 空/零，ready/draft-v2 要求有效
 if(profile.v2){
  const v2=profile.v2;
  if(v2.status==='draft'){
   // draft 只校验字段存在，允许空数组和全零权重
   if(!Array.isArray(v2.beats)||typeof v2.scoreWeights!=='object'||!v2.scoreWeights)throw Error('v2 draft 类型字段结构无效');
  }else if(['ready','candidate','draft-v2'].includes(v2.status)){
   // ready/draft-v2 要求 v2 字段与 definitions 中定义一致（深度对比）
   const defV2=definition.v2;
   if(!defV2)throw Error('v2 类型状态与目录定义不一致');
   const keysToCompare=['status','durationRange','generationMode','requiredAssets','beats','typeParams','forbidden','scoreWeights'];
   for(const key of keysToCompare){
    if(JSON.stringify(v2[key])!==JSON.stringify(defV2[key]))throw Error(`v2 字段 ${key} 与系统类型目录不一致`);
   }
  }else{
   throw Error('v2 status 无效');
  }
 }
 return structuredClone(profile);
}
