<script setup>
import {computed,inject,onBeforeUnmount,ref,watch} from 'vue';
import {call,mediaUrl} from '../api';
import '../reference-techniques.css';
const props=defineProps({stage:{type:String,default:'script'},runId:{type:String,default:''},disabled:Boolean});
const emit=defineEmits(['busy-change']);
const {draft,notify,busy,workflowLocked}=inject('studio');
const data=ref(null),loading=ref(false),pending=ref(false),error=ref(''),reviewing=ref(''),video=ref(''),verdict=ref('fail'),note=ref('');
let token=0,changeToken=0,alive=true;
const locked=computed(()=>props.disabled||pending.value||loading.value||!!busy?.value||!!workflowLocked?.value);
const currentVideo=computed(()=>data.value?.videos?.find(v=>v.runId===video.value));
const statusName=status=>({candidate:'待成片验证 · 仅参考任务试用', 'user-reviewed':'已有用户成片反馈', 'needs-improvement':'用户反馈待改进'}[status]||'待确认');
const phaseName=status=>({succeeded:'已返回结果',failed:'失败',cancelled:'已停止',running:'进行中',unknown:'结果待确认'}[status]||status);
const modelPhaseName=phase=>({returned:'模型已返回',failed:'请求失败',cancelled:'请求已停止',requesting:'已发起请求'}[phase]||'结果待确认');
const context=()=>JSON.stringify([draft.value.id,props.stage,props.runId]);
const current=value=>alive&&value===context();
function resetReview(){reviewing.value='';video.value='';note.value='';verdict.value='fail';}
async function load(options={}){
 if(!alive)return false;const request=++token,input=context();loading.value=true;if(!options.preserveError)error.value='';
 try{const result=await call('referenceTechniquesState',{id:draft.value.id,stage:props.stage});if(request!==token||!current(input))return false;data.value=result;if(video.value&&!result.videos?.some(item=>item.runId===video.value))video.value='';return true;}
 catch(e){if(request===token&&current(input)&&!error.value)error.value=e.message;return false;}
 finally{if(request===token&&current(input))loading.value=false;}
}
async function change(action,payload,message){
 if(locked.value||!data.value)return false;const request=++changeToken,input=context();pending.value=true;emit('busy-change',true);error.value='';
 try{const result=await call(action,{revision:data.value.revision,...payload});if(request!==changeToken||!current(input))return false;const refreshed=await load({preserveError:true});if(request!==changeToken||!current(input))return false;if(result?.status==='disabled'){error.value=result.message||'自动学习已关闭，请刷新设置后重试';return false;}notify(refreshed?message:message+'；列表未能刷新，请重试刷新。',refreshed?'success':'info');return true;}
 catch(e){if(request===changeToken&&current(input)){error.value=e.message;await load({preserveError:true});}return false;}
 finally{if(request===changeToken&&current(input)){pending.value=false;emit('busy-change',false);}}
}
function toggle(entry){return change('updateReferenceTechniques',{entryId:entry?.id,entryRevision:entry?.revision,enabled:entry?!entry.enabled:!data.value.enabled},'对标技能设置已保存，仅影响后续新任务');}
async function learn(){await change('learnReferenceTechniques',{id:draft.value.id,runId:props.runId},'已根据已有报告归纳技巧候选，没有重复解析视频');}
function openReview(entry){if(locked.value)return;resetReview();reviewing.value=entry.id;}
async function review(entry){if(locked.value||!currentVideo.value||note.value.trim().length<8||note.value.length>1000)return;const input=context();const saved=await change('reviewReferenceTechniques',{entryId:entry.id,entryRevision:entry.revision,runId:currentVideo.value.runId,assetId:currentVideo.value.assetId,verdict:verdict.value,note:note.value},'已保存成片对照反馈；反馈只代表本次样片');if(saved&&current(input))resetReview();}
watch(()=>[draft.value.id,props.stage,props.runId],()=>{token++;changeToken++;pending.value=false;loading.value=false;data.value=null;error.value='';resetReview();emit('busy-change',false);load();},{immediate:true,flush:'sync'});
onBeforeUnmount(()=>{alive=false;token++;changeToken++;emit('busy-change',false);});
</script>
<template>
 <section class="reference-techniques" aria-label="对标制作技能库" :aria-busy="pending||loading">
  <header class="techniques-heading"><div><h3>对标制作技能库</h3><p>解析时归纳技巧候选，创作时按类型与阶段调用。候选仍需真实成片对照验证。</p></div><button :disabled="locked||loading" @click="load">{{loading?'加载中…':'刷新'}}</button></header>
  <div v-if="data" class="techniques-toolbar"><label><input type="checkbox" :checked="data.enabled" :disabled="locked" @change="toggle()"/>自动学习并匹配试用</label><button v-if="runId" :disabled="locked||!data.enabled" @click="learn">从当前报告归纳技巧</button></div>
  <p class="techniques-notice">当前支持脚本、文案、拆集、分镜和资产规划。后续 H3 根据保存的镜头与资产制作画面；当前未自动学习音色、配乐、帧级剪辑或训练模型权重。</p>
  <p v-if="error" role="alert" class="techniques-error">{{error}}</p>
  <p v-if="loading&&!data" role="status">正在读取当前任务的技能与调用记录…</p>
  <p v-if="pending" role="status">正在保存，请稍候…</p>
  <p v-if="data?.preview?.entries?.length" class="techniques-match" role="status">本阶段预计匹配：{{data.preview.entries.map(e=>e.name).join('、')}}。实际使用以调用记录为准。</p>
  <p v-else-if="data" class="techniques-match">本阶段暂无可自动匹配的技巧。关联来源、类型不符、识别依据不足或已停用时，不强行套用。</p>
  <p v-if="data&&!data.entries.length" class="techniques-empty">还没有对标技巧。解析一条有真实来源的视频后会自动归纳；已有报告可点击上方按钮归纳。</p>
  <article v-for="entry in data?.entries||[]" :key="entry.id" class="technique-card">
   <header><div><h4>{{entry.name}}</h4><p>{{entry.profileName}} · 第 {{entry.revision}} 版 · {{statusName(entry.status)}}</p></div><button :disabled="locked" @click="toggle(entry)">{{entry.enabled?'停用':'启用'}}</button></header>
   <p class="technique-stages">适用：{{entry.stages.map(s=>data.stages[s]).join('、')}}<span v-if="entry.validation?.status==='validated'"> · 已通过 {{entry.validation.passCount}} 次成片反馈验证</span><span v-else-if="entry.validation?.status==='needs-improvement'"> · 最近成片反馈待改进，已暂停匹配</span><span v-if="!entry.sourceAvailable"> · 来源报告已变化，暂停匹配</span></p>
   <ol><li v-for="(rule,index) in entry.writing.reusableStructure" :key="index">{{rule}}</li></ol>
   <details><summary>依据、适用边界与反馈</summary><p>来源：{{entry.source.title}}<br/>解析任务：{{entry.source.runId}}<br/>媒体校验：{{entry.source.mediaSha256}}</p><p v-if="entry.validation">验证状态：{{entry.validation.status==='validated'?'已验证':entry.validation.status==='needs-improvement'?'待改进':'待验证'}}；通过 {{entry.validation.passCount||0}} 次，待改进 {{entry.validation.failCount||0}} 次。只有真实成片、前序调用和媒体哈希都核对通过的反馈，才会进入验证统计。</p><p v-if="entry.evolution?.learnedMethods?.length">已验证的抽象方法：{{entry.evolution.learnedMethods.join('；')}}</p><ul><li v-for="(item,index) in entry.evidence" :key="index">{{item.label||item.kind||'结尾'}} · {{item.basis==='visual'?'画面采样 '+item.visualSamples.map(n=>n+1).join('、'):'转写引用'}}<p>{{item.purpose||item.explanation}}</p></li></ul><ul><li v-for="(item,index) in entry.limitations" :key="index">{{item}}</li></ul><p v-for="(item,index) in entry.feedback" :key="index">{{item.verdict==='pass'?'用户本次认可':'用户反馈待改进'}} · {{item.note}}<br/>视频任务：{{item.runId}} · 实际使用第 {{item.usedRevision}} 版</p></details>
   <button class="technique-review-button" :disabled="locked||!data.videos?.length" :title="data.videos?.length?'选择成片并记录真实对照意见':'本任务还没有可用于反馈的视频产物'" @click="openReview(entry)">记录成片对照反馈</button>
   <p v-if="!data.videos?.length" class="technique-stages">本任务还没有可用于反馈的视频产物，生成后可回来记录。</p>
   <form v-if="reviewing===entry.id" class="technique-review" @submit.prevent="review(entry)">
    <label>已生成视频<select v-model="video" :disabled="locked" aria-label="技能反馈视频"><option value="" disabled>选择本任务的真实视频产物</option><option v-for="v in data.videos" :key="v.runId" :value="v.runId">{{v.title}} · {{v.runId.slice(0,8)}}</option></select></label>
    <video v-if="currentVideo" :src="mediaUrl(currentVideo.assetId)" controls preload="metadata" aria-label="成片对照预览"/>
    <label>对照结论<select v-model="verdict" :disabled="locked"><option value="fail">仍需改进</option><option value="pass">本次样片达到要求</option></select></label>
    <label>具体意见<textarea v-model="note" :disabled="locked" minlength="8" maxlength="1000" rows="3" placeholder="对照结构、构图、动作、连贯性、清晰度和声音，写明做得好或仍需改进的地方。"/></label>
    <p>只接受存在该技能前序调用记录的真实视频。一次好评不会代表所有题材均已通过。</p><div><button type="button" :disabled="locked" @click="resetReview">取消</button><button class="primary" :disabled="locked||!currentVideo||note.trim().length<8||note.length>1000">保存反馈</button></div>
   </form>
  </article>
  <details v-if="data?.history.length" class="techniques-history">
   <summary>本任务的实际调用记录</summary>
   <article v-for="run in data.history" :key="run.id">
    <p>{{run.id}} · {{phaseName(run.status)}}</p>
    <p>{{run.entries.map(e=>e.name+'（第 '+e.revision+' 版）').join('、')}}</p>
    <template v-if="run.modelCalls?.length">
     <p v-for="(call,index) in run.modelCalls" :key="index">
      {{data.stages[call.referenceTechniques.stage]}} · {{call.returnedModel||call.model}} · {{modelPhaseName(call.phase)}}
     </p>
    </template>
    <p v-else>{{run.applications.length?'历史记录有 '+run.applications.length+' 次技巧调用，缺少逐次回包凭据':'已匹配，尚无调用凭据'}}</p>
   </article>
  </details>
 </section>
