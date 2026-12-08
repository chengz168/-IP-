// 提示词专家的只读展示适配层。只读取运行记录中的审计快照，不根据当前配置补造历史调用。
export const promptExpertStageKeys=['parse','rewrite','episodes','shots','assets','image','video','voice','edit','cover','metadata'];
export const promptExpertStageNames={
 parse:'解析与对标',rewrite:'文案改写',episodes:'拆集',shots:'分镜',assets:'资产',image:'图片',video:'视频',voice:'声音',edit:'剪辑',cover:'封面',metadata:'发布文案'
};

const stepStageKeys={
 // 第一步包含解析、参考脚本、选题和商品脚本等入口；其中部分服务端沿用 rewrite 阶段契约。
 0:new Set(['parse','rewrite']),
 1:new Set(['rewrite']),
 2:new Set(['voice']),
 // 视频生成中的当前集合成使用 edit 审计；具体运行类型仍由下方步骤目录单独限制。
 3:new Set(['episodes','shots','assets','image','video','edit']),
 4:new Set(['edit']),
 5:new Set(['cover']),
 6:new Set(['metadata'])
};
const runTypesByStep={
 0:new Set(['extract','reference-analysis','reference-script','brain-study','brain-review','brain-topics','brain-copies','copy-topics','copy-topic-candidates','copy-marketing-candidates','copy-copy-candidates','marketing','topic','product-collect','product-script']),
 1:new Set(['rewrite','legal','translate']),
 2:new Set(['speech','speech-test','voice-training','voice-design','voice-preview','voice-trim','voice-import','voice-recording','story-align-narration']),
 3:new Set(['avatar','avatar-optimize','avatar-background','video-plan','story-split-episodes','story-split-shots','story-extract-assets','story-image','story-video','story-compose','story-translation','product-shot-design','product-introduction','product-video','material-analysis']),
 4:new Set(['transcribe','subtitle-proofread','subtitle-auxiliary','render','silence-analysis','edit-title']),
 5:new Set(['frame','title','cover','cover-video']),
 6:new Set(['publish','publish-metadata'])
};
const text=value=>typeof value==='string'?value.trim():'';
const list=value=>Array.isArray(value)?value.filter(item=>item!==null&&item!==undefined).map(item=>typeof item==='string'?item.trim():item).filter(item=>item!==''&&item!==null):[];
const first=(...values)=>values.find(value=>value!==undefined&&value!==null&&value!=='');
const asObject=value=>value&&typeof value==='object'&&!Array.isArray(value)?value:null;

function stageKey(value){
  const key=text(value).toLowerCase();
  if(promptExpertStageKeys.includes(key))return key;
  const aliases={analysis:'parse',extract:'parse',script:'parse',composition:'edit',subtitle:'edit',subtitles:'edit',publish:'metadata'};
  return aliases[key]||'';
}

function sourceSnapshot(value){
  const source=asObject(value)||{};
  const assets=list(first(source.assetIds,source.referenceAssetIds,source.referenceAssets)).map(item=>typeof item==='string'?item:(item?.id||item?.name||'' )).filter(Boolean);
  return {sourceHash:text(source.sourceHash),referenceVideoHash:text(source.referenceVideoHash),productHash:text(source.productHash),assetIds:assets,creativePresetId:text(source.creativePresetId),creativePresetVersion:text(source.creativePresetVersion),contentType:text(source.contentType),sourceIds:list(source.sourceIds),skillIds:list(source.skillIds)};
}

function qualityGate(value,constraints={}){
  const gate=asObject(value)||{};
  const passed=gate.passed===true?true:gate.passed===false?false:null;
  const rawEvidence=asObject(gate.evidence),evidence=list(gate.evidence);
  // 服务端后审使用对象保存证据；只转换明确存在的字段，不能用当前配置补造执行记录。
  if(rawEvidence){
    if(typeof rawEvidence.modelExecuted==='boolean')evidence.push({label:rawEvidence.modelExecuted?'已记录真实模型执行':'尚未确认真实模型执行',passed:rawEvidence.modelExecuted});
    if(text(rawEvidence.outputHash))evidence.push({label:'真实输出哈希 '+rawEvidence.outputHash.slice(0,16)+'…',passed:true});
    if(typeof rawEvidence.manualReview==='boolean')evidence.push({label:rawEvidence.manualReview?'已完成人工质量复核':'待人工质量复核',passed:rawEvidence.manualReview});
  }
  for(const row of list(gate.checks))if(row&&typeof row==='object'&&text(row.label))evidence.push({label:row.label,passed:row.passed===true});
  // Claude 提示词专家证据
  const claudeExpert=asObject(gate.claudeExpert);
  const claudeScore=typeof gate.claudeScore==='number'?gate.claudeScore:null;
  return {passed,blocking:gate.blocking===true,blockingIssues:list(gate.blockingIssues),required:list(first(gate.required,gate.rules,constraints.required)),issues:list(first(gate.issues,gate.risks)),needs:list(gate.needs),evidence,claudeExpert:claudeExpert?{model:text(claudeExpert.model),requestId:text(claudeExpert.requestId),reviewedAt:text(claudeExpert.reviewedAt)}:null,claudeScore};
}

