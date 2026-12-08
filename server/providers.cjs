const fs=require('node:fs');
const {createHash}=require('node:crypto');
const {WindowsSpeech}=require('./windows-speech.cjs');
const path=require('node:path');
const {setTimeout:sleep}=require('node:timers/promises');
const {capabilityBaseUrl}=require('./provider-endpoints.mjs');
const {effectiveKey}=require('./provider-keys.cjs');
const {textTimeoutSeconds}=require('./prompt-catalog.mjs');
const {textRoleConfig,normalizeTextRoles}=require('./text-model-routing.mjs');

const textPromptHash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
function textPromptAdditions(ctx,role){
 if(role==='review')return {suffix:''};
 const learning=ctx?.creativeLearning,techniques=ctx?.techniqueLearning;
 const feedbackPrompt=require('./creative-learning.mjs').learningPrompt(learning);
 const techniquePrompt=require('./reference-techniques.cjs').techniquesPrompt(techniques);
 const entries=snapshot=>snapshot.entries.map(({id,revision})=>({id,revision}));
 return {
  suffix:feedbackPrompt+techniquePrompt,
  creativeFeedback:feedbackPrompt?{stage:learning.scope?.stage,entries:entries(learning)}:undefined,
  referenceTechniques:techniquePrompt?{stage:techniques.scope.stage,entries:entries(techniques)}:undefined
 };
}

