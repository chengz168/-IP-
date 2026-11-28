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
async function inspectH3Environment(provider,fetcher,timeoutMs){
 const base=localBase(provider.avatarUrl||'http://127.0.0.1:8188'),url=new URL(base);
 if(url.username||url.password||url.search||url.hash)throw Error('H3 地址不能包含账号或查询参数');
 // 直接只读探测，不能复用会自动启动服务的生成请求封装。
 const response=await fetcher(base+'/object_info',{method:'GET',redirect:'error',signal:AbortSignal.timeout(timeoutMs)});
 if(!response.ok)throw Error('H3 服务未通过只读检查');
 const info=await response.json();
 if(!info||typeof info!=='object'||Array.isArray(info))throw Error('H3 节点信息无效');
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
 return {ready:!missingNodes.length&&!missingModels.length&&!invalidOptions.length,missingNodes,missingModels,invalidOptions};
}

// 复用已有环境探测和文件预检，不下载权重、不触发模型推理。
async function buyerEnvironment({store,providers,media,localEnvironment,subtitleFonts,fetch:fetcher=globalThis.fetch,h3TimeoutMs=8000}){
 const p=store.data.settings.provider||{},items=[];
 const add=(id,name,status,message,guide)=>items.push({id,name,status,message,guide,inferenceVerified:false});
 const missing=(id,name,guide)=>add(id,name,'missing','尚未检查通过；可先配置该能力，或跳过后再补齐。',guide);
 const workers=localEnvironment.state().services;
 const worker=(id,name,workerId,guide)=>{
  const entry=workers.find(row=>row.id===workerId);
  if(entry?.status==='on-demand')add(id,name,'ready','本机文件预检通过，使用时按需加载；尚未验证本次推理。',guide);
  else missing(id,name,guide);
 };
 const textGuide='去设置 → 模型设置 → 文本生成，填写服务地址与已有模型名称；使用本地服务时在本地环境填写 Ollama 程序路径。';
 try{
  const result=await providers.test({signal:AbortSignal.timeout(8000)});
  if(!p.model||!result.models?.includes(p.model))add('text','文案服务','missing','服务可连接，但未查到当前选择的模型，请选择服务实际返回的模型名称。',textGuide);
  else add('text','文案服务','ready','服务连接与模型列表检查通过；尚未验证本次文案生成。',textGuide);
 }catch{
  let startable=false;
  try{const item=localEnvironment.descriptors().find(item=>item.kind==='ollama'&&item.local);if(item){localEnvironment.launchSpec(item,localEnvironment.settings());startable=true;}}catch{}
  add('text','文案服务',startable?'startable':'missing',startable?'本地程序已找到，可启动服务后重新检查。':'未能连接文案服务，请检查地址、模型和本地程序路径。',textGuide);
 }
 const asrGuide='去设置 → 模型设置 → 语音识别，选择本地 Whisper 并填写 Python 解释器和已有模型目录。';
 if(p.asrProtocol==='local-whisper'){
  try{providers.localAsr().options();add('asr','文字识别','ready','本地 Whisper 解释器与模型文件预检通过；尚未验证本次识别。',asrGuide);}catch{missing('asr','文字识别',asrGuide);}
 }else missing('asr','文字识别','去设置 → 模型设置 → 语音识别，填写云端服务或本地模型；云端配置需实际识别验证。');
 if(p.ttsProtocol==='indextts-local')worker('tts','配音','indextts','去设置 → 模型设置 → 配音，填写已有 IndexTTS 环境目录。');
 else if(p.ttsProtocol==='windows'){
  try{const voices=await new(require('./windows-speech.cjs').WindowsSpeech)(store,media).voices();add('tts','配音',voices?.length?'ready':'missing',voices?.length?'已查到系统语音，可在生成时选用；尚未验证本次配音。':'未查到系统语音，请在系统中安装语音包。','去设置 → 模型设置 → 配音，选择系统配音或已有本地模型。');}catch{missing('tts','配音','去设置 → 模型设置 → 配音，检查系统语音或填写本地模型目录。');}
 }else missing('tts','配音','去设置 → 模型设置 → 配音，配置云端服务或已有本地模型；云端配音需实际生成验证。');
 if(p.avatarProtocol==='musetalk-local')worker('avatar','数字人','musetalk','去设置 → 模型设置 → 数字人，填写已有 MuseTalk 环境目录。');
 else if(p.avatarProtocol==='comfy-h3'){
  const guide='去设置 → 模型设置 → 数字人，核对本地 H3 的 ComfyUI 地址、节点和已有权重；此模式不依赖 MuseTalk。';
  try{
   const checked=await inspectH3Environment(p,fetcher,h3TimeoutMs);
   add('avatar','数字人',checked.ready?'ready':'missing',checked.ready?'本地 H3 音频引导工作流的节点、模型和参数预检通过；尚未验证本次推理。':'ComfyUI 可连接，但 H3 音频引导工作流仍缺少节点、权重或兼容参数；请核对本地环境。',guide);
  }catch{add('avatar','数字人','missing','未能检查本地 H3，请核对 ComfyUI 地址与服务状态；本次检查不会启动服务或提交生成。',guide);}
 }
 else missing('avatar','数字人','去设置 → 模型设置 → 数字人，选择已安装的口型服务；未使用口播时可跳过。');
 try{await media.check();add('media','FFmpeg','ready','FFmpeg 与 FFprobe 版本检查通过。','去设置 → 常规设置 → 媒体工具，填写 FFmpeg 和 FFprobe 程序路径。');}catch{missing('media','FFmpeg','去设置 → 常规设置 → 媒体工具，填写 FFmpeg 和 FFprobe 程序路径。');}
 try{const fonts=subtitleFonts.list();add('fonts','字幕字体',fonts.length?'ready':'missing',fonts.length?'已发现 '+fonts.length+' 项可读取字体。':'未发现可读取字体。','去设置 → 常规设置 → 字幕字体，填写已安装字体的目录。');}catch{missing('fonts','字幕字体','去设置 → 常规设置 → 字幕字体，检查本机字体目录。');}
 return {items,canCreate:items.find(item=>item.id==='text').status==='ready',checkedAt:new Date().toISOString()};
}
module.exports={buyerEnvironment};
