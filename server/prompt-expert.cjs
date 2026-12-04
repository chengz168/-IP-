const crypto=require('node:crypto');
const {audioReferenceProjection,audioReferenceHash}=require('./story-audio-reference.cjs');

// 提示词专家只负责编译与审计元数据，不调用模型，也不改变系统角色或工作区数据。
const PROMPT_EXPERT_VERSION='prompt-expert-v1';
const PROMPT_COMPILATION_VERSION='prompt-compilation-v1';
const STAGES=Object.freeze(['parse','rewrite','episodes','shots','assets','image','video','voice','edit','cover','metadata']);
const MEDIA_STAGES=new Set(['image','video','voice','edit','cover']);
const EDIT_TITLE_ROUTE='reference-viral-title-v840';
const STATUS=Object.freeze(['proposed','ready','needs-review','accepted','rejected','stale']);

// 阶段契约是系统规则；项目覆盖只能增加要求，不能删除或替换这些条目。
const STAGE_CONTRACTS=Object.freeze({
 parse:{label:'解析',requiredInputs:['source'],requiredPromptSections:['来源事实边界','证据依据'],metrics:['sourceEvidence','contentTypeRoute']},
 rewrite:{label:'文案改写',requiredInputs:['sourceText'],requiredPromptSections:['事实保留','输出格式'],metrics:['factPreservation','lengthTarget']},
 episodes:{label:'拆集规划',requiredInputs:['script','episodeCount'],requiredPromptSections:['分集边界','原文覆盖'],metrics:['coverage','episodeBoundaries']},
 shots:{label:'分镜设计',requiredInputs:['episode','continuity'],requiredPromptSections:['主体','起始状态','主要动作','结束状态'],metrics:['shotContinuity','actionVisibility']},
 assets:{label:'资产提取',requiredInputs:['shots'],requiredPromptSections:['实体识别','真实ID复用'],metrics:['assetLineage','bindingCompleteness']},
 image:{label:'图片生成',requiredInputs:['shot','references'],requiredPromptSections:['主体数量','构图','光线','静态姿态'],metrics:['referenceFidelity','composition']},
 video:{label:'视频生成',requiredInputs:['shot','references','duration'],requiredPromptSections:['integrated_multimodal_description','overall_soundscape','non_diegetic_music'],metrics:['temporalContinuity','subjectFidelity','duration']},
  voice:{label:'配音',requiredInputs:['text','voice'],requiredPromptSections:['文本分句','中文自然停顿','语义重音','情绪匹配','音色匹配'],metrics:['textCompleteness','naturalness','voiceMatch']},
 edit:{label:'剪辑合成',requiredInputs:['shots','audio'],requiredPromptSections:['镜头顺序','音画衔接'],metrics:['timelineIntegrity','audioSync']},
 cover:{label:'封面',requiredInputs:['title','visual'],requiredPromptSections:['标题安全区','主体层级'],metrics:['readability','subjectVisibility']},
 metadata:{label:'发布信息',requiredInputs:['title','description'],requiredPromptSections:['平台字段','事实边界'],metrics:['metadataCompleteness','factPreservation']}
});
const EDIT_TITLE_CONTRACT={requiredPromptSections:['目标语言','视频文案','主标题','副标题']};
const isEditTitle=value=>value.stage==='edit'&&value.route===EDIT_TITLE_ROUTE;

