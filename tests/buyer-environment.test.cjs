const {test}=require('node:test');
const assert=require('node:assert/strict');
const {buyerEnvironment}=require('../server/buyer-environment.cjs');
const {buyerErrorMessage}=require('../server/buyer-errors.cjs');
function fixture(){
 return {store:{data:{settings:{provider:{model:'已有模型',asrProtocol:'local-whisper',ttsProtocol:'indextts-local',avatarProtocol:'musetalk-local'}}}},providers:{test:async()=>({models:['已有模型']}),localAsr:()=>({options:()=>({})})},media:{check:async()=>({})},localEnvironment:{state:()=>({services:[{id:'indextts',status:'on-demand'},{id:'musetalk',status:'on-demand'}]}),descriptors:()=>[],settings:()=>({}),launchSpec:()=>{throw Error('未找到程序');}},subtitleFonts:{list:()=>['字体夹具']}};
}
test('向导逐项复用现有预检，六项状态完整但不冒充实际推理',async()=>{
 const input=fixture(),report=await buyerEnvironment(input);assert.deepEqual(report.items.map(x=>x.id),['text','asr','tts','avatar','media','fonts']);assert(report.items.every(x=>x.status==='ready'&&x.inferenceVerified===false));assert.equal(report.canCreate,true);assert(Number.isFinite(Date.parse(report.checkedAt)));assert.match(report.items.find(x=>x.id==='fonts').guide,/常规设置/);
});
test('仅文案服务就绪可开始，缺失可选能力保留各自指引',async()=>{
 const input=fixture();Object.assign(input.store.data.settings.provider,{asrProtocol:'compatible',ttsProtocol:'compatible',avatarProtocol:'compatible'});input.media.check=async()=>{throw Error('媒体缺失');};input.subtitleFonts.list=()=>[];
 const report=await buyerEnvironment(input);assert.equal(report.canCreate,true);assert(report.items.filter(x=>x.id!=='text').every(x=>x.status==='missing'&&x.guide.length));
});
test('可连接但未安装当前模型不能当作文案就绪',async()=>{
 const input=fixture();input.providers.test=async()=>({models:['其他模型']});const report=await buyerEnvironment(input);assert.equal(report.canCreate,false);assert.equal(report.items[0].status,'missing');assert.match(report.items[0].message,/未查到/);
});
test('分阶段文案链启用时按文案创作角色的服务和模型判断环境就绪',async()=>{
 const input=fixture(),provider=input.store.data.settings.provider,calls=[];
 Object.assign(provider,{textRoles:{enabled:true,copy:{protocol:'compatible',baseUrl:'https://copy.example.invalid/v1',model:'copy-model'}}});
 input.providers.test=async(_context,options)=>{calls.push(options);return {models:['copy-model'],model:'copy-model'};};
 const report=await buyerEnvironment(input);
 assert.deepEqual(calls,[{role:'copy'}]);assert.equal(report.items[0].status,'ready');assert.equal(report.canCreate,true);
});
test('连接失败只在已有本地启动配置通过时标可启动，不伪造就绪',async()=>{
 const input=fixture();input.providers.test=async()=>{throw Error('连接失败');};input.localEnvironment.descriptors=()=>[{kind:'ollama',local:true}];input.localEnvironment.launchSpec=()=>({});let report=await buyerEnvironment(input);assert.equal(report.items[0].status,'startable');assert.equal(report.canCreate,false);input.localEnvironment.launchSpec=()=>{throw Error('配置缺失');};report=await buyerEnvironment(input);assert.equal(report.items[0].status,'missing');
});
test('单项ASR或字体文件预检失败不阻止其他能力出结果',async()=>{
 const input=fixture();input.providers.localAsr=()=>({options:()=>{throw Error('模型不存在');}});input.subtitleFonts.list=()=>{throw Error('字体目录不可读');};const report=await buyerEnvironment(input);assert.equal(report.items[1].status,'missing');assert.equal(report.items[5].status,'missing');assert.equal(report.canCreate,true);
});
test('已配置但未实测的云端能力标记为待验证，不冒充缺失或就绪',async()=>{
 const input=fixture();
 Object.assign(input.store.data.settings.provider,{asrProtocol:'compatible',asrBaseUrl:'https://asr.example.invalid/v1',asrModel:'asr-model',ttsProtocol:'compatible',ttsBaseUrl:'https://tts.example.invalid/v1',ttsModel:'tts-model',avatarProtocol:'compatible',avatarUrl:'https://avatar.example.invalid/submit'});
 const report=await buyerEnvironment(input);
 for(const id of ['asr','tts','avatar']){const item=report.items.find(row=>row.id===id);assert.equal(item.status,'configured');assert.match(item.message,/已配置|已填写/);}
});
test('向导按已选 VoiceStudio 的只读检查呈现配音状态',async()=>{
 const input=fixture(),provider=input.store.data.settings.provider;
 Object.assign(provider,{ttsProtocol:'voicestudio-local',voiceStudioBaseUrl:'http://127.0.0.1:3900',voiceStudioModel:'omnivoice',voiceStudioVoice:'voice-c'});
 let result={ready:true};
 input.providers.localVoiceStudio=()=>({check:async(config,ctx)=>{
  assert.equal(config,provider);assert(ctx.signal instanceof AbortSignal);return result;
 }});
 const item=async()=>(await buyerEnvironment(input)).items.find(row=>row.id==='tts');
 const ready=await item();
 assert.equal(ready.status,'ready');assert.equal(ready.inferenceVerified,false);
 result={status:'unavailable',ready:false,issues:['内部日志可能含私有信息']};
 const missing=await item();
 assert.equal(missing.status,'missing');assert.match(missing.guide,/VoiceStudio/);
 assert.doesNotMatch(missing.message,/内部日志/);
});
test('媒体工具配置路径失效但可自动发现时保留可用状态并给出修复提示',async()=>{
 const input=fixture();
 input.media.binaries=()=>({ffmpeg:'D:/MiniMax Design/current/resources/ffmpeg/ffmpeg.exe',ffprobe:'D:/MiniMax Design/current/resources/ffmpeg/ffprobe.exe',ffmpegAutoDetected:true,ffprobeAutoDetected:true});
 input.media.check=async()=>({ffmpeg:'ffmpeg',ffprobe:'ffprobe'});
 const item=(await buyerEnvironment(input)).items.find(row=>row.id==='media');
 assert.equal(item.status,'ready');assert.match(item.message,/自动发现/);assert.equal(item.resolvedPaths.autoDetected,true);
});
function h3Fixture(){
 const input=fixture();Object.assign(input.store.data.settings.provider,{avatarProtocol:'comfy-h3',avatarUrl:'http://127.0.0.1:8188'});
 const nodes=['UNETLoader','CLIPLoader','VAELoader','LoraLoaderModelOnly','MiniMaxH3ImageToVideo','MiniMaxH3SigmaShift','RandomNoise','KSamplerSelect','BasicScheduler','BasicGuider','SamplerCustomAdvanced','VAEDecode','VAEDecodeAudio','CreateVideo','SaveVideo','LoadImage','LoadAudio','MiniMaxH3AddGuide'];
 const info=Object.fromEntries(nodes.map(name=>[name,{input:{required:{}}}]));
 const set=(name,field,values)=>{info[name].input.required[field]=[values];};
 set('UNETLoader','unet_name',['minimax_h3_fl2va_pruned_int8_convrot.safetensors']);set('UNETLoader','weight_dtype',['default']);
 set('CLIPLoader','clip_name',['qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors']);set('CLIPLoader','type',['minimax']);set('CLIPLoader','device',['default']);
 set('VAELoader','vae_name',['minimax_h3_video_vae_int8_convrot.safetensors','minimax_h3_audio_vae_fp32.safetensors']);
 set('LoraLoaderModelOnly','lora_name',['minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors']);
 set('KSamplerSelect','sampler_name',['res_multistep']);set('BasicScheduler','scheduler',['simple']);set('CreateVideo','bit_depth',[8,10]);set('SaveVideo','format',['auto']);set('SaveVideo','format.codec',['auto']);
 info.MiniMaxH3ImageToVideo.input.required.first_frame=['IMAGE'];
 for(const field of ['positive','latent','frame_idx','audio_vae','audio'])info.MiniMaxH3AddGuide.input.required[field]=['INPUT'];
 const requests=[];
 input.fetch=async(url,options)=>{requests.push({url,options});return {ok:true,json:async()=>info};};
 // 环境检查不能通过生成封装或环境管理器启动服务。
 input.providers.comfyH3=()=>{throw Error('禁止构建生成服务');};
 input.localEnvironment.ensureComfy=()=>{throw Error('禁止启动服务');};
 return {input,info,requests};
}

