const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {setTimeout:sleep}=require('node:timers/promises');
const {runProcess}=require('./media.cjs');
const {validateVideoControls}=require('./story-contract.cjs');
const {dialoguePrompt,assertDialogueProtocol,nativeShotDialogue}=require('./story-dialogue.cjs');
const {projectVoiceReference,buildAudioReferencePlan,audioReferenceProjection,audioReferenceHash}=require('./story-audio-reference.cjs');
const {StoryAudioReferenceRuntime,sourceError}=require('./story-audio-reference-runtime.cjs');
const {ComfyH3,localBase,graphSignature}=require('./comfy-h3.cjs');
const {inspectH3VisualQuality}=require('./h3-quality.cjs');
const {modelRoute}=require('./model-call-evidence.cjs');
const {stageRecords,assertPromptExpertTransition}=require('./prompt-expert-bridge.cjs');
const {preflightPromptExpert}=require('./prompt-expert-runtime.cjs');
const {reviewPromptExpert}=require('./prompt-expert.cjs');
const {textRolesSnapshot}=require('./text-role-review.cjs');
const {isDeepStrictEqual}=require('node:util');
const {WORKFLOWS}=require('./comfy-workflow-registry.cjs');
const node=(class_type,inputs)=>({class_type,inputs});
const DEFAULT_CHECKPOINT='sd_xl_base_1.0.safetensors';
const DEFAULT_H3='minimax_h3_fl2va_pruned_int8_convrot.safetensors';
const DEFAULT_REFERENCE_H3='minimax_h3_ref2va_pruned_int8_convrot.safetensors';
const REFERENCE_H3_LORA='minimax_h3_ref2v_turbo_4step_v0.1_comfyui_bf16.safetensors';
const Z_IMAGE_DEFAULTS={storyImageZUnet:'z_image_turbo_bf16.safetensors',storyImageZClip:'qwen_3_4b.safetensors',storyImageZVae:'ae.safetensors'};
const PROMPT_COMPILER_VERSION=10;
// 根据实际编译出的图确定工作流身份；这里不把“节点存在”冒充成“任务成功”。
function workflowReceipt(remote){
 const workflowId=remote.mediaKind==='image'
  ?(remote.architecture==='z-image-turbo'?'zimage-image':'sdxl-image')
  :(remote.engine==='wan22-ti2v-5b'?'wan22-image-video':remote.referenceMode==='assets'?'h3-reference-video':'h3-avatar');
 const definition=WORKFLOWS[workflowId];
 const graphNodes=[...new Set(Object.values(remote.graph||{}).map(item=>item?.class_type).filter(Boolean))].sort();
 const graphModels=[...new Set(Object.values(remote.graph||{}).flatMap(item=>{
  const inputs=item?.inputs||{};return Object.entries(inputs).filter(([key])=>/model|ckpt|unet|clip|vae|lora/i.test(key)&&typeof inputs[key]==='string').map(([,value])=>value);
 }))].sort();
 return {id:workflowId,version:definition?.version||1,label:definition?.label||workflowId,
  selectionReason:`根据媒体类型 ${remote.mediaKind||'unknown'}、参考方式 ${remote.referenceMode||'unknown'} 和实际模型路由选择`,
  graphNodes,graphModels,phase:'compiled'};
}
// 绑定描述与提示词都可能包含外观约束，不能用二选一回退丢掉其中一份。
function referenceRequirements(ref){return [...new Set([ref.description,ref.prompt].filter(value=>typeof value==='string'&&value.trim()).map(value=>value.trim()))].join('; ');}
function imageArchitecture(config={}){const value=config.storyImageArchitecture||'sdxl';if(!['sdxl','z-image-turbo'].includes(value))throw Error('图片架构尚未接入，请选择SDXL或Z-Image Turbo');return value;}
function imageWeights(config={}){const architecture=imageArchitecture(config);return architecture==='sdxl'?{architecture,model:config.storyImageModel||DEFAULT_CHECKPOINT}:{architecture,model:config.storyImageZUnet||Z_IMAGE_DEFAULTS.storyImageZUnet,clip:config.storyImageZClip||Z_IMAGE_DEFAULTS.storyImageZClip,vae:config.storyImageZVae||Z_IMAGE_DEFAULTS.storyImageZVae};}
const hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function canvas(aspect='9:16',video=false){const values=video?{'9:16':[576,1024],'16:9':[1024,576],'1:1':[768,768],'4:3':[1024,768],'3:4':[768,1024]}:{'9:16':[768,1344],'16:9':[1344,768],'1:1':[1024,1024],'4:3':[1024,768],'3:4':[768,1024]};if(!values[aspect])throw Error('画幅仅支持9:16、16:9、1:1、4:3、3:4');return values[aspect];}
function imageReferenceSettings(config={}){
 const fit=config.storyImageReferenceFit??'contain',rawDenoise=config.storyImageDenoise??0.68,denoise=typeof rawDenoise==='number'?rawDenoise:NaN,language=config.storyImagePromptLanguage??'original';
 if(!['contain','cover','blur'].includes(fit)||!Number.isFinite(denoise)||denoise<0.1||denoise>1||!['original','english'].includes(language))throw Error('SDXL参考图设置无效，请检查画幅、重绘强度与指令语言');
 return {fit,denoise,language};
}
// 只冻结图片执行所需的白名单；配置模型是计划目标，不是远程执行证明。
function freezeImageValue(value){if(value&&typeof value==='object'){for(const item of Object.values(value))freezeImageValue(item);Object.freeze(value);}return value;}
function createImageGenerationPlan(config={}){
 const protocol=config.storyImageProtocol||'comfy';if(!['comfy','compatible'].includes(protocol))throw Error('未知非口播图片协议');
 const weights=protocol==='comfy'?imageWeights(config):null,architecture=weights?.architecture||'',model=weights?.model||config.storyImageModel||'';
 if(typeof model!=='string'||weights&&Object.values(weights).some(value=>typeof value!=='string'))throw Error('图片模型配方需使用有效的模型名称');
 const configuredBase=config.storyImageBaseUrl||(protocol==='comfy'?'http://127.0.0.1:8188':'');let baseUrl='';
 if(configuredBase){let url;try{url=new URL(configuredBase);}catch{throw Error('图片服务地址无效，请使用标准HTTP或HTTPS服务地址');}if(url.username||url.password||url.search||url.hash)throw Error('图片服务地址不能包含认证信息、查询参数或片段，请使用标准服务地址和独立密钥设置');baseUrl=protocol==='comfy'?localBase(configuredBase):absoluteUrl(configuredBase);}
 const missing=[...(!model?['model']:[]),...(!baseUrl?['baseUrl']:[])],value={version:'story-image-plan-v1',state:missing.length?'unconfigured':'configured',missing,protocol,architecture,model,baseUrl,weights,referenceSettings:architecture==='sdxl'?imageReferenceSettings(config):null};
 return freezeImageValue({...value,configHash:graphSignature(value)});
}
function imageConfigFromPlan(plan){return freezeImageValue({storyImageProtocol:plan.protocol,storyImageBaseUrl:plan.baseUrl,storyImageArchitecture:plan.architecture,storyImageModel:plan.model,...(plan.architecture==='z-image-turbo'?{storyImageZUnet:plan.weights.model,storyImageZClip:plan.weights.clip,storyImageZVae:plan.weights.vae}:{}),...(plan.referenceSettings?{storyImageReferenceFit:plan.referenceSettings.fit,storyImageDenoise:plan.referenceSettings.denoise,storyImagePromptLanguage:plan.referenceSettings.language}:{})});}
function createVideoGenerationPlan(config={},referenceMode='first-frame'){
 const protocol=config.storyVideoProtocol||'comfy-h3';
 if(!['comfy-h3','comfy-wan22','bridge'].includes(protocol))throw Error('未知非口播视频协议');
 const configuredBase=config.storyVideoBaseUrl;
 const baseUrl=protocol==='bridge'?(configuredBase?absoluteUrl(configuredBase):''):localBase(configuredBase||'http://127.0.0.1:8188');
 let weights=null,model;
 if(protocol==='comfy-wan22'){
  const {WAN_DEFAULTS}=require('./story-wan.cjs');
  weights={model:config.storyWanModel||WAN_DEFAULTS.storyWanModel,clip:config.storyWanClip||WAN_DEFAULTS.storyWanClip,vae:config.storyWanVae||WAN_DEFAULTS.storyWanVae};
  model=weights.model;
 }else if(protocol==='comfy-h3'){
  model=referenceMode==='assets'?(config.storyReferenceVideoModel||DEFAULT_REFERENCE_H3):(config.storyVideoModel||DEFAULT_H3);
 }else{
  model=config.storyVideoModel||'';
 }
 return {protocol,model,configHash:graphSignature({version:1,protocol,referenceMode,baseUrl,model,weights})};
}
function imageModelExecution(input,plan,submittedModel,requestHash,extra={}){
 if(submittedModel!==plan.model)throw Object.assign(Error('实际图片请求模型与冻结计划不一致，未提交生成'),{stopBatch:true});
 return {version:'story-image-model-execution-v1',protocol:plan.protocol,...modelRoute({protocol:plan.protocol,baseUrl:plan.baseUrl}),architecture:plan.architecture,plannedModel:plan.model,requestedModel:submittedModel,submittedModel,planHash:plan.configHash,compilationHash:input.promptCompilation?.inputHash||'',requestHash,phase:'submitting',...extra};
}
function referenceImageFilter(sourceWidth,sourceHeight,width,height,fit='contain'){
 if(![sourceWidth,sourceHeight,width,height].every(Number.isFinite)||Math.min(sourceWidth,sourceHeight,width,height)<=0)throw Error('参考图片或目标画幅尺寸无效');
 if(!['contain','cover','blur'].includes(fit))throw Error('参考图片画幅策略无效');
 if(fit==='cover')return `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height}:(in_w-out_w)/2:(in_h-out_h)/2,setsar=1`;
 if(fit==='blur')return `split[background][foreground];[background]scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},gblur=sigma=32[blurred];[foreground]scale=${width}:${height}:force_original_aspect_ratio=decrease[fitted];[blurred][fitted]overlay=(W-w)/2:(H-h)/2,setsar=1`;
 return `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1`;
}
// 单镜执行时只消费已解析的镜头要求；没有作用域的旧输入继续回退到全局要求。
function executionStoryInstructions(input={}){
 const candidates=[
  input.executionStoryInstructions,
  input.videoExecutionScope?.effectiveInstructions,
  input.shotScope?.effectiveInstructions,
  input.promptCompilation?.effectiveSource?.storyInstructions
 ];
 for(const value of candidates){
  if(value===undefined)continue;
  if(typeof value!=='string'||value.length>5000)throw Error('镜头执行补充要求格式无效或过长');
  return value;
 }
 return input.storyInstructions;
}
function validPrompt(input){const storyInstructions=executionStoryInstructions(input);if(typeof input?.prompt!=='string'||!input.prompt.trim())throw Error('请填写画面或视频提示词');if(input.storyInstructions!==undefined&&(typeof input.storyInstructions!=='string'||input.storyInstructions.length>5000))throw Error('全局补充要求格式无效或过长');if(input.prompt.length>32000||String(input.instruction||'').length>16000)throw Error('生成要求过长，请缩短后重试');canvas(input.aspect);const parts=[input.prompt.trim(),require('./product-prompt.cjs').productMotionTiming(input),input.style?`Visual style: ${input.style}`:'',storyInstructions?`Global story requirements: ${storyInstructions}`:''];const instruction=String(input.instruction||'').trim();const normalized=value=>String(value||'').replace(/\s+/gu,' ').trim();if(instruction&&!normalized(parts.join('\n')).includes(normalized(instruction)))parts.push(`Additional requirements: ${instruction}`);const dialogue=dialoguePrompt(input.nativeDialogue,input.audioReferencePlan);if(dialogue)parts.push(dialogue);return parts.filter(Boolean).join('\n');}
function validDuration(value){if(!Number.isFinite(value)||value<4||value>15)throw Error('当前非口播H3单镜头支持4至15秒，请调整镜头时长');return value;}
function videoDuration(input){if(!input?.productIntroduction)return {planned:validDuration(input.duration),generated:input.duration};const duration=input.duration;if(!Number.isFinite(duration)||duration<=0||duration>15)throw Error('产品介绍单镜头须大于0且不超过15秒，请拆分较长镜头');return {planned:duration,generated:Math.max(4,duration)};}
function imageGraph({prompt,negativePrompt='',checkpoint=DEFAULT_CHECKPOINT,image,aspect='9:16',seed=42,prefix='superip-story',denoise=0.68}){const [width,height]=canvas(aspect);if(!Number.isFinite(denoise)||denoise<0.1||denoise>1)throw Error('SDXL重绘强度需为0.1至1');if(typeof negativePrompt!=='string')throw Error('图片局部负向提示词需为字符串');const graph={
 '1':node('CheckpointLoaderSimple',{ckpt_name:checkpoint}),
 '2':node('CLIPTextEncode',{text:prompt,clip:['1',1]}),
 '3':node('CLIPTextEncode',{text:'watermark, logo, subtitles, distorted anatomy, duplicate subject, low quality, collage, split screen, tiled layout, grid, multiple panels, frame border',clip:['1',1]}),
 '4':node('EmptyLatentImage',{width,height,batch_size:1}),
 '5':node('KSampler',{seed,steps:24,cfg:7,sampler_name:'dpmpp_2m',scheduler:'karras',denoise:image?denoise:1,model:['1',0],positive:['2',0],negative:['3',0],latent_image:image?['8',0]:['4',0]}),
 '6':node('VAEDecode',{samples:['5',0],vae:['1',2]}),
 '7':node('SaveImage',{images:['6',0],filename_prefix:prefix})};
 if(negativePrompt.trim())graph['3'].inputs.text+=', '+negativePrompt.trim();
 if(image){graph['9']=node('LoadImage',{image});graph['8']=node('VAEEncode',{pixels:['9',0],vae:['1',2]});}return graph;
}
function zImageGraph({prompt,model=Z_IMAGE_DEFAULTS.storyImageZUnet,clip=Z_IMAGE_DEFAULTS.storyImageZClip,vae=Z_IMAGE_DEFAULTS.storyImageZVae,aspect='9:16',seed=42,prefix='superip-story',image}){
 if(image)throw Error('当前Z-Image本地工作流仅支持纯文生图，不支持参考图，不能忽略参考后提交');
 const [width,height]=canvas(aspect);return {
  '1':node('UNETLoader',{unet_name:model,weight_dtype:'default'}),
  '2':node('CLIPLoader',{clip_name:clip,type:'lumina2',device:'default'}),
  '3':node('VAELoader',{vae_name:vae}),
  '4':node('CLIPTextEncode',{text:prompt,clip:['2',0]}),
  '5':node('CLIPTextEncode',{text:'',clip:['2',0]}),
  '6':node('EmptySD3LatentImage',{width,height,batch_size:1}),
  '8':node('ModelSamplingAuraFlow',{model:['1',0],shift:3,sampling:'flow'}),
  '9':node('KSampler',{seed,steps:8,cfg:1,sampler_name:'res_multistep',scheduler:'simple',denoise:1,model:['8',0],positive:['4',0],negative:['5',0],latent_image:['6',0]}),
  '10':node('VAEDecode',{samples:['9',0],vae:['3',0]}),
  '7':node('SaveImage',{images:['10',0],filename_prefix:prefix})
 };
}
function inspectImageModels(info,config={}){
 const weights=imageWeights(config),z=weights.architecture==='z-image-turbo';
 const referenceSettings=z?null:imageReferenceSettings(config);
 const requiredNodes=z?['UNETLoader','CLIPLoader','VAELoader','ModelSamplingAuraFlow','CLIPTextEncode','EmptySD3LatentImage','KSampler','VAEDecode','SaveImage']:['CheckpointLoaderSimple','KSampler','CLIPTextEncode','EmptyLatentImage','VAEDecode','VAEEncode','LoadImage','SaveImage'];
 const models=modelNames(info,z?'UNETLoader':'CheckpointLoaderSimple',z?'unet_name':'ckpt_name');
 const requiredWeights=z?[['UNETLoader','unet_name',weights.model],['CLIPLoader','clip_name',weights.clip],['VAELoader','vae_name',weights.vae]]:[['CheckpointLoaderSimple','ckpt_name',weights.model]];
 const missingNodes=requiredNodes.filter(name=>!info[name]),missingModels=requiredWeights.filter(([loader,field,name])=>!modelNames(info,loader,field).includes(name)).map(row=>row[2]);
 const invalidOptions=[];if(z){for(const [loader,field,value]of [['CLIPLoader','type','lumina2'],['KSampler','sampler_name','res_multistep'],['KSampler','scheduler','simple']])if(!modelNames(info,loader,field).includes(value))invalidOptions.push(loader+'.'+field+'='+value);}
 return {architecture:weights.architecture,selected:weights.model,weights,models,available:{checkpoints:modelNames(info,'CheckpointLoaderSimple','ckpt_name'),unets:modelNames(info,'UNETLoader','unet_name'),textEncoders:modelNames(info,'CLIPLoader','clip_name'),vaes:modelNames(info,'VAELoader','vae_name')},ready:!missingNodes.length&&!missingModels.length&&!invalidOptions.length,missingNodes,missingModels,invalidOptions,referenceMode:z?'text-only':'single-primary-img2img',supportsReferences:!z,...(referenceSettings?{referenceSettings}:{}),generationVerified:false};
}
function h3FrameLength(input){return Math.ceil((Math.ceil(videoDuration(input).generated*24)-5)/17)*17+5;}
function h3Prompt(input){const description=validPrompt(input),duration=input.lastFrame?(h3FrameLength(input)-1)/24:videoDuration(input).generated,product=input.productIntroduction?' Preserve the exact visible product shape, material, colors, markings and quantity from the reference. Animate only the explicitly requested action; do not invent product capabilities, performance tests or new accessories. Do not add written labels, logos, icons, captions, speech or voiceover; original icons and confirmed text will be composited separately.':'';const soundscape=input.nativeDialogue?'Follow the frozen dialogue policy in the multimodal description. Environmental and physical sounds must not replace, alter or add to the frozen speech; translated ambience-only defaults cannot override it.':'Follow the physical action and environmental sound requirements specified above. If no sound is specified, use low natural ambience consistent with the depicted environment, without spoken dialogue.';const alignment=input.lastFrame?`How the reference pictures align with the target video — Picture 1 (from Shot 1) aligns with the 0.00-second mark of the target video; Picture 2 (from Shot 1) aligns with the ${duration.toFixed(2)}-second mark of the target video.`:'For the target video, at 0.00 seconds into the target video, <Picture 1> (from [Shot 1]) is fully referenced.';return `${alignment}\n\nintegrated_multimodal_description: [Shot 1] Begin with the subject appearance, placement, lighting and composition shown in <Picture 1>. Develop one continuous shot over ${duration.toFixed(2)} seconds, ending at ${duration.toFixed(2)} seconds. Follow the following specific scene, action and camera requirements without adding unrelated characters or inventing dialogue.${input.lastFrame?' Move continuously toward the exact subject shape, placement and composition in <Picture 2>, reaching it at the final frame. Keep separate objects separate throughout the entire motion; do not morph their geometry or invent parts.':''}${product}\n${description}\n\noverall_soundscape: ${soundscape}\n\nnon_diegetic_music: N/A`;}
// 与提示词专家的执行绑定采用相同的原始字符串 SHA-256 规则。
function promptHash(value){return crypto.createHash('sha256').update(String(value??'')).digest('hex');}
// 正式提交优先使用已由提示词专家绑定的最终文本，避免执行器重新编译出不同提示词。
function boundExecutionPrompt(input,fallback){
 const bound=input?.promptExpertReview?.executionBinding?.compiledPrompt||input?.promptCompilation?.executionBinding?.compiledPrompt;
 return typeof bound==='string'&&bound.trim()?bound:fallback;
}
function promptExecutionEvidence(input,prompt,route){
 const actualPromptHash=promptHash(prompt),bindings=[input?.promptCompilation?.executionBinding?.compiledPromptHash,input?.promptExpertReview?.executionBinding?.compiledPromptHash].filter(Boolean);
 if(new Set(bindings).size>1||bindings.some(value=>value!==actualPromptHash)){
  const error=Object.assign(Error('实际提交提示词与提示词专家执行绑定不一致，未提交生成'),{stopBatch:true,promptBindingMismatch:true});
  error.evidence={route,expectedPromptHashes:[...new Set(bindings)],actualPromptHash};
  throw error;
 }
 return {version:'prompt-execution-evidence-v1',route,promptHash:actualPromptHash,compiledPromptHash:bindings[0]||'',bound:Boolean(bindings.length),matched:bindings.length?bindings[0]===actualPromptHash:null};
}
function videoExecutionPrompt(input,{referenceMode=input?.referenceMode,wan=false}={}){
 if(wan)return validPrompt(input);
 return referenceMode==='assets'?referenceVideoPrompt(input,input.references||[]):h3Prompt(input);
}
function assertH3Preflight(remote){
 const review=remote.input?.promptExpertReview,request=review?.executionVideoPrompt;
 if(!request)return;
 const graph=remote.graph,actualPrompt=graph?.['6']?.inputs?.prompt;
 if(review.claudeRecommendation?.action!=='approve'||review.executionRequestHash!==graphSignature(request)||request.model!==remote.model||request.model!==graph?.['1']?.inputs?.unet_name||request.mode!==remote.referenceMode||request.prompt!==actualPrompt||remote.promptExecution?.promptHash!==promptHash(actualPrompt)||remote.graphSha256!==graphSignature(graph)){
  throw Error('H3实际提交图与提示词预审凭据不一致');
 }
 const auditedRefs=request.references||[],actualRefs=remote.references||[];
 if(auditedRefs.some(ref=>ref.prepared)||actualRefs.some(ref=>ref.prepared)){
  // 对照送审与任务记录中的输入顺序、原图摘要及准备后图片摘要。
  const keyframes=refs=>refs.map(({assetId,role,sha256,prepared})=>({assetId,role,sha256,prepared}));
  if(!isDeepStrictEqual(keyframes(auditedRefs),keyframes(actualRefs)))throw Error('H3实际首尾帧与提示词预审凭据不一致');
 }
}
function videoGraph({input,image,lastImage,model=DEFAULT_H3,seed=42,prefix='superip-story',prompt}){const [width,height]=canvas(input.aspect,true),length=h3FrameLength(input),compiledPrompt=prompt===undefined?boundExecutionPrompt(input,h3Prompt(input)):prompt;if(typeof compiledPrompt!=='string'||!compiledPrompt.trim())throw Error('H3执行提示词不能为空');promptExecutionEvidence(input,compiledPrompt,'h3-image-to-video');if(Boolean(input.lastFrame)!==Boolean(lastImage))throw Error('首尾帧模式缺少对应尾帧输入');return {
 '1':node('UNETLoader',{unet_name:model,weight_dtype:'default'}),
 '2':node('CLIPLoader',{clip_name:'qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors',type:'minimax',device:'default'}),
 '3':node('VAELoader',{vae_name:'minimax_h3_video_vae_int8_convrot.safetensors'}),
 '4':node('VAELoader',{vae_name:'minimax_h3_audio_vae_fp32.safetensors'}),
 '5':node('LoraLoaderModelOnly',{model:['1',0],lora_name:'minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors',strength_model:1}),
 '6':node('MiniMaxH3ImageToVideo',{clip:['2',0],vae:['3',0],first_frame:['17',0],...(lastImage?{last_frame:['18',0]}:{}),prompt:compiledPrompt,width,height,length}),
 '7':node('MiniMaxH3SigmaShift',{model:['5',0],shift_video:12,shift_audio:3}),
 '8':node('RandomNoise',{noise_seed:seed}),'9':node('KSamplerSelect',{sampler_name:'res_multistep'}),
 '10':node('BasicScheduler',{model:['7',0],scheduler:'simple',steps:8,denoise:1}),
 '11':node('BasicGuider',{model:['7',0],conditioning:['6',0]}),
 '12':node('SamplerCustomAdvanced',{noise:['8',0],guider:['11',0],sampler:['9',0],sigmas:['10',0],latent_image:['6',1]}),
 '13':node('VAEDecode',{samples:['12',0],vae:['3',0]}),'14':node('VAEDecodeAudio',{samples:['12',0],vae:['4',0]}),
 '15':node('CreateVideo',{images:['13',0],audio:['14',0],fps:24,bit_depth:8}),
 '16':node('SaveVideo',{video:['15',0],filename_prefix:prefix,format:'auto','format.codec':'auto'}),'17':node('LoadImage',{image}),...(lastImage?{'18':node('LoadImage',{image:lastImage})}:{})};}