function promptSnapshot(value,compilation){
  const prompt=asObject(value)||{};
  const compiled=first(prompt.compiled,prompt.text,compilation?.compiled);
  const summary=first(prompt.summary,prompt.compiledSummary,prompt.description,compilation?.summary);
  const version=first(prompt.version,prompt.compilerVersion,compilation?.promptCompilerVersion,compilation?.compilerVersion);
  return {version:typeof version==='number'?String(version):text(version),summary:text(summary),compiled:text(compiled),system:text(prompt.system),negative:text(first(prompt.negative,prompt.negativePrompt)),user:text(prompt.user)};
}

const submissionStateLabels={submitting:'提交意图已登记',accepted:'服务已接受',completed:'调用已返回','not-submitted':'已确认未提交'};
const modelCallPhaseLabels={requesting:'请求中',returned:'调用已返回',failed:'请求失败',cancelled:'请求已停止'};
const modelCallCapabilityLabels={text:'文本辅助调用',vision:'视觉辅助调用',speech:'声音生成',asr:'语音识别',video:'视频生成'};
const modelCallRoleLabels={copy:'文案生成',review:'文案审核与优化',reasoning:'推理规划'};
// 只透传运行快照的安全字段；旧记录缺项保持缺项，不能据当前设置猜测来源。
function modelRouteSnapshot(value={}){
 return {...(['openai-compatible','openai-responses','anthropic','ollama','comfyui','bridge','windows','indextts-local','voicestudio-local','musetalk-local','faster-whisper','unknown'].includes(value.provider)?{provider:value.provider}:{}),...(['local','remote','unknown'].includes(value.source)?{source:value.source}:{}),...(typeof value.fallback==='boolean'?{fallback:value.fallback}:{}),...(['','text-roles-disabled','text-role-unconfigured'].includes(value.fallbackReason)?{fallbackReason:value.fallbackReason}:{})};
}
function savedMediaGeneration(run){
 const result=run?.output||run?.failureOutput;
 return asObject(first(result?.material?.storyGeneration,result?.asset?.storyGeneration,result?.storyGeneration));
}
function promptExpertModelEvidence(stage,run){
  const showSubmission=['image','video'].includes(stage),remote=showSubmission?asObject(run?.remote):null;
  const generation=showSubmission?savedMediaGeneration(run):null;
  const remoteExecution=asObject(remote?.modelExecution);
  const savedExecution=remoteExecution?null:asObject(generation?.modelExecution);
  const execution=remoteExecution||savedExecution||{};
  const modelCalls=(Array.isArray(run?.checkpoint?.modelCalls)?run.checkpoint.modelCalls:[]).flatMap(call=>{
    const item=asObject(call);if(!item)return [];
    const capability=text(item.capability),model=text(item.model),phase=text(item.phase),returnedModel=text(item.returnedModel);
    if(!capability&&!model&&!phase&&!returnedModel)return [];
    const role=['copy','review','reasoning'].includes(item.role)?item.role:'';
    return [{capability:capability||'能力未记录',capabilityLabel:modelCallRoleLabels[role]||modelCallCapabilityLabels[capability]||capability||'能力未记录',...(role?{role}:{}),...modelRouteSnapshot(item),model:model||'请求模型未记录',phase:phase||'未记录',phaseLabel:modelCallPhaseLabels[phase]||'调用阶段未记录',returnedModel:returnedModel||'服务端未报告'}];
  });
  if(!showSubmission&&!modelCalls.length)return null;
  const submissionState=text(savedExecution?execution.phase:first(remote?.submissionState,execution.phase));
  const submissionModel=text(first(execution.submittedModel,savedExecution?generation.model:remote?.model));
  return {
    showSubmission,
    submission:remote||savedExecution?{model:submissionModel||'模型未记录',returnedModel:text(execution.returnedModel)||'服务端未报告',stateLabel:submissionStateLabels[submissionState]||'提交状态未记录',...modelRouteSnapshot(execution)}:null,
    modelCalls
  };
}

