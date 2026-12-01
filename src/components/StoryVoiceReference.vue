<script setup>
import {computed,nextTick,onBeforeUnmount,ref,watch} from 'vue';
import I from './Icon.vue';
import VoiceSampleEditor from './VoiceSampleEditor.vue';

// 只编辑角色的 voiceReference；保存剧本与刷新正式素材由父层接线。
// options.shotBudget 只表示当前镜头的其他参考用量，不能传入整集累计量。
const props=defineProps({
  modelValue:{type:Object,default:null},
  draftId:{type:String,default:''},
  roleAssetId:{type:String,default:''},
  characterName:{type:String,default:''},
  speakerLabels:{type:Array,default:()=>[]},
  voices:{type:Array,default:()=>[]},
  assets:{type:Array,default:()=>[]},
  options:{type:Object,default:()=>({})},
  disabled:Boolean,
  disabledReason:{type:String,default:''}
});
const emit=defineEmits(['update:modelValue','materialized','working','refresh-materials']);
const expanded=ref(false),voiceId=ref(''),speakerLabel=ref(''),editorOpen=ref(false),editor=ref(null),editorVersion=ref(0);
const sampleState=ref(null),sampleReady=ref(false),confirming=ref(false),error=ref(''),notice=ref('');
let mounted=true,requestVersion=0,lastEmittedValue='',observedReferenceIdentity='';
function eventContext(){return {draftId:props.draftId,roleAssetId:props.roleAssetId};}
const labels=computed(()=>[...new Set(props.speakerLabels.filter(value=>typeof value==='string'&&value.trim()))]);
const voices=computed(()=>props.voices.filter(value=>value&&typeof value.id==='string'));
const assetById=computed(()=>new Map(props.assets.filter(Boolean).map(item=>[item.id,item])));
const selectedVoice=computed(()=>voices.value.find(item=>item.id===voiceId.value)||null);
const selectedSource=computed(()=>assetById.value.get(selectedVoice.value?.sampleId)||null);
const reference=computed(()=>props.modelValue);
const hasReference=computed(()=>!!reference.value);
const materialSyncing=computed(()=>props.options.materialSampleId===reference.value?.referenceSampleId&&props.options.materialSyncing===true);
const working=computed(()=>confirming.value||!!sampleState.value?.loading||!!sampleState.value?.processing);
const locked=computed(()=>props.disabled||working.value);
const shaPattern=/^[a-f0-9]{64}$/;