test('H3 形象模式按实际音频引导节点与权重预检，不再要求 MuseTalk',async()=>{
 const {input,requests}=h3Fixture(),before=structuredClone(input.store.data),report=await buyerEnvironment(input),avatar=report.items.find(row=>row.id==='avatar');
 assert.equal(avatar.status,'ready');assert.equal(avatar.inferenceVerified,false);assert.match(avatar.message,/音频引导/);assert.match(avatar.guide,/不依赖 MuseTalk/);
 assert.equal(avatar.diagnostic.code,'H3_PRECHECK_PASSED');assert.equal(avatar.diagnostic.connected,true);assert.deepEqual(avatar.diagnostic.missingNodes,[]);
 assert.equal(requests.length,1);assert.equal(requests[0].url,'http://127.0.0.1:8188/object_info');assert.equal(requests[0].options.method,'GET');assert.equal(requests[0].options.redirect,'error');assert(requests[0].options.signal instanceof AbortSignal);assert.equal(requests[0].options.body,undefined);assert.deepEqual(input.store.data,before);
});

test('Comfy 和分镜节点可用不能掩盖缺失的声音引导节点或输入',async()=>{
 for(const mutate of [info=>delete info.MiniMaxH3AddGuide,info=>delete info.LoadAudio,info=>delete info.MiniMaxH3AddGuide.input.required.audio_vae,info=>delete info.MiniMaxH3ImageToVideo.input.required.first_frame]){
  const {input,info}=h3Fixture();mutate(info);const report=await buyerEnvironment(input),avatar=report.items.find(row=>row.id==='avatar');assert.equal(avatar.status,'missing');assert.equal(avatar.inferenceVerified,false);assert.match(avatar.message,/音频引导工作流仍缺少/);assert.equal(avatar.diagnostic.code,'H3_WORKFLOW_INCOMPLETE');assert.equal(avatar.diagnostic.ready,false);assert(avatar.diagnostic.missingNodes.length||avatar.diagnostic.invalidOptions.length);assert.equal(report.items.find(row=>row.id==='media').status,'ready');
 }
});