function referenceVideoPrompt(input,references){
 const audio=audioReferenceProjection(input.audioReferencePlan),description=validPrompt(input),duration=videoDuration(input).generated;
 if(audio?.items.some(item=>item.subjectIndex!==undefined&&references[item.subjectIndex-1]?.storyAssetId!==item.roleAssetId))throw Error('声音计划的Subject与实际图片参考顺序不一致');
 // Subject 指向绑定的内容单元而非整张照片；保真只作用于该角色，不推断图片已经过人物检测。
 const roles={
  character:{definition:'designated character appearance',scope:'Preserve only the designated character\'s identity and explicitly assigned appearance, clothing and features; other people in the source image are not part of this character binding.'},
  scene:{definition:'environment',scope:'Preserve the assigned environment\'s spatial layout, structures, materials, lighting and colors; people, photographers and their reflections in the source image are not environment assets.'},
  prop:{definition:'designated object appearance',scope:'Preserve only the designated object\'s geometry, components, materials, colors and confirmed markings; surrounding people, hands, photographers and their reflections are not part of the object binding.'},
  product:{definition:'designated product appearance',scope:'Preserve only the designated product\'s geometry, components, materials, colors and confirmed product markings; surrounding people, hands, photographers and their reflections are not part of the product binding.'},
  style:{definition:'visual style',scope:'Reference only the assigned visual style, palette, lighting treatment and texture; do not inherit depicted identities, objects, people or writing merely as style.'}
 };
 const roleOf=ref=>roles[ref.kind]||{definition:'designated asset content',scope:'Preserve only the named asset and its explicitly supplied description; unspecified visible content in the source image is not an additional asset binding.'};
 const subjects=references.map((ref,index)=>`<Subject ${index+1}> is the ${roleOf(ref).definition} from <Picture ${index+1}>. Asset identity: ${ref.name||ref.storyAssetId||ref.assetId||index+1}. ${roleOf(ref).scope} ${referenceRequirements(ref)}`),labels=references.map((_,index)=>`<Subject ${index+1}>`).join(', ');
 if(audio)for(const item of audio.items)subjects.push(`<Audio ${item.audioIndex}> is the voice-timbre reference for ${item.subjectIndex?`<Subject ${item.subjectIndex}> (${item.speakerId})`:`off-screen original character ${JSON.stringify(item.speakerLabel)} (${item.speakerId})`}. Use only its timbre and delivery; do not copy its signal or source words, and do not add a visible person for an off-screen voice.`);
 // 官方 fully_preserved 以已定义角色为界；风格仅作弱参考，不要求复现源图中的全部对象。
 const retention=[...references.map((ref,index)=>`<Subject ${index+1}> (appears in [Shot 1]): ${ref.kind==='style'?'weak_reference':'fully_preserved'} - ${roleOf(ref).scope} Apply this relationship only to the defined role throughout the requested action. This is the desired fidelity, subject to output review.`),...(audio?.items||[]).map(item=>`<Audio ${item.audioIndex}>: reference - reference its vocal timbre and delivery only, without copying the original signal or source words. This relationship is subject to listening review.`)].join('\n');
 // 商品旁白由后期配音统一合成；普通剧情遵循显式声音要求，不能统一禁掉对白。
 const soundscape=input.nativeDialogue?'Follow the frozen dialogue policy in detailed_description. Environmental and physical sounds must not replace, alter or add to the frozen speech; translated ambience-only defaults cannot override it.':input.productIntroduction?'Use only the natural physical sounds requested above; no speech or voiceover. The approved narration is added separately during composition.':'Follow the explicit speech, silence and physical sound requirements specified above. Preserve any explicitly required dialogue or voiceover in its original language and at the requested time; do not invent additional spoken content. Explicit silence or sound-only requirements take precedence over the fallback. If neither speech, silence nor specific sound requirements are provided, use only low natural ambience without dialogue or voiceover.';
 // 参考模式沿用官方六段结构；资产标签始终对应实际上传顺序，原始创作要求不擅自改写。
 return `subject_definitions:\n${subjects.join('\n')}\n\nsummary: [reference generation${audio?' + audio reference':''}] Generate a new continuous scene lasting ${duration.toFixed(2)} seconds using ${labels}. Reference images are visual assets, not fixed first or last frames.${audio?' '+audio.items.map(item=>`<Audio ${item.audioIndex}> guides only its assigned speaker\'s voice timbre and delivery.`).join(' '):''}\n\nretention_analysis:\n${retention}\n\ndetailed_description: Follow the requested visual style, environment and lighting. [Shot 1] At the opening, establish ${labels} in the requested composition. Keep their assigned roles and distinct identities throughout the action. Develop the specified action and camera movement continuously, completing the important action within ${duration.toFixed(2)} seconds. Use all assigned references without making a collage. Do not automatically inherit unbound people, photographers, human reflections, application interfaces, overlays or subtitles merely because they appear in a reference image. Include a person or visible text when explicitly bound to the corresponding role or explicitly required by the saved scene requirements; preserve explicitly bound characters. Do not invent dialogue, product capabilities, labels, logos, subtitles or extra accessories. Specific scene and motion requirements:\n${description}\n\noverall_soundscape: ${soundscape}${audio?' Voice-timbre references '+audio.items.map(item=>`<Audio ${item.audioIndex}>`).join(', ')+' apply only to the assigned frozen dialogue; do not import their background sounds, music or source words.':''}\n\nnon_diegetic_music: N/A`;
}
function referenceVideoGraph({input,images,audios=[],references=input.references||[],model=DEFAULT_REFERENCE_H3,seed=42,prefix='superip-story',prompt}){
 if(input.lastFrame)throw Error('资产参考模式不支持尾帧，请切换首尾帧模式；未提交任务');
 if(!Array.isArray(images)||images.length<1||images.length>9||images.some(image=>typeof image!=='string'||!image.trim()))throw Error('H3资产参考模式需要1至9张有效参考图片');
 if(references.length!==images.length)throw Error('参考图片与资产绑定数量不一致，未提交任务');
 const audio=audioReferenceProjection(input.audioReferencePlan);
 if(!Array.isArray(audios)||audios.length!==(audio?.items.length||0)||audios.some(value=>typeof value!=='string'||!value.trim())||images.length+audios.length>12)throw Error('实际上传声音与冻结计划或混合参考数量不一致，未提交任务');
 if(model!==DEFAULT_REFERENCE_H3)throw Error('资产参考模式仅支持MiniMax H3 REF2VA，不能替换为其他UNET');
 const [width,height]=canvas(input.aspect,true),compiledPrompt=prompt===undefined?boundExecutionPrompt(input,referenceVideoPrompt(input,references)):prompt;promptExecutionEvidence(input,compiledPrompt,'h3-reference-to-video'),graph=videoGraph({input:{...input,lastFrame:undefined},image:images[0],seed,prefix,prompt:compiledPrompt});
 graph['1'].inputs.unet_name=model;
 graph['5'].inputs.lora_name=REFERENCE_H3_LORA;
 graph['6']=node('MiniMaxH3ReferenceToVideo',{clip:['2',0],vae:['3',0],audio_vae:['4',0],prompt:compiledPrompt,width,height,length:h3FrameLength(input),ref_image_size:'match',...Object.fromEntries(images.map((_,index)=>['ref_images.ref_image_'+index,[String(17+index),0]]))});
 graph['10'].inputs.steps=4;
 for(const [index,image]of images.entries())graph[String(17+index)]=node('LoadImage',{image});
 for(const [index,file]of audios.entries()){graph[String(26+index)]=node('LoadAudio',{audio:file});graph['6'].inputs['ref_audios.ref_audio_'+index]=[String(26+index),0];}
 return graph;
}
function inspectAudioReferenceModels(info){
 const missingNodes=['LoadAudio'].filter(name=>!info[name]),missingModels=modelNames(info,'VAELoader','vae_name').includes('minimax_h3_audio_vae_fp32.safetensors')?[]:['minimax_h3_audio_vae_fp32.safetensors'],invalidOptions=[];
 const input=info.MiniMaxH3ReferenceToVideo?.input,ref=input?.optional?.ref_audios||input?.required?.ref_audios,template=ref?.[1]?.template;
 if(!template||template.prefix!=='ref_audio_'||!(Number(template.max)>=3)||template.input?.required?.ref_audio?.[0]!=='AUDIO')invalidOptions.push('MiniMaxH3ReferenceToVideo.ref_audios');
 if(!(input?.optional?.audio_vae||input?.required?.audio_vae))invalidOptions.push('MiniMaxH3ReferenceToVideo.audio_vae');
 if(!(info.LoadAudio?.input?.required?.audio||info.LoadAudio?.input?.optional?.audio))invalidOptions.push('LoadAudio.audio');
 const supported=!missingNodes.length&&!missingModels.length&&!invalidOptions.length;
 return {supported,reason:supported?'已检测到角色声音参考所需节点与模型，实际生成和听感尚未验证':'缺少角色声音参考所需节点、模型或有效输入定义',maxReferences:3,minDuration:2,maxDuration:15,maxTotalDuration:15,maxMixedReferences:12,missingNodes,missingModels,invalidOptions,generationVerified:false};
}
function inspectReferenceVideoModels(info,config={}){
 const selected=config.storyReferenceVideoModel||DEFAULT_REFERENCE_H3,required=['MiniMaxH3ReferenceToVideo','MiniMaxH3SigmaShift','VAEDecodeAudio','CreateVideo','SaveVideo','UNETLoader','CLIPLoader','VAELoader','LoraLoaderModelOnly','BasicScheduler','BasicGuider','SamplerCustomAdvanced','RandomNoise','KSamplerSelect','VAEDecode','LoadImage'];
 const requiredModels=[['UNETLoader','unet_name',selected],['CLIPLoader','clip_name','qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors'],['VAELoader','vae_name','minimax_h3_video_vae_int8_convrot.safetensors'],['VAELoader','vae_name','minimax_h3_audio_vae_fp32.safetensors'],['LoraLoaderModelOnly','lora_name',REFERENCE_H3_LORA]];
 const missingNodes=required.filter(name=>!info[name]),missingModels=requiredModels.filter(([loader,field,name])=>!modelNames(info,loader,field).includes(name)).map(row=>row[2]),invalidOptions=[];
 if(selected!==DEFAULT_REFERENCE_H3)invalidOptions.push('storyReferenceVideoModel='+selected);
 for(const [loader,field,value]of [['CLIPLoader','type','minimax'],['KSamplerSelect','sampler_name','res_multistep'],['BasicScheduler','scheduler','simple']])if(!modelNames(info,loader,field).includes(value))invalidOptions.push(loader+'.'+field+'='+value);
 const referenceInput=info.MiniMaxH3ReferenceToVideo?.input?.optional?.ref_images?.[1]?.template;
 if(referenceInput?.prefix!=='ref_image_'||!(Number(referenceInput?.max)>=9))invalidOptions.push('MiniMaxH3ReferenceToVideo.ref_images');
 for(const field of ['vae','audio_vae'])if(!info.MiniMaxH3ReferenceToVideo?.input?.optional?.[field])invalidOptions.push('MiniMaxH3ReferenceToVideo.'+field);
 if(!modelNames(info,'MiniMaxH3ReferenceToVideo','ref_image_size').includes('match'))invalidOptions.push('MiniMaxH3ReferenceToVideo.ref_image_size=match');
 return {selected,models:modelNames(info,'UNETLoader','unet_name').filter(name=>name===DEFAULT_REFERENCE_H3),ready:!missingNodes.length&&!missingModels.length&&!invalidOptions.length,missingNodes,missingModels,invalidOptions,referenceMode:'assets',maxReferences:9,supportsLastFrame:false,supportsSeed:true,generationVerified:false,audio:inspectAudioReferenceModels(info)};
}
function absoluteUrl(value){const url=new URL(value);if(!['http:','https:'].includes(url.protocol)||url.username||url.password)throw Error('模型服务及产物地址需为不含密码的HTTP或HTTPS地址');return url.toString().replace(/\/$/,'');}
function modelNames(info,name,field){const specification=info?.[name]?.input?.required?.[field],value=specification?.[0];return Array.isArray(value)?value:Array.isArray(specification?.[1]?.options)?specification[1].options:[];}
function unknown(error){error.unknown=true;return error;}
function localResultError(error,evidence){error.localProcessing=true;error.remoteStatus='succeeded';error.unknown=true;delete error.remoteConfirmed;delete error.terminalConfirmed;error.evidence={...(error.evidence||{}),...evidence,remoteStatus:'succeeded'};return error;}
function submissionFailure(error){if(error.commerceChanged)return error;const status=Number(error.httpStatus||error.message.match(/模型服务返回HTTP (\d{3})/)?.[1]);if(status>=400&&status<500&&status!==408){error.remoteConfirmed=true;return error;}return unknown(error);}
// 本地停止等待或断网不能证明远程失败；只更新已有凭据，不为历史任务补造模型身份。
function recordModelFailure(remote,id,error,ctx,returnedModel){
 if(!remote.modelExecution)return;
 const phase=remote.modelExecution.phase==='completed'||error.localProcessing&&error.remoteStatus==='succeeded'?'completed':error.submissionNotStarted?'not-submitted':error.unknown?'unknown':error.remoteStatus==='cancelled'?'cancelled':'failed';
 // 未查回任务ID的提交保持最后确认阶段，未知结果单独记录，兼容既有恢复凭据。
 const modelExecution={...remote.modelExecution,phase:!id&&phase==='unknown'?remote.modelExecution.phase:phase,status:phase,...(typeof returnedModel==='string'&&returnedModel.trim()?{returnedModel}:{})};
 error.evidence={...(error.evidence||{}),modelExecution};
 // 提交前先把视频任务标为“未知”，因为请求可能在返回任务 ID 前断开。
 // 这样提交丢包时仍可沿同一条凭据恢复，不需要追加重复记录。
 if(!id&&ctx?.remoteRecorded)return;
 ctx.remote?.(id,{...remote,modelExecution,...(phase==='completed'?{submissionState:'completed'}:{}),...(['failed','cancelled','succeeded'].includes(error.remoteStatus)?{remoteStatus:error.remoteStatus}:{})});
}
function compatibleSize(aspect){canvas(aspect);return aspect==='1:1'?'1024x1024':['9:16','3:4'].includes(aspect)?'1024x1536':'1536x1024';}

