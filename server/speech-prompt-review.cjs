const {isDeepStrictEqual}=require('node:util');
const {speechEvidence}=require('./speech-request.cjs');
const {normalizeTextRoles,textRoleConfigured}=require('./text-model-routing.mjs');
const {digest,stageRecords,assertPromptExpertTransition}=require('./prompt-expert-bridge.cjs');
const {buildVoicePromptExpert}=require('./voice-prompt-expert.cjs');
const {preflightPromptExpert}=require('./prompt-expert-runtime.cjs');
const {reviewPromptExpert}=require('./prompt-expert.cjs');

const unavailableReviewCodes=new Set(['USAGE_CIRCUIT_OPEN','USAGE_REQUEST_LIMIT','USAGE_TOKEN_LIMIT']);

function isLocalSpeech(request){
 if(['windows','indextts-local'].includes(request.protocol))return true;
 return request.protocol==='voicestudio-local'&&['localhost','127.0.0.1','[::1]'].includes(new URL(request.baseUrl).hostname);
}

function prepareSpeechReview(providers,request,draft,context,ctx){
 const settings=normalizeTextRoles(context.provider.textRoles);
 if(!settings.enabled||!textRoleConfigured(settings.review))return null;
 return review();

 async function review(){
  const profile=context.voices.find(item=>item.id===draft.voice?.profile);
  const plan=buildVoicePromptExpert({
   text:request.text,request,provider:context.provider,voice:draft.voice,voiceProfile:profile,
   remoteVoiceId:request.voice,systemVoice:request.protocol==='windows'?request.voice:''
  });
  // 地址、模型目录和样本 ID 只用于本地对账，不作为审核输入。
  const executionSpeechPrompt={
   text:request.text,model:request.model||plan.model.name,protocol:request.protocol,
   language:request.language||draft.language||'',
   voiceSource:request.protocol==='indextts-local'?request.referenceSha256?'本地参考样本':'未配置样本'
    :request.voice?request.protocol==='windows'?'系统音色':'已配置音色 ID':'未配置音色',
   hasReference:!!request.referenceSha256,hasProsodyReference:!!request.prosodyReferenceSha256,
   speed:request.speed,responseFormat:request.responseFormat||'wav',
   ...(request.protocol==='indextts-local'?{emotion:request.emotion,strength:request.strength}:{})
  };
  const executionRequestHash=digest(speechEvidence(request));
  const {promptExpertReview}=stageRecords({
   stage:'voice',model:plan.model,voicePromptExpert:plan,
   sourceHash:executionRequestHash,prompt:plan.prompt.compiled,user:plan.prompt.user,
   system:plan.prompt.system,negative:plan.prompt.negative,compilerVersion:'voice-execution-review-v1'
  });
  Object.assign(promptExpertReview,{executionSpeechPrompt,executionRequestHash});
  assertPromptExpertTransition(promptExpertReview);
  ctx.progress?.(5,'正在审核实际配音台词与语音参数');
  let reviewed;
  try{
   const result=await preflightPromptExpert({providers,stage:'voice',promptExpertReview,settings,ctx});
   reviewed=result.promptExpertReview;
  }catch(error){
   ctx.signal?.throwIfAborted();
   const code=error.cause?.code;
   // 只有手动本机配音可以在额度保护暂停云端审核时继续，审核拒绝仍会拦截。
   if(!ctx.allowLocalSpeechWithoutReview||!unavailableReviewCodes.has(code)||!isLocalSpeech(request)){
    error.evidence={...error.evidence,promptCompilation:promptExpertReview.promptCompilation,
     promptExpertReview:error.evidence?.promptExpertReview||promptExpertReview};
    throw error;
   }
   reviewed={...promptExpertReview,speechReviewAvailability:{status:'unavailable',code,model:settings.review.model}};
  }
  ctx.signal?.throwIfAborted();
  try{
   if(providers.store.savingTextRoleConfig||!isDeepStrictEqual(normalizeTextRoles(providers.config().textRoles),settings)){
    throw Error('审核模型配置在语音审核期间变化，未提交合成');
   }
   ctx.assertSpeechCurrent();
  }catch(error){
   error.evidence={...error.evidence,promptCompilation:promptExpertReview.promptCompilation,promptExpertReview:reviewed};
   throw error;
  }
  if(reviewed.speechReviewAvailability)ctx.progress?.(6,'云端审核暂不可用，正在本机合成，完成后请试听确认');
  ctx.checkpoint?.({promptExpertReview:reviewed,promptCompilation:promptExpertReview.promptCompilation});
  return reviewed;
 }
}

async function validateSpeechAudio(media,file,duration,ctx={}){
 const {StoryAudioReferenceRuntime}=require('./story-audio-reference-runtime.cjs');
 const audio=new StoryAudioReferenceRuntime({media});
 try{
  if(!Number.isFinite(duration)||duration<=0)throw Error('生成音频时长无效');
  const outputSha256=audio.hashFile(file);
  await audio.decode(file,ctx);
  ctx.signal?.throwIfAborted();
  if(audio.hashFile(file)!==outputSha256)throw Error('生成音频在检查期间发生变化');
  return {status:'verified',outputSha256,duration};
 }catch(error){
  ctx.signal?.throwIfAborted();
  throw Object.assign(Error('配音产物检查失败，未选用本次音频'),{cause:error});
 }
}

async function verifySpeechOutput(providers,asset,request,review,ctx,validation){
 let output;
 try{
  if(asset?.type!=='audio'||!isDeepStrictEqual(asset.speech?.request,speechEvidence(request)))throw Error('生成音频的请求与审核记录不符');
  const {StoryAudioReferenceRuntime}=require('./story-audio-reference-runtime.cjs');
  const audio=new StoryAudioReferenceRuntime({store:providers.store,media:providers.media});
  audio.material(asset.id);
  const checked=validation||await validateSpeechAudio(providers.media,asset.path,asset.duration,ctx);
  ctx.signal?.throwIfAborted();
  if(audio.hashFile(asset.path)!==checked.outputSha256)throw Error('已保存音频与完整解码的音频不一致');
  output={modelExecuted:true,outputSha256:checked.outputSha256,mediaChecks:[
   {label:'实际音频完整解码',passed:true},{label:'音频时长有效',passed:true}
  ],manualReview:false};
 }catch(error){
  ctx.signal?.throwIfAborted();
  throw Object.assign(Error('配音产物检查失败，未选用本次音频'),{
   cause:error,evidence:{assetId:asset?.id||'',promptExpertReview:review}
  });
 }
 const checked=reviewPromptExpert(review,output);
 if(checked.speechReviewAvailability?.status==='unavailable')checked.qualityGate.needs.unshift('待完成云端提示词审核');
 asset.speech.promptExpertReview=structuredClone(checked);
 providers.store.save();
 return checked;
}

module.exports={prepareSpeechReview,validateSpeechAudio,verifySpeechOutput};
