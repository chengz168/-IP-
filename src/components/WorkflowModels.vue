<script setup>
import {computed,inject,ref} from 'vue';
import {configuredStepModels,stepModelHistory,modelStepNames} from '../workflow-models.mjs';
import {promptExpertHistory} from '../prompt-expert-ui.mjs';
import PromptExpertPanel from './PromptExpertPanel.vue';
import {call} from '../api';
const props=defineProps({step:{type:Number,default:null}});
const {state,draft,navigate,notify,refresh}=inject('studio');
const expanded=ref(false),decisionBusy=ref('');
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
 if(step===3){const source=story.sourceText||value?.finalText||product.finalText;return {label:source?'当前确认稿、分镜和资产引用':'尚未建立故事或商品分镜',ready:Boolean(source&&((story.episodes||[]).length||product.scriptRunId))};}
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
const protocolNames={ollama:'Ollama',compatible:'兼容文本服务',comfy:'ComfyUI',comfyui:'ComfyUI','comfy-h3':'ComfyUI · H3','comfy-wan22':'ComfyUI · Wan 2.2','musetalk-local':'本地 MuseTalk','indextts-local':'本地 IndexTTS','voicestudio-local':'本机 VoiceStudio','local-whisper':'本地 Whisper',windows:'Windows 系统语音',local:'本地处理',http:'HTTP 服务',https:'HTTPS 服务'};
function protocolLabel(value){if(!value)return '协议待确认';return protocolNames[String(value).toLowerCase()]||'兼容服务（'+value+'）';}
function versionLabel(item){return item?.version?`版本 ${item.version}`:'版本待返回';}
function modelRoleLabel(role){return {copy:'文案生成',review:'审核优化',reasoning:'结构推理'}[role]||'';}
async function promptExpertDecision({action,record}={}){
 if(!record?.runId||!record?.id||decisionBusy.value)return;
 decisionBusy.value=record.id;
 const labels={accept:'采用建议',reject:'拒绝建议',regenerate:'重新生成'};
 const label=labels[action]||'更新提示词专家意见';
 try{
  const result=await call('promptExpertDecision',{id:draft.value.id,runId:record.runId,reviewId:record.id,action});
  await refresh?.();
  notify?.(result?.message||`提示词专家已记录“${label}”，请按工作流返回结果继续。`,'success');
 }catch(error){
  // IPC 尚未提供时明确告知，不把按钮点击当成已保存。
  notify?.(`提示词专家“${label}”暂未接入：${error.message||'服务不可用'}；未改变已保存生成结果。`,'error');
 }finally{decisionBusy.value='';}
}
</script>
<template>
 <section class="workflow-models" aria-label="步骤模型与调用记录">
  <header><div><h3>{{step===null?'创作流程使用的模型':'本步骤使用的模型'}}</h3><p>当前配置用于新任务；实际请求以本任务调用记录为准。</p></div><div class="workflow-model-actions"><button v-if="step===null" type="button" class="text-button" :aria-expanded="expanded" @click="expanded=!expanded">{{expanded?'收起全部步骤':'查看全部步骤'}}</button><button type="button" class="text-button" @click="navigate('settings')">模型设置</button></div></header>
  <section v-for="stage in stages" v-show="step!==null||expanded" :key="stage.step" class="workflow-model-stage">
   <h4 v-if="step===null">{{stage.step+1}}. {{stage.name}}</h4>
   <dl><div v-for="item in stage.rows" :key="item.purpose" class="workflow-model-row"><dt>{{item.purpose}}</dt><dd><strong>{{item.model}}</strong><span>{{item.source}}</span><small>协议：{{protocolLabel(item.protocol)}} · {{versionLabel(item)}}</small><small v-if="item.note">{{item.note}}</small></dd></div></dl>
   <details :key="draft.id+'-'+stage.step" class="workflow-model-history"><summary>本任务调用记录<span>{{stage.history.length?'最近 '+stage.history.length+' 条':'暂无记录'}}</span></summary><p v-if="!stage.history.length">本步骤尚无执行记录，当前配置不代表已调用。</p><ol v-else><li v-for="run in stage.history" :key="run.id"><div class="workflow-model-run"><b>{{run.status}}</b><span>{{run.type}}</span><time>{{run.createdAt?new Date(run.createdAt).toLocaleString('zh-CN'):''}}</time></div><p v-for="(item,i) in run.items" :key="i"><span v-if="modelRoleLabel(item.role)" class="workflow-model-role">{{modelRoleLabel(item.role)}} · </span><strong>{{item.model}}</strong> · {{protocolLabel(item.protocol)}}<small>{{item.evidence}}{{item.returnedModel?" · 服务返回模型："+item.returnedModel:""}}{{item.version?" · 版本 "+item.version:" · 版本待返回"}}</small></p><p v-if="run.error" class="workflow-model-error">失败原因：{{run.error}}</p><p v-if="!run.items.length&&run.submitted"><strong>{{run.submitted.model}}</strong> · {{protocolLabel(run.submitted.protocol)}}<small>{{run.submitted.evidence}} · {{versionLabel(run.submitted)}}</small></p><p v-else-if="!run.items.length">该记录未提供模型调用凭据，无法确认；本地规则或媒体处理可能无需模型。</p></li></ol><p>记录仅说明请求或产物中的模型信息，不代表内容质量已通过。历史记录不会随当前配置更改。</p></details>
   <PromptExpertPanel :records="stage.expert" :stage="stage.step" :preflight="stage.preflight" :decision-busy="decisionBusy" @decision="promptExpertDecision"/>
  </section>
 </section>
