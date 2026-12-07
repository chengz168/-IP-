<script setup>
import {computed,inject,ref,watch,onBeforeUnmount} from 'vue';
import I from './Icon.vue';
import AssetPicker from './AssetPicker.vue';
import {call,mediaUrl} from '../api';
import ReferenceTechniques from './ReferenceTechniques.vue';
import Modal from './Modal.vue';

const {state,draft:d,busy,workflowLocked,act,refresh,save,notify,startWorkflow}=inject('studio');
const automaticKind=ref('general'),automaticStarting=ref(false);
const includeVisual=ref(false),localAsset=ref(null),pickerOpen=ref(false),analysisWorking=ref(false),scriptWorking=ref(false),selecting=ref(false),stopping=ref(false),stopRequested=ref(false),factsWorking=ref(false),error=ref(''),runId=ref(''),report=ref(null),reportRunId=ref(''),reportInput=ref(null),brief=ref(''),created=ref(null),createdRunId=ref(''),scriptMode=ref('transcript'),sourceScript=ref(''),createdScript=ref(''),visualFacts=ref([]);
let pollTimer,alive=true,contextVersion=0;const submittedTaskId=ref('');
const factsPlayer=ref(null),factsReviewSection=ref(null),detaching=ref(false);
const techniquesOpen=ref(false),techniquesPending=ref(false);
const currentSourceUrl=computed(()=>String(d.value.sourceUrl||'').trim());
const SIGNATURE_FIELDS=['sourceUrl','sourceText','rewrite','finalText','confirmed','wordLimit','language','template'];
const activeRun=computed(()=>state.value.runs.find(run=>(runId.value?run.id===runId.value:run.draftId===(submittedTaskId.value||d.value.id)&&['reference-analysis','reference-script'].includes(run.type))&&['running','queued','unknown'].includes(run.status))||null);
const progressValue=computed(()=>Math.min(100,Math.max(0,Math.round(Number(activeRun.value?.progress)||0))));
const progressLabel=computed(()=>{
 if(stopRequested.value)return '已请求停止，正在等待任务退出…';
 const run=activeRun.value;
 if(!run)return '正在准备任务…';
 if(run.status==='unknown')return '任务结果待确认';
 return run.logs?.at(-1)?.message||'正在处理';
});
const locked=computed(()=>!!busy.value||workflowLocked.value||analysisWorking.value||scriptWorking.value||selecting.value||stopping.value||factsWorking.value||detaching.value||automaticStarting.value||!!activeRun.value);
const hasInput=computed(()=>!!currentSourceUrl.value||!!localAsset.value?.id);
const historicalReports=computed(()=>state.value.runs.filter(run=>run.draftId===d.value.id&&run.type==='reference-analysis'&&run.status==='succeeded'&&run.output?.transcript).map(run=>{const snapshot=run.snapshot||{},input={taskId:run.draftId,sourceUrl:String(snapshot.sourceUrl??run.output.source?.url??'').trim(),assetId:run.parameters?.assetId||''};for(const field of SIGNATURE_FIELDS)if(field!=='sourceUrl')input[field]=snapshot[field];return {runId:run.id,output:run.output,input};}));
const historicalScripts=computed(()=>state.value.runs.filter(run=>run.draftId===d.value.id&&run.type==='reference-script'&&run.status==='succeeded'&&run.output?.sourceRunId===reportRunId.value&&run.output?.text));
const currentReport=computed(()=>report.value);
const currentReportRunId=computed(()=>reportRunId.value);
const sourceStale=computed(()=>{if(!reportInput.value||!!currentReport.value?.stale||reportInput.value.taskId!==d.value.id)return true;const live=inputSnapshot();return SIGNATURE_FIELDS.some(field=>reportInput.value[field]!==live[field])||reportInput.value.assetId!==(localAsset.value?.id||'');});
const canReviewFacts=computed(()=>!!currentReport.value?.visual?.observations?.length&&!currentReport.value?.stale&&reportInput.value?.taskId===d.value.id&&(reportInput.value?.sourceUrl===currentSourceUrl.value)&&(reportInput.value?.assetId===(localAsset.value?.id||'')));
const factsDirty=computed(()=>JSON.stringify(visualFacts.value)!==JSON.stringify(currentReport.value?.visualFactsReview?.facts||[]));
const factsComplete=computed(()=>visualFacts.value.length>0&&visualFacts.value.length<=100&&visualFacts.value.every(row=>Number.isInteger(row.sample)&&currentReport.value?.visual?.observations?.[row.sample]&&['name','color','structure','use'].every(key=>typeof row[key]==='string'&&row[key].trim())));
const factsStatus=computed(()=>!canReviewFacts.value?'来源变化，核对不可用于当前来源':factsDirty.value?'有未保存的核对修改':currentReport.value?.visualFactsReview?'已保存实体核对 · 第 '+(currentReport.value.visualFactsReview.revision||1)+' 版':'尚未核对实体事实');
const uncertainFactPattern=/(?:不确定|待核实|待确认|待核对|未核实|未确认|未经核实|尚未确认|无法确认|不能确认|尚不明确)/u;
const knownFact=value=>typeof value==='string'&&!!value.trim()&&!uncertainFactPattern.test(value);
const hasTranscriptBasis=computed(()=>typeof currentReport.value?.transcript?.text==='string'&&!!currentReport.value.transcript.text.trim());
// 页面仅检查已保存核对的来源与内容，完整凭据仍由后台校验；创作要求和模型草案不作为事实依据。
const hasSavedFactBasis=computed(()=>{const value=currentReport.value,review=value?.visualFactsReview;return !!review&&review.analysisRunId===currentReportRunId.value&&review.sourceAssetId===value?.source?.assetId&&review.sourceSha256===value?.source?.sha256&&!!review.observationsSha256&&!!review.reviewSha256&&Array.isArray(review.facts)&&review.facts.some(row=>knownFact(row?.name)&&['color','structure','use'].some(key=>knownFact(row?.[key])));});
const needsCreationFacts=computed(()=>!!currentReport.value&&!hasTranscriptBasis.value&&(!hasSavedFactBasis.value||factsDirty.value));
const canLocateFacts=computed(()=>canReviewFacts.value&&!sourceStale.value&&currentReport.value?.visual?.status==='succeeded');
const creationFactsMessage=computed(()=>{if(!needsCreationFacts.value)return '';if(factsDirty.value)return '当前参考没有有效转写，实体核对还有未保存的修改。请核对并保存实体名称及至少一项颜色、结构或用途，再生成或选用创作稿。';return '参考尚无可用于创作的事实依据，请先在视频拆解中核对实体名称及至少一项颜色、结构或用途；全部填写“不确定”不能生成或选用创作稿。';});
const reportLabel=computed(()=>sourceStale.value?'来源已变化，此报告仅供查看，不能覆盖当前文案':'输入未变化，选用时仍由后台校验来源');
const selectedScript=computed(()=>scriptMode.value==='created'?createdScript.value:sourceScript.value);
const hasOutline=computed(()=>!!currentReport.value?.outline?.text);
const sourceScriptLabel=computed(()=>hasOutline.value?'画面脚本（分析草案，可编辑）':'原始脚本（可编辑）');
const contentTypeLabel=computed(()=>({'spoken':'口播或对白','music-visual':'音乐与画面叙事','mixed':'音画混合','uncertain':'类型暂不确定'}[currentReport.value?.analysis?.contentType]||'类型未提供'));
const audioRoleLabel=computed(()=>{const role=currentReport.value?.analysis?.audioRole??currentReport.value?.audioRole;return typeof role==='string'?role:role?.description||role?.role||'';});
const sourceAssetName=computed(()=>{const id=currentReport.value?.source?.assetId;const asset=id?state.value.assets.find(item=>item.id===id):null;return String(currentReport.value?.source?.title||asset?.name||currentReport.value?.source?.url||'本地参考视频');});
const sourceOriginLabel=computed(()=>currentReport.value?.source?.url?'从链接提取':'本地导入');
const sourceDurationLabel=computed(()=>{const raw=currentReport.value?.source?.duration,duration=Number(raw);return raw!==null&&raw!==undefined&&raw!==''&&Number.isFinite(duration)&&duration>=0?'时长 '+duration.toFixed(2)+' 秒':'时长未提供';});
const blueprint=computed(()=>currentReport.value?.blueprint||null);
const blueprintContentType=computed(()=>({'spoken':'台词叙事','music-visual':'音乐与画面叙事','mixed':'音画共同叙事','uncertain':'类型暂不确定'}[blueprint.value?.contentType]||'类型未确定'));
const blueprintTimingLabel=computed(()=>blueprint.value?.rhythm?.timingBasis==='validated-evidence'?'有可对齐时间依据':'没有可对齐时间依据');
const blueprintAudioLabel=computed(()=>blueprint.value?.audio?.hasAudio===false?'无音轨':blueprint.value?.audio?.timingAvailable?'有音轨和分句时间轴':blueprint.value?.audio?.hasAudio===true?'有音轨，分句时间待确认':'音轨信息待确认');
const blueprintAspectLabel=computed(()=>{
 const media=blueprint.value?.media,ratio=media?.aspectRatio??media?.aspect;
 if(typeof ratio==='string'&&ratio.trim())return ratio;
 if(typeof ratio!=='number'||!Number.isFinite(ratio)||ratio<=0)return '画幅未提供';
 return ratio<.97?'竖屏':ratio>1.03?'横屏':'方形';
});
const blueprintShotLabel=computed(()=>{
 const value=blueprint.value,shots=Array.isArray(value?.shots)?value.shots:[];
 const samples=shots.filter(shot=>shot.boundary==='sample-observation').length;
 const status=value?.visualStyle?.status??value?.visual?.status;
 if(samples)return `${samples} 个采样观察点`;
 if(status==='sampled'||status==='succeeded')return '已采样';
 return shots.length?`${shots.length} 个结构候选，未确认镜头边界`:'暂无镜头依据';
});
const blueprintCaptionsLabel=computed(()=>blueprint.value?.captions?.status==='observed'?'已观察到字幕':'字幕与样式待确认');
const sourceProvenanceLabel=computed(()=>sourceStale.value?'历史报告来源（仅供查看）':'参考原视频');
const canUseForProduct=computed(()=>!!currentReport.value&&!sourceStale.value&&!factsDirty.value&&!!currentReportRunId.value&&!locked.value);
const canUseScript=computed(()=>canUseForProduct.value&&selectedScript.value.trim().length>=20&&selectedScript.value.trim().length<=20000&&!(scriptMode.value==='created'&&(!createdRunId.value||created.value?.stale||needsCreationFacts.value)));