function seconds(ms){return Number.isSafeInteger(ms)?(ms/1000).toLocaleString('zh-CN',{maximumFractionDigits:3}):'—';}
function interval(value){return value&&Number.isSafeInteger(value.startMs)&&Number.isSafeInteger(value.endMs)?`${seconds(value.startMs)} 至 ${seconds(value.endMs)} 秒`:'区间记录无效';}
function voiceStatus(voice){return voice?.status==='sample-only'?'仅保存样本，未训练':voice?.remoteId?'含远端音色记录，本功能仍引用本地样本':'声音库资源，训练状态未核验';}
function sourceLabel(asset){return ({'authorized-local-reference':'授权导入的本地参考','qwen-voice-design':'Qwen 设计音色的历史样本','voice-trim':'已有裁剪样本','voice-sample':'已导入的声音样本'})[asset?.origin]||'素材库声音样本';}
function resourceProblem(voice){
  if(!voice)return '所选声音已不在当前声音库，请重新选择。';
  if(!voice.sampleId)return '该声音没有本地样本；仅有远端音色记录不能作为 H3 音频参考。';
  const source=assetById.value.get(voice.sampleId);
  if(!source)return '声音关联的样本未在素材库中找到，请先恢复或重新导入样本。';
  if(!['audio','video'].includes(source.type))return '声音样本须为带音轨的音频或视频文件。';
  return '';
}
const inputProblem=computed(()=>props.options.allowConfigure===false?'当前资产不是人物，请先移除原声音引用，或将类型恢复为人物。':!props.draftId?'请先打开或保存当前创作任务。':!labels.value.length?'当前剧本没有可选择的原角色标签，请先完成剧本与对白。':!speakerLabel.value?'请明确选择原剧本中的说话角色。':!labels.value.includes(speakerLabel.value)?'该角色标签已不在当前剧本中，请重新选择。':!voiceId.value?'请选择声音库中的样本。':resourceProblem(selectedVoice.value));
const inactiveReason=computed(()=>{
  const options=props.options;
  if(options.silent||options.speechPolicy==='silent')return '本镜静默，角色声音未使用；配置可保留供其他有对白的镜头使用。';
  if(options.narrationMode==='upstream'||options.productIntroduction)return '当前创作使用上游旁白，角色声音参考不用于这一旁白方式；旁白继续沿用声音步骤的配置。';
  if(options.usedInShot===false)return '当前角色没有在本镜发声，角色声音未使用；其他镜头仍按各自实际对白判断。';
  return '';
});
const routeProblem=computed(()=>{
  const options=props.options;
  if(inactiveReason.value)return '';
  if(options.protocol&&options.protocol!=='comfy-h3')return '当前视频模型不在角色声音参考的接入范围内。生成前请选择本地 H3 资产参考，或明确移除本镜的声音参考。';
  if(options.referenceMode&&options.referenceMode!=='assets')return '当前画面参考模式未接入角色声音。生成前请切换为资产参考，或明确移除本镜的声音参考。';
  if(options.speechPolicy&&options.speechPolicy!=='exact-dialogue')return '当前对白模式未接入角色声音；首批只用于原角色、原台词的逐句对白。';
  if(options.capability?.supported===false)return options.capability.reason||'当前 H3 服务的声音参考能力未就绪，生成前需要检查音频节点和音频 VAE。';
  return '';
});
const routeReady=computed(()=>!inactiveReason.value&&!routeProblem.value&&props.options.protocol==='comfy-h3'&&props.options.referenceMode==='assets'&&props.options.speechPolicy==='exact-dialogue'&&props.options.capability?.supported===true);
const usageMessage=computed(()=>inactiveReason.value||routeProblem.value||(routeReady.value?'发声由当前 H3 视频模型完成，样本仅作角色音色参考；自然度与音色一致性仍需实际试听。':'当前仅编辑声音引用；实际发声模型、节点能力与样本来源将在保存和生成前由服务端核验。'));
const referenceProblems=computed(()=>{
  const item=reference.value;if(!item)return [];
  const issues=[],voice=voices.value.find(value=>value.id===item.voiceId),source=assetById.value.get(item.sourceSampleId),clip=assetById.value.get(item.referenceSampleId),range=item.sourceRange;
  if(item.version!==1||item.usage!=='timbre-reference')issues.push('声音引用格式不受支持，请重新设置或移除。');
  if(!labels.value.includes(item.speakerLabel))issues.push('引用的原角色标签已不在当前剧本中。');
  if(!voice||voice.sampleId!==item.sourceSampleId)issues.push('声音库资源或其关联样本已变化，原引用需要重新设置。');
  if(!source||!['audio','video'].includes(source.type))issues.push('原声音样本未找到，或不是音频、视频素材。');
  if((!clip&&!materialSyncing.value)||clip&&!['audio','video'].includes(clip.type))issues.push('执行声音片段未找到，或不是音频、视频素材。');
  if(!shaPattern.test(item.sourceSha256||'')||!shaPattern.test(item.referenceSha256||''))issues.push('声音来源摘要记录不完整，需重新读取样本。');
  const validRange=range&&Number.isSafeInteger(range.startMs)&&Number.isSafeInteger(range.endMs)&&range.startMs>=0&&range.endMs-range.startMs>=2000&&range.endMs-range.startMs<=15000;
  if(!validRange)issues.push('声音区间须使用整数毫秒，单段为 2 至 15 秒。');
  if(clip&&item.referenceSampleId!==item.sourceSampleId){
    const trim=clip.voiceTrim;
    if(!trim||trim.sourceId!==item.sourceSampleId||trim.sourceSha256!==item.sourceSha256||trim.outputSha256!==item.referenceSha256||!Number.isFinite(trim.start)||!Number.isFinite(trim.end)||!validRange||Math.abs(trim.start*1000-range.startMs)>0.000001||Math.abs(trim.end*1000-range.endMs)>0.000001)issues.push('裁剪片段的来源记录与角色引用不一致，请重新设置。');
  }else if(clip&&item.sourceSha256!==item.referenceSha256)issues.push('直接引用原样本时，源与执行摘要必须一致。');
  return issues;
});
const referenceVoice=computed(()=>voices.value.find(item=>item.id===reference.value?.voiceId));
const referenceSource=computed(()=>assetById.value.get(reference.value?.sourceSampleId));
const referenceClip=computed(()=>assetById.value.get(reference.value?.referenceSampleId));
const referenceDuration=computed(()=>{
  const range=reference.value?.sourceRange;
  return range&&Number.isSafeInteger(range.startMs)&&Number.isSafeInteger(range.endMs)?range.endMs-range.startMs:null;
});
const executionInterval=computed(()=>Number.isFinite(referenceClip.value?.duration)&&referenceClip.value.duration>0?`0 至 ${referenceClip.value.duration.toLocaleString('zh-CN',{maximumFractionDigits:3})} 秒（登记时长）`:referenceDuration.value!==null&&referenceDuration.value>0?`0 至 ${seconds(referenceDuration.value)} 秒（按选区估算）`:'区间待检查');
const selectionDuration=computed(()=>{
  const value=sampleState.value;
  return value&&Number.isSafeInteger(value.startMs)&&Number.isSafeInteger(value.endMs)?(value.endMs-value.startMs)/1000:null;
});
const budgetProblems=computed(()=>{
  const budget=props.options.shotBudget,selected=selectionDuration.value;
  if(inactiveReason.value||!budget||selected===null)return [];
  const issues=[],otherSeconds=budget.otherDurationSeconds,otherCount=budget.otherAudioCount,images=budget.imageCount;
  if(Number.isFinite(otherSeconds)&&otherSeconds>=0&&otherSeconds+selected>15+1e-9)issues.push(`当前镜头的其他声音参考约 ${otherSeconds.toFixed(2)} 秒，加上本段后超过 15 秒，请缩短选区。`);
  if(Number.isSafeInteger(otherCount)&&otherCount>=0&&otherCount+1>3)issues.push('当前镜头的声音参考超过 3 段，请先调整本镜使用的角色声音。');
  if(Number.isSafeInteger(images)&&images>=0&&Number.isSafeInteger(otherCount)&&otherCount>=0&&images+otherCount+1>12)issues.push('当前镜头的图片与声音参考合计超过 12 项，请先调整本镜参考。');
  return issues;
});
const confirmProblem=computed(()=>inputProblem.value||(!editorOpen.value?'请先读取声音样本并设置选区。':!sampleReady.value||!sampleState.value?.ready?'请等待样本读取完成，并选择有效的 2 至 15 秒片段。':budgetProblems.value[0]||''));
const disabledMessage=computed(()=>props.disabled?(props.disabledReason||'当前任务正在处理，声音设置暂不可修改。'):working.value?'正在读取或裁剪样本，请等待当前操作结束。':'');

