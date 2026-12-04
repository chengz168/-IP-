// 同一运行会派生带阶段设置的上下文副本，持久化回调才是这份运行记录的共同身份。
const callsByCheckpoint=new WeakMap();
// provider 表示接入适配器，远程地址不能证明云厂商或服务端物理权重。
function modelRoute({protocol,baseUrl,fallback=false,fallbackReason=''}={}){
 const provider=({compatible:'openai-compatible','openai-responses':'openai-responses',anthropic:'anthropic',ollama:'ollama',comfy:'comfyui','comfy-h3':'comfyui','comfy-wan22':'comfyui',bridge:'bridge',windows:'windows','indextts-local':'indextts-local','voicestudio-local':'voicestudio-local','musetalk-local':'musetalk-local','local-whisper':'faster-whisper'})[protocol]||'unknown';
 let source=['windows','indextts-local','musetalk-local','local-whisper'].includes(protocol)?'local':'unknown';
 if(baseUrl)try{const url=new URL(baseUrl);if(['http:','https:'].includes(url.protocol))source=['localhost','127.0.0.1','[::1]'].includes(url.hostname)?'local':'remote';}catch{}
 const reason=['text-roles-disabled','text-role-unconfigured'].includes(fallbackReason)?fallbackReason:'';
 return {provider,source,origin:source,fallback:fallback===true,fallbackReason:fallback===true?reason:''};
}
// 记录模型身份、阶段和采用的技巧版本，不记录地址、请求正文、图片或密钥。
function beginModelCall(ctx,{capability,model,protocol,role,baseUrl,fallback=false,fallbackReason,referenceTechniques,creativeFeedback,promptSource,requestHash}){
 ctx?.signal?.throwIfAborted();
 const recorded=typeof ctx?.checkpoint==='function';
 const calls=recorded?(callsByCheckpoint.get(ctx.checkpoint)||[]):[];
 const entry={capability,model,requestedModel:model,protocol,...modelRoute({protocol,baseUrl,fallback,fallbackReason}),...(role?{role}:{}),phase:'requesting',startedAt:new Date().toISOString()};
 if(referenceTechniques)entry.referenceTechniques=structuredClone(referenceTechniques);
 if(creativeFeedback)entry.creativeFeedback=structuredClone(creativeFeedback);
 if(promptSource)entry.promptSource=structuredClone(promptSource);
 if(requestHash)entry.requestHash=requestHash;
 if(recorded){calls.push(entry);if(calls.length>100)calls.shift();callsByCheckpoint.set(ctx.checkpoint,calls);}
 const save=()=>{if(recorded)ctx.checkpoint({modelCalls:structuredClone(calls)});};save();
 return (phase,returnedModel,{requestId,requestHash,audioValidation}={})=>{
  entry.phase=phase;
  entry.endedAt=new Date().toISOString();
  if(typeof returnedModel==='string'&&returnedModel.trim())entry.returnedModel=returnedModel;
  if(typeof requestId==='string'&&/^[A-Za-z0-9_.:-]{1,160}$/.test(requestId))entry.requestId=requestId;
  if(typeof requestHash==='string'&&/^[a-f0-9]{64}$/i.test(requestHash))entry.requestHash=requestHash;
  if(audioValidation&&typeof audioValidation==='object')entry.audioValidation=structuredClone(audioValidation);
  save();
  return structuredClone(entry);
 };
}
module.exports={beginModelCall,modelRoute};
