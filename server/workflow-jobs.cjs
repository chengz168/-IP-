const crypto=require('node:crypto');
const fs=require('node:fs');
const {capabilityBaseUrl}=require('./provider-endpoints.mjs');
const {workflowActive,workflowInput}=require('./workflow-state.cjs');
const {activeStoryEpisode,downstreamDraft}=require('./story-links.cjs');
const {textRolesSnapshot}=require('./text-role-review.cjs');
const {generateCoverTitle,generatePublicationCopy,parsePublicationMetadata}=require('./title-copy.cjs');
const {workflowReviewResumeReady}=require('./workflow-view.mjs');
const {videoRouteConfirmationReason}=require('./video-route-confirmation.mjs');
const {prepareReferenceWorkflow,assertResumeReference,runReferenceStage,referenceHandoffCurrent}=require('./reference-workflow.cjs');
const names={speech:'声音生成',avatar:'数字人视频',transcribe:'识别字幕',render:'剪辑视频',title:'封面标题',frame:'封面背景',cover:'封面图片',metadata:'发布信息',publish:'视频发布',prepareStory:'准备分镜与资产',prepareProduct:'准备商品分镜与资产',storyReview:'确认分镜与资产'};
const stamp=()=>new Date().toISOString();

// 自动流程提示词审计必须登记本阶段实际会调用的模型，不使用 stage.key 冒充模型名。
function workflowStageModel(stageKey,draft,provider={}){
 const p=provider||{};
 const textModel=role=>{
  let route=null;
  try{route=require('./text-model-routing.mjs').textRoleConfig(p,role);}catch{}
  const selected=route||{protocol:p.textProtocol||'compatible',model:p.model||''};
  return {name:String(selected.model||'').trim(),protocol:String(selected.protocol||'compatible').trim()};
 };
 if(['title','metadata'].includes(stageKey))return textModel('copy');
 if(stageKey==='speech'){
  try{
   const request=require('./speech-request.cjs').speechRequest(draft,{provider:p,voices:[]});
   if(request.protocol==='windows')return {name:'Windows System.Speech',protocol:'windows'};
   return {name:String(request.model||'').trim(),protocol:String(request.protocol||'compatible').trim()};
  }catch{return {name:'',protocol:String(p.ttsProtocol||'compatible').trim()};}
 }
 if(stageKey==='avatar'){
  const protocol=String(p.avatarProtocol||'compatible').trim();
  if(protocol==='comfy-h3')return {name:String(draft?.video?.model||'MiniMax H3 · minimax_h3_fl2va_pruned_int8_convrot.safetensors'),protocol};
  if(protocol==='musetalk-local')return {name:'MuseTalk-1.5',protocol};
  return {name:String(draft?.video?.model||'数字人口型服务').trim(),protocol};
 }
 if(stageKey==='transcribe'){
  if(p.asrProtocol==='local-whisper'){
   const value=String(p.asrModelPath||'').split(/[\\/]/u).filter(Boolean).at(-1)||'模型目录未配置';
   return {name:'Whisper · '+value,protocol:'local-whisper'};
  }
  return {name:String(p.asrModel||'').trim(),protocol:String(p.asrProtocol||'compatible').trim()};
 }
 if(['render','frame'].includes(stageKey))return {name:'FFmpeg',protocol:'local'};
 if(stageKey==='cover')return {name:'本地封面绘制',protocol:'local'};
 return textModel('reasoning');
}

function speechIssues(provider,draft,voices){
 if(provider.ttsProtocol==='voicestudio-local'){
  try{
   const {model,voice}=require('./voicestudio-local.cjs').voiceStudioSettings(provider);
   return model&&voice?[]:['请在语音设置中选择 VoiceStudio 模型和音色'];
  }catch(error){return [error.message];}
 }
 if(provider.ttsProtocol==='indextts-local'){
  return provider.indexttsHome&&voices.some(voice=>voice.id===draft.voice.profile&&voice.sampleId)?[]:['请配置本地 IndexTTS 环境并选择参考声音样本'];
 }
 if(provider.ttsProtocol==='windows'){
  return draft.voice.profile?['系统配音不支持克隆音色，请清空声音选择或配置实际克隆服务']:[];
 }
 const request=require('./speech-request.cjs').speechRequest(draft,{provider,voices});
 if(draft.voice.profile&&!voices.some(voice=>voice.id===draft.voice.profile&&voice.remoteId)){
  return ['所选声音没有可用的服务音色 ID，请选择已接入服务的音色或切换到支持此样本的本地配音'];
 }
 return request.baseUrl&&request.model&&request.voice?[]:['请配置实际语音服务和音色，或使用系统配音'];
}

