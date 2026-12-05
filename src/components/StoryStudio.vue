<script setup>
import {computed,inject,nextTick,onBeforeUnmount,ref,watch} from 'vue';
import I from './Icon.vue';
import AssetPicker from './AssetPicker.vue';
import Modal from './Modal.vue';
import StoryModelSettings from './StoryModelSettings.vue';
import StoryImageEdit from './StoryImageEdit.vue';
import StoryVoiceReference from './StoryVoiceReference.vue';
import StoryShotSpeech from './StoryShotSpeech.vue';
import VideoQualityCheck from './VideoQualityCheck.vue';
import StorySplitHistory from './StorySplitHistory.vue';
import {storySplitHistory} from '../story-history.mjs';
import CreativePresets from './CreativePresets.vue';
import {localizeShotView,localizeAssetView,assetTranslationSource,needsTranslation} from '../../server/shot-localization-view.mjs';
import {call,mediaUrl} from '../api';
import {storyEditorValue,upstreamStoryText,storyShotProblems,storyVideoControlProblems,storyPrimaryReferenceId,createStoryShot,createStoryAsset,storyKindLabel,storyUiDrafts,storyEpisodeFingerprint,storyProductionPlanChanged,storyEpisodeProgress,storyEpisodeAssets,storyVersionConflict,storyScopedSelection,storyAssetNeedsGeneration,storyBatchStatusLabel,storyBatchSummary,storyOriginalAudioPercent,storyCandidatePresets,storyCandidateAvailable,storyCandidateSelectable,storyCandidateDescription,storySelectedCandidate,storyNarrationAlignment,storyModelSettingsValue,storySpeakerLabelCandidates,storyAudioCapability,storyEditVoiceReference,storyVideoSubmission} from '../story-ui.mjs';
import '../story-studio.css';
import '../shot-localization.css';
import '../product-commerce-binding.css';

const props=defineProps({productMode:{type:Boolean,default:false}});
const {state,draft,busy,workflowLocked,act,refresh,notify,navigate,registerDraftFlusher,registerPageLeaveGuard}=inject('studio');
const registerStoryHandoffStatus=inject('registerStoryHandoffStatus',null);
const taskId=draft.value.id,cached=storyUiDrafts.get(taskId),initial=storyEditorValue(draft.value);
const story=ref(cached?.story||initial),tab=ref(props.productMode?'videos':'episodes'),episodeId=ref(''),shotId=ref(''),assetId=ref(''),kind=ref('all'),error=ref(cached?'已恢复上次尚未保存的编辑，请保存后继续。':''),pending=ref(false),saving=ref(false),picker=ref(null),preview=ref(null),instructions=ref({}),inputFingerprint=ref('');
const baseline=ref(cached?.baseline||JSON.stringify(initial));
const historyOpen=ref(false);
const splitHistory=computed(()=>storySplitHistory(state.value.runs,draft.value.id,{productMode:props.productMode}));
watch(()=>draft.value.id,()=>{historyOpen.value=false;});
const rootElement=ref(null),modelSettings=ref(null),assetScope=ref('episode');
const voiceReferenceEditor=ref(null),voiceWorking=ref(false),voiceWorkingRole=ref(''),modelSettingsWorking=ref(false),modelInspection=ref(null);
const voiceMaterialSync=ref({draftId:'',sampleId:'',pending:false,error:''});
const checkedShots=ref([]),checkedAssets=ref([]),batchStopping=ref(false),batchStopRunId=ref('');
const shotDesignCandidate=ref(null),shotDesignInstruction=ref('');
const shotDesignFields=[['visual','画面内容'],['action','主体动作'],['camera','景别与运镜'],['sound','镜头声音']];
const shotDesignKeys=[...shotDesignFields.map(([key])=>key),'videoPrompt'];
const translationStatus=ref('');
const shotSpeechError=ref('');
function viewShot(item){
  return localizeShotView(item,draft.value.artifacts?.shotTranslations||{});
}
const shotDisplay=computed(()=>viewShot(shot.value));
function setDesignField(key,value){if(!locked.value&&shot.value&&!shotDisplay.value.translated)shot.value[key]=value;}
function editChineseTranslation(){
  if(locked.value||!shotDisplay.value.translated)return;
  const display=shotDisplay.value;
  // 用户明确开始编辑时才把译稿写入镜头设计，继续由原保存逻辑使旧媒体失效。
  for(const [key] of shotDesignFields)shot.value[key]=display[key];
  translationStatus.value='已将中文译稿转为可编辑设计，保存会让受影响的媒体选用失效，历史候选保留。';
}
async function translateDesign(scope){
  if(locked.value||dirty.value||!episode.value||!shot.value)return;
  translationStatus.value='';
  const result=await run('translateStoryDesign',{episodeId:episode.value.id,...(scope==='shot'?{shotId:shot.value.id}:{})},scope==='shot'?'转换当前镜头中文译稿':'转换当前集中文译稿');
  if(result)translationStatus.value='已保存 '+result.translated+' 个镜头中文译稿，跳过 '+result.skipped+' 个无需重复转换的镜头。原镜头和已生成媒体保持不变，请核对译意。';
}

let shotDesignVersion=0,shotDesignRequest=0;
let saveRequest,saveTimer,fingerprintVersion=0;
const dirty=computed(()=>JSON.stringify(story.value)!==baseline.value);
const remoteStory=computed(()=>state.value?.drafts.find(item=>item.id===draft.value.id)?.story||draft.value.story);
const activeRun=computed(()=>state.value?.runs.some(run=>run.draftId===draft.value.id&&(String(run.type).startsWith('story-')||['product-shot-design','story-translation'].includes(run.type))&&['running','queued','unknown'].includes(run.status)));
const baseLocked=computed(()=>!!busy.value||workflowLocked.value||pending.value||saving.value||activeRun.value||modelSettingsWorking.value);
const voiceTransaction=computed(()=>voiceWorking.value||voiceMaterialSync.value.pending);
const locked=computed(()=>baseLocked.value||voiceTransaction.value);
const baseLockReason=computed(()=>busy.value?'当前操作尚未结束，请稍候再修改角色声音。':workflowLocked.value?'自动创作流程正在处理，请结束后修改角色声音。':pending.value?'正在提交当前操作，请稍候。':saving.value?'正在保存剧本，请稍候。':activeRun.value?'存在执行中或结果待确认的非口播任务，请先查询原任务。':modelSettingsWorking.value?'正在保存或检查模型设置，请稍候。':'');
const voiceWorkingReason='角色声音正在读取、裁剪或同步素材，请等待当前操作完成后再切换或保存。';
const episode=computed(()=>story.value.episodes.find(item=>item.id===episodeId.value)
 ||story.value.episodes.find(item=>item.id===story.value.activeEpisodeId)
 ||story.value.episodes[0]);