test('H3 缺音频 VAE、固定权重或采样参数时不标就绪',async()=>{
 for(const mutate of [info=>info.VAELoader.input.required.vae_name=[['minimax_h3_video_vae_int8_convrot.safetensors']],info=>info.UNETLoader.input.required.unet_name=[['其他模型']],info=>info.KSamplerSelect.input.required.sampler_name=[['euler']],info=>info.CLIPLoader.input.required.type=[['wan']],info=>info.CreateVideo.input.required.bit_depth=[[10]]]){
  const {input,info}=h3Fixture();mutate(info);assert.equal((await buyerEnvironment(input)).items.find(row=>row.id==='avatar').status,'missing');
 }
});

test('H3 预检兼容 Comfy 新版 format 的嵌套编码枚举',async()=>{
 const {input,info}=h3Fixture();delete info.SaveVideo.input.required['format.codec'];info.SaveVideo.input.required.format=['COMFY_DYNAMICCOMBO_V3',{options:[{key:'auto',inputs:{required:{codec:[['auto','h264']]}}}]}];
 assert.equal((await buyerEnvironment(input)).items.find(row=>row.id==='avatar').status,'ready');
 info.SaveVideo.input.required.format[1].options[0].inputs.required.codec=[['h264']];assert.equal((await buyerEnvironment(input)).items.find(row=>row.id==='avatar').status,'missing');
});

test('H3 HTTP错误、超时或无效节点响应不影响其余检查',async()=>{
 for(const fetcher of [async()=>({ok:false}),async()=>{throw new DOMException('超时','TimeoutError');},async()=>({ok:true,json:async()=>null}),async()=>({ok:true,json:async()=>{throw new SyntaxError('无效JSON');}})]){
  const {input}=h3Fixture();input.fetch=fetcher;const report=await buyerEnvironment(input);assert.equal(report.items.find(row=>row.id==='avatar').status,'missing');assert.equal(report.items.find(row=>row.id==='fonts').status,'ready');assert.equal(report.canCreate,true);
 }
});