</template>
<style scoped>
.workflow-models{border:1px solid var(--border,#354055);border-radius:10px;background:var(--panel,#202638);padding:14px 16px;margin:0 0 16px;min-width:0}
.workflow-model-actions{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px}
.workflow-models header{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap}.workflow-models header>div{min-width:0;overflow-wrap:anywhere}.workflow-models h3,.workflow-models h4{font-size:14px;margin:0}.workflow-models header p,.workflow-model-history p{font-size:12px;line-height:1.6;color:var(--muted,#b9c6df);margin:5px 0 0}.workflow-models header button{flex:none;min-height:32px}.workflow-model-stage+section{border-top:1px solid var(--border,#354055);margin-top:14px;padding-top:14px}.workflow-model-stage h4{margin-bottom:8px}
.workflow-models dl{margin:10px 0}.workflow-model-row{display:grid;grid-template-columns:minmax(115px,150px) minmax(0,1fr);gap:12px;padding:6px 0;font-size:13px;line-height:1.6}.workflow-model-row dt{color:var(--muted,#b9c6df)}.workflow-model-row dd{margin:0;min-width:0;overflow-wrap:anywhere}.workflow-model-row strong{font-weight:500}.workflow-model-row dd>span{display:inline-block;font-size:12px;color:var(--muted,#b9c6df);margin-left:12px}.workflow-model-row small{display:block;font-size:12px;color:var(--muted,#b9c6df)}
.workflow-model-history{border-top:1px solid var(--border,#354055);padding-top:8px}.workflow-model-history summary{cursor:pointer;font-size:12px;line-height:1.6;min-height:28px;padding:4px 0}.workflow-model-history summary span{margin-left:10px;color:var(--muted,#b9c6df)}.workflow-model-history ol{list-style:none;padding:0;margin:4px 0;max-height:300px;overflow:auto;scrollbar-gutter:stable}.workflow-model-history li{padding:10px 0;border-bottom:1px solid var(--border,#354055)}.workflow-model-history li p{overflow-wrap:anywhere}.workflow-model-history small{display:block}.workflow-model-error{color:#ffc2b8!important}.workflow-model-run{display:flex;flex-wrap:wrap;gap:4px 12px;font-size:12px}.workflow-model-run time{color:var(--muted,#b9c6df)}.workflow-model-history strong{font-weight:500;color:var(--text,#e8eefc)}.workflow-model-history summary:focus-visible{outline:2px solid var(--primary,#8aaeff);outline-offset:3px}
@media(max-width:1150px){.workflow-model-row{grid-template-columns:110px minmax(0,1fr);gap:8px}.workflow-model-row dd>span{display:block;margin-left:0}}
</style>
