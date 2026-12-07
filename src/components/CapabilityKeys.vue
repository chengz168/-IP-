<script setup>
import {computed} from 'vue';
const props=defineProps({drafts:{type:Object,required:true},configured:{type:Object,default:()=>({})},globalConfigured:Boolean,encrypted:Boolean,embedded:Boolean,scopes:{type:Array,default:()=>[]},modelHints:{type:Object,default:()=>({})},direct:Boolean,local:Boolean});
const capabilities=[['text','文本模型'],['vision','素材视觉标记'],['tts','语音合成'],['asr','语音识别'],['image','非口播图片'],['video','非口播视频'],['avatar','数字人口型'],['clone','声音克隆'],['extract','分享链接提取'],['brain','主页文案采集'],['textCopy','文案生成'],['textReview','审核优化'],['textReasoning','结构推理']];
const roleScopes=new Set(['textCopy','textReview','textReasoning']);
// 展示实际需要填写的模型提示；上层有动态模型配置时优先使用上层传入的值。
const defaultModelHints={
 text:'当前默认文本模型',
 textCopy:'火山方舟（豆包）文案模型',
 textReview:'Claude 审核模型',
 textReasoning:'Claude / 当前推理模型'
};
const visibleCapabilities=computed(()=>capabilities.filter(([scope])=>props.scopes.length?props.scopes.includes(scope):!roleScopes.has(scope)));
function keyStatus(scope){
 if(isLocalModel(scope))return '本地模型无需云端密钥';
 if(props.configured[scope])return props.encrypted?'已配置独立密钥 · 系统加密保存':'已配置独立密钥';
 if(roleScopes.has(scope))return '未配置独立密钥';
 return props.globalConfigured?'沿用全局密钥':'尚未配置密钥';
}
function modelHint(scope){
 const hint=props.modelHints?.[scope];
 return typeof hint==='string'&&hint.trim()?hint.trim():defaultModelHints[scope]||'按当前模型设置';
}
function isLocalModel(scope){
 return modelHint(scope).includes('无需云端密钥');
}
// 把“对应哪个模型”直接转换成可执行的填写说明，避免用户只看到泛化的“API Key”。
function modelKeyInstruction(scope){
 const hint=modelHint(scope);
 if(hint.includes('无需云端密钥'))return hint;
 if(roleScopes.has(scope))return `请填写：${hint} 的 API Key（仅用于${capabilities.find(([id])=>id===scope)?.[1]||'本角色'}）`;
 if(hint.startsWith('未配置')||hint==='按当前模型设置'){
  return '请先在上方模型卡片选择具体云端模型，再填写该服务商提供的 API Key';
 }
 return `请填写：${hint} 的 API Key；未设置独立密钥时会使用全局密钥`;
}
// 角色区域直接展示输入框；填写内容时自动切换为“设置独立密钥”，减少用户漏选操作。
function updateDirectValue(scope){
 const draft=props.drafts[scope];
 if(draft.value.trim())draft.action='set';
 else if(draft.action==='set'&&props.configured[scope])draft.action='keep';
 clearError(scope);
}
function clearError(scope){props.drafts[scope].error='';}
</script>