const shot=computed(()=>episode.value?.shots.find(item=>item.id===shotId.value)||episode.value?.shots[0]);
const shotSoundtrackSaved=computed(()=>{
 // 本地 soundtrack 会在提交前变更；只用已确认的保存基线判断回显，避免失败后冒称已保存。
 const saved=JSON.parse(baseline.value).episodes?.find(item=>item.id===episode.value?.id)?.shots?.find(item=>item.id===shot.value?.id);
 return !!saved&&JSON.stringify(saved.soundtrack||null)===JSON.stringify(shot.value?.soundtrack||null);
});
const episodeAssets=computed(()=>storyEpisodeAssets(story.value,episode.value));
const asset=computed(()=>visibleAssets.value.find(item=>item.id===assetId.value)||visibleAssets.value[0]);
const savedStoryModelConfig=computed(()=>storyModelSettingsValue(state.value?.settings?.provider));
const savedStoryModelSignature=computed(()=>JSON.stringify(savedStoryModelConfig.value));
const roleSpeakerLabels=computed(()=>storySpeakerLabelCandidates(story.value.sourceMode==='custom'?story.value.sourceText:upstreamStoryText(draft.value)));
const roleVoiceOptions=computed(()=>({
 protocol:savedStoryModelConfig.value.storyVideoProtocol,
 videoModel:savedStoryModelConfig.value.storyVideoProtocol==='comfy-h3'?savedStoryModelConfig.value.storyReferenceVideoModel:savedStoryModelConfig.value.storyVideoProtocol==='comfy-wan22'?savedStoryModelConfig.value.storyWanModel:savedStoryModelConfig.value.storyVideoModel,
 narrationMode:story.value.narrationMode,productIntroduction:!!story.value.productIntroduction,
 allowConfigure:asset.value?.kind==='character',
 capability:storyAudioCapability(modelInspection.value,savedStoryModelSignature.value),
 capabilityCheckedAt:modelInspection.value?.saved===true&&modelInspection.value.providerSignature===savedStoryModelSignature.value?modelInspection.value.checkedAt:'',
 materialSampleId:voiceMaterialSync.value.draftId===draft.value.id?voiceMaterialSync.value.sampleId:'',
 materialSyncing:voiceMaterialSync.value.draftId===draft.value.id&&voiceMaterialSync.value.pending,
 materialSyncError:voiceMaterialSync.value.draftId===draft.value.id&&voiceMaterialSync.value.sampleId===asset.value?.voiceReference?.referenceSampleId?voiceMaterialSync.value.error:'',
 impactMessage:'声音引用属于共享角色。原生对白仍仅支持本地 H3 资产参考、原角色原台词；首帧模式不支持原生声音参考。外部画外配音须在镜头视频中明确选择并保存，上游旁白沿用第三步配置。保存和提交时由服务端逐镜核对，此页未提供本镜声音预算。'
}));
const assetKind=computed({get:()=>asset.value?.kind||'character',set:value=>{
 if(locked.value||!asset.value||!['character','scene','prop'].includes(value))return;
 if(value!=='character'&&asset.value.voiceReference){error.value='此人物已设置声音参考，请先在下方移除声音引用，再修改资产类型；保存后生效。';return;}
 asset.value.kind=value;
}});
function voiceContextCurrent(context){return context?.draftId===taskId&&draft.value.id===context.draftId&&asset.value?.id===context.roleAssetId;}
function receiveVoiceWorking(value,context){
 if(!voiceContextCurrent(context))return;
 if(value){clearTimeout(saveTimer);voiceWorkingRole.value=context.roleAssetId;voiceWorking.value=true;}
 else if(!voiceWorkingRole.value||voiceWorkingRole.value===context.roleAssetId){voiceWorking.value=false;voiceWorkingRole.value='';}
}
function updateRoleVoiceReference(value,context){
 // 确认事件在子组件 working 尚未结束时发出，不能用总锁吞掉自身提交。
 if(!voiceContextCurrent(context)||baseLocked.value){error.value='角色或当前处理状态已变化，本次声音引用未写入；已登记样本保留。';return;}
 const index=story.value.assets.findIndex(item=>item.id===context.roleAssetId);if(index<0)return;
 try{if(value&&!roleSpeakerLabels.value.includes(value.speakerLabel))throw Error('所选原角色标签已变化，请按当前剧本重新设置。');story.value.assets[index]=storyEditVoiceReference(story.value.assets[index],value);}
 catch(e){error.value=e.message;}
}
async function refreshVoiceMaterials(material,context){
 if(material?.id)return refreshVoiceMaterialId(material.id,context);
}
function retryVoiceMaterials(context){if(voiceContextCurrent(context)&&asset.value?.voiceReference?.referenceSampleId===voiceMaterialSync.value.sampleId)return refreshVoiceMaterialId(voiceMaterialSync.value.sampleId,context);}
async function refreshVoiceMaterialId(sampleId,context){
 if(!voiceContextCurrent(context)||!sampleId)return;
 const entry={draftId:context.draftId,sampleId,pending:true,error:''};voiceMaterialSync.value=entry;
 try{await refresh(false,{priority:'explicit',expectedId:context.draftId});if(voiceMaterialSync.value.sampleId===entry.sampleId){voiceMaterialSync.value={...entry,pending:false,error:state.value.assets.some(item=>item.id===entry.sampleId)?'':'裁剪片段已登记，但列表尚未同步；请保留引用并刷新素材，不能据此认定片段已丢失。'};}}
 catch(e){if(voiceMaterialSync.value.sampleId===entry.sampleId)voiceMaterialSync.value={...entry,pending:false,error:'裁剪片段已登记，素材列表刷新失败：'+e.message+'。已确认引用保留，请稍后刷新。'};}
}
const assetDisplay=computed(()=>localizeAssetView(asset.value,draft.value.artifacts?.shotTranslations||{}));
const assetTranslationStatus=ref('');
const assetNeedsTranslation=computed(()=>!!asset.value&&[asset.value.description,asset.value.prompt].some(value=>needsTranslation(value)));
function setAssetDesignField(key,value){if(!locked.value&&asset.value&&!assetDisplay.value.translated&&['description','prompt'].includes(key))asset.value[key]=value;}
function editAssetChineseTranslation(){
  if(locked.value||!asset.value||!assetDisplay.value.translated)return;
  const display=assetDisplay.value;
  // 只有用户明确选用译稿编辑时才修改资产，保存继续沿用原媒体失效规则。
  asset.value.description=display.description;asset.value.prompt=display.prompt;
  assetTranslationStatus.value='已将中文译稿转为可编辑设定。保存后旧资产图与引用镜头的选用会按版本规则失效，历史候选保留。';
}
async function translateAssetDesign(){
  if(locked.value||dirty.value||!asset.value)return;
  const source=JSON.stringify(assetTranslationSource(asset.value)),id=draft.value.id,targetId=asset.value.id;
  assetTranslationStatus.value='';
  const result=await run('translateStoryDesign',{assetId:targetId},'转换当前资产中文译稿');
  if(result&&draft.value.id===id&&asset.value?.id===targetId&&JSON.stringify(assetTranslationSource(asset.value))===source)assetTranslationStatus.value=result.translated?'已保存当前资产中文阅读译稿，原提示词与已选图片保持不变，请核对译意。':'当前资产已有有效译稿，或无需转换；原提示词与已选图片保持不变。';
}
const visibleAssets=computed(()=>(assetScope.value==='episode'?episodeAssets.value:story.value.assets).filter(item=>kind.value==='all'||item.kind===kind.value));
const selectedShotIds=computed(()=>storyScopedSelection(checkedShots.value,episode.value?.shots));
const selectedAssetIds=computed(()=>storyScopedSelection(checkedAssets.value,visibleAssets.value));
const recentBatch=computed(()=>state.value.runs.find(item=>item.draftId===draft.value.id&&item.type==='story-image'&&Array.isArray(item.parameters?.batchAssetIds))||null);
const batchSummary=computed(()=>storyBatchSummary(recentBatch.value));
const batchRecovering=ref(false);
const canConfirmBatchLost=computed(()=>recentBatch.value?.status==='unknown'&&['story-comfy-image-v1','story-comfy-video-v1'].includes(recentBatch.value?.remote?.kind));
async function confirmBatchLost(){
  if(batchRecovering.value||busy.value||pending.value||saving.value||workflowLocked.value||voiceTransaction.value||modelSettingsWorking.value)return;
  const runId=recentBatch.value?.id;if(!runId)return;
  batchRecovering.value=true;error.value='';
  try{await persist();const result=await call('confirmStoryLost',{runId});await refresh();notify(result.message,'success');}
  catch(e){error.value=e.message;await refresh().catch(()=>{});}
  finally{batchRecovering.value=false;}
}
const upstream=computed(()=>upstreamStoryText(draft.value));
const sourceConfirmed=computed(()=>props.productMode?draft.value.confirmed&&!!draft.value.finalText?.trim():story.value.sourceMode==='custom'||draft.value.confirmed&&!!draft.value.finalText?.trim());
const sourceChanged=computed(()=>storyProductionPlanChanged(draft.value,story.value)||(props.productMode?(!sourceConfirmed.value||story.value.sourceText!==draft.value.finalText||JSON.stringify(draft.value.product)!==JSON.stringify(story.value.productIntroduction?.productSnapshot)||story.value.productIntroduction?.audioId!==draft.value.voice.audioId):!sourceConfirmed.value||story.value.episodes.length>0&&((story.value.sourceMode!=='custom'&&story.value.sourceText!==upstream.value)||story.value.episodesSourceHash!==inputFingerprint.value)));
const planningReady=computed(()=>sourceConfirmed.value&&story.value.episodes.length>0&&!sourceChanged.value);
const issues=computed(()=>storyShotProblems(shot.value,story.value.assets));
const localImage=computed(()=>(state.value.settings.provider.storyImageProtocol||'comfy')==='comfy');
const textOnlyImage=computed(()=>localImage.value&&state.value.settings.provider.storyImageArchitecture==='z-image-turbo');
const imageIssues=computed(()=>props.productMode?[]:storyShotProblems(shot.value,story.value.assets,{imageProtocol:localImage.value?'comfy':'compatible',imageArchitecture:state.value.settings.provider.storyImageArchitecture}));
const boundAssets=computed(()=>story.value.assets.filter(item=>shot.value?.assetIds.includes(item.id)));
const primaryReference=computed({get:()=>storyPrimaryReferenceId(shot.value),set:value=>{if(shot.value&&!locked.value)shot.value.primaryReferenceAssetId=value;}});
const imageEditRegions=ref({});
const imageEditReference=computed(()=>boundAssets.value.find(item=>item.id===primaryReference.value)||(boundAssets.value.length===1?boundAssets.value[0]:null));
const imageEditKey=computed(()=>shot.value?.id+':'+imageEditReference.value?.selectedImageId);
const imageEditRegion=computed({get:()=>imageEditRegions.value[imageEditKey.value]||null,set:value=>{imageEditRegions.value[imageEditKey.value]=value;}});
function generateShotImage(){return run('generateStoryImage',{...shotPayload(),instruction:correction.value,...(imageEditRegion.value?{imageEditRegion:{...imageEditRegion.value}}:{})},imageEditRegion.value?'生成框选区域构图图':'生成镜头构图图');}
const localVideo=computed(()=>(state.value.settings.provider.storyVideoProtocol||'comfy-h3')==='comfy-h3');
const wanVideo=computed(()=>state.value.settings.provider.storyVideoProtocol==='comfy-wan22');
const seedVideo=computed(()=>localVideo.value||wanVideo.value);
const assetReferenceMode=computed(()=>shot.value?.referenceMode==='assets');
const videoReferenceMode=computed({get:()=>shot.value?.referenceMode||'first-frame',set:value=>{if(shot.value&&!locked.value)shot.value.referenceMode=value;}});
const configuredVideoModel=computed(()=>savedStoryModelConfig.value.storyVideoProtocol==='comfy-wan22'?savedStoryModelConfig.value.storyWanModel:localVideo.value&&assetReferenceMode.value?savedStoryModelConfig.value.storyReferenceVideoModel:savedStoryModelConfig.value.storyVideoModel);
const latestShotVideoRun=computed(()=>state.value.runs.find(item=>item.draftId===draft.value.id&&item.type==='story-video'&&(item.parameters?.input?.shotId||item.remote?.input?.shotId)===shot.value?.id)||null);
const shotVideoSubmission=computed(()=>storyVideoSubmission({run:latestShotVideoRun.value}));
function candidateVideoSubmission(item){return storyVideoSubmission({material:state.value.assets.find(media=>media.id===item.id)});}
const videoIssues=computed(()=>[...storyShotProblems(shot.value,story.value.assets,{video:true,media:state.value.assets}),...storyVideoControlProblems(shot.value,state.value.settings.provider.storyVideoProtocol||'comfy-h3'),...(wanVideo.value&&!['9:16','16:9'].includes(story.value.aspect)?['Wan当前仅支持横屏16:9或竖屏9:16，请调整画幅或选择其他模型']:[])]);
const videoSeed=computed({get:()=>shot.value?.videoSeed??'',set:value=>{if(shot.value&&!locked.value)shot.value.videoSeed=value===''?null:Number(value);}});
function candidateSeed(item){return state.value.assets.find(asset=>asset.id===item.id)?.storyGeneration?.seed;}
function chooseLastFrame(){if(!locked.value&&localVideo.value&&!assetReferenceMode.value&&shot.value)picker.value={kind:'image',lastFrame:true,title:'选择镜头结束画面（尾帧）',draftId:draft.value.id,...shotPayload()};}
const narrationMissing=computed(()=>story.value.narrationMode==='upstream'&&!episode.value?.narrationAssetId&&(story.value.episodes.length>1||!draft.value.voice.audioId));
const candidatePresets=computed(()=>storyCandidatePresets(draft.value,story.value));
const progress=computed(()=>storyEpisodeProgress(story.value,episode.value,{media:state.value.assets,sourceChanged:sourceChanged.value,narrationMissing:narrationMissing.value,videoProtocol:state.value.settings.provider.storyVideoProtocol||'comfy-h3',presets:candidatePresets.value}));
// 当前查看位置独立于制作完成度，不能用历史成片把分镜页标为合成页。
const videoSection=ref('frame');
const visibleProgressStage=computed(()=>tab.value==='episodes'?'shots':tab.value==='assets'?'assets':({frame:'frames',motion:'videos',composition:'compose'})[videoSection.value]||'frames');
const visibleProgressAction=computed(()=>{
  const target={tab:tab.value,episodeId:episode.value?.id||''};
  if(tab.value==='episodes')return {label:sourceChanged.value?'检查创作来源':episode.value?'继续编辑本集分镜':'设置创作来源与集数',reason:sourceChanged.value?'创作来源尚未确认或已变化，请先核对来源，再继续分集与分镜。':episode.value?.shots.length?'当前为分集分镜：编辑本集剧本、拆分镜头、绑定或提取资产。确认后再进入资产图片。':'先确认创作来源和集数，完成拆集后再拆分本集镜头。',target:{...target,section:episode.value&&!sourceChanged.value?'episode':'source'}};
  if(tab.value==='assets')return {label:'查看本集资产图片',reason:'当前为资产图片：检查本集绑定的人物、场景和道具，生成或导入图片并确认选用。',target:{...target,section:'asset'}};
  if(progress.value.next.stage===visibleProgressStage.value)return progress.value.next;
  const view=({frame:{label:'查看当前镜头画面参考',reason:'当前查看画面参考，请核对镜头构图或绑定的资产图，再生成动态视频。'},motion:{label:'查看当前镜头视频',reason:'当前查看镜头视频，请按本镜头要求生成、预览并明确选用。'},composition:{label:'查看当前集合成',reason:'当前查看合成，请先确认本集各镜头有效版本与旁白，再合成和检查完整成片。'}})[videoSection.value];
  return {...view,target:{...target,section:videoSection.value}};
});
watch(tab,()=>{videoSection.value='frame';},{flush:'sync'});
const creationSteps=computed(()=>{
  const stages=progress.value.stages,ready=index=>!sourceChanged.value&&stages[index].done;
  const imagesReady=ready(0)&&ready(1),videosReady=imagesReady&&ready(2)&&ready(3);
  return [
    ...(!props.productMode?[{id:'episodes',label:'分集分镜',description:'拆分镜头，提取资产',target:{tab:'episodes'},done:ready(0),enabled:true},{id:'assets',label:'资产图片',description:'生成并确认人物、场景、道具',target:{tab:'assets'},done:ready(1),enabled:ready(0)}]:[]),
    {id:'videos',label:props.productMode?'逐镜动态视频':'镜头视频',description:'按分镜与资产生成并确认',target:{tab:'videos',section:'frame'},done:ready(2)&&ready(3),enabled:props.productMode||imagesReady},
    {id:'composition',label:'合成当前集',description:'检查成片，交接网感剪辑',target:{tab:'videos',section:'composition'},done:ready(4),enabled:videosReady}
  ];
});
function creationStepDisabledReason(item){
  if(voiceTransaction.value)return voiceWorkingReason;
  if(modelSettingsWorking.value)return '正在保存或检查模型配置，请稍候再切换步骤';
  if(activeRun.value)return '存在执行中或待核验的任务，请先到任务中心查询原任务';
  if(busy.value||pending.value||saving.value)return '当前操作正在处理或保存，请稍候再切换步骤';
  if(workflowLocked.value)return '当前工作流正在处理，请稍候再切换步骤';
  if(item?.enabled)return '';
  if(item?.id==='assets')return '请先完成并拆分分镜';
  if(item?.id==='videos')return props.productMode?'请先准备产品介绍分镜':'请先完成并确认资产图片';
  if(item?.id==='composition')return '请先确认所有镜头视频';
  return '请先完成前序步骤';
}
const currentCreationStep=computed(()=>tab.value==='videos'&&videoSection.value==='composition'?'composition':tab.value);
const creationStepIndex=computed(()=>creationSteps.value.findIndex(item=>item.id===currentCreationStep.value));
const nextCreationStep=computed(()=>creationSteps.value[creationStepIndex.value+1]);
const previousCreationStep=computed(()=>creationSteps.value[creationStepIndex.value-1]);
const advanceReason=computed(()=>{
  if(sourceChanged.value)return '请先核对并确认创作来源。';
  if(!episode.value?.shots.length)return '请先完成本集分镜，再提取资产。';
  if(currentCreationStep.value==='assets'&&!progress.value.stages[1].done)return '请先提取并绑定本集资产，再生成或导入图片并确认选用。';
  if(currentCreationStep.value==='videos'&&progress.value.stages.slice(1,4).some(item=>!item.done))return '请先确认本集资产、画面参考与各镜头视频，再合成当前集。';
  return '';
});
async function selectCreationStep(item){
  if(locked.value||!item?.enabled)return;
  await selectTab(item.target.tab);
  if(item.target.section)await goTo(item.target);
}
async function advanceCreation(){if(nextCreationStep.value&&!advanceReason.value)await selectCreationStep(nextCreationStep.value);}
const episodeResult=computed(()=>state.value.assets.find(item=>item.id===episode.value?.resultId&&item.type==='video'));
const handoffBlockedReason=computed(()=>{
  if(locked.value)return '当前操作正在处理或等待确认，请处理后再进入网感剪辑。';
  if(!episode.value)return '请先完成当前集分镜并合成当前集，再进入网感剪辑。';
  if(sourceChanged.value)return '创作来源已变化，请核对后重新合成当前集。';
  if(!episode.value.resultId)return '请先完成当前集所有镜头并合成当前集，再进入网感剪辑。';
  if(!episodeResult.value)return '当前集成片不可用，请重新合成当前集。';
  return '';
});
const unregisterHandoffStatus=registerStoryHandoffStatus?.(taskId,handoffBlockedReason);
onBeforeUnmount(()=>unregisterHandoffStatus?.());
async function handoffToEditing(){
  if(locked.value)return false;
  const message=handoffBlockedReason.value;
  if(message){
    error.value=message;notify(message,'error');
    await goTo(progress.value.next.target);return false;
  }
  const result=await run('useStoryEpisode',{episodeId:episode.value.id},'将当前集交接后续剪辑');
  if(!result&&error.value)notify(error.value,'error');
  return !!result;
}
defineExpose({handoffToEditing});
const narrationAlignment=computed(()=>storyNarrationAlignment(story.value,episode.value));
const shotSpeechComposeReason=computed(()=>{
 for(const [index,item] of (episode.value?.shots||[]).entries()){
  if(item.soundtrack?.mode!=='external-voiceover')continue;
  const prefix='镜头 '+(index+1)+'：';
  if(story.value.narrationMode==='upstream'||story.value.productIntroduction)return prefix+'外部画外配音不能与整集旁白或商品介绍流程并用，请核对声音方式。';
  if(!item.selectedSpeechId)return prefix+'请先生成、试听并选用本镜画外配音。';
  const candidate=item.speechCandidates?.find(value=>value.id===item.selectedSpeechId);
  if(!candidate||candidate.status!=='ready')return prefix+'已选配音失效，请重新生成并选用。'+(candidate?.reason||'');
  const material=state.value.assets.find(value=>value.id===candidate.id&&value.type==='audio');
  if(!material)return prefix+'配音素材未找到，请刷新素材后核对。';
  const duration=Number.isFinite(material.duration)?material.duration:candidate.duration;
  if(!Number.isFinite(duration)||duration<=0)return prefix+'配音时长未记录，暂不能合成。';
  if(!Number.isFinite(Number(item.duration))||Number(item.duration)<=0)return prefix+'镜头时长无效，请先检查分镜。';
  if(duration>Number(item.duration))return prefix+'配音超出本镜时长，请调整后重新生成，不能截字或变速。';
 }
 return '';
});
const composeReason=computed(()=>!episode.value?.shots.length?'请先拆分镜头':narrationAlignment.value.reason||shotSpeechComposeReason.value||(progress.value.stages.slice(1,4).some(item=>!item.done)?'请先确认当前集引用资产、各镜头画面参考和视频的有效版本':narrationMissing.value?'请选择当前集旁白音频后再合成':''));
const versionConflict=computed(()=>storyVersionConflict(error.value));
const currentEpisodeLabel=computed(()=>episode.value?episodeName(episode.value,story.value.episodes.findIndex(item=>item.id===episode.value.id)):'尚未拆集');
const episodeSeconds=computed(()=>episode.value?.shots.reduce((sum,item)=>sum+(Number(item.duration)||0),0)||0);
const episodeResultDuration=computed(()=>{
 const duration=Number(episodeResult.value?.duration);
 return Number.isFinite(duration)&&duration>0?duration.toFixed(2)+' 秒':'未记录';
});
const episodeTimingNote=computed(()=>{
 if(story.value.narrationMode==='upstream')return '按本集实际旁白对齐切点，为无台词画面安排停顿和转场。';
 if(episode.value?.shots.some(item=>item.soundtrack?.mode==='external-voiceover'))return '有配音的镜头请核对音频与镜头长度，其余镜头按动作和转场安排。';
 return '无独立旁白，按画面动作和转场安排每镜长度。';
});
const effectiveNarrationId=computed(()=>story.value.narrationMode==='upstream'?(episode.value?.narrationAssetId||(story.value.episodes.length===1?draft.value.voice?.audioId:'')): '');
const selectedNarration=computed(()=>effectiveNarrationId.value?state.value.assets.find(item=>item.id===effectiveNarrationId.value&&item.type==='audio'):undefined);
const selectedNarrationSource=computed(()=>!selectedNarration.value?'':episode.value?.narrationAssetId?(episode.value.narrationAssetId===draft.value.voice?.audioId?'第三步配音（已指定）':'本集指定音频'):'第三步配音（单集默认）');
const narrationTimingStatus=ref(''),narrationTimingError=ref(''),referenceMappingEstimated=ref(false);
const canAlignNarration=computed(()=>!locked.value&&!sourceChanged.value&&!!episode.value?.shots.length&&!!selectedNarration.value);
const narrationTimingLabel=computed(()=>narrationAlignment.value.label);
async function alignNarration(estimated=false,referenceMapping=false){
  if(!canAlignNarration.value)return;
  narrationTimingStatus.value='';narrationTimingError.value='';
  // 识别严格对齐为默认；可信稿映射与词内估算均需用户独立明确选择。
  const result=await run('alignStoryNarration',{episodeId:episode.value.id,...(estimated?{allowEstimated:true}:{}),...(referenceMapping?{allowReferenceMapping:true}:{})},referenceMapping?'按确认稿映射识别切点':estimated?'按识别段估算镜头切点':'按旁白识别对齐镜头');
  if(result){referenceMappingEstimated.value=false;narrationTimingStatus.value=result.timing?.referenceMapping?'已保存确认稿映射，请逐镜回听差异与切点；原识别和音频未改写，不能据此证明实际发音正确。':Number(result.timing?.estimatedBoundaries)>0?'已保存估算切点，请逐镜回听复核后再生成视频。':'已保存识别对齐结果，请回听检查切点与镜头内容，不能据此认定全部准确。';}
  else narrationTimingError.value=error.value||'对齐未完成，请检查执行记录，当前镜头保持原状。';
}
const originalAudioPercent=computed({get:()=>storyOriginalAudioPercent(story.value),set:value=>{if(!locked.value)story.value.originalAudioVolume=Number(value)/100;}});
const originalAudioMode=computed({get:()=>story.value.originalAudioVolume===null?'auto':'custom',set:value=>{if(!locked.value)story.value.originalAudioVolume=value==='auto'?null:originalAudioPercent.value/100;}});
const upstreamTimingVisible=computed(()=>!props.productMode&&Number(story.value.episodeCount)===1&&story.value.episodes.length<=1&&story.value.narrationMode==='upstream');
const upstreamNarration=computed(()=>state.value.assets.find(item=>item.id===draft.value.voice?.audioId&&item.type==='audio'));
const upstreamNarrationDuration=computed(()=>{
  const duration=upstreamNarration.value?.duration;
  return typeof duration==='number'&&Number.isFinite(duration)&&duration>0?duration:null;
});
const upstreamTimingProblem=computed(()=>{
  if(!draft.value.voice?.audioId)return '请先到第三步生成或导入配音，再按配音设置计划时长。';
  if(!upstreamNarration.value)return '第三步配音不在当前音频素材中，请重新选择或导入配音。';
  if(upstreamNarrationDuration.value===null)return '第三步配音尚无可靠时长，请重新导入或生成音频后再设置。';
  if(upstreamNarrationDuration.value<4)return '当前配音不足4秒，短于动态镜头的最短时长。请补充文案并重新生成至少4秒的配音，再规划动态镜头。';
  if(upstreamNarrationDuration.value>600)return '第三步配音超过每集600秒上限。请缩短文案后重新配音，或改为多集并逐集指定旁白音频。';
  return '';
});
const plannedDurationLabel=computed(()=>Number.isFinite(story.value.episodeDuration)?story.value.episodeDuration.toFixed(2)+' 秒':'尚未有效设置');
const hasIndependentNarration=computed(()=>!!episode.value?.narrationAssetId&&episode.value.narrationAssetId!==draft.value.voice?.audioId);
const canUseUpstreamDuration=computed(()=>upstreamTimingVisible.value&&!locked.value&&!upstreamTimingProblem.value&&story.value.episodeDuration!==Number(upstreamNarrationDuration.value.toFixed(2)));
function useUpstreamDuration(){
  if(!canUseUpstreamDuration.value)return;
  // 只更新拆集计划，不改音频或选用新媒体；保存后沿用原指纹与版本失效规则。
  story.value.episodeDuration=Number(upstreamNarrationDuration.value.toFixed(2));
  notify('每集参考时长已按第三步配音设为 '+story.value.episodeDuration.toFixed(2)+' 秒。'+(story.value.episodes.length?'请按当前要求重新拆集，再重新拆分镜头。':'接下来按此时长拆集、拆分镜头。'));
}
const instructionKey=computed(()=>tab.value==='assets'?asset.value?.id:shot.value?.id);
const correction=computed({get:()=>instructions.value[instructionKey.value]||'',set:value=>{if(instructionKey.value)instructions.value[instructionKey.value]=value;}});
const shotDesignContext=computed(()=>JSON.stringify({id:draft.value.id,episodeId:episode.value?.id,shotId:shot.value?.id,story:story.value,product:draft.value.product,finalText:draft.value.finalText,confirmed:draft.value.confirmed,audioId:draft.value.voice?.audioId}));
watch(shotDesignContext,()=>{shotDesignVersion++;shotDesignCandidate.value=null;},{flush:'sync'});
watch(shotDesignInstruction,()=>{shotDesignVersion++;shotDesignCandidate.value=null;},{flush:'sync'});
watch([()=>draft.value.id,()=>episode.value?.id,()=>shot.value?.id],()=>{shotDesignInstruction.value='';translationStatus.value='';},{flush:'sync'});

