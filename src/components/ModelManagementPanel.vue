<script setup>
import {computed,ref,watch,onBeforeUnmount} from 'vue';
import {call} from '../api';
import {keyChanges} from '../provider-key-drafts.mjs';
import {createDiscoveryController} from '../model-settings.mjs';
import {modelCenterGroups,modelCheckPayload,modelRuntimeSummary,modelCenterRoleState} from '../model-center.mjs';

const props=defineProps({
  provider:{type:Object,required:true},
  savedProvider:{type:Object,default:null},
  keyDrafts:{type:Object,default:()=>({})},
  keyRecovery:{type:String,default:''},
  dirty:Boolean,
  saving:Boolean,
  runs:{type:Array,default:()=>[]},
  workflowJobs:{type:Array,default:()=>[]},
  changeKey:Boolean,
  globalKey:{type:String,default:''},
  globalConfigured:Boolean,
  capabilityKeys:{type:Object,default:()=>({})},
  disabled:Boolean
});
const emit=defineEmits(['apply','catalog','source','enable-chain','edit-story','edit-global-key']);

const loading=ref(false);
const message=ref('');
const phase=ref('idle');
const catalog=ref({checkedAt:'',models:[]});
const roleNames={copy:'文案生成',review:'审核优化',reasoning:'结构推理'};

watch(()=>props.provider?.arkModelCatalog||{},value=>{
  catalog.value={checkedAt:String(value?.checkedAt||''),models:Array.isArray(value?.models)?value.models:[]};
},{deep:true,immediate:true});