const receiptHash=value=>typeof value==='string'&&/^[a-f0-9]{64}$/i.test(value.trim())?value.trim().toLowerCase():'';
const receiptText=value=>{
 const result=typeof value==='number'&&Number.isFinite(value)?String(value):text(value);
 return result.length<=256&&!/[\u0000-\u001f\u007f]/u.test(result)&&!/^[a-z][a-z0-9+.-]*:\/\//i.test(result)?result:'';
};
function receiptField(value,kind='text'){
 const present=value!==undefined&&value!==null&&(typeof value!=='string'||value.trim()!=='');
 const normalized=kind==='hash'?receiptHash(value):receiptText(value);
 return {value:normalized,present,valid:!present||Boolean(normalized)};
}
function coverTitleReceipts(stage,input,run){
 if(stage!=='cover'||run?.type!=='title')return [];
 const calls=Array.isArray(run.checkpoint?.modelCalls)?run.checkpoint.modelCalls:[];
 return [
  {kind:'generation',receipt:asObject(input.executionReceipt),auditStage:'cover-title'},
  {kind:'review',receipt:asObject(input.reviewReceipt),auditStage:'cover-title-review'}
 ].filter(({receipt})=>receipt).map(({kind,receipt,auditStage})=>{
  const isReview=kind==='review';
  const model=receiptText(receipt.model),protocol=receiptText(receipt.protocol),requestId=receiptText(receipt.requestId);
  const requestHash=receiptHash(receipt.requestHash),promptHash=receiptHash(receipt.promptHash);
  const outputTextHash=receiptHash(receipt.outputTextHash);
  const responseTextHash=receiptHash(isReview?receipt.responseTextHash:receipt.outputTextHash);
  const responseField=receiptField(isReview?receipt.responseTextHash:receipt.outputTextHash,'hash');
  const outputField=receiptField(receipt.outputTextHash,'hash');
  // 先用阶段与请求摘要定位调用，其他字段只和该调用核对，避免从不同重试拼出回执。
  const matches=requestHash?calls.filter(call=>call?.capability==='text'&&call.phase==='returned'
   &&call.promptSource?.stage===auditStage&&(isReview?call.role==='review':!call.role||call.role==='copy')
   &&receiptHash(call.requestHash)===requestHash):[];
  const sameRequestId=matches.filter(call=>receiptText(call.requestId)===requestId);
  const call=sameRequestId.length===1?sameRequestId[0]:null;
  const requestedModel=receiptText(first(call?.requestedModel,call?.model));
  const returnedModel=receiptText(call?.returnedModel);
  const observedHash=receiptHash(call?.outputTextHash);
  let bindingStatus='unverifiable';
  if(!responseField.valid||!outputField.valid||!receiptField(receipt.requestId).valid)bindingStatus='conflict';
  else if(model&&protocol&&requestHash&&promptHash&&(!isReview||receipt.status==='reviewed')){
   if(!sameRequestId.length&&matches.length)bindingStatus='conflict';
   else if(call){
    const recordedModel=returnedModel||requestedModel,recordedProtocol=receiptText(call.protocol);
    const recordedPromptHash=receiptHash(call.promptSource?.promptHash);
    if((recordedModel&&model!==recordedModel)||(recordedProtocol&&protocol!==recordedProtocol)
      ||(recordedPromptHash&&promptHash!==recordedPromptHash)||(observedHash&&responseTextHash&&responseTextHash!==observedHash)){
     bindingStatus='conflict';
    }else if(recordedModel&&recordedProtocol&&recordedPromptHash){
     bindingStatus=responseTextHash&&observedHash?'verified':'partial';
    }
   }
  }
  const matchedCall=bindingStatus==='verified'||bindingStatus==='partial';
  return {kind,bindingStatus,model,protocol,requestId,requestHash,promptHash,outputTextHash,responseTextHash,
   requestedModel:matchedCall?requestedModel:'',returnedModel:matchedCall?returnedModel:''};
 });
}
function receiptSkillSources(value){
 return list(value).slice(0,100).flatMap(item=>{
  const skill=asObject(item),id=receiptText(typeof item==='string'?item:first(skill?.id,skill?.skillId));
  return id?[{id,version:receiptText(skill?.version)}]:[];
 });
}
function promptExpertExecutionReceipt(stage,input,run){
 if(!['image','video'].includes(stage))return null;
 const receipt=asObject(input.executionReceipt);
 if(!receipt)return null;
 const expectedPhase=stage==='image'?'image-generation':'video-generation';
 const remote=asObject(run?.remote)||{},generation=savedMediaGeneration(run);
 const submitted=!asObject(remote.modelExecution)&&asObject(generation?.modelExecution)?generation:remote;
 const execution=asObject(submitted.modelExecution),promptSource=asObject(execution?.promptSource);
 const actual={
  model:receiptText(first(execution?.returnedModel,execution?.submittedModel,execution?.requestedModel,execution?.model,submitted.model)),
  protocol:receiptText(first(execution?.protocol,submitted.protocol)),
  requestId:receiptText(first(execution?.promptId,execution?.providerRequestId,execution?.requestId,submitted.promptId,submitted.requestId,submitted===remote?run?.remoteId:'')),
  requestHash:receiptHash(first(execution?.requestHash,submitted.graphSha256)),
  promptHash:receiptHash(first(execution?.promptHash,submitted.promptExecution?.promptHash)),
  outputHash:receiptHash(first(execution?.outputHash,execution?.outputSha256,run?.output?.outputSha256,generation?.outputSha256)),
  promptCompilerVersion:receiptText(first(execution?.promptCompilerVersion,promptSource?.compilerVersion)),
  skillSources:Array.isArray(promptSource?.skills)?receiptSkillSources(promptSource.skills):null
 };
 const storedFields={
  phase:receiptField(receipt.phase),
  model:receiptField(receipt.model),protocol:receiptField(receipt.protocol),requestId:receiptField(receipt.requestId),
  requestHash:receiptField(receipt.requestHash,'hash'),promptHash:receiptField(receipt.promptHash,'hash'),
  outputHash:receiptField(first(receipt.outputHash,receipt.outputSha256),'hash'),
  promptCompilerVersion:receiptField(receipt.promptCompilerVersion)
 };
 const stored={
  phase:storedFields.phase.value,model:storedFields.model.value,protocol:storedFields.protocol.value,requestId:storedFields.requestId.value,
  requestHash:storedFields.requestHash.value,promptHash:storedFields.promptHash.value,outputHash:storedFields.outputHash.value,
  promptCompilerVersion:storedFields.promptCompilerVersion.value,
  skillSources:Array.isArray(receipt.skillSources)?receiptSkillSources(receipt.skillSources):null
 };
 const fieldLabels={model:'模型',protocol:'协议',requestId:'任务 ID',requestHash:'请求摘要',promptHash:'提示词摘要',outputHash:'产物摘要',promptCompilerVersion:'编译版本',skillSources:'技能来源'};
 const bindingConflicts=[],unverifiableFields=[],invalidFields=[];
 if(!storedFields.phase.valid)invalidFields.push('阶段');
 // 阶段缺失由 requiredFields 归为“无法核验”；只有明确提供了阶段但与当前阶段不一致，才算冲突。
 if(storedFields.phase.valid&&storedFields.phase.present&&stored.phase!==expectedPhase)bindingConflicts.push('阶段');
 for(const [field,label] of Object.entries(fieldLabels)){
  if(field!=='skillSources'&&!storedFields[field]?.valid)invalidFields.push(label);
 }
 const requiredFields=['phase','model','protocol','requestId','requestHash','outputHash','promptCompilerVersion'];
 for(const field of requiredFields){
  const label=field==='phase'?'阶段':fieldLabels[field];
  if(!storedFields[field]?.present)unverifiableFields.push(label);
 }
 let compared=0;
 for(const [field,label] of Object.entries(fieldLabels)){
  const saved=stored[field],observed=actual[field];
  if(invalidFields.includes(label))continue;
  if(saved===null||saved==='')continue;
  if(observed===null||observed===''){unverifiableFields.push(label);continue;}
  compared++;
  const equal=field==='skillSources'
   ?JSON.stringify([...saved].sort((a,b)=>(a.id+'|'+a.version).localeCompare(b.id+'|'+b.version)))===JSON.stringify([...observed].sort((a,b)=>(a.id+'|'+a.version).localeCompare(b.id+'|'+b.version)))
   :saved===observed;
  if(!equal)bindingConflicts.push(label);
 }
 const runBound=Boolean(run?.id&&execution&&execution.phase==='completed');
 const bindingStatus=invalidFields.length||bindingConflicts.length?'conflict':!runBound||compared===0||unverifiableFields.length?'unverifiable':'verified';
 const bindingNote=bindingStatus==='conflict'
  ?invalidFields.length?'回执包含无效字段，不能作为有效执行证据。':'回执与本次运行记录存在冲突。'
  :!runBound?'无法核对：缺少已完成的关联运行执行记录。'
   :compared===0?'无法核对：没有可比较的实际运行字段。'
    :unverifiableFields.length?'无法核对以下回执字段：'+unverifiableFields.join('、')+'。':'';
 return {
  phase:expectedPhase,
  model:stored.model||actual.model,protocol:stored.protocol||actual.protocol,
  requestId:stored.requestId||actual.requestId,
  requestHash:stored.requestHash||actual.requestHash,promptHash:stored.promptHash||actual.promptHash,
  outputHash:stored.outputHash||actual.outputHash,
  promptCompilerVersion:stored.promptCompilerVersion||actual.promptCompilerVersion,
  skillSources:stored.skillSources===null?(actual.skillSources||[]):stored.skillSources,
  bindingStatus,bindingConflicts,unverifiableFields,bindingNote,
  ...(invalidFields.length?{invalidFields}: {})
 };
}