function stop(){editor.value?.stop();}
function resetEditor(){requestVersion++;stop();editorOpen.value=false;editorVersion.value++;sampleReady.value=false;sampleState.value=null;}
watch(()=>[props.draftId,props.roleAssetId,props.modelValue],()=>{
  const identity=JSON.stringify([props.draftId,props.roleAssetId,props.modelValue]);
  // 保存或后台刷新可能返回内容相同的新对象，不因此丢弃尚未确认的选区。
  if(identity===observedReferenceIdentity)return;observedReferenceIdentity=identity;
  const ownUpdate=lastEmittedValue&&lastEmittedValue===JSON.stringify(props.modelValue);
  resetEditor();voiceId.value=reference.value?.voiceId||'';speakerLabel.value=reference.value?.speakerLabel||'';error.value='';if(!ownUpdate)notice.value='';lastEmittedValue='';
},{deep:true,immediate:true});
watch([voiceId,speakerLabel],()=>{resetEditor();error.value='';notice.value='';});
const sourceIdentity=computed(()=>JSON.stringify([selectedVoice.value?.id,selectedVoice.value?.sampleId,selectedSource.value?.id,selectedSource.value?.type,selectedSource.value?.size,selectedSource.value?.voiceTrim]));
watch(sourceIdentity,()=>{const wasOpen=editorOpen.value;resetEditor();if(wasOpen)notice.value='声音来源记录已变化，请重新读取样本；不会自动绑定新的样本。';});
watch(()=>props.disabled,value=>{if(value)stop();});
watch(working,value=>emit('working',value,eventContext()),{immediate:true,flush:'sync'});
function openEditor(){if(locked.value||inputProblem.value)return;resetEditor();error.value='';notice.value='';editorOpen.value=true;}
function receiveSelection(value){sampleState.value=value;}
function selectionIdentity(){return JSON.stringify([props.draftId,props.roleAssetId,labels.value,sourceIdentity.value,speakerLabel.value,props.modelValue,props.options.protocol,props.options.referenceMode,props.options.speechPolicy,props.options.narrationMode,props.options.silent,props.options.usedInShot,props.options.shotBudget]);}
async function updateReference(value,context){
 const signature=JSON.stringify(value);lastEmittedValue=signature;emit('update:modelValue',value,context);await nextTick();
 // 父层可能因来源或任务变化拒绝更新，回显成功前必须收到实际编辑值。
 if(!mounted||context.draftId!==props.draftId||context.roleAssetId!==props.roleAssetId||JSON.stringify(props.modelValue)!==signature)throw Error('当前角色未接收本次声音设置，请检查任务、原角色标签和处理状态；已登记素材保留。');
}
async function confirmReference(){
  if(locked.value||confirmProblem.value||!editor.value)return;
  const mine=++requestVersion,identity=selectionIdentity(),context=eventContext(),chosenVoiceId=voiceId.value,chosenSpeaker=speakerLabel.value,sourceId=selectedVoice.value.sampleId,selection={...sampleState.value};
  confirming.value=true;error.value='';notice.value='';stop();
  try{
    const asset=await editor.value.materialize();
    if(mounted)emit('materialized',asset,context);
    if(!mounted||mine!==requestVersion||identity!==selectionIdentity())throw Error('角色、声音或镜头设置已变化，本次片段未绑定；已登记素材保留，请重新确认。');
    const trim=asset?.voiceTrim,startMs=trim?Math.round(trim.start*1000):null,endMs=trim?Math.round(trim.end*1000):null;
    if(!asset?.id||asset.type!=='audio'||!trim||trim.sourceId!==sourceId||trim.sourceId!==selection.sourceId||trim.sourceSha256!==selection.sourceSha256||!shaPattern.test(trim.sourceSha256||'')||!shaPattern.test(trim.outputSha256||'')||!Number.isFinite(trim.start)||!Number.isFinite(trim.end)||!Number.isSafeInteger(startMs)||!Number.isSafeInteger(endMs)||startMs<0||endMs-startMs<2000||endMs-startMs>15000||startMs!==selection.startMs||endMs!==selection.endMs||Math.abs(trim.start*1000-startMs)>0.000001||Math.abs(trim.end*1000-endMs)>0.000001)throw Error('实际裁剪回执与所选声音来源或区间不一致，未绑定角色声音，请重新读取样本。');
    if(!Number.isFinite(asset.duration)||asset.duration<2||asset.duration>15)throw Error('裁剪回执中的实际片段时长不在 2 至 15 秒内，未绑定角色声音，请调整选区。');
    if(Math.abs(asset.duration-(endMs-startMs)/1000)>.05+Number.EPSILON*asset.duration)throw Error('裁剪回执的实际时长与选区相差超过 50 毫秒，未绑定角色声音，请重新读取样本。');
    // 摘要和区间只取真实裁剪回执，不以名称、性别或前端估算补签来源。
    const value={version:1,speakerLabel:chosenSpeaker,voiceId:chosenVoiceId,sourceSampleId:sourceId,sourceSha256:trim.sourceSha256,referenceSampleId:asset.id,referenceSha256:trim.outputSha256,sourceRange:{startMs,endMs},usage:'timbre-reference'};
    await updateReference(value,context);
    notice.value='角色声音引用已写入当前编辑配置；还需保存剧本，由服务端复核来源。本次未训练音色，听感尚未验收。';
    editorOpen.value=false;sampleReady.value=false;sampleState.value=null;
  }catch(e){if(mounted)error.value=e.message||'声音引用设置失败，请检查当前样本。';}
  finally{confirming.value=false;}
}
async function removeReference(){
 if(locked.value||!hasReference.value)return;resetEditor();confirming.value=true;error.value='';notice.value='';
 try{await updateReference(null,eventContext());notice.value='已从当前编辑配置移除角色声音引用；保存剧本后生效。';}
 catch(e){if(mounted)error.value=e.message;}
 finally{confirming.value=false;}
}
onBeforeUnmount(()=>{mounted=false;requestVersion++;stop();});
defineExpose({stop});
</script>

