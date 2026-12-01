<script setup>
import {computed,ref,watch} from 'vue';
import {mediaUrl} from '../api';
import {storySpeakerLabelCandidates} from '../story-ui.mjs';
import I from './Icon.vue';

const props=defineProps({
 draftId:{type:String,default:''},episodeId:{type:String,default:''},story:{type:Object,default:()=>({})},shot:{type:Object,default:()=>({})},
 voices:{type:Array,default:()=>[]},media:{type:Array,default:()=>[]},runs:{type:Array,default:()=>[]},provider:{type:Object,default:()=>({})},
 videoSubmission:{type:Object,default:null},videoModel:{type:String,default:''},disabled:Boolean,disabledReason:{type:String,default:''},dirty:Boolean,soundtrackSaved:{type:Boolean,default:true},sourceChanged:Boolean,error:{type:String,default:''}
});
const emit=defineEmits(['save','generate','select','open-role']);
const mode=ref('native'),roleId=ref('');
// 下拉选择保持在组件内，只有“保存声音方式”才交给父层正式保存。
watch(()=>JSON.stringify([props.draftId,props.episodeId,props.shot.id,props.shot.soundtrack]),()=>{
 mode.value=props.shot.soundtrack?.mode==='external-voiceover'?'external-voiceover':'native';
 roleId.value=props.shot.soundtrack?.roleAssetId||'';
},{immediate:true});
const context=()=>({draftId:props.draftId,episodeId:props.episodeId,shotId:props.shot.id});
const roles=computed(()=>(props.story.assets||[]).filter(item=>item.kind==='character'));
const role=computed(()=>roles.value.find(item=>item.id===roleId.value));
const latestRun=computed(()=>props.runs.find(item=>{
 const input=item.parameters?.input||item.remote?.input||{};
 return item.draftId===props.draftId&&item.type==='story-shot-speech'&&input.episodeId===props.episodeId&&input.shotId===props.shot.id;
})||null);
const running=computed(()=>['running','queued','unknown','stopping'].includes(latestRun.value?.status));
const locked=computed(()=>props.disabled||running.value);
const lockReason=computed(()=>latestRun.value?.status==='unknown'?'原配音任务结果待确认，请先到任务中心查询原任务，勿重复生成。':running.value?'本镜配音正在处理，请等待当前任务结束。':props.disabled?(props.disabledReason||'当前操作尚未结束，请稍候。'):'');
// 父层保留失败的本地编辑，是否已保存须同时依据服务端回执基线。
const choiceChanged=computed(()=>props.soundtrackSaved===false||mode.value!==(props.shot.soundtrack?.mode||'native')||mode.value==='external-voiceover'&&roleId.value!==props.shot.soundtrack?.roleAssetId);
const saveLabel=computed(()=>choiceChanged.value?props.soundtrackSaved===false&&props.error?'重试保存声音方式':'保存声音方式':mode.value==='native'?'沿用原生对白':'声音方式已保存');
const configurationProblem=computed(()=>{
 if(mode.value==='native')return '';
 if(!roleId.value)return '请选择本镜画外配音的原角色。';
 if(!role.value)return '所选原角色不存在，请重新选择。';
 if(props.story.narrationMode==='upstream')return '本集已使用上游旁白，不能同时启用单镜画外配音。';
 if(props.story.productIntroduction)return '当前为商品介绍旁白流程，不能同时启用单镜画外配音。';
 if(props.shot.speechPolicy==='silent'||props.shot.silent===true)return '本镜明确静音，请先核对镜头声音要求。';
 const reference=role.value.voiceReference;
 if(!reference?.speakerLabel||!reference.voiceId||!reference.referenceSampleId)return '所选角色缺少有效声音引用，请先到资产图片设置角色声音参考。';
 const labels=storySpeakerLabelCandidates(props.shot.text);
 if(labels.length!==1||labels[0]!==reference.speakerLabel)return '本镜须为所选原角色的原台词，暂不支持多角色同镜配音。';
 if(!props.voices.some(item=>item.id===reference.voiceId))return '角色引用的声音资源已不存在，请重新设置角色声音。';
 if(!props.media.some(item=>item.id===reference.referenceSampleId&&['audio','video'].includes(item.type)))return '角色声音引用的执行片段未在素材库中找到，请刷新素材或重新设置。';
 return '';
});
const savedProblem=computed(()=>props.sourceChanged?'创作来源已变化，请先核对来源与分镜。':props.dirty?'请先保存当前剧本编辑，再操作本镜配音。':mode.value!=='external-voiceover'||choiceChanged.value||props.shot.soundtrack?.mode!=='external-voiceover'?'请先选择并保存“外部画外配音”。':configurationProblem.value);
const generationProblem=computed(()=>lockReason.value||savedProblem.value||(props.provider.ttsProtocol!=='indextts-local'?'本镜配音当前使用本地 IndexTTS，请先在声音服务中保存 IndexTTS 配置。':!props.provider.indexttsHome?'请先配置本地 IndexTTS 模型目录。':''));
const selectionProblem=computed(()=>lockReason.value||savedProblem.value);
const candidates=computed(()=>(props.shot.speechCandidates||[]).map(item=>{
 const material=props.media.find(asset=>asset.id===item.id&&asset.type==='audio'),request=material?.speech?.request;
 const duration=Number.isFinite(material?.duration)?material.duration:item.duration;
 const voiceId=request?.profileId||item.voiceId||material?.shotSpeech?.input?.voiceReference?.voiceId;
 const voice=props.voices.find(value=>value.id===voiceId)?.name||('音色未记录'+(item.speakerLabel?'（原角色：'+item.speakerLabel+'）':''));
 const problem=item.status!=='ready'?(item.reason||'历史配音已失效，请重新生成。'):!material?'配音素材未找到，请刷新素材或重新生成。':!Number.isFinite(duration)||duration<=0?'配音时长未记录，暂不能选用。':!Number.isFinite(Number(props.shot.duration))||Number(props.shot.duration)<=0?'本镜时长无效，请先检查分镜。':duration>Number(props.shot.duration)?'配音超出本镜时长，请调整原句或镜头时长后重新生成；不会截字或变速。':'';
 return {...item,material,request,model:request?.model||material?.speech?.model||item.model||'未记录实际模型',protocol:request?.protocol||material?.speech?.engine||item.protocol||'未记录',voice,duration,problem};
}));
const selected=computed(()=>candidates.value.find(item=>item.id===props.shot.selectedSpeechId));
const selectionSummary=computed(()=>!props.shot.selectedSpeechId?'尚未选用配音；生成后先试听，再明确选用。':!selected.value?'原选用配音记录未找到，请刷新并重新选用。':selected.value.problem?'原选用配音不可用：'+selected.value.problem:'已选用 '+selected.value.voice+'，将在“合成当前集”时加入本镜；请检查合成结果。');
const runMessage=computed(()=>{
 const run=latestRun.value;if(!run)return '';
 if(run.status==='unknown')return run.error||'原任务结果待确认，请到任务中心查询。';
 if(run.status==='failed')return run.error||run.failureOutput?.error||'本镜配音失败，请查看任务详情后重试。';
 if(run.status==='cancelled')return '本镜配音已停止，未自动选用。';
 if(run.status==='succeeded')return run.output?.stale?'配音返回时内容已变化，已保留历史候选，请核对后重新生成。':'配音已返回，请试听候选并明确选用；听感仍需验收。';
 return run.message||run.progressMessage||({running:'正在生成本镜原台词的配音。',queued:'本镜配音正在排队。',stopping:'正在停止本镜配音。'})[run.status]||'';
});
const runProgress=computed(()=>typeof latestRun.value?.progress==='number'&&Number.isFinite(latestRun.value.progress)?Math.max(0,Math.min(100,latestRun.value.progress)):null);
function seconds(value){return Number.isFinite(value)&&value>0?value.toLocaleString('zh-CN',{maximumFractionDigits:2})+' 秒':'时长未记录';}
function saveChoice(){if(locked.value||configurationProblem.value||props.sourceChanged)return;emit('save',mode.value==='native'?null:{version:1,mode:'external-voiceover',roleAssetId:roleId.value},context());}
function generate(){if(!generationProblem.value)emit('generate',context());}
function selectCandidate(item){const current=candidates.value.find(value=>value.id===item?.id);if(!selectionProblem.value&&current&&!current.problem&&props.shot.selectedSpeechId!==current.id)emit('select',current.id,context());}
function clearSelection(){if(!locked.value&&!props.dirty&&!props.sourceChanged&&props.shot.selectedSpeechId)emit('select','',context());}
</script>