const audioId=value=>typeof value==='string'&&/^[A-Za-z0-9_-]+$/.test(value)?value:'';
const audioSha=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value)?value:'';
function audioItemSnapshot(value){
 const item=asObject(value),range=asObject(item?.sourceRange);
 if(!item||!range)return null;
 const speakerLabel=text(item.speakerLabel);
 if(!speakerLabel||speakerLabel!==item.speakerLabel||/[\u0000-\u001f\u007f]/u.test(speakerLabel)||!/^S[1-9][0-9]*$/.test(item.speakerId)||!Number.isSafeInteger(Number(item.speakerId.slice(1))))return null;
 if(!['roleAssetId','voiceId','sourceSampleId','referenceSampleId'].every(key=>audioId(item[key]))||!['sourceSha256','referenceSha256'].every(key=>audioSha(item[key])))return null;
 if(!Number.isSafeInteger(item.audioIndex)||item.audioIndex<1||item.audioIndex>3||item.subjectIndex!==undefined&&(!Number.isSafeInteger(item.subjectIndex)||item.subjectIndex<1||item.subjectIndex>9))return null;
 if(!Number.isSafeInteger(range.startMs)||!Number.isSafeInteger(range.endMs)||range.startMs<0||range.endMs<=range.startMs||!Number.isFinite(item.duration)||item.duration<2||item.duration>15)return null;
 const requested=(range.endMs-range.startMs)/1000;
 if(requested<2||requested>15||Math.abs(item.duration-requested)>.05+Number.EPSILON*Math.max(item.duration,requested))return null;
 return {roleAssetId:item.roleAssetId,speakerLabel,speakerId:item.speakerId,audioIndex:item.audioIndex,...(item.subjectIndex!==undefined?{subjectIndex:item.subjectIndex}:{}),voiceId:item.voiceId,sourceSampleId:item.sourceSampleId,sourceSha256:item.sourceSha256,referenceSampleId:item.referenceSampleId,referenceSha256:item.referenceSha256,sourceRange:{startMs:range.startMs,endMs:range.endMs},duration:item.duration};
}
function audioPlanSnapshot(value){
 const plan=asObject(value);
 if(!plan||plan.version!==1||plan.audioReferenceCompilerVersion!==1||!Array.isArray(plan.items)||!plan.items.length||plan.items.length>3)return null;
 const items=plan.items.map(audioItemSnapshot);
 if(items.some((item,index)=>!item||item.audioIndex!==index+1))return null;
 for(const key of ['roleAssetId','speakerLabel','speakerId','referenceSampleId','referenceSha256'])if(new Set(items.map(item=>item[key])).size!==items.length)return null;
 const subjects=items.filter(item=>item.subjectIndex!==undefined).map(item=>item.subjectIndex);
 if(new Set(subjects).size!==subjects.length)return null;
 const totalDuration=items.reduce((sum,item)=>sum+item.duration,0);
 if(totalDuration>15||plan.totalDuration!==totalDuration)return null;
 // 此处只裁剪已保存记录；不读取样本文件、不重新计算字节摘要，也不代替后端校验。
 return {version:1,audioReferenceCompilerVersion:1,items,totalDuration};
}
function promptExpertAudioEvidence(stage,input,compilation,run,assets){
 if(stage!=='video')return null;
 const plans=[],notes=[],conflicts=[];
 let hasEvidence=false;
 function add(phase,label,holder){
  const value=asObject(holder);
  if(!value||value.audioReferencePlan==null&&value.audioReferenceHash==null)return;
  hasEvidence=true;
  const plan=audioPlanSnapshot(value.audioReferencePlan),hash=audioSha(value.audioReferenceHash);
  if(!plan){notes.push(label+'缺少可展示的有效声音计划。');return;}
  if(!hash)notes.push(label+'未保存有效的声音计划摘要。');
  const existing=plans.find(row=>row.phase===phase&&row.hash===hash&&JSON.stringify(row.plan)===JSON.stringify(plan));
  if(existing){if(!existing.sources.includes(label))existing.sources.push(label);return;}
  plans.push({phase,sources:[label],hash,plan});
 }
 add('compiled','本条审查快照',input.sourceSnapshot);
 add('compiled','本条编译快照',compilation.sourceSnapshot);
 add('compiled','原参数编译快照',run?.parameters?.promptCompilation?.sourceSnapshot);
 add('compiled','原参数审查快照',run?.parameters?.promptExpertReview?.sourceSnapshot);
 add('compiled','原输入编译快照',run?.parameters?.input?.promptCompilation?.sourceSnapshot);
 add('compiled','原输入审查快照',run?.parameters?.input?.promptExpertReview?.sourceSnapshot);
 add('parameters','生成前冻结参数',run?.parameters?.input);
 const remote=asObject(run?.remote);
 add('remote','原提交输入',remote?.input);
 add('remote','原提交记录',remote);
 // 只接受该次输出明确指向的素材，不能按当前角色或相似摘要猜选其他任务的产物。
 const outputMaterial=asObject(run?.output?.material),materialId=audioId(outputMaterial?.id);
 const matches=materialId&&Array.isArray(assets)?assets.filter(asset=>asset?.id===materialId):[];
 const material=asObject(outputMaterial?.storyGeneration)?outputMaterial:matches.length===1?matches[0]:null;
 add('artifact','本次产物保存的计划',material?.storyGeneration);
 const uploaded=Array.isArray(remote?.audioReferences)?remote.audioReferences:[];
 if(uploaded.length)hasEvidence=true;
 if(!hasEvidence)return null;
 const planSignatures=new Set(plans.map(row=>JSON.stringify(row.plan))),hashes=new Set(plans.map(row=>row.hash).filter(Boolean));
 if(planSignatures.size>1||hashes.size>1)conflicts.push('编译、冻结参数、提交或产物中的角色声音计划不一致，需核对来源。');
 const remotePlans=plans.filter(row=>row.phase==='remote');
 const uploads=uploaded.slice(0,3).flatMap(raw=>{
  const item=audioItemSnapshot(raw),uploadSha256=audioSha(raw?.uploadSha256);
  if(!item||!uploadSha256||raw?.type!=='input'||!text(raw?.name)||typeof raw?.subfolder!=='string'||!text(raw?.uploadedPath)){
   notes.push('原提交记录存在不完整的音频上传条目，未将其标为已上传。');return [];
  }
  const matchesPlan=remotePlans.length>0&&remotePlans.every(row=>JSON.stringify(row.plan.items[item.audioIndex-1])===JSON.stringify(item));
  if(!matchesPlan||uploadSha256!==item.referenceSha256)conflicts.push('Audio '+item.audioIndex+' 的上传记录与原提交声音计划或样本摘要不一致。');
  return [{...item,uploadSha256,matchesPlan:matchesPlan&&uploadSha256===item.referenceSha256}];
 });
 if(new Set(uploads.map(item=>item.audioIndex)).size!==uploads.length||new Set(uploads.map(item=>item.referenceSampleId)).size!==uploads.length)conflicts.push('原提交音频上传记录存在重复编号或重复执行样本。');
 if(uploaded.length>3)conflicts.push('原提交音频上传记录超过三项，需核对原任务。');
 if(remotePlans.length&&uploads.length!==remotePlans[0].plan.items.length)notes.push('原提交的音频上传记录不完整。');
 const imageReferences=(Array.isArray(remote?.references)?remote.references:[]).slice(0,9).flatMap((row,index)=>{
  const assetId=audioId(row?.assetId),storyAssetId=audioId(row?.storyAssetId),sha256=audioSha(row?.sha256);
  return assetId&&sha256?[{subjectIndex:index+1,assetId,...(storyAssetId?{roleAssetId:storyAssetId}:{}),sha256}]:[];
 });
 for(const row of remotePlans)for(const item of row.plan.items)if(item.subjectIndex!==undefined){
  const image=imageReferences.find(image=>image.subjectIndex===item.subjectIndex);
  if(!image)notes.push(item.speakerId+' 的原提交图片来源记录不完整。');
  else if(image.roleAssetId!==item.roleAssetId)conflicts.push(item.speakerId+' 的 Subject 图片与声音角色资产不一致。');
 }
 const state=['submitting','accepted','completed','not-submitted'].includes(remote?.submissionState)?remote.submissionState:'',promptId=audioId(run?.remoteId),accepted=remote?.kind==='story-comfy-video-v1'&&['accepted','completed'].includes(state)&&Boolean(promptId);
 const stateLabel=accepted?(state==='completed'?'服务已返回，待试听':'服务已接受，待试听'):state==='not-submitted'?'未提交':state==='submitting'?'提交结果待确认':['accepted','completed'].includes(state)?'提交凭据不完整，待核对':'未记录视频提交凭据';
 const graphSha256=asObject(remote?.graph)?audioSha(remote?.graphSha256):'';
 if(remotePlans.length&&!graphSha256)notes.push('原提交缺少任务图或图摘要记录。');
 if(!plans.some(row=>row.phase==='compiled'))notes.push('编译时未记录声音计划；后续执行记录不回填编译历史。');
 return {plans,uploads,imageReferences,submission:{state,stateLabel,accepted,promptId,graphSha256},conflicts:[...new Set(conflicts)],notes:[...new Set(notes)],qualityAccepted:false,qualityLabel:'参考音色待本片试听复核'};
}

