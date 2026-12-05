<script setup>
import {computed,inject,ref,watch} from 'vue';
import {configuredStepModels,currentCopyStructureReview,stepModelHistory,modelStepNames} from '../workflow-models.mjs';
import {promptExpertHistory} from '../prompt-expert-ui.mjs';
import PromptExpertPanel from './PromptExpertPanel.vue';
import {call} from '../api';
const props=defineProps({step:{type:Number,default:null}});
const {state,draft,navigate,notify,refresh}=inject('studio');
const collapsed=ref(true),decisionBusy=ref('');
const detailsRef=ref(null);
const recentHistoryCount=12;
const showFullHistory=ref({});
watch(()=>draft.value?.id,()=>{showFullHistory.value={};});
const preflightContracts={
  0:{stageLabel:'学习对标 / 来源解析',requirements:['登记来源事实和证据依据','识别内容类型与创作路线'],negative:['不得把推测写成原文事实','不得伪造无音轨视频台词']},
  1:{stageLabel:'改写文案',requirements:['保留已核对事实','按指定字数和输出格式改写'],negative:['不得新增未经确认的参数','不得覆盖系统提示词规则']},
  2:{stageLabel:'声音生成',requirements:['按中文语义分句','安排自然停顿与语义重音','匹配音色和情绪'],negative:['不得漏字或改变确认稿','不得把试听结果当成人工验收']},
  3:{stageLabel:'视频生成',requirements:['主体、构图、动作与连续性明确','按参考图/资产绑定生成','记录实际模型与输出媒体检查'],negative:['字幕','水印','重影','主体漂移','无依据新增人物或商品能力']},
  4:{stageLabel:'网感剪辑',requirements:['确认视频源和字幕来源','保持镜头顺序与音画同步','记录剪辑参数'],negative:['不得覆盖原始素材','不得把渲染成功当成内容质量通过']},
  5:{stageLabel:'标题封面',requirements:['标题位于安全区','主体清晰可见','核对平台展示字段'],negative:['不得生成误导性标题','不得遮挡主体或添加未经确认的事实']},
  6:{stageLabel:'发布信息',requirements:['补齐平台标题、描述和封面','确认当前视频来源和版本'],negative:['不得自动上传平台','不得把未验收视频标成已发布']}
};
function modelReady(item){const value=String(item?.model||'').trim();return value&&!/尚未配置|未配置模型|模型未记录/u.test(value);}
function sourceFor(step,value){
 const story=value?.story||{},product=value?.product||{};
 if(step===0)return {label:value?.sourceUrl||product.url||value?.sourceText?'当前来源链接或原文案':'尚未填写来源',ready:Boolean(value?.sourceUrl||product.url||value?.sourceText)};
 if(step===1)return {label:value?.sourceText||'原始文案',ready:Boolean(value?.sourceText?.trim())};
 if(step===2)return {label:value?.confirmed&&value?.finalText?'已确认文案与声音配置':'需要确认文案和声音配置',ready:Boolean(value?.confirmed&&value?.finalText?.trim())};
 if(step===3){
  const source=story.sourceText||value?.finalText||product.finalText;
  const storyRoute=['story','product'].includes(value?.video?.mode);
  if(!storyRoute)return {label:source?'当前确认文案与人物/音频配置':'尚未确认文案',ready:Boolean(value?.confirmed&&source?.trim())};
  return {label:source?'当前确认稿、分镜和资产引用':'尚未建立故事或商品分镜',ready:Boolean(source&&((story.episodes||[]).length||product.scriptRunId))};
 }
 if(step===4)return {label:value?.edit?.sourceId||value?.video?.assetId?'已选择视频源':'尚未选择视频源',ready:Boolean(value?.edit?.sourceId||value?.video?.assetId)};
 if(step===5)return {label:value?.edit?.sourceId||value?.video?.assetId?'沿用当前视频源':'尚未选择视频源',ready:Boolean(value?.edit?.sourceId||value?.video?.assetId)};
 return {label:value?.video?.assetId||value?.edit?.resultId?'当前成片与发布资料':'尚未确认成片',ready:Boolean(value?.video?.assetId||value?.edit?.resultId)};
}
function buildPreflight(step,rows,value){
 const contract=preflightContracts[step]||preflightContracts[0],source=sourceFor(step,value),missingModels=rows.filter(item=>!modelReady(item)).map(item=>item.purpose+'未配置可追溯模型'),blocking=[...missingModels];
 if(!source.ready)blocking.push('输入来源未准备：'+source.label);
 return {stageLabel:contract.stageLabel,models:rows.map(item=>`${item.model||'模型未记录'}（${item.protocol||'协议未记录'}）`).join('；')||'模型未记录',source:source.label,sourceReady:source.ready,requirements:contract.requirements,negative:contract.negative,blocking,pending:['生成后登记真实输出哈希、媒体检查和人工复核']};
}
const stages=computed(()=>(props.step===null?modelStepNames.map((_,i)=>i):[props.step]).filter(step=>Number.isInteger(step)&&step>=0&&step<modelStepNames.length).map(step=>{const rows=configuredStepModels(state.value,draft.value,step);return {step,name:modelStepNames[step],rows,history:stepModelHistory(state.value,draft.value,step),expert:promptExpertHistory(state.value,draft.value,step),preflight:buildPreflight(step,rows,draft.value)}}));
const copyStructureReview=computed(()=>currentCopyStructureReview(state.value,draft.value));
const configuredModelCount=computed(()=>stages.value.reduce((total,stage)=>total+stage.rows.filter(modelReady).length,0));
const historyCount=computed(()=>stages.value.reduce((total,stage)=>total+stage.history.length,0));
const blockingCount=computed(()=>stages.value.reduce((total,stage)=>total+stage.preflight.blocking.length,0));
const modelSummary=computed(()=>props.step===null?'全部创作步骤':`当前步骤：${modelStepNames[props.step]||'未命名步骤'}`);
function toggleCollapsed(){
 collapsed.value=!collapsed.value;
 if(!collapsed.value)Promise.resolve().then(()=>detailsRef.value?.scrollTo({top:0,behavior:'auto'}));
}
const protocolNames={ollama:'Ollama',compatible:'兼容文本服务','openai-responses':'OpenAI Responses（Codex）',anthropic:'Claude 原生接口',comfy:'ComfyUI',comfyui:'ComfyUI','comfy-h3':'ComfyUI · H3','comfy-wan22':'ComfyUI · Wan 2.2','musetalk-local':'本地 MuseTalk','indextts-local':'本地 IndexTTS','voicestudio-local':'本机 VoiceStudio','local-whisper':'本地 Whisper',windows:'Windows 系统语音',local:'本地处理',http:'HTTP 服务',https:'HTTPS 服务'};
const audioStatusLabels={verified:'音频完整解码通过',failed:'音频检查未通过',cancelled:'音频检查已停止'};
const speechPreflightLabels={approved:'配音提示词预审通过',unavailable:'云端预审不可用，待补审'};
function protocolLabel(value){
 if(!value)return '协议待确认';
 if(value==='本地处理'||String(value).startsWith('local-ffmpeg'))return '本地处理';
 return protocolNames[String(value).toLowerCase()]||'兼容服务（'+value+'）';
}
function versionLabel(item){return item?.version?`版本 ${item.version}`:'版本待返回';}
function modelRoleLabel(role){return {copy:'文案生成',review:'审核优化',reasoning:'结构推理'}[role]||'';}
function callSourceLabel(source){return source==='local'?'本地':source==='remote'?'远程服务':'';}
async function promptExpertDecision({action,record}={}){
 if(!record?.runId||!record?.id||decisionBusy.value)return;
 decisionBusy.value=record.id;
 const labels={accept:'采用建议',reject:'拒绝建议'};
 const label=labels[action]||'更新提示词专家意见';
 try{
  try{
   await call('promptExpertDecision',{id:draft.value.id,runId:record.runId,reviewId:record.id,action});
  }catch(error){
   notify?.(`保存“${label}”失败。${error.message||'请稍后再试。'}`,'error');
   return;
  }
  try{
   await refresh?.();
   notify?.(`已保存“${label}”。`,'success');
  }catch{
   notify?.(`已保存“${label}”。请重新打开本步骤查看记录。`,'success');
  }
 }finally{decisionBusy.value='';}
}
</script>
<template>
 <section class="workflow-models" :class="{collapsed}" aria-label="步骤模型与调用记录">
  <header>
   <div class="workflow-model-heading">
    <div class="workflow-model-title-line"><h3>{{step===null?'创作流程使用的模型':'本步骤使用的模型'}}</h3><span class="workflow-model-badge">辅助信息</span></div>
    <p v-if="!collapsed">以下为当前已保存配置，设置页未保存的选择不会用于新请求。实际请求以本任务调用记录为准；历史记录和已有结果不会随设置改变。</p>
    <div v-else class="workflow-model-summary"><span>{{modelSummary}}</span><span>已配置 {{configuredModelCount}} 个模型</span><span>调用记录 {{historyCount}} 条</span><span :class="{warning:blockingCount}">{{blockingCount?'预检待处理 '+blockingCount+' 项':'结构预检可查看'}}</span></div>
   </div>
   <div class="workflow-model-actions">
    <button type="button" class="workflow-model-toggle" :aria-expanded="!collapsed" :aria-controls="`workflow-model-details-${step===null?'all':step}`" @click="toggleCollapsed"><span>{{collapsed?'展开模型与质量审查':'收起模型与质量审查'}}</span><span aria-hidden="true">{{collapsed?'＋':'－'}}</span></button>
    <button type="button" class="text-button" @click="navigate('settings')">模型设置</button>
   </div>
  </header>
  <div v-show="!collapsed" ref="detailsRef" tabindex="-1" :id="`workflow-model-details-${step===null?'all':step}`" class="workflow-model-details">
  <section v-for="stage in stages" :key="stage.step" class="workflow-model-stage">
   <h4 v-if="step===null">{{stage.step+1}}. {{stage.name}}</h4>
   <PromptExpertPanel :records="stage.expert" :stage="stage.step" :preflight="stage.preflight" :decision-busy="decisionBusy" @decision="promptExpertDecision"/>
   <details v-if="stage.step===1&&copyStructureReview" class="workflow-model-history copy-structure-review">
    <summary>当前文案结构评分<span>{{copyStructureReview.status==='recorded'?copyStructureReview.weightedScore+' / 100':'暂无可核实的分数'}}</span></summary>
    <p v-if="copyStructureReview.model">审核模型 {{copyStructureReview.model}}<template v-if="copyStructureReview.requestId"> · 回执 {{copyStructureReview.requestId}}</template></p>
    <p>评分依据为当前文案。画面和实际节奏需在成片阶段核对。</p>
    <p v-if="copyStructureReview.status==='unavailable'">本次回执没有可核对的完整分项和摘录。</p>
    <dl v-else aria-label="结构评分明细">
     <div v-for="item in copyStructureReview.scores" :key="item.label" class="workflow-model-row">
      <dt>{{item.label}}</dt><dd><strong>{{item.score}} / 4</strong><blockquote v-if="item.excerpt">{{item.excerpt}}</blockquote></dd>
     </div>
    </dl>
    <p v-if="copyStructureReview.beats.length"><b>{{copyStructureReview.referenceDuration?'参考节拍':'目标节拍'}}</b><template v-if="copyStructureReview.duration"> · {{copyStructureReview.duration}} 秒</template></p>
    <ul v-if="copyStructureReview.beats.length">
     <li v-for="beat in copyStructureReview.beats" :key="beat.name">{{beat.from}}–{{beat.to}} 秒 · {{beat.name}}</li>
    </ul>
   </details>
   <dl aria-label="当前已保存模型配置">
    <div v-for="item in stage.rows" :key="item.purpose" class="workflow-model-row">
     <dt>{{item.purpose}}</dt>
     <dd>
      <strong>{{item.model}}</strong><span>{{item.source}}</span>
      <small v-if="item.protocol!=='本地处理'">协议 {{protocolLabel(item.protocol)}} · {{item.version?'名称版本 '+item.version:'版本待返回'}}</small>
      <small v-if="item.endpoint">服务地址 {{item.endpoint}}</small>
      <small v-else-if="item.localDirectory">本地模型目录 {{item.localDirectory}}</small>
      <small v-if="item.note">{{item.note}}</small>
     </dd>
    </div>
   </dl>
   <details :key="draft.id+'-'+stage.step" class="workflow-model-history">
    <summary>本任务调用记录<span>{{stage.history.length?'共 '+stage.history.length+' 条':'暂无记录'}}</span></summary>
    <p v-if="!stage.history.length">本步骤尚无执行记录。</p>
    <button v-if="stage.history.length>recentHistoryCount" type="button" class="text-button"
     :aria-pressed="Boolean(showFullHistory[stage.step])"
     @click="showFullHistory[stage.step]=!showFullHistory[stage.step]">
     {{showFullHistory[stage.step]?'只看最近 '+recentHistoryCount+' 条':'查看更早的 '+(stage.history.length-recentHistoryCount)+' 条记录'}}
    </button>
    <ol v-if="stage.history.length">
     <li v-for="run in (showFullHistory[stage.step]?stage.history:stage.history.slice(0,recentHistoryCount))" :key="run.id">
      <div class="workflow-model-run">
       <b>{{run.status}}</b><span>{{run.type}}</span><time>{{run.createdAt?new Date(run.createdAt).toLocaleString('zh-CN'):''}}</time>
      </div>
      <p v-for="(item,i) in run.items" :key="i">
       <span v-if="modelRoleLabel(item.role)" class="workflow-model-role">{{modelRoleLabel(item.role)}} · </span>
       <span v-else-if="item.capability==='asr'" class="workflow-model-role">语音识别 · </span>
       <span v-else-if="item.capability==='speech'" class="workflow-model-role">配音 · </span>
       <strong>{{item.model}}</strong> · {{protocolLabel(item.protocol)}}<span v-if="callSourceLabel(item.source)"> · {{callSourceLabel(item.source)}}</span>
       <small>{{item.batchIndex?'第 '+item.batchIndex+' 张 · ':''}}{{item.evidence}}{{item.returnedModel?' · 服务返回模型 '+item.returnedModel:''}}{{item.requestId?' · 回执 '+item.requestId:''}} · {{versionLabel(item)}}</small>
       <small v-if="item.promptSource">
        <template v-if="item.promptSource.stage==='motion-translation'">镜头指令翻译 · </template>
        <template v-if="item.promptSource.stage==='image-translation'">图片指令翻译 · </template>
        <template v-if="item.promptSource.attempt">{{item.promptSource.attempt===2?'纠正提取 · ':'首次提取 · '}}</template>
        提示词编译版本 {{item.promptSource.compilerVersion}}<template v-if="item.promptSource.skills"> · {{item.promptSource.presetInput==='translation-source'?'翻译来源技能':'直接写入的技能'}} {{item.promptSource.skills.map(skill=>skill.id+(skill.version?'（'+skill.version+'）':'')).join('、')||'无'}}</template>
       </small>
       <small v-if="item.feedback?.length">创作反馈 {{item.feedback.map(entry=>entry.id+'（修订 '+entry.revision+'）').join('、')}}</small>
       <small v-if="item.techniques?.length">对标技巧 {{item.techniques.map(entry=>entry.id+'（修订 '+entry.revision+'）').join('、')}}</small>
       <small v-if="item.requestHash" :title="item.requestHash">请求摘要 {{item.requestHash.slice(0,12)}}…</small>
       <small v-if="item.speechPreflight" :title="item.speechPreflight.reviewId">{{speechPreflightLabels[item.speechPreflight.status]}} · 审核编号 {{item.speechPreflight.reviewId}}</small>
       <small v-if="item.audioStatus" :title="item.outputSha256">{{audioStatusLabels[item.audioStatus]}}</small>
      </p>
      <p v-if="run.error" class="workflow-model-error">失败原因 {{run.error}}</p>
      <p v-if="!run.items.length&&run.submitted">
       <strong>{{run.submitted.model}}</strong> · {{protocolLabel(run.submitted.protocol)}}
       <small>{{run.submitted.evidence}} · {{versionLabel(run.submitted)}}</small>
      </p>
      <p v-else-if="!run.items.length">该记录没有模型调用凭据。</p>
     </li>
    </ol>
   </details>
  </section>
  </div>
 </section>