function inputSnapshot(){const snapshot={taskId:d.value.id,sourceUrl:currentSourceUrl.value,assetId:localAsset.value?.id||''};for(const field of SIGNATURE_FIELDS)if(field!=='sourceUrl')snapshot[field]=d.value[field];return snapshot;}
function sameInput(snapshot){const current=inputSnapshot();return snapshot.taskId===current.taskId&&snapshot.sourceUrl===current.sourceUrl&&snapshot.assetId===current.assetId&&SIGNATURE_FIELDS.filter(field=>field!=='sourceUrl').every(field=>snapshot[field]===current[field]);}
// 切换任务或卸载后，旧请求只能留在执行记录，不能写入当前页面。
const sameContext=(version,id)=>alive&&version===contextVersion&&id===d.value.id;
const draftInput=()=>JSON.stringify({...d.value,updatedAt:undefined});

function runIdFor(type,result){
 if(result?.runId)return result.runId;
 const candidates=state.value.runs.filter(run=>run.draftId===d.value.id&&run.type===type&&run.status==='succeeded');
 if(type==='reference-analysis')return candidates.find(run=>run.output?.inputSignature&&result?.inputSignature&&run.output.inputSignature===result.inputSignature)?.id||'';
 return candidates.find(run=>run.output?.sourceRunId===result?.sourceRunId&&run.output?.text===result?.text)?.id||'';
}
function syncReport(next,sourceRunId='',input=inputSnapshot()){
 report.value=next;reportRunId.value=sourceRunId||runIdFor('reference-analysis',next);reportInput.value=input;sourceScript.value=String(next?.outline?.text||next?.transcript?.text||'');created.value=null;createdScript.value='';createdRunId.value='';scriptMode.value='transcript';visualFacts.value=JSON.parse(JSON.stringify(next?.visualFactsReview?.facts||[]));
}
function startPolling(){clearInterval(pollTimer);const version=contextVersion,id=d.value.id;pollTimer=setInterval(async()=>{try{await refresh();if(!sameContext(version,id))return;const run=activeRun.value;if(run)runId.value=run.id;}catch{/* 主工作台负责显示刷新失败 */}},800);}
function stopPolling(){clearInterval(pollTimer);pollTimer=undefined;}
function chooseLocal(asset){if(locked.value)return;if(!['audio','video'].includes(asset?.type)){error.value='请选择音频或视频，图片不能用于脚本拆解';return;}localAsset.value=asset;pickerOpen.value=false;error.value='';}
async function startFromLink(){
 if(locked.value||!currentSourceUrl.value||localAsset.value||automaticKind.value==='general'&&!brief.value.trim())return;
 automaticStarting.value=true;
 try{await startWorkflow(d.value.mode==='background'?'background':'auto',d.value.id,{reference:{kind:automaticKind.value,brief:automaticKind.value==='general'?brief.value.trim():''}});}
 finally{automaticStarting.value=false;}
}
async function analyze(){
 if(locked.value||!hasInput.value)return;error.value='';analysisWorking.value=true;stopRequested.value=false;runId.value='';const input=inputSnapshot(),version=contextVersion;submittedTaskId.value=input.taskId;startPolling();
 try{await save();if(!sameContext(version,input.taskId))return;if(!sameInput(input))throw Error('来源或任务已变化，请重新解析');const result=await act('解析对标视频',async()=>{try{return await call('analyzeReferenceVideo',{id:input.taskId,assetId:input.assetId||undefined,includeVisual:!!includeVisual.value});}catch(e){if(sameContext(version,input.taskId))error.value=e.message;throw e;}});if(!sameContext(version,input.taskId))return;if(!result){if(!error.value)error.value='解析未完成，请检查执行记录';return;}await refresh();if(!sameContext(version,input.taskId))return;if(!sameInput(input)||stopRequested.value){error.value='来源已变化或已请求停止，本次报告保留在执行记录，未覆盖当前报告';return;}if((!result.transcript?.text&&!result.outline?.text)||!result.analysis)throw Error('服务未返回完整脚本拆解报告');syncReport(result,'',input);}
 catch(e){if(sameContext(version,input.taskId))error.value=e.message;}finally{if(sameContext(version,input.taskId)){analysisWorking.value=false;submittedTaskId.value='';stopPolling();}}
}
async function stop(){if(stopping.value||stopRequested.value)return;const version=contextVersion,id=d.value.id;stopping.value=true;try{if(!activeRun.value)await refresh();if(!sameContext(version,id))return;const run=activeRun.value;if(!run)throw Error('尚未取得本次解析任务，请稍候重试');await call('cancelRun',{id:run.id});if(!sameContext(version,id))return;stopRequested.value=true;await refresh();}catch(e){if(sameContext(version,id))error.value='停止解析失败：'+e.message;}finally{if(sameContext(version,id))stopping.value=false;}}
async function createScript(){
 if(locked.value||sourceStale.value||!currentReportRunId.value||!brief.value.trim())return;if(needsCreationFacts.value){error.value=creationFactsMessage.value;return;}error.value='';scriptWorking.value=true;stopRequested.value=false;runId.value='';const reportId=currentReportRunId.value,input=inputSnapshot(),submittedBrief=brief.value.trim(),version=contextVersion;submittedTaskId.value=input.taskId;startPolling();
 try{await save();if(!sameContext(version,input.taskId))return;if(!sameInput(input)||reportId!==currentReportRunId.value)throw Error('任务或来源已变化，请重新选择报告');const result=await act('生成对标创作稿',async()=>{try{return await call('createReferenceScript',{id:input.taskId,runId:reportId,brief:submittedBrief});}catch(e){if(sameContext(version,input.taskId))error.value=e.message;throw e;}});if(!sameContext(version,input.taskId))return;if(!result){if(!error.value)error.value='创作未完成，请检查执行记录';return;}await refresh();if(!sameContext(version,input.taskId))return;if(!sameInput(input)||reportId!==currentReportRunId.value||submittedBrief!==brief.value.trim()||stopRequested.value){error.value='输入已变化或已请求停止，创作结果保留在执行记录，未覆盖编辑区';return;}if(!result.text||result.sourceRunId!==reportId)throw Error('创作服务未返回与当前报告对应的文案');created.value=result;createdScript.value=result.text;createdRunId.value=runIdFor('reference-script',result);scriptMode.value='created';}
 catch(e){if(sameContext(version,input.taskId))error.value=e.message;}finally{if(sameContext(version,input.taskId)){scriptWorking.value=false;submittedTaskId.value='';stopPolling();}}
}
function addVisualFact(){if(locked.value||!canReviewFacts.value||visualFacts.value.length>=100)return;visualFacts.value.push({id:crypto.randomUUID(),sample:0,name:'',color:'',structure:'',use:''});}
function removeVisualFact(index){if(!locked.value)visualFacts.value.splice(index,1);}
function seekSample(sample){const time=Number(currentReport.value?.visual?.observations?.[sample]?.time);if(factsPlayer.value&&Number.isFinite(time)&&time>=0){factsPlayer.value.pause();factsPlayer.value.currentTime=time;}}
function locateFactReview(){if(locked.value||!canLocateFacts.value||!factsReviewSection.value)return;const section=factsReviewSection.value;section.scrollIntoView({block:'start',behavior:'auto'});section.focus({preventScroll:true});}
async function detachReference(){
 if(locked.value||detaching.value||!d.value.referenceSelection)return;const id=d.value.id,version=contextVersion;detaching.value=true;error.value='';
 try{await save();if(!sameContext(version,id))return;const input=draftInput();await call('detachReferenceSource',{id});if(!sameContext(version,id))return;let inputPreserved=true;await refresh(true,{expectedId:id,guard:()=>inputPreserved=sameContext(version,id)&&draftInput()===input});if(!sameContext(version,id))return;if(!inputPreserved){error.value='参考关联已解除；同页内容随后有修改，未用后台结果覆盖当前编辑。';return;}notify('已脱离参考；文案和历史媒体保留，后续重新确认选用','success');}catch(e){if(sameContext(version,id))error.value=e.message;}finally{if(sameContext(version,id))detaching.value=false;}
}
async function confirmVisualFacts(){
 if(locked.value||!canReviewFacts.value||!factsComplete.value)return;
 const input=inputSnapshot(),reportId=currentReportRunId.value,facts=JSON.parse(JSON.stringify(visualFacts.value)),version=contextVersion;error.value='';factsWorking.value=true;
 try{await save();if(!sameContext(version,input.taskId))return;if(!sameInput(input)||reportId!==currentReportRunId.value)throw Error('任务或来源已变化，未保存核对');const review=await call('confirmReferenceVisualFacts',{id:input.taskId,runId:reportId,facts});if(!sameContext(version,input.taskId))return;await refresh();if(!sameContext(version,input.taskId)||!sameInput(input)||reportId!==currentReportRunId.value)return;report.value={...report.value,visualFactsReview:review};visualFacts.value=JSON.parse(JSON.stringify(review.facts));notify('实体核对已保存；回到视频生成重新提取资产后应用新版本','success');}
 catch(e){if(sameContext(version,input.taskId))error.value=e.message;}finally{if(sameContext(version,input.taskId))factsWorking.value=false;}
}
async function useScript(forProduct=false){
 if(forProduct?!canUseForProduct.value:!canUseScript.value)return;
 const kind=forProduct?'product':scriptMode.value==='created'?'created':hasOutline.value?'outline':'transcript';
 const sourceRun=kind==='created'?createdRunId.value:currentReportRunId.value;
 const text=forProduct?undefined:selectedScript.value.trim(),input=inputSnapshot(),version=contextVersion;
 error.value='';selecting.value=true;
 try{
  await save();
  if(!sameContext(version,input.taskId))return;
  if(!sameInput(input))throw Error('来源或任务已变化，请重新选用');
  const snapshot=draftInput();
  await call('useReferenceScript',{id:input.taskId,runId:sourceRun,kind,text});
  if(!sameContext(version,input.taskId))return;
  let inputPreserved=true;
  await refresh(true,{expectedId:input.taskId,guard:()=>inputPreserved=sameContext(version,input.taskId)&&draftInput()===snapshot});
  if(!sameContext(version,input.taskId))return;
  if(!inputPreserved){error.value='选用结果已保存，同页的后续修改已保留。';return;}
  notify(forProduct?'已关联对标，请上传你的商品图':kind==='created'?'已使用创作稿，进入第二步继续确认':kind==='outline'?'已使用画面脚本草案，进入第二步继续核对':'已使用原始脚本，进入第二步继续确认','success');
 }catch(e){if(sameContext(version,input.taskId))error.value=e.message;}
 finally{if(sameContext(version,input.taskId))selecting.value=false;}
}
function restoreReport(row){if(locked.value||!row?.output)return;syncReport(row.output,row.runId,row.input);}
function restoreScript(run){if(locked.value||!run?.output)return;created.value=run.output;createdScript.value=run.output.text;createdRunId.value=run.id;brief.value=run.output.brief||'';scriptMode.value='created';}
function timeLabel(start,end){const part=value=>value===null||value===undefined||!Number.isFinite(Number(value))?'时间未确定':Number(value).toFixed(2)+'s';return part(start)+' — '+part(end);}
function basisLabel(basis){return {'transcript':'原始音轨文字','transcript-analysis':'音轨文字分析','visual':'实际采样画面','visual-analysis':'画面分析','mixed':'音画共同依据','none':'未识别可靠依据','uncertain':'依据暂不确定'}[basis]||basis||'依据未提供';}
function sourceBasisLabel(basis){return {'video':'视频文件','audio':'音频文件','text-bridge':'链接文字服务（未核验原媒体）'}[basis]||basis||'未提供来源依据';}
function visualStatusLabel(status){return {'succeeded':'已完成采样观察','not-requested':'未启用','disabled':'未启用','unavailable':'无可观察画面','unconfigured':'未配置视觉模型','failed':'观察失败'}[status]||status||'未提供';}
function structureTimeLabel(item){return (['visual','visual-analysis'].includes(item?.basis)?'采样范围：':'')+timeLabel(item?.start,item?.end);}
watch(()=>historicalReports.value[0]?.runId,id=>{if(!report.value&&id&&!analysisWorking.value&&!scriptWorking.value){const row=historicalReports.value[0];syncReport(row.output,row.runId,row.input);if(row.input.assetId)localAsset.value=state.value.assets.find(asset=>asset.id===row.input.assetId)||null;}},{immediate:true});
watch(()=>d.value.id,()=>{contextVersion++;stopPolling();analysisWorking.value=false;scriptWorking.value=false;selecting.value=false;stopping.value=false;stopRequested.value=false;factsWorking.value=false;detaching.value=false;runId.value='';submittedTaskId.value='';pickerOpen.value=false;techniquesOpen.value=false;techniquesPending.value=false;report.value=null;reportRunId.value='';reportInput.value=null;localAsset.value=null;created.value=null;createdScript.value='';createdRunId.value='';sourceScript.value='';brief.value='';visualFacts.value=[];error.value='';},{flush:'sync'});
onBeforeUnmount(()=>{alive=false;contextVersion++;stopPolling();});
</script>

