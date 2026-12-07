const crypto=require('node:crypto');
const {freezeLearning}=require('./creative-feedback.cjs');
const {freezeTechniques}=require('./reference-techniques.cjs');
const {stageRecords,assertPromptExpertTransition}=require('./prompt-expert-bridge.cjs');
const {reviewPromptExpert}=require('./prompt-expert.cjs');

// 所有真实运行任务统一映射到提示词专家阶段，避免某个业务模块绕过审计。
const PROMPT_STAGE_BY_RUN=Object.freeze({
  extract:'parse',
  'reference-analysis':'parse',
  'reference-script':'rewrite',
  'brain-study':'parse',
  'brain-review':'parse',
  'brain-topics':'rewrite',
  'brain-copies':'rewrite',
  'copy-topics':'parse',
  'copy-topic-candidates':'rewrite',
  'copy-marketing-candidates':'rewrite',
  'copy-copy-candidates':'rewrite',
  rewrite:'rewrite',
  legal:'rewrite',
  translate:'rewrite',
  'story-split-episodes':'episodes',
  'story-split-shots':'shots',
  'story-extract-assets':'assets',
  'product-collect':'parse',
  'product-script':'rewrite',
  'product-shot-design':'shots',
  'product-introduction':'rewrite',
  'material-analysis':'assets',
  'product-video':'video',
  'story-image':'image',
  'story-video':'video',
  avatar:'video',
  'avatar-optimize':'video',
  'avatar-background':'video',
  speech:'voice',
  'story-shot-speech':'voice',
  'speech-test':'voice',
  'voice-training':'voice',
  'voice-design':'voice',
  'voice-preview':'voice',
  'voice-trim':'voice',
  'voice-import':'voice',
  'voice-recording':'voice',
  'story-align-narration':'voice',
  transcribe:'edit',
  'subtitle-proofread':'edit',
  'subtitle-auxiliary':'edit',
  'silence-analysis':'edit',
  render:'edit',
  'story-compose':'edit',
  'story-translation':'shots',
  'video-plan':'shots',
  frame:'cover',
  title:'cover',
  'edit-title':'edit',
  cover:'cover',
  'cover-video':'cover',
  'publish-metadata':'metadata',
  publish:'metadata'
});

function promptInput(parameters={}){
  const input=parameters?.input&&typeof parameters.input==='object'&&!Array.isArray(parameters.input)?parameters.input:{};
  const pick=(...values)=>values.find(value=>typeof value==='string'&&value.trim())||'';
  const prompt=pick(parameters.prompt,parameters.userPrompt,parameters.compiledPrompt,input.prompt,input.userPrompt,input.compiledPrompt,parameters.reason);
  const user=pick(parameters.user,parameters.prompt,parameters.userPrompt,input.user,input.prompt);
  const system=pick(parameters.system,parameters.systemPrompt,input.system,input.systemPrompt);
  const negative=pick(parameters.negative,parameters.negativePrompt,input.negative,input.negativePrompt);
  const model=parameters.model||parameters.providerModel||input.model||input.providerModel||parameters.generation?.model||input.generation?.model||'';
  const protocol=parameters.protocol||input.protocol||parameters.generation?.protocol||input.generation?.protocol||'';
  const source=parameters.source||parameters.sourceSnapshot||input.source||input.sourceSnapshot||{};
  const sourceHash=parameters.sourceHash||parameters.inputHash||input.inputHash||'';
  return {prompt,user,system,negative,model,protocol,source,sourceHash,input};
}