test('H3 失败保留具体安全诊断和可执行提示，不泄漏服务异常内容',async()=>{
 const connection=Object.assign(new TypeError('私有异常 C:\\private\\model.bin?token=secret'),{cause:{code:'ECONNREFUSED'}});
 const cases=[
  {fetch:async()=>({ok:false,status:503}),code:'H3_HTTP_ERROR',connected:true,message:/HTTP 503/,httpStatus:503},
  {fetch:async()=>{throw new DOMException('私有超时内容','TimeoutError');},code:'H3_CHECK_TIMEOUT',connected:false,message:/超时/},
  {fetch:async()=>{throw connection;},code:'H3_CONNECTION_FAILED',connected:false,message:/连接被拒绝/,reason:'ECONNREFUSED'},
  {fetch:async()=>({ok:true,json:async()=>{throw new SyntaxError('私有响应 token=secret');}}),code:'H3_RESPONSE_INVALID',connected:true,message:/有效 JSON/},
  {fetch:async()=>({ok:true,json:async()=>{throw new DOMException('私有读取超时','TimeoutError');}}),code:'H3_CHECK_TIMEOUT',connected:true,message:/超时/}
 ];
 for(const row of cases){const {input}=h3Fixture();input.fetch=row.fetch;const avatar=(await buyerEnvironment(input)).items.find(item=>item.id==='avatar');assert.equal(avatar.status,'missing');assert.equal(avatar.inferenceVerified,false);assert.equal(avatar.diagnostic.code,row.code);assert.equal(avatar.diagnostic.connected,row.connected);assert.match(avatar.message,row.message);assert.equal(avatar.diagnostic.httpStatus,row.httpStatus);assert.equal(avatar.diagnostic.reason,row.reason);assert(!/private|secret|token=|私有/.test(JSON.stringify(avatar)));}
});

test('H3 请求超时信号可中断读取且不会重试',async()=>{
 const {input}=h3Fixture();input.h3TimeoutMs=5;let calls=0;
 input.fetch=async(url,{signal})=>{calls++;await new Promise((resolve,reject)=>{const timer=setTimeout(resolve,1000);signal.addEventListener('abort',()=>{clearTimeout(timer);reject(signal.reason);},{once:true});});throw Error('不应等到此处');};
 assert.equal((await buyerEnvironment(input)).items.find(row=>row.id==='avatar').status,'missing');assert.equal(calls,1);
});

test('H3 错误地址在发出请求前拒绝，其他模式不请求 Comfy',async()=>{
 for(const address of ['https://127.0.0.1:8188','http://example.com:8188','http://user:password@127.0.0.1:8188','http://127.0.0.1:8188?token=private']){
  const {input,requests}=h3Fixture();input.store.data.settings.provider.avatarUrl=address;const avatar=(await buyerEnvironment(input)).items.find(row=>row.id==='avatar');assert.equal(avatar.status,'missing');assert.equal(avatar.diagnostic.code,'H3_ADDRESS_INVALID');assert.equal(avatar.diagnostic.connected,false);assert(!/password|token=private/.test(JSON.stringify(avatar)));assert.equal(requests.length,0);
 }
 const {input,requests}=h3Fixture();input.store.data.settings.provider.avatarProtocol='musetalk-local';assert.equal((await buyerEnvironment(input)).items.find(row=>row.id==='avatar').status,'ready');assert.equal(requests.length,0);
});

test('买家错误保留中文可执行提示，过滤路径堆栈和纯技术异常',()=>{
 assert.equal(buyerErrorMessage(new Error('软件未激活，请先输入激活码')),'软件未激活，请先输入激活码');
 for(const value of [undefined,'ENOENT','读取失败 C:\\私有目录\\model.bin','读取失败 \\\\server\\secret','失败\n    at private (main.cjs:23:1)','失败 Traceback:']){const message=buyerErrorMessage(value);assert.match(message,/请检查/);assert(!/C:|server|Traceback|ENOENT|main.cjs/.test(message));}
 assert.equal(buyerErrorMessage('第一行\n请重试'),'第一行 请重试');
});