class StoryGenerator{
 constructor(store,media,providers,{audioReferences,comfy}={}){this.store=store;this.media=media;this.providers=providers;this.comfy=comfy||new ComfyH3(store,media);this.audioReferences=audioReferences||new StoryAudioReferenceRuntime({store,media});}
 config(){return this.store.data.settings.provider||{};}
 audioPlanInput(input){
  const plan=audioReferenceProjection(input?.audioReferencePlan);
  if(!plan){if(input?.audioReferenceHash!==undefined)throw sourceError('没有声音计划却携带计划摘要');return undefined;}
  if(input.productIntroduction||input.narrationMode==='upstream'||input.referenceMode!=='assets'||input.nativeDialogue?.speechPolicy!=='exact-dialogue')throw sourceError('当前输入路线不能消费角色声音计划');
  if(input.audioReferenceHash!==audioReferenceHash(plan))throw sourceError('冻结声音计划摘要不符');
  dialoguePrompt(input.nativeDialogue,plan);
  return plan;
 }
 assertAudioBindings(input){
  const plan=this.audioPlanInput(input);if(!plan)return;
  this.audioReferences.assertFrozen(plan);
  if((this.config().storyVideoProtocol||'comfy-h3')!=='comfy-h3')throw sourceError('声音参考协议在准备期间已变化');
  const draft=this.store.draft(input.draftId),story=draft.story,episode=story?.episodes?.find(row=>row.id===input.episodeId),index=episode?.shots?.findIndex(row=>row.id===input.shotId)??-1,shot=episode?.shots?.[index];
  if(!story||!shot||story.productIntroduction||story.narrationMode==='upstream'||shot.referenceMode!=='assets')throw sourceError('当前镜头或声音路线已变化');
  const dialogue=nativeShotDialogue({draft,story,episode,shot,instruction:input.instruction||'',previousShots:episode.shots.slice(0,index)});
  if(graphSignature(dialogue)!==graphSignature(input.nativeDialogue))throw sourceError('当前原对白或发声策略已变化');
  if(!Array.isArray(input.references)||shot.assetIds.length!==input.references.length||shot.assetIds.some((id,i)=>id!==input.references[i].storyAssetId||story.assets.find(row=>row.id===id)?.selectedImageId!==input.references[i].assetId))throw sourceError('实际图片参考顺序或角色映射已变化');
  const active=this.audioReferences.references(story,dialogue);
  if(active.length!==plan.items.length)throw sourceError('本镜发声角色的声音绑定已变化');
  for(const item of plan.items){
   const role=story.assets.find(row=>row.id===item.roleAssetId),voice=this.store.data.voices?.filter(row=>row.id===item.voiceId);
   const expected=projectVoiceReference({version:1,speakerLabel:item.speakerLabel,voiceId:item.voiceId,sourceSampleId:item.sourceSampleId,sourceSha256:item.sourceSha256,referenceSampleId:item.referenceSampleId,referenceSha256:item.referenceSha256,sourceRange:item.sourceRange,usage:'timbre-reference'});
   if(role?.kind!=='character'||!role.voiceReference||graphSignature(projectVoiceReference(role.voiceReference))!==graphSignature(expected)||voice?.length!==1||voice[0].sampleId!==item.sourceSampleId)throw sourceError('当前角色、正式声音资源或源样本关联已变化');
  }
 }
 assertAudioCurrent(input,facts){
  const plan=this.audioPlanInput(input);if(!plan)return;
  this.assertAudioBindings(input);
  const draft=this.store.draft(input.draftId),story=draft.story,current=buildAudioReferencePlan({story,nativeDialogue:input.nativeDialogue,references:input.references,protocol:this.config().storyVideoProtocol||'comfy-h3',referenceMode:input.referenceMode,...this.audioReferences.context(plan.items,facts)});
  if(audioReferenceHash(current)!==input.audioReferenceHash)throw sourceError('真实声音计划与提交前冻结内容不一致');
 }
 assertAudioRemote(remote){
  const plan=this.audioPlanInput(remote.input);if(!plan)return;
  this.audioReferences.assertFrozen(plan);
  if(remote.referenceMode!=='assets'||remote.mediaKind!=='video'||remote.graphSha256!==graphSignature(remote.graph)||remote.audioReferenceHash!==audioReferenceHash(plan)||graphSignature(remote.audioReferencePlan)!==graphSignature(plan))throw sourceError('原声音任务图或计划凭据不符');
  if(!Array.isArray(remote.audioReferences)||remote.audioReferences.length!==plan.items.length||graphSignature(remote.graph?.['6']?.inputs?.audio_vae)!==graphSignature(['4',0])||remote.graph?.['4']?.inputs?.vae_name!=='minimax_h3_audio_vae_fp32.safetensors')throw sourceError('原声音任务缺少实际上传或音频VAE接线');
  for(const [index,item]of plan.items.entries()){
   const uploaded=remote.audioReferences[index],fields=Object.fromEntries(Object.keys(item).map(key=>[key,uploaded?.[key]])),id=String(26+index);
   if(graphSignature(fields)!==graphSignature(item)||uploaded.type!=='input'||uploaded.uploadSha256!==item.referenceSha256||typeof uploaded.name!=='string'||typeof uploaded.subfolder!=='string'||uploaded.uploadedPath!==uploaded.subfolder+'/'+uploaded.name||remote.graph[id]?.class_type!=='LoadAudio'||remote.graph[id]?.inputs?.audio!==uploaded.uploadedPath||graphSignature(remote.graph['6'].inputs['ref_audios.ref_audio_'+index])!==graphSignature([id,0]))throw sourceError('原声音任务的上传映射与LoadAudio图不一致');
  }
 }
 assertImagePlanCurrent(plan){
  let current;try{current=createImageGenerationPlan(this.config());}catch{throw Object.assign(Error('图片配置在计划后已变化或无效，请重新计划，未提交生成'),{stopBatch:true,configurationChanged:true});}
  if(graphSignature(current)!==graphSignature(plan))throw Object.assign(Error('图片配置在计划后已变化，请重新计划，未提交生成'),{stopBatch:true,configurationChanged:true});
  return freezeImageValue(structuredClone(plan));
 }
 assertCommerceInput(input){
  if(input?.commerceBinding===undefined)return null;
  try{return require('./story-commerce.cjs').assertCommerceBindingCurrentSync({store:this.store,media:this.media},{id:input.draftId,story:{commerceBinding:input.commerceBinding}});}
  catch(error){error.stopBatch=true;error.commerceChanged=true;error.remoteConfirmed=true;throw error;}
 }
 commerceEvidence(input){if(input?.commerceBinding===undefined)return {};let stale=false;try{this.assertCommerceInput(input);}catch{stale=true;}return {commerceBinding:structuredClone(input.commerceBinding),commerceStale:stale};}
 async check(ctx={},draft={}){
  const config={...this.config(),...draft},report={};
  for(const [kind,protocolKey,baseKey]of [['image','storyImageProtocol','storyImageBaseUrl'],['video','storyVideoProtocol','storyVideoBaseUrl']]){
   const protocol=config[protocolKey]||(kind==='image'?'comfy':'comfy-h3');report[kind]={protocol};
   try{
    if(protocol==='comfy'||protocol==='comfy-h3'||protocol==='comfy-wan22'){
     const base=localBase(config[baseKey]||'http://127.0.0.1:8188'),info=await this.comfy.json(base,'/object_info',{},ctx);
     if(kind==='image'){report.image={protocol,connected:true,...inspectImageModels(info,config)};continue;}
     if(protocol==='comfy-wan22'){report.video={protocol,connected:true,...require('./story-wan.cjs').inspectWanModels(info,config)};continue;}
     const available=modelNames(info,'UNETLoader','unet_name').filter(name=>name===DEFAULT_H3),selected=config.storyVideoModel||DEFAULT_H3;
     const required=['MiniMaxH3ImageToVideo','MiniMaxH3SigmaShift','VAEDecodeAudio','CreateVideo','SaveVideo','UNETLoader','CLIPLoader','VAELoader','LoraLoaderModelOnly','BasicScheduler','BasicGuider','SamplerCustomAdvanced','RandomNoise','KSamplerSelect','VAEDecode','LoadImage'];
     const missingNodes=required.filter(name=>!info[name]);
     const requiredModels=[['CLIPLoader','clip_name','qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors'],['VAELoader','vae_name','minimax_h3_video_vae_int8_convrot.safetensors'],['VAELoader','vae_name','minimax_h3_audio_vae_fp32.safetensors'],['LoraLoaderModelOnly','lora_name','minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors']];
     const missingModels=requiredModels.filter(([loader,field,name])=>!modelNames(info,loader,field).includes(name)).map(row=>row[2]);
     report.video={protocol,connected:true,models:available,selected,ready:available.includes(selected)&&!missingNodes.length&&!missingModels.length,missingNodes,missingModels,referenceMode:info.MiniMaxH3ImageToVideo?.input?.optional?.last_frame?'first-last-frame':'first-frame',supportsLastFrame:!!info.MiniMaxH3ImageToVideo?.input?.optional?.last_frame,supportsSeed:true,generationVerified:false,reference:inspectReferenceVideoModels(info,config)};
    }else report[kind]={protocol,connected:false,ready:false,configured:!!config[baseKey],message:'已配置云端协议时需实际生成验证，检查不会提交付费任务'};
   }catch(error){report[kind]={...report[kind],connected:false,ready:false,error:error.message};}
  }
  return report;
 }
 refs(input){if(input.references!==undefined&&!Array.isArray(input.references))throw Error('参考资产列表无效');return (input.references||[]).map(ref=>{const asset=this.store.asset(ref.assetId);if(asset.type!=='image')throw Error('参考资产必须为已确认图片');return {...ref,path:asset.path,sha256:hash(asset.path)};});}
 freezeImageReferences(references){
  return this.refs({references}).map(({path,...reference})=>reference);
 }
 async probe(file,ctx={}){ctx.signal?.throwIfAborted();const data=JSON.parse(await runProcess(this.media.binaries().ffprobe,['-v','error','-show_streams','-show_format','-of','json',file],{signal:ctx.signal}));if(!data.streams?.length)throw Error('模型返回的文件没有有效媒体流');return data;}
 async verify(file,kind,input,ctx={}){const data=await this.probe(file,ctx),stream=data.streams.find(row=>row.codec_type==='video');if(!stream||!Number.isInteger(stream.width)||!Number.isInteger(stream.height)||stream.width<16||stream.height<16||stream.width*stream.height>33554432)throw Error('模型返回的画面尺寸无效或过大');const [w,h]=canvas(input.aspect,kind==='video');if(Math.abs(stream.width/stream.height-w/h)>.04)throw Error('模型返回的画幅与当前镜头不一致');if(kind==='video'){const duration=Number(data.format?.duration);if(!Number.isFinite(duration)||duration<=0||Number(stream.nb_frames)<=1||Math.abs(duration-input.duration)>.15)throw Error('模型视频时长或帧数与镜头计划不符');await runProcess(this.media.binaries().ffmpeg,['-v','error','-xerror','-i',file,'-map','0:v:0','-map','0:a?','-f','null','-'],{signal:ctx.signal});return {duration,width:stream.width,height:stream.height,frameRate:stream.avg_frame_rate,hasAudio:data.streams.some(row=>row.codec_type==='audio')};}await runProcess(this.media.binaries().ffmpeg,['-v','error','-xerror','-i',file,'-frames:v','1','-f','null','-'],{signal:ctx.signal});return {width:stream.width,height:stream.height};}
 assertRegisteredSources(input,details){
  if(input.audioReferencePlan)this.audioReferences.assertFrozen(input.audioReferencePlan);
  for(const shot of input.shots||[])if(shot.soundtrackPlan)require('./story-shot-speech.cjs').assertFrozenShotSpeech(this.store,shot.soundtrackPlan,shot.shotId,shot.duration);
  // 媒体ID不代表文件内容不变；生成和解码校验之间都要核对实际参考及旁白字节。
  if(Array.isArray(details.references))for(const reference of details.references){
   if(!reference.assetId||!reference.sha256||hash(this.store.asset(reference.assetId).path)!==reference.sha256)throw Error((input.productIntroduction?'商品参考图片':'参考图片')+'在生成期间已变化，未登记结果');
  }
  if(details.narrationAssetId&&(!details.narrationSha256||hash(this.store.asset(details.narrationAssetId).path)!==details.narrationSha256))throw Error('合成期间旁白音频已变化，未登记结果');
  if(Array.isArray(details.shots))for(const shot of details.shots)if(!shot.assetId||!shot.sha256||hash(this.store.asset(shot.assetId).path)!==shot.sha256)throw Error('合成期间镜头视频已变化，未登记结果');
 }
 async register(file,kind,input,details,ctx={}){
  this.assertRegisteredSources(input,details);
  const verified=await this.verify(file,kind,input,ctx);
  if(kind==='video'&&details.protocol==='comfy-h3'){
   const qualityEvidence=await inspectH3VisualQuality(this.media,file,{
    width:verified.width,height:verified.height,signal:ctx.signal
   });
   details={...details,qualityEvidence};
  }
  ctx.signal?.throwIfAborted();
  this.assertRegisteredSources(input,details);
  const outputSha256=hash(file);
  let promptExpertReview=input.promptExpertReview;
  if(kind==='video'&&promptExpertReview?.executionVideoPrompt){
   const execution=details.modelExecution;
   const audited=promptExpertReview.executionVideoPrompt;
   const completed=execution?.phase==='completed'&&execution.protocol==='comfy-h3'&&
    typeof details.promptId==='string'&&details.promptId.length>0&&execution.promptId===details.promptId&&
    execution.submittedModel===audited.model&&
    !!execution.requestHash&&execution.requestHash===details.graphSha256&&
    typeof audited.prompt==='string'&&execution.promptHash===promptHash(audited.prompt)&&
    execution.promptHash===details.promptExecution?.promptHash&&
    Number.isInteger(execution.promptCompilerVersion)&&execution.promptCompilerVersion===input.promptCompilerVersion;
   promptExpertReview=reviewPromptExpert(promptExpertReview,{
    modelExecuted:completed,
    outputHash:outputSha256,mediaChecks:[{label:'画幅、时长与媒体解码',passed:true}],manualReview:false
   });
   delete promptExpertReview.executionReceipt;
   if(completed)promptExpertReview.executionReceipt={
    phase:'video-generation',model:execution.submittedModel,protocol:execution.protocol,requestId:execution.promptId,
    requestHash:execution.requestHash,promptHash:execution.promptHash,
    promptCompilerVersion:execution.promptCompilerVersion,
    ...(Array.isArray(execution.promptSource?.skills)?{skillSources:structuredClone(execution.promptSource.skills)}:{}),
    outputHash:outputSha256
   };
  }
  let asset;try{asset=this.store.addAsset(file,{origin:'story-'+kind,...verified,storyGeneration:{...details,...this.commerceEvidence(input),...(input.audioReferencePlan?{audioReferencePlan:audioReferenceProjection(input.audioReferencePlan),audioReferenceHash:audioReferenceHash(input.audioReferencePlan),audioReferenceCompilerVersion:input.audioReferencePlan.audioReferenceCompilerVersion,voiceIdentity:'reference-timbre-unverified'}:{}),...(promptExpertReview?{promptExpertReview}:{}),...(input.promptCompilation?{promptCompilation:input.promptCompilation}:{}),...(input.creativePreset?{creativePreset:input.creativePreset}:{}),...(input.promptCompilerVersion!==undefined?{promptCompilerVersion:input.promptCompilerVersion}:{}),...(input.storyInstructions!==undefined?{storyInstructions:input.storyInstructions}:{}),...(input.nativeDialogue?{nativeDialogue:input.nativeDialogue}:{}),inputHash:input.inputHash,revision:input.revision,prompt:input.prompt,instruction:input.instruction||'',target:input.target||{episodeId:input.episodeId,shotId:input.shotId},qualityAccepted:false,outputSha256}},{persist:false});this.assertRegisteredSources(input,details);this.store.save();return asset;}catch(error){
  // 登记或保存素材失败后停止批量，避免在无法保存结果时继续调用模型。
  error.stopBatch=true;if(asset){this.store.data.assets=this.store.data.assets.filter(row=>row.id!==asset.id);fs.rmSync(asset.path,{force:true});}throw error;}}
 async preparePrimary(ref,directory,aspect,ctx={},fit='contain'){
  const [width,height]=canvas(aspect),output=path.join(directory,'primary-reference.png'),source=await this.probe(ref.path,ctx),stream=source.streams.find(row=>row.width&&row.height);
  if(!stream)throw Error('主参考图片没有有效的宽高信息');
  await runProcess(this.media.binaries().ffmpeg,['-v','error','-y','-i',ref.path,'-vf',referenceImageFilter(stream.width,stream.height,width,height,fit),'-frames:v','1','-update','1',output],{signal:ctx.signal});
  if(hash(ref.path)!==ref.sha256)throw Error('主参考图片在准备期间已变化，请重新生成');return output;
 }
 imageSubmissionGuard(input,plan,refs,ctx){
  const settings=textRolesSnapshot(this.providers.config?.()||this.config());
  return {
   settings,
   assertCurrent:()=>{
    ctx.signal?.throwIfAborted();
    ctx.assertImageSource?.();
    this.assertCommerceInput(input);
    this.assertImagePlanCurrent(plan);
    this.assertRegisteredSources(input,{references:refs});
    if(ctx.assertImageSource&&!isDeepStrictEqual(settings,textRolesSnapshot(this.providers.config?.()||this.config()))){
     throw Object.assign(Error('图片审核模型配置已变化，请重新生成'),{stopBatch:true});
    }
   }
  };
 }
 async reviewImageSubmission(input,plan,execution,guard,ctx,directPreset){
  guard.assertCurrent();
  // 此批只接入分镜和资产生图，人物背景仍沿用原有入口。
  if(!ctx.assertImageSource||!guard.settings.enabled||!guard.settings.review.model)return;
  const {positive,negative,references}=execution;
  const records=stageRecords({
   stage:'image',route:input.creativePreset?.id,creativePreset:directPreset,
   prompt:positive,negative,systemPreset:{id:'image-execution-preflight',rules:[],negative:[]},
   input,source:execution,assetIds:references.map(ref=>ref.assetId),
   compilerVersion:PROMPT_COMPILER_VERSION,model:plan.model,protocol:plan.protocol
  });
  const review=records.promptExpertReview;
  review.executionImagePrompt=execution;
  review.executionRequestHash=graphSignature(execution);
  assertPromptExpertTransition(review,{phase:'generation'});
  ctx.progress?.(10,'正在审核实际图片提示词');
  let audited;
  try{audited=await preflightPromptExpert({providers:this.providers,stage:'image',promptExpertReview:review,settings:guard.settings,ctx});}
  catch(error){error.evidence={...records,...error.evidence};throw error;}
  const result={...records,promptExpertReview:audited.promptExpertReview};
  ctx.checkpoint?.(result);
  try{guard.assertCurrent();}
  catch(error){error.evidence={...result,promptExpertReview:{...result.promptExpertReview,status:'stale',stale:true}};throw error;}
  return result;
 }
 async reviewH3Submission(input,{base,model,mode,refs,prompt},ctx){
  const readSettings=()=>textRolesSnapshot(this.providers.config?.()||this.config());
  const settings=readSettings();
  const assertCurrent=()=>{
   ctx.signal?.throwIfAborted();
   ctx.assertVideoSource?.();
   this.assertCommerceInput(input);
   this.assertRegisteredSources(input,{references:refs});
   if(input.audioReferencePlan)this.assertAudioBindings(input);
   const current=this.config();
   const selected=mode==='assets'?(current.storyReferenceVideoModel||DEFAULT_REFERENCE_H3):(current.storyVideoModel||DEFAULT_H3);
   if((current.storyVideoProtocol||'comfy-h3')!=='comfy-h3'||selected!==model||localBase(current.storyVideoBaseUrl||'http://127.0.0.1:8188')!==base||!isDeepStrictEqual(settings,readSettings())){
    throw Error('视频或审核模型配置已变化，请重新生成');
   }
  };
  if(!ctx.assertVideoSource)return {input};
  assertCurrent();
  if(!settings.enabled||!settings.review.model)return {input,assertCurrent};
  const execution={
   prompt,mode,model,protocol:'comfy-h3',aspect:input.aspect||'9:16',duration:videoDuration(input),
   // 标签对应实际节点输入顺序，素材 ID 用于追踪来源。
   references:refs.map(({assetId,storyAssetId,role,kind,name,sha256,prepared},index)=>({
    pictureTag:`<Picture ${index+1}>`,...(mode==='assets'?{subjectTag:`<Subject ${index+1}>`}:{}),
    assetId,storyAssetId,role,kind,name,sha256,...(prepared?{prepared}:{})
   })),
   voices:(input.audioReferencePlan?.items||[]).map(({speakerLabel,referenceSha256,audioIndex})=>({
    audioTag:`<Audio ${audioIndex}>`,speakerLabel,referenceSha256
   }))
  };
  // 规范化可选字段，与专家收到的 JSON 内容计算同一摘要。
  const request=JSON.parse(JSON.stringify(execution));
  const records=input.promptExpertReview?{promptCompilation:input.promptCompilation,promptExpertReview:input.promptExpertReview}:stageRecords({
   stage:'video',route:input.creativePreset?.id,creativePreset:input.creativePreset,prompt,user:prompt,
   input,source:request,assetIds:refs.map(ref=>ref.assetId),compilerVersion:PROMPT_COMPILER_VERSION,model,protocol:'comfy-h3'
  });
  const review={...records.promptExpertReview,executionVideoPrompt:request,executionRequestHash:graphSignature(request)};
  assertPromptExpertTransition(review,{phase:'generation'});
  ctx.progress?.(10,'正在审核实际 H3 视频提示词');
  let audited;
  try{audited=await preflightPromptExpert({providers:this.providers,stage:'video',promptExpertReview:review,settings,ctx});}
  catch(error){error.evidence={...records,promptExpertReview:review,...error.evidence};throw error;}
  const result={...records,promptExpertReview:audited.promptExpertReview};
  ctx.checkpoint?.(result);
  try{assertCurrent();}
  catch(error){
   error.evidence={...result,promptExpertReview:{...result.promptExpertReview,status:'stale',stale:true}};
   throw error;
  }
  return {input:{...input,...result},assertCurrent};
 }
 async image(input,ctx={}){this.assertCommerceInput(input);
  // 仅新编译的任务记录当前版本；恢复旧任务沿用冻结输入，不能补签新规则已执行。
  const plan=input.generationPlan?this.assertImagePlanCurrent(input.generationPlan):createImageGenerationPlan(this.config());
  input={...input,promptCompilerVersion:PROMPT_COMPILER_VERSION,generationPlan:plan};
  const checkedPrompt=validPrompt(input),config=imageConfigFromPlan(plan),protocol=plan.protocol,weights=plan.weights;
  const assetPrompt=require('./asset-image-prompt.cjs').assetImagePrompt(input,{architecture:weights?.architecture});
  const presetPrompt=assetPrompt?'':require('./creative-presets.mjs').creativePresetPrompt(input.creativePreset);
  const prompt=assetPrompt||(checkedPrompt+presetPrompt),refs=this.refs(input);
  const preset=presetPrompt?input.creativePreset:undefined;
  const promptSource={compilerVersion:input.promptCompilerVersion,skills:(preset?.skills||[]).map(({id,version})=>({id,version})),
   ...(preset?{presetId:preset.id,presetVersion:preset.version,presetInput:'direct'}:{})};
  if(refs.some((ref,i)=>input.references[i].sha256&&input.references[i].sha256!==ref.sha256))throw Error('计划中的参考图片文件已变化，未提交生成');
  if(input.imageEditRegion!==undefined){require('./story-image-edit.cjs').editRegion(input.imageEditRegion);if(protocol!=='comfy'||weights?.architecture!=='sdxl')throw Error('框选局部重绘仅支持本地SDXL，请切换图片设置；未提交任务');if(!refs.length)throw Error('局部重绘需要一张已确认主参考图片');}
  if(weights?.architecture==='z-image-turbo'&&(refs.length||input.primaryReferenceAssetId))throw Error('当前Z-Image本地工作流仅支持纯文生图，不支持参考图。请切回SDXL或显式建立无参考的独立构图资产，不能忽略已绑定参考。');
  if(refs.length>12)throw Error('单次最多使用12张参考资产图片');if(input.primaryReferenceAssetId&&!refs.length)throw Error('当前没有可用主参考图片，请先选用资产图片');ctx.signal?.throwIfAborted();
  let primary;if(protocol==='comfy'&&refs.length){
   if(input.primaryReferenceAssetId){primary=refs.find(ref=>ref.storyAssetId===input.primaryReferenceAssetId||ref.assetId===input.primaryReferenceAssetId);if(!primary)throw Error('主参考资产不在当前镜头绑定图片中，请重新选择');}
   else if(refs.length===1)primary=refs[0];else throw Error('本地SDXL仅支持单张主参考，请先指定主参考资产；其他绑定只参与文本要求，不能作为多图一致性控制');
  }
  const guard=this.imageSubmissionGuard(input,plan,refs,ctx);
  guard.assertCurrent();
  const directory=fs.mkdtempSync(path.join(this.store.outputDir(),'.story-image-'));
  try{
   if(protocol==='comfy'){
    const base=localBase(config.storyImageBaseUrl||'http://127.0.0.1:8188'),model=weights.model,tag=crypto.randomUUID();let uploaded;
    // 所有本地图片架构都在上传和提交之前只读预检，服务未开不能留下提交中凭据。
    const info=await this.comfy.json(base,'/object_info',{},ctx),checked=inspectImageModels(info,config);this.assertCommerceInput(input);
    if(!checked.ready)throw Object.assign(Error((weights.architecture==='z-image-turbo'?'Z-Image':'SDXL')+'本地工作流不可用（'+base+'）：'+[...checked.missingNodes,...checked.missingModels,...checked.invalidOptions].join('、')),{stopBatch:true,environmentFailure:true});
    if(input.imageEditRegion){const missing=['VAEEncodeForInpaint','LoadImageMask','ImageScale','ImageCompositeMasked'].filter(name=>!info[name]);if(missing.length)throw Object.assign(Error('本地局部重绘缺少节点：'+missing.join('、')),{stopBatch:true,environmentFailure:true});}
    const referenceMode=primary?'single-primary-img2img':'text-only';
    const referenceSettings=plan.referenceSettings;
    const descriptions=refs.map(ref=>`${ref.kind||'asset'} ${ref.name||ref.storyAssetId}: ${referenceRequirements(ref)||ref.name||''}`).join('; ');
    let fullPrompt=prompt+(primary?`\nSingle continuous scene, one composition, no collage, no montage, no borders. The uploaded single visual reference is ${primary.name||primary.storyAssetId}. Preserve its visible subject appearance. Bound content descriptions: ${descriptions}.`:'');
    if(input.imageEditRegion)fullPrompt=`局部重绘目标：${input.instruction||input.prompt}\n仅生成选区内的静态画面，不重建整台产品，不在选区内再次画一台完整设备。选区外由原图保留。以下是原镜头与参考图的上下文，不是要在选区内复制全部内容：\n${fullPrompt}`;
    let imagePromptCompilation,negativePrompt='';
    if(referenceSettings?.language==='english'){
     imagePromptCompilation=await require('./sdxl-prompt.cjs').compileImagePrompt(this.providers,fullPrompt,ctx,{
      separateNegative:true,sourceSkills:promptSource.skills
     });
     if(imagePromptCompilation?.version!==2||typeof imagePromptCompilation.negativePrompt!=='string')throw Error('SDXL正负向编译凭据无效，未上传或提交生成');
     fullPrompt=imagePromptCompilation.prompt;negativePrompt=imagePromptCompilation.negativePrompt;
     if(preset)promptSource.presetInput='translation-source';
    }
    const seed=crypto.randomInt(0,4294967296),prefix='superip-story/'+tag;
    const buildGraph=image=>weights.architecture==='z-image-turbo'
     ?zImageGraph({prompt:fullPrompt,...weights,aspect:input.aspect,seed,prefix})
     :imageGraph({prompt:fullPrompt,negativePrompt,checkpoint:model,image,aspect:input.aspect,denoise:referenceSettings.denoise,seed,prefix});
    const executionFor=graph=>({
     positive:graph[weights.architecture==='sdxl'?'2':'4'].inputs.text,
     negative:graph[weights.architecture==='sdxl'?'3':'5'].inputs.text,
     references:refs.map(ref=>({assetId:ref.assetId,sha256:ref.sha256,name:ref.name,used:ref===primary})),
     model,protocol,referenceMode,aspect:input.aspect,region:input.imageEditRegion||null
    });
    // 先用占位文件名编译实际节点，局部重绘也走同一图编译器，避免漏审追加的负向词。
    const reviewGraph=buildGraph(primary?'pending-reference.png':undefined);
    const preview=input.imageEditRegion
     ?require('./story-image-edit.cjs').editGraph(reviewGraph,{original:'pending-original.png',patch:'pending-patch.png',generationMask:'pending-mask.png',compositeMask:'pending-composite.png',geometry:{crop:{x:0,y:0,width:768,height:768}}})
     :reviewGraph;
    const imagePreflight=await this.reviewImageSubmission(input,plan,executionFor(preview),guard,ctx,imagePromptCompilation?undefined:preset);
    guard.assertCurrent();
    let imageEditing,editingUploads;
    if(primary){
     const prepared=await this.preparePrimary(primary,directory,input.aspect,ctx,referenceSettings.fit);
     guard.assertCurrent();uploaded=await this.comfy.upload(base,prepared,'superip-story/'+tag,ctx);guard.assertCurrent();
     if(input.imageEditRegion){
      const helper=require('./story-image-edit.cjs');
      const source=await this.probe(primary.path,ctx),stream=source.streams.find(row=>row.width&&row.height),[width,height]=canvas(input.aspect);this.assertCommerceInput(input);
      imageEditing=helper.editGeometry(input.imageEditRegion,stream.width,stream.height,width,height,referenceSettings.fit);
      const files=await helper.prepareEdit(this.media,prepared,directory,imageEditing,ctx);this.assertCommerceInput(input);editingUploads={original:uploaded.subfolder+'/'+uploaded.name,geometry:imageEditing};
      for(const [key,file]of Object.entries(files)){guard.assertCurrent();const upload=await this.comfy.upload(base,file,'superip-story/'+tag,ctx);guard.assertCurrent();editingUploads[key]=upload.subfolder+'/'+upload.name;}
     }
    }
    guard.assertCurrent();
    let graph=buildGraph(uploaded?uploaded.subfolder+'/'+uploaded.name:undefined);
    if(editingUploads)graph=require('./story-image-edit.cjs').editGraph(graph,editingUploads);
    const assertImageSubmission=()=>{
     guard.assertCurrent();
     if(imagePreflight&&imagePreflight.promptExpertReview.executionRequestHash!==graphSignature(executionFor(graph)))throw Error('实际图片指令与审核凭据不一致，未提交生成');
    };
    return await this.executeComfy({kind:'story-comfy-image-v1',baseUrl:base,clientId:tag,graph,graphSha256:graphSignature(graph),input,model,architecture:weights.architecture,weights,referenceSettings,promptSource,...(imagePromptCompilation?{imagePromptCompilation}:{}),...(imagePreflight?{imagePreflight}:{}),...(imageEditing?{imageEditing}:{}),referenceMode,references:refs.map(({path,...ref})=>ref),usedReferenceAssetIds:primary?[primary.assetId]:[],usedStoryAssetIds:primary?[primary.storyAssetId].filter(Boolean):[],unusedVisualReferenceAssetIds:refs.filter(ref=>ref!==primary).map(ref=>ref.assetId),referenceLimitation:primary?'仅主参考图片参与图生图；其他绑定以文本描述参与，不提供多图或身份一致性保证':'',outputNode:'7',mediaKind:'image',submissionState:'submitting'},ctx,'',assertImageSubmission);
   }
   if(protocol!=='compatible')throw Error('未知非口播图片协议');return await this.cloudImage(input,prompt,refs,directory,ctx,guard,promptSource);
  }finally{fs.rmSync(directory,{recursive:true,force:true});}
 }
 async cloudImage(input,prompt,refs,directory,ctx={},frozenGuard,promptSource){this.assertCommerceInput(input);
  const plan=input.generationPlan?this.assertImagePlanCurrent(input.generationPlan):createImageGenerationPlan(this.config());
  const base=absoluteUrl(plan.baseUrl),model=plan.model;if(!model)throw Error('请配置云端图片模型');
  const guard=frozenGuard||this.imageSubmissionGuard(input,plan,refs,ctx);
  const fullPrompt=refs.length?prompt+'\nReference images in order: '+refs.map(ref=>`${ref.kind||'asset'} ${ref.name||ref.storyAssetId}`).join('; '):prompt;
  const imagePreflight=await this.reviewImageSubmission(input,plan,{
   positive:fullPrompt,negative:'',references:refs.map(({assetId,sha256,name})=>({assetId,sha256,name,used:true})),
   model,protocol:plan.protocol,referenceMode:refs.length?'cloud-image-edit':'text-only',aspect:input.aspect,size:compatibleSize(input.aspect)
  },guard,ctx,promptSource?.presetInput==='direct'?input.creativePreset:undefined);
  guard.assertCurrent();
  let options,route,request;
  if(refs.length){
   const form=new FormData();form.set('model',model);form.set('prompt',fullPrompt);
   for(const ref of refs)form.append('image[]',new Blob([fs.readFileSync(ref.path)],{type:/\.jpe?g$/i.test(ref.path)?'image/jpeg':/\.webp$/i.test(ref.path)?'image/webp':'image/png'}),path.basename(ref.path));
   form.set('n','1');form.set('size',compatibleSize(input.aspect));route='/images/edits';
   options={method:'POST',headers:await this.providers.headers('image'),body:form};
   request={model:form.get('model'),prompt:form.get('prompt'),n:form.get('n'),size:form.get('size'),references:refs.map(ref=>({assetId:ref.assetId,sha256:ref.sha256}))};
  }else{
   const body={model,prompt:fullPrompt,n:1,size:compatibleSize(input.aspect)};route='/images/generations';
   options={method:'POST',headers:{...await this.providers.headers('image'),'Content-Type':'application/json'},body:JSON.stringify(body)};request=JSON.parse(options.body);
  }
  guard.assertCurrent();
  const clientId=crypto.randomUUID(),modelExecution=imageModelExecution(imagePreflight||input,plan,request.model,graphSignature({route,request}),{clientId,promptHash:promptHash(request.prompt),...(promptSource?{promptSource}:{})});
  const remote={kind:'story-compatible-image-v1',baseUrl:base,clientId,submissionState:'submitting',input,model,request:{method:'POST',route,...request},modelExecution,...(imagePreflight?{imagePreflight}:{}),references:refs.map(({path,...ref})=>ref)};
  try{ctx.remote?.('',remote);if(ctx.assertImageSource)guard.assertCurrent();}
  catch(error){error.submissionNotStarted=true;throw error;}
  let response;
  try{
  try{response=await (await this.providers.request(base+route,options,ctx)).json();}catch(error){throw submissionFailure(error);}
  const image=response.data?.[0],output=path.join(directory,'result.png');
  if(typeof image?.b64_json!=='string'&&typeof image?.url!=='string')throw unknown(Error('云端图片服务未返回可读取的图片，提交可能已执行，不能自动重交'));
  const completed={...modelExecution,phase:'completed',providerRequestId:typeof response.id==='string'?response.id:'',...(typeof response.model==='string'&&response.model.trim()?{returnedModel:response.model}:{})};
  remote.modelExecution=completed;remote.submissionState='completed';
  ctx.remote?.(response.id||clientId,{...remote,submissionState:'completed',modelExecution:completed});
  if(typeof image.b64_json==='string')fs.writeFileSync(output,Buffer.from(image.b64_json,'base64'));
  else await this.download(image.url,output,base,ctx,'image');
  return await this.fitImageAndRegister(output,input,{protocol:'compatible',model,requestId:response.id||clientId,modelExecution:completed,...(imagePreflight?{imagePreflight}:{}),referenceMode:refs.length?'cloud-image-edit':'text-only',references:remote.references,usedReferenceAssetIds:refs.map(ref=>ref.assetId),usedStoryAssetIds:refs.map(ref=>ref.storyAssetId).filter(Boolean),unusedVisualReferenceAssetIds:[]},directory,ctx);
  }catch(error){
   // 已返回图片的后处理错误沿用完成凭据，不能倒写成模型生成失败。
   if(remote.modelExecution.phase==='completed')localResultError(error,{stage:'local-image-processing'});
   if(!error.remoteConfirmed&&!error.submissionNotStarted)error.unknown=true;
   recordModelFailure(remote,response?.id||(remote.submissionState==='completed'?clientId:''),error,ctx,response?.model);throw error;
  }
 }
 async fitImageAndRegister(file,input,details,directory,ctx){
  const [width,height]=canvas(input.aspect),output=path.join(directory,'validated.png');
  const data=await this.probe(file,ctx),stream=data.streams.find(row=>row.codec_type==='video');
  if(!stream?.width||!stream?.height)throw Error('模型返回的图片没有有效画面尺寸');
  const sourceImage={width:stream.width,height:stream.height,sha256:hash(file)};
  const fit=details.protocol==='compatible'&&input.target?.kind==='shot'?'blur':'contain';
  const filter=referenceImageFilter(stream.width,stream.height,width,height,fit);
  await runProcess(this.media.binaries().ffmpeg,['-v','error','-y','-i',file,'-vf',filter,'-frames:v','1','-update','1',output],{signal:ctx.signal});
  if(hash(file)!==sourceImage.sha256)throw Error('原始图片在画幅适配期间已变化，未登记结果');
  if(details.imagePreflight){
   const {promptCompilation,promptExpertReview:preflight}=details.imagePreflight;
   const execution=details.modelExecution,outputHash=hash(output);
   const review=reviewPromptExpert(preflight,{modelExecuted:execution?.phase==='completed',outputHash,mediaChecks:[{label:'画幅适配与媒体解码',passed:true}],manualReview:false});
   review.executionReceipt={
    phase:'image-generation',model:execution?.returnedModel||execution?.submittedModel||'',protocol:execution?.protocol||'',
    requestId:details.promptId||details.requestId||'',requestHash:execution?.requestHash||'',
    ...(typeof execution?.promptHash==='string'?{promptHash:execution.promptHash}:{}),
    ...(Number.isInteger(execution?.promptSource?.compilerVersion)?{promptCompilerVersion:execution.promptSource.compilerVersion}:{}),
    ...(Array.isArray(execution?.promptSource?.skills)?{skillSources:structuredClone(execution.promptSource.skills)}:{}),
    outputHash
   };
   input={...input,promptCompilation,promptExpertReview:review};
  }
  return this.register(output,'image',input,{...details,...(input.generationPlan?{generationPlan:input.generationPlan}:{}),sourceImage,fitPolicy:fit==='blur'?'aspect-fit-blurred-extension':'aspect-fit-black-pad'},ctx);
 }
 async legacyShotPadding(asset,ref,aspect,directory,ctx){
  const evidence=asset.storyGeneration;
  if(asset.origin!=='story-image'||evidence?.protocol!=='compatible'||evidence.target?.kind!=='shot'||
   evidence.fitPolicy!=='aspect-fit-black-pad'||evidence.outputSha256!==ref.sha256)return null;
  const [width,height]=canvas(aspect);
  const stream=(await this.probe(ref.path,ctx)).streams.find(row=>row.codec_type==='video');
  if(stream?.width!==width||stream.height!==height)return null;
  const [requestedWidth,requestedHeight]=compatibleSize(aspect).split('x').map(Number);
  const scale=Math.min(width/requestedWidth,height/requestedHeight);
  const contentWidth=Math.round(requestedWidth*scale),contentHeight=Math.round(requestedHeight*scale);
  const x=Math.floor((width-contentWidth)/2),y=Math.floor((height-contentHeight)/2);
  if(Math.max(x,y)<16)return null;
  // 只移除符合旧版补边尺寸的纯黑像素，并逐边确认画面确实延伸到预计边界。
  const raw=path.join(directory,ref.role+'.rgb');
  await runProcess(this.media.binaries().ffmpeg,['-v','error','-y','-i',ref.path,'-frames:v','1','-pix_fmt','rgb24','-f','rawvideo',raw],{signal:ctx.signal});
  const pixels=fs.readFileSync(raw);
  fs.rmSync(raw);
  if(pixels.length!==width*height*3)return null;
  let left=false,right=false,top=false,bottom=false;
  for(let row=0,offset=0;row<height;row++){
   for(let col=0;col<width;col++,offset+=3){
    if(!(pixels[offset]||pixels[offset+1]||pixels[offset+2]))continue;
    if(col<x||col>=x+contentWidth||row<y||row>=y+contentHeight)return null;
    left||=col===x;
    right||=col===x+contentWidth-1;
    top||=row===y;
    bottom||=row===y+contentHeight-1;
   }
  }
  return left&&right&&top&&bottom?{x,y,width:contentWidth,height:contentHeight}:null;
 }
 async video(input,ctx={}){this.assertCommerceInput(input);
  input={...input,promptCompilerVersion:PROMPT_COMPILER_VERSION};
  const audio=this.audioPlanInput(input);if(audio&&(this.config().storyVideoProtocol||'comfy-h3')!=='comfy-h3')throw sourceError('所选协议不能消费角色声音计划');
  assertDialogueProtocol(input.nativeDialogue,this.config().storyVideoProtocol||'comfy-h3');
  validPrompt(input);videoDuration(input);validateVideoControls({videoSeed:input.seed});
  if((this.config().storyVideoProtocol||'comfy-h3')==='comfy-wan22')return this.wanVideo(input,ctx);
  if(input.referenceMode==='assets')return this.referenceVideo(input,ctx);
  const asset=this.store.asset(input.image?.assetId);if(asset.type!=='image')throw Error('请先选用当前镜头已确认的图片');
  const config=this.config(),protocol=config.storyVideoProtocol||'comfy-h3';ctx.signal?.throwIfAborted();
  if(protocol==='bridge'){if(input.lastFrame||input.seed!==undefined)throw Error('当前云端视频桥未声明支持尾帧或固定种子，请清除这两项或切换本地H3；未提交任务');return this.cloudVideo(input,asset,ctx);}
  if(protocol!=='comfy-h3')throw Error('未知非口播视频协议');
  const last=input.lastFrame?this.store.asset(input.lastFrame.assetId):null;if(last&&last.type!=='image')throw Error('尾帧必须是图片素材');
  const base=localBase(config.storyVideoBaseUrl||'http://127.0.0.1:8188'),tag=crypto.randomUUID(),model=config.storyVideoModel||DEFAULT_H3;
  if(model!==DEFAULT_H3)throw Error('当前本地非口播视频图仅支持MiniMax H3 FL2VA，其他UNET不能作为该模型替换');
  const refs=[{assetId:asset.id,path:asset.path,sha256:hash(asset.path),role:'first-frame'},...(last?[{assetId:last.id,path:last.path,sha256:hash(last.path),role:'last-frame'}]:[])];
  for(const ref of refs){
   if(input.keyframeSha256&&input.keyframeSha256[ref.role==='first-frame'?'first':'last']!==ref.sha256)throw Error('首尾帧与提交前冻结内容不一致，未提交任务');
  }
  const compiledPrompt=boundExecutionPrompt(input,h3Prompt(input)),promptExecution=promptExecutionEvidence(input,compiledPrompt,'h3-image-to-video'),referenceMode=last?'first-last-frame':'first-frame';
  const directory=fs.mkdtempSync(path.join(this.store.outputDir(),'.story-video-input-')),uploaded=[];
  try{
   if(last){const info=await this.comfy.json(base,'/object_info',{},ctx);this.assertCommerceInput(input);if(!info.MiniMaxH3ImageToVideo?.input?.optional?.last_frame)throw Error('当前本地H3节点不支持尾帧，请更新节点或清除尾帧；未提交任务');}
   ctx.assertVideoSource?.();
   const [width,height]=canvas(input.aspect,true),files=[];
   for(const [i,ref]of refs.entries()){
    const source=i?last:asset,image=path.join(directory,i?'last-frame.png':'first-frame.png');
    const sourceCrop=await this.legacyShotPadding(source,ref,input.aspect,directory,ctx);
    const generation=source.storyGeneration;
    const alreadyExtended=source.origin==='story-image'&&generation?.protocol==='compatible'&&
     generation.target?.kind==='shot'&&generation.fitPolicy==='aspect-fit-blurred-extension'&&generation.outputSha256===ref.sha256;
    const fit=sourceCrop||alreadyExtended?'blur':'contain';
    const prefix=sourceCrop?`crop=${sourceCrop.width}:${sourceCrop.height}:${sourceCrop.x}:${sourceCrop.y},`:'';
    const filter=referenceImageFilter(width,height,width,height,fit);
    await runProcess(this.media.binaries().ffmpeg,['-v','error','-y','-i',ref.path,'-vf',prefix+filter,'-frames:v','1','-update','1',image],{signal:ctx.signal});
    this.assertCommerceInput(input);if(hash(ref.path)!==ref.sha256)throw Error('首尾帧图片在准备期间已变化，请重新生成');
    ref.prepared={width,height,sha256:hash(image),fit,...(sourceCrop?{sourceCrop}:{})};
    files.push(image);
   }
   const preflight=await this.reviewH3Submission(input,{base,model,mode:referenceMode,refs,prompt:compiledPrompt},ctx);
   input=preflight.input;
   for(const [i,ref]of refs.entries()){
    const image=files[i];
    preflight.assertCurrent?.();
    if(hash(image)!==ref.prepared.sha256||hash(ref.path)!==ref.sha256)throw Error('首尾帧图片在审核后已变化，未上传');
    const result=await this.comfy.upload(base,image,'superip-story/'+tag,ctx);this.assertCommerceInput(input);
    if(hash(image)!==ref.prepared.sha256)throw Error('首尾帧图片在上传期间已变化，未提交任务');
    if(result.sha256!==ref.prepared.sha256||result.type!=='input')throw Error('首尾帧上传凭据与已准备图片不符，未提交任务');
    uploaded.push(result.subfolder+'/'+result.name);
   }
   for(const ref of refs)if(hash(ref.path)!==ref.sha256)throw Error('首尾帧图片在上传期间已变化，未提交任务');
   const seed=input.seed??crypto.randomInt(0,4294967296),graph=videoGraph({input,image:uploaded[0],lastImage:uploaded[1],model,seed,prefix:'superip-story/'+tag,prompt:compiledPrompt});
   return await this.executeComfy({kind:'story-comfy-video-v1',baseUrl:base,clientId:tag,graph,graphSha256:graphSignature(graph),input,model,referenceMode,references:refs.map(({path,...ref})=>ref),promptExecution,outputNode:'16',mediaKind:'video',submissionState:'submitting'},ctx,'',preflight.assertCurrent);
  }finally{fs.rmSync(directory,{recursive:true,force:true});}
 }
 async referenceVideo(input,ctx={}){
  const config=this.config(),protocol=config.storyVideoProtocol||'comfy-h3';
  if(protocol!=='comfy-h3')throw Error('资产参考视频仅支持本地H3 REF2VA，请切换本地协议；未提交任务');
  if(input.lastFrame)throw Error('资产参考模式不支持尾帧，请切换首尾帧模式；未提交任务');
  if(input.image?.assetId)throw Error('资产参考模式不能同时指定固定首帧，请使用参考资产绑定；未提交任务');
  if(!Array.isArray(input.references)||input.references.length<1||input.references.length>9)throw Error('H3资产参考模式需要1至9张已确认参考图片');
  const ids=input.references.map(ref=>ref?.assetId);
  if(ids.some(id=>typeof id!=='string'||!id.trim())||new Set(ids).size!==ids.length)throw Error('参考图片ID无效或重复，请检查资产绑定；未提交任务');
  const refs=this.refs(input);
  for(const [index,ref]of refs.entries())if(input.references[index].sha256&&input.references[index].sha256!==ref.sha256)throw Error('参考图片与提交前冻结内容不一致，未提交任务');
  ctx.signal?.throwIfAborted();
  const base=localBase(config.storyVideoBaseUrl||'http://127.0.0.1:8188'),info=await this.comfy.json(base,'/object_info',{},ctx),checked=inspectReferenceVideoModels(info,config);this.assertCommerceInput(input);
  if(!checked.ready)throw Object.assign(Error('H3资产参考工作流不可用（'+base+'）：'+[...checked.missingNodes,...checked.missingModels,...checked.invalidOptions].join('、')),{stopBatch:true,environmentFailure:true});
  const audio=this.audioPlanInput(input),audioGuard=()=>this.assertAudioBindings(input);
  if(audio&&!checked.audio.supported)throw Object.assign(Error('H3角色声音参考不可用：'+[...checked.audio.missingNodes,...checked.audio.missingModels,...checked.audio.invalidOptions].join('、')),{stopBatch:true,environmentFailure:true});
  // 声音事实必须来自原冻结文件的真实探测与完整解码；异步阶段同时复核当前角色关联。
  const audioFacts=audio?await this.audioReferences.verifyFrozen(audio,{...ctx,guard:audioGuard}):undefined;
  if(audio)this.assertAudioCurrent(input,audioFacts);
  const model=checked.selected,compiledPrompt=boundExecutionPrompt(input,referenceVideoPrompt(input,refs)),promptExecution=promptExecutionEvidence(input,compiledPrompt,'h3-reference-to-video');
  const preflight=await this.reviewH3Submission(input,{base,model,mode:'assets',refs,prompt:compiledPrompt},ctx);
  input=preflight.input;
  const tag=crypto.randomUUID(),uploaded=[],uploadedAudios=[],audioReferences=[];
  for(const ref of refs){
   ctx.signal?.throwIfAborted();audioGuard();const data=await this.probe(ref.path,ctx),stream=data.streams.find(row=>row.codec_type==='video');this.assertCommerceInput(input);audioGuard();
   if(!stream||!Number.isInteger(stream.width)||!Number.isInteger(stream.height)||stream.width<16||stream.height<16||stream.width*stream.height>33554432)throw Error('参考图片尺寸无效或过大，未提交任务');
   if(hash(ref.path)!==ref.sha256)throw Error('参考图片在检查期间已变化，未提交任务');
   preflight.assertCurrent?.();
   const result=await this.comfy.upload(base,ref.path,'superip-story/'+tag,ctx);
   this.assertCommerceInput(input);audioGuard();
   if(result.sha256!==ref.sha256||result.type!=='input')throw Error('H3参考图片上传凭据与冻结素材不一致，未提交生成');
   uploaded.push(result.subfolder+'/'+result.name);
  }
  for(const item of audio?.items||[]){
   ctx.signal?.throwIfAborted();audioGuard();const material=this.audioReferences.material(item.referenceSampleId);
   preflight.assertCurrent?.();
   const result=await this.comfy.upload(base,material.path,'superip-story/'+tag,ctx);this.assertCommerceInput(input);audioGuard();
   if(result.sha256!==item.referenceSha256||result.type!=='input')throw sourceError('实际声音上传回执与冻结执行样本SHA不符');
   const uploadedPath=result.subfolder+'/'+result.name;uploadedAudios.push(uploadedPath);audioReferences.push({...item,name:result.name,subfolder:result.subfolder,type:result.type,uploadedPath,uploadSha256:result.sha256});
  }
  for(const ref of refs)if(hash(ref.path)!==ref.sha256)throw Error('参考图片在上传期间已变化，未提交任务');
  if(audio)this.assertAudioCurrent(input,audioFacts);
  ctx.signal?.throwIfAborted();const graph=referenceVideoGraph({input,images:uploaded,audios:uploadedAudios,references:refs,model,seed:input.seed??crypto.randomInt(0,4294967296),prefix:'superip-story/'+tag,prompt:compiledPrompt});
  return this.executeComfy({kind:'story-comfy-video-v1',baseUrl:base,clientId:tag,graph,graphSha256:graphSignature(graph),input,model,referenceMode:'assets',references:refs.map(({path,...ref})=>ref),...(audio?{audioReferencePlan:audio,audioReferenceHash:audioReferenceHash(audio),audioReferences}:{}),usedReferenceAssetIds:refs.map(ref=>ref.assetId),usedStoryAssetIds:refs.map(ref=>ref.storyAssetId).filter(Boolean),unusedVisualReferenceAssetIds:[],promptExecution,referenceLimitation:'多图资产参与H3参考生成；不固定首尾帧，仍需人工检查主体及商品一致性'+(audio?'；角色音色仅作参考，实际听感尚未验收':''),outputNode:'16',mediaKind:'video',submissionState:'submitting'},ctx,'',preflight.assertCurrent);
 }
 async wanVideo(input,ctx={}){
  const {WAN_DEFAULTS,validateWanInput,wanCanvas,wanFrameLength,wanGraph,inspectWanModels}=require('./story-wan.cjs');
  validateWanInput(input);ctx.signal?.throwIfAborted();
  const config=this.config(),weights={architecture:'wan22-ti2v-5b',model:config.storyWanModel||WAN_DEFAULTS.storyWanModel,clip:config.storyWanClip||WAN_DEFAULTS.storyWanClip,vae:config.storyWanVae||WAN_DEFAULTS.storyWanVae};
  if(input.wanRecipe&&graphSignature(input.wanRecipe)!==graphSignature(weights))throw Error('Wan模型配方在指令准备期间已变化，未提交生成');
  const asset=this.store.asset(input.image?.assetId);if(asset.type!=='image')throw Error('请先选用当前镜头已确认的首帧图片');
  const reference={assetId:asset.id,role:'first-frame',sha256:hash(asset.path)};
  if(input.firstFrameSha256&&reference.sha256!==input.firstFrameSha256)throw Error('Wan首帧在指令准备期间已变化，未提交生成');
  const base=localBase(config.storyVideoBaseUrl||'http://127.0.0.1:8188'),checked=inspectWanModels(await this.comfy.json(base,'/object_info',{},ctx),config);this.assertCommerceInput(input);
  if(!checked.ready)throw Error('Wan工作流不可用：'+[...checked.missingNodes,...checked.missingModels,...checked.invalidOptions].join('、'));
  const directory=fs.mkdtempSync(path.join(this.store.outputDir(),'.story-wan-input-')),tag=crypto.randomUUID(),size=wanCanvas(input.aspect);
  try{
   const file=path.join(directory,'first-frame.png');
   // 先等比补边到原生尺寸，避免节点内部居中裁掉商品；不拉伸原图。
   await runProcess(this.media.binaries().ffmpeg,['-v','error','-y','-i',asset.path,'-vf',`scale=${size.width}:${size.height}:force_original_aspect_ratio=decrease,pad=${size.width}:${size.height}:(ow-iw)/2:(oh-ih)/2,setsar=1`,'-frames:v','1','-update','1',file],{signal:ctx.signal});
   this.assertCommerceInput(input);if(hash(asset.path)!==reference.sha256)throw Error('Wan首帧在准备期间已变化，未提交生成');
   const uploaded=await this.comfy.upload(base,file,'superip-story/'+tag,ctx);this.assertCommerceInput(input);
   if(hash(asset.path)!==reference.sha256)throw Error('Wan首帧在上传期间已变化，未提交生成');
   const seed=input.seed??crypto.randomInt(0,4294967296),compiledPrompt=boundExecutionPrompt(input,validPrompt(input)),promptExecution=promptExecutionEvidence(input,compiledPrompt,'wan22-ti2v-5b'),graph=wanGraph({input,image:uploaded.subfolder+'/'+uploaded.name,weights,seed,prefix:'superip-story/'+tag,prompt:compiledPrompt});
   return await this.executeComfy({kind:'story-comfy-video-v1',engine:'wan22-ti2v-5b',videoProtocol:'comfy-wan22',baseUrl:base,clientId:tag,graph,graphSha256:graphSignature(graph),input,model:weights.model,architecture:weights.architecture,weights,recipeVersion:1,frameLength:wanFrameLength(input),nativeSize:size,referenceMode:'first-frame',references:[reference],usedReferenceAssetIds:[asset.id],usedStoryAssetIds:[],unusedVisualReferenceAssetIds:[],promptExecution,referenceLimitation:'Wan单首帧静音图生视频；不支持尾帧或多资产参考，商品结构与动态效果须人工验收',outputNode:'16',mediaKind:'video',submissionState:'submitting'},ctx);
  }finally{fs.rmSync(directory,{recursive:true,force:true});}
 }
 async executeComfy(remote,ctx={},existingId='',assertSubmission){
  const {baseUrl:base,graph,clientId}=remote;let promptId=existingId,observer,submissionStarted=false;
  ctx.signal?.throwIfAborted();
  try{
   // 恢复沿用原图和冻结来源，不要求当前角色仍绑定旧声音。
   assertH3Preflight(remote);
   this.assertAudioRemote(remote);
   if(!promptId)this.assertAudioBindings(remote.input);
   observer=await this.comfy.observe(remote,ctx);
   if(!promptId){
    ctx.signal?.throwIfAborted();this.assertCommerceInput(remote.input);
    assertSubmission?.();
    if(remote.referenceMode==='assets'||remote.engine==='wan22-ti2v-5b')this.assertRegisteredSources(remote.input,{references:remote.references});
    this.assertAudioBindings(remote.input);
    if(remote.kind==='story-comfy-image-v1'&&remote.input?.generationPlan){
     const plan=this.assertImagePlanCurrent(remote.input.generationPlan),actualModel=plan.architecture==='sdxl'?graph['1']?.inputs?.ckpt_name:graph['1']?.inputs?.unet_name;
     if(plan.protocol!=='comfy'||base!==plan.baseUrl||remote.model!==actualModel||remote.architecture!==plan.architecture||remote.graphSha256!==graphSignature(graph)||plan.architecture==='z-image-turbo'&&(graph['2']?.inputs?.clip_name!==plan.weights.clip||graph['3']?.inputs?.vae_name!==plan.weights.vae))throw Object.assign(Error('实际图片提交图或路由与冻结计划不一致，未提交生成'),{stopBatch:true});
     const promptNode=plan.architecture==='z-image-turbo'?graph['4']:graph['2'],actualPrompt=promptNode?.inputs?.text;
     remote={...remote,modelExecution:imageModelExecution(remote.imagePreflight||remote.input,plan,actualModel,remote.graphSha256,{clientId,...(typeof actualPrompt==='string'?{promptHash:promptHash(actualPrompt)}:{}),...(remote.promptSource?{promptSource:remote.promptSource}:{})})};
    }
    // 只在新提交时从实际 H3 节点核对模型与提示词，历史任务恢复沿用原记录。
    if(remote.kind==='story-comfy-video-v1'&&!remote.modelExecution){
     const protocol=remote.videoProtocol||'comfy-h3';
     const execution={version:'story-video-model-execution-v1',protocol,...modelRoute({protocol,baseUrl:base}),
      requestedModel:remote.model||'',submittedModel:remote.model||'',requestHash:remote.graphSha256,phase:'submitting',status:'unknown'};
     if(protocol==='comfy-h3'&&remote.promptExecution){
      const actualPrompt=graph['6']?.inputs?.prompt;
      if(typeof actualPrompt!=='string'||promptHash(actualPrompt)!==remote.promptExecution.promptHash||
       graph['1']?.inputs?.unet_name!==remote.model||graphSignature(graph)!==remote.graphSha256){
       throw Error('H3 实际提交图与模型或提示词凭据不一致，未提交生成');
      }
      execution.promptHash=remote.promptExecution.promptHash;
      if(Number.isInteger(remote.input.promptCompilerVersion))execution.promptCompilerVersion=remote.input.promptCompilerVersion;
      if(remote.input.videoPromptSource)execution.promptSource=structuredClone(remote.input.videoPromptSource);
     }
     remote={...remote,modelExecution:execution};
    }
    remote={...remote,workflow:workflowReceipt(remote)};
    ctx.remote?.('',remote);this.assertCommerceInput(remote.input);this.assertAudioRemote(remote);this.assertAudioBindings(remote.input);
    if(ctx.assertImageSource||ctx.assertVideoSource)assertSubmission?.();
    assertH3Preflight(remote);
    submissionStarted=true;ctx.remoteRecorded=true;promptId=await this.comfy.submit(base,graph,clientId,ctx);
   }
   remote={...remote,submissionState:'accepted',statusUrl:base+'/history/'+promptId,...(remote.modelExecution?{modelExecution:{...remote.modelExecution,phase:'accepted',status:'accepted',promptId}}:{})};
   ctx.remote?.(promptId,remote);observer.bind(promptId);return await this.waitComfy(promptId,remote,ctx,observer);
  }catch(error){
   if(!promptId&&!submissionStarted){error.submissionNotStarted=true;}
   if(ctx.signal?.aborted&&promptId&&!error.localProcessing){
    try{await this.comfy.json(base,'/queue',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({delete:[promptId]})});await this.comfy.json(base,'/interrupt',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({prompt_id:promptId})});}catch{}
    error.unknown=true;
   }else if(promptId&&!error.remoteConfirmed)error.unknown=true;
   recordModelFailure(remote,promptId,error,ctx);
   throw error;
  }finally{observer?.close();}
 }
 async waitComfy(promptId,remote,ctx,observer){
  const deadline=Date.now()+45*60*1000;
  while(Date.now()<deadline){
   ctx.signal?.throwIfAborted();observer?.check();
   const history=await this.comfy.json(remote.baseUrl,'/history/'+encodeURIComponent(promptId),{},ctx),item=history[promptId];
   if(['error','cancelled'].includes(item?.status?.status_str)){
    const cancelled=item.status.status_str==='cancelled'||(item.status.messages||[]).some(row=>row?.[0]==='execution_interrupted');
    throw Object.assign(Error('本地模型已确认生成'+(cancelled?'取消':'失败')+'：'+JSON.stringify(item.status.messages||[]).slice(-1500)),{remoteConfirmed:true,remoteStatus:cancelled?'cancelled':'failed',evidence:{promptId,graphSha256:remote.graphSha256,remoteStatus:cancelled?'cancelled':'failed',historyStatus:structuredClone(item.status)}});
   }
   if(item?.status?.status_str==='success'){
    const completed={...remote,submissionState:'completed',remoteStatus:'succeeded',...(remote.modelExecution?{modelExecution:{...remote.modelExecution,phase:'completed',status:'completed'}}:{})};
    try{ctx.remote?.(promptId,completed);}catch(error){throw localResultError(error,{promptId,graphSha256:remote.graphSha256,stage:'completed-state-record'});}
    const result=item.outputs?.[remote.outputNode],candidates=[...(result?.images||[]),...(result?.videos||[])],file=candidates.find(row=>row.type==='output'&&(remote.mediaKind==='image'?/\.(png|jpe?g|webp)$/i.test(row.filename):/\.(mp4|webm|mov)$/i.test(row.filename)));
    if(!file)throw Object.assign(Error('本地模型完成但没有对应媒体输出，保留原任务供查询'),{unknown:true,localProcessing:true,remoteStatus:'succeeded',evidence:{promptId,graphSha256:remote.graphSha256,remoteStatus:'succeeded',stage:'output-selection'}});
    try{observer?.collecting();}catch(error){throw localResultError(error,{promptId,graphSha256:remote.graphSha256,stage:'collection-activity-record'});}return this.collectComfy(file,promptId,completed,ctx);
   }
   await sleep(1000,undefined,{signal:ctx.signal});
  }
  throw unknown(Error('本地模型仍未返回最终结果，请查询原任务，不能重新提交'));
 }
 async collectComfy(result,promptId,remote,ctx={}){
  let directory;
  try{
   // 进入此方法意味着原history已成功；下载、来源、解码与登记错误都属于本地收片边界。
   this.assertAudioRemote(remote);
   if(remote.input.audioReferencePlan)await this.audioReferences.verifyFrozen(remote.input.audioReferencePlan,ctx);
   directory=fs.mkdtempSync(path.join(this.store.outputDir(),'.story-result-'));
   const extension=remote.mediaKind==='image'?'.png':'.mp4',file=path.join(directory,'original'+extension),query=new URLSearchParams({filename:result.filename,subfolder:result.subfolder||'',type:result.type}),response=await this.comfy.request(remote.baseUrl,'/view?'+query,{},ctx);
   if(!response.ok)throw Error('模型产物下载失败：HTTP '+response.status);
   fs.writeFileSync(file,Buffer.from(await response.arrayBuffer()));
   const details={
    ...(remote.modelExecution?{modelExecution:remote.modelExecution}:{}),
    protocol:remote.mediaKind==='image'?'comfy':remote.videoProtocol||'comfy-h3',
    ...(remote.engine?{engine:remote.engine,recipeVersion:remote.recipeVersion,frameLength:remote.frameLength,nativeSize:remote.nativeSize,silentVideo:true}:{}),
    model:remote.model,architecture:remote.architecture,weights:remote.weights,promptId,clientId:remote.clientId,graphSha256:remote.graphSha256,
    ...(remote.workflow?{workflow:structuredClone(remote.workflow)}:{}),
    seed:remote.graph?.['8']?.inputs?.noise_seed??remote.graph?.['5']?.inputs?.seed??remote.graph?.['9']?.inputs?.seed,
    referenceMode:remote.referenceMode,references:remote.references,
    ...(remote.input.audioReferencePlan?{audioReferencePlan:audioReferenceProjection(remote.input.audioReferencePlan),audioReferenceHash:remote.input.audioReferenceHash,audioReferences:structuredClone(remote.audioReferences)}:{}),
    usedReferenceAssetIds:remote.usedReferenceAssetIds||[],usedStoryAssetIds:remote.usedStoryAssetIds||[],unusedVisualReferenceAssetIds:remote.unusedVisualReferenceAssetIds||[],
    referenceLimitation:remote.referenceLimitation||'',sourceOutputSha256:hash(file),
    ...(remote.mediaKind==='image'&&remote.referenceSettings?{imageReferenceSettings:remote.referenceSettings}:{}),
    ...((remote.mediaKind==='image'&&remote.imagePromptCompilation)||remote.input.imagePromptCompilation?{imagePromptCompilation:remote.mediaKind==='image'&&remote.imagePromptCompilation||remote.input.imagePromptCompilation}:{}),
    ...(remote.input.promptCompilation?{promptCompilation:remote.input.promptCompilation}:{}),
    ...(remote.input.promptExpertReview?{promptExpertReview:remote.input.promptExpertReview}:{}),
    ...(remote.promptExecution?{promptExecution:structuredClone(remote.promptExecution)}:{}),
    ...(remote.imageEditing?{imageEditing:remote.imageEditing}:{}),
    ...(remote.imagePreflight?{imagePreflight:remote.imagePreflight}:{}),
    ...(remote.input.productIntroduction?{productIntroduction:remote.input.productIntroduction,generationDuration:videoDuration(remote.input).generated,plannedDuration:remote.input.duration}:{})
   };
   if(remote.mediaKind==='image')return await this.fitImageAndRegister(file,remote.input,details,directory,ctx);
   const data=await this.probe(file,ctx),stream=data.streams.find(row=>row.codec_type==='video');
   if(!stream||Number(data.format?.duration)+.06<remote.input.duration)throw Error('模型视频不足计划时长，未补静帧或循环冒充');
   const output=path.join(directory,'planned.mp4'),wan=remote.engine==='wan22-ti2v-5b',size=remote.nativeSize;
   if(wan&&(!size||![size.outputWidth,size.outputHeight].every(Number.isSafeInteger)))throw Error('Wan原任务缺少冻结的输出尺寸，未登记视频');
   const filter=remote.referenceMode==='first-last-frame'?'setpts='+remote.input.duration+'/'+Number(data.format.duration)+'*(PTS-STARTPTS),fps=24,setsar=1':wan?'scale='+size.outputWidth+':'+size.outputHeight+':force_original_aspect_ratio=decrease,pad='+size.outputWidth+':'+size.outputHeight+':(ow-iw)/2:(oh-ih)/2,fps=24,setsar=1':'fps=24,setsar=1';
   await runProcess(this.media.binaries().ffmpeg,['-v','error','-y','-i',file,'-map','0:v:0','-map','0:a?','-t',String(remote.input.duration),'-vf',filter,...(remote.referenceMode==='first-last-frame'&&data.streams.some(row=>row.codec_type==='audio')?['-af','atempo='+Number(data.format.duration)/remote.input.duration]:[]),'-c:v','libx264','-preset','veryfast','-crf','19','-pix_fmt','yuv420p','-c:a','aac','-movflags','+faststart',output],{signal:ctx.signal});
   return await this.register(output,'video',remote.input,{...details,frameGridPolicy:wan?'Wan-4k+1-generated-surplus-trimmed-to-planned-duration':remote.referenceMode==='first-last-frame'?'H3-full-keyframe-timeline-retimed-to-planned-duration':'H3-17k+5-generated-surplus-trimmed-to-planned-duration',sourceDuration:Number(data.format.duration)},ctx);
  }catch(error){
   throw localResultError(error,{promptId,clientId:remote.clientId,graphSha256:remote.graphSha256,stage:'local-result-processing'});
  }finally{if(directory)fs.rmSync(directory,{recursive:true,force:true});}
 }
 async download(url,file,base,ctx={},capability='image'){const target=absoluteUrl(url),headers=new URL(target).origin===new URL(base).origin?await this.providers.headers(capability):{};const response=await this.providers.request(target,{headers},ctx);fs.writeFileSync(file,Buffer.from(await response.arrayBuffer()));}
 async cloudVideo(input,image,ctx={}){
  const config=this.config(),base=absoluteUrl(config.storyVideoBaseUrl||''),clientId=crypto.randomUUID(),model=config.storyVideoModel||'',compiledPrompt=boundExecutionPrompt(input,h3Prompt(input)),promptExecution=promptExecutionEvidence(input,compiledPrompt,'video-bridge');
  const remote={kind:'story-video-bridge-v1',baseUrl:base,clientId,input,model,promptExecution,modelExecution:{version:'story-video-model-execution-v1',protocol:'bridge',...modelRoute({protocol:'bridge',baseUrl:base}),requestedModel:model,submittedModel:model,phase:'submitting'},referenceMode:'first-frame',references:[{assetId:image.id,sha256:hash(image.path)}],submissionState:'submitting'};
  ctx.remote?.('',remote);
  const form=new FormData();form.set('model',remote.model);form.set('clientId',clientId);form.set('prompt',compiledPrompt);form.set('duration',String(videoDuration(input).generated));form.set('aspect',input.aspect||'9:16');form.set('image',new Blob([fs.readFileSync(image.path)]),image.name||path.basename(image.path));
  let result;try{const headers=await this.providers.headers('video');this.assertCommerceInput(input);result=await (await this.providers.request(base,{method:'POST',headers,body:form},ctx)).json();}catch(error){submissionFailure(error);recordModelFailure(remote,'',error,ctx);throw error;}
  const id=result.jobId||'',next={...remote,statusUrl:result.statusUrl||'',submissionState:'accepted',modelExecution:{...remote.modelExecution,phase:'accepted',...(typeof result.model==='string'&&result.model.trim()?{returnedModel:result.model}:{})}};
  ctx.remote?.(id||clientId,next);return this.waitBridge(result,id,next,ctx);
 }
 async waitBridge(initial,id,remote,ctx={}){
  let result=initial,localProcessing=false,directory;
  const deadline=Date.now()+45*60*1000;
  try{
   while(['queued','running'].includes(result.status)){
    if(!id||!remote.statusUrl)throw Error('视频桥未返回任务ID或查询地址，请保留提交凭据');
    if(Date.now()>deadline)throw Error('视频桥尚未完成，请查询原任务');
    await sleep(1500,undefined,{signal:ctx.signal});
    const headers=new URL(absoluteUrl(remote.statusUrl)).origin===new URL(remote.baseUrl).origin?await this.providers.headers('video'):{};
    result=await (await this.providers.request(remote.statusUrl,{headers},ctx)).json();
    if(result.jobId!==undefined&&result.jobId!==id)throw Error('视频桥返回的任务ID与原提交不一致');
   }
   if(['failed','cancelled'].includes(result.status))throw Object.assign(Error(result.error||'视频桥确认任务失败或取消'),{remoteConfirmed:true,remoteStatus:result.status,evidence:{jobId:id,remoteStatus:result.status,response:structuredClone(result)}});
   if(result.status!==undefined&&result.status!=='succeeded')throw Error('视频桥返回未知状态，不能重新提交');
   localProcessing=result.status==='succeeded'||typeof result.videoUrl==='string';
   if(localProcessing){
    remote={...remote,submissionState:'completed',remoteStatus:'succeeded',...(remote.modelExecution?{modelExecution:{...remote.modelExecution,phase:'completed',status:'completed',...(typeof result.model==='string'&&result.model.trim()?{returnedModel:result.model}:{})}}:{})};
    ctx.remote?.(id||remote.clientId,remote);
   }
   if(typeof result.videoUrl!=='string')throw Error('视频桥没有返回实际视频地址');
   directory=fs.mkdtempSync(path.join(this.store.outputDir(),'.story-cloud-video-'));
   const file=path.join(directory,'video.mp4');await this.download(result.videoUrl,file,remote.baseUrl,ctx,'video');
   if(remote.input.productIntroduction){
    const data=await this.probe(file,ctx);
    if(Number(data.format?.duration)+.06<remote.input.duration)throw Error('产品镜头模型视频不足计划时长，不能补静帧或循环');
    const planned=path.join(directory,'planned.mp4');
    await runProcess(this.media.binaries().ffmpeg,['-v','error','-y','-i',file,'-map','0:v:0','-map','0:a?','-t',String(remote.input.duration),'-vf','fps=24,setsar=1','-c:v','libx264','-preset','veryfast','-crf','19','-pix_fmt','yuv420p','-c:a','aac','-movflags','+faststart',planned],{signal:ctx.signal});
    return await this.register(planned,'video',remote.input,{protocol:'bridge',model:remote.model,...(remote.modelExecution?{modelExecution:remote.modelExecution}:{}),...(remote.promptExecution?{promptExecution:structuredClone(remote.promptExecution)}:{}),jobId:id||remote.clientId,referenceMode:remote.referenceMode,references:remote.references,productIntroduction:remote.input.productIntroduction,generationDuration:videoDuration(remote.input).generated,sourceDuration:Number(data.format.duration),frameGridPolicy:'generated-surplus-trimmed-to-planned-duration'},ctx);
   }
   return await this.register(file,'video',remote.input,{protocol:'bridge',model:remote.model,...(remote.modelExecution?{modelExecution:remote.modelExecution}:{}),...(remote.promptExecution?{promptExecution:structuredClone(remote.promptExecution)}:{}),jobId:id||remote.clientId,referenceMode:remote.referenceMode,references:remote.references},ctx);
  }catch(error){
   if(localProcessing){
    localResultError(error,{jobId:id||remote.clientId,stage:'local-result-processing'});
   }else if(!error.remoteConfirmed)error.unknown=true;
   recordModelFailure(remote,id||remote.clientId,error,ctx,result.model);
   throw error;
  }finally{if(directory)fs.rmSync(directory,{recursive:true,force:true});}
 }
 async recover(run,ctx={}){const remote=run.remote;if(!remote?.kind?.startsWith('story-'))throw Error('不是可查询的非口播生成任务');if(remote.kind.startsWith('story-comfy-')){this.assertAudioRemote(remote);const id=run.remoteId||await this.comfy.discover(remote,ctx);if(typeof id!=='string'||!id.trim())throw unknown(Error('未查回唯一原任务ID，不能重新提交'));return this.executeComfy(remote,ctx,id);}if(remote.kind==='story-video-bridge-v1'){if(!run.remoteId||!remote.statusUrl)throw unknown(Error('视频桥没有提供原任务查询地址，需要服务商查回，不能直接重交'));return this.waitBridge({status:'running'},run.remoteId,remote,ctx);}throw unknown(Error('当前兼容图片协议没有标准任务查询接口；请联系服务端按clientId查回，不会自动重交'));}
 async confirmLost(run,ctx={}){
  const remote=run.remote;
  if(!remote?.kind||!['story-comfy-image-v1','story-comfy-video-v1'].includes(remote.kind))throw Error('仅支持确认本地 ComfyUI 图片或视频任务丢失');
  await this.comfy.assertMissing(run.remoteId,remote,ctx);
  return {status:'lost',message:'原任务在当前 ComfyUI 队列与历史中不存在，未找到可取回输出；已允许重新生成。'};
 }
 async compose(input,ctx={}){
  this.assertCommerceInput(input);
  canvas(input.aspect,true);if(!Array.isArray(input.shots)||!input.shots.length)throw Error('当前集没有可合成镜头');
  const hasSoundtrack=input.shots.some(shot=>shot.soundtrackPlan!=null),narrationId=input.narrationAssetId||input.narration?.assetId;
  if(hasSoundtrack&&(narrationId||input.productIntroduction))throw Error('单镜画外音不能与整集旁白或产品介绍同时合成');
  const {assertFrozenShotSpeech,verifyFrozenShotSpeech}=require('./story-shot-speech.cjs'),ids=new Set(),parts=[];
  for(const shot of input.shots){
   if(!shot.shotId||ids.has(shot.shotId)||!Number.isFinite(shot.duration)||shot.duration<=0)throw Error('镜头编号重复或计划时长无效');
   ids.add(shot.shotId);const asset=this.store.asset(shot.assetId);if(asset.type!=='video')throw Error('每个镜头都必须选用实际生成的视频');
   const sha256=hash(asset.path);if(shot.sha256&&shot.sha256!==sha256)throw Error('镜头视频与当前集冻结内容不一致，请重新合成');
   const data=await this.probe(asset.path,ctx),duration=Number(data.format?.duration);
   if(!data.streams.some(row=>row.codec_type==='video')||!Number.isFinite(duration)||Math.abs(duration-shot.duration)>.15)throw Error('镜头视频与计划时长不匹配，请重新生成后合成');
   if(hash(asset.path)!==sha256)throw Error('检查期间镜头视频已变化，未开始合成');
   let soundtrack;
   if(shot.soundtrackPlan){
    soundtrack=await verifyFrozenShotSpeech(this.store,shot.soundtrackPlan,shot.shotId,shot.duration,this.audioReferences,ctx);
    if(shot.soundtrackPlan.output.duration>duration)throw Error('单镜配音超过实际镜头时长，不能裁字、变速或缩短视频');
   }
   parts.push({...shot,path:asset.path,sha256,duration,hasAudio:data.streams.some(row=>row.codec_type==='audio'),...(soundtrack?{soundtrackPath:soundtrack.path}:{} )});
  }
  const total=parts.reduce((sum,row)=>sum+row.duration,0);let narration;
  if(narrationId){narration={...this.store.asset(narrationId)};narration.sha256=hash(narration.path);if(input.narration?.sha256&&input.narration.sha256!==narration.sha256)throw Error('旁白音频与当前集冻结内容不一致，请重新合成');const info=await this.probe(narration.path,ctx);if(!info.streams.some(row=>row.codec_type==='audio')||Math.abs(Number(info.format?.duration)-total)>.15)throw Error('上一步配音时长与当前集镜头总时长不匹配；请为本集准备对应配音，不能自动切分或裁剪');if(hash(narration.path)!==narration.sha256)throw Error('检查期间旁白音频已变化，未开始合成');}
  const directory=fs.mkdtempSync(path.join(this.store.outputDir(),'.story-compose-'));
  try{
   if(input.productIntroduction){const product=await require('./product-intro-compose.cjs').composeProductIntroduction(this,input,parts,narration,directory,ctx,hash);return await this.register(product.file,'video',{...input,prompt:'按商品介绍台词顺序合成真实动态镜头及原素材图标',duration:product.total},product.details,ctx);}
   const audioMix=input.audioMix;if(audioMix&&(audioMix.version!==1||!Number.isFinite(audioMix.originalAudioVolume)||audioMix.originalAudioVolume<0||audioMix.originalAudioVolume>1||audioMix.limiter!==.95))throw Error('镜头混音参数无效');
   const [width,height]=canvas(input.aspect,true),args=['-v','error','-y'],filters=[],streams=[];
   parts.forEach(part=>args.push('-i',part.path));
   let nextInput=parts.length;const narrationIndex=narration?nextInput++:-1;if(narration)args.push('-i',narration.path);
   const soundtrackIndexes=new Map();for(const part of parts)if(part.soundtrackPath){soundtrackIndexes.set(part.shotId,nextInput++);args.push('-i',part.soundtrackPath);}
   parts.forEach((part,i)=>{
    filters.push(`[${i}:v]setpts=PTS-STARTPTS,scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,fps=24,setsar=1,format=yuv420p[v${i}]`);
    if(part.soundtrackPath){
     // 先严格验证音频不长于本镜，再仅补足尾部静音；不接原声、不调速、不截取有效语音。
     filters.push(`[${soundtrackIndexes.get(part.shotId)}:a]asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,apad=whole_dur=${part.duration},atrim=duration=${part.duration}[a${i}]`);
    }else if(part.hasAudio)filters.push(`[${i}:a]asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo${audioMix?`,volume=${audioMix.originalAudioVolume}`:''},apad=whole_dur=${part.duration},atrim=duration=${part.duration}[a${i}]`);
    else filters.push(`anullsrc=r=48000:cl=stereo,atrim=duration=${part.duration},asetpts=PTS-STARTPTS[a${i}]`);
    streams.push(`[v${i}][a${i}]`);
   });
   filters.push(`${streams.join('')}concat=n=${parts.length}:v=1:a=1[outv][originala]`);
   if(narration)filters.push(`[${narrationIndex}:a]asetpts=PTS-STARTPTS,aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo[narration];[originala][narration]amix=inputs=2:duration=longest:normalize=0${audioMix?',alimiter=limit=0.95:level=disabled:latency=1':''}[outa]`);
   if(!narration&&audioMix)filters.push('[originala]alimiter=limit=0.95:level=disabled:latency=1[limiteda]');
   const output=path.join(directory,'episode.mp4');args.push('-filter_complex',filters.join(';'),'-map','[outv]','-map',narration?'[outa]':audioMix?'[limiteda]':'[originala]','-c:v','libx264','-preset','veryfast','-crf','19','-pix_fmt','yuv420p','-c:a','aac','-movflags','+faststart',output);
   for(const shot of input.shots)if(shot.soundtrackPlan)assertFrozenShotSpeech(this.store,shot.soundtrackPlan,shot.shotId,shot.duration);
   await runProcess(this.media.binaries().ffmpeg,args,{signal:ctx.signal});
   for(const part of parts)if(hash(part.path)!==part.sha256)throw Error('合成期间镜头视频已变化，未登记结果');
   const verifyInput={...input,prompt:'按当前集镜头顺序合成',duration:total};
   return await this.register(output,'video',verifyInput,{protocol:'local-ffmpeg-concat',model:'FFmpeg',shots:parts.map(({path,soundtrackPath,...part})=>part),narrationAssetId:narrationId||'',narrationSha256:narration?.sha256||'',...(audioMix?{audioMix}:{}),audioPolicy:hasSoundtrack?'replace-selected-shot-audio-with-generated-speech':audioMix?(narration?'scale-original-and-mix-matched-narration-with-limiter':'scale-original-with-limiter'):(narration?'preserve-original-and-mix-matched-narration':'preserve-original-with-silence-for-missing'),qualityAccepted:false},ctx);
  }finally{fs.rmSync(directory,{recursive:true,force:true});}
 }

}
module.exports={createImageGenerationPlan,createVideoGenerationPlan,executionStoryInstructions,validPrompt,StoryGenerator,imageGraph,zImageGraph,inspectImageModels,imageArchitecture,imageWeights,imageReferenceSettings,Z_IMAGE_DEFAULTS,videoGraph,referenceVideoGraph,referenceVideoPrompt,videoExecutionPrompt,inspectReferenceVideoModels,inspectAudioReferenceModels,h3Prompt,canvas,referenceImageFilter,validDuration,videoDuration,modelNames,DEFAULT_CHECKPOINT,DEFAULT_H3,DEFAULT_REFERENCE_H3,REFERENCE_H3_LORA,PROMPT_COMPILER_VERSION};