const groups=computed(()=>modelCenterGroups(props.provider).map(group=>({...group,slots:group.slots.map(item=>item.role?{
  ...item,...modelCenterRoleState(props.provider,item.key,{savedProvider:props.savedProvider,capabilityKeys:props.capabilityKeys,keyDrafts:props.keyDrafts,keyRecovery:props.keyRecovery})
}:item)})));
const rows=computed(()=>groups.value.flatMap(group=>group.slots));
const configuredCount=computed(()=>rows.value.filter(item=>item.configured).length);
const runtime=computed(()=>modelRuntimeSummary(props.runs,props.workflowJobs));
const saveLabel=computed(()=>props.saving?'保存中…':props.dirty?'未保存':'已保存');
const checks=ref({});
const batchRunning=ref(false);
const testing=computed(()=>batchRunning.value||Object.values(checks.value).some(item=>item.phase==='checking'));
const locked=computed(()=>props.disabled||props.saving||loading.value);
const chainEnabled=computed(()=>props.provider.textRoles?.enabled===true);
const chainPending=computed(()=>!props.savedProvider||chainEnabled.value!==(props.savedProvider.textRoles?.enabled===true));
const chainLabel=computed(()=>'三阶段模型链：'+(chainEnabled.value?'已启用':'未启用')+(chainPending.value?'（待保存）':''));
function enableChain(){if(!locked.value&&!testing.value)emit('enable-chain');}
// 普通云端能力沿用现有能力密钥草稿；本地服务和非能力密钥的非口播模型不显示云端密钥输入。
const cloudKeyScopes=new Set(['text','vision','tts','asr','image','video','avatar','clone','extract','brain','textCopy','textReview','textReasoning']);
const roleKeyScopes=new Set(['textCopy','textReview','textReasoning']);
const globalKeyAnchor=computed(()=>{
  const candidates=rows.value.filter(item=>item.scope&&cloudKeyScopes.has(item.scope)&&!roleKeyScopes.has(item.scope)&&item.origin!=='本地'&&item.protocol!=='ollama');
  return candidates.find(item=>item.key==='default')?.key||candidates[0]?.key||'';
});
function requiresCloudKey(item){
 const scope=item?.keyScope||item?.scope;
 if(!scope||item.origin==='本地'||item.protocol==='ollama')return false;
 if(roleKeyScopes.has(scope))return Boolean(props.keyDrafts?.[scope]);
 return item.key===globalKeyAnchor.value;
}
function keyScope(item){return item?.keyScope||item?.scope||'';}
function keyDraft(scope){return props.keyDrafts?.[scope]||{action:'keep',value:'',error:''};}
function usesGlobalKey(item){return !roleKeyScopes.has(keyScope(item));}
function keyConfigured(item){
 if(usesGlobalKey(item))return Boolean(String(props.globalKey||'').trim())||props.globalConfigured;
 const draft=keyDraft(keyScope(item));
 if(draft.action==='set')return Boolean(String(draft.value||'').trim());
 if(draft.action==='clear')return false;
 return props.capabilityKeys?.[keyScope(item)]===true;
}
function keyInputPlaceholder(item){
 return keyConfigured(item)?'已配置，留空保持不变':usesGlobalKey(item)?'输入公共服务 API Key':'输入该模型对应服务的 API Key';
}
function keyInputValue(item){return usesGlobalKey(item)?String(props.globalKey||''):String(keyDraft(keyScope(item)).value||'');}
function endpointHost(endpoint){
  try{return new URL(String(endpoint||'')).hostname||'';}catch{return '';}
}
function keyTarget(item){
  const protocol=String(item?.protocol||'');
  const host=endpointHost(item?.endpoint);
  const model=String(item?.model||'').trim();
  let service;
  if(protocol==='anthropic')service='Claude';
  else if(protocol==='openai-responses')service='OpenAI Responses（Codex）';
  else if(host.includes('volces.com'))service='火山方舟（豆包）';
  else if(host)service=host;
  else service='当前云端服务';
  return `${service}${model?`：${model}`:''}`;
}
function keyInstruction(item){
 const target=keyTarget(item),scope=keyScope(item);
 const purpose=scope==='textCopy'?'生成初稿、改写和营销文案':
  scope==='textReview'?'审核文案和提示词':
  scope==='textReasoning'?'拆解、路由和制作规划':
  scope==='image'?'非口播图片生成':
  scope==='video'?'非口播视频生成':
  scope==='avatar'?'数字人口型生成':
  scope==='tts'?'语音合成':
  scope==='asr'?'语音识别':'当前模型能力';
 return usesGlobalKey(item)
  ? `公共回退密钥：填写 ${target} 的 API Key；用于未设置独立密钥的${purpose}。`
  : `独立密钥：填写 ${target} 的 API Key；仅用于${purpose}。`;
}
function updateKeyInput(scope,event){
 const item=rows.value.find(candidate=>keyScope(candidate)===scope&&requiresCloudKey(candidate));
 if(item&&usesGlobalKey(item)){emit('edit-global-key',{value:String(event?.target?.value||''),action:'set'});return;}
 const draft=props.keyDrafts?.[scope];if(!draft)return;
 draft.value=String(event?.target?.value||'');
 draft.action=draft.value.trim()?'set':draft.action==='set'?'keep':draft.action;
 draft.error='';
}
function globalKeyAction(){
  if(!props.changeKey)return 'keep';
  return String(props.globalKey||'').trim()?'set':'clear';
}
function updateKeyAction(scope,event){
 const item=rows.value.find(candidate=>keyScope(candidate)===scope&&requiresCloudKey(candidate));
 if(item&&usesGlobalKey(item)){
  const action=String(event?.target?.value||'keep');
  emit('edit-global-key',{value:action==='clear'?'':props.globalKey||'',action});
  return;
 }
 const draft=props.keyDrafts?.[scope];if(!draft)return;
 draft.action=String(event?.target?.value||'keep');
 draft.error='';
}
function keyStatusText(item){
 if(usesGlobalKey(item)){
  if(globalKeyAction()==='set')return '本次将更新公共服务密钥';
  if(globalKeyAction()==='clear')return '保存后清除公共服务密钥';
  return keyConfigured(item)?'已配置公共服务密钥 · 输入框不会回显':'尚未配置公共服务密钥';
 }
 const draft=keyDraft(keyScope(item));
 if(draft.action==='clear')return '保存后清除该能力密钥';
 if(draft.action==='set'&&String(draft.value||'').trim())return '本次将更新该能力密钥';
 return keyConfigured(item)?'已配置独立密钥 · 输入框不会回显':'尚未配置独立密钥';
}
// 折叠状态只属于当前页面展示，不写入模型配置，也不会影响保存和检查。
const openGroups=ref({text:true,vision:false,tts:false,asr:false,video:false});
const openArkCatalog=ref(false);
const openGroupCount=computed(()=>groups.value.filter(group=>openGroups.value[group.key]!==false).length);
function isGroupOpen(key){return openGroups.value[key]!==false;}
function toggleGroup(key){openGroups.value={...openGroups.value,[key]:!isGroupOpen(key)};}
function setAllGroups(open){openGroups.value=Object.fromEntries(groups.value.map(group=>[group.key,open]));}
function groupSummary(group){
  const total=group.slots.length,configured=group.slots.filter(item=>item.configured).length;
  return configured===total?`已配置 ${configured}/${total}`:configured?`部分配置 ${configured}/${total}`:`待配置 0/${total}`;
}
const controllers=new Map();
let revision=0,disposed=false;
const checkLabels={idle:'未测试',checking:'检查中…',available:'检查可用',unknown:'尚未确认',failed:'检查失败',unsupported:'未验证',unconfigured:'待配置'};
function switchSource(key,protocol){
  if(locked.value||testing.value)return;
  const slot=rows.value.find(item=>item.key===key);
  if(slot?.options.some(([id])=>id===protocol))emit('source',{key,protocol});
}
const storyEditableFields=new Set(['storyImageBaseUrl','storyImageModel','storyImageArchitecture','storyImageZUnet','storyImageZClip','storyImageZVae','storyImageReferenceFit','storyImageDenoise','storyImagePromptLanguage','storyVideoBaseUrl','storyVideoModel','storyReferenceVideoModel','storyWanModel','storyWanClip','storyWanVae']);
function editStoryField(field,event){
  if(locked.value||testing.value||!storyEditableFields.has(field))return;
  const value=event?.target?event.target.value:event;
  emit('edit-story',{field,value});
}
function storyModelField(item){
  if(item.key==='storyImage')return item.protocol==='comfy'&&item.architecture==='z-image-turbo'?'storyImageZUnet':'storyImageModel';
  return item.protocol==='comfy-wan22'?'storyWanModel':'storyVideoModel';
}
function invalidateChecks(){
  revision++;
  for(const controller of controllers.values())controller.invalidate();
  checks.value=Object.fromEntries(rows.value.map(item=>[item.key,{phase:'idle',message:'配置已变化，请重新检查。'}]));
}
// 字段错误只是展示状态；清除校验文案不能取消刚发起的重试。
watch(()=>JSON.stringify([props.provider,Object.entries(props.keyDrafts).map(([key,draft])=>[key,draft.action,draft.value]),props.changeKey,props.globalKey]),invalidateChecks,{flush:'sync'});
onBeforeUnmount(()=>{disposed=true;invalidateChecks();});
async function runSlot(key){
  const slot=rows.value.find(item=>item.key===key);
  if(!slot||disposed||locked.value||checks.value[key]?.phase==='checking')return;
  if(slot.role&&slot.protocol!=='ollama'&&slot.keyLabel!=='密钥已配置'){
    checks.value[key]={phase:'unconfigured',message:slot.keyMessage};
    return;
  }
  if(slot.capability==='video'){
    checks.value[key]={phase:'unsupported',message:'暂无视频配置草稿测试接口，请在视频制作页核验；未验证生成。'};
    return;
  }
  const mine=revision,requestId=crypto.randomUUID();
  let payload;
  try{payload=modelCheckPayload(slot,props.provider,props.keyDrafts,{requestId,changeKey:props.changeKey,globalKey:props.globalKey});}
  catch(error){checks.value[key]={phase:'failed',message:error.message};return;}
  if(slot.storyKind){
    checks.value[key]={phase:'checking',message:'正在检查非口播模型服务、节点和权重，不保存、不提交生成。'};
    try{
      const report=await call('checkStoryModels',{provider:payload.provider});
      if(disposed||mine!==revision)return;
      const item=report?.[slot.storyKind];
      if(!item||typeof item!=='object')checks.value[key]={phase:'failed',message:'非口播模型检查回包缺少对应能力，未验证生成。'};
      else if(item.protocol==='compatible'||item.protocol==='bridge')checks.value[key]={phase:'unknown',message:'云端服务配置已读取；当前检查不提交生成，实际输出与质量仍需单独验证。'};
      else if(item.ready===true)checks.value[key]={phase:'available',message:'本地服务连接、所需节点和权重检查通过；未验证实际生成。'};
      else checks.value[key]={phase:'failed',message:[item.error,item.message,...(item.missingNodes||[]),...(item.missingModels||[]),...(item.invalidOptions||[])].filter(Boolean).join('；')||'本地模型或节点未就绪，未验证生成。'};
    }catch(error){
      if(!disposed&&mine===revision)checks.value[key]={phase:'failed',message:error?.message||'非口播模型检查失败。'};
    }
    return;
  }
  const controller=controllers.get(key)||createDiscoveryController(payload=>call('discoverModels',payload),{cancel:payload=>call('cancelModelDiscovery',{requestId:payload.requestId})});
  controllers.set(key,controller);
  checks.value[key]={phase:'checking',message:'检查当前草稿的模型列表或本地文件，不保存、不生成。'};
  const response=await controller.run(payload);
  if(disposed||mine!==revision||response.phase==='stale')return;
  let next;
  if(response.phase!=='result')next={phase:'failed',message:response.message||'本次检查未完成。'};
  else{
    const result=response.result;
    if(!result||result.requestId!==requestId||result.capability!==slot.capability||result.role!==slot.role||!Array.isArray(result.models)){
      next={phase:'failed',message:'模型检查回包与当前槽位不匹配，请重试。'};
    }else if(result.status!=='ready'){
      next={phase:result.status==='empty'?'unknown':'failed',message:result.error?.message||result.message||'未读取到可用的模型。'};
    }else{
      const selected=result.models.find(model=>model.id===slot.model);
      const environment=selected?.availability==='files-present';
      const supported=selected?.capabilities?.[slot.capability];
      next=!selected?{phase:'unknown',message:'服务已响应，当前模型未出现在列表中；未验证生成。'}:
        supported==='unsupported'?{phase:'failed',message:'服务声明当前模型不支持此能力；未验证生成。'}:
        environment?{phase:'available',message:'必要文件齐备；运行依赖、设备和实际生成未验证。'}:
        supported==='supported'?{phase:'available',message:'当前模型在列表中，服务声明支持此能力；未验证生成。'}:
        {phase:'unknown',message:'当前模型在列表中，服务未声明此能力；未验证生成。'};
    }
  }
  checks.value[key]=next;
}
async function testSlot(key){if(batchRunning.value||locked.value)return;await runSlot(key);}
async function testAll(){
  if(testing.value||locked.value||disposed)return;
  batchRunning.value=true;
  const mine=revision;
  try{
    for(const slot of rows.value){
      if(disposed||mine!==revision||locked.value)break;
      await runSlot(slot.key);
    }
  }finally{batchRunning.value=false;}
}
const catalogModels=computed(()=>Array.isArray(catalog.value.models)?catalog.value.models:[]);