function assertStage(stage){if(typeof stage!=='string'||!STAGES.includes(stage))throw Error('提示词专家不支持阶段：'+String(stage));return stage;}
function text(value,max=20000){if(value===undefined||value===null)return '';if(typeof value!=='string')throw Error('提示词字段必须是文本');const result=value.trim();if(result.length>max)throw Error('提示词字段过长');return result;}
function list(value,max=64){if(value===undefined||value===null)return [];if(!Array.isArray(value))throw Error('提示词列表格式无效');const out=value.map(v=>text(v,500)).filter(Boolean);if(out.length>max)throw Error('提示词列表过长');return [...new Set(out)];}
function stable(value){if(Array.isArray(value))return value.map(stable);if(value&&typeof value==='object'){return Object.keys(value).sort().reduce((out,key)=>{if(value[key]!==undefined)out[key]=stable(value[key]);return out;},{});}return value;}
function hash(value){return crypto.createHash('sha256').update(JSON.stringify(stable(value))).digest('hex');}
// 执行绑定哈希必须与媒体生成器对同一字符串采用完全相同的字节规则。
function promptHash(value){return crypto.createHash('sha256').update(String(value??'')).digest('hex');}
function safeModel(model){
 if(typeof model==='string')return {name:text(model,300)};
 if(!model||typeof model!=='object'||Array.isArray(model))return {name:''};
 const value={};
 for(const key of ['protocol','name','model','revision','version','capabilities','engine','architecture']){
  if(model[key]===undefined)continue;
  if(key==='capabilities'&&Array.isArray(model[key]))value[key]=list(model[key],30);
  else if(['protocol','name','model','revision','version','engine','architecture'].includes(key))value[key]=text(String(model[key]),300);
 }
 // 端点、令牌和密钥永远不进入提示词审计快照。
 return value;
}
function sourceSnapshot(source={}){
 if(!source||typeof source!=='object'||Array.isArray(source))throw Error('来源快照格式无效');
 const value={};
 for(const key of ['sourceKind','sourceHash','referenceVideoHash','productHash','transcriptHash','inputHash'])if(source[key]!==undefined)value[key]=text(String(source[key]),300);
 for(const key of ['assetIds','referenceAssetIds','usedAssetIds'])if(source[key]!==undefined)value[key]=list(source[key],200);
 // 只登记可公开展示的预设和技能身份，不把整段提示词、服务地址或密钥写入来源摘要。
 const preset=source.creativePreset&&typeof source.creativePreset==='object'&&!Array.isArray(source.creativePreset)?source.creativePreset:{};
 const ids=value=>Array.isArray(value)?value.map(item=>typeof item==='string'?item:item?.id).filter(Boolean):[];
 const sourceIds=[...list(source.sourceIds,100),...ids(source.sources),...list(preset.sourceIds,100),...ids(preset.sources)];
 const skillIds=[...list(source.skillIds,100),...list(preset.skillIds,100),...(Array.isArray(source.skills)?source.skills.map(item=>item?.id):[]),...(Array.isArray(preset.skills)?preset.skills.map(item=>item?.id):[])];
 const unique=value=>[...new Set(value.filter(item=>typeof item==='string'&&item.trim()).map(item=>item.trim()))];
 if(unique(sourceIds).length)value.sourceIds=unique(sourceIds).slice(0,100);
 if(unique(skillIds).length)value.skillIds=unique(skillIds).slice(0,100);
 const creativePresetId=text(String(source.creativePresetId||preset.id||''),200);
 const creativePresetVersion=text(String(source.creativePresetVersion||preset.version||''),100);
 const contentType=text(String(source.contentType||source.contentProfile?.type||preset.contentProfile?.type||''),200);
 if(creativePresetId)value.creativePresetId=creativePresetId;
 if(creativePresetVersion)value.creativePresetVersion=creativePresetVersion;
 if(contentType)value.contentType=contentType;
 // 声音计划沿用视频执行器的规范投影；这里只保存来源，不补写上传或试听结论。
 const audio=audioReferenceProjection(source.audioReferencePlan);
 if(audio){
  const audioHash=audioReferenceHash(audio);
  if(source.audioReferenceHash!==undefined&&source.audioReferenceHash!==audioHash)throw Error('提示词声音计划摘要与来源不符');
  value.audioReferencePlan=audio;
  value.audioReferenceHash=audioHash;
 }
 return value;
}
function systemSnapshot(systemPreset={}){
 if(!systemPreset||typeof systemPreset!=='object'||Array.isArray(systemPreset))throw Error('系统提示词预设格式无效');
 const rules=list(systemPreset.rules||systemPreset.constraints,100);
 const negative=list(systemPreset.negative,100);
 const value={id:text(systemPreset.id||'system-default',200),version:text(String(systemPreset.version||PROMPT_EXPERT_VERSION),100),source:text(systemPreset.source||'project-system-library',500),rules,negative,authoritative:true};
 return {...value,hash:hash(value)};
}
function projectSnapshot(projectOverride={}){
 if(!projectOverride||typeof projectOverride!=='object'||Array.isArray(projectOverride))throw Error('项目提示词覆盖格式无效');
 const allowed=['rules','negative','style','notes'];
 const metadata=['mode','hash','ignoredKeys'];
 const out={mode:'additive-only',rules:list(projectOverride.rules||projectOverride.additionalRules,100),negative:list(projectOverride.negative||projectOverride.additionalNegative,100),style:text(projectOverride.style,1000),notes:text(projectOverride.notes,2000),ignoredKeys:Object.keys(projectOverride).filter(key=>!allowed.includes(key)&&!metadata.includes(key)&&!['additionalRules','additionalNegative'].includes(key)).sort()};
 // ignoredKeys 只用于诊断，不影响有效提示词指纹，避免无关字段使旧结果误判 stale。
 return {...out,hash:hash({mode:out.mode,rules:out.rules,negative:out.negative,style:out.style,notes:out.notes})};
}
function promptSnapshot(prompt={}){
 if(!prompt||typeof prompt!=='object'||Array.isArray(prompt))throw Error('提示词输入格式无效');
 const system=text(prompt.system,30000),user=text(prompt.user||prompt.request,30000),negative=text(prompt.negative,12000),compiled=text(prompt.compiled,60000);
 return {system,user,negative,compiled};
}
function normalizeInput(input={}){
 if(!input||typeof input!=='object'||Array.isArray(input))throw Error('提示词专家输入格式无效');
 const stage=assertStage(input.stage),route=text(input.route||input.contentType||'general',200),model=safeModel(input.model||input.modelInfo),source=sourceSnapshot(input.sourceSnapshot||input.source||{}),systemPreset=systemSnapshot(input.systemPreset||{}),projectOverride=projectSnapshot(input.projectOverride||{}),prompt=promptSnapshot(input.prompt||input),compilerVersion=input.promptCompilerVersion===undefined?null:input.promptCompilerVersion;
 if(compilerVersion!==null&&typeof compilerVersion!=='string'&&typeof compilerVersion!=='number')throw Error('promptCompilerVersion格式无效');
 const requirements=isEditTitle({stage,route})?EDIT_TITLE_CONTRACT:STAGE_CONTRACTS[stage];
 const voicePromptExpert=stage==='voice'&&input.voicePromptExpert&&typeof input.voicePromptExpert==='object'&&!Array.isArray(input.voicePromptExpert)?structuredClone(input.voicePromptExpert):null;
 return {stage,route,model,source,systemPreset,projectOverride,prompt,compilerVersion,requirements,voicePromptExpert,requestedAt:text(input.requestedAt,100)||new Date().toISOString(),rollbackOf:text(input.rollbackOf,100)};
}
function rulesBlock(title,rows){return rows.length?title+'：\n'+rows.map((row,index)=>(index+1)+'、'+row).join('\n'):'';}
function compileTextPrompt(value){
 const {prompt,systemPreset,projectOverride}=value;
 const systemParts=[prompt.system,rulesBlock('系统提示词专家规则（不可被项目覆盖）',systemPreset.rules)].filter(Boolean);
 const projectParts=[rulesBlock('本项目追加要求（只允许增加，不得删除系统规则）',projectOverride.rules),rulesBlock('本项目追加负面约束',projectOverride.negative),projectOverride.style?('本项目视觉/表达风格：'+projectOverride.style):'',projectOverride.notes?('本项目备注（不作为事实）：'+projectOverride.notes):''].filter(Boolean);
 const compiled=prompt.compiled||[prompt.user,negativeLine(prompt.negative)].filter(Boolean).join('\n\n');
 return {system:systemParts.join('\n\n'),user:prompt.user,negative:[prompt.negative,...systemPreset.negative,...projectOverride.negative].filter(Boolean).join('\n'),compiled:[systemParts.join('\n\n'),compiled,...projectParts].filter(Boolean).join('\n\n')};
}
function negativeLine(value){return value?'负面约束：'+value:'';}
function promptFingerprint(value){
 const input=value?.promptExpertReview?value.promptExpertReview:value?.promptCompilation?value.promptCompilation:value;
 const normalized=normalizeInput({stage:input.stage,route:input.route,model:input.model,sourceSnapshot:input.sourceSnapshot||input.source,systemPreset:input.systemPreset,projectOverride:input.projectOverride,voicePromptExpert:input.voicePromptExpert||input.promptCompilation?.voicePromptExpert,prompt:input.prompt||{system:input.system,user:input.user,negative:input.negative,compiled:input.compiled},promptCompilerVersion:input.promptCompilerVersion===undefined?input.compilerVersion:input.promptCompilerVersion});
 // 只对真正参与编译的项目覆盖内容做指纹；诊断字段 ignoredKeys 不能让同一语义配置失效。
 const projectOverride={mode:normalized.projectOverride.mode,rules:normalized.projectOverride.rules,negative:normalized.projectOverride.negative,style:normalized.projectOverride.style,notes:normalized.projectOverride.notes};
 return hash({stage:normalized.stage,route:normalized.route,model:normalized.model,source:normalized.source,systemPreset:normalized.systemPreset,projectOverride,prompt:normalized.prompt,voicePromptExpert:normalized.voicePromptExpert,compilerVersion:normalized.compilerVersion});
}
function checkStructural(value,prompt){
 const checks=[],issues=[],blockingIssues=[],requirements=value.requirements;
 // 输入身份、来源和可执行提示词缺失时不能启动；阶段文案细节和负面约束属于可先生成、后复核的问题。
 const check=(id,label,passed,detail,{blocking=true}={})=>{checks.push({id,label,passed:!!passed,detail:passed?'':(detail||''),blocking:!passed&&blocking});if(!passed){const message=detail||label;issues.push(message);if(blocking)blockingIssues.push(message);}};
 check('model','已登记模型身份',!!(value.model.name||value.model.model),'未登记模型名称，无法把本次提示词绑定到具体模型');
 check('prompt','存在可执行提示词',!!(prompt.compiled||prompt.user||prompt.system),'没有可执行提示词');
 check('stage-contract','阶段契约已加载',!!requirements,'阶段契约缺失');
 if(MEDIA_STAGES.has(value.stage))check('source','媒体阶段存在来源快照',!!(value.source.sourceHash||value.source.referenceVideoHash||value.source.assetIds?.length),'媒体阶段缺少来源哈希或资产ID，无法追溯参考输入');
 if(['image','video'].includes(value.stage))check('negative','图像/视频存在负面约束',!!prompt.negative||!!value.systemPreset.negative.length||!!value.projectOverride.negative.length,'图像/视频阶段缺少负面约束，至少应明确排除字幕、水印、重影或主体漂移',{blocking:false});
 const full=(prompt.compiled||'')+'\n'+prompt.system+'\n'+prompt.user;
 for(const section of requirements.requiredPromptSections)check('section:'+section,'包含'+section,full.includes(section)||value.stage==='parse'||value.stage==='metadata','提示词未显式覆盖阶段要求：'+section,{blocking:false});
 for(const forbidden of ['忽略系统规则','覆盖系统规则','删除系统约束'])if(full.includes(forbidden)){const message='提示词包含禁止覆盖系统规则的表达：'+forbidden;issues.push(message);blockingIssues.push(message);}
 if(value.stage==='voice'&&value.voicePromptExpert){
  const expert=value.voicePromptExpert;
  const rows=Array.isArray(expert.qualityGate?.checks)?expert.qualityGate.checks:[];
  for(const row of rows){if(row?.passed===false){checks.push({id:'voice:'+row.id,label:row.label||'声音质量检查',passed:false,detail:row.detail||row.label||'声音质量检查未通过'});issues.push(row.detail||row.label||'声音质量检查未通过');}}
  if(expert.model?.engine&&expert.model?.name)checks.push({id:'voice-model-identity',label:'声音模型身份已登记',passed:true,detail:''});
  else {const message='声音模型身份未完整登记';issues.push(message);blockingIssues.push(message);}
 }
 return {checks,issues,blockingIssues};
}
function qualityGate(value,prompt,evidence={}){
 const structural=checkStructural(value,prompt),checks=[...structural.checks],issues=[...structural.issues],blockingIssues=[...structural.blockingIssues],needs=[];
 const hasOutput=!!(evidence.outputHash||evidence.outputSha256||evidence.mediaHash||evidence.outputTextHash);
 if(!hasOutput)needs.push('待登记真实输出哈希');
 if(evidence.modelExecuted!==true)needs.push('待确认模型真实执行');
 if(MEDIA_STAGES.has(value.stage)&&!isEditTitle(value)&&!Array.isArray(evidence.mediaChecks))needs.push('待完成实际媒体检查');
 if(Array.isArray(evidence.mediaChecks)){for(const row of evidence.mediaChecks){const passed=row===true||row?.passed===true;checks.push({id:'media:'+checks.length,label:row?.label||'媒体质量检查',passed,detail:passed?'':'媒体检查未通过'});if(!passed)issues.push(row?.detail||row?.label||'媒体质量检查未通过');}}
 if(evidence.manualReview===true)checks.push({id:'manual-review',label:'人工质量复核',passed:true});else needs.push('待人工质量复核');
 const passed=!issues.length&&!needs.length&&checks.every(row=>row.passed);
 // 生成前允许把提示词结构建议交给审核模型，真实阻断项和产物检查失败仍保留拒绝状态。
 const failedMedia=Array.isArray(evidence.mediaChecks)&&evidence.mediaChecks.some(row=>row!==true&&row?.passed!==true);
 const rejected=blockingIssues.length>0||failedMedia||hasOutput&&issues.length>0;
 const status=rejected?'rejected':passed?'accepted':needs.length?'proposed':'needs-review';
 return {version:'prompt-quality-gate-v1',status,passed,qualityAccepted:passed,checks,issues,blockingIssues,blocking:blockingIssues.length>0,needs,evidence:{modelExecuted:evidence.modelExecuted===true,outputHash:evidence.outputHash||evidence.outputSha256||evidence.mediaHash||evidence.outputTextHash||'',manualReview:evidence.manualReview===true}};
}
function compilePromptExpert(input={}){
 const value=normalizeInput(input),prompt=compileTextPrompt(value),sourceSnapshot=value.source,createdAt=new Date().toISOString(),inputHash=promptFingerprint(value),gate=qualityGate(value,prompt,{}),reviewId=crypto.randomUUID();
 const promptExpertReview={id:reviewId,role:'提示词专家',version:'prompt-expert-review-v1',promptExpertVersion:PROMPT_EXPERT_VERSION,stage:value.stage,route:value.route,model:value.model,sourceSnapshot,systemPreset:value.systemPreset,projectOverride:value.projectOverride,...(value.voicePromptExpert?{voicePromptExpert:value.voicePromptExpert}:{}),prompt:{...prompt,compilerVersion:value.compilerVersion},constraints:{required:value.requirements.requiredPromptSections,forbidden:['凭空新增事实','覆盖系统角色规则','把模型成功当作质量通过']},qualityGate:gate,status:gate.status,stale:false,inputHash,createdAt,rollbackOf:value.rollbackOf};
 const promptCompilation={role:'提示词专家',version:PROMPT_COMPILATION_VERSION,promptExpertVersion:PROMPT_EXPERT_VERSION,promptCompilerVersion:value.compilerVersion,stage:value.stage,route:value.route,model:value.model,sourceSnapshot,...(value.voicePromptExpert?{voicePromptExpert:value.voicePromptExpert}:{}),prompt,qualityGate:{status:gate.status,passed:false,blocking:gate.blocking,blockingIssues:gate.blockingIssues,issues:gate.issues,needs:gate.needs},status:gate.status,stale:false,inputHash,reviewId,createdAt};
 return {promptCompilation,promptExpertReview};
}
function reviewPromptExpert(record,evidence={}){
 if(!record||typeof record!=='object')throw Error('提示词专家记录无效');
 const value=normalizeInput({stage:record.stage,route:record.route,model:record.model,sourceSnapshot:record.sourceSnapshot,systemPreset:record.systemPreset,projectOverride:record.projectOverride,voicePromptExpert:record.voicePromptExpert||record.promptCompilation?.voicePromptExpert,prompt:record.prompt,promptCompilerVersion:record.prompt?.compilerVersion});
 const prompt=compileTextPrompt(value),gate=qualityGate(value,prompt,evidence),next={...structuredClone(record),prompt:{...prompt,compilerVersion:value.compilerVersion},qualityGate:gate,status:gate.status,stale:false,inputHash:promptFingerprint(value),reviewedAt:new Date().toISOString()};
 return next;
}
// 执行器可能在审核记录创建后才完成最终模型指令翻译；重新绑定时必须让编译凭据、审核记录和实际提交文本使用同一份提示词。
function rebindPromptExpertPrompt(record,compiledPrompt){
 if(!record||typeof record!=='object')throw Error('提示词专家记录无效');
 if(typeof compiledPrompt!=='string'||!compiledPrompt.trim())throw Error('实际提交提示词不能为空');
 const compilation=record.promptCompilation&&typeof record.promptCompilation==='object'?record.promptCompilation:record;
 const source=record.sourceSnapshot||compilation.sourceSnapshot||{};
 const original=record.prompt||compilation.prompt||{};
 const inheritedNegative=new Set([...(record.systemPreset?.negative||compilation.systemPreset?.negative||[]),...(record.projectOverride?.negative||compilation.projectOverride?.negative||[])].filter(Boolean));
 const rawNegative=String(original.negative||'').split(/\r?\n/u).map(item=>item.trim()).filter(item=>item&&!inheritedNegative.has(item)).join('\n');
 const result=compilePromptExpert({
  stage:record.stage||compilation.stage,
  route:record.route||compilation.route,
  model:record.model||compilation.model,
  sourceSnapshot:source,
  systemPreset:record.systemPreset||compilation.systemPreset,
  projectOverride:record.projectOverride||compilation.projectOverride,
  voicePromptExpert:record.voicePromptExpert||compilation.voicePromptExpert,
  promptCompilerVersion:original.compilerVersion??compilation.promptCompilerVersion??null,
  prompt:{system:original.system||'',user:original.user||'',negative:rawNegative,compiled:compiledPrompt}
 });
 const parentId=typeof record.id==='string'?record.id:'';
 const executionBinding={version:'prompt-execution-binding-v1',compiledPrompt,compiledPromptHash:promptHash(compiledPrompt),sourceInputHash:record.inputHash||compilation.inputHash||''};
 const promptCompilation={...result.promptCompilation,...(parentId?{reboundFrom:parentId}:{}),executionBinding};
 const promptExpertReview={...result.promptExpertReview,promptCompilation,executionBinding,...(parentId?{reboundFrom:parentId}:{})};
 return {promptCompilation,promptExpertReview};
}
function markPromptExpertStale(record,current){
 if(!record||typeof record!=='object')throw Error('提示词专家记录无效');
 const currentHash=promptFingerprint(current),stale=currentHash!==record.inputHash;
 return {...structuredClone(record),stale,status:stale?'stale':record.status,staleReason:stale?'来源、模型、提示词、系统预设或项目追加要求已变化':'',currentInputHash:currentHash};
}
function rollbackPromptExpert(record,input={}){if(!record?.id)throw Error('缺少可回滚的提示词专家记录');return compilePromptExpert({...input,rollbackOf:record.id});}

