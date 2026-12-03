const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');

// VoiceStudio 只通过外部 HTTP 协议接入，不复制其 AGPL 代码或模型文件。
function normalizeBaseUrl(value){
  let url;
  try{url=new URL(String(value||''));}catch{throw Error('VoiceStudio 地址无效，请填写完整的 HTTP 或 HTTPS 地址');}
  if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.search||url.hash)throw Error('VoiceStudio 地址不能包含凭据、查询参数或片段');
  return url.toString().replace(/\/$/,'');
}
function rootUrl(base){return base.replace(/\/v1$/i,'');}
function endpoint(base,pathName){return rootUrl(normalizeBaseUrl(base))+pathName;}
function responseFormat(value){const format=String(value||'wav').trim().toLowerCase();if(!['wav','mp3'].includes(format))throw Error('VoiceStudio 输出格式只能是 wav 或 mp3');return format;}
function timeoutMs(value){const seconds=Number(value??120);if(!Number.isFinite(seconds)||seconds<5||seconds>1800)throw Error('VoiceStudio 超时需为5至1800秒');return Math.round(seconds*1000);}
function sha256(file){return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');}
function text(value,max=500){return typeof value==='string'?value.trim().slice(0,max):'';}
function listRows(value,kind=''){if(Array.isArray(value))return value;const keys=kind==='voices'?['voices','data','items']:['data','models','engines','items'];for(const key of keys)if(Array.isArray(value?.[key]))return value[key];if(kind==='engines'){const rows=Object.values(value||{}).flatMap(family=>Array.isArray(family?.backends)?family.backends:[]);return rows.length?rows:null;}return null;}
function rowId(row){return typeof row==='string'?text(row):text(row?.id||row?.model_id||row?.voice_id||row?.engine_id||row?.backend_id||row?.voice||row?.model||row?.name);}
function summarize(value){if(typeof value==='string')return value.slice(0,500);if(value&&typeof value==='object')return JSON.stringify(value).slice(0,1000);return '';}

class VoiceStudioLocal{
  constructor(store,media){this.store=store;this.media=media;}
  config(){return this.store.data.settings.provider;}
  settings(config=this.config()){
    const baseUrl=normalizeBaseUrl(config.voiceStudioBaseUrl||'');
    const model=text(config.voiceStudioModel,300);
    const voice=text(config.voiceStudioVoice||config.voice,300);
    return {baseUrl,model,voice,format:responseFormat(config.voiceStudioResponseFormat),timeoutMs:timeoutMs(config.voiceStudioTimeoutSeconds)};
  }
  async request(url,options={},ctx={},timeout){
    const deadline=AbortSignal.timeout(timeout||120000),signal=ctx.signal?AbortSignal.any([ctx.signal,deadline]):deadline;
    let response;
    try{response=await fetch(url,{...options,redirect:'error',signal});}
    catch(error){if(ctx.signal?.aborted||error.name==='AbortError')throw Error('VoiceStudio 请求已停止');if(deadline.aborted||error.name==='TimeoutError')throw Error('VoiceStudio 请求超时');throw Error('VoiceStudio 本地服务未启动或地址不可用');}
    if(!response.ok){let detail='';try{detail=summarize(await response.clone().json());}catch{try{detail=(await response.clone().text()).slice(0,500);}catch{}}const error=new Error('VoiceStudio 返回 HTTP '+response.status+(detail?'：'+detail:''));error.httpStatus=response.status;throw error;}
    return response;
  }
  async json(url,ctx={},timeout){const response=await this.request(url,{},ctx,timeout);try{return await response.json();}catch{throw Error('VoiceStudio 没有返回有效 JSON');}}
  async health(config=this.config(),ctx={}){const settings=this.settings(config),data=await this.json(endpoint(settings.baseUrl,'/health'),ctx,settings.timeoutMs);return {connected:true,baseUrl:settings.baseUrl,health:data,checkedAt:new Date().toISOString()};}
  async discover(config=this.config(),ctx={}){
    const settings=this.settings(config),root=rootUrl(settings.baseUrl),result={baseUrl:settings.baseUrl,status:'unavailable',models:[],voices:[],voiceDetails:[],voicesAvailable:false,engines:[],checkedAt:new Date().toISOString(),issues:[]};
    await this.health(config,ctx);
    // 优先使用 OpenAI 兼容接口，避免根路径目录混入未安装模型。
    for(const [kind,paths] of [['models',['/v1/models','/models']],['engines',['/engines','/v1/engines']]]){let found=false;for(const pathName of paths){try{const data=await this.json(root+pathName,ctx,settings.timeoutMs),rows=listRows(data,kind);if(rows===null){if(!found)result.issues.push('VoiceStudio '+pathName+' 返回结构无法识别');continue;}const usable=kind==='models'?rows.filter(row=>{const role=text(row?.voicestudio?.kind||row?.role).toLowerCase();return(!role||role==='tts')&&row?.installed!==false;}):rows;result[kind].push(...usable.map(rowId).filter(Boolean));found=true;break;}catch(error){if(error.httpStatus!==404&&!found)result.issues.push(error.message);}}result[kind]=result[kind].filter((value,index,all)=>all.indexOf(value)===index);}
    let voiceFound=false;for(const pathName of ['/v1/audio/voices','/v1/voices','/voices']){try{const data=await this.json(root+pathName,ctx,settings.timeoutMs),rows=listRows(data,'voices');if(rows===null){if(!voiceFound)result.issues.push('VoiceStudio '+pathName+' 返回结构无法识别');continue;}const seen=new Set();for(const row of rows){const id=rowId(row);if(!id||seen.has(id))continue;seen.add(id);result.voices.push(id);result.voiceDetails.push({id,name:text(row?.name||row?.display_name)||id});}voiceFound=true;break;}catch(error){if(error.httpStatus!==404&&!voiceFound)result.issues.push(error.message);}}if(voiceFound)result.voicesAvailable=true;else result.issues.push('VoiceStudio 未返回可用的音色列表，请手动填写音色 ID');
    result.status=result.issues.some(issue=>/未启动|不可用|HTTP [45]/.test(issue))?'unavailable':'ready';return result;
  }
  async check(config=this.config(),ctx={}){
    if(config.ttsProtocol==='voicestudio-local'&&!String(config.voiceStudioBaseUrl||'').trim())return {status:'unconfigured',ready:false,issues:['尚未配置 VoiceStudio 服务地址']};
    const settings=this.settings(config),issues=[];if(!settings.model)issues.push('尚未配置 VoiceStudio 模型 ID');if(!settings.voice)issues.push('尚未配置 VoiceStudio 音色 ID');
    let health=null;try{health=await this.health(config,ctx);}catch(error){issues.push(error.message);}
    return {status:issues.length?'unavailable':'ready',ready:!issues.length,baseUrl:settings.baseUrl,model:settings.model,voice:settings.voice,format:settings.format,health,issues};
  }
  async synthesize(draft,ctx={},context={}){
    const config=context.provider||this.config();if(config.ttsProtocol!=='voicestudio-local')throw Error('当前语音协议不是 VoiceStudio 本地服务');
    const settings=this.settings(config),textValue=String(draft.finalText||'').trim();if(!textValue)throw Error('最终文案为空，无法生成声音');if(!settings.model)throw Error('请先配置 VoiceStudio 模型 ID');if(!settings.voice)throw Error('请先配置 VoiceStudio 音色 ID');
    const speed=Number(draft.voice?.speed??1);if(!Number.isFinite(speed)||speed<.5||speed>2)throw Error('语速需在0.5至2倍之间');
    const body={model:settings.model,input:textValue,voice:settings.voice,speed,response_format:settings.format};
    const response=await this.request(endpoint(settings.baseUrl,'/v1/audio/speech'),{method:'POST',headers:{'Content-Type':'application/json',Accept:settings.format==='wav'?'audio/wav':'audio/mpeg'},body:JSON.stringify(body)},ctx,settings.timeoutMs);
    const contentType=String(response.headers.get('content-type')||'').toLowerCase(),format=contentType.includes('wav')?'wav':contentType.includes('mpeg')||contentType.includes('mp3')?'mp3':settings.format;
    const file=path.join(this.store.outputDir(),'voicestudio-'+crypto.randomUUID()+'.'+format);let asset;
    try{fs.writeFileSync(file,Buffer.from(await response.arrayBuffer()));if(ctx.signal?.aborted)throw Error('VoiceStudio 请求已停止');const probe=await this.media.probe(file),stream=probe.streams?.find(item=>item.codec_type==='audio'),duration=Number(probe.format?.duration);if(!stream||!Number.isFinite(duration)||duration<=0)throw Error('VoiceStudio 返回的文件没有有效音轨或时长');const outputSha256=sha256(file),request={version:'voicestudio-local-v1',protocol:'voicestudio-local',baseUrl:settings.baseUrl,model:settings.model,voice:settings.voice,speed,emotion:'',responseFormat:format,textLength:textValue.length,textSha256:crypto.createHash('sha256').update(textValue).digest('hex')};asset=this.store.addAsset(file,{origin:'voicestudio-local',duration,speech:{engine:'voicestudio-local',model:settings.model,voice:settings.voice,speed,format,request,provenance:{baseUrl:settings.baseUrl,model:settings.model,voice:settings.voice,responseFormat:format,requestedAt:new Date().toISOString(),outputSha256}}},{persist:false});this.store.save();return asset;}
    catch(error){if(asset){this.store.data.assets=this.store.data.assets.filter(item=>item.id!==asset.id);fs.rmSync(asset.path,{force:true});}if(ctx.signal?.aborted||error?.name==='AbortError')throw Error('VoiceStudio 请求已停止');throw error;}
    finally{fs.rmSync(file,{force:true});}
  }
}
module.exports={VoiceStudioLocal,normalizeBaseUrl,responseFormat,timeoutMs};