async function proposeShotDesign(){
  if(!props.productMode||locked.value||!shot.value||sourceChanged.value)return;
  const request=++shotDesignRequest,scope={id:draft.value.id,...shotPayload()},instruction=shotDesignInstruction.value.trim();
  pending.value=true;error.value='';shotDesignCandidate.value=null;let failure;
  try{
    const result=await act('优化当前产品镜头为中文',async()=>{try{
      await persist();
      if(draft.value.id!==scope.id||episode.value?.id!==scope.episodeId||shot.value?.id!==scope.shotId)throw Error('当前镜头已切换，请在需要优化的镜头重新操作');
      const context=shotDesignContext.value,version=shotDesignVersion;
      const proposal=await call('proposeProductShotDesign',{...scope,instruction});
      return{proposal,context,version};
    }catch(e){failure=e;throw e;}});
    if(!result)throw failure||Error('镜头优化未完成，请检查任务执行记录');
    if(request!==shotDesignRequest||result.version!==shotDesignVersion||result.context!==shotDesignContext.value){error.value='镜头或来源已变化，本次优化建议已作废，请重新优化';return;}
    const proposal=result.proposal;
    if(proposal?.stale||Number(proposal?.revision)!==Number(story.value.revision))throw Error('镜头版本已变化，本次优化建议已作废，请重新优化');
    if(!proposal?.inputHash||!proposal?.design||shotDesignKeys.some(key=>typeof proposal.design[key]!=='string'||!proposal.design[key].trim()))throw Error('优化服务未返回完整镜头设计，请重试');
    shotDesignCandidate.value={...scope,context:result.context,version:result.version,inputHash:proposal.inputHash,revision:proposal.revision,design:proposal.design,before:Object.fromEntries(shotDesignFields.map(([key])=>[key,shotDisplay.value[key]||'']))};
  }catch(e){error.value=e.message;}finally{pending.value=false;}
}
function cancelShotDesign(){shotDesignRequest++;shotDesignCandidate.value=null;}
async function applyShotDesign(){
  const candidate=shotDesignCandidate.value;if(locked.value||!candidate)return;
  if(candidate.version!==shotDesignVersion||candidate.context!==shotDesignContext.value||candidate.id!==draft.value.id||candidate.episodeId!==episode.value?.id||candidate.shotId!==shot.value?.id||Number(candidate.revision)!==Number(story.value.revision)||sourceChanged.value){cancelShotDesign();error.value='镜头或来源已变化，不能应用旧建议，请重新优化';return;}
  // 只替换设计字段，旁白、事实、素材和时间轴继续由原流程管理。
  const design=candidate.design;cancelShotDesign();
  for(const key of shotDesignKeys)shot.value[key]=design[key];
  await run('saveStory',{},'应用并保存中文镜头设计');
}

// 商品来源核对只通过专用接口建立合同，不把客户端快照或商家声明当成检测结论。
const commerceSourceKind=ref(''),commerceSourceNote=ref(''),commerceProductAssetId=ref(''),commerceImageIds=ref([]),commerceFactRefs=ref([]),commerceReviewNote=ref(''),commerceAcknowledged=ref(false);
const commercePreview=ref(null),commerceError=ref(''),commerceNotice=ref(''),commerceErrorElement=ref(null);
const commerceClearReason=ref(''),commerceClearAcknowledged=ref(false);
let commerceVersion=0,commerceDisposed=false;
const commerceProduct=computed(()=>draft.value.product||{});
const commerceSourceRun=computed(()=>state.value.runs.find(item=>item.id===commerceProduct.value.sourceRunId&&item.draftId===draft.value.id&&item.type==='product-collect'&&item.status==='succeeded'&&!item.output?.stale&&item.output?.sourceUrl===commerceProduct.value.url&&item.output?.product));
const commerceFacts=computed(()=>{
  const p=commerceProduct.value,labels={title:'商品名称',description:'商品描述',brand:'品牌',sku:'货号',price:'价格',currency:'币种'};
  return [...Object.entries(labels).map(([ref,label])=>({ref,label,value:String(p[ref]??'').trim()})).filter(item=>item.value),...(p.specifications||[]).map((item,index)=>({ref:'specifications.'+index,label:'规格：'+String(item.name||'').trim(),value:{name:String(item.name||'').trim(),value:String(item.value??'').trim()}})).filter(item=>item.value.name&&item.value.value)];
});
const commerceAllImages=computed(()=>{
  const p=commerceProduct.value,media=state.value.assets||[],rows=[];
  for(const id of p.assetIds||[]){const item=media.find(asset=>asset.id===id&&asset.type==='image');if(item)rows.push({id,name:item.name||'商品图片',role:p.imageRoles?.[id]||'product',provenance:'本地导入 · 来源关系未核验'});}
  const report=commerceSourceRun.value;
  if(report)for(const index of p.selectedIndices||[]){
    const remote=report.output.product.images?.[index];if(!remote)continue;
    for(const item of media.filter(asset=>asset.type==='image'&&asset.productSource?.sourceRunId===report.id&&asset.productSource?.url===remote.url)){
      if(!rows.some(row=>row.id===item.id))rows.push({id:item.id,name:item.name||'页面商品图',role:p.imageRoles?.['remote:'+index]||p.imageRoles?.[item.id]||(remote.kind==='detail'?'detail':'product'),provenance:'本稿页面采集 · 商家资料'});
    }
  }
  return rows.sort((a,b)=>a.id.localeCompare(b.id));
});
const commerceImages=computed(()=>commerceAllImages.value.filter(item=>['product','detail'].includes(item.role)));
const commerceProps=computed(()=>story.value.assets.filter(item=>item.kind==='prop'&&item.role!=='icon'));
const commerceProp=computed(()=>commerceProps.value.find(item=>item.id===commerceProductAssetId.value));
const commerceBinding=computed(()=>story.value.commerceBinding);
const commerceEnvironment=computed(()=>JSON.stringify({
  id:draft.value.id,product:{facts:commerceFacts.value,url:commerceProduct.value.url||'',sourceRunId:commerceProduct.value.sourceRunId||'',assetIds:commerceProduct.value.assetIds||[],selectedIndices:commerceProduct.value.selectedIndices||[],imageRoles:commerceProduct.value.imageRoles||{}},
  props:commerceProps.value.map(item=>({id:item.id,kind:item.kind,name:item.name,description:item.description,prompt:item.prompt,selectedImageId:item.selectedImageId,images:item.images})),
  source:commerceSourceRun.value?.output,images:commerceAllImages.value,
  media:commerceAllImages.value.map(image=>{const item=state.value.assets.find(asset=>asset.id===image.id);return{id:item.id,type:item.type,path:item.path,productSource:item.productSource};})
}));
const commerceContext=computed(()=>JSON.stringify({environment:commerceEnvironment.value,story:story.value,productMode:props.productMode,source:commerceSourceKind.value,note:commerceSourceNote.value,prop:commerceProductAssetId.value,images:commerceImageIds.value.slice().sort(),facts:commerceFactRefs.value.slice().sort(),reviewNote:commerceReviewNote.value,clearReason:commerceClearReason.value}));
const commerceSavedEnvironment=ref('');
watch(()=>commerceBinding.value?.bindingHash,()=>{commerceSavedEnvironment.value=commerceBinding.value?commerceEnvironment.value:'';commerceClearReason.value='';commerceClearAcknowledged.value=false;},{immediate:true,flush:'sync'});
const commerceBindingReason=computed(()=>{
  const binding=commerceBinding.value;if(!binding)return '';
  if(binding.draftId!==draft.value.id)return '绑定不属于当前任务，请重新核对。';
  if(commerceSavedEnvironment.value&&commerceSavedEnvironment.value!==commerceEnvironment.value)return '商品资料、来源或道具已变化，请重新核对。';
  const prop=commerceProps.value.find(item=>item.id===binding.productAsset?.id);
  if(!prop||prop.selectedImageId!==binding.productAsset.selectedImageId||!prop.images?.some(item=>item.id===prop.selectedImageId&&item.status==='ready'))return '商品道具或选图已变化，请重新核对。';
  if(!binding.images?.length||binding.images.some(image=>!commerceImages.value.some(item=>item.id===image.id&&item.role===image.role)))return '核对图片不在当前商品图清单内，请重新核对。';
  if(binding.facts?.some(fact=>JSON.stringify(commerceFacts.value.find(item=>item.ref===fact.ref)?.value)!==JSON.stringify(fact.value)))return '已核对的商品资料发生变化，请重新核对。';
  if(binding.source?.kind==='product-collect'&&binding.source.runId!==commerceSourceRun.value?.id)return '本稿采集来源已变化或失效，请重新核对。';
  if(binding.source?.kind==='local-import'&&(commerceProduct.value.sourceRunId||(commerceProduct.value.selectedIndices||[]).length||binding.source.declaredUrl!==(commerceProduct.value.url||'').trim()))return '本地资料的来源选择已变化，请重新核对。';
  return '';
});
const commerceBindingLabel=computed(()=>!commerceBinding.value?'未核对':commerceBindingReason.value?'需重新核对':'已保存绑定，服务端仍会复核');
function commerceTime(value){return value&&Number.isFinite(Date.parse(value))?new Date(value).toLocaleString('zh-CN'):'暂无可靠核对时间';}
function commerceFactText(value){return value&&typeof value==='object'?value.name+'：'+value.value:String(value??'');}
const commerceValidationReason=computed(()=>{
  if(props.productMode||story.value.productIntroduction)return '产品介绍使用原有合同，此处仅核对普通故事的商品来源。';
  if(draft.value.id!==taskId)return '任务已切换，请重新进入当前任务的创作工作台后核对。';
  if(!String(commerceProduct.value.title||'').trim())return '先在第一步商品资料中填写商品名称与来源。';
  if(!['product-collect','local-import'].includes(commerceSourceKind.value))return '请选择本稿页面采集或本地导入资料。';
  if(commerceSourceKind.value==='product-collect'&&!commerceSourceRun.value)return '当前没有可用的同稿采集记录，请回商品资料重新采集并核对链接。';
  if(commerceSourceKind.value==='local-import'){
    if(commerceProduct.value.sourceRunId||(commerceProduct.value.selectedIndices||[]).length)return '本地路线不能沿用页面采集选择，请先在商品资料中清除旧采集来源。';
    if(!commerceSourceNote.value.trim()||commerceSourceNote.value.length>1500)return '请填写不超过1500字的本地资料来源说明；来源关系仍未核验。';
  }
  if(!commerceImageIds.value.length||commerceImageIds.value.length>20||commerceImageIds.value.some(id=>!commerceImages.value.some(item=>item.id===id)))return '请选择1至20张当前真实商品图或详情图，图标不可代替商品。';
  const prop=commerceProp.value;
  if(!prop)return '请选择当前故事内已有的真实商品道具；不要使用人物、场景或图标。';
  if(!commerceImageIds.value.includes(prop.selectedImageId)||!prop.images?.some(item=>item.id===prop.selectedImageId&&item.status==='ready'))return '道具当前选图必须是本次勾选的真实商品图，并已在资产图片中明确选用。';
  if(!commerceFactRefs.value.length||commerceFactRefs.value.some(ref=>!commerceFacts.value.some(item=>item.ref===ref)))return '请选择至少一项当前非空商品资料。';
  if(commerceReviewNote.value.length>1500)return '核对备注不能超过1500字。';
  return '';
});
watch(commerceContext,()=>{
  commerceVersion++;commerceAcknowledged.value=false;commerceClearAcknowledged.value=false;commerceError.value='';
  if(commercePreview.value){commercePreview.value=null;commerceNotice.value='资料、选图、故事或核对输入已变化，旧预览已撤销，请重新预览。';}
},{flush:'sync'});
watch(()=>draft.value.id,()=>{
  commercePreview.value=null;commerceSourceKind.value='';commerceSourceNote.value='';commerceProductAssetId.value='';commerceImageIds.value=[];commerceFactRefs.value=[];commerceReviewNote.value='';commerceAcknowledged.value=false;commerceClearReason.value='';commerceClearAcknowledged.value=false;commerceError.value='';commerceNotice.value='任务已切换，请按当前资料重新核对。';
},{flush:'sync'});
onBeforeUnmount(()=>{commerceDisposed=true;commerceVersion++;});
function commerceRequest(){return{id:draft.value.id,sourceChoice:commerceSourceKind.value==='local-import'?{kind:'local-import',note:commerceSourceNote.value.trim()}:{kind:'product-collect'},productAssetId:commerceProductAssetId.value,imageIds:[...commerceImageIds.value],factRefs:[...commerceFactRefs.value]};}
function commerceStillCurrent(record){return !commerceDisposed&&draft.value.id===record.request.id&&record.version===commerceVersion&&record.context===commerceContext.value;}
async function commerceFailure(message){commerceError.value=message;await nextTick();commerceErrorElement.value?.focus();}
async function previewCommerceBinding(){
  if(locked.value)return;
  commerceError.value='';commerceNotice.value='';commercePreview.value=null;commerceAcknowledged.value=false;
  if(commerceValidationReason.value){await commerceFailure(commerceValidationReason.value);return;}
  const id=draft.value.id;pending.value=true;let failure;
  try{
    const record=await act('预览商品来源核对',async()=>{try{
      await persist();
      if(draft.value.id!==id||commerceDisposed)throw Error('任务已切换，未继续核对其他稿件');
      if(commerceValidationReason.value)throw Error(commerceValidationReason.value);
      const request=commerceRequest(),context=commerceContext.value,version=commerceVersion;
      const value=await call('previewStoryProductBinding',request);return{request,context,version,value};
    }catch(e){failure=e;throw e;}});
    if(!record)throw failure||Error('未取得可确认的预览，请查看错误后重新预览');
    if(!commerceStillCurrent(record))throw Error('核对期间资料或任务已变化，返回预览已撤销，请重新核对');
    const value=record.value;
    if(!value||value.draftId!==id||value.revision!==story.value.revision||!/^[a-f0-9]{64}$/.test(value.reviewHash||'')||!value.source||value.source.kind!==record.request.sourceChoice.kind||!Array.isArray(value.images)||value.images.length!==record.request.imageIds.length||value.images.some(image=>!record.request.imageIds.includes(image.id)||!['product','detail'].includes(image.role))||!Array.isArray(value.facts)||value.facts.length!==record.request.factRefs.length||value.facts.some(fact=>!record.request.factRefs.includes(fact.ref)||fact.kind!==(value.source.kind==='product-collect'?'merchant-claim':'user-statement'))||value.productAsset?.id!==record.request.productAssetId||value.productAsset?.selectedImageId!==commerceProp.value?.selectedImageId)throw Error('核对服务未返回与当前选择一致的完整预览，请重新核对');
    commercePreview.value=record;commerceNotice.value='请逐项核对以下服务端返回的来源、资料与原图，再明确确认。';
  }catch(e){await commerceFailure(e.message);}finally{pending.value=false;}
}
async function confirmCommerceBinding(){
  if(locked.value||!commercePreview.value||!commerceAcknowledged.value)return;
  const record=commercePreview.value;
  if(!commerceStillCurrent(record)||dirty.value){commercePreview.value=null;await commerceFailure('旧预览已失效，请按当前资料重新预览');return;}
  pending.value=true;commerceError.value='';commerceNotice.value='';let failure,saved;
  try{
    const result=await act('确认商品来源绑定',async()=>{try{
      if(!commerceStillCurrent(record))throw Error('资料或任务已变化，未提交旧预览');
      saved=await call('confirmStoryProductBinding',{...record.request,revision:record.value.revision,expectedReviewHash:record.value.reviewHash,reviewNote:commerceReviewNote.value.trim()});return saved;
    }catch(e){failure=e;throw e;}});
    if(!result)throw failure||Error('未取得可确认的保存结果，请刷新原任务后重新核对');
    if(!commerceStillCurrent(record))throw Error('服务端已返回原任务的保存结果，但当前任务或资料已变化；未覆盖当前编辑，请刷新原任务核对');
    if(!result.story||!result.binding||result.binding.draftId!==record.request.id||result.binding.review?.reviewHash!==record.value.reviewHash||result.story.commerceBinding?.bindingHash!==result.binding.bindingHash)throw Error('保存结果缺少一致的商品绑定，请刷新原任务核对');
    commercePreview.value=null;commerceAcknowledged.value=false;hydrate(result.story);
    commerceNotice.value='商品来源绑定已保存；后续生成仍会复核，成片质量尚未验收。';notify('商品来源绑定已保存','success');
  }catch(e){
    commercePreview.value=null;commerceAcknowledged.value=false;
    const message=e.message+(saved?'。请检查原任务的服务端记录，不要直接重试旧预览。':'。旧预览已撤销，请重新预览后再确认。');
    await commerceFailure(message);if(draft.value.id!==record.request.id)notify(message,'error');
  }finally{pending.value=false;}
}