</template>
<style scoped>
.reference-techniques{display:grid;gap:16px;min-width:0}.techniques-heading,.technique-card>header,.techniques-toolbar{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap}.reference-techniques h3,.reference-techniques h4{margin:0;font-size:14px}.reference-techniques p{margin:6px 0 0;line-height:1.7;overflow-wrap:anywhere}.reference-techniques button{min-height:34px}.techniques-heading p,.technique-card header p,.technique-stages,.technique-review p{font-size:12px;color:var(--muted,#acb6cc)}.techniques-toolbar{align-items:center}.techniques-toolbar label{display:flex;align-items:center;gap:8px}.techniques-notice,.techniques-match{padding:12px 14px;border:1px solid var(--border,#3d4659);border-radius:8px;font-size:12px}.technique-card{padding:16px;border:1px solid var(--border,#3d4659);border-radius:10px;min-width:0}.technique-card header>div{flex:1;min-width:200px}.technique-card ol,.technique-card ul{padding-left:22px;line-height:1.8;font-size:13px;overflow-wrap:anywhere}.reference-techniques details{font-size:12px;line-height:1.7;overflow-wrap:anywhere}.reference-techniques summary{cursor:pointer;padding:8px 0}.technique-review-button{margin-top:12px}.technique-review{margin-top:14px;padding-top:14px;border-top:1px solid var(--border,#3d4659);display:grid;gap:12px}.technique-review label{display:grid;gap:7px;font-size:13px}.technique-review select,.technique-review textarea{width:100%;min-width:0;box-sizing:border-box}.technique-review>div{display:flex;justify-content:flex-end;gap:10px}.technique-review video{max-width:100%;max-height:300px;background:#10131c;border-radius:8px}.techniques-history article{padding:10px 0;border-bottom:1px solid var(--border,#3d4659)}.techniques-empty{padding:24px;border:1px dashed var(--border,#3d4659);color:var(--muted,#acb6cc);text-align:center}.techniques-error{color:#ffb4b4}.reference-techniques :focus-visible{outline:2px solid var(--primary,#95b3ff);outline-offset:3px}
</style>