<template>
 <section class="reference-analysis" aria-label="视频拆解">
  <div class="reference-analysis-head"><div><h3>视频拆解</h3><p>分析单条视频的文案、钩子和段落结构，再以自己的主题与事实创作。</p></div></div>
  <div v-if="d.referenceSelection" class="reference-detach"><p>当前创作关联了参考来源。若改为独立创作，可解除关联；文案和历史素材保留，旧视频选用将撤销。</p><button :disabled="locked||detaching" @click="detachReference">{{detaching?'正在解除…':'脱离此参考来源'}}</button></div>
  <div class="reference-source card">
   <div class="card-heading"><h4>来源</h4><span class="reference-source-status">{{hasInput?'已填写来源':'填写链接或选择音视频'}}</span></div>
   <div class="reference-url-row"><I name="Link"/><input v-model="d.sourceUrl" :disabled="locked" aria-label="对标视频分享链接" placeholder="粘贴分享链接或分享文本"/><button :disabled="locked" @click="d.sourceUrl=''">清空</button></div>
   <div class="reference-source-actions"><button :disabled="locked" @click="pickerOpen=true"><I name="Upload" :size="15"/>选择本地音视频</button><span v-if="localAsset">{{localAsset.name||localAsset.id}}</span><button v-if="localAsset" :disabled="locked" @click="localAsset=null">改用链接</button><label class="reference-visual-toggle"><input v-model="includeVisual" type="checkbox" :disabled="locked"/>同时观察画面</label><button class="primary" :disabled="locked||!hasInput" @click="analyze"><I name="Search" :size="15"/>{{analysisWorking?'解析中…':'解析视频'}}</button></div>
   <p class="hint">{{localAsset?'本次分析所选本地文件，分享链接暂不作为媒体来源。':'静默提取文字，不播放视频。'}}画面观察只分析实际采样帧，报告保留覆盖范围与限制。</p>
   <details v-if="!localAsset" class="reference-auto">
    <summary>从对标链接开始自动创作</summary>
    <label>创作目标<select v-model="automaticKind" :disabled="locked"><option value="general">通用视频</option><option value="product">商品宣传</option></select></label>
    <label v-if="automaticKind==='general'">创作要求<textarea v-model="brief" maxlength="10000" :disabled="locked" placeholder="填写自己的选题、对象和表达要求"/></label>
    <p v-else class="hint">拆解后会提醒你上传自己的商品图，并确认商品资料。</p>
    <button type="button" class="primary" :disabled="locked||!currentSourceUrl||automaticKind==='general'&&!brief.trim()" @click="startFromLink">启动自动创作</button>
   </details>
  </div>
  <p v-if="error" class="reference-error" role="alert">{{error}}</p>
  <div v-if="analysisWorking||scriptWorking" class="reference-progress">
   <p role="status">{{progressLabel}}<span v-if="activeRun&&!stopRequested"> · {{progressValue}}%</span></p>
   <progress v-if="activeRun" :value="progressValue" max="100" aria-label="视频拆解与创作进度"></progress>
  </div>
  <section v-if="currentReport" class="reference-report card">
   <header class="reference-report-header"><div><h4>拆解报告</h4><span :class="{'is-stale':sourceStale}">{{reportLabel}}</span></div><select v-if="historicalReports.length" :value="currentReportRunId" :disabled="locked" aria-label="历史解析报告" @change="restoreReport(historicalReports.find(row=>row.runId===$event.target.value))"><option v-for="(row,index) in historicalReports" :key="row.runId" :value="row.runId">报告 {{index+1}} · {{row.output.source?.title||row.output.source?.url||'本地来源'}}</option></select></header>
   <div class="reference-source-meta"><span>{{currentReport.source?.title||currentReport.source?.url||'本地文件'}}</span><span v-if="currentReport.source?.duration">时长 {{Number(currentReport.source.duration).toFixed(2)}} 秒</span><span>{{sourceBasisLabel(currentReport.source?.basis)}}</span></div>
   <p v-if="currentReport.analysis?.summary" class="reference-summary">{{currentReport.analysis.summary}}</p>
   <div class="reference-content-notice"><strong>自动学习制作技巧</strong><p>{{currentReport.techniqueLearning?.status==='saved'||currentReport.techniqueLearning?.status==='existing'?'已归纳技巧候选，可在后续创作规划中按类型试用；尚未通过成片质量验证。':currentReport.techniqueLearning?.message||'这份历史报告尚未归纳技巧，可打开技能库继续。'}}</p><button type="button" :disabled="locked" @click="techniquesOpen=true">查看对标制作技能</button></div>
   <div class="reference-content-notice"><strong>内容类型：{{contentTypeLabel}}</strong><p v-if="audioRoleLabel">音轨角色：{{audioRoleLabel}}</p><p v-if="hasOutline">以下脚本来自实际采样画面的分析草案，不是视频原声旁白；请核对可见动作、顺序和未观察到的部分。音轨识别文字可能包含歌词。</p></div>
   <section v-if="blueprint" class="reference-blueprint" aria-label="参考视频蓝图摘要">
    <header class="reference-blueprint-heading"><div><h5>参考视频蓝图</h5><p>后续创作会沿用已核验的结构方法和节奏依据，并替换为你的主题、素材与事实。</p></div><span>未作为质量验收</span></header>
    <div class="reference-blueprint-facts">
     <div><b>类型</b><span>{{blueprintContentType}}</span></div>
     <div><b>规格</b><span>{{blueprint.media?.width&&blueprint.media?.height?blueprint.media.width+' × '+blueprint.media.height:'规格未提供'}} · {{blueprintAspectLabel}}</span></div>
     <div><b>节奏</b><span>{{blueprintTimingLabel}} · {{blueprint.rhythm?.beatCount||0}} 个结构段</span></div>
     <div><b>声音</b><span>{{blueprintAudioLabel}}</span></div>
     <div><b>画面</b><span>{{blueprintShotLabel}}</span></div>
     <div><b>字幕</b><span>{{blueprintCaptionsLabel}}</span></div>
     <div><b>行动号召</b><span>{{blueprint.cta?.detected?'有结尾转写依据':'未从当前依据确认'}}</span></div>
    </div>
    <details class="reference-blueprint-details">
     <summary>查看结构节拍、可复用方法与限制</summary>
     <div class="reference-blueprint-body">
      <ol v-if="blueprint.structure?.beats?.length" class="reference-blueprint-beats"><li v-for="(beat,index) in blueprint.structure.beats" :key="beat.id||index"><strong>{{beat.label||'结构段 '+(beat.index||index+1)}}</strong><span>{{beat.purpose||beat.methods?.join('、')||'按已确认结构组织'}}</span><small>{{beat.evidence?.basis==='transcript'||beat.basis==='transcript'?'转写依据':beat.evidence?.basis==='visual'||beat.basis==='visual'?'画面采样依据':'依据不足'}} · {{Number.isFinite(beat.startSec)&&Number.isFinite(beat.endSec)&&beat.endSec>beat.startSec?beat.startSec.toFixed(2)+' — '+beat.endSec.toFixed(2)+' 秒':'时间未核验'}}</small></li></ol>
      <p v-else class="hint">当前报告没有可核验的结构节拍。</p>
      <div v-if="blueprint.learningSignals?.candidateTechniques?.length"><b>待验证的制作方法</b><ul><li v-for="(item,index) in blueprint.learningSignals.candidateTechniques" :key="index">{{item}}</li></ul></div>
      <div v-if="blueprint.generationGuide" class="reference-blueprint-columns"><div><b>生成时借鉴</b><ul><li v-for="(item,index) in blueprint.generationGuide.keep||[]" :key="index">{{item}}</li></ul></div><div><b>生成时替换</b><ul><li v-for="(item,index) in blueprint.generationGuide.replace||[]" :key="index">{{item}}</li></ul></div></div>
      <div v-if="blueprint.uncertainties?.length" class="reference-blueprint-limitations"><b>当前限制</b><ul><li v-for="(item,index) in blueprint.uncertainties.slice(0,8)" :key="index">{{item}}</li></ul></div>
     </div>
    </details>
   </section>
   <div class="reference-transcript"><div class="reference-section-title"><strong>{{sourceScriptLabel}}</strong><span>{{sourceScript.length}} 字</span></div><textarea v-model="sourceScript" :aria-label="hasOutline?'画面脚本编辑':'原始脚本编辑'" maxlength="20000" :disabled="locked||sourceStale"/><details><summary>{{hasOutline?'音轨识别文字（可能包含歌词）':'查看原始识别文字与逐句时间轴'}}</summary><p class="reference-raw-text">{{currentReport.transcript?.text||'没有可靠音轨识别文字'}}</p><div class="reference-timeline"><article v-for="(segment,index) in currentReport.transcript?.segments||[]" :key="index"><time>{{timeLabel(segment.start,segment.end)}}</time><p>{{segment.text}}</p></article></div><p v-if="!currentReport.transcript?.segments?.length" class="hint">音轨识别未提供有效逐句时间轴，不推测音轨秒数；画面采样时间另列于下方。</p></details></div>
   <div class="reference-grid">
    <article><h5>开头钩子</h5><p><b>{{currentReport.analysis?.hook?.kind}}</b></p><small class="reference-basis">依据：{{basisLabel(currentReport.analysis?.hook?.basis)}}</small><blockquote v-if="currentReport.analysis?.hook?.quote">{{currentReport.analysis.hook.quote}}</blockquote><time>{{structureTimeLabel(currentReport.analysis?.hook)}}</time><small>{{currentReport.analysis?.hook?.explanation||'暂无可靠说明'}}</small></article>
    <article><h5>段落结构</h5><ol><li v-for="(item,index) in currentReport.analysis?.sections||[]" :key="index"><b>{{item.label}}</b><small class="reference-basis">依据：{{basisLabel(item.basis)}}</small><span>{{item.purpose}}</span><blockquote v-if="item.quote">{{item.quote}}</blockquote><time>{{structureTimeLabel(item)}}</time></li></ol></article>
    <article><h5>结尾表达</h5><small class="reference-basis">依据：{{basisLabel(currentReport.analysis?.ending?.basis)}}</small><blockquote v-if="currentReport.analysis?.ending?.quote">{{currentReport.analysis.ending.quote}}</blockquote><time>{{structureTimeLabel(currentReport.analysis?.ending)}}</time><small>{{currentReport.analysis?.ending?.explanation||'暂无可靠说明'}}</small></article>
    <article><h5>可复用结构</h5><ul><li v-for="(item,index) in currentReport.analysis?.reusableStructure||[]" :key="index">{{item}}</li></ul><h5>不确定项</h5><ul><li v-for="(item,index) in currentReport.analysis?.uncertainties||[]" :key="index">{{item}}</li></ul></article>
   </div>
   <div class="reference-visual"><p class="hint">以下时间为实际画面采样点或采样范围，不代表镜头切换边界。</p><h5>画面观察 · {{visualStatusLabel(currentReport.visual?.status)}}</h5><p>{{currentReport.visual?.limitation||'没有可靠画面观察，不能推断完整剪辑。'}}</p><ul><li v-for="(item,index) in currentReport.visual?.observations||[]" :key="index">采样点 {{item.time==null?'时间未确定':Number(item.time).toFixed(2)+'s'}} · {{item.description}}</li></ul></div>
   <section v-if="currentReport.visual?.status==='succeeded'&&currentReport.visual.observations?.length" ref="factsReviewSection" class="reference-facts" tabindex="-1" aria-label="参考实体事实核对">
    <div class="reference-facts-heading"><div><h5>实体事实核对</h5><p>模型可能认错物件、颜色和结构。对照原视频补充事实，原始画面观察继续保留；不确定的字段填写“不确定”。</p></div><span role="status">{{factsStatus}}</span></div>
    <div v-if="currentReport.source?.assetId" class="reference-facts-media" :class="{'is-stale':sourceStale}">
     <div class="reference-facts-provenance" role="note" aria-label="参考视频来源说明">
      <div class="reference-facts-provenance-title"><strong>{{sourceProvenanceLabel}}</strong><span>{{sourceOriginLabel}}</span></div>
      <p>{{sourceAssetName}}</p>
      <div class="reference-facts-provenance-meta"><span>{{sourceDurationLabel}}</span><span>用于分析核对，非本次生成结果</span></div>
      <small v-if="sourceStale">当前输入已变化，此视频仅用于查看历史报告；请重新解析后再选用报告。</small>
     </div>
     <video ref="factsPlayer" class="reference-facts-video" :src="mediaUrl(currentReport.source.assetId)" controls preload="metadata" aria-label="用于核对实体的原始参考视频"/>
    </div>
    <div class="reference-sample-links" aria-label="原片采样跳转"><button v-for="(item,sample) in currentReport.visual.observations" :key="sample" @click="seekSample(sample)">采样 {{sample+1}} · {{Number(item.time).toFixed(2)}} 秒</button></div>
    <div v-for="(fact,index) in visualFacts" :key="fact.id" class="reference-fact-row">
     <header><strong>实体 {{index+1}}</strong><button :disabled="locked||!canReviewFacts" :aria-label="'删除实体 '+(index+1)+' 核对'" @click="removeVisualFact(index)">删除</button></header>
     <div class="reference-fact-fields"><label>对应采样点<select v-model.number="fact.sample" :disabled="locked||!canReviewFacts" :aria-label="'实体 '+(index+1)+' 对应采样点'"><option v-for="(item,sample) in currentReport.visual.observations" :key="sample" :value="sample">{{sample+1}} · {{Number(item.time).toFixed(2)}} 秒</option></select></label><label>实体名称<input v-model="fact.name" maxlength="200" :disabled="locked||!canReviewFacts" :aria-label="'实体 '+(index+1)+' 名称'" placeholder="例如：接砂盒"/></label><label>颜色<input v-model="fact.color" maxlength="300" :disabled="locked||!canReviewFacts" :aria-label="'实体 '+(index+1)+' 颜色'" placeholder="例如：米白色"/></label><label>结构与外观<textarea v-model="fact.structure" maxlength="1000" :disabled="locked||!canReviewFacts" :aria-label="'实体 '+(index+1)+' 结构'" placeholder="例如：内壁光滑，无筛孔"/></label><label>可核实用途<textarea v-model="fact.use" maxlength="1000" :disabled="locked||!canReviewFacts" :aria-label="'实体 '+(index+1)+' 用途'" placeholder="仅填写实际可核实用途；无法判断时填不确定"/></label></div>
    </div>
    <p v-if="!visualFacts.length" class="hint">还没有实体核对记录。若要沿用参考画面生成资产、图片或视频，请先核对其中的主要物件。</p>
    <div class="reference-facts-actions"><button data-reference-add-fact :disabled="locked||!canReviewFacts||visualFacts.length>=100" @click="addVisualFact">添加实体</button><button class="primary" :disabled="locked||!canReviewFacts||!factsComplete||!factsDirty" @click="confirmVisualFacts">{{factsWorking?'正在保存…':'保存并确认实体事实'}}</button></div>
    <p v-if="factsDirty" class="hint" role="status">当前核对修改尚未保存，请先保存并确认，再选用脚本。</p><p class="hint">修改核对后，需要回到第四步重新提取资产以应用。相关旧图片与视频仍保留为历史候选，需重新检查确认；实体事实确认不代表生成画面质量已通过。</p>
   </section>
  </section>
  <section v-if="currentReport" class="reference-create card">
   <div class="reference-script-tabs"><button :disabled="locked" :class="{active:scriptMode==='transcript'}" @click="scriptMode='transcript'">{{hasOutline?'画面脚本':'原始脚本'}}</button><button :class="{active:scriptMode==='created'}" :disabled="locked||!createdScript" @click="scriptMode='created'">创作稿</button></div>
   <label>创作要求与事实依据<textarea v-model="brief" maxlength="10000" :disabled="locked||sourceStale" placeholder="填写自己的主题、受众、素材事实和创作要求。原视频只作为写法结构参考。"/></label>
   <div v-if="needsCreationFacts&&!sourceStale" class="reference-content-notice" role="status" aria-label="创作稿的事实核对要求"><strong>先核对事实，再使用创作稿</strong><p>{{creationFactsMessage}}</p><button v-if="canLocateFacts" type="button" :disabled="locked" @click="locateFactReview">去核对实体事实</button><p v-else class="hint">请勾选“同时观察画面”后重新解析，再对照采样画面完成实体核对。</p></div>
   <button class="secondary" :disabled="locked||sourceStale||needsCreationFacts||!currentReportRunId||!brief.trim()" @click="createScript"><I name="PencilLine" :size="15"/>{{scriptWorking?'生成中…':'按结构生成创作稿'}}</button>
   <select v-if="historicalScripts.length" aria-label="历史创作稿" :disabled="locked" :value="createdRunId" @change="restoreScript(historicalScripts.find(run=>run.id===$event.target.value))"><option disabled value="">选择已有创作稿</option><option v-for="(run,index) in historicalScripts" :key="run.id" :value="run.id">创作稿 {{index+1}} · {{run.output.brief?.slice(0,40)}}</option></select>
   <label v-if="scriptMode==='created'" class="reference-edit-label">{{needsCreationFacts?'创作稿（仅供查看）':'创作稿（可编辑）'}}<textarea v-model="createdScript" maxlength="20000" aria-label="创作稿编辑" :disabled="locked||sourceStale||needsCreationFacts"/><small v-if="created?.stale">输入已变化，不能选用这份创作稿。</small></label><p v-else class="hint">{{hasOutline?'请核对画面分析草案，不要将音轨歌词当作原始旁白。':'请在报告中核对、编辑原始脚本。'}}选用后进入第二步，不会自动确认。</p>
  </section>
  <footer class="reference-action-footer">
   <span>{{currentReport?sourceStale?'来源变化，请重新解析或只读查看旧报告':'可选用脚本，也可以沿用结构制作商品宣传':'解析后预览报告，确认内容再选用'}}</span>
   <button v-if="analysisWorking||scriptWorking" class="reference-stop" :disabled="stopping||stopRequested" @click="stop"><I name="Square" :size="14"/>{{stopRequested||stopping?'正在停止…':'停止处理'}}</button>
   <button v-if="currentReport" :disabled="!canUseForProduct" @click="useScript(true)">用此对标制作商品视频</button>
   <button v-if="currentReport" class="primary" :disabled="!canUseScript" @click="useScript()">{{selecting?'正在选用…':scriptMode==='created'?'使用创作稿进入第二步':hasOutline?'使用画面脚本进入第二步':'使用原始脚本进入第二步'}}</button>
  </footer>
  <AssetPicker v-if="pickerOpen" kind="audio" title="选择对标音视频" @close="pickerOpen=false" @select="chooseLocal"/>
  <Modal v-if="techniquesOpen" title="对标制作技能" variant="reference-techniques" wide :mask-closable="false" :close-disabled="techniquesPending" @close="techniquesOpen=false"><ReferenceTechniques :run-id="currentReportRunId" :disabled="locked" @busy-change="techniquesPending=$event"/><template #footer><button :disabled="techniquesPending" @click="techniquesOpen=false">返回视频拆解</button></template></Modal>
 </section>
</template>
