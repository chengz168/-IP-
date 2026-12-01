const crypto=require('node:crypto');
const {audioReferenceProjection,audioReferenceHash}=require('./story-audio-reference.cjs');

// 提示词专家的后端适配层。正式专家模块存在时优先使用它，旧版本或测试环境则保留可追溯的本地记录。
const digest=value=>crypto.createHash('sha256').update(JSON.stringify(value===undefined?null:value)).digest('hex');
const safeText=(value,max=20000)=>typeof value==='string'?value.slice(0,max):'';
const localExpert=()=>{
 try{return require('./prompt-expert.cjs');}catch{return null;}
};
const audioSourceSnapshot=(input={})=>{
 let selected;
 // 生产视频把冻结计划放在 input.input，重审则可能直接携带 sourceSnapshot。
 for(const source of [input.sourceSnapshot,input.source,input.input,input]){
  if(!source||typeof source!=='object'||Array.isArray(source))continue;
  const plan=audioReferenceProjection(source.audioReferencePlan);
  if(!plan)continue;
  const hash=audioReferenceHash(plan);
  if(source.audioReferenceHash!==undefined&&source.audioReferenceHash!==hash)throw Error('提示词声音计划摘要与来源不符');
  if(selected&&selected.audioReferenceHash!==hash)throw Error('提示词声音计划来源冲突，需核对后重新编译');
  selected={audioReferencePlan:plan,audioReferenceHash:hash};
 }
 return selected||{};
};
const formalInput=(input={},stage,prompt,system,negative)=>{
 const model=typeof input.model==='object'&&input.model&&!Array.isArray(input.model)?{...input.model}:{};
 if(typeof input.model==='string')model.name=input.model;
 if(input.protocol!==undefined)model.protocol=input.protocol;
 if(input.modelRevision!==undefined)model.revision=input.modelRevision;
 const source=input.sourceSnapshot||input.source||{};
 const sourceSnapshot=source&&typeof source==='object'&&!Array.isArray(source)?{...source}:{};
 // 阶段调用通常把创作预设放在 input 顶层，来源摘要同步登记其身份，供提示词专家面板追溯。
 if(input.creativePreset&&!sourceSnapshot.creativePreset)sourceSnapshot.creativePreset=input.creativePreset;
 if(input.contentProfile&&!sourceSnapshot.contentProfile)sourceSnapshot.contentProfile=input.contentProfile;
 if(input.contentType&&!sourceSnapshot.contentType)sourceSnapshot.contentType=input.contentType;
 // 没有来源快照时不能用空对象哈希冒充真实来源，否则媒体质量门禁会被错误放行。
 const hasValue=value=>value!==undefined&&value!==null&&((typeof value==='object'&&!Array.isArray(value))?Object.keys(value).length>0:Array.isArray(value)?value.length>0:Boolean(value));
 if(!sourceSnapshot.sourceHash&&(input.sourceHash||hasValue(input.source)||hasValue(input.input)))sourceSnapshot.sourceHash=input.sourceHash||digest(input.source||input.input);
 if(input.referenceVideoHash!==undefined)sourceSnapshot.referenceVideoHash=input.referenceVideoHash;
 if(input.productHash!==undefined)sourceSnapshot.productHash=input.productHash;
 if(Array.isArray(input.assetIds)&&!sourceSnapshot.assetIds)sourceSnapshot.assetIds=input.assetIds;
 Object.assign(sourceSnapshot,audioSourceSnapshot(input));
 const mediaStage=['image','video','voice','edit','cover'].includes(stage);
 return {...input,stage,route:input.route||input.contentType||'general',model,sourceSnapshot,voicePromptExpert:input.voicePromptExpert||null,systemPreset:input.systemPreset||{id:'prompt-expert-bridge-default',rules:[],negative:mediaStage?['字幕','水印','重影','主体漂移']:[]},projectOverride:input.projectOverride||{},prompt:{system, user:safeText(input.user||input.prompt||''),negative:negative||'',compiled:safeText(prompt||'')},promptCompilerVersion:input.compilerVersion===undefined?null:input.compilerVersion};
};
const formalRecords=(input={},stage,promptCompilation)=>{
 const mod=localExpert();if(typeof mod?.compilePromptExpert!=='function')return null;
 const prompt=safeText(input.prompt||input.userPrompt||input.compiledPrompt),system=safeText(input.system||input.systemPrompt),negative=safeText(input.negative||input.negativePrompt);
 let result;try{result=mod.compilePromptExpert(formalInput(input,stage,prompt,system,negative));}catch{return null;}
 if(!result||typeof result!=='object'||!result.promptCompilation||!result.promptExpertReview)return null;
 const compilation=promptCompilation||result.promptCompilation,review={...result.promptExpertReview,promptCompilation:compilation};
 // 结构检查可能给出 rejected，但新记录仍处于待专家确认，不能阻断实际生成；门禁结果保留在 qualityGate 中。
 if(review.status==='rejected'||review.status==='needs-review'||review.status==='ready')review.status='proposed';
 return {promptCompilation:compilation,promptExpertReview:review};
};
const callExternal=(name,input)=>{
 const mod=localExpert(),fn=mod?.[name];
 if(typeof fn!=='function')return null;
 try{return fn(input);}catch{return null;}
};
const stageModel=(stage,input={})=>input.model||input.generation?.model||input.voice?.model||input.providerModel||({
  parse:'local-rules',rewrite:'text',episodes:'text',shots:'text',assets:'text',image:'image',video:'comfy-h3',voice:'tts',edit:'ffmpeg',cover:'cover',metadata:'text',script:'text'
 }[stage]||'unknown');