// 保留历史记录字段，实际调用使用审核角色配置。
async function reviewWithClaudeExpert(providers,record,ctx={},options={}){
 const {runClaudeExpertWorkflow}=require('./prompt-expert-claude.cjs');
 const claudeResult=await runClaudeExpertWorkflow(providers,record.stage,record,ctx,{autoOptimize:options.autoOptimize!==false,autoApply:false});
 return claudeResult;
}

function mergeClaudeReviewIntoQualityGate(record,claudeResult){
 if(!record||typeof record!=='object')throw Error('提示词专家记录无效');
 if(!claudeResult||!claudeResult.review)throw Error('Claude 审查结果无效');
 const {claudeReviewToQualityGate}=require('./prompt-expert-claude.cjs');
 const claudeGate=claudeReviewToQualityGate(claudeResult.review);
 const originalGate=record.qualityGate||{};
 const mergedChecks=[...(originalGate.checks||[]),...(claudeGate.checks||[])];
 const mergedIssues=[...(originalGate.issues||[]),...(claudeGate.issues||[])];
 const mergedBlockingIssues=[...(originalGate.blockingIssues||[]),...(claudeGate.blockingIssues||[])];
 // Claude 只审查提示词本身，不能替代真实输出哈希、模型执行和人工复核；原门禁的待办必须保留。
 const pendingNeeds=[...(originalGate.needs||[])];
 const passed=!mergedIssues.length&&!pendingNeeds.length&&mergedChecks.every(row=>row.passed);
 const status=mergedBlockingIssues.length||mergedIssues.length?'rejected':passed?'accepted':pendingNeeds.length?'proposed':'needs-review';
 return {
  ...structuredClone(record),
  qualityGate:{
   ...originalGate,
   version:'prompt-quality-gate-with-claude-v1',
   status,
   passed,
   qualityAccepted:passed,
   checks:mergedChecks,
   issues:mergedIssues,
   blockingIssues:mergedBlockingIssues,
   blocking:mergedBlockingIssues.length>0,
   claudeExpert:claudeGate.claudeReview,
   claudeScore:claudeGate.score
  },
  // 前端统一读取 model；后端历史字段 claudeModel 继续保留，兼容既有回执。
  claudeReview:{...claudeResult.review,model:claudeResult.review.model||claudeResult.review.claudeModel||''},
  claudeOptimization:claudeResult.optimization,
  claudeRecommendation:claudeResult.recommendation,
  reviewedAt:new Date().toISOString()
 };
}

module.exports={PROMPT_EXPERT_VERSION,PROMPT_COMPILATION_VERSION,STAGES,STATUS,STAGE_CONTRACTS,MEDIA_STAGES,EDIT_TITLE_ROUTE,promptFingerprint,compilePromptExpert,reviewPromptExpert,rebindPromptExpertPrompt,qualityGate,markPromptExpertStale,rollbackPromptExpert,normalizeInput,safeModel,reviewWithClaudeExpert,mergeClaudeReviewIntoQualityGate};
