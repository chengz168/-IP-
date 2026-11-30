// 提示词专家的只读展示适配层。只读取运行记录中的审计快照，不根据当前配置补造历史调用。
export const promptExpertStageKeys=['parse','rewrite','episodes','shots','assets','image','video','voice','edit','cover','metadata'];
export const promptExpertStageNames={
 parse:'解析与对标',rewrite:'文案改写',episodes:'拆集',shots:'分镜',assets:'资产',image:'图片',video:'视频',voice:'声音',edit:'剪辑',cover:'封面',metadata:'发布文案'
};

const stepStageKeys={
 0:new Set(['parse']),
 1:new Set(['rewrite']),
 2:new Set(['voice']),
 3:new Set(['episodes','shots','assets','image','video']),
 4:new Set(['edit']),
 5:new Set(['cover']),
 6:new Set(['metadata'])
};
const runTypesByStep={
 0:new Set(['extract','reference-analysis','reference-script','brain-study','brain-review','brain-topics','brain-copies','copy-topics','marketing','topic','product-collect']),
 1:new Set(['rewrite','legal','translate','copy-topic-candidates','copy-marketing-candidates','copy-copy-candidates','product-script']),
 2:new Set(['speech','speech-test','voice-training','voice-design','voice-preview','voice-trim','voice-import','voice-recording','story-align-narration']),
 3:new Set(['avatar','avatar-optimize','avatar-background','video-plan','story-split-episodes','story-split-shots','story-extract-assets','story-image','story-video','story-compose','story-translation','product-shot-design','product-introduction','product-video','material-analysis']),
 4:new Set(['transcribe','subtitle-proofread','subtitle-auxiliary','render','silence-analysis']),
 5:new Set(['frame','title','edit-title','cover','cover-video']),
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
  return {passed,blocking:gate.blocking===true,blockingIssues:list(gate.blockingIssues),required:list(first(gate.required,gate.rules,constraints.required)),issues:list(first(gate.issues,gate.risks)),needs:list(gate.needs),evidence};
}

function promptSnapshot(value,compilation){
  const prompt=asObject(value)||{};
  const compiled=first(prompt.compiled,prompt.text,compilation?.compiled);
  const summary=first(prompt.summary,prompt.compiledSummary,prompt.description,compilation?.summary);
  const version=first(prompt.version,prompt.compilerVersion,compilation?.promptCompilerVersion,compilation?.compilerVersion);
  return {version:typeof version==='number'?String(version):text(version),summary:text(summary),compiled:text(compiled),system:text(prompt.system),negative:text(first(prompt.negative,prompt.negativePrompt)),user:text(prompt.user)};
}

const submissionStateLabels={submitting:'提交意图已登记',accepted:'服务已接受',completed:'调用已返回'};
const modelCallPhaseLabels={requesting:'请求中',returned:'调用已返回',failed:'请求失败',cancelled:'请求已停止'};
const modelCallCapabilityLabels={text:'文本辅助调用',vision:'视觉辅助调用'};
function promptExpertModelEvidence(stage,run){
  if(stage==='voice')return null;
  const showSubmission=['image','video'].includes(stage),remote=showSubmission?asObject(run?.remote):null;
  const remoteExecution=asObject(remote?.modelExecution)||{};
  const modelCalls=(Array.isArray(run?.checkpoint?.modelCalls)?run.checkpoint.modelCalls:[]).flatMap(call=>{
    const item=asObject(call);if(!item)return [];
    const capability=text(item.capability),model=text(item.model),phase=text(item.phase),returnedModel=text(item.returnedModel);
    if(!capability&&!model&&!phase&&!returnedModel)return [];
    return [{capability:capability||'能力未记录',capabilityLabel:modelCallCapabilityLabels[capability]||capability||'能力未记录',model:model||'请求模型未记录',phase:phase||'未记录',phaseLabel:modelCallPhaseLabels[phase]||'调用阶段未记录',returnedModel:returnedModel||'服务端未报告'}];
  });
  if(!showSubmission&&!modelCalls.length)return null;
  const submissionState=text(first(remote?.submissionState,remoteExecution.phase));
  return {
    showSubmission,
    submission:remote?{model:text(first(remoteExecution.submittedModel,remote.model))||'模型未记录',returnedModel:text(remoteExecution.returnedModel)||'服务端未报告',stateLabel:submissionStateLabels[submissionState]||'提交状态未记录'}:null,
    modelCalls
  };
}

function voicePlanSnapshot(value){
 const plan=asObject(value);if(!plan)return null;
 const model=asObject(plan.model)||{},voice=asObject(plan.voice)||{};
 const segments=Array.isArray(plan.segments)?plan.segments.map(row=>({index:Number(row?.index)||0,text:text(row?.text),pauseMs:Number(row?.pauseMs)||0})).filter(row=>row.index>0&&row.text):[];
 const sourceNames={'local-sample':'本地授权音频样本','remote-voice-id':'已配置服务音色ID','windows-system-voice':'本机系统音色','voice-description':'文字描述设计音色',none:'未配置音色'};
 const statusNames={'not-configured':'未配置',configured:'已配置',submitted:'已提交，待试听','needs-review':'待试听复核',verified:'已人工试听验证',stale:'已失效'};
 return {status:statusNames[plan.status]||'待确认',segments,emphasisTerms:list(plan.emphasisTerms),emotion:text(plan.emotion)||'正常',voiceSource:sourceNames[voice.sourceKind]||'来源待确认',model:{engine:text(model.engine),name:text(model.name),protocol:text(model.protocol),version:text(first(model.version,model.revision))},modelName:text(model.name)||'模型未记录',engine:text(model.engine)||'引擎未记录',protocol:text(model.protocol)||'协议未记录',applicationMode:plan.applicationMode==='structured-engine-parameters'?'结构化引擎参数':'模型支持的指令参数'};
}