// 主进程串行调度。每次重试创建新快照，停止或重启后不会擅自重交远程任务。
class WorkflowJobs{
 constructor(service){this.service=service;this.store=service.store;this.controllers=new Map();this.childRuns=new Map();this.pumping=false;}
 available(id,type){try{const a=this.store.asset(id);return a.type===type&&fs.statSync(a.path).size>0;}catch{return false;}}
 plan(id){
  const d=this.store.draft(id),p=this.store.data.settings.provider,stages=[],issues=[];
  const add=(key,action,reason='')=>stages.push({key,name:names[key],action,reason,status:'pending',runId:'',assetId:'',error:''});
  if(d.story?.commerceBinding!==undefined)this.service.assertCommerceCurrent?.(id);
  const route=require('./video-routing.cjs').effectiveVideoRoute(d,this.store.data);
  const selectedVideoId=d.edit.sourceId||d.video.assetId;
  const videoId=selectedVideoId||d.edit.resultId,hasVideo=this.available(videoId,'video');
  if(!activeStoryEpisode(d)&&(!d.confirmed||!d.finalText.trim()))issues.push('请先确认最终文案');
  if((this.store.data.runs||[]).some(run=>run.draftId===id&&['running','queued','unknown'].includes(run.status)))issues.push('该任务仍有运行中或远程结果待确认的执行，请先处理');
  const confirmation=videoRouteConfirmationReason(d,route);
  if(confirmation&&!hasVideo){
   return {draftId:id,stages,issues:[...issues,confirmation]};
  }
  // 自动路由到短剧或商品时，先准备结构化创作资料并停在人工审核门，避免把未验收的模型候选直接送入剪辑。
  if(route.policy==='auto'&&['story','product'].includes(route.mode)&&!hasVideo){
   const product=route.mode==='product';
   const story=product?null:d.story||require('./story-contract.cjs').createStory(d);
   const episodes=story?.episodes||[];
   const multiple=Boolean(story&&(story.episodeCount>1||episodes.length>1));
   const hasNewPlan=story?.sourceMode==='upstream'&&!episodes.length&&route.productionPlan&&story.productionPlanHash!==route.productionPlan.inputHash;
   const narrationMode=hasNewPlan?route.productionPlan.narrationMode:story?.narrationMode;
   // 单集确认稿可沿用第三步，多集和独立剧本需明确指定分集音轨。
   const explicitNarration=narrationMode==='upstream'&&(multiple||story.sourceMode==='custom'||Boolean(episodes[0]?.narrationAssetId));
   const needsSpeech=product?d.product?.narration===true:narrationMode==='upstream'&&!explicitNarration;
   if(product&&!needsSpeech)issues.push('当前自动商品分镜流程需要启用旁白；请在商品设置中开启旁白后再启动');
   if(needsSpeech){
    let hasVoice=false;
    if(this.available(d.voice.audioId,'audio')){
     try{hasVoice=!!require('./product-introduction.cjs').checkedAudio(this.service,d);}catch{}
    }
    add('speech',hasVoice?'reuse':'generate','使用当前确认稿的旁白，再准备分镜。');
    if(!hasVoice)issues.push(...speechIssues(p,d,this.store.data.voices));
   }
   let narrationTodo='';
   if(explicitNarration&&(!episodes.length||episodes.length<story.episodeCount||episodes.some(episode=>!this.available(episode.narrationAssetId,'audio')&&!this.available(episode.narrationAssetId,'video')))){
    narrationTodo=multiple?'请先逐集选择对应的旁白音频。':'请为当前集选择对应的旁白音频。';
   }
   add(product?'prepareProduct':'prepareStory',product?'prepare-product':'prepare-story','先建立可审核的分镜与资产绑定。');
   add('storyReview','review',product
      ?'请在第四步商品宣传中核对商品图、逐镜生成视频，再选用合成结果继续剪辑。'
      :narrationTodo+'请在第四步非口播创作中核对素材、逐镜生成视频，再选用当前集成片继续剪辑。');
   return {draftId:id,stages,issues:[...new Set(issues)]};
  }
  if(d.video.mode==='story'&&!hasVideo)issues.push('请先在第四步非口播创作中完成当前集并选用，再自动执行剪辑、封面与发布信息');
  if(d.video.mode==='product'&&(!d.productSelection||d.productSelection.baseId!==(d.edit.sourceId||d.video.assetId)||!this.available(d.edit.sourceId||d.video.assetId,'video')))return {draftId:id,stages,issues:['请先在第四步商品宣传中生成并选用商品视频，再自动执行剪辑、封面与发布信息']};
  const editAsset=this.store.data.assets.find(a=>a.id===d.edit.resultId),hasEdit=this.available(d.edit.resultId,'video')&&require('./title-output.mjs').titleOutputCurrent(d,editAsset)&&require('./subtitle-output.mjs').subtitleOutputCurrent(d,editAsset)&&require('./pip-matching.cjs').pipResultCurrent(this.store.data,d,editAsset),imported=!!d.edit.sourceId;
  if(imported&&!hasVideo)issues.push('手选剪辑视频不存在或不是有效视频，请重新选择');
  if(hasVideo){
   add('speech',this.available(d.voice.audioId,'audio')?'reuse':'skip','已有视频源，沿用当前声音');
   add('avatar','reuse',imported?'使用已选用的视频作为剪辑来源':'复用已有视频');
   if(d.video.mode==='product')stages.at(-1).name='商品视频';
   else if(d.video.mode==='story')stages.at(-1).name='分镜成片';
   else if(imported)stages.at(-1).name='已选视频';
  }
  else{
   const hasVoice=this.available(d.voice.audioId,'audio');add('speech',hasVoice?'reuse':'generate');add('avatar','generate');
   if(!hasVoice)issues.push(...speechIssues(p,d,this.store.data.voices));
   if(p.avatarProtocol==='musetalk-local'){
    if(!p.musetalkHome?.trim())issues.push('本地 MuseTalk 环境目录尚未配置');
   }else if(!p.avatarUrl)issues.push('数字人口型服务尚未配置；请接入实际服务，或明确导入已有视频作为剪辑源');
   if(d.video.mode==='multi'&&['musetalk-local','comfy-h3'].includes(p.avatarProtocol)){
    try{const shots=require('./video-shots.mjs').validateShots(d.video.shots,this.store.data.avatars);if(shots.some(shot=>!this.store.data.avatars.some(a=>a.id===shot.avatarId&&this.available(a.assetId,'video'))))issues.push('多镜头包含不可读取的形象视频，请重新选择');}catch(error){issues.push(error.message);}
   }else if(!this.store.data.avatars.some(a=>a.id===d.video.avatarId&&this.available(a.assetId,'video')))issues.push('请选择可读取的数字人形象视频');
  }
  const requiresCaptions=d.edit.subtitlesEnabled||(d.edit.pipEnabled&&d.edit.pipMode==='captions'&&!!d.edit.pipCategory);
  add('transcribe',hasEdit||!requiresCaptions?'skip':hasVideo&&d.edit.captions.length?'reuse':'generate',hasEdit?'已有剪辑结果':!requiresCaptions?'字幕已关闭且无需逐句匹配':!hasVideo?'新视频生成后重新识别字幕':'');
  if(!hasEdit&&requiresCaptions&&(!hasVideo||!d.edit.captions.length)){if(p.asrProtocol==='local-whisper'){if(!fs.existsSync(p.asrPythonPath||'')||!fs.existsSync(p.asrModelPath||''))issues.push('本地识别缺少已安装的Python或模型文件');}else if(!capabilityBaseUrl(p,'asr')||!p.asrModel)issues.push('请配置实际字幕识别服务，或先导入字幕');}
  add('render',hasEdit?'reuse':'generate');const coverSource=require('./cover-source.cjs'),hasTitle=!!d.cover.title.trim(),hasCover=this.available(d.cover.assetId,'image')&&coverSource.coverCurrent(this.store,d)&&!(coverSource.videoDerivedCover(this.store,d)&&!hasEdit),hasBackground=this.available(d.cover.backgroundId,'image')&&coverSource.backgroundCurrent(this.store,d)&&!(!hasEdit&&this.store.asset(d.cover.backgroundId).origin==='frame');add('title',hasTitle?'reuse':'generate');add('frame',hasCover&&hasTitle?'skip':hasBackground?'reuse':'generate',hasCover&&hasTitle?'复用已有封面，不重新抽帧':'');add('cover',hasCover&&hasTitle?'reuse':'generate');
  add('metadata',d.publish.title.trim()&&d.publish.description.trim()&&d.publish.tags.length?'reuse':'generate');add('publish','wait','真实平台发布尚未接入，素材准备后等待发布');
  if(stages.some(s=>['title','metadata'].includes(s.key)&&s.action==='generate')&&!textRolesSnapshot(p).enabled&&(!p.baseUrl||!p.model))issues.push('请配置实际文本模型以生成标题和发布信息');
  if(stages.some(s=>s.key==='cover'&&s.action==='generate')&&!this.service.renderCover)issues.push('当前环境没有后台封面绘制能力，请使用桌面工作台');
  return {draftId:id,stages,issues:[...new Set(issues)]};
 }
 enqueue(id,mode,{reference,resumeId}={}){
  if(!['auto','background'].includes(mode))throw new Error('执行模式必须为自动或后台');
  if(workflowActive(this.store.data,id))throw new Error('该任务已有自动流程，不能重复提交');
  const unknown=(this.store.data.workflowJobs||[]).find(j=>j.draftId===id&&j.status==='unknown');if(unknown)throw new Error('该任务的远程结果仍待确认，不能重复提交');
  const latest=(this.store.data.workflowJobs||[]).find(job=>job.draftId===id);
  if(!reference&&!resumeId&&latest?.status==='awaiting_story_review'&&!workflowReviewResumeReady(this.store.draft(id),{available:(assetId,type)=>this.available(assetId,type)}))throw new Error('短剧或商品创作已准备完成，请先在第四步确认分镜并选用当前集成片');
  if(reference||resumeId){
   if(this.store.data.runs.some(run=>run.draftId===id&&['running','queued','unknown'].includes(run.status)))throw Error('该任务仍有运行中或远程结果待确认的执行，请先处理');
  }
  if(resumeId){
   if(reference||latest?.id!==resumeId||!latest.reference||!['awaiting_product_input','awaiting_reference_facts','failed','cancelled','interrupted'].includes(latest.status))throw Error('该参考流程当前不能继续，请检查任务状态');
   const draft=this.store.draft(id);
   assertResumeReference(this.service,latest,draft);
   const before=structuredClone(latest);
   Object.assign(latest,{status:'queued',phase:'等待继续',error:'',endedAt:'',expectedInput:workflowInput(draft),settings:JSON.stringify(this.store.data.settings)});
   for(const stage of latest.stages)if(!['succeeded','skipped','reused'].includes(stage.status))Object.assign(stage,{status:'pending',error:'',endedAt:''});
   try{this.store.save();}catch(error){Object.assign(latest,before);throw error;}
   queueMicrotask(()=>this.pump());
   return structuredClone(latest);
  }
  if(!reference&&['awaiting_product_input','awaiting_reference_facts'].includes(latest?.status))throw Error('请先完成当前参考流程的待办');
  const plan=reference?prepareReferenceWorkflow(this.service,this.store.draft(id),reference):this.plan(id);
  if(plan.issues?.length)throw new Error(plan.issues.join('；'));
  const snapshot=structuredClone(this.store.draft(id)),job={id:crypto.randomUUID(),draftId:id,mode,status:'queued',phase:'排队中',progress:0,createdAt:stamp(),endedAt:'',error:'',input:snapshot,expectedInput:workflowInput(snapshot),settings:JSON.stringify(this.store.data.settings),stages:plan.stages,remoteId:''};
  if(plan.reference)job.reference=plan.reference;
  if(!reference){
   const source=latest?.reference?latest:(this.store.data.workflowJobs||[]).find(item=>item.id===latest?.referenceWorkflowId);
   if(referenceHandoffCurrent(source,snapshot)){
    if(source.reference.kind==='product'){
     const record=this.service.products.report(id,snapshot.product.scriptRunId,'product-script');
     if(!this.service.products.scriptCurrent(snapshot,record.output))throw Error('商品资料或图片已变化，请返回第一步重新生成并确认脚本');
    }
    job.referenceWorkflowId=source.id;
   }
  }
  const existed=!!this.store.data.workflowJobs;this.store.data.workflowJobs??=[];this.store.data.workflowJobs.unshift(job);try{this.store.save();}catch(error){this.store.data.workflowJobs=this.store.data.workflowJobs.filter(j=>j.id!==job.id);if(!existed)delete this.store.data.workflowJobs;throw error;}
  queueMicrotask(()=>this.pump());return structuredClone(job);
 }
 async pump(){if(this.pumping)return;this.pumping=true;try{let job;while(job=(this.store.data.workflowJobs||[]).slice().reverse().find(j=>j.status==='queued'))await this.execute(job);}finally{this.pumping=false;}}
 check(job,signal){if(signal.aborted)throw new Error('自动流程已停止');if(workflowInput(this.store.draft(job.draftId))!==job.expectedInput)throw new Error('任务输入已变化，自动流程已停止，未覆盖当前任务');if(JSON.stringify(this.store.data.settings)!==job.settings)throw new Error('执行配置已变化，请核对设置后重新启动自动流程');this.service.assertCommerceCurrent?.(job.draftId);}
 commit(job,change){this.service.assertCommerceCurrent?.(job.draftId);const next=structuredClone(this.store.draft(job.draftId));change(next);this.store.updateDraft(next,{workflowJobId:job.id});job.expectedInput=workflowInput(this.store.draft(job.draftId));this.store.save();}
 async operation(job,stage,type,work,signal,parameters={}){
  const expert=require('./prompt-expert-bridge.cjs');let promptRecords={};try{const draft=this.store.draft(job.draftId),route=require('./creative-presets.mjs').resolveCreativePreset(draft,({speech:'video',avatar:'video',transcribe:'edit',render:'edit',title:'cover',frame:'cover',cover:'cover',metadata:'metadata'}[stage.key]||'edit'));const stageName=({speech:'voice',avatar:'video',transcribe:'edit',render:'edit',title:'cover',frame:'cover',cover:'cover',metadata:'metadata'}[stage.key]||'edit');promptRecords=expert.stageRecords({stage:stageName,route:route.id,creativePreset:route,prompt:stage.name,user:stage.reason||stage.name,input:parameters,source:{draft:structuredClone(this.store.draft(job.draftId)),parameters},inputHash:expert.digest({draft:this.store.draft(job.draftId),parameters}),compilerVersion:'workflow-prompt-expert-v1',model:workflowStageModel(stage.key,this.store.draft(job.draftId),this.store.data.settings.provider)});}catch(error){promptRecords={};}
  if(!promptRecords.promptExpertReview){try{const stageName=({speech:'voice',avatar:'video',transcribe:'edit',render:'edit',title:'cover',frame:'cover',cover:'cover',metadata:'metadata'}[stage.key]||'edit');promptRecords=expert.stageRecords({stage:stageName,prompt:stage.name,user:stage.reason||stage.name,input:parameters,source:{draft:structuredClone(this.store.draft(job.draftId)),parameters},inputHash:expert.digest({draft:this.store.draft(job.draftId),parameters}),compilerVersion:'workflow-prompt-expert-v1',model:workflowStageModel(stage.key,this.store.draft(job.draftId),this.store.data.settings.provider)});}catch{promptRecords={};}}
  // 自动流程使用严格的生成前门禁：来源、模型、提示词身份或过期记录异常时立即停在当前步骤。
  if(promptRecords.promptExpertReview)expert.assertPromptExpertTransition(promptRecords.promptExpertReview,{phase:'generation'});
  return this.runLinked(job,stage,type,{...parameters,...promptRecords,promptExpertPolicy:'strict'},work,signal);
 }
 async runLinked(job,stage,type,parameters,work,signal){
  this.check(job,signal);
  const pending=this.service.runtime.run(type,job.draftId,{...parameters,workflowJobId:job.id,stage:stage.key},work);
  const run=this.store.data.runs.find(r=>r.parameters?.workflowJobId===job.id&&r.parameters.stage===stage.key&&r.status==='running');
  if(run){stage.runId=run.id;this.childRuns.set(job.id,run.id);}
  const abort=()=>{const id=this.childRuns.get(job.id);if(id&&this.service.runtime.controllers.has(id))this.service.runtime.cancel(id);};signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort();
  try{return await pending;}catch(error){if(run?.status==='unknown'){error.unknown=true;job.remoteId=run.remoteId;}throw error;}finally{signal.removeEventListener('abort',abort);this.childRuns.delete(job.id);}
 }
 async execute(job){
  const controller=new AbortController(),signal=controller.signal;
  this.controllers.set(job.id,controller);
  const stories=this.service.stories,products=this.service.products;
  let currentStage;
  try{
   job.status='running';
   job.startedAt=stamp();
   this.store.save();
   if(stories)stories.workflowJobId=job.id;
   if(products)products.workflowJobId=job.id;
   for(const stage of job.stages){
    if(['succeeded','skipped','reused'].includes(stage.status))continue;
    this.check(job,signal);
    currentStage=stage;
    job.phase=stage.name;stage.startedAt=stamp();stage.status='running';this.store.save();
    if(job.reference){
     const pause=await runReferenceStage(this.service,job,stage,{
      jobId:job.id,mode:job.mode,assertCurrent:()=>this.check(job,signal),
      run:(type,parameters,work)=>this.runLinked(job,stage,type,parameters,work,signal),
      commit:change=>this.commit(job,change),
     });
     signal.throwIfAborted();
     job.expectedInput=workflowInput(this.store.draft(job.draftId));
     stage.status=pause?.status==='awaiting_reference_facts'?'waiting':'succeeded';
     stage.endedAt=stamp();
     job.progress=Math.round(job.stages.filter(item=>item.status==='succeeded').length/job.stages.length*100);
     if(pause){Object.assign(job,{status:pause.status,phase:pause.message,endedAt:stamp()});this.store.save();return;}
     this.store.save();
     continue;
    }
    const current=()=>structuredClone(this.store.draft(job.draftId));let output;
    if(stage.action==='wait'){require('./cover-source.cjs').assertCoverCurrent(this.store,current());this.commit(job,next=>{next.publish.videoId=next.edit.resultId||next.video.assetId;next.publish.coverId=next.cover.assetId;});stage.status='waiting';stage.reason='已生成真实媒体，等待平台发布集成及人工确认';job.status='awaiting_publish';job.phase='成片已就绪，等待发布';job.progress=100;job.endedAt=stamp();this.store.save();return;}
    if(stage.action==='review'){
     stage.status='waiting';
     job.status='awaiting_story_review';job.phase=stage.reason;job.progress=100;job.endedAt=stamp();this.store.save();return;
    }
    if(stage.action==='prepare-story'){
     const story=stories.story(job.draftId);if(!story.episodes.length){await stories.splitEpisodes({id:job.draftId});job.expectedInput=workflowInput(this.store.draft(job.draftId));}
     let prepared=stories.ready(job.draftId);
     for(const episode of prepared.episodes){this.check(job,signal);if(!episode.shots.length){await stories.splitShots({id:job.draftId,episodeId:episode.id});job.expectedInput=workflowInput(this.store.draft(job.draftId));}prepared=stories.ready(job.draftId);const currentEpisode=prepared.episodes.find(item=>item.id===episode.id);if(!currentEpisode?.shots.length)throw Error('短剧分镜准备后仍为空');if(currentEpisode.shots.some(shot=>!shot.assetIds?.length)){await stories.extractAssets({id:job.draftId,episodeId:episode.id});job.expectedInput=workflowInput(this.store.draft(job.draftId));}}
     output={prepared:true};job.expectedInput=workflowInput(this.store.draft(job.draftId));
    }else if(stage.action==='prepare-product'){
     output=await require('./product-introduction.cjs').prepareIntroduction(products,{id:job.draftId});
     if(output.stale)throw Error('商品资料或声音已变化，请核对当前商品并重新准备分镜');
     job.expectedInput=workflowInput(this.store.draft(job.draftId));
    }
    if(stage.action==='skip'){stage.status='skipped';}
    else if(['prepare-story','prepare-product'].includes(stage.action)){stage.status='succeeded';}
else if(stage.action==='reuse'){const d=current();if(stage.key==='cover')require('./cover-source.cjs').assertCoverCurrent(this.store,d);if(stage.key==='frame')require('./cover-source.cjs').coverInput(this.store,d);stage.assetId={speech:d.voice.audioId,avatar:d.edit.sourceId||d.video.assetId||d.edit.resultId,render:d.edit.resultId,frame:d.cover.backgroundId,cover:d.cover.assetId}[stage.key]||'';if(stage.assetId){const source=this.store.asset(stage.assetId),probe=await this.service.media.probe(source.path),expectedType={speech:'audio',avatar:'video',render:'video',frame:'image',cover:'image'}[stage.key],streamType=expectedType==='audio'?'audio':'video';if(source.type!==expectedType||!probe.streams.some(s=>s.codec_type===streamType))throw new Error('已有'+stage.name+'不能实际解码，请重新选择素材');}if(stage.key==='cover')require('./cover-source.cjs').assertCoverCurrent(this.store,current());if(stage.key==='frame')require('./cover-source.cjs').coverInput(this.store,current());stage.status='reused';}
    else{
     const d=current(),op=(type,work,parameters)=>this.operation(job,stage,type,work,signal,parameters);
     switch(stage.key){
      case'speech':{
       const {speechContext,speechRequest,speechCurrent}=require('./speech-request.cjs');
       const context=speechContext(this.store.data),input=speechRequest(d,context);
       const assertCurrent=()=>{
        this.check(job,signal);
        if(!speechCurrent(input,this.store.draft(job.draftId),this.store.data))throw Error('配音输入已变化，请重新确认');
       };
       output=await op('speech',ctx=>{
        ctx.assertSpeechCurrent=assertCurrent;
        return this.service.providers.speech(d,ctx,context);
       },{input});
       assertCurrent();
       this.commit(job,next=>next.voice.audioId=output.id);
       break;
      }
      case'avatar':{const {avatarContext,avatarCurrent}=require('./avatar-request.cjs'),context=avatarContext(this.store,d);output=await op('avatar',async ctx=>{const asset=await this.service.providers.avatar(d,ctx,context);return avatarCurrent(context.input,this.store,this.store.draft(job.draftId))?asset:{...asset,stale:true};},{input:context.input});this.check(job,signal);if(output.stale)throw Error('视频服务、形象或驱动音频已变化，新产物仅保留在素材库，未进入后续剪辑');this.commit(job,next=>next.video.assetId=output.id);break;}
      case'transcribe':{
       const {asrInput,asrCurrent}=require('./asr-request.cjs'),{subtitleReferenceInput,trustedSubtitleReference}=require('./subtitle-reference.mjs'),hash=require('./subtitle-proofread.cjs').hash,sourceId=d.edit.sourceId||d.video.assetId,input=asrInput(this.store,sourceId),reference=trustedSubtitleReference(d,this.store.data,hash),referenceSignature=hash(JSON.stringify(subtitleReferenceInput(d,this.store.data)));
       output=await op('transcribe',async ctx=>{
        const result=await this.service.providers.transcribe(sourceId,ctx),info=await this.service.media.probe(this.store.asset(sourceId).path),duration=Number(info.format?.duration);
        if(!Number.isFinite(duration)||duration<=0)throw Error('无法核对字幕源视频时长，请检查素材后重试');
        const {recognitionRows,recognitionOptions}=await import('./caption-recognition.mjs'),{alignRowsToReference}=await import('../src/caption-script.mjs'),segments=alignRowsToReference(recognitionRows(result,duration,recognitionOptions(d.edit)),reference?.text||'');
        // 分组字幕供剪辑使用，原始词级结果单独留存，便于核对真实断句边界。
        return {...result,segments,input,reference,referenceSignature,rawRecognition:result,...(!asrCurrent(this.store,input)||referenceSignature!==hash(JSON.stringify(subtitleReferenceInput(this.store.draft(job.draftId),this.store.data)))?{stale:true}:{})};
       });this.check(job,signal);if(output.stale)throw Error('识别配置、视频或讲稿已变化，原始识别已保留在执行记录，本次字幕未写入');this.commit(job,next=>next.edit.captions=output.segments);break;
      }
      case'render':output=await op('render',ctx=>this.service.renderDraft?this.service.renderDraft(d,ctx):this.service.pipMatching?this.service.pipMatching.render(d,ctx):this.service.media.render(d,ctx));this.check(job,signal);if(output.stale)throw Error(output.staleReason||'剪辑期间商品来源或输入已变化，过期视频已保留，本次未选用');this.commit(job,next=>next.edit.resultId=output.id);break;
      case'title':output=await op('title',ctx=>generateCoverTitle(this.service.providers,d,this.store.data,ctx));this.check(job,signal);if(output.quality?.status==='rejected')throw Error('标题未通过内容检查：'+output.quality.issues.join('；'));if(!(await import('./text-input.mjs')).textInputMatches(output.input,this.store.draft(job.draftId),'title',this.store.data))throw Error('标题提示词或输入已变化，原标题保留');this.commit(job,next=>{next.cover.title=output.text.trim();if(next.cover.scene){const main=next.cover.scene.layers.find(l=>l.id==='main');if(main){main.text=next.cover.title;main.binding='title';}}});break;
      case'frame':{const source=d.edit.resultId||d.edit.sourceId||d.video.assetId;output=await op('frame',ctx=>this.service.media.frame(source,0,ctx));this.check(job,signal);this.commit(job,next=>{next.cover.backgroundId=output.id;next.cover.frameTime=0;});break;}
      case'cover':output=await op('cover',async ctx=>{const cover=structuredClone(d.cover),signature=JSON.stringify({...cover,assetId:undefined,videoId:undefined}),base64=await this.service.renderCover(cover,ctx);this.check(job,signal);return this.service.handlers.saveCover({id:job.draftId,base64,signature,expectedCommerceBindingHash:d.story?.commerceBinding?.bindingHash||''},{workflowJobId:job.id});});job.expectedInput=workflowInput(this.store.draft(job.draftId));this.check(job,signal);break;
      case'metadata':{
       const schema={type:'object',properties:{title:{type:'string'},description:{type:'string'},tags:{type:'array',items:{type:'string'}}},required:['title','description','tags'],additionalProperties:false};
       const settings=textRolesSnapshot(this.store.data.settings.provider),content=downstreamDraft(d).finalText;
       output=await op('publish-metadata',async ctx=>{
        const result=await generatePublicationCopy(this.service.providers,ctx,{
         stage:'metadata',source:{content},schema,settings,
         system:'请根据实际文案生成中文发布标题、描述和话题标签。不得虚构事实。仅输出符合JSON格式的对象。',
         user:'文案：\n'+content,assertCurrent:()=>this.check(job,signal)
        });
        return {...result,metadata:parsePublicationMetadata(result)};
       });
       const value=output.metadata;
       this.check(job,signal);this.commit(job,next=>{if(!next.publish.title.trim())next.publish.title=value.title.trim();if(!next.publish.description.trim())next.publish.description=value.description.trim();if(!next.publish.tags.length)next.publish.tags=value.tags;next.publish.videoId=next.edit.resultId||next.video.assetId;next.publish.coverId=next.cover.assetId;});break;
      }
      default:throw new Error('自动流程遇到未知阶段');
     }
     if(output?.id)stage.assetId=output.id;stage.status='succeeded';
    }
    stage.endedAt=stamp();
    // 阶段数为 1 时不能除以零；同时将展示进度限制在 0 到 100，避免出现 Infinity 或超过 100%。
    const completedStages=job.stages.filter(s=>['succeeded','reused','skipped'].includes(s.status)).length;
    const progressDenominator=Math.max(1,job.stages.length-1);
    job.progress=Math.min(100,Math.max(0,Math.round(completedStages/progressDenominator*100)));
    this.store.save();
   }
   if(job.reference)throw Error('参考流程缺少确认步骤，请核对任务记录');
  }catch(error){
   const status=error.unknown?'unknown':signal.aborted?'cancelled':'failed';
   job.status=status;
   job.error=error.unknown?'已停止本地查询，远程结果仍待确认，请保留远程ID。':error.message;
   job.endedAt=stamp();
   if(currentStage)Object.assign(currentStage,{status,error:error.message,endedAt:job.endedAt});
   try{this.store.save();}catch{
    // 持续写盘错误留在当前状态，队列和取消控制器仍需正常释放。
    job.error+=' 当前失败状态也未能保存，请检查磁盘或工作区权限。';
   }
  }
  finally{this.controllers.delete(job.id);if(stories?.workflowJobId===job.id)stories.workflowJobId='';if(products?.workflowJobId===job.id)products.workflowJobId='';}
 }
 stop(id){
  const job=(this.store.data.workflowJobs||[]).find(j=>j.id===id);
  const paused=job?.reference&&['awaiting_product_input','awaiting_reference_facts'].includes(job.status);
  if(!job||!paused&&!['queued','running','stopping'].includes(job.status))throw Error('该自动流程已结束或不在运行中');
  if(paused||job.status==='queued'){
   job.status='cancelled';job.phase=paused?'已退出参考创作':'排队已取消';job.endedAt=stamp();this.store.save();return true;
  }
  job.status='stopping';job.phase='正在停止';this.store.save();this.controllers.get(id)?.abort();return true;
 }
}
module.exports={WorkflowJobs};