<template>
<div :class="['capability-key-settings',{'settings-form-section':!embedded,'capability-key-embedded':embedded}]"><template v-if="!embedded"><h3>各能力独立密钥</h3><p class="hint">未配置独立密钥的云端能力沿用全局密钥；本机引擎和本地模型不使用这些密钥。已保存密钥不会回显。</p></template>
 <div v-for="[scope,label] in visibleCapabilities" :key="scope" class="capability-key-row" :data-key-scope="scope">
  <div class="capability-key-heading"><div class="capability-key-label"><label :for="'key-action-'+scope">{{label}}密钥</label><span class="capability-key-model-hint">对应：{{modelHint(scope)}}</span><span class="capability-key-model-instruction">{{modelKeyInstruction(scope)}}</span></div><span class="hint">{{keyStatus(scope)}}</span></div>
  <div v-if="isLocalModel(scope)" class="capability-key-local-state" role="status">当前选中的模型在本机运行，无需填写云端 API Key；切换到云端模型后，这里会显示对应服务商和模型的密钥操作。</div>
  <div v-else-if="props.direct" class="capability-key-direct">
   <p v-if="props.local" class="capability-key-local-hint">本地模型无需云端密钥，保存后将直接调用本机服务。</p>
   <template v-else>
    <input v-model="drafts[scope].value" type="password" autocomplete="new-password" :aria-label="label+'独立密钥'" :aria-invalid="!!drafts[scope].error" :aria-describedby="'key-hint-'+scope" :placeholder="props.configured[scope]?'已配置，输入新密钥可更新':'输入此角色对应服务的 API Key'" @input="updateDirectValue(scope)"/>
    <select :id="'key-action-'+scope" v-model="drafts[scope].action" :aria-label="label+'密钥操作'" @change="clearError(scope)"><option value="keep">保持不变</option><option value="set">设置独立密钥</option><option value="clear">清除独立密钥</option></select>
   </template>
   <p v-if="!local" class="hint capability-key-direct-hint">{{drafts[scope].action==='clear'?'保存后清除该角色密钥。':drafts[scope].action==='set'?'填写后保存，密钥会按桌面环境加密保存。':'留空表示保持已保存密钥不变。'}}</p>
  </div>
  <div v-else class="two-fields"><select :id="'key-action-'+scope" v-model="drafts[scope].action" :aria-label="label+'密钥操作'" @change="clearError(scope)"><option value="keep">保持不变</option><option value="set">设置独立密钥</option><option value="clear">{{roleScopes.has(scope)?'清除独立密钥':'清除并沿用全局'}}</option></select><input v-if="drafts[scope].action==='set'" v-model="drafts[scope].value" type="password" autocomplete="new-password" :aria-label="label+'独立密钥'" :aria-invalid="!!drafts[scope].error" :aria-describedby="'key-hint-'+scope" placeholder="输入此能力的服务密钥" @input="clearError(scope)"/><p v-else class="hint">{{drafts[scope].action==='clear'?(roleScopes.has(scope)?'保存后清除该角色密钥。':'保存后清除该能力密钥，沿用全局配置。'):'已保存的内容保持不变。'}}</p></div>
  <p :id="'key-hint-'+scope" class="hint" role="status">{{drafts[scope].error||''}}</p>
 </div>
</div>
</template>

<style scoped>
.capability-key-row{padding:12px 0;border-top:1px solid var(--border,#393246)}
.capability-key-heading{display:flex;align-items:center;justify-content:space-between;gap:16px;margin-bottom:8px}
.capability-key-label{display:flex;flex-direction:column;gap:3px;min-width:0}
.capability-key-heading label{font-weight:600}
.capability-key-model-hint{color:var(--text-muted,#b8aebd);font-size:12px;line-height:1.4;overflow-wrap:anywhere}
.capability-key-model-instruction{color:var(--text,#f2edf4);font-size:12px;line-height:1.5;overflow-wrap:anywhere}
.capability-key-heading .hint{margin:0;text-align:right}
.capability-key-row .two-fields{align-items:center}
.capability-key-direct{display:grid;grid-template-columns:minmax(0,1fr) minmax(150px,.38fr);gap:8px;align-items:start}
.capability-key-direct input,.capability-key-direct select{min-width:0;width:100%}
.capability-key-direct-hint,.capability-key-local-hint{grid-column:1/-1;margin:0;line-height:1.5}
.capability-key-local-hint{color:var(--text-muted,#b8aebd)}
.capability-key-local-state{padding:9px 11px;border:1px solid color-mix(in srgb,var(--primary,#d48ab6) 30%,var(--border,#393246));border-radius:6px;background:color-mix(in srgb,var(--primary,#d48ab6) 7%,transparent);color:var(--text-muted,#b8aebd);font-size:12px;line-height:1.6;overflow-wrap:anywhere}
.capability-key-row p:empty{display:none}
.capability-key-embedded .capability-key-row{padding:0;border:0}
.capability-key-heading{flex-wrap:wrap;min-width:0}
.capability-key-heading>*{min-width:0;overflow-wrap:anywhere}
.capability-key-row .two-fields>*{min-width:0;max-width:100%}
@media(max-width:720px){.capability-key-direct{grid-template-columns:minmax(0,1fr)}}
</style>