<template>
  <section class="story-voice-reference" :aria-busy="working">
    <header class="reference-heading">
      <div><h4><I name="Volume2" :size="18"/>角色声音参考 <span>可选</span></h4><p>{{characterName||'当前角色'}} · 仅影响角色对白的音色参考</p></div>
      <button type="button" class="reference-toggle" :aria-expanded="expanded" :disabled="working" @click="expanded=!expanded"><I name="ChevronDown" :class="{'reference-chevron-open':expanded}" :size="16"/>{{expanded?'收起设置':hasReference?'查看或修改':'设置声音'}}</button>
    </header>
    <p class="reference-usage" :class="{warning:!!routeProblem}">{{usageMessage}}</p>
    <p class="reference-hint"><strong>已配置视频发声模型：</strong>{{options.videoModel||'尚未确认'}}。{{options.protocol==='comfy-h3'?'角色对白由 H3 原生生成，声音样本只提供音色参考。':'实际发声方式取决于已保存的视频服务配置。'}}</p>
    <p class="reference-hint"><strong>声音能力检查：</strong>{{options.capability?.supported===true?'检查时节点与参数支持，尚未进行本次声音生成与试听':options.capability?.supported===false?options.capability.reason||'当前配置不支持声音参考':'尚未确认，请使用上方模型设置中的“检查图片与视频服务”'}}。<span v-if="options.capabilityCheckedAt">检查于 {{options.capabilityCheckedAt}}。</span>已配置不代表已经提交，参考音色仍待实际试听。</p>
    <template v-if="hasReference">
      <dl class="reference-summary">
        <div><dt>原说话角色</dt><dd>{{reference.speakerLabel||'未记录'}}</dd></div>
        <div><dt>声音资源</dt><dd>{{referenceVoice?.name||'资源未找到'}}<small>{{voiceStatus(referenceVoice)}}</small></dd></div>
        <div><dt>源音频选区</dt><dd>{{interval(reference.sourceRange)}}<small>{{referenceSource?.name||'原样本未找到'}}</small></dd></div>
        <div><dt>执行片段区间</dt><dd>{{executionInterval}}<small>{{referenceClip?.name||(materialSyncing?'已登记素材正在刷新':'执行样本未找到')}} · 当前文件时长与字节待服务端核验</small></dd></div>
        <div><dt>样本历史来源</dt><dd>{{sourceLabel(referenceSource)}}<small>此来源说明样本如何取得，不代表本次视频的发声模型。</small></dd></div>
        <div><dt>参考试听</dt><dd>尚未验收<small>需要生成后检查音色、自然度、台词与口型。</small></dd></div>
      </dl>
      <div v-if="referenceProblems.length" class="reference-alert" role="alert"><strong>当前引用需要检查</strong><ul><li v-for="problem in referenceProblems" :key="problem">{{problem}}</li></ul></div>
      <p v-else class="reference-hint">已记录声音来源与区间；文件、音轨和当前绑定仍需服务端核验。参考音色尚未试听验收。</p>
    </template>
    <p v-else class="reference-empty">未配置角色声音参考，保留现有模型原生发声路线。请选择明确的原角色标签，不会按角色名或“C”等声音名称自动绑定。</p>
    <template v-if="expanded">
      <fieldset class="reference-fields" :disabled="locked||options.allowConfigure===false">
        <legend>选择原角色与声音样本</legend>
        <label>原剧本说话角色<select v-model="speakerLabel"><option value="">请选择原角色标签</option><option v-if="speakerLabel&&!labels.includes(speakerLabel)" :value="speakerLabel" disabled>{{speakerLabel}}（当前剧本中未找到）</option><option v-for="label in labels" :key="label" :value="label">{{label}}</option></select></label>
        <label>声音库资源<select v-model="voiceId"><option value="">请选择声音样本</option><option v-if="voiceId&&!selectedVoice" :value="voiceId" disabled>原声音资源未找到</option><option v-for="voice in voices" :key="voice.id" :value="voice.id" :disabled="!!resourceProblem(voice)">{{voice.name||'未命名声音'}}（{{resourceProblem(voice)?'样本不可用':voice.status==='sample-only'?'仅样本，未训练':'声音库资源'}}）</option></select></label>
      </fieldset>
      <p class="reference-hint">角色标签仅从当前原稿提取为候选，保留原写法；不按人物资产名称自动匹配，最终由服务端核对原对白。</p>
      <p v-if="selectedVoice" class="reference-hint"><strong>{{voiceStatus(selectedVoice)}}</strong> · {{sourceLabel(selectedSource)}}。{{selectedSource?'样本文件与实际音轨会在读取时检查。':'请先在声音库补齐本地样本。'}}</p>
      <p v-if="!voices.length" class="reference-hint">声音库暂无资源，请先在声音步骤导入或生成样本，再返回这里选择。</p>
      <p class="reference-limits">每段 2 至 15 秒；同一镜头最多 3 段声音、合计不超过 15 秒，图片与声音参考合计不超过 12 项。不同镜头分别计算，最终以服务端实际音轨检测为准。</p>
      <div class="reference-actions"><button type="button" :disabled="locked||!!inputProblem" @click="openEditor"><I name="Volume2" :size="16"/>{{editorOpen?'重新读取样本':'读取样本并设置选区'}}</button><button v-if="hasReference" type="button" :disabled="locked" @click="removeReference">移除声音参考</button></div>
      <p v-if="inputProblem" class="reference-hint">{{inputProblem}}</p>
      <VoiceSampleEditor v-if="editorOpen" :key="editorVersion" ref="editor" :sample-id="selectedVoice?.sampleId" :draft-id="draftId" :min-duration="2" :max-duration="15" :disabled="disabled||confirming" @ready="sampleReady=$event" @selection-change="receiveSelection"/>
      <div v-if="editorOpen" class="reference-confirm">
        <div v-if="budgetProblems.length" class="reference-alert" role="alert"><p v-for="problem in budgetProblems" :key="problem">{{problem}}</p></div>
        <button type="button" class="primary" :disabled="locked||!!confirmProblem" @click="confirmReference"><I :name="confirming?'LoaderCircle':'Check'" :size="16"/>{{confirming?'正在裁剪并核对来源…':'确认角色声音引用'}}</button>
        <p class="reference-hint">{{confirmProblem||'确认后还需保存剧本；本操作只登记声音参考，不训练音色。'}}</p>
      </div>
      <p v-if="options.impactMessage" class="reference-hint">{{options.impactMessage}}</p>
    </template>
    <p v-if="disabledMessage" class="reference-hint" role="status">{{disabledMessage}}</p>
    <p v-if="materialSyncing" class="reference-hint" role="status">裁剪片段已在服务端登记，正在刷新正式素材列表；不会因短暂未显示而移除声音引用。</p>
    <div v-if="options.materialSyncError" class="reference-alert" role="alert"><p>{{options.materialSyncError}}</p><div class="reference-actions"><button type="button" :disabled="locked" @click="emit('refresh-materials',eventContext())">刷新素材列表</button></div></div>
    <p v-if="notice" class="reference-notice" role="status">{{notice}}</p>
    <p v-if="error" class="reference-alert" role="alert">{{error}}</p>
  </section>