function voicePlanSnapshot(value){
 const plan=asObject(value);if(!plan)return null;
 const model=asObject(plan.model)||{},voice=asObject(plan.voice)||{};
 const segments=Array.isArray(plan.segments)?plan.segments.map(row=>({index:Number(row?.index)||0,text:text(row?.text),pauseMs:Number(row?.pauseMs)||0})).filter(row=>row.index>0&&row.text):[];
 const sourceNames={'local-sample':'本地授权音频样本','remote-voice-id':'已配置服务音色ID','voicestudio-voice-id':'本机 VoiceStudio 音色','windows-system-voice':'本机系统音色','voice-description':'文字描述设计音色',none:'未配置音色'};
 const statusNames={'not-configured':'未配置',configured:'已配置',submitted:'已提交，待试听','needs-review':'待试听复核',verified:'已人工试听验证',stale:'已失效'};
 const applicationModes={'review-plan-only':'节奏建议供试听参考','structured-engine-parameters':'结构化引擎参数','model-instruction-supported':'模型支持的指令参数'};
 return {status:statusNames[plan.status]||'待确认',segments,emphasisTerms:list(plan.emphasisTerms),emotion:text(plan.emotion)||'正常',voiceSource:sourceNames[voice.sourceKind]||'来源待确认',model:{engine:text(model.engine),name:text(model.name),protocol:text(model.protocol),version:text(first(model.version,model.revision))},modelName:text(model.name)||'模型未记录',engine:text(model.engine)||'引擎未记录',protocol:text(model.protocol)||'协议未记录',applicationMode:applicationModes[plan.applicationMode]||'方式未记录'};
}