const address=value=>{let url;try{url=new URL(value);}catch{throw new Error('服务地址无效，请在模型设置中填写完整地址');}if(!['http:','https:'].includes(url.protocol))throw new Error('服务地址仅支持HTTP或HTTPS');return url.toString().replace(/\/$/,'');};
const textRoleScopes={copy:'textCopy',review:'textReview',reasoning:'textReasoning'};
const fixedConnectionProbe=Symbol('fixedConnectionProbe');
function textKeyScope(config,role,route){
 if(route)return textRoleScopes[role];
 const copy=textRoleConfig(config,'copy');
 // 默认文本槽位与文案角色完全一致时，共用该角色密钥，避免再次录入同一服务的密钥。
 if(copy&&copy.baseUrl===config.baseUrl?.replace(/\/+$/u,'')&&copy.model===config.model&&copy.protocol===(config.textProtocol||'compatible'))return 'textCopy';
 return 'text';
}
const redactValue=(value,secret)=>{
 if(typeof value==='string')return value.split(secret).join('[已隐藏]');
 if(Array.isArray(value))return value.map(item=>redactValue(item,secret));
 if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([key,item])=>[key.split(secret).join('[已隐藏]'),redactValue(item,secret)]));
 return value;
};
function providerRequestId(response,bodyId,secret){
 const candidates=[bodyId,...['x-request-id','request-id','x-oneapi-request-id'].map(name=>response.headers?.get?.(name))];
 return candidates.find(id=>typeof id==='string'&&/^[A-Za-z0-9_.:-]{1,160}$/u.test(id)&&(!secret||!id.includes(secret)))||'';
}
const providerErrorCategories=new Map([
 ['model_not_found','model-not-found'],
 ['invalid_api_key','invalid-credential'],
 ['authentication_error','invalid-credential'],
 ['permission_denied','permission-denied'],
 ['permission_error','permission-denied'],
 ['not_found','not-found'],
 ['not_found_error','not-found'],
 ['rate_limit_exceeded','rate-limited'],
 ['rate_limit_error','rate-limited'],
 ['insufficient_quota','quota-exhausted'],
 ['resource_exhausted','resource-exhausted']
]);
async function diagnosticErrorCategory(response){
 const limit=16*1024;
 const contentType=response.headers.get('content-type')||'';
 if(!/^application\/(?:json|[\w.+-]+\+json)(?:\s*;|$)/iu.test(contentType))return '';
 if(Number(response.headers.get('content-length'))>limit)return '';
 const reader=response.body?.getReader();
 if(!reader)return '';
 try{
   const buffer=new Uint8Array(limit);
   let bytes=0;
   for(;;){
     const part=await reader.read();
     if(part.done)break;
     if(bytes+part.value.length>limit)return '';
     buffer.set(part.value,bytes);
     bytes+=part.value.length;
   }
   // 仅返回固定分类，网关提供的正文和原始错误码不离开传输层。
   const error=JSON.parse(new TextDecoder().decode(buffer.subarray(0,bytes)))?.error;
   for(const value of [error?.code,error?.status,error?.type]){
     if(typeof value!=='string'||value.length>64)continue;
     const category=providerErrorCategories.get(value.toLowerCase());
     if(category)return category;
   }
 }catch{
   return '';
 }finally{
   reader.cancel().catch(()=>{});
   reader.releaseLock();
 }
 return '';
}
// 协议决定请求格式，回环地址才表示本机免费服务；远程Ollama仍受云端额度约束。
const localOllama=(local,base)=>local&&['localhost','127.0.0.1','[::1]'].includes(new URL(address(base)).hostname);
class Providers{
  constructor(store,media,secrets){this.store=store;this.media=media;this.secrets=secrets;if(store.root)this.usageGuard=require('./usage-guard.cjs').createUsageGuard({root:store.root,limits:()=>({dailyRequests:store.data.settings.usageLimits?.dailyTextRequests??10,dailyTokens:store.data.settings.usageLimits?.dailyTokens??200000})});}
  config(){return this.store.data.settings.provider;}
  async headers(capability='global'){const key=await effectiveKey(this.secrets,capability);return key?{Authorization:'Bearer '+key}:{};}
  async sameOriginHeaders(url,base,capability){return base&&new URL(address(url)).origin===new URL(address(base)).origin?this.headers(capability):{};}
  async request(url,options,ctx={},timeoutMs=180000){
    if(!Number.isInteger(timeoutMs)||timeoutMs<=0)throw Error('请求等待时间无效');
    const localService=this.store.localEnvironment?.ollamaFor(url);if(localService)await this.store.localEnvironment.ensureOllama(localService.baseUrl,ctx);
    const deadline=AbortSignal.timeout(timeoutMs),signal=ctx.signal?AbortSignal.any([ctx.signal,deadline]):deadline;let response;
    try{response=await fetch(address(url),{...options,signal});}catch(e){throw new Error(ctx.signal?.aborted||e.name==='AbortError'?'请求已停止':deadline.aborted||e.name==='TimeoutError'?'模型服务请求超时':'无法连接模型服务，请检查地址与网络');}
    if(response.ok)return response;
    let message='';
    if(!ctx.redactProviderErrors)try{
      const data=await response.json();
      message=data.error?.message||data.message||'';
    }catch{}
    const providerErrorCategory=ctx[fixedConnectionProbe]?await diagnosticErrorCategory(response):'';
    if(ctx.signal?.aborted)throw Error('请求已停止');
    if(deadline.aborted)throw Error('模型服务请求超时');
    const error=new Error('模型服务返回HTTP '+response.status+(message?'：'+message.slice(0,500):''));
    if(ctx.redactProviderErrors){
      // 审核失败只留下对账字段，排除网关在响应头里回显请求密钥的情况。
      const headers=new Headers(options.headers);
      const secret=headers.get('x-api-key')||(headers.get('authorization')||'').replace(/^Bearer /i,'');
      const requestId=providerRequestId(response,null,secret);
      error.evidence={httpStatus:response.status,...(requestId?{requestId}:{}),...(providerErrorCategory?{providerErrorCategory}:{})};
    }
    throw error;
  }
  async test(ctx={},options={}){
    const config=this.config(),route=options.role?textRoleConfig(config,options.role):null,protocol=route?.protocol||config.textProtocol||'compatible',model=route?.model||config.model,baseUrl=route?.baseUrl||config.baseUrl;
    if(!baseUrl)throw new Error('请先配置模型服务地址');
    const local=protocol==='ollama',anthropic=protocol==='anthropic',base=address(baseUrl),scope=local?'text':textKeyScope(config,options.role,route);
    let headers={};
    if(!local){
      if(anthropic){
        const key=await effectiveKey(this.secrets,scope);
        headers={...(key?{'x-api-key':key}:{}),'anthropic-version':'2023-06-01'};
      }else headers=await this.headers(scope);
    }
    const endpoint=local?base.replace(/\/v1$/,'')+'/api/tags':base+'/models',response=await this.request(endpoint,{headers,...(scope!=='text'?{redirect:'error'}:{})},scope!=='text'?{...ctx,redactProviderErrors:true}:ctx),data=await response.json();
    return {connected:true,models:local?(data.models||[]).map(item=>item.name||item.model):(data.data||[]).map(item=>item.id),model,baseUrl,protocol};
  }
  async testTextRole(role,format){
    if(!['plain','structured'].includes(format))throw Error('请选择普通文本或结构化回包测试');
    const textRolesSnapshot=normalizeTextRoles(this.config().textRoles);
    const route=textRoleConfig({textRoles:textRolesSnapshot},role);
    if(!route)throw Error('该角色未配置或分阶段模型未启用');
    const receipt={role,format,requestedModel:route.model,protocol:route.protocol};
    const schema=format==='structured'?{
      type:'object',properties:{ok:{type:'boolean'}},required:['ok'],additionalProperties:false
    }:undefined;
    // 使用业务请求通道和保存的角色配置，仅发送固定测试语句。
    const system='这是模型连接测试，请严格按要求回复。';
    const user=schema?'只返回一个 JSON 对象：{"ok":true}。':'只回复 OK 两个字母。';
    const result=await this.text(system,user,{},{
      role,textRolesSnapshot,schema,temperature:0,maxTokens:2048,[fixedConnectionProbe]:true
    }).catch(error=>{
      const status=/^模型服务返回HTTP (\d{3})$/u.exec(error.message);
      if(!status)throw error;
      const {requestId,providerErrorCategory}=error.evidence||{};
      return {httpStatus:Number(status[1]),...(requestId?{requestId}:{}),...(providerErrorCategory?{providerErrorCategory}:{})};
    });
    if(result.httpStatus)return {...receipt,connected:false,...result};
    let valid=result.text?.trim()==='OK';
    if(schema){
      try{
        const parsed=JSON.parse(result.text);
        valid=parsed?.ok===true&&Object.keys(parsed).length===1;
      }catch{valid=false;}
    }
    const fallback=result.request?.fallback===true;
    return {
      ...receipt,connected:valid&&!fallback,returnedModel:result.returnedModel||'',
      fallback,requestId:result.requestId||'',
      finishReason:result.finishReason||'',
      ...(fallback?{error:'连接测试使用了回退模型'}:valid?{}:{error:'模型回复与连接测试要求不一致'})
    };
  }
  async vision(system,user,images,ctx,{schema}={}){
    const config=this.config(),model=config.visionModel,base=config.visionBaseUrl||config.baseUrl,local=config.visionProtocol==='ollama';
    if(!model||!base)throw new Error('请先配置已有视觉模型及服务地址');
    if(!Array.isArray(images)||images.length<1||images.length>3||images.some(i=>typeof i!=='string'||!i.length))throw new Error('视觉分析需要1至3张有效采样画面');
    const messages=[{role:'system',content:system},local?{role:'user',content:user,images}:{role:'user',content:[{type:'text',text:user},...images.map(i=>({type:'image_url',image_url:{url:'data:image/jpeg;base64,'+i}}))]}];
    const body=local?{model,messages,stream:false,think:false,...(schema?{format:schema}:{}),options:{num_predict:1200,temperature:0,num_ctx:8192}}:{model,messages,stream:false,max_tokens:1200,...(schema?{response_format:{type:'json_schema',json_schema:{name:'material_annotation',strict:true,schema}}}:{})};
    const endpoint=local?address(base).replace(/\/v1$/,'')+'/api/chat':address(base)+'/chat/completions';
    const headers={...(local?{}:await this.headers('vision')),'Content-Type':'application/json'},ticket=this.usageGuard?.reserve({capability:'vision',protocol:localOllama(local,base)?'ollama':'compatible',reservedTokens:Buffer.byteLength(system+user,'utf8')+1200+images.length*4096});let settled=false;
    let modelCall,returnedModel,requestId;try{
    modelCall=require('./model-call-evidence.cjs').beginModelCall(ctx,{capability:'vision',model,baseUrl:base,protocol:local?'ollama':'compatible'});
    const response=await this.request(endpoint,{method:'POST',headers,body:JSON.stringify(body)},ctx);
    const secret=(headers.Authorization||'').replace(/^Bearer\s+/u,'');
    requestId=providerRequestId(response,null,secret);
    const data=await response.json(),text=local?data.message?.content:data.choices?.[0]?.message?.content;
    requestId=providerRequestId(response,data.id,secret);
    returnedModel=data.model;
    if(typeof text!=='string'||!text.trim()||(local?data.done_reason:data.choices?.[0]?.finish_reason)==='length'){
      const error=new Error(typeof text!=='string'||!text.trim()?'视觉服务没有返回描述':'视觉模型输出不完整，原描述保留');
      // 失败回包已经给出用量时照实结算，不能丢失后改记为估算值。
      error.evidence={usage:local?{prompt_tokens:data.prompt_eval_count,completion_tokens:data.eval_count}:data.usage||null,requestId};throw error;
    }
    const usage=local?{prompt_tokens:data.prompt_eval_count,completion_tokens:data.eval_count}:data.usage||null;settled=true;const usageRecord=ticket?this.usageGuard.succeed(ticket,usage):null;
    const modelExecution=modelCall?.('returned',data.model,{requestId});
    return {text,model,protocol:local?'ollama':'compatible',requestId,usage,modelExecution,...(typeof data.model==='string'&&data.model.trim()?{returnedModel:data.model}:{}),...(usageRecord&&!usageRecord.local?{usageRecord}:{})};
    }catch(error){modelCall?.(ctx?.signal?.aborted?'cancelled':'failed',returnedModel,{requestId:error.evidence?.requestId||requestId});if(ticket&&!settled)this.usageGuard.fail(ticket,{usage:error.evidence?.usage,cancelled:!!ctx?.signal?.aborted,upstreamFailure:!ctx?.signal?.aborted});throw error;}
  }
  async text(system,user,ctx,{schema,model,temperature,maxTokens,thinking,presencePenalty,role,textRolesSnapshot,promptAudit,[fixedConnectionProbe]:connectionProbe}={}){
    ctx?.signal?.throwIfAborted();
    const {suffix,creativeFeedback,referenceTechniques}=textPromptAdditions(ctx,role);
    user+=suffix;
    const promptHash=promptAudit?textPromptHash({system,user,schema}):'';
    if(promptAudit?.reviewedHash&&promptAudit.reviewedHash!==promptHash){
      throw Error('实际提取指令与预审摘要不一致，未提交模型请求');
    }
    const config=structuredClone(this.config()),snapshot=textRolesSnapshot??ctx?.textRolesSnapshot;
    const assertCurrent=()=>{if(!role)return;if(this.store.savingTextRoleConfig)throw Error('分阶段模型配置正在保存，请稍后重新发起任务');if(snapshot&&JSON.stringify(normalizeTextRoles(this.config().textRoles))!==JSON.stringify(normalizeTextRoles(snapshot)))throw Error('分阶段模型配置已变化，请重新发起任务');};
    assertCurrent();
    const route=role===undefined?null:textRoleConfig(config,role),requestedModel=route?.model||model||config.model,baseUrl=route?.baseUrl||config.baseUrl,protocol=route?.protocol||config.textProtocol||'compatible';
    if(!baseUrl||!requestedModel)throw new Error('请在设置 → 模型设置中配置文本服务地址和模型名称');
    const local=protocol==='ollama',anthropic=protocol==='anthropic',openaiResponses=protocol==='openai-responses',transportTimeoutMs=textTimeoutSeconds({...config,textProtocol:protocol})*1000;
    if(thinking!==undefined&&typeof thinking!=='boolean')throw Error('本地思考开关需为布尔值');
    if(presencePenalty!==undefined&&(!Number.isFinite(presencePenalty)||presencePenalty<0||presencePenalty>2))throw Error('重复主题惩罚需在0至2之间');
    // 角色使用独立输出上限，避免旧本地模型的小预算截短云端长稿和审核稿。
    const configuredLimit=route?(route.maxTokens?Number(route.maxTokens):undefined):(config.textMaxTokens?Number(config.textMaxTokens):undefined);
    if(maxTokens!==undefined&&(!Number.isInteger(maxTokens)||maxTokens<64||maxTokens>32768))throw new Error('单次文本输出上限需为64至32768的整数');
    if(temperature!==undefined&&(!Number.isFinite(temperature)||temperature<0||temperature>2))throw new Error('文本温度需在0至2之间');
    const limit=maxTokens===undefined?(configuredLimit??2048):Math.min(maxTokens,configuredLimit??maxTokens);
    if(limit!==undefined&&(!Number.isInteger(limit)||limit<64||limit>32768))throw new Error('文本输出上限需为64至32768的整数');
    const messages=[{role:'system',content:system},{role:'user',content:user}];
    const context=local&&config.textContextTokens?Number(config.textContextTokens):undefined;
    if(context!==undefined){
      if(!Number.isSafeInteger(context)||context<512)throw new Error('本地上下文长度需为至少512的整数');
      // 用UTF-8字节数预留保守输入空间，避免调小上下文后静默丢失长文。
      const budget=Buffer.byteLength(system+user,'utf8')+(limit||2048)+512;
      if(budget>context)throw new Error('文案超过本地上下文的保守预算，请缩短文案或增大上下文长度');
    }
    const body=local
      ? {model:requestedModel,messages,stream:false,think:thinking??false,...(schema?{format:schema}:{}),options:{num_predict:limit||2048,...(context?{num_ctx:context}:{}),...(presencePenalty!==undefined?{presence_penalty:presencePenalty}:{}),...(temperature!==undefined?{temperature}:schema?{temperature:0}:{})}}
      : anthropic
        ? {model:requestedModel,messages:[{role:'user',content:user}],max_tokens:limit||2048,...(system?{system}:{}),...(schema?{output_config:{format:{type:'json_schema',schema}}}:{})}
        : openaiResponses
          ? {model:requestedModel,instructions:system,input:[{role:'user',content:[{type:'input_text',text:user}]}],store:false,...(limit?{max_output_tokens:limit}:{}),...(schema?{text:{format:{type:'json_schema',name:'super_ip_output',strict:true,schema}}}:{})}
          : {model:requestedModel,messages,stream:false,...(limit?{max_tokens:limit}:{}),...(temperature!==undefined?{temperature}:{}),...(schema?{response_format:{type:'json_schema',json_schema:{name:'subtitle_auxiliary',strict:true,schema}}}:{})};
    // Codex 等模型使用官方 OpenAI Responses API；地址和模型 ID 都来自用户配置，不推断独立服务。
    const endpoint=local?address(baseUrl).replace(/\/v1$/,'')+'/api/chat':anthropic?address(baseUrl).replace(/\/+$/u,'')+'/messages':openaiResponses?address(baseUrl)+'/responses':address(baseUrl)+'/chat/completions';
    const keyScope=local?'text':textKeyScope(config,role,route);
    const roleKey=keyScope!=='text';
    let apiKey='';
    if(!local){
      if(anthropic)apiKey=await effectiveKey(this.secrets,keyScope);
      else{
        const authHeaders=await this.headers(keyScope);
        const authorization=typeof authHeaders?.Authorization==='string'?authHeaders.Authorization:'';
        apiKey=authorization.replace(/^Bearer\s+/u,'');
      }
    }
    const headers={...(local?{}:anthropic?{...(apiKey?{'x-api-key':apiKey}:{}),'anthropic-version':'2023-06-01'}:apiKey?{Authorization:'Bearer '+apiKey}:{}),'Content-Type':'application/json','Accept':'application/json'};
    ctx?.signal?.throwIfAborted();
    assertCurrent();
    ctx?.assertTextRequestCurrent?.();
    if(roleKey&&!apiKey)throw Error(({copy:'文案创作',review:'文案审核',reasoning:'推理规划'}[role]||'文案创作')+'缺少独立服务密钥，请在模型设置中配置后重试');
    const ticket=this.usageGuard?.reserve({
      capability:'text',
      protocol:localOllama(local,baseUrl)?'ollama':anthropic?'anthropic':openaiResponses?'openai-responses':'compatible',
      reservedTokens:Buffer.byteLength(system+user,'utf8')+(limit||2048),
      ...(connectionProbe&&route?{circuitProbe:role}:{})
    });
    let settled=false;
    let modelCall,returnedModel,responseId;try{
    ctx?.signal?.throwIfAborted();
    if(creativeFeedback)ctx?.learningUsed?.();
    if(referenceTechniques)ctx?.techniquesUsed?.();
    const requestBody=JSON.stringify(body);
    const requestHash=createHash('sha256').update(requestBody).digest('hex');
    const promptSource=promptAudit?{
      compilerVersion:promptAudit.compilerVersion,skills:promptAudit.skills,
      ...(promptAudit.attempt?{attempt:promptAudit.attempt}:{}),
      ...(promptAudit.presetInput?{presetInput:promptAudit.presetInput}:{}),
      ...(promptAudit.stage?{stage:promptAudit.stage}:{}),
      promptHash
    }:undefined;
    modelCall=require('./model-call-evidence.cjs').beginModelCall(ctx,{capability:'text',model:requestedModel,baseUrl,protocol:local?'ollama':anthropic?'anthropic':openaiResponses?'openai-responses':'compatible',...(role?{role,fallback:!route,fallbackReason:!route?(config.textRoles?.enabled?'text-role-unconfigured':'text-roles-disabled'):''}:{}),referenceTechniques,creativeFeedback,promptSource,requestHash});
    const response=await this.request(endpoint,{method:'POST',headers,body:requestBody,...(roleKey?{redirect:'error'}:{})},roleKey?{...ctx,redactProviderErrors:true,[fixedConnectionProbe]:connectionProbe}:ctx,transportTimeoutMs);
    responseId=providerRequestId(response,null,apiKey);
    let data;try{data=await response.json();if(roleKey){if(!data||typeof data!=='object'||Array.isArray(data))throw Error('无效响应');if(apiKey)data=redactValue(data,apiKey);}}catch(error){if(ctx?.signal?.aborted)throw Error('请求已停止');if(error.name==='AbortError'||error.name==='TimeoutError')throw Error('模型服务请求超时');if(roleKey)throw Error('模型服务未返回有效JSON，原结果保留');throw error;}returnedModel=data.model;
    const responseText=Array.isArray(data.output)?data.output.flatMap(item=>Array.isArray(item?.content)?item.content.filter(part=>part?.type==='output_text'&&typeof part.text==='string').map(part=>part.text):[]):[];
    const responseUsage=local?{prompt_tokens:data.prompt_eval_count,completion_tokens:data.eval_count}:anthropic?{prompt_tokens:data.usage?.input_tokens,completion_tokens:data.usage?.output_tokens,total_tokens:(data.usage?.input_tokens??0)+(data.usage?.output_tokens??0)}:openaiResponses?{prompt_tokens:data.usage?.input_tokens,completion_tokens:data.usage?.output_tokens,total_tokens:data.usage?.total_tokens??((data.usage?.input_tokens??0)+(data.usage?.output_tokens??0))}:data.usage||null;
    let text=local?data.message?.content:anthropic?Array.isArray(data.content)?data.content.filter(item=>item?.type==='text'&&typeof item.text==='string').map(item=>item.text).join('\n'):typeof data.content==='string'?data.content:'':openaiResponses?typeof data.output_text==='string'?data.output_text:responseText.join('\n'):data.choices?.[0]?.message?.content;
    const rawFinishReason=local?data.done_reason:anthropic?data.stop_reason:openaiResponses?data.status:data.choices?.[0]?.finish_reason;
    let finishReason=rawFinishReason;
    responseId=providerRequestId(response,data.id,apiKey);
    // 兼容网关可能通过工具参数封装结构化正文。只读取与本次 schema 同名的唯一函数，参数交给原有业务校验。
    if(protocol==='compatible'&&['tool_calls','function_call'].includes(rawFinishReason)){
      const message=data.choices?.[0]?.message;
      const calls=message?.tool_calls;
      const legacy=message?.function_call;
      const expected=body.response_format?.json_schema?.name;
      let fn;
      if(Array.isArray(calls)&&calls.length===1&&legacy==null){
        const call=calls[0];
        if(call&&(call.type===undefined||call.type==='function'))fn=call.function;
      }else if(rawFinishReason==='function_call'&&(calls==null||(Array.isArray(calls)&&calls.length===0))){
        fn=legacy;
      }
      const toolError=(message,rawProviderText='')=>Object.assign(Error(message),{
        evidence:{rawProviderText,finishReason:rawFinishReason,usage:responseUsage,requestId:responseId}
      });
      if(calls!=null||legacy!=null){
        if(!expected||fn?.name!==expected)throw toolError('模型返回了未请求或不唯一的工具调用，原结果保留');
        if(typeof text==='string'&&text.trim())throw toolError('模型同时返回正文和工具调用，原结果保留',text);
        const args=fn.arguments;
        let parsed;
        try{parsed=typeof args==='string'?JSON.parse(args):args;}catch{}
        if(!parsed||typeof parsed!=='object'||Array.isArray(parsed)){
          throw toolError('模型工具调用参数不是有效JSON对象，原结果保留',typeof args==='string'?args:'');
        }
        text=typeof args==='string'?args:JSON.stringify(parsed);
        finishReason='stop';
      }
    }
    if(typeof text!=='string'||!text.trim()){
      const error=new Error(finishReason==='length'?'模型已达到输出上限，但尚未生成正文；原文案已保留，请调整模型或输出上限后重试':'模型返回的文案为空或不符合文本接口格式');
      // 只有思考而无正文时也保存真实终止原因，不能当成网络失败或丢失执行证据。
      error.evidence={rawProviderText:typeof text==='string'?text:'',finishReason,usage:responseUsage,requestId:responseId};
      throw error;
    }
    if(finishReason==='length'||anthropic&&finishReason==='max_tokens'||openaiResponses&&finishReason==='incomplete'){
      const error=new Error('模型输出达到长度上限，文案不完整；请提高文本输出上限后重试');
      // 截断结果仍拒绝使用，原始回包只作为失败证据保留，不记录请求头或密钥。
      error.evidence={rawProviderText:text,finishReason,usage:responseUsage,requestId:responseId};
      throw error;
    }
    const normalFinish=anthropic?['end_turn','stop_sequence'].includes(finishReason):openaiResponses?finishReason==='completed':finishReason==='stop';
    if(route&&finishReason!==undefined&&!normalFinish){
      const error=new Error('模型返回了非正常结束状态，文案未采用；原结果已保留');
      // 兼容未提供终止原因的旧JSON回包；已明确过滤、工具调用或异常结束的正文不能当成完整结果。
      error.evidence={rawProviderText:text,finishReason,usage:responseUsage,requestId:responseId};
      throw error;
    }
    const usage=responseUsage;settled=true;const usageRecord=ticket?this.usageGuard.succeed(ticket,usage):null;
    const modelExecution=modelCall?.('returned',data.model,{
      requestId:responseId,
      ...(promptAudit?{outputTextHash:createHash('sha256').update(text).digest('hex')}:{})
    });
    const request={
      model:requestedModel,
      protocol:local?'ollama':anthropic?'anthropic':openaiResponses?'openai-responses':'compatible',
      ...(role?{role,fallback:!route}:{}),
      transportTimeoutMs,
      ...(openaiResponses
        ? {input:body.input,parameters:{max_output_tokens:body.max_output_tokens,store:body.store,...(schema?{text:body.text}:{})}}
        : {messages,parameters:local
          ? {think:body.think,...body.options,...(schema?{format:schema}:{})}
          : anthropic
            ? {max_tokens:body.max_tokens,...(system?{system}:{}),...(schema?{output_config:body.output_config}:{})}
            : {...(limit?{max_tokens:limit}:{}),...(temperature!==undefined?{temperature}:{}),...(schema?{response_format:body.response_format}:{})}})
    };
    return {text,requestId:responseId,usage,modelExecution,...(typeof data.model==='string'&&data.model.trim()?{returnedModel:data.model}:{}),...(creativeFeedback?{creativeLearning:structuredClone(ctx.creativeLearning)}:{}),...(usageRecord&&!usageRecord.local?{usageRecord}:{}),request,finishReason};
    }catch(error){
      modelCall?.(ctx?.signal?.aborted?'cancelled':'failed',returnedModel,{requestId:error.evidence?.requestId||responseId});
      if(ticket&&!settled)this.usageGuard.fail(ticket,{usage:error.evidence?.usage,cancelled:!!ctx?.signal?.aborted,upstreamFailure:!ctx?.signal?.aborted});
      throw error;
    }
  }
  async speech(draft,ctx,context){
    const {speechContext,speechRequest}=require('./speech-request.cjs');
    context=context||speechContext(this.store.data);
    const request=speechRequest(draft,context);
    const submission=ctx?.assertSpeechCurrent
      ?require('./speech-prompt-review.cjs').prepareSpeechReview(this,request,draft,context,ctx)
      :null;
    const review=submission?await submission:null;
    ctx?.assertSpeechCurrent?.();
    const modelCall=require('./model-call-evidence.cjs').beginModelCall(ctx,{
     capability:'speech',model:request.protocol==='windows'?'Windows System.Speech':request.model,
     protocol:request.protocol,baseUrl:request.baseUrl,
     ...(review?{
      promptSource:{stage:'voice',compilerVersion:review.prompt?.compilerVersion},
      qualityGate:{status:review.qualityGate.status,passed:review.qualityGate.passed,reviewId:review.id}
     }:{})
    });
    let asset,modelExecution,requestHash,requestId,receivedResponse=false,audioValidation;
    const executionContext={
     ...ctx,
     recordSpeechRequest(body){requestHash=createHash('sha256').update(body).digest('hex');},
     recordSpeechResponse(response,secret){receivedResponse=true;requestId=providerRequestId(response,null,secret);},
     validateSpeechAudio:async(file,duration)=>{
      try{
       audioValidation=await require('./speech-prompt-review.cjs').validateSpeechAudio(this.media,file,duration,ctx);
       return audioValidation;
      }catch(error){
       audioValidation={status:ctx?.signal?.aborted?'cancelled':'failed'};
       throw error;
      }
     }
    };
    try{
      asset=await this.speechOutput(draft,executionContext,context);
      // 只有推理收据明确返回模型的引擎才填返回模型，二进制音频接口不能据配置补造。
      const returnedModel=request.protocol==='indextts-local'?asset.speech?.model:undefined;
      modelExecution=modelCall('returned',returnedModel,{requestId,requestHash,audioValidation});
    }catch(error){
      if(receivedResponse&&!audioValidation)audioValidation={status:ctx?.signal?.aborted?'cancelled':'failed'};
      modelCall(ctx?.signal?.aborted?'cancelled':receivedResponse?'returned':'failed',undefined,{requestId,requestHash,audioValidation});
      if(review)error.evidence={...error.evidence,promptExpertReview:review};
      throw error;
    }
    if(!review)return {...asset,modelExecution};
    const checked=await require('./speech-prompt-review.cjs').verifySpeechOutput(this,asset,request,review,ctx,audioValidation);
    return {...asset,modelExecution,promptExpertReview:checked,promptCompilation:checked.promptCompilation};
  }
  async speechOutput(draft,ctx,context){
    const {speechContext,speechRequest,speechEvidence}=require('./speech-request.cjs');context=context||speechContext(this.store.data);const config=context.provider,request=speechRequest(draft,context);if(config.ttsProtocol==='windows')return new WindowsSpeech(this.store,this.media).synthesize(draft,ctx,config);
    if(config.ttsProtocol==='indextts-local')return this.localIndexTTS().synthesize(draft,ctx,context);
    if(config.ttsProtocol==='comfy-tts-local')return this.comfyTTS().synthesize(draft,ctx,context);
     if(config.ttsProtocol==='voicestudio-local'){
       const base=String(config.voiceStudioBaseUrl||'').trim();
       if(base)await this.store.localEnvironment?.ensureVoiceStudio(base,ctx);
       return this.localVoiceStudio().synthesize(draft,ctx,context);
     }
    const {speechInput}=await import('./speech-config.mjs'),input=speechInput(draft,config);
    const baseUrl=capabilityBaseUrl(config,'tts');if(!baseUrl||!input.model)throw new Error('请先配置语音服务与模型');
    const profile=context.voices.find(v=>v.id===draft.voice.profile);
    if(draft.voice.profile&&!profile?.remoteId)throw new Error('所选声音只有本地样本，尚未返回可用音色ID，请先训练或选择其他音色');
    const voice=profile?.remoteId||config.voice;if(!voice)throw new Error('请选择已接入服务的音色或填写服务音色ID');
    const headers={...await this.headers('tts'),'Content-Type':'application/json'};
    const body=JSON.stringify({model:input.model,input:input.text,voice,speed:input.speed,response_format:'mp3'});
    ctx?.signal?.throwIfAborted();
    ctx?.recordSpeechRequest?.(body);
    const response=await this.request(address(baseUrl)+'/audio/speech',{method:'POST',headers,body},ctx);
    ctx?.recordSpeechResponse?.(response,headers.Authorization?.replace(/^Bearer\s+/iu,''));
    const file=path.join(this.store.outputDir(),'voice-'+require('node:crypto').randomUUID()+'.mp3');
    try{
     fs.writeFileSync(file,Buffer.from(await response.arrayBuffer()));
     const probe=await this.media.probe(file),duration=Number(probe.format.duration);
     if(!probe.streams.some(stream=>stream.codec_type==='audio')||!Number.isFinite(duration)||duration<=0)throw Error('语音服务未返回有效音轨');
     await ctx?.validateSpeechAudio?.(file,duration);
     ctx?.signal?.throwIfAborted();
     return this.store.addAsset(file,{origin:'tts',duration,speech:{engine:'compatible',model:input.model,voice,speed:input.speed,textLength:input.text.length,request:speechEvidence(request)}});
    }finally{fs.rmSync(file,{force:true});}
  }