</template>

<style scoped>
.story-voice-reference{min-width:0;padding:16px;border:1px solid var(--border-color,#45405d);border-radius:10px;background:var(--panel-soft,#202433);color:var(--text-primary,#e9ebf2);font-size:var(--app-font-size-caption,14px);line-height:1.65;container-type:inline-size}
.reference-heading{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap}
.reference-heading>div{min-width:0;flex:1 1 220px}
.reference-heading h4{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:0;font-size:var(--app-font-size-body,15px);font-weight:600}
.reference-heading h4>span{padding:1px 7px;border:1px solid #7f7698;border-radius:4px;color:var(--text-secondary,#a8afc6);font-size:var(--app-font-size-micro,12px);font-weight:400}
.reference-heading p{margin:4px 0 0;color:var(--text-secondary,#a8afc6);overflow-wrap:anywhere}
.story-voice-reference button{display:inline-flex;align-items:center;justify-content:center;gap:7px;max-width:100%;min-height:44px;padding:9px 14px;border:1px solid var(--border-color,#45405d);border-radius:7px;background:var(--panel,#242632);color:inherit;font:inherit;line-height:1.55;white-space:normal;overflow-wrap:anywhere;cursor:pointer}
.story-voice-reference button.primary{border-color:#ac69db;background:#744699;color:#fff}
.story-voice-reference button:disabled{opacity:.5;cursor:not-allowed}
.story-voice-reference button:focus-visible,.story-voice-reference select:focus-visible{outline:2px solid #cda4ff;outline-offset:3px}
.reference-toggle{flex:0 1 auto}
.reference-chevron-open{transform:rotate(180deg)}
.reference-usage,.reference-empty,.reference-hint,.reference-limits,.reference-notice{margin:12px 0 0;overflow-wrap:anywhere}
.reference-usage{padding:10px 12px;border-left:3px solid #9c77c8;background:#a876d010;color:var(--text-secondary,#b7bfd4)}
.reference-usage.warning{border-left-color:#c7a35f;color:#ead0a1}
.reference-summary{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px 18px;margin:16px 0 0}
.reference-summary>div{min-width:0}
.reference-summary dt{color:var(--text-muted,#959fb7);font-size:var(--app-font-size-micro,12px)}
.reference-summary dd{margin:4px 0 0;overflow-wrap:anywhere}
.reference-summary small{display:block;margin-top:3px;color:var(--text-secondary,#a8afc6);font-size:var(--app-font-size-micro,12px)}
.reference-hint,.reference-empty,.reference-limits{color:var(--text-secondary,#a8afc6);font-size:var(--app-font-size-micro,12px)}
.reference-hint strong{font-weight:500;color:#cfc4e2}
.reference-fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;min-width:0;margin:18px 0 0;padding:14px;border:1px solid var(--border-color,#45405d);border-radius:8px}
.reference-fields legend{padding:0 6px;color:var(--text-secondary,#b4bdd4);font-size:var(--app-font-size-micro,12px)}
.reference-fields label{display:block;min-width:0;margin:0;font:inherit;color:var(--text-secondary,#c2c7d8)}
.reference-fields select{display:block;min-width:0;width:100%;min-height:44px;margin-top:7px;padding:8px 10px;border:1px solid var(--border-color,#45405d);border-radius:6px;background:var(--surface,#20222e);color:var(--text-primary,#e9ebf2);font:inherit;text-overflow:ellipsis}
.reference-fields:disabled select{opacity:.6;cursor:not-allowed}
.reference-limits{padding-top:12px;border-top:1px solid #ffffff14}
.reference-actions{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:14px}
.reference-confirm{display:grid;justify-items:start;gap:10px;margin-top:16px;padding-top:14px;border-top:1px solid #ffffff14;min-width:0}
.reference-confirm>.reference-hint{margin:0}
.reference-alert{width:100%;min-width:0;box-sizing:border-box;margin:12px 0 0;padding:10px 12px;border:1px solid #a36e65;border-radius:7px;background:#9a605014;color:#f1bcae;font-size:var(--app-font-size-micro,12px);overflow-wrap:anywhere}
.reference-alert>ul{margin:6px 0 0;padding-left:20px}
.reference-alert>p{margin:0}
.reference-alert>p+p{margin-top:6px}
.reference-notice{color:#bdcbe7;font-size:var(--app-font-size-micro,12px)}
@container(max-width:520px){.reference-fields,.reference-summary{grid-template-columns:minmax(0,1fr)}.reference-actions{align-items:stretch;flex-direction:column}.reference-actions>button,.reference-confirm>button{width:100%}}
</style>