function cleanKeys(){
  try{return keyChanges(props.keyDrafts,{validate:false});}
  catch{return {};}
}
async function refreshArk(){
  if(locked.value||testing.value)return;
  loading.value=true;phase.value='loading';message.value='';
  try{
    const result=await call('discoverArkModels',{
      provider:JSON.parse(JSON.stringify(props.provider||{})),
      capabilityKeys:cleanKeys(),
      timeoutMs:12000
    });
    if(!result||typeof result!=='object')throw Error('方舟模型管理返回结构无效。');
    const next={checkedAt:String(result.checkedAt||''),models:Array.isArray(result.models)?result.models:[]};
    catalog.value=next;
    phase.value=result.status==='ready'?'ready':result.status||'empty';
    message.value=[result.message,result.status==='ready'?'清单仅代表服务已返回模型，尚未验证实际生成。':''].filter(Boolean).join(' ');
    emit('catalog',next,result);
  }catch(error){
    phase.value='error';message.value=error?.message||'方舟模型清单读取失败，请检查服务地址与独立密钥。';
  }finally{loading.value=false;}
}
function apply(item){
  if(locked.value||testing.value||!item?.model||!item.endpoint)return;
  emit('apply',{role:item.role||'default',model:item.model,endpoint:item.endpoint});
}
function formatTime(value){
  if(!value)return '尚未刷新';
  const date=new Date(value);return Number.isNaN(date.getTime())?'已保存清单':date.toLocaleString('zh-CN',{hour12:false});
}
</script>