function voiceExpertSnapshot(value,run){
 const voice=asObject(first(value,run?.parameters?.voicePromptExpert,run?.parameters?.promptExpertReview?.voicePromptExpert,run?.output?.voicePromptExpert,run?.output?.promptExpertReview?.voicePromptExpert));
 if(!voice)return null;
 const model=asObject(voice.model)||{};
 return {status:text(voice.status),emotion:text(voice.emotion)||'正常',segments:Array.isArray(voice.segments)?voice.segments.map(item=>({text:text(item?.text),pauseMs:Number(item?.pauseMs)})).filter(item=>item.text):[],emphasisTerms:list(voice.emphasisTerms),voiceSource:text(voice.voice?.sourceKind),model:{engine:text(model.engine),name:text(model.name),protocol:text(model.protocol),version:text(first(model.version,model.revision))},needs:list(voice.qualityGate?.needs),qualityAccepted:voice.qualityGate?.qualityAccepted===true};
}

/** 将服务端审计记录裁成可安全渲染的前端快照。 */
export function normalizePromptExpertReview(value,{run=null,step=null,assets=[]}={}){
  const input=asObject(value)||{};
  const compilation=asObject(first(input.promptCompilation,run?.parameters?.promptCompilation,run?.output?.promptCompilation))||{};
  const model=asObject(first(input.model,compilation.model))||{};
  const gate=qualityGate(first(input.qualityGate,input.quality,compilation.qualityGate),input.constraints);
  const prompt=promptSnapshot(first(input.prompt,input.promptSnapshot),compilation);
  const recordedStage=stageKey(first(input.stage,input.stageKey,compilation.stage));
  // 旧剪辑标题记录曾归到封面，仍按具体运行类型显示在第五步。
  const stage=run?.type==='edit-title'&&recordedStage==='cover'?'edit':recordedStage;
  const stale=input.status==='stale'||input.stale===true||run?.output?.stale===true;
  const status=stale?'stale':text(first(input.status,gate.passed===true?'accepted':gate.passed===false?'rejected':'proposed'))||'proposed';
  const risks=list(first(input.risks,input.risk,gate.issues));
  const source=sourceSnapshot(first(input.sourceSnapshot,input.sources,input.referenceSnapshot,compilation.sourceSnapshot));
  const voicePlan=voicePlanSnapshot(first(input.voicePromptExpert,run?.parameters?.voicePromptExpert,input.voicePromptExpertPlan));
  const voiceReview=voiceExpertSnapshot(first(input.voicePromptExpert,input.promptExpertReview?.voicePromptExpert,compilation.voicePromptExpert),run);
  // 以计划字段供面板展示，同时保留后审状态，避免同一属性被重复声明。
  const voicePromptExpert=voicePlan?{...voicePlan,reviewStatus:voiceReview?.status||'',needs:voiceReview?.needs||[],qualityAccepted:voiceReview?.qualityAccepted===true}:voiceReview;
  const createdAt=text(first(input.createdAt,run?.createdAt));
  // Claude 提示词专家审查结果
  const claudeReview=asObject(input.claudeReview);
  const claudeOptimization=asObject(input.claudeOptimization);
  const claudeRecommendation=asObject(input.claudeRecommendation);
  const storedReview=run?.parameters?.promptExpertReview;
  const canRecordDecision=run?.status==='succeeded'&&Boolean(input.id)&&storedReview?.id===input.id
    &&storedReview.status!=='stale'&&storedReview.stale!==true&&!stale&&Boolean(claudeReview);
  return {
    id:text(first(input.id,input.reviewId,run?.id))||`${run?.id||'prompt-expert'}-${stage||step||'unknown'}`,
    stage:stage||promptExpertStageKeys[step]||'',
    route:text(first(input.route,input.contentType,input.contentProfile?.type)),
    model:{name:text(first(model.name,model.model,input.modelName,compilation.model?.name)),protocol:text(first(model.protocol,input.protocol,compilation.model?.protocol)),revision:text(first(model.revision,model.version,compilation.model?.revision))},
    modelEvidence:promptExpertModelEvidence(stage||promptExpertStageKeys[step]||'',run),
    executionReceipt:promptExpertExecutionReceipt(stage||promptExpertStageKeys[step]||'',input,run),
    titleReceipts:coverTitleReceipts(stage,input,run),
    audioReferenceEvidence:promptExpertAudioEvidence(stage||promptExpertStageKeys[step]||'',input,compilation,run,assets),
    prompt,
    source,
    voicePromptExpert,
    qualityGate:gate,
    risks,
    status,
    createdAt,
    rollbackOf:text(input.rollbackOf),
    runId:text(run?.id),
    runStatus:text(run?.status),
    canRecordDecision,
    claudeReview:claudeReview?{
      version:text(claudeReview.version),
      stage:text(claudeReview.stage),
      model:text(first(claudeReview.model,claudeReview.claudeModel)),
      protocol:text(claudeReview.protocol),
      requestId:text(claudeReview.requestId),
      requestHash:receiptHash(claudeReview.requestHash),
      promptHash:receiptHash(claudeReview.promptHash),
      promptCompilerVersion:receiptText(claudeReview.promptCompilerVersion),
      skillSources:Array.isArray(claudeReview.skillSources)?receiptSkillSources(claudeReview.skillSources):[],
      reviewedAt:text(claudeReview.reviewedAt),
      score:typeof claudeReview.review?.score==='number'?claudeReview.review.score:null,
      approved:claudeReview.review?.approved===true,
      issues:list(claudeReview.review?.issues).map(issue=>({id:text(issue.id),severity:text(issue.severity),category:text(issue.category),description:text(issue.description),location:text(issue.location)})),
      warnings:list(claudeReview.review?.warnings).map(w=>({id:text(w.id),description:text(w.description)})),
      suggestions:list(claudeReview.review?.suggestions).map(s=>({target:text(s.target),description:text(s.description),example:text(s.example)})),
      summary:text(claudeReview.review?.summary)
    }:null,
    claudeOptimization:claudeOptimization?.optimization?{
      system:text(claudeOptimization.optimization.optimized?.system),
      user:text(claudeOptimization.optimization.optimized?.user),
      negative:text(claudeOptimization.optimization.optimized?.negative),
      changes:list(claudeOptimization.optimization.changes).map(c=>({target:text(c.target),change:text(c.change),reason:text(c.reason)})),
      summary:text(claudeOptimization.optimization.summary)
    }:null,
    claudeRecommendation:claudeRecommendation?{
      action:text(claudeRecommendation.action),
      reason:text(claudeRecommendation.reason),
      blockingIssues:list(claudeRecommendation.blockingIssues)
    }:null
  };
}

