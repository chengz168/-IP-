<script setup>
import {computed,inject,ref} from 'vue';
import {configuredStepModels,stepModelHistory,modelStepNames} from '../workflow-models.mjs';
const props=defineProps({step:{type:Number,default:null}});
const {state,draft,navigate}=inject('studio');
const expanded=ref(false);
const stages=computed(()=>(props.step===null?modelStepNames.map((_,i)=>i):[props.step]).filter(step=>Number.isInteger(step)&&step>=0&&step<modelStepNames.length).map(step=>({step,name:modelStepNames[step],rows:configuredStepModels(state.value,draft.value,step),history:stepModelHistory(state.value,draft.value,step)})));
</script>
<template>
 <section class="workflow-models" aria-label="步骤模型与调用记录">
  <header><div><h3>{{step===null?'创作流程使用的模型':'本步骤使用的模型'}}</h3><p>当前配置用于新任务；实际请求以本任务调用记录为准。</p></div><div class="workflow-model-actions"><button v-if="step===null" type="button" class="text-button" :aria-expanded="expanded" @click="expanded=!expanded">{{expanded?'收起全部步骤':'查看全部步骤'}}</button><button type="button" class="text-button" @click="navigate('settings')">模型设置</button></div></header>
  <section v-for="stage in stages" v-show="step!==null||expanded" :key="stage.step" class="workflow-model-stage">
   <h4 v-if="step===null">{{stage.step+1}}. {{stage.name}}</h4>
   <dl><div v-for="item in stage.rows" :key="item.purpose" class="workflow-model-row"><dt>{{item.purpose}}</dt><dd><strong>{{item.model}}</strong><span>{{item.source}}</span><small v-if="item.note">{{item.note}}</small></dd></div></dl>
   <details :key="draft.id+'-'+stage.step" class="workflow-model-history"><summary>本任务调用记录<span>{{stage.history.length?'最近 '+stage.history.length+' 条':'暂无记录'}}</span></summary><p v-if="!stage.history.length">本步骤尚无执行记录，当前配置不代表已调用。</p><ol v-else><li v-for="run in stage.history" :key="run.id"><div class="workflow-model-run"><b>{{run.status}}</b><span>{{run.type}}</span><time>{{run.createdAt?new Date(run.createdAt).toLocaleString('zh-CN'):''}}</time></div><p v-for="(item,i) in run.items" :key="i"><strong>{{item.model}}</strong> · {{item.protocol}}<small>{{item.evidence}}{{item.returnedModel?" · 服务返回模型："+item.returnedModel:""}}</small></p><p v-if="!run.items.length&&run.submitted"><strong>{{run.submitted.model}}</strong> · {{run.submitted.protocol}}<small>{{run.submitted.evidence}}</small></p><p v-else-if="!run.items.length">该记录未提供模型调用凭据，无法确认；本地规则或媒体处理可能无需模型。</p></li></ol><p>记录仅说明请求或产物中的模型信息，不代表内容质量已通过。历史记录不会随当前配置更改。</p></details>
  </section>
 </section>
</template>
<style scoped>
.workflow-models{border:1px solid var(--border,#354055);border-radius:10px;background:var(--panel,#202638);padding:14px 16px;margin:0 0 16px;min-width:0}
.workflow-model-actions{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px}
.workflow-models header{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap}.workflow-models header>div{min-width:0;overflow-wrap:anywhere}.workflow-models h3,.workflow-models h4{font-size:14px;margin:0}.workflow-models header p,.workflow-model-history p{font-size:12px;line-height:1.6;color:var(--muted,#b9c6df);margin:5px 0 0}.workflow-models header button{flex:none;min-height:32px}.workflow-model-stage+section{border-top:1px solid var(--border,#354055);margin-top:14px;padding-top:14px}.workflow-model-stage h4{margin-bottom:8px}
.workflow-models dl{margin:10px 0}.workflow-model-row{display:grid;grid-template-columns:minmax(115px,150px) minmax(0,1fr);gap:12px;padding:6px 0;font-size:13px;line-height:1.6}.workflow-model-row dt{color:var(--muted,#b9c6df)}.workflow-model-row dd{margin:0;min-width:0;overflow-wrap:anywhere}.workflow-model-row strong{font-weight:500}.workflow-model-row dd>span{display:inline-block;font-size:12px;color:var(--muted,#b9c6df);margin-left:12px}.workflow-model-row small{display:block;font-size:12px;color:var(--muted,#b9c6df)}
.workflow-model-history{border-top:1px solid var(--border,#354055);padding-top:8px}.workflow-model-history summary{cursor:pointer;font-size:12px;line-height:1.6;min-height:28px;padding:4px 0}.workflow-model-history summary span{margin-left:10px;color:var(--muted,#b9c6df)}.workflow-model-history ol{list-style:none;padding:0;margin:4px 0;max-height:300px;overflow:auto;scrollbar-gutter:stable}.workflow-model-history li{padding:10px 0;border-bottom:1px solid var(--border,#354055)}.workflow-model-history li p{overflow-wrap:anywhere}.workflow-model-history small{display:block}.workflow-model-run{display:flex;flex-wrap:wrap;gap:4px 12px;font-size:12px}.workflow-model-run time{color:var(--muted,#b9c6df)}.workflow-model-history strong{font-weight:500;color:var(--text,#e8eefc)}.workflow-model-history summary:focus-visible{outline:2px solid var(--primary,#8aaeff);outline-offset:3px}
@media(max-width:1150px){.workflow-model-row{grid-template-columns:110px minmax(0,1fr);gap:8px}.workflow-model-row dd>span{display:block;margin-left:0}}
</style>