</template>
<style scoped>
.workflow-models{border:1px solid var(--border,#354055);border-radius:10px;background:var(--panel,#202638);padding:12px 16px;margin:0;min-width:0}
.workflow-models.collapsed{padding-block:10px}
.workflow-model-heading{min-width:0;flex:1}.workflow-model-title-line{display:flex;align-items:center;gap:8px;min-width:0}.workflow-model-badge{display:inline-flex;align-items:center;min-height:21px;padding:2px 7px;border:1px solid var(--border,#354055);border-radius:999px;color:var(--muted,#b9c6df);font-size:var(--app-font-size-micro);white-space:nowrap}.workflow-model-summary{display:flex;flex-wrap:wrap;gap:4px 14px;margin-top:5px;color:var(--muted,#b9c6df);font-size:var(--app-font-size-micro);line-height:1.5}.workflow-model-summary span{overflow-wrap:anywhere}.workflow-model-summary .warning{color:var(--warning,#e7c886)}
.workflow-model-toggle{display:inline-flex;align-items:center;gap:6px;min-height:30px;padding:5px 9px;border:1px solid var(--border,#354055);border-radius:7px;background:transparent;color:var(--text,#e8eefc);font-size:var(--app-font-size-caption)}.workflow-model-toggle:hover{background:color-mix(in srgb,var(--primary,#8aaeff) 12%,transparent)}.workflow-model-toggle span:last-child{font-size:15px;line-height:1}
.workflow-model-details{margin-top:12px;max-height:min(68dvh,760px);overflow:auto;scrollbar-gutter:stable;overscroll-behavior:contain;padding-right:4px;min-height:0}.workflow-models.collapsed .workflow-model-details{display:none}
.workflow-model-actions{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px}
.workflow-models header{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap}.workflow-models header>div{min-width:0;overflow-wrap:anywhere}.workflow-models h3,.workflow-models h4{font-size:var(--app-font-size-secondary);margin:0}.workflow-models header p,.workflow-model-history p{font-size:var(--app-font-size-caption);line-height:1.6;color:var(--muted,#b9c6df);margin:5px 0 0}.workflow-models header button{flex:none;min-height:32px}.workflow-model-stage+section{border-top:1px solid var(--border,#354055);margin-top:14px;padding-top:14px}.workflow-model-stage h4{margin-bottom:8px}
.workflow-models dl{margin:10px 0}.workflow-model-row{display:grid;grid-template-columns:minmax(115px,150px) minmax(0,1fr);gap:12px;padding:6px 0;font-size:var(--app-font-size-caption);line-height:1.6}.workflow-model-row dt{color:var(--muted,#b9c6df)}.workflow-model-row dd{margin:0;min-width:0;overflow-wrap:anywhere}.workflow-model-row strong{font-weight:500}.workflow-model-row dd>span{display:inline-block;font-size:var(--app-font-size-micro);color:var(--muted,#b9c6df);margin-left:12px}.workflow-model-row small{display:block;font-size:var(--app-font-size-micro);color:var(--muted,#b9c6df)}
.workflow-model-history{border-top:1px solid var(--border,#354055);padding-top:8px}.workflow-model-history summary{cursor:pointer;font-size:var(--app-font-size-caption);line-height:1.6;min-height:28px;padding:4px 0}.workflow-model-history summary span{margin-left:10px;color:var(--muted,#b9c6df)}.workflow-model-history ol{list-style:none;padding:0;margin:4px 0;max-height:300px;overflow:auto;scrollbar-gutter:stable}.workflow-model-history li{padding:10px 0;border-bottom:1px solid var(--border,#354055)}.workflow-model-history li p{overflow-wrap:anywhere}.workflow-model-history small{display:block}.workflow-model-error{color:#ffc2b8!important}.workflow-model-run{display:flex;flex-wrap:wrap;gap:4px 12px;font-size:var(--app-font-size-caption)}.workflow-model-run time{color:var(--muted,#b9c6df)}.workflow-model-history strong{font-weight:500;color:var(--text,#e8eefc)}.workflow-model-history summary:focus-visible{outline:2px solid var(--primary,#8aaeff);outline-offset:3px}
.copy-structure-review{margin-top:8px}.copy-structure-review blockquote{margin:4px 0 0;white-space:pre-wrap;color:var(--muted,#b9c6df)}.copy-structure-review ul{margin:4px 0 10px;padding-left:20px}.copy-structure-review li{padding:3px 0;border:0;font-size:12px;line-height:1.6}
@media(max-width:1150px){.workflow-model-row{grid-template-columns:110px minmax(0,1fr);gap:8px}.workflow-model-row dd>span{display:block;margin-left:0}}
@media(max-width:600px){.workflow-model-details{max-height:62dvh;padding-right:2px}}
</style>