  comfyH3(){if(!this.localH3){const {ComfyH3}=require('./comfy-h3.cjs');this.localH3=new ComfyH3(this.store,this.media);}return this.localH3;}
  localMuseTalk(){if(!this.localLipSync){const {LocalMuseTalk}=require('./local-musetalk.cjs');this.localLipSync=new LocalMuseTalk(this.store,this.media);}return this.localLipSync;}
  localIndexTTS(){if(!this.localSpeech){const {LocalIndexTTS}=require('./local-indextts.cjs');this.localSpeech=new LocalIndexTTS(this.store,this.media);}return this.localSpeech;}
  localVoiceStudio(){if(!this.voiceStudio){const {VoiceStudioLocal}=require('./voicestudio-local.cjs');this.voiceStudio=new VoiceStudioLocal(this.store,this.media);}return this.voiceStudio;}
  comfyTTS(){if(!this.comfySpeech){const {ComfyTTS}=require('./comfy-tts.cjs');this.comfySpeech=new ComfyTTS(this.store,this.media);}return this.comfySpeech;}
  localAsr(){if(!this.localRecognizer){const {LocalAsr}=require('./local-asr.cjs');this.localRecognizer=new LocalAsr(this.store,this.media);}return this.localRecognizer;}
  async transcribe(assetId,ctx){
    const config=this.config();
    if(config.asrProtocol==='local-whisper')return this.localAsr().transcribe(assetId,ctx);
    if(config.asrProtocol&&config.asrProtocol!=='compatible')throw new Error('未知语音识别方式');
    const baseUrl=capabilityBaseUrl(config,'asr'),model=config.asrModel;
    if(!baseUrl||!model)throw new Error('请先配置语音识别服务和模型，或直接导入字幕文件');
    let asset=this.store.asset(assetId);
    if(asset.type==='video')asset=await this.media.extractAudio(assetId,ctx);
    const form=new FormData();
    form.set('model',model);
    form.set('file',new Blob([fs.readFileSync(asset.path)]),asset.name);
    form.set('response_format','verbose_json');
    const url=address(baseUrl)+'/audio/transcriptions',headers=await this.headers('asr');
    const finish=require('./model-call-evidence.cjs').beginModelCall(ctx,{capability:'asr',model,protocol:'compatible',baseUrl});
    let data,requestId;
    try{
      const response=await this.request(url,{method:'POST',headers,body:form},ctx);
      requestId=response.headers?.get?.('x-request-id');
      data=await response.json();
      requestId=requestId||data?.id;
      if(typeof data?.text!=='string'||!data.text.trim())throw new Error('语音识别服务没有返回文本');
      const segments=(data.segments||[]).map(s=>({start:s.start,end:s.end,text:s.text}));
      ctx?.signal?.throwIfAborted();
      return {text:data.text,segments,modelExecution:finish('returned',data.model,{requestId})};
    }catch(error){
      finish(ctx?.signal?.aborted?'cancelled':'failed',data?.model,{requestId});
      throw error;
    }
  }
  async bridge(url,body,ctx,capability='global'){if(!url)throw new Error('此能力尚未配置服务桥，请在模型设置中接入实际服务');return (await this.request(url,{method:'POST',headers:{...await this.headers(capability),'Content-Type':'application/json'},body:JSON.stringify(body)},ctx)).json();}
  async cloneVoice(name,sampleId,ctx){const config=this.config();if(!config.cloneUrl)throw new Error('声音克隆服务尚未配置，请在模型设置中填写克隆服务桥地址，或先仅保存样本');let sample=this.store.asset(sampleId);if(sample.type==='video')sample=await this.media.extractAudio(sampleId,ctx);const form=new FormData();form.set('name',name);form.set('file',new Blob([fs.readFileSync(sample.path)]),sample.name);const response=await this.request(config.cloneUrl,{method:'POST',headers:await this.headers('clone'),body:form},ctx);const data=await response.json();if(typeof data.voiceId!=='string'||!data.voiceId.trim())throw new Error('克隆服务没有返回可用voiceId，未标记训练完成');return data;}
  async downloadAvatar(result,ctx,input,options={}){
    if(typeof result.videoUrl!=='string'||!result.videoUrl.trim())throw new Error('数字人服务未返回可下载的视频地址');
    const response=await this.request(result.videoUrl,{headers:await this.sameOriginHeaders(result.videoUrl,input?.avatarUrl,'avatar')},ctx),file=path.join(this.store.outputDir(),'avatar-'+require('node:crypto').randomUUID()+'.mp4');let asset;
    const modelExecution={...require('./model-call-evidence.cjs').modelRoute({protocol:'bridge',baseUrl:input?.avatarUrl}),requestedModel:input?.model||'',submittedModel:input?.model||'',phase:'completed',...(typeof result.model==='string'&&result.model.trim()?{returnedModel:result.model}:{})};
    try{fs.writeFileSync(file,Buffer.from(await response.arrayBuffer()));const info=await this.media.probe(file);if(!info.streams.some(s=>s.codec_type==='video')||!Number.isFinite(Number(info.format.duration))||Number(info.format.duration)<=0)throw new Error('数字人服务返回的文件没有有效视频流或时长');ctx.signal?.throwIfAborted();asset=this.store.addAsset(file,{origin:'avatar',duration:Number(info.format.duration),avatarRequest:input,modelExecution},{persist:false});if(options.persist!==false)this.store.save();return asset;}
    catch(error){if(asset){this.store.data.assets=this.store.data.assets.filter(a=>a.id!==asset.id);fs.rmSync(asset.path,{force:true});}throw error;}
    finally{fs.rmSync(file,{force:true});}
  }
  async avatar(draft,ctx,context){
    context=context||require('./avatar-request.cjs').avatarContext(this.store,draft);
    const protocol=context.protocol==='compatible'?'bridge':context.protocol,baseUrl=context.avatarUrl;
    const modelCall=require('./model-call-evidence.cjs').beginModelCall(ctx,{capability:'video',model:context.input.model,protocol,baseUrl});
    try{
      const asset=await this.avatarOutput(draft,ctx,context);
      return {...asset,modelExecution:modelCall('returned',asset.modelExecution?.returnedModel)};
    }catch(error){modelCall(error.unknown?'unknown':ctx?.signal?.aborted||error.remoteStatus==='cancelled'?'cancelled':'failed',error.evidence?.returnedModel);throw error;}
  }
  async avatarOutput(draft,ctx,context){
    const {avatarContext,avatarFilesCurrent}=require('./avatar-request.cjs');context=context||avatarContext(this.store,draft);const {audio,video,input}=context;
    if(!avatarFilesCurrent(context))throw Error('驱动音频或形象视频文件已变化，请重新生成');
    if(context.protocol==='comfy-h3')return this.comfyH3().generate(draft,ctx,context);
    if(context.protocol==='musetalk-local')return this.localMuseTalk().generate(draft,ctx,context);
    const form=new FormData();form.set('audio',new Blob([fs.readFileSync(audio.path)]),audio.name);form.set('video',new Blob([fs.readFileSync(video.path)]),video.name);form.set('model',input.model);form.set('shots',JSON.stringify(input.shots));
    if(!avatarFilesCurrent(context))throw Error('驱动音频或形象视频文件已变化，本次未提交');ctx.signal?.throwIfAborted();
    let result=await (await this.request(context.avatarUrl,{method:'POST',headers:await this.headers('avatar'),'body':form},ctx)).json();const remoteId=result.jobId;let returnedModel=result.model;
    try{
    if(remoteId){ctx.remote(remoteId,{kind:'avatar-bridge-v1',statusUrl:result.statusUrl});if(!result.statusUrl){const error=new Error('服务已提交任务，但未返回查询地址，请保留任务ID联系服务商');error.unknown=true;throw error;}}
      const statusUrl=result.statusUrl,started=Date.now();
      while(result.status==='queued'||result.status==='running'){
        if(Date.now()-started>30*60*1000)throw Error('远程任务尚未结束，请稍后查询，避免重复提交');
        await sleep(3000,undefined,{signal:ctx.signal});result=await (await this.request(statusUrl,{headers:await this.sameOriginHeaders(statusUrl,context.avatarUrl,'avatar')},ctx)).json();
        if(result.jobId!==undefined&&result.jobId!==remoteId)throw Error('查询返回的任务ID与原记录不一致');
        if(typeof result.model==='string'&&result.model.trim())returnedModel=result.model;
        if(Number.isFinite(result.progress))ctx.progress(result.progress);
      }
      if(['failed','cancelled'].includes(result.status)){const error=new Error(result.error||(result.status==='failed'?'数字人服务生成失败':'远程服务确认任务已取消'));error.remoteConfirmed=true;error.remoteStatus=result.status;throw error;}
      if(result.status!==undefined&&result.status!=='succeeded')throw Error('远程服务返回未识别状态，请保留任务ID确认结果');
      return await this.downloadAvatar({...result,...(typeof returnedModel==='string'&&returnedModel.trim()?{model:returnedModel}:{})},ctx,input);
    }catch(error){if(remoteId&&!error.remoteConfirmed)error.unknown=true;if(typeof returnedModel==='string'&&returnedModel.trim())error.evidence={...(error.evidence||{}),returnedModel};throw error;}
  }
}
module.exports={Providers,address,textPromptAdditions};
