const crypto=require('node:crypto');
const {projectVoiceReference,audioReferenceProjection}=require('./story-audio-reference.cjs');
const {normalizeVideoExecutionScope}=require('./motion-shot-scope.cjs');
const {projectSoundtrack,validateSoundtrack,EXTERNAL_VOICEOVER_COMPILER_VERSION}=require('./story-shot-speech.cjs');
const {storyBlueprint,storyBlueprintInput}=require('./reference-blueprint-projection.cjs');
// 仅为经过镜号作用域编译的动态视频标记执行语义；普通镜头摘要保持兼容。
const MOTION_SCOPE_COMPILER_VERSION=1;
const hash=value=>crypto.createHash('sha256').update(JSON.stringify(value)??'null').digest('hex');
const uid=()=>crypto.randomUUID();
const string=(v,label,max=50000)=>{if(typeof v!=='string'||v.length>max)throw Error(label+'格式无效');return v;};
function createStory(draft={}){const sourceText=draft.confirmed?draft.finalText||'':'',plan=draft.video?.routing?.policy==='auto'?require('./video-production-plan.cjs').currentPlan(draft):null,referenceBlueprint=storyBlueprint(plan);return {version:1,revision:0,sourceMode:'upstream',sourceKind:'confirmed-finalText',sourceText,sourceHash:hash(sourceText),episodesSourceHash:'',narrationMode:plan?.narrationMode||'none',originalAudioVolume:null,episodeCount:1,episodeDuration:30,aspect:'9:16',style:plan?.style||'',instructions:'',episodes:[],assets:[],...(plan?{productionPlanHash:plan.inputHash}:{ } ),...(referenceBlueprint?{referenceBlueprint}:{})};}
// 缺字段的旧稿保持旧合成输入；null 表示新稿按旁白模式自动选择原声音量。
function storyAudioMix(story){
 if(story.productIntroduction||story.originalAudioVolume===undefined)return undefined;
 const volume=story.originalAudioVolume;
 if(volume!==null&&(!Number.isFinite(volume)||volume<0||volume>1))throw Error('镜头原声音量请输入0至100%');
 return {version:1,originalAudioVolume:volume===null?(story.narrationMode==='upstream'?0:1):volume,limiter:.95};
}
function candidate(item){if(!item||typeof item.id!=='string')throw Error('候选素材记录无效');return {...item};}
// 图标权限来自服务端冻结的商品来源，不采信可编辑资产上的角色标签。
function frozenProductIcons(productIntroduction){
 const images=productIntroduction?.images;if(images===undefined)return new Map();if(!Array.isArray(images))throw Error('商品冻结素材清单无效，请重新准备产品介绍分镜');
 const ids=new Set(),icons=new Map();for(const image of images){if(!image||typeof image.id!=='string'||!image.id||ids.has(image.id))throw Error('商品冻结素材ID缺失或重复，请重新准备产品介绍分镜');ids.add(image.id);if(image.role==='icon'){if(typeof image.sha256!=='string'||!(/^[a-f0-9]{64}$/i).test(image.sha256))throw Error('商品冻结图标校验凭据无效，请重新准备产品介绍分镜');icons.set(image.id,image.sha256.toLowerCase());}}return icons;
}
function validateStory(value){
 if(!value||value.version!==1||!Number.isSafeInteger(value.revision)||value.revision<0)throw Error('非口播创作版本无效');
 const s=structuredClone(value);string(s.sourceText,'剧本');string(s.style,'视觉风格',3000);string(s.instructions,'补充要求',5000);
 if(s.referenceBlueprint!==undefined){
  if(!s.referenceBlueprint||s.referenceBlueprint.version!==1||typeof s.referenceBlueprint.sourceSha256!=='string'||!/^[a-f0-9]{64}$/i.test(s.referenceBlueprint.sourceSha256)||typeof s.referenceBlueprint.evidenceSha256!=='string'||!/^[a-f0-9]{64}$/i.test(s.referenceBlueprint.evidenceSha256))throw Error('参考视频蓝图凭据无效');
  s.referenceBlueprint=structuredClone(s.referenceBlueprint);
 }
 if(s.commerceBinding!==undefined){if(s.productIntroduction)throw Error('商品短剧绑定不能与产品介绍合同并用');require('./story-commerce.cjs').validateCommerceBinding(s.commerceBinding);}
 s.sourceMode=s.sourceMode||'upstream';s.narrationMode=s.narrationMode||'none';if(!['upstream','custom'].includes(s.sourceMode)||!['none','upstream'].includes(s.narrationMode))throw Error('剧本来源或旁白模式无效');
 if(s.originalAudioVolume!==undefined&&s.originalAudioVolume!==null&&(!Number.isFinite(s.originalAudioVolume)||s.originalAudioVolume<0||s.originalAudioVolume>1))throw Error('镜头原声音量请输入0至100%');
 s.sourceKind=s.sourceMode==='custom'?'custom':'confirmed-finalText';s.sourceHash=hash(s.sourceText);
 if(!Number.isSafeInteger(s.episodeCount)||s.episodeCount<1||s.episodeCount>50)throw Error('集数请输入1至50的正整数');
 if(!Number.isFinite(s.episodeDuration)||s.episodeDuration<1||s.episodeDuration>600)throw Error('每集参考时长需为1至600秒');
 if(!['9:16','16:9','1:1','4:3','3:4'].includes(s.aspect))throw Error('画幅无效');
 if(!Array.isArray(s.episodes)||s.episodes.length>50||!Array.isArray(s.assets)||s.assets.length>500)throw Error('分集或资产数量无效');
 const ids=new Set(),take=(id,label)=>{if(typeof id!=='string'||!id||id.length>120||ids.has(id))throw Error(label+'ID缺失或重复');ids.add(id);};
 const shotIds=new Set(s.episodes.flatMap(episode=>Array.isArray(episode.shots)?episode.shots.map(shot=>shot?.id):[]));
 const voiceLabels=new Set();
 for(const a of s.assets){take(a.id,'资产');if(!['character','scene','prop'].includes(a.kind))throw Error('资产类型无效');string(a.name,'资产名',300);string(a.description,'资产描述',5000);string(a.prompt,'资产提示词',5000);a.images=(a.images||[]).map(candidate);a.selectedImageId=a.selectedImageId||'';
  const voice=projectVoiceReference(a.voiceReference);if(!voice){delete a.voiceReference;continue;}if(a.kind!=='character')throw Error('只有角色资产可以配置声音参考');if(voiceLabels.has(voice.speakerLabel))throw Error('同一原角色标签存在多重声音绑定');voiceLabels.add(voice.speakerLabel);a.voiceReference=voice;
 }
 for(const e of s.episodes){take(e.id,'分集');string(e.title,'分集标题',500);string(e.text,'分集原文');if(e.narrationAssetId!==undefined)string(e.narrationAssetId,'分集旁白素材ID',120);if(!Array.isArray(e.shots)||e.shots.length>100)throw Error('单集最多100个镜头');e.resultId=e.resultId||'';
  for(const shot of e.shots){take(shot.id,'镜头');validateVideoControls(shot);for(const key of ['text','visual','action','camera','sound','imagePrompt','videoPrompt'])string(shot[key]||'',key,10000);if(!Number.isFinite(shot.duration)||shot.duration<.1||shot.duration>600)throw Error('镜头时长需为0.1至600秒');if(!Array.isArray(shot.assetIds)||new Set(shot.assetIds).size!==shot.assetIds.length||shot.assetIds.some(id=>!s.assets.some(a=>a.id===id)))throw Error('镜头引用了缺失或重复资产ID');if(shot.primaryReferenceAssetId&&!shot.assetIds.includes(shot.primaryReferenceAssetId))throw Error('主参考必须是当前镜头已绑定的资产');if(shot.videoExecutionScope!==undefined)shot.videoExecutionScope=normalizeVideoExecutionScope(shot.videoExecutionScope,{sourceInstructions:s.instructions,shotId:shot.id,shotIds:[...shotIds]});shot.images=(shot.images||[]).map(candidate);shot.videos=(shot.videos||[]).map(candidate);shot.selectedImageId=shot.selectedImageId||'';shot.selectedVideoId=shot.selectedVideoId||'';}
  }
 for(const e of s.episodes)for(const shot of e.shots){const soundtrack=projectSoundtrack(shot.soundtrack);if(soundtrack){shot.soundtrack=soundtrack;validateSoundtrack(s,shot);}else delete shot.soundtrack;if(soundtrack||shot.speechCandidates!==undefined||shot.selectedSpeechId!==undefined){if(shot.speechCandidates!==undefined&&!Array.isArray(shot.speechCandidates))throw Error('单镜画外音候选格式无效');shot.speechCandidates=(shot.speechCandidates||[]).map(candidate);shot.selectedSpeechId=string(shot.selectedSpeechId||'','单镜配音素材ID',120);}}
 if(s.productIntroduction){
  const trustedIcons=frozenProductIcons(s.productIntroduction);
  for(const e of s.episodes)for(const shot of e.shots){
   for(const key of ['sellingPoint','evidence','stage'])string(shot[key]||'',key,key==='evidence'?1000:key==='sellingPoint'?160:500);
   if(!Array.isArray(shot.iconIds)||shot.iconIds.length>4||new Set(shot.iconIds).size!==shot.iconIds.length||shot.iconIds.some(id=>!trustedIcons.has(id)||!s.assets.some(a=>a.role==='icon'&&a.selectedImageId===id&&shot.assetIds.includes(a.id))))throw Error('商品镜头图标必须引用冻结来源清单中当前绑定的原图标素材，每镜最多四个');
  }
 }
 return s;
}
// 商品事实只参与指定商品或含该商品的镜头；隔离标记只影响提示确实变化的派生输入。
function commerceImagePromptScope(s,{assetId,assetIds=[]}={}){if(s.commerceBinding===undefined)return undefined;const productId=s.commerceBinding.productAsset.id;return {version:2,includeProductFacts:assetId!==undefined?assetId===productId:assetIds.includes(productId)};}
// 仅明确商品在画外的本地H3资产镜隔离自动来源段；不靠缺少绑定推断画面语义。
function commerceVideoPromptScope(s,shot,{protocol,instruction=''}={}){
 if(protocol!=='comfy-h3'||s.commerceBinding===undefined||s.productIntroduction||shot.referenceMode!=='assets'||!Array.isArray(shot.assetIds)||shot.assetIds.includes(s.commerceBinding.productAsset.id))return undefined;
 const fields=['visual','action','camera','imagePrompt','videoPrompt'].map(key=>String(shot[key]||''));fields.push(String(instruction||''));
 // 保守准入只识别当前镜头的独立陈述，不解释条件、提问、反问或双重否定。
 const uncertain=/[?？]|如果|假如|假设|如需|除非|只要|只有|否则|若|当|一旦|等到|直到|待到|在[^，,。；;！!\r\n]*(?:时|后)|是否|能否|可否|要不要|吗|么|并非|不是|不再(?:要求|限制|强调)|不能不|不要|取消|无需|不用|不必|不需要|未要求|没要求|不要求|第[一二三四五六七八九十百零〇\d、，,至到和及\-－—]+镜|镜头\s*\d/u;
 if(fields.some(value=>uncertain.test(value)))return undefined;
 const declaration=/(^|[，,。；;！!\r\n])\s*(?:商品|产品)(?:\s*(?:与|和|及)\s*(?:双手|手部|手))?\s*(?:均|全程|始终|全部)?\s*(?:在画外|不入画|不出镜)(?=\s*(?:$|[，,。；;！!\r\n]))/gu;
 if(!fields[0].match(declaration))return undefined;
 const productName=s.assets?.find(asset=>asset.id===s.commerceBinding.productAsset.id)?.name;
 if(fields.some(value=>{const rest=value.replace(declaration,'$1');return /商品|产品/u.test(rest)||Boolean(productName&&rest.includes(productName));}))return undefined;
 return {version:1,includeProductFacts:false};
}
// 已核对商品prop是来源输入，保留原图候选签名；非商品资产旧污染候选不能沿用新规则。
function commerceAssetInput(s,a){if(s.commerceBinding===undefined)return {};const projection=require('./story-commerce.cjs').commerceFingerprint(s);return s.commerceBinding.productAsset.id===a.id?{}:{...projection,commerceImagePromptScope:commerceImagePromptScope(s,{assetId:a.id})};}
function blueprintInput(s){return s.referenceBlueprint?{referenceBlueprint:s.referenceBlueprint}:{ };}
function assetInput(s,a){return {...(s.productionPlanHash?{productionPlanHash:s.productionPlanHash}:{}),...blueprintInput(s),...(s.referenceFacts?{referenceFacts:s.referenceFacts}:{}),...commerceAssetInput(s,a),aspect:s.aspect,style:s.style,instructions:s.instructions,kind:a.kind,name:a.name,description:a.description,prompt:a.prompt};}
function shotInput(s,shot){const scope=commerceImagePromptScope(s,{assetIds:shot.assetIds});return {...(s.productionPlanHash?{productionPlanHash:s.productionPlanHash}:{}),...blueprintInput(s),...(s.referenceFacts?{referenceFacts:s.referenceFacts}:{}),...(s.commerceBinding!==undefined?require('./story-commerce.cjs').commerceFingerprint(s):{}),...(scope&&!scope.includeProductFacts?{commerceImagePromptScope:scope}:{}),aspect:s.aspect,style:s.style,instructions:s.instructions,text:shot.text,visual:shot.visual,action:shot.action,camera:shot.camera,sound:shot.sound,duration:shot.duration,imagePrompt:shot.imagePrompt,videoPrompt:shot.videoPrompt,primaryReferenceAssetId:shot.primaryReferenceAssetId||'',...(s.productIntroduction?{product:{sellingPoint:shot.sellingPoint||'',evidence:shot.evidence||'',iconIds:shot.iconIds||[],audioId:s.productIntroduction.audioId,productHash:s.productIntroduction.productHash}}:{}),assets:shot.assetIds.map(id=>{const a=s.assets.find(a=>a.id===id);return a?{id,input:assetInput(s,a),selectedImageId:a.selectedImageId}:null;})};}
// 尾帧和种子仅控制动态视频，保持无参数旧镜头的输入结构兼容。
function videoInput(s,shot,{audioReferencePlan,videoExecutionScope,compiledMotion=false}={}){const audio=audioReferenceProjection(audioReferencePlan),scope=videoExecutionScope||shot.videoExecutionScope;return {shot:shotInput(s,shot),...(shot.referenceMode==='assets'?{referenceMode:'assets'}:{imageId:shot.selectedImageId}),...(shot.lastFrameId?{lastFrameId:shot.lastFrameId}:{}),...(shot.videoSeed!==undefined&&shot.videoSeed!==null?{videoSeed:shot.videoSeed}:{}),...(audio?{audioReferencePlan:audio}:{}),...(projectSoundtrack(shot.soundtrack)?{soundtrack:{version:1,mode:'external-voiceover',compilerVersion:EXTERNAL_VOICEOVER_COMPILER_VERSION}}:{}),...(scope?{videoExecutionScope:{version:scope.version,sourceInstructionsSha256:scope.sourceInstructionsSha256,shotId:scope.shotId,clauses:scope.clauses}}:{}),...(scope&&compiledMotion===true?{motionScopeCompilerVersion:MOTION_SCOPE_COMPILER_VERSION}:{})};}
function validateVideoControls(shot){if(shot.referenceMode!==undefined&&!['first-frame','assets'].includes(shot.referenceMode))throw Error('请选择有效的视频参考方式');if(shot.referenceMode==='assets'&&shot.lastFrameId)throw Error('资产参考生成不支持尾帧，请清除尾帧或选择首帧图生视频');if(shot.lastFrameId!==undefined)string(shot.lastFrameId,'尾帧素材ID',120);if(shot.videoSeed!==undefined&&shot.videoSeed!==null&&(!Number.isSafeInteger(shot.videoSeed)||shot.videoSeed<0||shot.videoSeed>4294967295))throw Error('固定种子请输入0至4294967295的整数，留空则随机');}
function reconcile(before,after,{videoFingerprint}={}){
 const global=hash([before.sourceText,before.episodeCount,before.episodeDuration])!==hash([after.sourceText,after.episodeCount,after.episodeDuration]);
 for(const a of after.assets){const old=before.assets.find(x=>x.id===a.id);if(old){const source=after.commerceBinding?.productAsset,reference=source?.id===a.id&&old.selectedImageId===source.selectedImageId;const same=reference?hash(assetInput({...before,commerceBinding:undefined},old))===hash(assetInput({...after,commerceBinding:undefined},a)):hash(assetInput(before,old))===hash(assetInput(after,a));a.images=(old.images||[]).map(c=>same?c:{...c,status:'stale'});a.selectedImageId=same?old.selectedImageId:'';}else{a.images=[];a.selectedImageId='';}}
 for(const e of after.episodes){const old=before.episodes.find(x=>x.id===e.id);if(!old){e.resultId='';for(const sh of e.shots){sh.images=[];sh.videos=[];sh.selectedImageId='';sh.selectedVideoId='';}continue;}
  const oldNarration=before.narrationMode==='upstream'?old.narrationAssetId||'':'',newNarration=after.narrationMode==='upstream'?e.narrationAssetId||'':'';
  let changed=global||e.text!==old.text||newNarration!==oldNarration||before.narrationMode!==after.narrationMode||hash(storyAudioMix(before))!==hash(storyAudioMix(after))||hash(e.shots.map(x=>x.id))!==hash(old.shots.map(x=>x.id));
  for(const sh of e.shots){const os=old.shots.find(x=>x.id===sh.id),same=os&&!global&&e.text===old.text&&hash(shotInput(before,os))===hash(shotInput(after,sh));sh.images=(os?.images||[]).map(c=>same?c:{...c,status:'stale'});const sameVideo=same&&hash(videoInput(before,os))===hash(videoInput(after,sh)),checkFingerprint=videoFingerprint&&([...before.assets,...after.assets].some(a=>a.voiceReference!=null)||os?.videoExecutionScope||sh.videoExecutionScope);
   sh.videos=(os?.videos||[]).map(c=>{let current=sameVideo;if(current&&checkFingerprint){try{current=videoFingerprint(after,sh,c.instruction||'')===c.inputHash;}catch{current=false;}}return current?c:{...c,status:'stale'};});sh.selectedImageId=same?os.selectedImageId:'';
   const selected=sh.videos.find(c=>c.id===os?.selectedVideoId);sh.selectedVideoId=sameVideo&&(!checkFingerprint||selected&&selected.status!=='stale')?os.selectedVideoId:'';if(!sameVideo||os?.selectedVideoId&&!sh.selectedVideoId)changed=true;
  }
  e.resultId=changed?'':old.resultId;e.resultInputHash=changed?'':old.resultInputHash;e.resultNarrationAssetId=changed?'':old.resultNarrationAssetId;e.results=old.results||[];
 }
 return after;
}
module.exports={hash,uid,createStory,validateStory,assetInput,shotInput,videoInput,validateVideoControls,reconcile,frozenProductIcons,storyAudioMix,commerceImagePromptScope,commerceVideoPromptScope,MOTION_SCOPE_COMPILER_VERSION};
