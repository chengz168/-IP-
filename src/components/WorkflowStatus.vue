<script setup>
import {inject,computed} from 'vue';
import {workflowReviewResumeReady,referencePauses} from '../../server/workflow-view.mjs';
const {currentWorkflow:job,workflowLocked,stopWorkflow,navigate,startWorkflow,draft,state}=inject('studio');
const labels={queued:'排队中',running:'处理中',stopping:'正在停止',cancelled:'已取消',failed:'失败',unknown:'远程结果待确认',interrupted:'已中断',awaiting_story_review:'已准备，待审核',awaiting_publish:'成片就绪，待发布'};
const view=computed(()=>job.value?.view||job.value);
const retry=computed(()=>view.value&&['failed','cancelled','interrupted','stale'].includes(view.value.status));
const reviewPaused=computed(()=>view.value?.status==='awaiting_story_review');
const canResume=computed(()=>reviewPaused.value&&workflowReviewResumeReady(draft.value,{available:(id,type)=>state.value?.assets?.some(asset=>asset.id===id&&asset.type===type&&asset.size>0)||false}));
const referencePaused=computed(()=>Object.hasOwn(referencePauses,view.value?.status));
const statusText=computed(()=>{const label=view.value?.label||labels[view.value?.status]||view.value?.status||'';return referencePaused.value||['awaiting_story_review','awaiting_publish','stale'].includes(view.value?.status)||!job.value?.phase?label:label+' · '+job.value.phase;});
async function continueAfterReview(){await startWorkflow(job.value.mode,draft.value.id);}
async function openCreation(){draft.value.step=3;await navigate('workflow');}
async function openPending(){
 const status=view.value.status;
 draft.value.step=status==='awaiting_copy_review'?1:0;
 if(status==='awaiting_product_input')draft.value.tab='product';
 if(status==='awaiting_reference_facts')draft.value.tab='ref-analysis';
 await navigate('workflow');
}
async function retryWorkflow(){
 if(job.value.reference)await startWorkflow(job.value.mode,draft.value.id,{resumeId:job.value.id});
 else await startWorkflow(job.value.mode,draft.value.id);
}
</script>
<template>
 <div v-if="job" class="workflow-job-status" :class="view.status" role="status" aria-label="自动流程状态">
  <div>
   <strong>{{statusText}}</strong>
   <small v-if="view.message&&(referencePaused||view.current===false||['awaiting_story_review','awaiting_publish'].includes(view.status))">{{view.message}}</small>
   <small v-else-if="job.error">{{job.error}}</small>
   <small v-else>{{job.reference?'参考创作':'成片准备'}} {{job.progress}}%</small>
  </div>
  <button v-if="workflowLocked" :disabled="job.status==='stopping'" @click="stopWorkflow">{{job.status==='stopping'?'正在停止…':'停止流程'}}</button>
  <template v-else-if="referencePaused">
   <button @click="openPending">{{view.status==='awaiting_copy_review'?'前往第二步确认文案':view.status==='awaiting_product_input'?'前往商品资料':'前往画面核对'}}</button>
   <button v-if="view.status==='awaiting_reference_facts'" @click="retryWorkflow">继续生成脚本</button>
   <button v-if="view.status!=='awaiting_copy_review'" @click="stopWorkflow">退出自动创作</button>
  </template>
  <button v-else-if="reviewPaused&&canResume" @click="continueAfterReview">继续后续剪辑</button>
  <button v-else-if="reviewPaused" @click="openCreation">前往第四步完成分镜与成片</button>
  <button v-else-if="retry" @click="retryWorkflow">重新处理</button>
  <button @click="navigate('tasks')">查看任务</button>
 </div>
</template>
