const {buildGraph,localBase}=require('./comfy-h3.cjs');

function inputSpec(info,name,field){
 const inputs=info?.[name]?.input;
 let specification=inputs?.required?.[field]??inputs?.optional?.[field];
 // 新版组合参数把编码器枚举放在 format=auto 的分支中。
 if(!specification&&field.includes('.')){
  const [parent,...children]=field.split('.');specification=inputs?.required?.[parent]??inputs?.optional?.[parent];
  for(const child of children){const branch=specification?.[1]?.options?.find(option=>option?.key==='auto');specification=branch?.inputs?.required?.[child]??branch?.inputs?.optional?.[child];}
 }
 return specification;
}
function enumValues(info,name,field){
 const specification=inputSpec(info,name,field),values=Array.isArray(specification?.[0])?specification[0]:specification?.[1]?.options;
 return Array.isArray(values)?values.map(value=>value&&typeof value==='object'?value.key:value):[];
}
function h3Failure(code,message,details={}){
 return Object.assign(Error(message),{h3Diagnostic:{code,...details}});
}
function h3RequestFailure(error,signal,details){
 if(signal.aborted||error?.name==='TimeoutError')return h3Failure('H3_CHECK_TIMEOUT','本地 H3 只读检查超时，请等待 ComfyUI 就绪后重新检查；未启动服务或提交生成。',details);
 if(error?.name==='AbortError')return h3Failure('H3_CHECK_ABORTED','本地 H3 只读检查已中断，请重新检查；未启动服务或提交生成。',details);
 const code=error?.cause?.code||error?.code,knownCodes=['ECONNREFUSED','ECONNRESET','ENOTFOUND','EHOSTUNREACH','ETIMEDOUT','UND_ERR_CONNECT_TIMEOUT'];
 const reason=knownCodes.includes(code)?code:undefined;
 return h3Failure('H3_CONNECTION_FAILED',reason==='ECONNREFUSED'?'无法连接本地 H3：连接被拒绝，请确认 ComfyUI 已启动并核对地址与端口。':'无法连接本地 H3，请检查 ComfyUI 地址、端口和服务状态后重新检查。',{...details,...(reason?{reason}: {})});
}
async function inspectH3Environment(provider,fetcher,timeoutMs){
 let base,url;
 try{base=localBase(provider.avatarUrl||'http://127.0.0.1:8188');url=new URL(base);}catch{throw h3Failure('H3_ADDRESS_INVALID','本地 H3 地址无效，请填写本机 ComfyUI 的 HTTP 地址并核对端口。',{connected:false,phase:'address'});}
 if(url.username||url.password||url.search||url.hash)throw h3Failure('H3_ADDRESS_INVALID','H3 地址不能包含账号、密码、查询参数或片段，请仅填写本机 ComfyUI 的 HTTP 地址。',{connected:false,phase:'address'});
 // 直接只读探测，不能复用会自动启动服务的生成请求封装。
 const signal=AbortSignal.timeout(timeoutMs);let response,info;
 try{response=await fetcher(base+'/object_info',{method:'GET',redirect:'error',signal});}catch(error){throw h3RequestFailure(error,signal,{connected:false,phase:'request',timeoutMs});}
 if(!response.ok){const httpStatus=Number.isInteger(response.status)?response.status:undefined;throw h3Failure('H3_HTTP_ERROR','H3 服务返回'+(httpStatus?' HTTP '+httpStatus:'异常 HTTP 状态')+'，请核对服务根地址、端口和 ComfyUI 服务日志。',{connected:true,phase:'response',...(httpStatus?{httpStatus}:{})});}
 try{info=await response.json();}catch(error){if(signal.aborted||['TimeoutError','AbortError'].includes(error?.name))throw h3RequestFailure(error,signal,{connected:true,phase:'response',timeoutMs});throw h3Failure('H3_RESPONSE_INVALID','H3 节点接口没有返回有效 JSON，请核对地址是否指向 ComfyUI，并检查服务日志。',{connected:true,phase:'response'});}
 if(!info||typeof info!=='object'||Array.isArray(info))throw h3Failure('H3_RESPONSE_INVALID','H3 节点接口返回的节点信息无效，请核对地址是否指向 ComfyUI。',{connected:true,phase:'response'});
 const graph=Object.values(buildGraph({image:'environment-check.png',audio:'environment-check.wav',duration:1,portrait:true,seed:0,prefix:'environment-check'}));
 const missingNodes=[...new Set(graph.map(row=>row.class_type))].filter(name=>!info[name]);
 const missingModels=[],invalidOptions=[];
 for(const row of graph)for(const [field,value]of Object.entries(row.inputs)){
  if(['unet_name','clip_name','vae_name','lora_name'].includes(field)&&!enumValues(info,row.class_type,field).includes(value))missingModels.push(value);
  if(['weight_dtype','type','device','sampler_name','scheduler','bit_depth','format','format.codec'].includes(field)&&!enumValues(info,row.class_type,field).includes(value))invalidOptions.push(row.class_type+'.'+field+'='+value);
 }
 // 分镜首尾帧检查不覆盖声音引导；必须单独确认当前形象工作流使用的输入。
 for(const field of ['positive','latent','frame_idx','audio_vae','audio'])if(!inputSpec(info,'MiniMaxH3AddGuide',field))invalidOptions.push('MiniMaxH3AddGuide.'+field);
 if(!inputSpec(info,'MiniMaxH3ImageToVideo','first_frame'))invalidOptions.push('MiniMaxH3ImageToVideo.first_frame');
 return {connected:true,ready:!missingNodes.length&&!missingModels.length&&!invalidOptions.length,missingNodes,missingModels,invalidOptions};
}