async function clearCommerceBinding(){
  if(locked.value||!commerceBinding.value)return;
  const reason=commerceClearReason.value.trim();
  if(dirty.value||!reason||commerceClearReason.value.length>2000||!commerceClearAcknowledged.value){await commerceFailure('请先保存当前编辑，填写本次解除原因，并明确确认解除影响');return;}
  const record={request:{id:draft.value.id},context:commerceContext.value,version:commerceVersion,revision:story.value.revision,bindingHash:commerceBinding.value.bindingHash};
  if(record.request.id!==taskId){await commerceFailure('任务已切换，请重新进入原任务核对后再解除');return;}
  commercePreview.value=null;commerceAcknowledged.value=false;pending.value=true;commerceError.value='';commerceNotice.value='';let failure,saved;
  try{
    const result=await act('解除商品来源绑定',async()=>{try{
      if(!commerceStillCurrent(record))throw Error('当前任务或解除输入已变化，未提交旧操作');
      saved=await call('clearStoryProductBinding',{id:record.request.id,revision:record.revision,expectedBindingHash:record.bindingHash,reason});return saved;
    }catch(e){failure=e;throw e;}});
    if(!result)throw failure||Error('未取得可确认的解除结果，请刷新原任务后核对');
    if(!commerceStillCurrent(record))throw Error('服务端已返回原任务的解除结果，但当前任务或编辑已变化；未覆盖当前编辑，请刷新原任务核对');
    if(!result.story||result.story.commerceBinding!==undefined||result.cleared!==true)throw Error('解除结果不完整，请刷新原任务核对');
    hydrate(result.story);commerceClearReason.value='';commerceClearAcknowledged.value=false;
    commerceNotice.value='已解除商品来源绑定，原素材和历史候选保留。旧图若已失效，请通过原有导入动作重新导入商品图取得新素材ID，再选用、预览并明确确认；旧图不会自动恢复。';notify('商品来源绑定已解除，请重新核对','success');
  }catch(e){
    commerceClearAcknowledged.value=false;
    const message=e.message+(saved?'。请检查原任务的服务端记录，不要重复解除。':'。没有自动重绑，请核对当前服务端状态后再操作。');
    await commerceFailure(message);if(draft.value.id!==record.request.id)notify(message,'error');
  }finally{pending.value=false;}
}

function hydrate(value){story.value=storyEditorValue({...draft.value,story:value});baseline.value=JSON.stringify(story.value);storyUiDrafts.delete(taskId);}
watch(()=>draft.value.id,()=>{voiceReferenceEditor.value?.stop?.();voiceWorking.value=false;voiceWorkingRole.value='';voiceMaterialSync.value={draftId:'',sampleId:'',pending:false,error:''};hydrate(draft.value.story);episodeId.value='';shotId.value='';assetId.value='';checkedShots.value=[];checkedAssets.value=[];batchStopRunId.value='';error.value='';});
watch([()=>remoteStory.value?.revision,voiceTransaction],()=>{if(!dirty.value&&!pending.value&&!saving.value&&!voiceTransaction.value&&remoteStory.value?.revision!==story.value.revision)hydrate(remoteStory.value);});
watch(()=>episode.value?.id,()=>{shotId.value='';checkedShots.value=[];narrationTimingStatus.value='';narrationTimingError.value='';referenceMappingEstimated.value=false;},{flush:'sync'});
// 成功通知仅对应刚完成的对齐；输入变化或凭据失效时清除通知，保留错误与映射审计。
watch(()=>JSON.stringify([story.value.narrationMode,story.value.sourceText,draft.value.voice?.audioId,episode.value?.text,episode.value?.narrationAssetId,episode.value?.narrationTiming?.invalidated,episode.value?.shots.map(item=>[item.id,item.text,item.duration])]),()=>{narrationTimingStatus.value='';},{flush:'sync'});
watch([()=>draft.value.id,()=>asset.value?.id,()=>asset.value?.description,()=>asset.value?.prompt],()=>{assetTranslationStatus.value='';},{flush:'sync'});
watch(()=>[kind.value,visibleAssets.value.map(item=>item.id).join(',')],()=>{if(!visibleAssets.value.some(item=>item.id===assetId.value))assetId.value=visibleAssets.value[0]?.id||'';});
watch(()=>visibleAssets.value.map(item=>item.id).join(','),()=>{checkedAssets.value=storyScopedSelection(checkedAssets.value,visibleAssets.value);},{flush:'sync'});
watch(()=>episode.value?.shots.map(item=>item.id).join(','),()=>{checkedShots.value=storyScopedSelection(checkedShots.value,episode.value?.shots);},{flush:'sync'});
watch(()=>[story.value.sourceText,story.value.episodeCount,story.value.episodeDuration],async()=>{const version=++fingerprintVersion;try{const value=await storyEpisodeFingerprint(story.value);if(version===fingerprintVersion)inputFingerprint.value=value;}catch{inputFingerprint.value='';}},{immediate:true});
function scheduleStorySave(){
 clearTimeout(saveTimer);if(!dirty.value)return;
 storyUiDrafts.set(taskId,{story:JSON.parse(JSON.stringify(story.value)),baseline:baseline.value});
 if(!baseLocked.value&&!voiceTransaction.value)saveTimer=setTimeout(()=>{if(!baseLocked.value&&!voiceTransaction.value&&dirty.value)persist().catch(e=>{error.value=e.message;});},1000);
}
watch(()=>JSON.stringify(story.value),scheduleStorySave);
watch([baseLocked,voiceTransaction],scheduleStorySave,{flush:'sync'});
watch(()=>state.value.assets.some(item=>item.id===voiceMaterialSync.value.sampleId),available=>{if(available&&voiceMaterialSync.value.error)voiceMaterialSync.value={...voiceMaterialSync.value,pending:false,error:''};});

async function persist(){
  clearTimeout(saveTimer);
  if(voiceTransaction.value)throw Error(voiceWorkingReason);
  if(saveRequest)return saveRequest;
  if(!dirty.value&&remoteStory.value)return {story:story.value};
  const snapshot=JSON.parse(JSON.stringify(story.value));saving.value=true;
  saveRequest=(async()=>{try{const result=await call('saveStory',{id:taskId,story:snapshot,revision:snapshot.revision});if(!result?.story)throw Error('服务器未返回已保存的非口播创作版本');if(draft.value.id===taskId)hydrate(result.story);else storyUiDrafts.delete(taskId);await refresh();return result;}catch(e){storyUiDrafts.set(taskId,{story:JSON.parse(JSON.stringify(story.value)),baseline:baseline.value});throw e;}finally{saving.value=false;saveRequest=null;}})();
  return saveRequest;
}
const unregisterLeaveGuard=registerPageLeaveGuard?.(()=>{if(!voiceTransaction.value)return true;notify(voiceWorkingReason);return false;});
const unregister=registerDraftFlusher?.(async()=>{if(draft.value.id!==taskId)return;if(voiceTransaction.value)throw Error(voiceWorkingReason);if(dirty.value||saveRequest)await persist();});
onBeforeUnmount(()=>{clearTimeout(saveTimer);unregisterLeaveGuard?.();voiceReferenceEditor.value?.stop?.();if(dirty.value)storyUiDrafts.set(taskId,{story:JSON.parse(JSON.stringify(story.value)),baseline:baseline.value});if(dirty.value||saveRequest)persist().catch(e=>notify('非口播编辑未能保存，已保留待恢复草稿：'+e.message,'error')).finally(()=>unregister?.());else unregister?.();});
async function run(action,payload={},label='保存非口播创作',nextTab){
  if(locked.value)return;
  const taskId=draft.value.id;pending.value=true;error.value='';let failure;
  try{
    const result=await act(label,async()=>{try{await persist();if(action==='saveStory')return{story:story.value};return await call(action,{id:taskId,...(typeof payload==='function'?payload():payload)});}catch(e){failure=e;throw e;}});
    if(!result)throw failure||Error('操作未完成，请检查任务执行记录');
    if(draft.value.id!==taskId)return;
    if(result.story)hydrate(result.story);else{await refresh();hydrate(remoteStory.value);}
    if(nextTab)tab.value=nextTab;
    return result;
  }catch(e){error.value=e.message;}finally{pending.value=false;}
}
function shotSpeechContextCurrent(context){return context?.draftId===taskId&&draft.value.id===context.draftId&&episode.value?.id===context.episodeId&&shot.value?.id===context.shotId;}
function checkShotSpeechContext(context){
 if(!shotSpeechContextCurrent(context))throw Error('任务或当前镜头已切换，本次配音操作未提交，请在目标镜头重新操作。');
 if(sourceChanged.value)throw Error('创作来源已变化，请先核对来源与分镜。');
}
function savedShotSpeechPayload(context){
 // 必须在 persist 返回后读取版本，不能把点击时的旧 revision 传给后端。
 checkShotSpeechContext(context);
 return {episodeId:context.episodeId,shotId:context.shotId,revision:story.value.revision};
}
async function saveShotSoundtrack(value,context){
 if(locked.value)return;
 if(!shotSpeechContextCurrent(context)){notify('任务或当前镜头已切换，请在目标镜头重新保存声音方式。','error');return;}
 shotSpeechError.value='';
 try{
  checkShotSpeechContext(context);
  if(value===null)delete shot.value.soundtrack;
  else{
   if(value?.version!==1||value.mode!=='external-voiceover'||typeof value.roleAssetId!=='string'||!value.roleAssetId)throw Error('声音方式无效，请重新选择角色。');
   shot.value.soundtrack={version:1,mode:'external-voiceover',roleAssetId:value.roleAssetId};
  }
  // 候选与选用字段保持原值，失效处理只接受正式保存回执。
  const result=await run('saveStory',{},'保存本镜声音方式');if(!result&&shotSpeechContextCurrent(context))shotSpeechError.value=error.value;
 }catch(e){if(shotSpeechContextCurrent(context))shotSpeechError.value=e.message;}
}
async function generateShotSpeech(context){
 if(locked.value)return;shotSpeechError.value='';
 try{checkShotSpeechContext(context);const result=await run('generateStoryShotSpeech',()=>savedShotSpeechPayload(context),'生成本镜画外配音');if(!result)shotSpeechError.value=error.value;}
 catch(e){shotSpeechError.value=e.message;}
}
async function selectShotSpeech(speechId,context){
 if(locked.value)return;shotSpeechError.value='';
 try{checkShotSpeechContext(context);const result=await run('selectStoryShotSpeech',()=>({...savedShotSpeechPayload(context),speechId}),'保存本镜配音选用');if(!result)shotSpeechError.value=error.value;}
 catch(e){shotSpeechError.value=e.message;}
}
function openShotSpeechRole(roleId,context){
 if(locked.value||!shotSpeechContextCurrent(context))return;
 // 画外说话角色可以不参与本镜画面，因此需要切到全剧资产列表。
 assetScope.value='all';kind.value='character';return goTo({tab:'assets',episodeId:context.episodeId,assetId:roleId,section:'asset'});
}
watch(()=>[draft.value.id,episode.value?.id,shot.value?.id],()=>{shotSpeechError.value='';});
async function splitEpisodes(){
  if(locked.value)return;
  if(story.value.sourceMode!=='custom')story.value.sourceText=upstream.value;
  if(!sourceConfirmed.value){error.value='请先在第二步确认最终文案，或切换为独立剧本';return;}
  if(!story.value.sourceText.trim()){error.value='请先填写非口播剧本';return;}
  if(!Number.isInteger(Number(story.value.episodeCount))||Number(story.value.episodeCount)<1){error.value='集数必须为正整数';return;}
  await run('splitStoryEpisodes',{},'按指定集数拆分剧本','episodes');
}
function assetPayload(){return{assetId:asset.value.id};}
function shotPayload(){return{episodeId:episode.value.id,shotId:shot.value.id};}
function addShot(){if(locked.value||!episode.value)return;const item=createStoryShot();episode.value.shots.push(item);shotId.value=item.id;}
function moveShot(offset){const list=episode.value.shots,index=list.findIndex(item=>item.id===shot.value.id),target=index+offset;if(locked.value||target<0||target>=list.length)return;[list[index],list[target]]=[list[target],list[index]];}
function deleteShot(){if(locked.value||!shot.value)return;episode.value.shots=episode.value.shots.filter(item=>item.id!==shot.value.id);shotId.value='';}
function addAsset(){if(locked.value)return;const item=createStoryAsset(kind.value==='all'?'character':kind.value);story.value.assets.push(item);assetScope.value='all';assetId.value=item.id;}
function removeAsset(){if(locked.value||!asset.value)return;const target=asset.value;if(story.value.episodes.some(item=>item.shots.some(s=>s.assetIds.includes(target.id)))){error.value='此资产仍被镜头引用，请先取消对应镜头的绑定再删除';return;}story.value.assets=story.value.assets.filter(item=>item.id!==target.id);assetId.value='';}
function setBinding(id,selected){if(!shot.value||locked.value)return;shot.value.assetIds=selected?[...new Set([...shot.value.assetIds,id])]:shot.value.assetIds.filter(value=>value!==id);if(!shot.value.assetIds.includes(shot.value.primaryReferenceAssetId))shot.value.primaryReferenceAssetId='';}
function chooseImage(target){if(!locked.value)picker.value={kind:'image',title:target.assetId?'为资产选用已有图片':'为镜头选用已有构图图',target};}
async function picked(item){const choice=picker.value;picker.value=null;if(!choice||locked.value)return;if(choice.lastFrame){if(choice.draftId===draft.value.id&&choice.episodeId===episode.value?.id&&choice.shotId===shot.value?.id&&!assetReferenceMode.value){shot.value.lastFrameId=item.id;await persist();}return;}if(choice.kind==='audio'){if(episode.value?.id===choice.episodeId)episode.value.narrationAssetId=item.id;return;}await run('selectStoryImage',{...choice.target,imageId:item.id},'选用已有图片');}
function candidateReady(item,kind='image'){return storyCandidateSelectable(item,kind,candidatePresets.value);}
function candidateCurrent(item,kind='image'){return storyCandidateAvailable(item,kind,candidatePresets.value);}
function selectedReady(node,kind='image',purpose='reference'){return storySelectedCandidate(node,kind,state.value.assets,candidatePresets.value,purpose);}
function describeCandidate(item,kind='image'){return storyCandidateDescription(item,{kind,presets:candidatePresets.value,selected:item.id===asset.value?.selectedImageId||item.id===shot.value?.selectedImageId||item.id===shot.value?.selectedVideoId});}
function candidateInstruction(item){return item.instruction||item.prompt||'未记录提示词';}
function episodeName(item,index){return '第 '+(index+1)+' 集 · '+(item.title||'未命名');}
function loadServer(){if(locked.value||!versionConflict.value)return;hydrate(remoteStory.value);error.value='';notify('已载入服务器保存的非口播版本');}
async function selectTab(value){
  if(locked.value)return;
  tab.value=value;await nextTick();
  // 切换页签后回到页签下的工作区起点，避免沿用上一页滚动位置造成错页感。
  rootElement.value?.querySelector('.story-toolbar')?.scrollIntoView({block:'start',behavior:'auto'});
}
async function goTo(target){
  if(!target||locked.value)return;const id=draft.value.id;
  if(target.episodeId&&story.value.episodes.some(item=>item.id===target.episodeId))episodeId.value=target.episodeId;
  tab.value=target.tab||tab.value;await nextTick();if(draft.value.id!==id)return;
  if(tab.value==='videos')videoSection.value=['motion','composition'].includes(target.section)?target.section:'frame';
  if(target.shotId&&episode.value?.shots.some(item=>item.id===target.shotId))shotId.value=target.shotId;
  if(target.assetId){kind.value='all';assetScope.value='episode';assetId.value=target.assetId;}
  await nextTick();if(draft.value.id!==id)return;
  const node=rootElement.value?.querySelector('[data-story-section="'+(target.section||'episode')+'"]');node?.scrollIntoView({block:'start',behavior:'auto'});node?.focus({preventScroll:true});
}
async function openModelSettings(){if(locked.value)return;modelSettings.value?.open?.();await nextTick();rootElement.value?.querySelector('.story-model-settings')?.scrollIntoView({block:'start',behavior:'auto'});}
function selectEpisode(id){if(!locked.value&&story.value.episodes.some(item=>item.id===id))episodeId.value=id;}
function selectShot(id){if(!locked.value&&episode.value?.shots.some(item=>item.id===id))shotId.value=id;}
function toggleChecked(target,id,checked){if(locked.value)return;target.value=checked?[...new Set([...target.value,id])]:target.value.filter(value=>value!==id);}
function checkShot(id,checked){toggleChecked(checkedShots,id,checked);}
function checkAsset(id,checked){toggleChecked(checkedAssets,id,checked);}
async function viewAsset(id){
  if(locked.value||!visibleAssets.value.some(item=>item.id===id))return;
  assetId.value=id;await nextTick();
  // 窄窗口详情在列表下方，选中后直接定位，省去再次滚动寻找。
  if(rootElement.value?.getBoundingClientRect().width<=860){
    const editor=rootElement.value.querySelector('[data-story-section="asset"]');
    editor?.scrollIntoView({block:'start',behavior:'auto'});editor?.focus({preventScroll:true});
  }
}
function selectShots(all){if(!locked.value)checkedShots.value=all?(episode.value?.shots||[]).map(item=>item.id):[];}
function selectAssets(mode){if(locked.value)return;checkedAssets.value=mode==='all'?visibleAssets.value.map(item=>item.id):mode==='missing'?visibleAssets.value.filter(item=>storyAssetNeedsGeneration(item,candidatePresets.value)).map(item=>item.id):[];}
async function extractAssets(mode='episode'){
  if(locked.value||!planningReady.value||!episode.value?.shots.length)return;
  const payload={episodeId:episode.value.id};if(mode==='current'){if(!shot.value)return;payload.shotId=shot.value.id;}else if(mode==='selected'){if(!selectedShotIds.value.length)return;payload.shotIds=[...selectedShotIds.value];}
  return run('extractStoryAssets',payload,mode==='current'?'提取当前镜头资产':mode==='selected'?'提取勾选镜头资产':'提取当前集资产','assets');
}
async function generateCheckedAssets(){
  if(locked.value||!planningReady.value||!selectedAssetIds.value.length)return;
  const assetIds=[...selectedAssetIds.value],corrections=Object.fromEntries(assetIds.map(id=>[id,instructions.value[id]||'']));batchStopRunId.value='';
  return run('generateStoryAssetImages',{assetIds,instructions:corrections},'批量生成资产图片');
}
async function stopBatch(){
  if(batchStopping.value)return;batchStopping.value=true;const id=draft.value.id;
  try{await refresh();if(draft.value.id!==id)return;const batch=recentBatch.value;if(!batch||!['running','queued'].includes(batch.status))throw Error('没有正在执行的批量任务，请查看原任务实际状态');if(batchStopRunId.value===batch.id)return;await call('cancelRun',{id:batch.id});batchStopRunId.value=batch.id;await refresh();}catch(e){error.value='停止批量生成失败：'+e.message;}finally{batchStopping.value=false;}
}
</script>