<template>
  <section class="model-management-panel" aria-labelledby="model-management-title">
    <div class="model-management-head">
      <div>
        <p class="model-management-eyebrow">模型控制中心</p>
        <h3 id="model-management-title">模型管理</h3>
        <p class="hint">本页显示模型设置草稿。选择或应用模型后，仍需点击页面底部“保存设置”，后续新请求才会使用保存的配置。</p>
      </div>
      <div class="model-management-actions">
        <span :class="['model-save-status',dirty?'is-pending':'is-ready']" role="status">{{saveLabel}}</span>
        <span class="model-management-count">草稿已配置 {{configuredCount}} / {{rows.length}}</span>
        <button type="button" :disabled="locked||testing" @click="testAll">{{batchRunning?'全部检查中…':'全部测试'}}</button>
        <button type="button" :disabled="locked||testing" @click="refreshArk">{{loading?'读取中…':'刷新方舟模型'}}</button>
      </div>
    </div>
    <div class="model-chain-state" role="status" aria-live="polite">
      <div><strong>{{chainLabel}}</strong><p>{{chainEnabled?'已填写的角色可在保存后接管对应请求；地址和模型留空的角色按默认文本或提示词设置回退。':'填写角色模型不会自动用于请求；请启用角色链并保存，或继续使用默认文本与提示词设置。'}}</p></div>
      <button v-if="!chainEnabled" type="button" :disabled="locked||testing" @click="enableChain">启用三阶段模型链</button>
    </div>
    <p class="model-saved-note">后续新请求使用已保存配置，正在运行和历史请求以任务调用记录为准。历史调用记录不会随设置改变，已有文案和媒体需重新生成才会使用新配置。各能力独立密钥也可在本页下方统一管理。</p>
    <p v-if="keyRecovery" class="model-key-recovery" role="alert">{{keyRecovery}}</p>
    <div class="model-runtime-summary" role="status" aria-live="polite">
      <span title="当前运行记录与工作流的运行、排队或停止中条目数">运行中 {{runtime.active}}</span>
      <span :class="runtime.unknown?'is-pending':''">待核验 {{runtime.unknown}}</span>
      <span v-if="testing" class="is-pending">正在检查模型配置，编辑和其他检查暂时不可用。</span>
      <span v-else-if="loading" class="is-pending">正在读取方舟模型清单，配置编辑暂时不可用。</span>
      <span v-else-if="saving" class="is-pending">设置保存中，配置编辑暂时不可用。</span>
      <span v-else-if="disabled" class="is-pending">当前设置不可编辑。</span>
      <span v-else>单个/全部测试仅检查列表或文件，实际生成与内容质量需另行验证。</span>
    </div>
    <div class="model-groups-toolbar" role="toolbar" aria-label="模型功能模块显示控制">
      <div><strong>功能模块</strong><span>已展开 {{openGroupCount}} / {{groups.length}} · 折叠只影响页面显示</span></div>
      <div class="model-groups-toolbar-actions">
        <button type="button" :disabled="openGroupCount===groups.length" @click="setAllGroups(true)">全部展开</button>
        <button type="button" :disabled="openGroupCount===0" @click="setAllGroups(false)">全部收起</button>
      </div>
    </div>
    <section v-for="group in groups" :key="group.key" class="model-capability-group" :data-model-group="group.key" :aria-label="group.label+'模型'">
      <div class="model-capability-heading">
        <button type="button" class="model-capability-toggle" :aria-expanded="isGroupOpen(group.key)" :aria-controls="'model-group-'+group.key" @click="toggleGroup(group.key)">
          <span class="model-capability-toggle-main"><span class="model-capability-chevron" aria-hidden="true">{{isGroupOpen(group.key)?'▾':'▸'}}</span><strong>{{group.label}}</strong><span :class="['model-group-status',groupSummary(group).startsWith('已配置')?'is-ready':groupSummary(group).startsWith('部分')?'is-pending':'is-unconfigured']">{{groupSummary(group)}}</span></span>
          <span class="model-capability-toggle-action">{{isGroupOpen(group.key)?'收起':'展开'}}</span>
        </button>
        <p>{{group.description}}</p>
      </div>
      <div :id="'model-group-'+group.key" class="model-slot-grid" v-show="isGroupOpen(group.key)">
        <article v-for="item in group.slots" :key="item.key" class="model-slot-card" :data-model-slot="item.key">
          <div class="model-slot-top">
            <strong>{{item.label}}</strong>
            <span :class="['model-origin',item.origin==='本地'?'local':'cloud']">{{item.origin}}</span>
          </div>
          <label class="model-source-field">{{item.capability==='text'?'接入方式':'模型来源'}}
            <select :aria-label="item.label+'模型来源'" :value="item.protocol" :disabled="locked||testing" @change="switchSource(item.key,$event.target.value)">
              <option v-for="[id,label] in item.options" :key="id" :value="id">{{label}}</option>
            </select>
          </label>
          <div v-if="requiresCloudKey(item)" class="model-slot-key">
            <div class="model-slot-key-target">对应：{{keyTarget(item)}}</div>
            <p class="model-slot-key-instruction">{{keyInstruction(item)}}</p>
            <label class="model-source-field">{{item.label}}模型密钥
              <input :aria-label="item.label+'模型密钥'" type="password" autocomplete="new-password" :value="keyInputValue(item)" :disabled="locked||testing" :placeholder="keyInputPlaceholder(item)" @input="updateKeyInput(keyScope(item),$event)"/>
            </label>
            <div class="model-slot-key-controls">
              <select :aria-label="item.label+'模型密钥操作'" :value="usesGlobalKey(item)?globalKeyAction():keyDraft(keyScope(item)).action" :disabled="locked||testing" @change="updateKeyAction(keyScope(item),$event)">
                <option value="keep">保持不变</option><option value="set">设置或更新</option><option value="clear">清除密钥</option>
              </select>
              <span>{{keyStatusText(item)}}</span>
            </div>
          </div>
          <slot v-if="item.capability==='text'" name="text-model" :item="item" :disabled="locked||testing"/>
          <template v-if="item.storyKind">
            <label class="model-source-field">{{item.storyKind==='image'?'图片':'视频'}}服务地址
              <input :aria-label="item.label+'服务地址'" type="url" autocomplete="off" :value="item.endpoint" :disabled="locked||testing" :placeholder="item.origin==='本地'?'http://127.0.0.1:8188':'填写服务商提供的接口地址'" @input="editStoryField(item.storyKind==='image'?'storyImageBaseUrl':'storyVideoBaseUrl',$event)"/>
            </label>
            <label class="model-source-field">{{item.storyKind==='image'?'非口播图片':item.protocol==='comfy-wan22'?'Wan 视频':item.label}}模型 ID
              <input :aria-label="item.label+'模型 ID'" autocomplete="off" :value="item.model" :disabled="locked||testing" :placeholder="item.origin==='本地'?'填写本机已安装的模型或权重名称':'填写服务商实际提供的模型 ID'" @input="editStoryField(storyModelField(item),$event)"/>
            </label>
            <div v-if="item.storyKind==='image'&&item.protocol==='comfy'" class="model-story-advanced">
              <label class="model-source-field">本地图片架构
                <select aria-label="本地图片架构" :value="item.architecture" :disabled="locked||testing" @change="editStoryField('storyImageArchitecture',$event)">
                  <option value="sdxl">SDXL</option><option value="z-image-turbo">Z-Image Turbo</option>
                </select>
              </label>
              <details v-if="item.architecture==='z-image-turbo'" class="model-story-details">
                <summary>Z-Image 编码器与 VAE</summary>
                <label class="model-source-field">文本编码器<input aria-label="Z-Image文本编码器" :value="provider.storyImageZClip||''" :disabled="locked||testing" @input="editStoryField('storyImageZClip',$event)"/></label>
                <label class="model-source-field">VAE<input aria-label="Z-Image VAE" :value="provider.storyImageZVae||''" :disabled="locked||testing" @input="editStoryField('storyImageZVae',$event)"/></label>
              </details>
              <details v-else class="model-story-details">
                <summary>SDXL 参考图与构图</summary>
                <p class="model-story-field-hint">SDXL Checkpoint 使用上方的非口播图片模型 ID。</p>
                <label class="model-source-field">参考图适配
                  <select aria-label="SDXL参考图适配" :value="provider.storyImageReferenceFit||'contain'" :disabled="locked||testing" @change="editStoryField('storyImageReferenceFit',$event)">
                    <option value="contain">完整保留并补边</option><option value="blur">柔化背景扩展</option><option value="cover">铺满并居中裁切</option>
                  </select>
                </label>
                <label class="model-source-field">参考图重绘强度 · {{Number(provider.storyImageDenoise??0.68).toFixed(2)}}
                  <input aria-label="SDXL参考图重绘强度" type="range" min="0.1" max="1" step="0.01" :value="provider.storyImageDenoise??0.68" :disabled="locked||testing" @input="editStoryField('storyImageDenoise',Number($event.target.value))"/>
                </label>
                <label class="model-source-field">内部构图指令
                  <select aria-label="图片构图指令语言" :value="provider.storyImagePromptLanguage||'original'" :disabled="locked||testing" @change="editStoryField('storyImagePromptLanguage',$event)">
                    <option value="original">按原文直接生成</option><option value="english">先编译为英文再生成</option>
                  </select>
                </label>
              </details>
            </div>
            <details v-if="item.protocol==='comfy-wan22'" class="model-story-details">
              <summary>Wan 文本编码器与 VAE</summary>
              <label class="model-source-field">文本编码器<input aria-label="Wan文本编码器" :value="provider.storyWanClip||''" :disabled="locked||testing" @input="editStoryField('storyWanClip',$event)"/></label>
              <label class="model-source-field">VAE<input aria-label="Wan VAE" :value="provider.storyWanVae||''" :disabled="locked||testing" @input="editStoryField('storyWanVae',$event)"/></label>
            </details>
            <label v-if="item.protocol==='comfy-h3'" class="model-source-field">H3 资产参考视频模型
              <input aria-label="H3资产参考视频模型" :value="provider.storyReferenceVideoModel||''" :disabled="locked||testing" placeholder="填写本机已安装的参考模型名称" @input="editStoryField('storyReferenceVideoModel',$event)"/>
            </label>
          </template>
          <div v-if="item.capability!=='text'||!$slots['text-model']" class="model-slot-value">{{item.model||'尚未选择模型'}}</div>
          <div class="model-slot-meta"><span v-if="item.role" :class="item.routeLabel==='已保存配置'?'is-ready':'is-pending'">{{item.routeLabel}}</span><span v-if="item.role" :class="item.configured?'is-ready':'is-pending'">{{item.keyLabel}}</span><span :class="item.configured?'is-ready':'is-pending'">{{item.configured?'已配置':'待配置'}}</span></div>
          <p v-if="item.role" class="model-route-message">{{item.routeMessage}}</p>
          <p v-if="item.role" :class="['model-key-message',item.recoveryPending?'is-pending':'']">{{item.keyMessage}}</p>
          <p v-if="item.role" class="model-saved-route">{{item.savedMessage}}</p>
          <p v-if="item.endpoint" class="model-slot-endpoint">{{item.endpoint}}</p>
          <p v-if="item.storyKind" class="model-story-entry">修改后使用本页底部“保存设置”；本次检查只核验服务配置，不提交生成任务。</p>
          <div class="model-slot-check">
            <button type="button" :aria-label="item.label+'单个测试'" :disabled="locked||batchRunning||checks[item.key]?.phase==='checking'" @click="testSlot(item.key)">单个测试</button>
            <span :class="checks[item.key]?.phase==='failed'?'is-error':''">{{checkLabels[checks[item.key]?.phase||'idle']}}</span>
          </div>
          <p class="model-check-message" role="status">{{checks[item.key]?.message||(item.storyKind?'尚未检查此配置；检查使用当前草稿，生成任务只读取已保存配置。':'尚未检查此配置；修改来源后，请核对下方地址和模型并保存。')}}</p>
        </article>
      </div>
    </section>
    <div class="ark-catalog" aria-live="polite">
      <div class="ark-catalog-head">
        <button type="button" class="ark-catalog-toggle" :aria-expanded="openArkCatalog" aria-controls="ark-model-catalog" @click="openArkCatalog=!openArkCatalog">
          <span class="ark-catalog-title"><span class="model-capability-chevron" aria-hidden="true">{{openArkCatalog?'▾':'▸'}}</span><span><strong>火山方舟实时模型清单</strong><span>最近刷新：{{formatTime(catalog.checkedAt)}}</span></span></span>
          <span class="ark-catalog-toggle-action">{{openArkCatalog?'收起':'展开'}}<span v-if="catalogModels.length" class="ark-catalog-count">{{catalogModels.length}} 个</span></span>
        </button>
      </div>
      <div id="ark-model-catalog" v-show="openArkCatalog">
        <p v-if="message" :class="['hint','ark-catalog-message',phase==='error'?'is-error':'']">{{message}}</p>
        <p v-else class="hint">仅识别火山方舟官方地址；未配置方舟地址时不会把其他兼容服务误标为方舟。</p>
      <div v-if="catalogModels.length" class="ark-model-list">
        <article v-for="item in catalogModels" :key="item.endpoint+'|'+item.model" class="ark-model-row">
          <div class="ark-model-main"><strong>{{item.model}}</strong><span>{{item.role&&roleNames[item.role]||'默认文本模型'}} · {{item.detail||'能力未确认'}}</span></div>
          <div class="ark-model-actions"><span class="ark-unverified">未验证生成</span><button type="button" :disabled="locked||testing" @click="apply(item)">{{item.role&&roleNames[item.role]&&!chainEnabled?'选用并启用':'填入'}}{{item.role&&roleNames[item.role]||'默认模型'}}草稿</button></div>
        </article>
      </div>
      <div v-else class="ark-empty">刷新后会在这里显示方舟模型 ID、来源角色和能力证据。</div>
      </div>
    </div>
  </section>