// 复用已有环境探测和文件预检，不下载权重、不触发模型推理。
async function buyerEnvironment({store,providers,media,localEnvironment,subtitleFonts,fetch:fetcher=globalThis.fetch,h3TimeoutMs=8000}){
 const p=store.data.settings.provider||{},items=[];
 const add=(id,name,status,message,guide,details={})=>items.push({id,name,status,message,guide,...details,inferenceVerified:false});
 const missing=(id,name,guide,message='尚未检查通过；可先配置该能力，或跳过后再补齐。')=>add(id,name,'missing',message,guide);
 const configured=(id,name,guide,message)=>add(id,name,'configured',message,guide);
 const workers=localEnvironment.state().services;
 const worker=(id,name,workerId,guide)=>{
  const entry=workers.find(row=>row.id===workerId);
  if(entry?.status==='on-demand')add(id,name,'ready','本机文件预检通过，使用时按需加载；尚未验证本次推理。',guide);
  else missing(id,name,guide);
 };
 const textGuide='去设置 → 模型设置 → 文本生成，填写服务地址与已有模型名称；使用本地服务时在本地环境填写 Ollama 程序路径。';
 try{
  const result=await providers.test({signal:AbortSignal.timeout(8000)},{role:'copy'}),model=result.model||p.model;
  if(!model||!result.models?.includes(model))add('text','文案服务','missing','服务可连接，但未查到当前选择的模型，请选择服务实际返回的模型名称。',textGuide);
  else add('text','文案服务','ready','服务连接与模型列表检查通过；尚未验证本次文案生成。',textGuide);
 }catch{
  let startable=false;
  // 只有文案角色本身选择本地 Ollama 时，才提示“可一键启动”。
  // 视觉或其它能力使用 Ollama 不能掩盖云端文案服务缺少密钥、地址或模型的问题。
  if(p.textProtocol==='ollama'||(!p.textProtocol&&!p.textRoles?.enabled)){
   try{const item=localEnvironment.descriptors().find(item=>item.kind==='ollama'&&item.local);if(item){localEnvironment.launchSpec(item,localEnvironment.settings());startable=true;}}catch{}
  }
  add('text','文案服务',startable?'startable':'missing',startable?'本地程序已找到，可启动服务后重新检查。':'未能连接文案服务，请检查地址、模型和本地程序路径。',textGuide);
 }
 const asrGuide='去设置 → 模型设置 → 语音识别，选择本地 Whisper 并填写 Python 解释器和已有模型目录。';
 if(p.asrProtocol==='local-whisper'){
  try{providers.localAsr().options();add('asr','文字识别','ready','本地 Whisper 解释器与模型文件预检通过；尚未验证本次识别。',asrGuide);}catch{missing('asr','文字识别',asrGuide);}
  }else if(p.asrProtocol==='compatible'&&String(p.asrBaseUrl||'').trim()&&String(p.asrModel||'').trim()){
   configured('asr','文字识别',asrGuide,'云端文字识别地址和模型已配置，尚未验证本次识别。');
  }else missing('asr','文字识别','去设置 → 模型设置 → 语音识别，填写云端服务或本地模型；云端配置需实际识别验证。',p.asrProtocol==='compatible'&&String(p.asrBaseUrl||'').trim()?'已填写文字识别服务地址，但模型名称为空；请补充服务实际返回的模型名称。':undefined);
 if(p.ttsProtocol==='indextts-local')worker('tts','配音','indextts','去设置 → 模型设置 → 配音，填写已有 IndexTTS 环境目录。');
 else if(p.ttsProtocol==='voicestudio-local'){
  const guide='去设置 → 模型设置 → 语音合成方式，检查 VoiceStudio 服务地址、模型和音色。';
  try{
   const checked=await providers.localVoiceStudio().check(p,{signal:AbortSignal.timeout(3000)});
   if(checked.ready)add('tts','配音','ready','VoiceStudio 服务已连接，已设置模型和音色。请试听实际合成效果。',guide);
   else missing('tts','配音',guide,'VoiceStudio 服务未就绪，请启动服务并核对模型和音色设置。');
  }catch{missing('tts','配音',guide,'VoiceStudio 配置无法检查，请核对本地服务地址。');}
 }
 else if(p.ttsProtocol==='comfy-tts-local'){
  const guide='去设置 → 模型设置 → 语音合成方式，检查 ComfyUI 地址、TTS 工作流 JSON 和文本节点映射。';
  const base=String(p.comfyTtsBaseUrl||'').trim(),workflow=String(p.comfyTtsWorkflow||'').trim(),mapping=p.comfyTtsNodeMap?.text;
  if(!base||!workflow||!mapping?.nodeId)missing('tts','配音',guide,'ComfyUI TTS 已选择，但服务地址、工作流或文本节点映射未填写。');
  else{
   try{
    const url=localBase(base),response=await fetcher(url+'/object_info',{method:'GET',redirect:'error',signal:AbortSignal.timeout(3000)});
    if(!response.ok)throw Error('ComfyUI 返回 HTTP '+response.status);
    const info=await response.json();
    const node=info?.[String(mapping.nodeId)];
    if(!node)missing('tts','配音',guide,'ComfyUI 可连接，但配置的 TTS 文本节点 ID 不存在；请按 API 工作流实际节点填写。');
    else add('tts','配音','ready','ComfyUI TTS 服务与工作流文件、文本节点映射已填写；尚未验证本次声音推理。',guide,{diagnostic:{code:'COMFY_TTS_PRECHECK_PASSED',nodeId:String(mapping.nodeId)}});
   }catch{missing('tts','配音',guide,'ComfyUI TTS 服务无法只读检查，请确认本机 ComfyUI 已启动。');}
  }
 }
 else if(p.ttsProtocol==='windows'){
  try{const voices=await new(require('./windows-speech.cjs').WindowsSpeech)(store,media).voices();add('tts','配音',voices?.length?'ready':'missing',voices?.length?'已查到系统语音，可在生成时选用；尚未验证本次配音。':'未查到系统语音，请在系统中安装语音包。','去设置 → 模型设置 → 配音，选择系统配音或已有本地模型。');}catch{missing('tts','配音','去设置 → 模型设置 → 配音，检查系统语音或填写本地模型目录。');}
  }else if(p.ttsProtocol==='compatible'&&String(p.ttsBaseUrl||p.baseUrl||'').trim()&&String(p.ttsModel||p.model||'').trim()){
   configured('tts','配音','去设置 → 模型设置 → 配音，配置云端服务或已有本地模型；云端配音需实际生成验证。','云端配音地址和模型已配置，尚未验证本次配音。');
  }else missing('tts','配音','去设置 → 模型设置 → 配音，配置云端服务或已有本地模型；云端配音需实际生成验证。');
 if(p.avatarProtocol==='musetalk-local')worker('avatar','数字人','musetalk','去设置 → 模型设置 → 数字人，填写已有 MuseTalk 环境目录。');
 else if(p.avatarProtocol==='comfy-h3'){
  const guide='去设置 → 模型设置 → 数字人，核对本地 H3 的 ComfyUI 地址、节点和已有权重；此模式不依赖 MuseTalk。';
  try{
   const checked=await inspectH3Environment(p,fetcher,h3TimeoutMs);
   const issues=[...checked.missingNodes.map(name=>'节点 '+name),...checked.missingModels.map(name=>'权重 '+name),...checked.invalidOptions.map(name=>'参数 '+name)];
   add('avatar','数字人',checked.ready?'ready':'missing',checked.ready?'本地 H3 音频引导工作流的节点、模型和参数预检通过；尚未验证本次推理。':'ComfyUI 可连接，但 H3 音频引导工作流仍缺少节点、权重或兼容参数：'+issues.join('；')+'。请核对本地环境。',guide,{diagnostic:{code:checked.ready?'H3_PRECHECK_PASSED':'H3_WORKFLOW_INCOMPLETE',...checked}});
  }catch(error){
   // 仅返回自建的安全诊断，避免服务异常中的路径、凭据或堆栈进入买家提示。
   const diagnostic=error?.h3Diagnostic||{code:'H3_CHECK_FAILED',phase:'check'};
   add('avatar','数字人','missing',error?.h3Diagnostic?error.message:'本地 H3 只读预检未完成，请核对 ComfyUI 节点与工作流兼容性；未启动服务或提交生成。',guide,{diagnostic});
  }
 }
  else if(p.avatarProtocol==='compatible'&&String(p.avatarUrl||'').trim()){
   configured('avatar','数字人','去设置 → 模型设置 → 独立能力服务桥，确认口型服务地址和协议；云端服务需实际生成验证。','数字人口型服务地址已配置，尚未验证本次生成。');
  }else missing('avatar','数字人','去设置 → 模型设置 → 独立能力服务桥，选择已安装的口型服务；未使用口播时可跳过。');
  try{
   const binaries=typeof media.binaries==='function'?media.binaries():{};
   await media.check();
   const autoDetected=binaries.ffmpegAutoDetected||binaries.ffprobeAutoDetected;
   add('media','FFmpeg','ready',autoDetected?'已自动发现可用的 FFmpeg 与 FFprobe；当前保存路径已失效，建议到设置更新为有效路径或留空使用自动发现。':'FFmpeg 与 FFprobe 版本检查通过。','去设置 → 常规设置 → 媒体工具，填写 FFmpeg 和 FFprobe 程序路径。',{resolvedPaths:{ffmpeg:binaries.ffmpeg,ffprobe:binaries.ffprobe,autoDetected}});
  }catch{missing('media','FFmpeg','去设置 → 常规设置 → 媒体工具，填写 FFmpeg 和 FFprobe 程序路径。');}
 try{const fonts=subtitleFonts.list();add('fonts','字幕字体',fonts.length?'ready':'missing',fonts.length?'已发现 '+fonts.length+' 项可读取字体。':'未发现可读取字体。','去设置 → 常规设置 → 字幕字体，填写已安装字体的目录。');}catch{missing('fonts','字幕字体','去设置 → 常规设置 → 字幕字体，检查本机字体目录。');}
 return {items,canCreate:items.find(item=>item.id==='text').status==='ready',checkedAt:new Date().toISOString()};
}
module.exports={buyerEnvironment};
