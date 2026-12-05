<script setup>
import {computed} from 'vue';

const props=defineProps({generation:Object,legacy:Object});
const h3=computed(()=>props.legacy||(props.generation?.protocol==='comfy-h3'?props.generation:null));
const evidence=computed(()=>h3.value?.qualityEvidence);
const inspected=computed(()=>Number.isInteger(evidence.value?.analyzedFrames)&&evidence.value.analyzedFrames>0);
const warnings=computed(()=>Array.isArray(evidence.value?.warnings)?evidence.value.warnings:[]);
const summary=computed(()=>{
  if(!evidence.value)return '画面预审 · 暂无记录';
  if(!inspected.value)return '画面预审 · 检查未完成';
  return warnings.value.length?'画面预审 · 有画面风险':'画面预审 · 待人工复核';
});
</script>

<template>
  <details v-if="h3" class="video-quality-check">
    <summary>{{ summary }}</summary>
    <p v-if="inspected">已检查 {{ evidence.analyzedFrames }} 帧，请确认画面、动作和连续性。</p>
    <p v-else>请播放候选视频，核对清晰度、黑边和关键动作。</p>
    <ul v-if="warnings.length">
      <li v-for="(warning,index) in warnings" :key="index">{{ warning }}</li>
    </ul>
  </details>
</template>

<style scoped>
.video-quality-check {
  min-width: 0;
  margin: 8px 0;
  color: var(--text-secondary, #b0b7ca);
  font-size: var(--app-font-size-caption, 12px);
  overflow-wrap: anywhere;
}
.video-quality-check summary { cursor: pointer; }
.video-quality-check p { margin: 8px 0 0; }
.video-quality-check ul { margin: 6px 0 0; padding-inline-start: 18px; }
</style>
