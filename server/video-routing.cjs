const crypto=require('node:crypto');
const {dramaStructure,dramaInstruction,explicitPresentation}=require('./video-production-plan.cjs');

const digest=text=>crypto.createHash('sha256').update(String(text||'')).digest('hex');
const count=(text,pattern)=>(String(text||'').match(pattern)||[]).length;

// 题材类型与制作方式分开判断；只按文案里可见的结构和制作指令作解释性路由。
function detectVideoRoute(draft={},context={}){
 const text=String(draft.finalText||'').trim();
 const cues=[];
 const input={text,instruction:String(draft.creativePreset?.instruction||''),productionInstruction:String(draft.video?.productionInstruction||'')},structure=dramaStructure(text),{sceneCount,dialogueCount}=structure,drama=dramaInstruction(input),presentation=explicitPresentation(input);
 const directionCount=count(text,/(?:镜头.{0,12}(?:移到|切到|转向|对准|给到|拉近|推进)|近景|特写|远景|全景|画面(?:切换|转到|出现)|(?:展示|演示|操作|清理)过程|拿起.{0,12}(?:展示|查看|对准)|先展示|再展示)/g);
 const sequenceCount=count(text,/(?:随后|紧接着|与此同时|另一边|转场到|切换到|此时|突然|没想到|就在这时)/g);
 const productBacked=!!(draft.product?.scriptRunId&&String(draft.product.title||'').trim()&&draft.product.shots?.some(shot=>shot.imageId));
 const directedVisual=directionCount>=2;
 const explicitDrama=!drama?.excluded&&(presentation?.presentation==='drama'||!presentation&&structure.explicit);
 const explicitVisual=/(?:纯画面|无旁白|不需要口播|非口播|没有旁白)/.test(text);
 const narrativeActions=count(text,/(?:推开|走进|走出|转身|递给|接过|追上|抱住|拿起|放下|抬头|低头|跑向|赶到|发现|打开)/g);
 let mode='single',confidence='low',reason=text?'没有检测到明确场景、对白或展示指令，暂按人物讲解处理；可手动调整。':'等待确认最终文案后自动判断。',kind='spoken';
 if(presentation?.presentation==='talking-head'){confidence='high';reason=presentation.reason;}
 else if(explicitDrama){mode='story';confidence='high';reason=presentation?.presentation==='drama'?presentation.reason:`检测到${sceneCount?`场景标记 ${sceneCount} 处`:'角色对白结构'}，适合进入分集分镜流程。`;if(productBacked)reason+='已有商品资料仍须核对外观、规格与卖点依据，剧情不能新增商品功效或承诺。';}
 else if(presentation?.presentation==='visual-story'){mode='story';kind='visual';confidence='high';reason=presentation.reason;}
 else if(productBacked){mode='product';kind='product';confidence='high';reason='当前任务已关联商品脚本和镜头商品图，进入商品宣传流程。';}
 else if(explicitVisual){mode='story';confidence='high';reason='最终文案明确要求以画面叙事或不使用口播。';}
 else if(directedVisual){mode='story';confidence='medium';reason=`检测到镜头、特写或演示指令 ${directionCount} 处，进入分镜展示，可在合成时使用第三步旁白。`;}
 else if(sequenceCount>=2&&narrativeActions>=3){mode='story';confidence='medium';reason=`检测到${sequenceCount}处事件转换和${narrativeActions}处人物动作，建议通过分镜呈现事件。`;}
 else if(/多镜头口播|切换不同形象|多个形象轮流/.test(text)){mode='multi';confidence='high';reason='文案明确要求多镜头口播或切换形象。';}
 if(mode==='story')kind=explicitDrama?'drama':presentation?.presentation==='visual-story'?'visual':directedVisual?'demonstration':explicitVisual?'visual':'narrative';
 if(sceneCount)cues.push(`场景/镜头标记 ${sceneCount} 处`);
 if(dialogueCount)cues.push(`对白行 ${dialogueCount} 处`);
 if(directionCount)cues.push(`画面/演示指令 ${directionCount} 处`);
 if(sequenceCount)cues.push(`事件/场景转换 ${sequenceCount} 处`);
 if(productBacked)cues.push('已有商品脚本与镜头商品图');
 if(drama?.quote)cues.push('明确角色剧情要求：'+drama.quote);
 if(explicitVisual)cues.push('明确无口播/画面叙事要求');
 const plan=context.plan===undefined?require('./video-production-plan.cjs').currentPlan(draft):context.plan;
 if(plan&&!/多镜头口播|切换不同形象|多个形象轮流/.test(text))return {version:'video-route-v2',sourceHash:plan.inputHash,mode:plan.mode,kind:plan.kind,confidence:plan.confidence,reason:plan.reason,cues:plan.cues,textLength:text.length,narrationMode:plan.narrationMode,productionPlan:plan};
 const reference=context.reference;
 if(reference&&['music-visual','visual'].includes(reference.contentType)&&!explicitDrama&&presentation?.presentation!=='talking-head'){mode='story';kind='visual';confidence='high';reason='当前关联的参考报告以画面为主，进入分镜创作；采样不代表逐帧动作验证。';cues.push('有效参考画面结构');}
 return {version:'video-route-v2',sourceHash:digest(JSON.stringify({...input,productBacked,reference:reference||null})),mode,kind,confidence,reason,cues,textLength:text.length,narrationMode:['spoken','demonstration','narrative','product'].includes(kind)?'upstream':'none'};
}

function effectiveVideoRoute(draft={},data){
 const {productionReference,trustedPlan}=require('./reference-production.cjs');
 const context=data?{reference:productionReference(draft,data),plan:trustedPlan(draft,data)}:{};
 const detected=detectVideoRoute(draft,context),policy=draft.video?.routing?.policy==='auto'?'auto':'manual';
 if(policy==='manual')return {...detected,policy,mode:['single','multi','story','product'].includes(draft.video?.mode)?draft.video.mode:detected.mode,recommendedMode:detected.mode,suggestion:detected.reason,reason:'沿用手动选择的制作方式。',manualOverride:true};
 return {...detected,policy,recommendedMode:detected.mode,suggestion:detected.reason,manualOverride:false};
}

function applyVideoRoute(draft,{select=true,...context}={}){
 draft.video??={};
 const route=detectVideoRoute(draft,context),policy=draft.video.routing?.policy==='auto'?'auto':'manual';
 if(select&&policy==='auto'&&draft.confirmed&&draft.finalText?.trim())draft.video.mode=route.mode;
 draft.video.routing={version:route.version,policy,mode:draft.video.mode,recommendedMode:route.mode,kind:route.kind,sourceHash:route.sourceHash,confidence:route.confidence,reason:policy==='manual'?'沿用手动选择的制作方式。':route.reason,suggestion:route.reason,cues:route.cues,narrationMode:route.narrationMode,...(route.productionPlan?{productionPlan:route.productionPlan}:{})};
 return draft;
}

module.exports={detectVideoRoute,effectiveVideoRoute,applyVideoRoute};