function voiceExpertSnapshot(value,run){
 const voice=asObject(first(value,run?.parameters?.voicePromptExpert,run?.parameters?.promptExpertReview?.voicePromptExpert,run?.output?.voicePromptExpert,run?.output?.promptExpertReview?.voicePromptExpert));
 if(!voice)return null;
 const model=asObject(voice.model)||{};
 return {status:text(voice.status),emotion:text(voice.emotion)||'正常',segments:Array.isArray(voice.segments)?voice.segments.map(item=>({text:text(item?.text),pauseMs:Number(item?.pauseMs)})).filter(item=>item.text):[],emphasisTerms:list(voice.emphasisTerms),voiceSource:text(voice.voice?.sourceKind),model:{engine:text(model.engine),name:text(model.name),protocol:text(model.protocol),version:text(first(model.version,model.revision))},needs:list(voice.qualityGate?.needs),qualityAccepted:voice.qualityGate?.qualityAccepted===true};
}

/** 将服务端审计记录裁成可安全渲染的前端快照。 */
export function normalizePromptExpertReview(value,{run=null,step=null}={}){
  const input=asObject(value)||{};
  const compilation=asObject(first(input.promptCompilation,run?.parameters?.promptCompilation,run?.output?.promptCompilation))||{};
  const model=asObject(first(input.model,compilation.model))||{};
  const gate=qualityGate(first(input.qualityGate,input.quality,compilation.qualityGate),input.constraints);
  const prompt=promptSnapshot(first(input.prompt,input.promptSnapshot),compilation);
  const stage=stageKey(first(input.stage,input.stageKey,compilation.stage));
  const status=text(first(input.status,gate.passed===true?'accepted':gate.passed===false?'rejected':'proposed'))||'proposed';
  const risks=list(first(input.risks,input.risk,gate.issues));
  const source=sourceSnapshot(first(input.sourceSnapshot,input.sources,input.referenceSnapshot,compilation.sourceSnapshot));
  const voicePlan=voicePlanSnapshot(first(input.voicePromptExpert,run?.parameters?.voicePromptExpert,input.voicePromptExpertPlan));
  const voiceReview=voiceExpertSnapshot(first(input.voicePromptExpert,input.promptExpertReview?.voicePromptExpert,compilation.voicePromptExpert),run);
  // 以计划字段供面板展示，同时保留后审状态，避免同一属性被重复声明。
  const voicePromptExpert=voicePlan?{...voicePlan,reviewStatus:voiceReview?.status||'',needs:voiceReview?.needs||[],qualityAccepted:voiceReview?.qualityAccepted===true}:voiceReview;
  const createdAt=text(first(input.createdAt,run?.createdAt));
  return {
    id:text(first(input.id,input.reviewId,run?.id))||`${run?.id||'prompt-expert'}-${stage||step||'unknown'}`,
    stage:stage||promptExpertStageKeys[step]||'',
    route:text(first(input.route,input.contentType,input.contentProfile?.type)),
    model:{name:text(first(model.name,model.model,input.modelName,compilation.model?.name)),protocol:text(first(model.protocol,input.protocol,compilation.model?.protocol)),revision:text(first(model.revision,model.version,compilation.model?.revision))},
    modelEvidence:promptExpertModelEvidence(stage||promptExpertStageKeys[step]||'',run),
    prompt,
    source,
    voicePromptExpert,
    qualityGate:gate,
    risks,
    status,
    createdAt,
    rollbackOf:text(input.rollbackOf),
    runId:text(run?.id),
    runStatus:text(run?.status)
  };
}

function reviewCandidates(run){
  const values=[run?.parameters?.promptExpertReview,run?.output?.promptExpertReview,run?.promptExpertReview];
  const result=[];
  for(const value of values){if(Array.isArray(value))result.push(...value);else if(asObject(value))result.push(value);}
  const compileError=run?.parameters?.promptExpertError;
  if(!result.length&&asObject(compileError))result.push({stage:compileError.stage,status:'rejected',risks:[compileError.message||'提示词专家编译失败'],qualityGate:{passed:false,issues:[compileError.message||'提示词专家编译失败']}});
  // 没有单独 review 时仍展示 promptCompilation 的版本和来源，但不会标成已通过。
  if(!result.length){const compilation=first(run?.parameters?.promptCompilation,run?.output?.promptCompilation);if(asObject(compilation))result.push({promptCompilation:compilation,status:'proposed'});}
  return result;
}

/** 返回某一步的提示词专家历史，按真实运行记录过滤并保留最新八条。 */
export function promptExpertHistory(data,draft,step){
  const wanted=stepStageKeys[step]||new Set();
  return (data?.runs||[]).filter(run=>run?.draftId===draft?.id&&runTypesByStep[step]?.has(run.type)).flatMap(run=>reviewCandidates(run).map(item=>normalizePromptExpertReview(item,{run,step}))).filter(item=>!item.stage||wanted.has(item.stage)).sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt))).slice(0,8);
}

export function promptExpertStatusLabel(status){return ({proposed:'待复核',ready:'编译完成，待复核','needs-review':'待复核',submitted:'已提交',accepted:'已采用',rejected:'已拒绝',stale:'已失效'}[status]||'待确认');}
export function promptExpertQualityLabel(passed,gate={}){return passed===true?'质量门禁通过':gate.needs?.length&&!gate.issues?.length?'质量门禁待复核':passed===false?'质量门禁未通过':'质量门禁待复核';}