function addPromptExpertAudit(type,parameters){
  if(!parameters||typeof parameters!=='object'||Array.isArray(parameters))return parameters;
  if(parameters.promptExpertReview&&parameters.promptCompilation)return parameters;
  const nested=parameters.input&&typeof parameters.input==='object'&&!Array.isArray(parameters.input)?parameters.input:null;
  // 分镜、图片和视频模块会把已编译的审计放在 input 内；统一入口只提升记录，不重复编译或覆盖原规则。
  if(nested?.promptExpertReview&&nested?.promptCompilation)return {...parameters,promptCompilation:nested.promptCompilation,promptExpertReview:nested.promptExpertReview};
  const stage=PROMPT_STAGE_BY_RUN[type];
  if(!stage)return parameters;
  const data=promptInput(parameters),source=data.source&&typeof data.source==='object'&&!Array.isArray(data.source)?{...data.source}:{};
  if(data.sourceHash&&!source.inputHash&&!source.sourceHash)source.inputHash=data.sourceHash;
  const model=data.model&&typeof data.model==='object'&&!Array.isArray(data.model)?{...data.model}:{name:String(data.model||type)};
  try{
    const records=stageRecords({
      stage,
      route:parameters.route||parameters.contentType||parameters.creativePreset?.id||data.input.creativePreset?.id||'general',
      model:{...model,protocol:data.protocol||model.protocol||'',revision:parameters.modelRevision||data.input.modelRevision||model.revision||''},
      source,
      input:data.input,
      inputHash:data.sourceHash,
      prompt:data.prompt||type,
      user:data.user||data.prompt||type,
      system:data.system,
      negative:data.negative,
      compilerVersion:parameters.promptCompilerVersion||data.input.promptCompilerVersion||'runtime-prompt-expert-v1'
    });
    return {...parameters,promptCompilation:records.promptCompilation,promptExpertReview:records.promptExpertReview};
  }catch(error){
    // 审计编译失败不能吞掉原任务输入；保留失败原因供运行记录和界面显示。
    return {...parameters,promptExpertError:{message:error.message,stage,type}};
  }
}
function promptExpertEvidence(output){
  const value=output&&typeof output==='object'&&!Array.isArray(output)?output:{};
  const direct=value.promptExpertEvidence||value.qualityGateEvidence||value.evidence?.promptExpert;
  const candidates=[direct,value,value.asset,value.material].filter(item=>item&&typeof item==='object'&&!Array.isArray(item));
  const pick=(keys)=>{for(const candidate of candidates)for(const key of keys)if(typeof candidate[key]==='string'&&candidate[key].trim())return candidate[key].trim();return '';};
  const outputHash=pick(['outputSha256','outputHash','mediaHash','outputTextHash']);
  const mediaChecks=candidates.find(candidate=>Array.isArray(candidate.mediaChecks))?.mediaChecks;
  const hasExplicit=!!direct||!!outputHash||Array.isArray(mediaChecks)||candidates.some(candidate=>candidate.modelExecuted!==undefined||candidate.manualReview!==undefined);
  if(!hasExplicit)return null;
  return {modelExecuted:candidates.some(candidate=>candidate.modelExecuted===true),outputSha256:outputHash,mediaChecks,manualReview:candidates.some(candidate=>candidate.manualReview===true)};
}
function applyPromptExpertPostReview(run,output){
  const prior=run.parameters?.promptExpertReview;
  if(!prior)return output;
  // 业务阶段可以提供更完整的后审（例如真实音频检查），统一入口只写回，不覆盖它。
  if(output&&typeof output==='object'&&!Array.isArray(output)&&output.promptExpertReview?.qualityGate){
    run.parameters.promptExpertReview=structuredClone(output.promptExpertReview);
    if(output.promptCompilation&&typeof output.promptCompilation==='object'){
      run.parameters.promptCompilation=structuredClone(output.promptCompilation);
    }
    return output;
  }
  const evidence=promptExpertEvidence(output);if(!evidence)return output;
  try{
    const review=reviewPromptExpert(prior,evidence);
    run.parameters.promptExpertReview=review;
    if(output&&typeof output==='object'&&!Array.isArray(output)&&output.promptCompilation&&typeof output.promptCompilation==='object'){
      run.parameters.promptCompilation=structuredClone(output.promptCompilation);
    }
    if(output&&typeof output==='object'&&!Array.isArray(output))return {...output,promptExpertReview:structuredClone(review)};
  }catch(error){run.promptExpertAuditError={stage:prior.stage,message:error.message,at:new Date().toISOString()};}
  return output;
}
class Runtime{
  constructor(store){this.store=store;this.controllers=new Map();}
  async run(type,draftId,parameters,work){const auditedParameters=addPromptExpertAudit(type,parameters);if(parameters?.promptExpertPolicy==='strict'){if(auditedParameters.promptExpertError)throw Error('提示词专家编译失败：'+auditedParameters.promptExpertError.message);if(auditedParameters.promptExpertReview)assertPromptExpertTransition(auditedParameters.promptExpertReview,{phase:'generation'});}const run={id:crypto.randomUUID(),draftId,type,status:'running',createdAt:new Date().toISOString(),parameters:structuredClone(auditedParameters),snapshot:structuredClone(this.store.draft(draftId)),remoteId:'',progress:0,activity:null,logs:[]};const learning=freezeLearning(this.store.data,run),techniques=freezeTechniques(this.store.data,run);if(techniques.entries.length)run.techniqueLearning={snapshot:structuredClone(techniques),applications:[]};if(learning.scope)run.creativeLearning={snapshot:structuredClone(learning),applications:[]};const controller=new AbortController();this.controllers.set(run.id,controller);this.store.data.runs.unshift(run);try{this.store.save();}catch(error){this.store.data.runs=this.store.data.runs.filter(item=>item.id!==run.id);this.controllers.delete(run.id);throw error;}try{const output=await work({parameters:structuredClone(auditedParameters),checkpoint:patch=>{run.checkpoint={...run.checkpoint,...structuredClone(patch),updatedAt:new Date().toISOString()};this.store.save();},techniqueLearning:structuredClone(techniques),techniquesUsed:()=>{controller.signal.throwIfAborted();if(!techniques.entries.length)return;run.techniqueLearning.applications.push({channel:'text-planning-request',stage:techniques.scope.stage,at:new Date().toISOString(),entries:techniques.entries.map(e=>({id:e.id,revision:e.revision}))});this.store.save();},creativeLearning:structuredClone(learning),learningUsed:()=>{if(controller.signal.aborted)throw Error('任务已取消');if(!learning.entries.length)return;run.creativeLearning.applications.push({channel:'text-request',at:new Date().toISOString(),entries:learning.entries.map(e=>({id:e.id,revision:e.revision}))});this.store.save();},signal:controller.signal,local:details=>{run.local=structuredClone(details);this.store.save();},activity:details=>{if(controller.signal.aborted||run.status!=='running')return;run.activity=structuredClone(details);run.logs.push({time:details.observedAt||new Date().toISOString(),message:details.kind==='musetalk-local-v1'?'本地口型真实阶段':'本地H3真实阶段',activity:structuredClone(details)});this.store.save();},progress:(value,message)=>{if(controller.signal.aborted||run.status!=='running')return;run.progress=Math.max(0,Math.min(99,value));if(message)run.logs.push({time:new Date().toISOString(),message});this.store.save();},remote:(id,details)=>{run.remoteId=id;if(details)run.remote={...(details.kind==='comfy-h3-sequence-v1'||details.kind?.startsWith('story-')?structuredClone(details):{}),...(details.kind==='comfy-h3-v1'?{baseUrl:details.baseUrl,image:details.image,audio:details.audio,duration:details.duration,seed:details.seed,graph:details.graph,graphSha256:details.graphSha256,clientId:details.clientId,submissionState:details.submissionState}:{}),kind:details.kind,statusUrl:typeof details.statusUrl==='string'?details.statusUrl:'',submittedAt:new Date().toISOString()};this.store.save();}});if(controller.signal.aborted)throw new Error('任务已取消');const auditedOutput=applyPromptExpertPostReview(run,output);run.status='succeeded';run.progress=100;run.output=auditedOutput;return auditedOutput;}catch(e){if(e.evidence)run.failureOutput=structuredClone(e.evidence);const storyRemote=run.remote?.kind?.startsWith('story-');if(e.submissionNotStarted&&storyRemote&&!run.remoteId)run.remote.submissionState='not-submitted';const terminal=storyRemote&&e.remoteConfirmed&&!e.localProcessing&&['failed','cancelled'].includes(e.remoteStatus)&&e.evidence?.remoteStatus===e.remoteStatus&&Boolean(e.evidence?.historyStatus||e.evidence?.response);if(e.localProcessing&&storyRemote){run.localProcessing={status:'failed',message:e.message,resultPending:Boolean(run.remoteId||run.remote.submissionState==='completed'),...(e.remoteStatus?{remoteStatus:e.remoteStatus}:{})};if(e.remoteStatus==='succeeded')run.remote.remoteStatus='succeeded';}if(terminal){run.terminalConfirmed=true;run.remote.remoteStatus=e.remoteStatus;}const committedStoryWithoutTerminal=storyRemote&&Boolean(run.remoteId)&&!terminal&&!e.submissionRejected;const uncertain=!e.submissionNotStarted&&(e.unknown||e.localProcessing&&storyRemote&&(run.remoteId||run.remote.submissionState==='completed')||committedStoryWithoutTerminal||!e.remoteConfirmed&&(storyRemote&&(run.remoteId||run.remote.submissionState==='submitting')||type==='avatar'&&run.remoteId||run.remote?.kind==='comfy-h3-v1'&&run.remote?.submissionState==='submitting'));run.status=uncertain?'unknown':terminal?e.remoteStatus:controller.signal.aborted?'cancelled':'failed';run.error=controller.signal.aborted&&uncertain&&!run.remoteId?'已停止本地等待，提交结果仍待确认；请保留本次提交凭据，不能直接重交。':controller.signal.aborted&&run.remoteId?'已停止本地查询，远程任务可能仍在执行，请保留任务ID确认结果。':e.message;throw e;}finally{run.endedAt=new Date().toISOString();this.controllers.delete(run.id);this.store.save();}}
  cancel(id){const controller=this.controllers.get(id);if(!controller)throw new Error('该任务已结束或不在本次运行中');if(controller.signal.aborted)return true;const run=this.store.data.runs.find(item=>item.id===id);if(run)run.cancelRequestedAt=new Date().toISOString();try{this.store.save();}finally{controller.abort();}return true;}
}
module.exports={Runtime};