<template>
 <section class="shot-speech card" :aria-busy="running" aria-label="本镜声音方式">
  <header class="shot-speech-heading"><div><h3><I name="Volume2" :size="18"/>本镜声音</h3><p>选择声音方式 → 保存 → 生成试听 → 选用 → 合成当前集</p></div><span class="shot-speech-badge">{{seconds(Number(shot.duration))}}镜头</span></header>
  <div class="shot-speech-fields">
   <label>声音方式<select v-model="mode" :disabled="locked" aria-label="本镜声音方式"><option value="native">原生对白（沿用原流程）</option><option value="external-voiceover">外部画外配音</option></select></label>
   <label v-if="mode==='external-voiceover'">说话角色<select v-model="roleId" :disabled="locked" aria-label="本镜画外配音角色"><option value="">请选择原角色</option><option v-for="item in roles" :key="item.id" :value="item.id">{{item.name||item.id}}{{item.voiceReference?'':' · 待设置声音引用'}}</option></select></label>
  </div>
  <p v-if="mode==='native'" class="shot-speech-hint">沿用当前视频模型的原声音轨与原角色声音参考规则。已配置画面模型：{{videoModel||'未配置'}}；最近有凭据的提交：{{videoSubmission?.model||'未记录'}}。</p>
  <template v-else>
   <p class="shot-speech-hint">适用于人物不在画面中说话的解说镜头。本镜角色原台词由本地 IndexTTS 生成，合成时替换本镜全部原声音轨。</p>
   <p class="shot-speech-hint">外部配音不生成或校正人物口型。配音较短时仅末尾补静音，超过镜头时长会拒绝，不截字或变速。</p>
   <div class="shot-speech-models"><div><span>画面已配置模型</span><strong>{{videoModel||'未配置'}}</strong></div><div><span>配音已配置模型</span><strong>{{provider.ttsProtocol==='indextts-local'?'IndexTTS-2.5 · 本地':'请配置本地 IndexTTS'}}</strong><small>实际执行模型以候选请求记录为准</small></div></div>
  </template>
  <p class="shot-speech-hint">原生对白与外部画外配音之间切换并保存后，旧视频会失效，请重新生成并确认镜头视频；历史候选保留。同一外部画外配音模式下，仅更换音色或配音候选且其它画面条件不变时，可保留当前画面，之后重新合成。</p>
  <p v-if="configurationProblem" class="shot-speech-alert" role="alert">{{configurationProblem}}</p>
  <p v-if="sourceChanged" class="shot-speech-alert" role="alert">创作来源已变化，请先核对来源与分镜。</p>
  <div class="shot-speech-actions"><button type="button" :disabled="locked||!!configurationProblem||sourceChanged||!choiceChanged" @click="saveChoice">{{saveLabel}}</button><button v-if="mode==='external-voiceover'&&roleId" type="button" :disabled="locked" @click="emit('open-role',roleId,context())">设置角色声音参考</button><span v-if="choiceChanged" class="shot-speech-hint">当前选择尚未保存</span></div>
  <template v-if="mode==='external-voiceover'">
   <div class="shot-speech-generate"><button class="primary" type="button" :disabled="!!generationProblem" :title="generationProblem" @click="generate"><I name="Volume2" :size="17"/>{{running?'配音处理中':'生成本镜配音'}}</button><p v-if="generationProblem" class="shot-speech-hint">{{generationProblem}}</p></div>
   <div v-if="runMessage" class="shot-speech-run" :class="{warning:['failed','unknown'].includes(latestRun?.status)}" role="status"><span>{{runMessage}}</span><template v-if="running&&latestRun?.status!=='unknown'"><progress v-if="runProgress!==null" :value="runProgress" max="100" aria-label="本镜配音进度"/><progress v-else aria-label="本镜配音正在处理"/><small>{{runProgress!==null?runProgress+'%':'服务尚未返回百分比'}}</small></template></div>
   <p class="shot-speech-selection" role="status">{{selectionSummary}}</p>
   <div v-if="shot.selectedSpeechId" class="shot-speech-actions"><button type="button" :disabled="locked||dirty||sourceChanged" @click="clearSelection">清除配音选用</button></div>
   <div class="shot-speech-candidates">
    <article v-for="(item,index) in candidates" :key="item.id" class="shot-speech-candidate" :class="{selected:shot.selectedSpeechId===item.id,stale:!!item.problem}">
     <div class="shot-speech-candidate-heading"><strong>配音候选 {{index+1}}</strong><span>{{seconds(item.duration)}}<template v-if="shot.selectedSpeechId===item.id"> · 已选用</template></span></div>
     <dl><div><dt>实际模型</dt><dd>{{item.model}}</dd></div><div><dt>音色</dt><dd>{{item.voice}}</dd></div></dl>
     <audio v-if="item.material" :key="item.id" :src="mediaUrl(item.id)" controls preload="metadata" :aria-label="'试听配音候选 '+(index+1)"/>
     <p v-if="item.problem" class="shot-speech-alert" role="alert">{{item.problem}}</p><p v-else class="shot-speech-hint">请试听自然度与原句完整性；选用表示用于合成，听感质量仍待验收。</p>
     <details v-if="item.request"><summary>查看本次声音请求</summary><dl><div><dt>协议</dt><dd>{{item.protocol}}</dd></div><div><dt>执行样本</dt><dd>{{item.request.referenceId||'未记录'}}</dd></div><div v-if="item.request.speed!==undefined"><dt>语速参数</dt><dd>{{item.request.speed}}</dd></div><div v-if="item.request.seed!==undefined"><dt>种子</dt><dd>{{item.request.seed}}</dd></div></dl></details>
     <button type="button" :disabled="!!selectionProblem||!!item.problem||shot.selectedSpeechId===item.id" :title="item.problem||selectionProblem" @click="selectCandidate(item)">{{shot.selectedSpeechId===item.id?'已选用，待合成检查':'选用这段配音'}}</button>
    </article>
   </div>
   <p v-if="!candidates.length" class="shot-speech-hint">暂无本镜配音候选。</p>
  </template>
  <p v-if="error" class="shot-speech-alert" role="alert">{{error}}</p>
 </section>
