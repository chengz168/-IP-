const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {setTimeout:sleep}=require('node:timers/promises');

function localBase(value){
  let url;
  try{url=new URL(String(value||''));}catch{throw Error('ComfyUI TTS 地址无效，请填写完整的 HTTP 地址');}
  if(url.protocol!=='http:'||!['127.0.0.1','localhost','[::1]'].includes(url.hostname)||url.username||url.password||url.search||url.hash)throw Error('ComfyUI TTS 仅支持本机 HTTP 地址');
  return url.toString().replace(/\/$/,'');
}
function workflowValue(value){
  if(value&&typeof value==='object'&&!Array.isArray(value))return structuredClone(value);
  if(typeof value!=='string'||!value.trim())throw Error('请先配置 ComfyUI TTS 工作流 JSON 路径');
  const file=path.resolve(value);
  if(!fs.existsSync(file))throw Error('ComfyUI TTS 工作流文件不存在：'+file);
  let parsed;try{parsed=JSON.parse(fs.readFileSync(file,'utf8'));}catch(error){throw Error('ComfyUI TTS 工作流不是有效 JSON：'+error.message);}
  if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw Error('ComfyUI TTS 工作流必须是对象');
  return parsed;
}
function nodeMap(value){
  if(typeof value==='string'&&value.trim())return {text:{nodeId:value.trim(),input:'text'}};
  if(!value||typeof value!=='object'||Array.isArray(value))throw Error('请配置 ComfyUI TTS 文本节点映射');
  const out={};
  for(const key of ['text','voice','model']){
    const row=value[key];
    if(row===undefined||row===null||row==='')continue;
    if(typeof row==='string')out[key]={nodeId:row,input:key==='text'?'text':key};
    else if(row&&typeof row==='object'&&String(row.nodeId||row.id||'').trim())out[key]={nodeId:String(row.nodeId||row.id).trim(),input:String(row.input||key).trim()};
    else throw Error('ComfyUI TTS '+key+' 节点映射无效');
  }
  if(!out.text)throw Error('ComfyUI TTS 缺少文本节点映射');
  return out;
}
function setMapped(graph,mapping,key,value){
  const target=mapping[key];if(value===undefined||value===null||value==='')return;
  if(!target)return;
  const row=graph[target.nodeId];if(!row||!row.inputs||typeof row.inputs!=='object')throw Error('ComfyUI TTS '+key+' 节点不存在：'+target.nodeId);
  row.inputs[target.input]=value;
}
function outputRows(item){
  const rows=[];
  for(const output of Object.values(item?.outputs||{})){
    for(const kind of ['audio','audios'])if(Array.isArray(output?.[kind]))rows.push(...output[kind].map(row=>({...row,mediaType:'audio'})));
  }
  return rows.filter(row=>row&&typeof (row.filename||row.name)==='string');
}
function sha256(file){return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');}

class ComfyTTS{
  constructor(store,media){this.store=store;this.media=media;}
  config(config=this.store.data.settings.provider){return config;}
  async request(base,route,options={},ctx={}){
    const signal=ctx.signal?AbortSignal.any([ctx.signal,AbortSignal.timeout(30000)]):AbortSignal.timeout(30000);
    let response;try{response=await fetch(localBase(base)+route,{...options,signal});}
    catch(error){if(ctx.signal?.aborted)throw Error('ComfyUI TTS 请求已停止');throw Error('无法连接 ComfyUI TTS 服务，请检查本机服务状态');}
    if(!response.ok){let detail='';try{detail=(await response.text()).slice(0,500);}catch{}throw Error('ComfyUI TTS 返回 HTTP '+response.status+(detail?'：'+detail:''));}
    return response;
  }
  async json(base,route,options={},ctx={}){const response=await this.request(base,route,options,ctx);try{return await response.json();}catch{throw Error('ComfyUI TTS 返回无效 JSON');}}
  async synthesize(draft,ctx={},context={}){
    const config=context.provider||this.config();
    if(config.ttsProtocol!=='comfy-tts-local')throw Error('当前语音协议不是 ComfyUI TTS');
    const {speechRequest,speechEvidence}=require('./speech-request.cjs');
    const request=speechRequest(draft,{provider:config,voices:[]}),text=String(request.text||'').trim();
    if(!text)throw Error('最终文案为空，无法生成声音');
    const base=localBase(config.ttsBaseUrl||config.comfyTtsBaseUrl);
    const graph=workflowValue(config.comfyTtsWorkflow),mapping=nodeMap(config.comfyTtsNodeMap);
    setMapped(graph,mapping,'text',text);setMapped(graph,mapping,'voice',config.comfyTtsVoice||config.voice);setMapped(graph,mapping,'model',config.comfyTtsModel||config.ttsModel);
    const tag=crypto.randomUUID(),submitted=await this.json(base,'/prompt',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({prompt:graph,client_id:tag})},ctx);
    if(typeof submitted.prompt_id!=='string'||!submitted.prompt_id.trim())throw Error('ComfyUI TTS 未返回任务 ID，提交结果未确认');
    const id=submitted.prompt_id,deadline=Date.now()+Number(config.comfyTtsTimeoutSeconds||1800)*1000;
    let item;
    while(Date.now()<deadline){
      ctx.signal?.throwIfAborted();
      const history=await this.json(base,'/history/'+encodeURIComponent(id),{},ctx);item=history[id];
      if(item?.status?.status_str==='error')throw Error('ComfyUI TTS 已确认生成失败：'+JSON.stringify(item.status.messages||[]).slice(-1000));
      if(item?.status?.completed===true||item?.status?.status_str==='success')break;
      await sleep(1000,undefined,{signal:ctx.signal});
    }
    if(!item||!(item.status?.completed===true||item.status?.status_str==='success'))throw Error('ComfyUI TTS 查询超时，保留任务ID：'+id);
    const row=outputRows(item)[0];if(!row)throw Error('ComfyUI TTS 已完成，但未返回音频输出节点或文件');
    const query=new URLSearchParams({filename:row.filename||row.name,subfolder:row.subfolder||'',type:row.type||'output'});
    const response=await this.request(base,'/view?'+query,{},ctx),file=path.join(this.store.outputDir(),'comfy-tts-'+crypto.randomUUID()+'.wav');let asset;
    try{
      fs.writeFileSync(file,Buffer.from(await response.arrayBuffer()));
      const probe=await this.media.probe(file),duration=Number(probe.format?.duration);
      if(!probe.streams?.some(stream=>stream.codec_type==='audio')||!Number.isFinite(duration)||duration<=0)throw Error('ComfyUI TTS 输出没有有效音轨或时长');
      await ctx.validateSpeechAudio?.(file,duration);ctx.signal?.throwIfAborted();
      asset=this.store.addAsset(file,{origin:'comfy-tts-local',duration,speech:{engine:'comfy-tts-local',model:config.comfyTtsModel||config.ttsModel||'',voice:config.comfyTtsVoice||config.voice||'',textLength:text.length,request:speechEvidence(request),provenance:{baseUrl:base,promptId:id,workflow:typeof config.comfyTtsWorkflow==='string'?config.comfyTtsWorkflow:'inline',outputSha256:sha256(file)}}},{persist:false});
      this.store.save();return asset;
    }finally{fs.rmSync(file,{force:true});}
  }
}
module.exports={ComfyTTS,localBase,workflowValue,nodeMap};