</template>

<style scoped>
 .model-management-panel{max-width:980px;padding:18px 20px 20px;margin:0 0 24px;border:1px solid var(--border);border-radius:12px;background:color-mix(in srgb,var(--panel,#202638) 86%,transparent);box-shadow:0 8px 24px rgba(0,0,0,.12)}
 .model-slot-key{margin-top:14px;padding:10px 12px;border:1px solid color-mix(in srgb,var(--accent,#9bbcff) 32%,var(--border));border-radius:7px;background:color-mix(in srgb,var(--accent,#9bbcff) 7%,transparent)}.model-slot-key-target{font-size:12px;line-height:1.5;color:var(--text);overflow-wrap:anywhere}.model-slot-key .model-source-field{margin-top:9px}.model-slot-key-controls{display:flex;align-items:center;gap:8px;margin-top:8px;color:var(--muted);font-size:11px;line-height:1.5}.model-slot-key-controls select{min-width:0;max-width:100%;padding:6px 8px;color:var(--text);background:var(--panel,#202638);border:1px solid var(--border);border-radius:6px}.model-slot-key-controls span{overflow-wrap:anywhere}
.model-management-head{display:flex;justify-content:space-between;align-items:flex-start;gap:18px;margin-bottom:18px}.model-management-eyebrow{margin:0 0 4px;color:var(--muted);font-size:12px;letter-spacing:.08em}.model-management-head h3{margin:0;font-size:18px}.model-management-actions{display:flex;align-items:center;gap:10px;flex:none}.model-management-count{color:var(--muted);font-size:12px;white-space:nowrap}
.model-groups-toolbar{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-top:16px;padding:10px 12px;border:1px solid var(--border);border-radius:8px;background:color-mix(in srgb,var(--panel,#202638) 48%,transparent);color:var(--muted);font-size:12px}.model-groups-toolbar>div:first-child{display:flex;align-items:center;gap:10px;min-width:0}.model-groups-toolbar strong{color:var(--text);font-size:13px}.model-groups-toolbar-actions{display:flex;gap:8px;flex-wrap:wrap}.model-groups-toolbar button{font-size:12px;padding:5px 9px}.model-groups-toolbar button:disabled{cursor:default;opacity:.55}
.model-slot-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}.model-slot-card{min-width:0;padding:13px;border:1px solid var(--border);border-radius:9px;background:color-mix(in srgb,var(--panel,#202638) 64%,transparent)}.model-slot-top{display:flex;justify-content:space-between;gap:8px;align-items:flex-start}.model-slot-top strong,.model-slot-top small{display:block}.model-slot-top strong{font-size:13px}.model-slot-top small{margin-top:3px;color:var(--muted);font-size:11px;line-height:1.4}.model-origin{padding:2px 6px;border-radius:999px;font-size:11px;white-space:nowrap}.model-origin.cloud{color:#c9b6ff;background:rgba(130,91,220,.18)}.model-origin.local{color:#a9e7c2;background:rgba(44,153,92,.16)}.model-slot-value{margin-top:12px;min-height:20px;font-size:13px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.model-slot-meta{display:flex;justify-content:space-between;gap:8px;margin-top:8px;color:var(--muted);font-size:11px}.is-ready{color:#9fe0b5}.is-pending{color:#d9b477}.model-slot-endpoint{margin:8px 0 0;color:var(--muted);font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.ark-catalog{margin-top:18px;padding-top:16px;border-top:1px solid var(--border)}.ark-catalog-head{display:flex;justify-content:space-between;gap:12px;align-items:center}.ark-catalog-head strong{display:block;font-size:14px}.ark-catalog-head span{display:block;margin-top:4px;color:var(--muted);font-size:11px}.ark-catalog-count{color:var(--text)!important;margin:0!important}.ark-catalog-message{margin:10px 0 8px}.ark-catalog-message.is-error{color:var(--danger,#ffc0b0)}.ark-model-list{display:grid;gap:8px;margin-top:12px}.ark-model-row{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:10px 12px;border:1px solid var(--border);border-radius:8px}.ark-model-main{min-width:0}.ark-model-main strong,.ark-model-main span{display:block}.ark-model-main strong{font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.ark-model-main span{margin-top:3px;color:var(--muted);font-size:11px;line-height:1.5}.ark-model-actions{display:flex;align-items:center;gap:9px;flex:none}.ark-unverified{color:#d9b477;font-size:11px;white-space:nowrap}.ark-empty{padding:16px 0;color:var(--muted);font-size:12px}.model-management-panel button{white-space:nowrap}
.model-slot-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}.model-slot-card{min-width:0;padding:13px;border:1px solid var(--border);border-radius:9px;background:color-mix(in srgb,var(--panel,#202638) 64%,transparent)}.model-slot-top{display:flex;justify-content:space-between;gap:8px;align-items:flex-start}.model-slot-top strong,.model-slot-top small{display:block}.model-slot-top strong{font-size:13px}.model-slot-top small{margin-top:3px;color:var(--muted);font-size:11px;line-height:1.4}.model-origin{padding:2px 6px;border-radius:999px;font-size:11px;white-space:nowrap}.model-origin.cloud{color:#c9b6ff;background:rgba(130,91,220,.18)}.model-origin.local{color:#a9e7c2;background:rgba(44,153,92,.16)}.model-slot-value{margin-top:12px;min-height:20px;font-size:13px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.model-slot-meta{display:flex;justify-content:space-between;gap:8px;margin-top:8px;color:var(--muted);font-size:11px}.is-ready{color:#9fe0b5}.is-pending{color:#d9b477}.model-slot-endpoint{margin:8px 0 0;color:var(--muted);font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.ark-catalog{margin-top:18px;padding-top:16px;border-top:1px solid var(--border)}.ark-catalog-head{display:flex;justify-content:space-between;gap:12px;align-items:center}.ark-catalog-head strong{display:block;font-size:14px}.ark-catalog-head span{display:block;margin-top:4px;color:var(--muted);font-size:11px}.ark-catalog-toggle{display:flex;width:100%;justify-content:space-between;align-items:center;gap:12px;padding:8px 10px;border:1px solid transparent;border-radius:8px;background:transparent;color:var(--text);text-align:left}.ark-catalog-toggle:hover{border-color:var(--border);background:color-mix(in srgb,var(--panel,#202638) 42%,transparent)}.ark-catalog-title{display:flex;align-items:center;gap:9px;min-width:0}.ark-catalog-title>span:last-child{min-width:0}.ark-catalog-title strong{display:block;font-size:14px}.ark-catalog-title span span{display:block;margin-top:4px;color:var(--muted);font-size:11px}.ark-catalog-toggle-action{display:flex;align-items:center;gap:8px;color:var(--muted);font-size:12px;white-space:nowrap}.ark-catalog-count{color:var(--text)!important;margin:0!important}.ark-catalog-message{margin:10px 0 8px}.ark-catalog-message.is-error{color:var(--danger,#ffc0b0)}.ark-model-list{display:grid;gap:8px;margin-top:12px}.ark-model-row{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:10px 12px;border:1px solid var(--border);border-radius:8px}.ark-model-main{min-width:0}.ark-model-main strong,.ark-model-main span{display:block}.ark-model-main strong{font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.ark-model-main span{margin-top:3px;color:var(--muted);font-size:11px;line-height:1.5}.ark-model-actions{display:flex;align-items:center;gap:9px;flex:none}.ark-unverified{color:#d9b477;font-size:11px;white-space:nowrap}.ark-empty{padding:16px 0;color:var(--muted);font-size:12px}.model-management-panel button{white-space:nowrap}
@media(max-width:850px){.model-slot-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.model-management-head{flex-direction:column}.model-management-actions{width:100%;justify-content:space-between}}
@media(max-width:560px){.model-slot-grid{grid-template-columns:minmax(0,1fr)}.ark-model-row{align-items:flex-start;flex-direction:column}.ark-model-actions{width:100%;justify-content:space-between}}
.model-management-actions{flex-wrap:wrap;justify-content:flex-end;max-width:420px}.model-management-head>div:first-child{min-width:0}.model-save-status{font-size:12px;font-weight:600}.model-runtime-summary{display:flex;flex-wrap:wrap;gap:8px 16px;padding:12px 14px;border:1px solid var(--border);border-radius:8px;color:var(--muted);font-size:12px;line-height:1.6}.model-runtime-summary>span:last-child{flex-basis:100%}.model-capability-group{margin-top:22px}.model-capability-heading{margin-bottom:12px}.model-capability-heading h4{margin:0;font-size:15px}.model-capability-heading p{margin:5px 0 0;color:var(--muted);font-size:12px;line-height:1.6}.model-slot-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}.model-slot-card{padding:16px}.model-source-field{display:grid;gap:6px;margin-top:14px;color:var(--muted);font-size:12px}.model-source-field select{width:100%;min-width:0;max-width:100%;box-sizing:border-box;color:var(--text);background:var(--panel,#202638);border:1px solid var(--border);border-radius:6px;padding:8px}.model-slot-value,.model-slot-endpoint{white-space:normal;overflow-wrap:anywhere}.model-slot-check{display:flex;flex-wrap:wrap;align-items:center;gap:10px;margin-top:14px;font-size:12px}.model-check-message{margin:8px 0 0;color:var(--muted);font-size:12px;line-height:1.6;overflow-wrap:anywhere}.is-error{color:var(--danger,#ffc0b0)}.model-source-field select:focus-visible,.model-management-panel button:focus-visible{outline:2px solid var(--accent,#9bbcff);outline-offset:3px}
.model-capability-toggle{display:flex;width:100%;justify-content:space-between;align-items:center;gap:12px;padding:8px 10px;border:1px solid transparent;border-radius:8px;background:transparent;color:var(--text);text-align:left}.model-capability-toggle:hover{border-color:var(--border);background:color-mix(in srgb,var(--panel,#202638) 42%,transparent)}.model-capability-toggle-main{display:flex;align-items:center;gap:9px;min-width:0}.model-capability-toggle-main strong{font-size:15px}.model-capability-chevron{width:14px;color:var(--muted);font-size:14px}.model-group-status{padding:2px 7px;border-radius:999px;font-size:11px;white-space:nowrap;background:rgba(255,255,255,.05)}.model-group-status.is-ready{background:rgba(44,153,92,.14)}.model-group-status.is-pending{background:rgba(217,180,119,.14)}.model-group-status.is-unconfigured{color:var(--muted)}.model-capability-toggle-action{color:var(--muted);font-size:12px;white-space:nowrap}.model-capability-heading>p{padding:0 10px}
@media(max-width:650px){.model-slot-grid{grid-template-columns:minmax(0,1fr)}.model-management-actions{max-width:none;justify-content:flex-start}.model-management-panel{padding:16px}}
.model-chain-state{display:flex;align-items:flex-start;justify-content:space-between;flex-wrap:wrap;gap:12px 18px;padding:14px 16px;margin-bottom:12px;border:1px solid var(--border);border-radius:8px}.model-chain-state>div{flex:1 1 260px;min-width:0}.model-chain-state strong{font-size:14px}.model-chain-state p,.model-saved-note,.model-route-message,.model-key-message,.model-saved-route{margin:7px 0 0;font-size:12px;line-height:1.7;color:var(--muted);overflow-wrap:anywhere}.model-saved-note{margin:0 0 14px}.model-route-message{color:var(--text)}.model-key-message.is-pending,.model-key-recovery{padding:9px 11px;border:1px solid var(--warning,#e6a23c);border-radius:6px;background:var(--warning-soft,rgba(230,162,60,.08));color:var(--text);}.model-key-recovery{margin:0 0 14px;font-size:13px;line-height:1.7}.model-key-message.is-pending{color:var(--text)}.model-saved-route{padding-top:8px;border-top:1px solid var(--border)}.model-slot-meta{flex-wrap:wrap}
.model-story-entry{margin:10px 0 0;padding:10px 12px;border:1px solid var(--border);border-radius:6px;font-size:12px;line-height:1.7;color:var(--muted);overflow-wrap:anywhere}
 .model-slot-key{margin-top:14px;padding:10px 11px;border:1px solid var(--border);border-radius:7px;background:color-mix(in srgb,var(--panel,#202638) 42%,transparent)}
 .model-slot-key .model-source-field{margin-top:0}
 .model-slot-key-instruction{margin:6px 0 0;color:var(--text);font-size:12px;line-height:1.6;overflow-wrap:anywhere}
.model-slot-key-controls{display:flex;align-items:center;gap:8px;margin-top:7px;color:var(--muted);font-size:11px;line-height:1.5}
.model-slot-key-controls select{max-width:150px;min-width:0;color:var(--text);background:var(--panel,#202638);border:1px solid var(--border);border-radius:6px;padding:6px}
.model-slot-key-controls span{overflow-wrap:anywhere}
.model-story-advanced{display:grid;gap:10px}.model-story-details{margin-top:12px;padding:10px 12px;border:1px solid var(--border);border-radius:7px}.model-story-details summary{cursor:pointer;color:var(--muted);font-size:12px}.model-story-details .model-source-field{margin-top:10px}.model-story-details input{width:100%;min-width:0;box-sizing:border-box;color:var(--text);background:var(--panel,#202638);border:1px solid var(--border);border-radius:6px;padding:8px}
@media(max-width:650px){.model-groups-toolbar{align-items:flex-start;flex-direction:column}.model-groups-toolbar>div:first-child{align-items:flex-start;flex-direction:column;gap:2px}.model-capability-toggle{padding-inline:6px}.model-capability-toggle-main{flex-wrap:wrap}.model-capability-toggle-action{display:none}}
</style>