function reviewCandidates(run){
  const planned=run?.parameters?.promptExpertReview;
  const checkpoint=run?.checkpoint?.promptExpertReview;
  // 实际剪辑计划会取代手动和自动剪辑的初始记录，产物复核优先于执行计划。
  const execution=run?.type==='render'&&checkpoint?.model?.protocol==='ffmpeg'&&checkpoint?.executionRenderPlan?checkpoint:null;
  const resultReview=run?.output?.promptExpertReview;
  const failureReview=run?.failureOutput?.promptExpertReview;
  const current=['story-image','story-video','title','edit-title'].includes(run?.type)
   ?first(failureReview,resultReview,checkpoint,planned,run?.promptExpertReview):null;
  const values=current?[current]:[failureReview,resultReview,execution&&!resultReview?execution:null,execution?null:planned,run?.promptExpertReview];
  const result=[];
  const seen=new Set();
  for(const value of values){
    const rows=Array.isArray(value)?value:asObject(value)?[value]:[];
    for(const row of rows){
      const key=String(row.id||row.reviewId||row.inputHash||JSON.stringify(row));
      if(seen.has(key))continue;
      seen.add(key);result.push(row);
    }
  }
  const compileError=run?.parameters?.promptExpertError;
  if(!result.length&&asObject(compileError))result.push({stage:compileError.stage,status:'rejected',risks:[compileError.message||'提示词专家编译失败'],qualityGate:{passed:false,issues:[compileError.message||'提示词专家编译失败']}});
  // 没有单独 review 时仍展示 promptCompilation 的版本和来源，但不会标成已通过。
  if(!result.length){const compilation=first(run?.output?.promptCompilation,run?.checkpoint?.promptCompilation,run?.parameters?.promptCompilation);if(asObject(compilation))result.push({promptCompilation:compilation,status:'proposed'});}
  return result;
}