</template>

<style scoped>
.shot-speech{container-type:inline-size;min-width:0;display:grid;gap:16px;padding:20px}
.shot-speech-heading,.shot-speech-candidate-heading{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap}
.shot-speech-heading h3{display:flex;align-items:center;gap:8px;margin:0;font-size:16px}.shot-speech-heading p{margin:6px 0 0;color:var(--muted,#9aa7be);font-size:13px;line-height:1.6}
.shot-speech-badge{white-space:nowrap;font-size:12px;color:var(--muted,#9aa7be)}
.shot-speech-fields,.shot-speech-models{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}.shot-speech-fields label{display:grid;gap:8px;min-width:0;font-size:13px}
.shot-speech select{width:100%;min-width:0;min-height:44px}.shot-speech button{min-height:44px;white-space:normal;overflow-wrap:anywhere}.shot-speech button:focus-visible,.shot-speech select:focus-visible,.shot-speech summary:focus-visible{outline:2px solid var(--accent,#a78bfa);outline-offset:3px}
.shot-speech-models>div{display:grid;gap:5px;min-width:0;border:1px solid var(--border,#2a344a);border-radius:10px;padding:12px}.shot-speech-models span,.shot-speech-models small{color:var(--muted,#9aa7be);font-size:12px}.shot-speech-models strong{font-size:13px;overflow-wrap:anywhere;font-weight:500}
.shot-speech-hint{margin:0;color:var(--muted,#9aa7be);font-size:13px;line-height:1.7;overflow-wrap:anywhere}.shot-speech-actions{display:flex;gap:10px;align-items:center;flex-wrap:wrap}.shot-speech-generate{display:grid;gap:8px;justify-items:start}.shot-speech-generate button{display:flex;align-items:center;justify-content:center;gap:8px}
.shot-speech-alert,.shot-speech-run{margin:0;border:1px solid #67532c;border-radius:8px;padding:10px 12px;color:#edc983;background:#392f1b44;font-size:13px;line-height:1.7;overflow-wrap:anywhere}.shot-speech-run{display:grid;gap:8px;color:var(--muted,#b7c2d8);background:transparent;border-color:var(--border,#2a344a)}.shot-speech-run.warning{color:#edc983;border-color:#67532c}.shot-speech-run progress{width:100%;height:8px;accent-color:var(--accent,#a78bfa)}
.shot-speech-selection{margin:0;font-size:13px;line-height:1.7;overflow-wrap:anywhere}.shot-speech-candidates{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,280px),1fr));gap:12px}.shot-speech-candidate{display:grid;align-content:start;gap:12px;padding:16px;border:1px solid var(--border,#2a344a);border-radius:10px;min-width:0}.shot-speech-candidate.selected{border-color:var(--accent,#a78bfa);box-shadow:inset 0 0 0 1px var(--accent,#a78bfa)}.shot-speech-candidate.stale{border-style:dashed}.shot-speech-candidate-heading{font-size:13px}.shot-speech-candidate-heading span{color:var(--muted,#9aa7be)}.shot-speech audio{width:100%;min-width:0;height:40px}.shot-speech dl{display:grid;gap:8px;margin:0;font-size:12px}.shot-speech dl>div{display:grid;grid-template-columns:70px minmax(0,1fr);gap:8px}.shot-speech dt{color:var(--muted,#9aa7be)}.shot-speech dd{margin:0;overflow-wrap:anywhere}.shot-speech summary{min-height:36px;display:flex;align-items:center;cursor:pointer;color:var(--muted,#9aa7be);font-size:12px}.shot-speech details[open] dl{margin-top:8px}
@container(max-width:540px){.shot-speech-fields,.shot-speech-models{grid-template-columns:minmax(0,1fr)}.shot-speech-actions{align-items:stretch;flex-direction:column}.shot-speech-actions button,.shot-speech-generate,.shot-speech-generate button{width:100%}}
</style>