const createPromptCompilation=(input={})=>{
 const stage=input.stage||'unknown',prompt=safeText(input.prompt||input.userPrompt||input.compiledPrompt),system=safeText(input.system||input.systemPrompt),negative=safeText(input.negative||input.negativePrompt);
 // 正式专家不可用时也保留同一摘要；无配置时不添加空字段，维持旧记录指纹。
 const audioSource=audioSourceSnapshot(input);
 const formal=formalRecords(input,stage);if(formal)return formal.promptCompilation;
 const external=callExternal('createPromptCompilation',{...input,stage,prompt,system,negative});
 if(external&&typeof external==='object')return external;
 return {version:'prompt-compiler-bridge-v1',stage,route:input.route||input.contentType||input.creativePreset?.id||'',model:{protocol:input.protocol||'',name:stageModel(stage,input),revision:input.modelRevision||''},sourceSnapshot:{sourceHash:input.sourceHash||digest(input.source||input.input||{}),referenceVideoHash:input.referenceVideoHash||'',productHash:input.productHash||'',assetIds:Array.isArray(input.assetIds)?[...input.assetIds]:[],...audioSource},prompt:{system, user:safeText(input.user||input.prompt||''),negative,compiled:prompt,compilerVersion:input.compilerVersion||''},inputHash:input.inputHash||digest(input.input||input),promptHash:digest({system,user:safeText(input.user||input.prompt||''),negative,compiled:prompt}),outputHash:input.outputHash||'',createdAt:new Date().toISOString()};
};
const createPromptExpertReview=(input={})=>{
 const stage=input.stage||'unknown',compilation=input.promptCompilation||createPromptCompilation(input),external=callExternal('createPromptExpertReview',{...input,stage,promptCompilation:compilation});
 const formal=formalRecords({...input,promptCompilation:compilation},stage,compilation);if(formal)return formal.promptExpertReview;
 if(external&&typeof external==='object')return external;
 const required=Array.isArray(input.required)?input.required.filter(v=>typeof v==='string'&&v.trim()).slice(0,30):['输入事实边界','阶段输出格式','模型与提示词证据','结果过期检查'];
 return {role:'提示词专家',version:'prompt-expert-bridge-v1',stage,route:input.route||input.contentType||input.creativePreset?.id||'',model:compilation.model,sourceSnapshot:compilation.sourceSnapshot,promptCompilation:compilation,prompt:compilation.prompt,qualityGate:{required,passed:false,issues:['尚未完成人工或媒体结果质量复核'],warnings:[],evidence:[],enforced:true},status:'proposed',createdAt:new Date().toISOString(),rollbackOf:''};
};
const assertPromptQualityGate=(review,{allowProposed=true}={})=>{
 if(!review||typeof review!=='object')throw Error('缺少提示词专家审查记录，已停止提交');
 if(['stale','rejected'].includes(review.status))throw Error('提示词专家审查已失效或拒绝，不能进入下一阶段');
 if(!review.promptCompilation||typeof review.promptCompilation!=='object')throw Error('提示词编译凭据缺失，已停止提交');
 if(!allowProposed&&review.qualityGate?.passed!==true)throw Error('提示词专家质量门禁尚未通过，不能进入下一阶段');
 return true;
};
// 阶段门禁分为“生成前”和“最终验收”两种，避免把待人工试听误当成生成前失败。
// 生成前只拦截来源、模型、提示词身份和过期记录；最终验收必须满足真实输出、媒体检查和人工复核。
const assertPromptExpertTransition=(review,{phase='generation'}={})=>{
 if(!review||typeof review!=='object')throw Error('缺少提示词专家审查记录，已停止提交');
 if(!review.promptCompilation||typeof review.promptCompilation!=='object')throw Error('提示词编译凭据缺失，已停止提交');
 if(review.stale===true||review.status==='stale')throw Error('提示词专家记录已失效，来源或配置发生变化，请重新生成审查记录');
 if(['reject','rejected'].includes(review.decision)||review.status==='rejected')throw Error('提示词专家结构检查未通过或已被拒绝，不能进入下一阶段');
 if(review.qualityGate?.blocking===true)throw Error('提示词专家发现阻断性问题：'+(review.qualityGate.blockingIssues||review.qualityGate.issues||[]).join('；'));
 if(['acceptance','publish'].includes(phase)&&review.qualityGate?.passed!==true)throw Error('提示词专家质量门禁尚未通过：'+(review.qualityGate?.needs||review.qualityGate?.issues||['待完成质量复核']).join('；'));
 return true;
};
const stageRecords=(input={})=>{
 const stage=input.stage||'unknown',promptCompilation=createPromptCompilation({...input,stage}),promptExpertReview=createPromptExpertReview({...input,stage,promptCompilation});
 assertPromptQualityGate(promptExpertReview);
 return {promptCompilation,promptExpertReview};
};
module.exports={PROMPT_EXPERT_VERSION:'prompt-expert-bridge-v1',createPromptCompilation,createPromptExpertReview,assertPromptQualityGate,assertPromptExpertTransition,stageRecords,digest};