function imageBatchReviews(run,step,assets){
 const items=run.type==='story-image'&&run.parameters?.batchItems;
 if(!Array.isArray(items)||!items.length)return null;
 return items.flatMap((item,index)=>{
  if(!asObject(item))return [];
  // 仅活动项可读取运行顶层的远端状态；完成或排队项只读取自己的快照。
  const active=item.status==='running'&&run.parameters.itemIndex===index;
  const material=item.material;
  const itemRun={
   id:run.id,type:run.type,status:item.status,createdAt:item.startedAt||run.createdAt,
   parameters:{promptExpertReview:item.input?.promptExpertReview,promptCompilation:item.input?.promptCompilation},
   checkpoint:{...item.imagePreflight,modelCalls:item.modelCalls},
   remote:item.remote||(active?run.remote:null),remoteId:item.remoteId||(active?run.remoteId:''),
   output:material||item.candidate?{material,stale:item.stale,promptExpertReview:material?.storyGeneration?.promptExpertReview||item.candidate?.promptExpertReview}:null,
   failureOutput:item.evidence
  };
  return reviewCandidates(itemRun).map(value=>{
   const record=normalizePromptExpertReview(value,{run:itemRun,step,assets});
   return {...record,id:`${run.id}-${index+1}-${record.id}`,batchIndex:index+1,batchName:text(item.name),canRecordDecision:false,
    createdAt:text(first(item.endedAt,item.startedAt,record.createdAt))};
  });
 });
}

/** 保留最新八条运行记录；同一图片批次的各项可以一起展开。 */
export function promptExpertHistory(data,draft,step){
  const wanted=stepStageKeys[step]||new Set();
  const assets=data?.assets||[];
  const rows=(data?.runs||[]).filter(run=>run?.draftId===draft?.id&&runTypesByStep[step]?.has(run.type))
   .flatMap(run=>imageBatchReviews(run,step,assets)??reviewCandidates(run).map(item=>normalizePromptExpertReview(item,{run,step,assets})))
   .filter(item=>!item.stage||wanted.has(item.stage))
   .sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)));
  const selected=new Set();
  return rows.filter(row=>{
   const key=row.batchIndex&&row.runId?row.runId:row;
   if(selected.has(key))return true;
   if(selected.size>=8)return false;
   selected.add(key);
   return true;
  });
}

export function promptExpertStatusLabel(status){return ({proposed:'待复核',ready:'编译完成，待复核','needs-review':'待复核',submitted:'已提交',accepted:'已采用',rejected:'已拒绝',stale:'已失效'}[status]||'待确认');}
export function promptExpertQualityLabel(passed,gate={}){return passed===true?'质量门禁通过':gate.needs?.length&&!gate.issues?.length?'质量门禁待复核':passed===false?'质量门禁未通过':'质量门禁待复核';}