<template>
  <section ref="rootElement" class="story-studio" :aria-label="props.productMode?'产品介绍动态镜头工作台':'非口播创作工作台'" :aria-busy="locked">
    <header class="story-intro card"><div><span class="story-eyebrow">{{props.productMode?'产品介绍':'非口播创作'}}</span><h3>{{props.productMode?'产品介绍动态镜头':'非口播创作'}}</h3><p>{{props.productMode?'已关联商品脚本、确认文案、第三步旁白和商品素材；逐镜生成动态视频并确认后合成。':'从前文拆集与分镜，确认人物、场景和道具，再生成镜头视频。当前集成片可继续剪辑、制作封面和发布。'}}</p></div><button :disabled="locked" @click="navigate('settings')"><I name="Settings" :size="16"/>服务设置</button></header>
    <StoryModelSettings ref="modelSettings" :disabled="voiceTransaction" :disabled-reason="voiceWorkingReason" @inspection="modelInspection=$event" @working="modelSettingsWorking=$event"/><p v-if="voiceTransaction" class="story-notice" role="status">{{voiceWorkingReason}}</p>
    <p v-if="activeRun&&!busy" class="story-notice warning" role="status">当前非口播任务仍在执行或有远程结果待确认，请保留原任务，避免重复生成。<button @click="navigate('tasks')">进入任务中心查看 / 查询</button></p>
    <nav class="story-creation-nav" aria-label="按顺序制作当前集">
      <div class="story-creation-heading"><strong>制作顺序</strong><span>{{props.productMode?'已承接商品脚本与素材，逐镜生成并确认后合成；可返回修改镜头。':'先分镜，再确认资产，最后生成并合成视频；可返回前一步修改。'}}</span></div>
      <ol class="story-creation-steps" :class="{'product-steps':props.productMode}"><li v-for="(item,index) in creationSteps" :key="item.id"><button :disabled="locked||!item.enabled" :aria-current="currentCreationStep===item.id?'step':undefined" :class="{current:currentCreationStep===item.id,complete:item.done}" :title="creationStepDisabledReason(item)" @click="selectCreationStep(item)"><span class="story-step-number">{{index+1}}</span><span class="story-step-copy"><strong>{{item.label}}</strong><small>{{item.description}}</small><em>{{currentCreationStep===item.id?'当前步骤':locked?creationStepDisabledReason(item):item.done?item.id==='composition'?'已有成片，待检查':'已完成，可返回检查':item.enabled?'待完成':creationStepDisabledReason(item)}}</em></span></button><I v-if="index<creationSteps.length-1" class="story-step-arrow" name="ArrowRight" :size="16" aria-hidden="true"/></li></ol>
    </nav>
    <div class="story-toolbar"><strong>第 {{creationStepIndex+1}} 步 · {{creationSteps[creationStepIndex]?.label}}</strong><span class="story-save-state">{{dirty?'有未保存修改':'版本 '+story.revision+' · 已保存'}}</span><button v-if="splitHistory.length" type="button" @click="historyOpen=true">版本历史</button><button :disabled="locked||!dirty" @click="run('saveStory')"><I name="Save" :size="16"/>保存修改</button></div>
    <StorySplitHistory v-if="historyOpen" :entries="splitHistory" :assets="state.assets" @close="historyOpen=false"/>

    <details v-if="!props.productMode&&!story.productIntroduction" class="card product-commerce-panel">
      <summary><strong>商品短剧 · 来源核对（可选）</strong><span>{{commerceBindingLabel}}</span></summary>
      <div class="product-commerce-content">
        <p class="story-help">先在第一步准备商品资料，并在资产图片中为真实商品道具选用商品原图；此处只核对并绑定当前任务的来源。商家声明、用户资料均不等于检测事实。</p>
        <div v-if="commerceBinding" class="product-commerce-saved" role="status"><strong>{{commerceBindingLabel}}</strong><span>服务端核对时间：{{commerceTime(commerceBinding.review?.confirmedAt)}}</span><p v-if="commerceBindingReason">{{commerceBindingReason}}</p><p>已保存记录不保证原图文件现在仍未变化，服务端在确认和后续生成时继续复核。</p></div>
        <p v-if="story.commerceBindingHistory?.length" class="story-help">最近解除记录：{{commerceTime(story.commerceBindingHistory.at(-1).clearedAt)}} · {{story.commerceBindingHistory.at(-1).reason}}。历史由服务端保留。</p>
        <div v-if="commerceError" ref="commerceErrorElement" class="story-notice error" role="alert" tabindex="-1">{{commerceError}}</div>
        <fieldset :disabled="locked" class="product-commerce-fields">
          <legend>本次核对选择</legend>
          <div class="product-commerce-form-row">
            <label>资料来源<select v-model="commerceSourceKind"><option value="">请选择来源</option><option value="product-collect">本稿页面采集 · 商家声明</option><option value="local-import">本地导入 · 来源未核验</option></select></label>
            <label>故事中的真实商品道具<select v-model="commerceProductAssetId"><option value="">请选择已有商品道具</option><option v-for="item in commerceProps" :key="item.id" :value="item.id">{{item.name||'未命名道具'}}</option></select></label>
          </div>
          <label v-if="commerceSourceKind==='local-import'">本地资料来源说明<textarea v-model="commerceSourceNote" rows="2" maxlength="1500" placeholder="说明资料和图片由谁提供、从何处取得；此说明不构成来源核验。"></textarea></label>
          <p v-if="commerceSourceKind==='local-import'" class="story-help">本地导入的来源关系未核验；填写说明不会将图片升级为商家原图或检测事实。</p>
          <p v-if="!commerceProps.length" class="story-help">当前故事尚无真实道具。请先在资产图片中创建或提取商品道具，并明确选用真实商品图。</p>
          <details class="product-commerce-options"><summary>选择要核对的商品资料（已选 {{commerceFactRefs.length}} 项）</summary><div class="product-commerce-facts">
            <label v-for="fact in commerceFacts" :key="fact.ref"><input v-model="commerceFactRefs" type="checkbox" :value="fact.ref"/><span><strong>{{fact.label}}</strong><span>{{commerceFactText(fact.value)}}</span><small>{{commerceSourceKind==='product-collect'?'商家声明，未经检测':commerceSourceKind==='local-import'?'用户资料，未经检测':'请先明确资料来源'}}</small></span></label>
            <p v-if="!commerceFacts.length" class="story-help">暂无可核对的非空商品资料，请先补充商品信息。</p>
          </div></details>
          <details class="product-commerce-options"><summary>选择真实商品图与详情图（已选 {{commerceImageIds.length}} 张）</summary>
            <p class="story-help">只显示当前商品选中的正式图片资产。页面缩略图需先经现有商品流程保存为图片资产；图标不可代替商品主体。</p>
            <p v-if="commerceAllImages.length>commerceImages.length" class="story-help">已排除 {{commerceAllImages.length-commerceImages.length}} 张图标或用途无效的图片。</p>
            <div class="product-commerce-images"><figure v-for="image in commerceImages" :key="image.id">
              <label><input v-model="commerceImageIds" type="checkbox" :value="image.id"/><img :src="mediaUrl(image.id)" :alt="image.name+'，待核对商品来源图'" width="160" height="120" loading="lazy"/><strong>{{image.name}}</strong></label>
              <figcaption>{{image.role==='detail'?'详情图':'商品图'}} · {{image.provenance}}</figcaption><button type="button" @click="preview={id:image.id,title:image.name+' · 商品来源图'}">放大原图</button>
            </figure></div>
            <p v-if="!commerceImages.length" class="story-help">暂无符合条件的真实商品图片，请先准备商品图并明确选用。</p>
          </details>
          <label>本次核对备注（选填）<textarea v-model="commerceReviewNote" rows="2" maxlength="1500" placeholder="记录本次核对范围和仍不确定的事项；修改备注后需重新预览。"></textarea></label>
        </fieldset>
        <p v-if="!commercePreview&&commerceValidationReason" class="story-help">{{commerceValidationReason}}</p>
        <p v-if="commerceNotice" class="story-help" role="status">{{commerceNotice}}</p>
        <button v-if="!commercePreview" class="primary" :disabled="locked||!!commerceValidationReason" :title="commerceValidationReason" @click="previewCommerceBinding">{{pending?'正在核对…':'预览来源、资料与图片'}}</button>
        <section v-else class="product-commerce-review" aria-label="服务端商品来源核对预览">
          <h4>服务端核对预览</h4>
          <dl><dt>来源等级</dt><dd>{{commercePreview.value.source.kind==='product-collect'?'本稿页面采集 · 商家声明，未经检测':'本地导入 · 来源未核验，用户资料未经检测'}}</dd><dt>来源记录</dt><dd>{{commercePreview.value.source.kind==='product-collect'?commercePreview.value.source.sourceUrl:commercePreview.value.source.note}}</dd><template v-if="commercePreview.value.source.kind==='local-import'&&commercePreview.value.source.declaredUrl"><dt>用户声明链接（未核验）</dt><dd>{{commercePreview.value.source.declaredUrl}}</dd></template><template v-if="commercePreview.value.source.kind==='product-collect'"><dt>采集时间</dt><dd>{{commerceTime(commercePreview.value.source.fetchedAt)}}</dd></template><dt>商品道具</dt><dd>{{commerceProp?.name||'未命名道具'}} · {{commercePreview.value.productAsset.id}}</dd></dl>
          <ul class="product-commerce-review-facts"><li v-for="fact in commercePreview.value.facts" :key="fact.ref"><strong>{{commerceFacts.find(item=>item.ref===fact.ref)?.label||fact.ref}}：</strong>{{commerceFactText(fact.value)}}<small>{{fact.kind==='merchant-claim'?'商家声明，未经检测':'用户资料，未经检测'}}</small></li></ul>
          <div class="product-commerce-images"><figure v-for="image in commercePreview.value.images" :key="image.id"><img :src="mediaUrl(image.id)" :alt="'核对原图 '+image.id" width="160" height="120" loading="lazy"/><figcaption>{{image.id===commercePreview.value.productAsset.selectedImageId?'商品道具当前选图 · ':''}}{{image.role==='detail'?'详情图':'商品图'}} · {{image.provenance.kind==='imported'?'本地图片，来源关系未核验':'本稿页面采集图片'}}</figcaption><button type="button" @click="preview={id:image.id,title:'商品来源核对原图'}">放大原图</button></figure></div>
          <label class="product-commerce-ack"><input v-model="commerceAcknowledged" type="checkbox" :disabled="locked"/>我已核对本次来源、资料、原图及商品道具对应；其中声明不等于检测结论。</label>
          <div class="product-commerce-actions"><button class="primary" :disabled="locked||!commerceAcknowledged" @click="confirmCommerceBinding">{{pending?'正在保存核对…':'确认并保存商品来源'}}</button><button :disabled="locked" @click="commercePreview=null;commerceAcknowledged=false">返回修改选择</button></div>
        </section>
        <details v-if="commerceBinding" class="product-commerce-clear"><summary>解除绑定并重新核对</summary><div>
          <p>解除会清除受影响的当前选用、成片交接和下游引用；原素材与历史候选保留。若全局设定已变化或旧图已失效，请通过原有导入动作重新导入商品图取得新素材ID，再在商品资料与资产图片中选择新图、预览并确认来源；旧图不会自动恢复。</p>
          <p v-if="dirty" class="story-help">请先保存当前故事编辑，再解除所示版本的绑定。</p>
          <label>本次解除原因<textarea v-model="commerceClearReason" rows="2" maxlength="2000" :disabled="locked" placeholder="说明为何需要解除，例如商品原图已更换，需重新选用并核对。"></textarea></label>
          <label class="product-commerce-ack"><input v-model="commerceClearAcknowledged" type="checkbox" :disabled="locked"/>我确认解除当前绑定，并重新核对受影响的选用。</label>
          <button :disabled="locked||dirty||!commerceClearReason.trim()||commerceClearReason.length>2000||!commerceClearAcknowledged" @click="clearCommerceBinding">{{pending?'正在解除…':'解除当前绑定并重新核对'}}</button>
        </div></details>
      </div>
    </details>

    <CreativePresets :stage="tab==='videos'?'video':'shots'" :context="props.productMode?{kind:'product'}:{}" :disabled="locked"/>
    <details v-if="episode?.shots.length" class="card shot-translation-panel" aria-label="历史镜头中文译稿">
      <summary>镜头中文阅读与转换（可选）</summary>
      <div class="shot-translation-content">
      <div class="card-heading"><h4>镜头中文阅读</h4><span>{{shotDisplay.translated?'当前显示中文译稿 · 只读':'保留当前镜头设计'}}</span></div>
      <p>旧英文可以单镜或整集转换，译稿仅用于阅读，不改变原设计、素材与已选用视频。需要改变生成内容时，再明确进入编辑。</p>
      <div class="shot-translation-actions"><button :disabled="locked||dirty||!shot" @click="translateDesign('shot')">转换当前镜头为中文</button><button :disabled="locked||dirty" @click="translateDesign('episode')">转换当前集为中文</button><button v-if="shotDisplay.translated" :disabled="locked" @click="editChineseTranslation">用中文译稿编辑设计</button></div>
      <p v-if="dirty" class="story-help">请先保存现有修改，再转换中文译稿。</p>
      <p v-if="shotDisplay.translated" class="story-help">当前字段只读。点击“用中文译稿编辑设计”会把译稿写入设计，保存后受影响的首帧与视频选用将失效，历史候选保留。</p>
      <p v-if="translationStatus" class="story-help" role="status">{{translationStatus}}</p>
      <details v-if="shotDisplay.translated"><summary>核对原始镜头内容</summary><dl><template v-for="[key,label] in shotDesignFields" :key="key"><dt>{{label}}</dt><dd>{{shot[key]||'未填写'}}</dd></template></dl></details>
      </div>
    </details>
    <div v-if="error" class="story-notice error" role="alert"><span>{{error}}<small v-if="versionConflict">载入服务器版本会替换当前编辑，请先保留需要的修改。</small></span><div class="story-error-actions"><button v-if="versionConflict" :disabled="locked" @click="loadServer">载入服务器版本</button><button v-else :disabled="locked" @click="openModelSettings">检查服务设置</button><button aria-label="关闭错误提示" @click="error=''">关闭</button></div></div>
    <p v-if="sourceChanged" class="story-notice warning" role="status">{{props.productMode?'商品资料、确认稿或声音已变化，请回上方重新核对产品介绍分镜。':!sourceConfirmed?'前文尚未确认，已暂停生成、合成和交接。请先回到第二步确认最终文案；前文变化后需要重新拆集。':'剧本、指定集数或每集参考时长已变化；当前分集仍来自旧版本。请检查来源并重新拆集，再继续生成。'}}</p>

    <section v-if="!props.productMode" class="card story-flow" aria-label="当前集制作进度">
      <div class="story-flow-context"><label>当前分集<select :value="episode?.id||''" :disabled="locked||!story.episodes.length" @change="selectEpisode($event.target.value)"><option v-if="!story.episodes.length" value="">尚未拆集</option><option v-for="(item,index) in story.episodes" :key="item.id" :value="item.id">{{episodeName(item,index)}}</option></select></label><p>仅统计本集引用资产与已明确选用的版本，生成候选后仍需预览确认。</p></div>
      <details class="story-completion-details"><summary>查看本集详细完成情况</summary><ol class="story-flow-stages"><li v-for="(stage,index) in progress.stages" :key="stage.id"><button :disabled="locked" :class="{complete:stage.done,current:visibleProgressStage===stage.id}" :aria-current="visibleProgressStage===stage.id?'step':undefined" @click="goTo(progress.next.stage===stage.id&&progress.next.target.tab===stage.tab?progress.next.target:{tab:stage.tab,episodeId:episode?.id,section:stage.id==='compose'?'composition':stage.id==='assets'?'asset':stage.id==='frames'?'frame':stage.id==='videos'?'motion':'episode'})"><span>{{index+1}} · {{stage.label}}</span><small>{{sourceChanged?'来源待核对':stage.detail}}{{stage.done?stage.id==='shots'?' · 已拆分':stage.id==='compose'?' · 已合成':' · 已选用':''}}{{visibleProgressStage===stage.id?' · 当前查看':''}}</small></button></li></ol></details>
      <div class="story-flow-next"><div><strong>{{currentEpisodeLabel}}</strong><p>{{activeRun?'当前有执行中或结果待确认的任务，请查询原任务。':visibleProgressAction.reason}}</p><small v-if="dirty">有未保存修改，操作前会保存并重新核对有效版本。</small></div><button v-if="activeRun" @click="navigate('tasks')">查看原任务</button><button v-else-if="sourceChanged||tab!=='episodes'" class="secondary" :disabled="locked" @click="goTo(visibleProgressAction.target)">{{visibleProgressAction.label}}<I name="ArrowRight" :size="16"/></button></div>
    </section>

    <section v-if="recentBatch&&!props.productMode" class="card story-batch-results" aria-label="资产批量生成进度">
      <div class="card-heading"><h3>资产批量生成</h3><span role="status">共 {{batchSummary.counts.total}} 项 · 候选 {{batchSummary.counts.succeeded}} · 失败 {{batchSummary.counts.failed}} · 待确认 {{batchSummary.counts.unknown}} · 未提交 {{batchSummary.counts.skipped}}</span></div>
      <p class="story-help">{{batchSummary.uncertain?'存在结果待确认的原任务，后续项目不再提交，请进入任务中心查询。':recentBatch.status==='cancelled'?'已停止后续提交；成功候选保留，尚未提交的项目不会自动重跑。':batchStopRunId===recentBatch.id?'已请求停止，等待服务返回真实状态；正在执行项可能仍需查询确认。':'各项串行生成，普通失败后继续；已有选用图片保持不变，生成成功仍需人工确认。'}}</p>
      <div class="story-action-row"><button v-if="batchSummary.active" class="story-stop-batch" :disabled="batchStopping||batchStopRunId===recentBatch.id" @click="stopBatch">{{batchStopping||batchStopRunId===recentBatch.id?'正在停止批量生成…':'停止批量生成'}}</button><button v-if="canConfirmBatchLost" :disabled="batchRecovering||!!busy||pending||saving||workflowLocked" @click="confirmBatchLost">{{batchRecovering?'正在核查原任务…':'核查原任务丢失并解除阻塞'}}</button><button @click="navigate('tasks')">查看原批量任务</button></div>
      <p v-if="canConfirmBatchLost" class="story-help">核查仅查询当前本地队列和历史；原任务仍存在时会保留锁定。确认丢失后请勾选待生成项，再批量生成，不会自动重交。</p>
      <ol class="story-batch-item-list"><li v-for="(item,index) in batchSummary.items" :key="item.assetId||index"><strong>{{item.name||story.assets.find(asset=>asset.id===item.assetId)?.name||item.assetId}}</strong><span :class="'status-'+item.status">{{storyBatchStatusLabel(item.status)}}</span><small v-if="item.error">{{item.error}}</small></li></ol>
    </section>

    <template v-if="tab==='episodes'">
      <article class="card story-source" data-story-section="source" tabindex="-1"><div class="card-heading"><h3>创作来源</h3><span>先保存要求，再按指定数量拆集</span></div><div class="story-fields story-source-options"><label>剧本来源<select v-model="story.sourceMode" :disabled="locked"><option value="upstream">使用前面步骤的最终文案</option><option value="custom">填写独立剧本</option></select></label><label>旁白方式<select v-model="story.narrationMode" :disabled="locked"><option value="none">无旁白，仅使用镜头声音设计</option><option value="upstream">使用第三步配音 / 每集指定旁白</option></select></label></div><p class="story-help">{{story.sourceMode==='custom'?'独立剧本单独保存，不改写前面步骤的最终文案。':sourceConfirmed?'已关联第二步确认文案；前文变化时会要求重新拆集。':'当前文案尚未确认，请先在第二步确认后拆集。'}}</p><label class="story-script-label">{{story.sourceMode==='custom'?'非口播剧本':'已关联文案'}}<textarea :value="story.sourceMode==='custom'?story.sourceText:upstream" :readonly="story.sourceMode!=='custom'" :disabled="locked" aria-label="非口播剧本" placeholder="填写需要拆分的故事、科普或产品短片文案" @input="story.sourceText=$event.target.value"/></label><p class="story-help">拆集保留全部原文，参考秒数不会删减正文。完成拆集后，先拆分当前集镜头，再点“提取本集资产”，由 AI 识别人物、场景和道具并绑定镜头；确认设定后另行生成图片。</p><div class="story-fields story-generation-options"><label>指定集数<input v-model.number="story.episodeCount" type="number" min="1" step="1" :disabled="locked" aria-label="指定集数"/></label><label>每集参考秒数<input v-model.number="story.episodeDuration" type="number" min="1" max="600" step="0.01" :disabled="locked" aria-label="每集参考秒数"/></label><label>画幅<select v-model="story.aspect" :disabled="locked"><option value="9:16">9:16 竖屏</option><option value="16:9">16:9 横屏</option><option value="1:1">1:1 方形</option></select></label><label>视觉风格<textarea v-model="story.style" class="story-style-input" rows="2" :disabled="locked" aria-label="视觉风格" placeholder="例如：自然写实、电影质感"/></label></div><div v-if="upstreamTimingVisible" class="story-notice" :class="{warning:!!upstreamTimingProblem}" aria-label="配音与计划时长"><div class="story-action-row"><div><strong>第三步配音与单集时长</strong><p>第三步配音：{{upstreamNarrationDuration===null?'时长未识别':upstreamNarrationDuration.toFixed(2)+' 秒'}} · 每集计划：{{plannedDurationLabel}}</p></div><button :disabled="!canUseUpstreamDuration" @click="useUpstreamDuration">按第三步配音设置时长</button></div><p v-if="upstreamTimingProblem">{{upstreamTimingProblem}}</p><template v-else><p>单集镜头总时长需与实际旁白接近，合成时允许的误差为0.15秒。此操作只设置计划时长，不改写音频或替换素材。</p><p v-if="story.episodes.length">已有拆集或分镜：更改时长后，请按当前要求重新拆集，再重新拆分镜头；保存后旧镜头的选用会按版本规则失效，历史候选保留，需按新计划重新生成和确认。</p><p v-else>设置后按计划拆集，再拆分镜头。</p><p v-if="hasIndependentNarration">当前集另选了旁白；本按钮不会更换它。若使用第三步配音，请到“动态视频 → 合成当前集”明确点击“使用第三步配音”。</p></template></div><label>补充要求<textarea v-model="story.instructions" class="story-brief" :disabled="locked" placeholder="主体、时代、节奏和需要避免的内容；事实类请提供可靠依据"/></label><div class="story-action-row"><p class="story-help">拆分后可逐集编辑；重新拆分会更新分集，请先保存需要保留的修改。</p><button class="primary" :disabled="locked||!sourceConfirmed" @click="splitEpisodes"><I name="Layers" :size="17"/>{{story.episodes.length?'按当前要求重新拆集':'按指定集数拆集'}}</button></div></article>
      <div v-if="story.episodes.length" class="story-workspace"><aside class="card story-episode-nav"><h3>分集列表</h3><button v-for="(item,index) in story.episodes" :key="item.id" :class="{active:episode?.id===item.id}" :disabled="locked" @click="selectEpisode(item.id)"><strong>{{episodeName(item,index)}}</strong><small>{{item.shots.length}} 个镜头{{item.resultId?' · 已有成片':''}}</small></button></aside><article v-if="episode" class="card story-episode-editor" data-story-section="episode" tabindex="-1"><div class="card-heading"><h3>当前集剧本与分镜</h3><span>{{episode.shots.length}} 镜头 · {{episodeSeconds.toFixed(1)}} 秒</span></div><label>本集标题<input v-model="episode.title" :disabled="locked" aria-label="本集标题"/></label><label>本集正文<textarea v-model="episode.text" :disabled="locked" aria-label="本集正文"/></label><div class="story-action-row"><button class="secondary" :disabled="locked||sourceChanged" @click="run('splitStoryShots',{episodeId:episode.id},'拆分当前集镜头')"><I name="Scissors" :size="16"/>{{episode.shots.length?'重新拆分镜头':'拆分当前集镜头'}}</button><button :disabled="locked" @click="addShot"><I name="Plus" :size="16"/>新增镜头</button><button :disabled="locked||!episode.shots.length||sourceChanged" @click="extractAssets()"><I name="Database" :size="16"/>提取本集资产</button></div><div v-if="episode.shots.length" class="story-batch-toolbar" aria-label="镜头提取范围"><span>已勾选 {{selectedShotIds.length}} / {{episode.shots.length}} 个镜头</span><button :disabled="locked" @click="selectShots(true)">全选本集镜头</button><button :disabled="locked||!selectedShotIds.length" @click="selectShots(false)">取消勾选</button><button :disabled="locked||!planningReady||!shot" @click="extractAssets('current')">提取当前镜头资产</button><button :disabled="locked||!planningReady||!selectedShotIds.length" @click="extractAssets('selected')">提取勾选镜头资产（{{selectedShotIds.length}}）</button></div><div v-if="episode.shots.length" class="story-shot-list" aria-label="本集镜头"><div v-for="(item,index) in episode.shots" :key="item.id" class="story-shot-choice" :class="{checked:selectedShotIds.includes(item.id)}"><label class="story-batch-check"><input type="checkbox" :checked="selectedShotIds.includes(item.id)" :disabled="locked" :aria-label="'勾选镜头 '+(index+1)+' 提取资产'" @change="checkShot(item.id,$event.target.checked)"/></label><button :class="{active:shot?.id===item.id}" :disabled="locked" @click="selectShot(item.id)"><strong>镜头 {{index+1}}</strong><span>{{viewShot(item).visual||item.text||'待填写镜头'}}</span><small>{{Number(item.duration).toFixed(2)}} 秒 · 查看详情</small></button></div></div><section v-if="shot" class="story-shot-editor"><div class="card-heading"><h4>镜头详情</h4><div class="story-icon-actions"><button :disabled="locked||episode.shots[0].id===shot.id" aria-label="上移镜头" @click="moveShot(-1)"><I name="ChevronUp" :size="16"/></button><button :disabled="locked||episode.shots.at(-1).id===shot.id" aria-label="下移镜头" @click="moveShot(1)"><I name="ChevronDown" :size="16"/></button><button :disabled="locked" aria-label="删除当前镜头" @click="deleteShot"><I name="Trash2" :size="16"/></button></div></div><label>对应原文<textarea v-model="shot.text" :disabled="locked"/></label><div class="story-fields"><label>画面描述<textarea :value="shotDisplay.visual" :readonly="shotDisplay.translated" @input="setDesignField('visual',$event.target.value)" :disabled="locked"/></label><label>人物 / 主体动作<textarea :value="shotDisplay.action" :readonly="shotDisplay.translated" @input="setDesignField('action',$event.target.value)" :disabled="locked"/></label><label>景别与运镜<input :value="shotDisplay.camera" :readonly="shotDisplay.translated" @input="setDesignField('camera',$event.target.value)" :disabled="locked" placeholder="例如：中景，缓慢推近"/></label><label>镜头时长（秒）<input v-model.number="shot.duration" type="number" min="0.1" step="0.1" :disabled="locked"/></label></div><label>镜头声音<textarea :value="shotDisplay.sound" :readonly="shotDisplay.translated" @input="setDesignField('sound',$event.target.value)" class="story-brief" :disabled="locked" placeholder="环境音、音效或对白要求"/></label><fieldset class="story-bindings"><legend>绑定本镜头资产</legend><label v-for="item in story.assets" :key="item.id" class="story-checkbox"><input type="checkbox" :checked="shot.assetIds.includes(item.id)" :disabled="locked" @change="setBinding(item.id,$event.target.checked)"/><span>{{storyKindLabel[item.kind]}} · {{item.name}}</span><small>{{selectedReady(item)?'图片已确认':'图片待确认'}}</small></label><p v-if="!story.assets.length" class="story-help">先提取本集资产，或前往“资产图片”添加人物、场景、道具。</p><p v-if="assetReferenceMode" class="story-help" role="status">当前为资产参考模式：已绑定并确认的1至9张资产图直接用于本地 H3 视频生成，不需要单独生成首帧。Z-Image 的构图参考限制不影响此模式。</p><template v-else-if="localImage&&!textOnlyImage&&boundAssets.length"><label>本地构图主参考<select v-model="primaryReference" :disabled="locked" aria-label="本地构图主参考"><option value="">请选择主参考资产</option><option v-for="item in boundAssets" :key="item.id" :value="item.id">{{storyKindLabel[item.kind]}} · {{item.name}}</option></select></label><p class="story-help">本地仅主参考图片参与图生图，其余绑定只传文字描述，不能保证多主体外观一致。</p></template><p v-if="!assetReferenceMode&&textOnlyImage&&boundAssets.length" class="story-help">首帧模式下，Z-Image 仅支持文生图，不能使用绑定参考图生成构图图；可选用已有首帧，或切换支持参考的图片模型。</p><p v-else-if="!assetReferenceMode&&!localImage&&boundAssets.length" class="story-help">首帧模式下，云端兼容图片接口会提交全部已绑定资产的确认图片，用于生成镜头构图图。</p></fieldset><details v-if="!props.productMode" class="story-prompt-details"><summary>查看和编辑镜头提示词</summary><label>构图图提示词<textarea v-model="shot.imagePrompt" :disabled="locked"/></label><label>视频提示词<textarea v-model="shot.videoPrompt" :disabled="locked"/></label></details><p v-if="props.productMode" class="story-help">本次视频依据上面的中文画面、主体动作、景别与运镜、镜头声音生成；修改后请先保存镜头要求。</p><div class="story-action-row"><p class="story-help">修改描述、动作或绑定后，保存会使受影响的选用结果失效，候选历史继续保留。</p><button :disabled="locked||!dirty" @click="run('saveStory')">保存镜头修改</button></div></section></article></div>
      <div v-else class="story-empty card"><I name="Layers" :size="34"/><h3>从当前文案开始拆集</h3><p>指定集数后生成分集，再逐集拆分镜头和提取共享资产。</p></div>
    </template>

    <template v-else-if="tab==='assets'">
      <p v-if="!story.episodes.length" class="story-notice warning">请先在“分集分镜”完成拆集，再生成或确认资产图片。资产设定可以提前填写并保存。</p>
      <div class="story-action-row story-section-actions"><div class="story-fields"><label>显示范围<select v-model="assetScope" :disabled="locked"><option value="episode">本集引用资产</option><option value="all">全部共享资产</option></select></label><label>资产类型<select v-model="kind" :disabled="locked"><option value="all">全部资产</option><option value="character">人物</option><option value="scene">场景</option><option value="prop">道具</option></select></label><label>当前分集<select :value="episode?.id||''" :disabled="locked||!story.episodes.length" @change="selectEpisode($event.target.value)"><option v-if="!story.episodes.length" value="">尚未拆集</option><option v-for="(item,index) in story.episodes" :key="item.id" :value="item.id">{{episodeName(item,index)}}</option></select></label></div><button :disabled="locked" @click="addAsset"><I name="Plus" :size="16"/>添加资产</button><button :disabled="locked||!episode?.shots.length||sourceChanged" @click="extractAssets()">提取本集资产</button></div>
      <div class="story-batch-toolbar" aria-label="资产批量生成范围"><span>已勾选 {{selectedAssetIds.length}} / {{visibleAssets.length}} 项（当前筛选）</span><button :disabled="locked||!visibleAssets.length" @click="selectAssets('all')">全选当前筛选</button><button :disabled="locked||!visibleAssets.length" @click="selectAssets('missing')">勾选待生成项</button><button :disabled="locked||!selectedAssetIds.length" @click="selectAssets('none')">取消勾选</button><button class="primary" :disabled="locked||!planningReady||!selectedAssetIds.length" @click="generateCheckedAssets">批量生成勾选资产（{{selectedAssetIds.length}}）</button><p>待生成项不包含已有可用候选或已明确选用图片的资产。批量生成只新增候选，保留已有选用；每项沿用其详情中的修改要求，完成后仍需逐项预览确认。</p></div><div v-if="asset" class="story-workspace story-assets-workspace"><aside class="card story-asset-nav"><h3>{{assetScope==='episode'?'本集引用资产':'全部共享资产'}} · {{visibleAssets.length}}</h3><div v-for="item in visibleAssets" :key="item.id" class="story-asset-choice" :class="{checked:selectedAssetIds.includes(item.id)}"><label class="story-batch-check"><input type="checkbox" :checked="selectedAssetIds.includes(item.id)" :disabled="locked" :aria-label="'勾选资产 '+item.name+' 批量生成'" @change="checkAsset(item.id,$event.target.checked)"/></label><button :class="{active:asset.id===item.id}" :aria-label="'查看资产 '+item.name" :disabled="locked" @click="viewAsset(item.id)"><img v-if="item.selectedImageId" :src="mediaUrl(item.selectedImageId)" alt="已确认资产图"/><I v-else :name="item.kind==='character'?'User':item.kind==='scene'?'House':'Layers'" :size="26"/><span><strong>{{item.name}}</strong><small>{{storyKindLabel[item.kind]}} · {{selectedReady(item)?'已确认参考图片':'待确认图片'}}</small><small>查看详情</small></span></button></div></aside><article class="card story-asset-editor" data-story-section="asset" tabindex="-1"><div class="card-heading"><h3>资产设定</h3><button :disabled="locked" class="text-button danger" @click="removeAsset">删除资产</button></div><div class="story-fields"><label>名称<input v-model="asset.name" :disabled="locked" aria-label="资产名称"/></label><label>类型<select v-model="assetKind" :disabled="locked"><option value="character">人物</option><option value="scene" :disabled="!!asset.voiceReference">场景</option><option value="prop" :disabled="!!asset.voiceReference">道具</option></select><small v-if="asset.voiceReference">先移除角色声音引用，再切换为场景或道具。</small></label></div><section class="shot-translation-panel" aria-label="资产中文阅读"><div class="card-heading"><h4>资产中文阅读</h4><span>{{assetDisplay.translated?'当前显示中文译稿 · 只读':'原资产设定'}}</span></div><p class="story-help">旧英文设定可转换为中文阅读译稿。转换只保存阅读附件，生成继续沿用原提示词，已选图片保持不变。</p><div class="story-action-row"><button :disabled="locked||dirty||!assetNeedsTranslation||assetDisplay.translated" @click="translateAssetDesign">转换当前资产为中文</button><button v-if="assetDisplay.translated" :disabled="locked" @click="editAssetChineseTranslation">用中文译稿编辑设定</button></div><p v-if="dirty" class="story-help">请先保存当前修改，再转换中文阅读译稿。</p><p v-if="assetTranslationStatus" class="story-help" role="status">{{assetTranslationStatus}}</p><p v-if="assetDisplay.translated" class="story-help">译稿当前只读。点击“用中文译稿编辑设定”才会写入资产；保存后旧资产图与引用镜头的选用会按版本规则失效，历史候选保留。</p><details v-if="assetDisplay.translated"><summary>核对原始资产内容</summary><dl><dt>外观与识别特征</dt><dd>{{asset.description||'未填写'}}</dd><dt>资产图片提示词</dt><dd>{{asset.prompt||'未填写'}}</dd></dl></details></section><label>外观与识别特征<textarea :value="assetDisplay.description" :readonly="assetDisplay.translated" @input="setAssetDesignField('description',$event.target.value)" :disabled="locked" placeholder="用于跨镜头复用的外观、服装、环境或材质特征"/></label><label>资产图片提示词<textarea :value="assetDisplay.prompt" :readonly="assetDisplay.translated" @input="setAssetDesignField('prompt',$event.target.value)" :disabled="locked" placeholder="用中文描述主体外观、构图、光线和需要保留的细节"/></label><StoryVoiceReference v-if="asset.kind==='character'||asset.voiceReference" :key="draft.id+':'+asset.id" ref="voiceReferenceEditor" :model-value="asset.voiceReference||null" :draft-id="draft.id" :role-asset-id="asset.id" :character-name="asset.name" :speaker-labels="roleSpeakerLabels" :voices="state.voices" :assets="state.assets" :options="roleVoiceOptions" :disabled="baseLocked||voiceMaterialSync.pending" :disabled-reason="baseLockReason||voiceWorkingReason" @update:modelValue="updateRoleVoiceReference" @materialized="refreshVoiceMaterials" @working="receiveVoiceWorking" @refresh-materials="retryVoiceMaterials"/><p class="story-help">共享资产通过稳定 ID 绑定镜头；生成图片只新增候选，需要手动确认。改设定或改选图片会影响引用该资产的镜头。</p><label>本次修改要求<textarea v-model="correction" class="story-brief" :disabled="locked" placeholder="例如：保留服装，将表情调整得更自然"/></label><div class="story-action-row"><button class="primary" :disabled="locked||!planningReady" @click="run('generateStoryImage',{...assetPayload(),instruction:correction},'生成资产图片')"><I name="ImagePlus" :size="17"/>{{asset.images.length?'按当前要求再生成':'生成资产图片'}}</button><button :disabled="locked||!planningReady" @click="chooseImage(assetPayload())"><I name="FolderOpen" :size="17"/>导入 / 选用已有图</button><button :disabled="locked||!dirty" @click="run('saveStory')">保存设定</button></div><div v-if="asset.images.length" class="story-candidates"><article v-for="(item,index) in asset.images" :key="item.id" class="story-candidate" :class="{selected:asset.selectedImageId===item.id,stale:!candidateReady(item)}"><button class="story-candidate-preview" :aria-label="'预览资产候选 '+(index+1)" @click="preview={id:item.id,type:'image',title:asset.name+' · 候选 '+(index+1)}"><img :src="mediaUrl(item.id)" :alt="asset.name+' 候选 '+(index+1)" loading="lazy"/></button><div><strong>候选 {{index+1}}</strong><span class="story-status">{{describeCandidate(item)}}</span><details><summary>生成记录</summary><p>{{candidateInstruction(item)}}</p><small>{{item.createdAt}}</small></details><button :disabled="locked||!candidateReady(item)||asset.selectedImageId===item.id&&candidateCurrent(item)" @click="run('selectStoryImage',{...assetPayload(),imageId:item.id},'确认资产图片')">{{!candidateReady(item)?'历史版本':!candidateCurrent(item)?'重新确认原图':asset.selectedImageId===item.id?'已选用':'确认选用此图'}}</button></div></article></div><div v-else class="story-inline-empty">尚无图片候选。可生成新图，或选择已有图片后确认。</div></article></div><div v-else class="story-empty card"><I name="Database" :size="34"/><h3>建立可复用的视觉资产</h3><p>{{assetScope==='episode'?'本集当前没有符合筛选的绑定资产；可先提取本集资产，或切换全部共享资产查看并绑定。':'从分镜提取人物、场景和道具，也可以手动添加。'}}</p><button v-if="assetScope==='episode'" :disabled="locked" @click="assetScope='all';kind='all'">查看全部共享资产</button><button :disabled="locked" @click="addAsset">添加第一个资产</button></div>
    </template>

    <template v-else>
      <div v-show="videoSection!=='composition'" class="story-shot-stage">
      <div class="story-fields story-video-selection"><label>当前分集<select :value="episode?.id||''" :disabled="locked||!story.episodes.length" @change="selectEpisode($event.target.value)"><option v-if="!story.episodes.length" value="">尚未拆集</option><option v-for="(item,index) in story.episodes" :key="item.id" :value="item.id">{{episodeName(item,index)}}</option></select></label><label>当前镜头<select :value="shot?.id||''" @change="shotId=$event.target.value"><option v-if="!episode?.shots.length" value="">尚无镜头</option><option v-for="(item,index) in episode?.shots||[]" :key="item.id" :value="item.id">镜头 {{index+1}} · {{Number(item.duration).toFixed(2)}} 秒</option></select></label></div>
      <article v-if="props.productMode&&shot" class="card product-motion-editor"><div class="card-heading"><h4>当前镜头的产品介绍设计</h4><span>对应台词与声音时间轴已关联</span></div><p class="product-help">旁白：{{shot.text}}</p><div class="product-facts"><label class="product-field">屏显卖点（最多160字）<input v-model="shot.sellingPoint" :disabled="locked" maxlength="160" aria-label="产品介绍镜头屏显卖点" placeholder="如实描述产品特点，不升级为实测功效"/></label><label class="product-field">卖点依据<textarea v-model="shot.evidence" :disabled="locked" maxlength="1000" aria-label="产品介绍镜头卖点依据" placeholder="填写商品详情明确支持的事实依据"/></label></div><p class="product-help">第二步确认的是旁白正文；屏显卖点、依据和主体动作仍须逐镜核对。无可靠依据的功效表述请删除，不会因正文已确认而自动视为事实。</p><div class="product-facts"><label class="product-field product-full">画面内容<textarea :value="shotDisplay.visual" :readonly="shotDisplay.translated" @input="setDesignField('visual',$event.target.value)" :disabled="locked" aria-label="产品介绍镜头画面内容"/></label><label class="product-field">主体动作<textarea :value="shotDisplay.action" :readonly="shotDisplay.translated" @input="setDesignField('action',$event.target.value)" :disabled="locked" aria-label="产品介绍镜头主体动作"/></label><label class="product-field">景别与运镜<textarea :value="shotDisplay.camera" :readonly="shotDisplay.translated" @input="setDesignField('camera',$event.target.value)" :disabled="locked" aria-label="产品介绍镜头景别与运镜"/></label></div><section class="story-design-optimizer" aria-label="中文产品镜头优化"><div class="card-heading"><h4>中文镜头优化</h4><span>先预览建议，再决定是否应用</span></div><label>本次优化要求（可选）<textarea v-model="shotDesignInstruction" :disabled="locked" maxlength="1500" aria-label="中文镜头优化要求" placeholder="例如：突出羽毛被轻轻带动的过程，前两秒动作清晰可见，保持商品外观与原图一致"/></label><div class="story-action-row"><button :disabled="locked||sourceChanged" @click="proposeShotDesign">优化当前镜头为中文</button><span class="story-help">界面中文编辑，系统按模型格式组装生成指令。建议参考当前旁白、卖点依据、商品图和镜头时长；不会自动覆盖。</span></div><section v-if="shotDesignCandidate" class="story-design-candidate" aria-label="中文镜头优化候选" aria-live="polite"><h4>中文优化建议 · 待确认</h4><p class="story-help">应用后会保存新设计，并让受影响的首帧与视频选用失效；历史候选保留。旁白、卖点、依据、素材绑定和时长保持当前值。</p><div class="story-design-comparison"><article v-for="[key,label] in shotDesignFields" :key="key" class="story-design-field"><h5>{{label}}</h5><div><section><strong>当前内容</strong><p>{{shotDesignCandidate.before[key]||'未填写'}}</p></section><section><strong>中文优化建议</strong><p>{{shotDesignCandidate.design[key]}}</p></section></div></article></div><div class="story-action-row"><button class="primary" :disabled="locked" @click="applyShotDesign">应用并保存中文设计</button><button :disabled="locked" @click="cancelShotDesign">取消，保留当前设计</button></div></section></section><p class="product-help">可修改屏显卖点、依据、画面、动作和运镜。修改第二步文案或第三步声音后，请回上方重新核对分镜。动作变化会使当前首帧与视频选用失效，请重新确认参考图后生成；候选记录保留。</p><div class="product-actions"><button :disabled="locked||!dirty" @click="run('saveStory')">保存镜头要求</button><span v-if="shot.iconIds?.length" class="product-help">本镜头绑定 {{shot.iconIds.length}} 个原始图标，合成时独立叠加。</span></div></article>
      <StoryShotSpeech v-if="shot" :draft-id="draft.id" :episode-id="episode.id" :story="story" :shot="shot" :voices="state.voices||[]" :media="state.assets" :runs="state.runs" :provider="state.settings.provider" :video-submission="shotVideoSubmission" :video-model="configuredVideoModel" :disabled="locked" :disabled-reason="baseLockReason||(voiceTransaction?voiceWorkingReason:'')" :dirty="dirty" :soundtrack-saved="shotSoundtrackSaved" :source-changed="sourceChanged" :error="shotSpeechError" @save="saveShotSoundtrack" @generate="generateShotSpeech" @select="selectShotSpeech" @open-role="openShotSpeechRole"/>
      <div v-if="shot" class="story-video-grid"><article class="card story-frame-panel" data-story-section="frame" tabindex="-1"><div class="card-heading"><h3>{{assetReferenceMode?'1 · 已确认资产参考图':props.productMode?'1 · 商品镜头参考图':'1 · 镜头首帧（构图图）'}}</h3><span>{{Number(shot.duration).toFixed(2)}} 秒</span></div><p class="story-shot-description">{{shotDisplay.visual||shot.text||'请先补充镜头画面描述'}}</p><label>视频参考方式<select v-model="videoReferenceMode" :disabled="locked" aria-label="镜头视频参考方式"><option value="first-frame">首帧图生视频</option><option value="assets">资产参考生成（仅本地H3）</option></select></label><p class="story-help">首帧模式先确认镜头构图；资产参考模式使用已绑定资产图直接生成。切换后请先保存，受影响的视频选用会失效，历史候选保留。</p><fieldset v-if="!props.productMode||assetReferenceMode" class="story-bindings" data-story-section="bindings" tabindex="-1"><legend>{{assetReferenceMode?'本镜头资产绑定':'本镜头资产绑定与主参考'}}</legend><label v-for="item in story.assets" :key="item.id" class="story-checkbox"><input type="checkbox" :checked="shot.assetIds.includes(item.id)" :disabled="locked" @change="setBinding(item.id,$event.target.checked)"/><span>{{storyKindLabel[item.kind]}} · {{item.name}}</span><small>{{selectedReady(item)?'图片已选用':'图片待确认'}}</small></label><p v-if="!story.assets.length" class="story-help">尚无共享资产，请先从分镜提取或添加资产。</p><label v-if="!assetReferenceMode&&localImage&&!textOnlyImage&&boundAssets.length">本地构图主参考<select v-model="primaryReference" :disabled="locked" aria-label="视频页本地构图主参考"><option value="">请选择主参考资产</option><option v-for="item in boundAssets" :key="item.id" :value="item.id">{{storyKindLabel[item.kind]}} · {{item.name}}</option></select></label><button :disabled="locked" @click="goTo({tab:'assets',episodeId:episode.id,assetId:boundAssets.find(item=>!item.selectedImageId)?.id||boundAssets[0]?.id,section:'asset'})">前往确认本集资产图片</button><p class="story-help">绑定修改会保存并使受影响的首帧和视频选用失效，历史候选保留。生成不会自动确认。</p></fieldset><div class="story-bound-summary"><span v-for="id in shot.assetIds" :key="id">{{story.assets.find(item=>item.id===id)?.name||'缺失资产'}}</span></div><template v-if="!assetReferenceMode"><p v-if="textOnlyImage&&!props.productMode" class="story-notice warning">Z-Image 仅支持纯文生图，不能使用本镜头绑定的参考图。可选用已有首帧，或在服务设置切换支持参考的模型。<button :disabled="locked" @click="openModelSettings">检查服务设置</button></p><p v-else-if="localImage&&!props.productMode" class="story-help">本地仅主参考图片参与图生图，其余绑定只传文字描述，不能保证多主体外观一致。<template v-if="primaryReference">当前主参考：{{boundAssets.find(item=>item.id===primaryReference)?.name}}</template></p><p v-for="reason in imageIssues" :key="reason" class="story-notice warning">{{reason}}</p><div class="story-frame-preview"><img v-if="shot.selectedImageId" :src="mediaUrl(shot.selectedImageId)" alt="已确认的镜头构图图"/><div v-else><I name="Image" :size="36"/><p>尚未确认构图图</p></div></div><div class="story-action-row"><button v-if="!props.productMode" class="primary" :disabled="locked||!!imageIssues.length||sourceChanged" :title="imageIssues.join('；')" @click="generateShotImage">{{shot.images.length?'重新生成构图图':'生成构图图'}}</button><button :disabled="locked||!!issues.length" @click="chooseImage(shotPayload())">{{props.productMode?'更换镜头参考图':'选用已有构图图'}}</button></div><div class="story-filmstrip"><article v-for="(item,index) in shot.images" :key="item.id" :class="{selected:shot.selectedImageId===item.id,stale:!candidateReady(item)}"><button :aria-label="'预览镜头构图候选 '+(index+1)" @click="preview={id:item.id,type:'image',title:'镜头构图候选 '+(index+1)}"><img :src="mediaUrl(item.id)" :alt="'镜头构图候选 '+(index+1)" loading="lazy"/></button><span>{{describeCandidate(item)}}</span><button :disabled="locked||!candidateReady(item)||shot.selectedImageId===item.id&&candidateCurrent(item)" @click="run('selectStoryImage',{...shotPayload(),imageId:item.id},'确认镜头构图图')">{{!candidateReady(item)?'历史版本':!candidateCurrent(item)?'重新确认原图':shot.selectedImageId===item.id?'已选用':'确认此图'}}</button></article></div></template><section v-else class="story-asset-references" aria-label="已绑定资产参考图"><p class="story-help">仅支持本地 H3，使用1至9张已确认且不重复的绑定资产图，不需要单独生成首帧，不支持尾帧。参考图用于引导主体、场景和道具，生成后仍须检查外观、动作与结构。</p><div class="story-filmstrip"><article v-for="item in boundAssets" :key="item.id"><button :disabled="!item.selectedImageId" :aria-label="'预览资产参考图：'+item.name" @click="preview={id:item.selectedImageId,type:'image',title:item.name+' · 当前选用图'}"><img v-if="item.selectedImageId" :src="mediaUrl(item.selectedImageId)" :alt="item.name+'参考图'" loading="lazy"/><span v-else>待确认图片</span></button><span>{{item.name}} · {{item.selectedImageId?'当前选用图':'尚未确认'}}</span></article></div><p v-if="!boundAssets.length" class="story-inline-empty">请先绑定并确认人物、场景或道具图片。</p></section><StoryImageEdit v-if="localImage&&!props.productMode&&!assetReferenceMode&&(state.settings.provider.storyImageArchitecture||'sdxl')==='sdxl'&&imageEditReference?.selectedImageId" :key="imageEditKey" v-model="imageEditRegion" :src="mediaUrl(imageEditReference.selectedImageId)" :disabled="locked"/><label>本次画面 / 视频修改要求<textarea v-model="correction" class="story-brief" :disabled="locked" placeholder="不改变已绑定资产的前提下，调整构图、动作或运镜"/></label></article><article class="card story-motion-panel" data-story-section="motion" tabindex="-1"><div class="card-heading"><h3>2 · 镜头动态视频</h3><span>逐镜头生成并确认</span></div><dl class="story-reference-model-record" aria-label="视频模型与提交记录"><div><dt>已配置模型</dt><dd>{{configuredVideoModel||'尚未配置'}}<small>生成使用当前已保存配置，配置不代表已提交。</small></dd></div><div><dt>当前镜头最近提交</dt><dd>{{shotVideoSubmission?.model||'尚无可核对的模型提交记录'}}<small>{{shotVideoSubmission?shotVideoSubmission.source+' · 音色、台词、口型和画面仍需预览验收':'准备中或未提供提交凭据时，不推断实际执行模型。'}}</small></dd></div></dl><fieldset class="story-keyframe-controls"><legend>画面连续性控制（可选）</legend><p v-if="assetReferenceMode" class="story-help">资产参考模式不支持尾帧；固定种子仍可用于对照。若已有尾帧，请明确清除，或切回首帧模式。</p><p v-else-if="wanVideo" class="story-help">Wan使用已确认首帧生成静音动态画面；不支持尾帧和多资产参考，旁白在合成时加入。固定种子便于对照，不保证商品结构或动作质量。</p><p v-else class="story-help">本地 H3 可使用结束画面约束镜头走向。首尾帧有助于控制构图，生成后仍须检查中间动作和物体结构。</p><div v-if="shot.lastFrameId" class="story-last-frame"><img :src="mediaUrl(shot.lastFrameId)" alt="镜头结束画面（尾帧）"/><span>当前尾帧 · 完整动作会调整到计划时长</span></div><div class="story-action-row"><button :disabled="locked||!localVideo||assetReferenceMode" @click="chooseLastFrame">{{shot.lastFrameId?'更换尾帧':'选择尾帧'}}</button><button v-if="shot.lastFrameId" :disabled="locked" @click="shot.lastFrameId=''">清除尾帧</button></div><label>固定种子<input v-model="videoSeed" type="number" min="0" max="4294967295" step="1" :disabled="locked||!seedVideo" placeholder="留空随机；相同种子便于对照" aria-label="镜头视频固定种子"/></label><button v-if="shot.videoSeed!==undefined&&shot.videoSeed!==null" :disabled="locked" @click="shot.videoSeed=null">恢复随机种子</button><p class="story-help">修改尾帧或种子会使旧视频选用失效，保留已有首帧与历史候选。相同种子便于比较，不保证画面质量。</p></fieldset><p v-for="reason in videoIssues" :key="reason" class="story-notice warning">{{reason}}</p><p v-if="shot.soundtrack?.mode==='external-voiceover'" class="story-notice">此处预览镜头原视频，所选画外配音在“合成当前集”时加入，替换本镜全部原声音轨；请在合成结果中检查最终声音。</p><div class="story-frame-preview"><video v-if="shot.selectedVideoId" :key="shot.selectedVideoId" :src="mediaUrl(shot.selectedVideoId)" controls preload="metadata"/><div v-else><I name="Video" :size="36"/><p>尚未选用动态视频</p></div></div><p class="story-help">动作：{{shotDisplay.action||'未填写'}}<br/>景别与运镜：{{shotDisplay.camera||'未填写'}}<br/>声音：{{shotDisplay.sound||'未填写'}}</p><button class="primary full" :disabled="locked||!!videoIssues.length||sourceChanged" :title="videoIssues.join('；')" @click="run('generateStoryVideo',{...shotPayload(),instruction:correction},props.productMode?'生成产品介绍动态镜头':'生成非口播镜头视频')">{{shot.videos.length?'按当前要求再生成视频':'生成镜头视频'}}</button><div v-if="shot.videos.length" class="story-video-candidates"><article v-for="(item,index) in shot.videos" :key="item.id" :class="{selected:shot.selectedVideoId===item.id,stale:!candidateReady(item,'video')}"><video :src="mediaUrl(item.id)" controls preload="metadata"/><div><strong>视频候选 {{index+1}}</strong><small>已提交模型：{{candidateVideoSubmission(item)?.model||'未记录，不能由当前设置推断'}}</small><span>{{describeCandidate(item,'video')}}</span><VideoQualityCheck :generation="state.assets.find(media=>media.id===item.id)?.storyGeneration"/><span v-if="Number.isSafeInteger(candidateSeed(item))">种子：{{candidateSeed(item)}}</span><button v-if="seedVideo&&Number.isSafeInteger(candidateSeed(item))" :disabled="locked||shot.videoSeed===candidateSeed(item)" @click="shot.videoSeed=candidateSeed(item)">复用此种子对照</button><button :disabled="locked||!candidateReady(item,'video')||shot.selectedVideoId===item.id" @click="run('selectStoryVideo',{...shotPayload(),videoId:item.id},'确认镜头视频')">{{!candidateReady(item,'video')?'历史版本':shot.selectedVideoId===item.id?'已选用':'选用此视频'}}</button></div></article></div><p v-else class="story-inline-empty">生成成功后在这里试听、预览并选择版本。</p></article></div><div v-else class="story-empty card"><I name="Video" :size="34"/><h3>先完成分镜与资产图片</h3><p>选定镜头后选择参考方式：首帧模式先确认构图图；资产参考模式绑定并确认资产图后，直接生成动态视频。</p><button :disabled="locked" @click="selectTab('episodes')">返回分集分镜</button></div>
      </div>
      <article v-if="episode&&videoSection==='composition'" class="card story-composition" data-story-section="composition" tabindex="-1"><div class="card-heading"><h3>合成当前集</h3><span>{{progress.counts.videosReady}} / {{episode.shots.length}} 镜头已确认可合成</span></div><p>{{props.productMode?'合成已确认的产品动态镜头、第三步旁白及原图标。镜头顺序与确认稿一致。':'仅合成当前集，顺序与“分集分镜”中的镜头一致。多集分别制作和导出。'}}</p><p class="story-help">镜头计划 {{episodeSeconds.toFixed(2)}} 秒。{{episodeTimingNote}}</p><div v-if="story.narrationMode==='upstream'" class="story-narration"><span>本集旁白：{{selectedNarration?.name||(effectiveNarrationId?'所选音频不可用':'未指定')}}<small v-if="selectedNarrationSource"> · {{selectedNarrationSource}}</small></span><button :disabled="locked" @click="picker={kind:'audio',title:'选择当前集旁白',episodeId:episode.id}">选择本集音频</button><button v-if="draft.voice.audioId&&story.episodes.length===1" :disabled="locked" @click="episode.narrationAssetId=draft.voice.audioId">使用第三步配音</button><button v-if="episode.narrationAssetId" :disabled="locked" @click="episode.narrationAssetId=''">{{story.episodes.length===1&&draft.voice.audioId?'恢复单集默认配音':'清除本集旁白'}}</button><p class="story-help">单集未另选音频时默认使用第三步配音；多集需要逐集指定音频，不会把整条配音随意切分给不同集。需要无旁白时，请在创作来源选择“无旁白”。</p><div class="story-narration-timing"><div class="story-action-row"><button :disabled="!canAlignNarration" @click="alignNarration()">按旁白识别对齐镜头（严格）</button><button :disabled="!canAlignNarration" @click="alignNarration(true)">按识别段估算切点（需复核）</button></div><p class="story-help">默认要求真实识别词时间。严格对齐失败后可明确选择段级估算；估算切点需要逐镜回听复核。对齐会调整镜头时长并使旧视频选用失效，历史候选保留，不会自动生成或选用视频。</p><div class="story-reference-mapping"><div class="story-action-row"><button :disabled="!canAlignNarration" @click="alignNarration(referenceMappingEstimated,true)">按确认稿映射识别切点（需回听）</button><label><input v-model="referenceMappingEstimated" type="checkbox" :disabled="!canAlignNarration"/>同时允许词内切点估算</label></div><p class="story-help">仅当繁简或同音识别差异妨碍严格对齐时使用。这是确认稿校对映射，原始识别、音频及正文不改；数字、否定、缺句或低匹配仍会拒绝。请逐镜回听，不能把映射当成真实发音正确的证明。</p><details v-if="episode.narrationTiming?.referenceMapping"><summary>查看可信稿映射差异（{{episode.narrationTiming.referenceMapping.differences.length}} 处，需回听）</summary><p class="story-help">{{episode.narrationTiming.referenceMapping.limitation}}</p><ul class="story-help"><li v-for="(item,index) in episode.narrationTiming.referenceMapping.differences" :key="index">识别第 {{item.sourceOffset+1}} 字：{{item.original||'（无）'}} → 确认稿：{{item.reference||'（无）'}}</li></ul></details></div><p v-if="!selectedNarration" class="story-help">请先选择可用的本集旁白音频。</p><p v-if="episode.narrationTiming" class="story-help" role="status">当前对齐：{{narrationTimingLabel}} · {{episode.narrationTiming.requiresReview?'需逐镜回听复核':'仍需检查切点与画面'}}<template v-if="episode.narrationTiming.estimatedBoundaries"> · {{episode.narrationTiming.estimatedBoundaries}} 处估算切点</template></p><p v-if="narrationTimingStatus" class="story-help" role="status">{{narrationTimingStatus}}</p><p v-if="narrationTimingError" class="story-notice error" role="alert">{{narrationTimingError}}</p><ul v-if="episode.narrationTiming?.limitations?.length" class="story-help"><li v-for="(item,index) in episode.narrationTiming.limitations" :key="item.shotId||index">{{item.reason}}</li></ul></div></div><p v-if="episode.shots.some(item=>item.soundtrack?.mode==='external-voiceover')" class="story-help">已启用外部画外配音的镜头使用所选音频替换本镜全部原声；下方原声音量用于其余镜头。外部配音未选用或失效时不能合成。</p><fieldset v-if="!props.productMode" class="story-audio-mix"><legend>原声与旁白</legend><label>镜头原声策略<select v-model="originalAudioMode" :disabled="locked" aria-label="镜头原声策略"><option value="auto">自动（有旁白仅保留旁白，无旁白保留原声）</option><option value="custom">手动设置</option></select></label><label v-if="originalAudioMode==='custom'">镜头原声音量 {{originalAudioPercent}}%<input v-model.number="originalAudioPercent" type="range" min="0" max="100" step="5" :disabled="locked" aria-label="镜头原声音量"/></label><p class="story-help">当前原声 {{originalAudioPercent}}%，旁白保留原音量。确认镜头原声没有人声后，可手动加入环境声。0%可去除模型镜头中的音乐、人声和环境声；降低音量不能单独分离它们。新混音带峰值保护，生成后仍需完整试听。修改仅需重新合成，不重新生成镜头。</p><p v-if="story.originalAudioVolume===undefined" class="story-help">此旧稿沿用原100%混音。切换自动或调整音量后启用峰值保护，并重新合成。</p></fieldset><p v-if="composeReason" class="story-notice warning">{{composeReason}}</p><div v-if="episodeResult" class="story-result"><video :key="episode.resultId" :src="mediaUrl(episode.resultId)" controls preload="metadata"/><span>成片实长：{{episodeResultDuration}} · 请检查声音与镜头连续性</span></div><div class="story-action-row"><button class="primary" :disabled="locked||!!composeReason||sourceChanged" :title="composeReason" @click="run('composeStoryEpisode',{episodeId:episode.id},'按镜头顺序合成当前集')">{{episode.resultId?'重新合成当前集':'合成当前集'}}</button><button :disabled="!!handoffBlockedReason" :title="handoffBlockedReason" @click="handoffToEditing()"><I name="Scissors" :size="17"/>使用当前集，进入网感剪辑</button></div></article>
    </template>
    <footer v-if="nextCreationStep||previousCreationStep" class="story-creation-footer"><button v-if="previousCreationStep" :disabled="locked" @click="selectCreationStep(previousCreationStep)"><I name="ArrowLeft" :size="16"/>返回{{previousCreationStep.label}}</button><div v-if="nextCreationStep"><p v-if="advanceReason" role="status">{{advanceReason}}</p><button class="primary" :disabled="locked||!!advanceReason" :title="advanceReason" @click="advanceCreation">下一步：{{nextCreationStep.label}}<I name="ArrowRight" :size="16"/></button></div></footer>
    <AssetPicker v-if="picker" :kind="picker.kind" :title="picker.title" @close="picker=null" @select="picked"/>
    <Modal v-if="preview" :title="preview.title" wide variant="story-image-preview" @close="preview=null"><img class="story-large-image" :src="mediaUrl(preview.id)" :alt="preview.title"/></Modal>
  </section>
</template>

<style scoped>
.story-reference-model-record{display:grid;grid-template-columns:minmax(0,1fr);gap:12px;margin:0 0 16px;padding:14px;border:1px solid var(--border,#41485c);border-radius:8px;min-width:0;line-height:1.65}.story-reference-model-record>div{min-width:0}.story-reference-model-record dt{color:var(--text-secondary,#adb5cd);font-size:12px}.story-reference-model-record dd{margin:4px 0 0;overflow-wrap:anywhere}.story-reference-model-record small{display:block;margin-top:4px;color:var(--text-secondary,#adb5cd);font-size:12px}.story-asset-editor>.story-voice-reference{margin-block:18px}.story-asset-editor .story-fields label small{line-height:1.65;overflow-wrap:anywhere}
.story-reference-mapping{margin-top:12px;padding:12px;border:1px solid var(--border,#41485c);border-radius:8px;min-width:0}.story-reference-mapping label{display:flex;align-items:center;gap:6px;flex:1 1 260px;min-width:220px;white-space:normal}.story-reference-mapping label input{appearance:auto;accent-color:#a46ee7;flex:0 0 17px;width:17px;height:17px;min-height:17px;padding:0;margin:0}.story-reference-mapping details{margin-top:8px;overflow-wrap:anywhere}.story-narration-timing{flex-basis:100%;min-width:0;padding-top:12px;border-top:1px solid var(--border,#41485c)}.story-narration-timing .story-action-row{margin-top:0}.story-asset-references{min-width:0}.story-asset-references .story-filmstrip{grid-template-columns:repeat(auto-fit,minmax(min(130px,100%),1fr))}.story-asset-references .story-filmstrip>article>button{min-height:110px}.story-audio-mix{border:1px solid var(--border,#41485c);border-radius:10px;padding:14px;margin:16px 0;min-width:0}.story-audio-mix legend{padding:0 6px}.story-audio-mix label{display:grid;gap:8px;margin:8px 0 12px}.story-audio-mix input[type=range]{width:100%;min-width:0}.story-audio-mix select{max-width:100%}
</style>
