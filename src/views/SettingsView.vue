<script setup>
import {computed,inject,ref,watch,onBeforeUnmount} from 'vue';import I from '../components/Icon.vue';import {call} from '../api';import Modal from '../components/Modal.vue';
import PromptManager from '../components/PromptManager.vue';
import CreativeLearning from '../components/CreativeLearning.vue';
import ModelPicker from '../components/ModelPicker.vue';
import ModelManagementPanel from '../components/ModelManagementPanel.vue';
import CapabilityKeys from '../components/CapabilityKeys.vue';
import LocalEnvironment from '../components/LocalEnvironment.vue';
import ActivationDialog from '../components/ActivationDialog.vue';
import {releaseMessage} from '../release-ui.mjs';
import {createKeyDrafts,keyChanges} from '../provider-key-drafts.mjs';
import {createProtocolDrafts,createDiscoveryController,discoveryModels} from '../model-settings.mjs';
import {createModelCenterSources,CODEX_DEFAULT_MODEL} from '../model-center.mjs';
import {fontPresets,normalizeFontSize} from '../typography.mjs';
import {themeOptions} from '../themes.mjs';
const props=defineProps({initialTab:{type:String,default:'general'}});
const localModelRoot='E:/AI-Runtimes/super-ip';
const {state,busy,act,notify,showDialog,refresh,registerPageLeaveGuard,checkEnvironment,licenseActivated}=inject('studio');const config=ref(JSON.parse(JSON.stringify(state.value.settings))),key=ref(''),changeKey=ref(false),tab=ref(props.initialTab);const desktop=window.studio;const restorePath=ref(''),restoreDialog=ref(false),usageError=ref('');
config.value.usageLimits={dailyTextRequests:10,dailyTokens:200000,...config.value.usageLimits};
async function updateLicense(info){if(licenseActivated)await licenseActivated(info);else{state.value.license=info;await refresh();}}
watch(()=>props.initialTab,value=>{if(tabs.some(item=>item[0]===value))tab.value=value;});
const tabs=[['general','常规设置','SettingOutlined'],['models','模型设置','RobotOutlined'],['prompts','提示词管理','FormOutlined'],['learning','创作学习','FormOutlined'],['data','数据设置','DatabaseOutlined'],['update','软件更新','CloudDownloadOutlined']];
const keyDrafts=ref(createKeyDrafts());
Object.assign(config.value.provider,{visionProtocol:config.value.provider.visionProtocol||'ollama',visionBaseUrl:config.value.provider.visionBaseUrl||'',visionModel:config.value.provider.visionModel||'',ttsBaseUrl:config.value.provider.ttsBaseUrl||'',voiceStudioBaseUrl:config.value.provider.voiceStudioBaseUrl||'',voiceStudioModel:config.value.provider.voiceStudioModel||'',voiceStudioVoice:config.value.provider.voiceStudioVoice||'',voiceStudioResponseFormat:config.value.provider.voiceStudioResponseFormat||'wav',voiceStudioTimeoutSeconds:config.value.provider.voiceStudioTimeoutSeconds||'120',comfyTtsBaseUrl:config.value.provider.comfyTtsBaseUrl||'http://127.0.0.1:8188',comfyTtsWorkflow:config.value.provider.comfyTtsWorkflow||'',comfyTtsNodeMap:config.value.provider.comfyTtsNodeMap||{text:{nodeId:'',input:'text'}},comfyTtsModel:config.value.provider.comfyTtsModel||'',comfyTtsVoice:config.value.provider.comfyTtsVoice||'',comfyTtsTimeoutSeconds:config.value.provider.comfyTtsTimeoutSeconds||'1800',asrBaseUrl:config.value.provider.asrBaseUrl||'',avatarProtocol:config.value.provider.avatarProtocol||'compatible'});
const codexDefaultModel=CODEX_DEFAULT_MODEL;
const textRoleDefinitions=[
 {id:'copy',scope:'textCopy',name:'文案生成',provider:'豆包',description:'负责初稿、改写和营销文案。'},
 {id:'review',scope:'textReview',name:'审核优化',provider:'提示词专家',description:'审核豆包初稿，保留事实、数字和限制条件。'},
 {id:'reasoning',scope:'textReasoning',name:'结构推理',provider:'Claude / Codex / Ollama',description:'负责拆解、路由、分镜和制作规划，可按需切换推理服务与版本。'}
];
// 将当前已选模型映射到密钥行，避免用户只看到“文本模型”而不知道应填写哪家服务的密钥。
const capabilityModelHints=computed(()=>{
 const provider=config.value.provider||{},roles=provider.textRoles||{};
 const endpointHost=value=>{
  try{return new URL(String(value||'')).hostname||'';}catch{return '';}
 };
 const roleHint=(id,fallback)=>{
  const role=roles[id]||{},model=String(role.model||'').trim();
  if(!model)return fallback;
  const source=role.protocol==='anthropic'?'Claude':role.protocol==='openai-responses'?'OpenAI Responses（Codex）':role.protocol==='ollama'?'本地 Ollama':String(role.baseUrl||'').includes('volces.com')?'火山方舟（豆包）':'当前云端服务';
  const host=endpointHost(role.baseUrl);
  return `${source}：${model}${host?`；服务地址：${host}`:''}`;
 };
 const remoteHint=(label,model,endpoint)=>{
  const modelText=String(model||'').trim(),host=endpointHost(endpoint);
  return `${label}${host?`（${host}）`:''}${modelText?`：${modelText}`:''}`;
 };
 const capabilityHint=(protocol,model,endpoint,localLabel,remoteLabel)=>{
  const modelText=String(model||'').trim(),host=endpointHost(endpoint);
  if(['ollama','local-whisper','voicestudio-local','indextts-local','comfy-tts-local','comfy','comfy-h3','comfy-wan22','musetalk-local','windows'].includes(protocol)){
   return `本地${localLabel}${modelText?`：${modelText}`:''}（无需云端密钥）`;
  }
  return remoteHint(remoteLabel||'当前云端服务',model,endpoint);
 };
 const visionProtocol=provider.visionProtocol||'ollama';
 const ttsProtocol=provider.ttsProtocol||'compatible';
 const asrProtocol=provider.asrProtocol||'compatible';
 const imageProtocol=provider.storyImageProtocol||'comfy';
 const videoProtocol=provider.storyVideoProtocol||'comfy-h3';
 const ttsModel=ttsProtocol==='voicestudio-local'?provider.voiceStudioModel:ttsProtocol==='indextts-local'?'IndexTTS-2.5':ttsProtocol==='comfy-tts-local'?provider.comfyTtsModel:provider.ttsModel;
 const asrModel=asrProtocol==='local-whisper'?provider.asrModelPath:provider.asrModel;
 const imageModel=imageProtocol==='comfy'?(provider.storyImageArchitecture==='z-image-turbo'?provider.storyImageZUnet:provider.storyImageModel):provider.storyImageModel;
 const videoModel=videoProtocol==='comfy-wan22'?provider.storyWanModel:provider.storyVideoModel;
 const avatarModel=provider.avatarProtocol==='comfy-h3'?'H3':provider.avatarProtocol==='musetalk-local'?'MuseTalk':provider.avatarProtocol==='compatible'?provider.avatarUrl:'';
 const textModel=String(provider.model||'').trim(),textEndpoint=provider.baseUrl||'';
 const textSource=provider.textProtocol==='ollama'?'本地 Ollama 文本模型':textEndpoint.includes('volces.com')?'火山方舟（豆包）':provider.textProtocol==='anthropic'?'Claude 原生接口':provider.textProtocol==='openai-responses'?'OpenAI Responses（Codex）':'当前云端文本服务';
 const textHint=provider.textProtocol==='ollama'?`本地 Ollama 文本模型${textModel?`：${textModel}`:''}（无需云端密钥）`:remoteHint(textSource,textModel,textEndpoint);
 const extractProtocol=provider.extractProtocol||'';
 const extractHint=extractProtocol==='browser-session'||extractProtocol==='local'?'本地抖音浏览器会话解析（无需云端密钥）':provider.extractUrl?remoteHint('分享链接提取服务','',provider.extractUrl):'未配置分享链接提取服务；使用本地浏览器会话无需云端密钥';
 const brainHint=provider.brainUrl?remoteHint('主页文案采集服务','',provider.brainUrl):'未配置主页采集服务；使用本地导入样本无需云端密钥';
 const cloneHint=provider.cloneUrl?remoteHint('声音克隆服务','',provider.cloneUrl):'未配置声音克隆服务；配置云端服务后填写该服务商 API Key';
 return {
  text:textModel?textHint:'未配置默认文本模型；本地 Ollama 无需云端密钥',
  textCopy:roleHint('copy','火山方舟（豆包）文案模型'),
  textReview:roleHint('review','Claude 审核模型'),
  textReasoning:roleHint('reasoning','Claude / 当前推理模型'),
  vision:capabilityHint(visionProtocol,provider.visionModel,provider.visionBaseUrl||provider.baseUrl,'Ollama 视觉模型','当前云端视觉模型'),
  tts:capabilityHint(ttsProtocol,ttsModel,provider.ttsBaseUrl||provider.voiceStudioBaseUrl,'语音合成','当前云端语音模型'),
  asr:capabilityHint(asrProtocol,asrModel,provider.asrBaseUrl||provider.baseUrl,'Whisper 语音识别','当前云端识别模型'),
  image:capabilityHint(imageProtocol,imageModel,provider.storyImageBaseUrl,'ComfyUI 图片模型','当前云端图片模型'),
  video:capabilityHint(videoProtocol,videoModel,provider.storyVideoBaseUrl,'ComfyUI 视频模型','当前云端视频模型'),
  avatar:capabilityHint(provider.avatarProtocol||'compatible',avatarModel,provider.avatarUrl,'数字人口型','当前云端口型服务'),
  clone:cloneHint,
  extract:extractHint,
  brain:brainHint
 };
});
// 全局密钥是没有配置独立密钥时的回退凭据；把当前默认云端模型和使用边界写在输入框旁。
const globalKeyInstruction=computed(()=>{
 const provider=config.value.provider||{},hint=capabilityModelHints.value||{};
 const defaultText=String(hint.text||'').trim();
 const cloudTargets=[['默认文本模型',defaultText],['视觉模型',hint.vision],['语音合成',hint.tts],['语音识别',hint.asr],['非口播图片',hint.image],['非口播视频',hint.video],['数字人口型',hint.avatar]]
  .filter(([,value])=>value&& !String(value).includes('无需云端密钥'))
  .map(([label,value])=>`${label}：${value}`);
 const current=cloudTargets.slice(0,4).join('；');
 const endpoint=String(provider.baseUrl||'').trim();
 let host='';
 try{host=new URL(endpoint).hostname||'';}catch{}
 if(!current){
  return '当前未识别到需要云端密钥的模型；本地 Ollama、ComfyUI、VoiceStudio、IndexTTS 等本地能力无需填写此项。';
 }
 return `此项用于未配置独立密钥的云端能力${host?`（默认地址：${host}）`:''}。当前检测到：${current}。不同服务商（豆包、Claude、OpenAI）请到对应模型卡片填写各自密钥，避免把一个服务商的 Key 用到另一个服务。`;
});
function initializeTextRoles(provider){
 const saved=provider.textRoles||{};
 provider.textRoles={...saved,enabled:saved.enabled===true,...Object.fromEntries(textRoleDefinitions.map(({id})=>[id,{protocol:'compatible',baseUrl:'',model:'',maxTokens:'',...saved[id]}]))};
 // 三阶段链启用且文案角色已完整配置时，同步默认回退槽位，避免界面继续显示旧的本地文本模型。
 const copy=provider.textRoles.copy;
 if(provider.textRoles.enabled&&String(copy?.baseUrl||'').trim()&&String(copy?.model||'').trim()){
  provider.textProtocol=copy.protocol||'compatible';
  provider.baseUrl=copy.baseUrl;
  provider.model=copy.model;
 }
}
initializeTextRoles(config.value.provider);
function applyTextRoleChainPreset(){
 config.value.provider.textRoles={
  enabled:true,
  copy:{protocol:'compatible',baseUrl:'https://ark.cn-beijing.volces.com/api/v3',model:'',maxTokens:'8192'},
  review:{protocol:'anthropic',baseUrl:'https://api.anthropic.com/v1',model:'',maxTokens:'8192'},
  reasoning:{protocol:'anthropic',baseUrl:'https://api.anthropic.com/v1',model:'',maxTokens:'8192'}
 };
 config.value.provider.textProtocol='compatible';
 config.value.provider.baseUrl=config.value.provider.textRoles.copy.baseUrl;
 config.value.provider.model=config.value.provider.textRoles.copy.model;
 textRoleTouched.value={};textRoleValidationRequested.value=false;
 notify('已填入豆包与 Claude 的接口模板；请补充各角色实际模型 ID 和对应密钥后保存。','info');
}
function applyClaudeReasoningPreset(){
 const roles=config.value.provider.textRoles||{};
 config.value.provider.textRoles={
  ...roles,
  enabled:true,
  reasoning:{
   protocol:'anthropic',
   baseUrl:'https://api.anthropic.com/v1',
   model:'',
   maxTokens:roles.reasoning?.maxTokens||'8192'
  }
 };
 textRoleTouched.value={};textRoleValidationRequested.value=false;
 notify('已填入 Claude 推理接口地址。添加推理 API Key 后刷新模型列表并保存。','info');
}
function applyCodexReasoningPreset(){
 const roles=config.value.provider.textRoles||{},current=roles.reasoning||{};
 config.value.provider.textRoles={
  ...roles,
  enabled:true,
  reasoning:{
   protocol:'openai-responses',
   baseUrl:'https://api.openai.com/v1',
   model:codexDefaultModel,
   maxTokens:current.maxTokens||'8192'
  }
 };
 textRoleTouched.value={};textRoleValidationRequested.value=false;
 notify(`已填入 Codex Responses 接口，预置模型 ${codexDefaultModel}。请刷新模型列表，从服务返回的多个版本中选择实际可用版本，再保存并配置推理独立密钥。`,'info');
}
const textRoleTouched=ref({}),textRoleValidationRequested=ref(false),textRoleErrorSummary=ref(null);
const textRoleErrors=computed(()=>Object.fromEntries(textRoleDefinitions.map(({id})=>{
 const role=config.value.provider.textRoles[id],errors={},protocol=role.protocol||'compatible',address=String(role.baseUrl||'').trim(),model=String(role.model||'').trim(),limit=role.maxTokens,hasInput=Boolean(address||model);
 if(hasInput&&!address)errors.baseUrl=protocol==='ollama'?'请填写本机 Ollama 的回环 HTTP 地址。':'请填写该角色的 HTTPS 服务地址。';
 else if(address){
  try{
   const url=new URL(address),loopback=['localhost','127.0.0.1','[::1]'].includes(url.hostname);
   const invalidCommon=url.username||url.password||address.includes('?')||address.includes('#')||/[\u0000-\u0020]/u.test(address);
    if(protocol==='ollama'&&(!loopback||url.protocol!=='http:')||protocol!=='ollama'&&url.protocol!=='https:'||invalidCommon)errors.baseUrl=protocol==='ollama'?'本机 Ollama 地址必须使用回环 HTTP，且不能带账号、查询参数或片段。':'云端服务必须使用 HTTPS 地址，且不含账号或密钥、查询参数或片段。';
  }catch{errors.baseUrl=protocol==='ollama'?'请填写完整的本机 Ollama 地址。':'请填写完整的云端 HTTPS 服务地址。';}
 }
 if(hasInput&&!model)errors.model='请填写服务实际提供的模型 ID。';
 const tokenText=typeof limit==='string'?limit.trim():limit;
 const tokenTypeValid=typeof limit==='number'||typeof limit==='string'&&!/[\r\n]/u.test(limit)&&(!tokenText||/^\d+$/u.test(tokenText));
 if(limit!==undefined&&(!tokenTypeValid||tokenText!==''&&(!Number.isSafeInteger(Number(tokenText))||Number(tokenText)<64||Number(tokenText)>32768)))errors.maxTokens='输出上限请留空自动，或填写 64 至 32768 的整数。';
 return [id,errors];
})));
function textRoleFieldError(role,field){return config.value.provider.textRoles.enabled&&(textRoleValidationRequested.value||textRoleTouched.value[role+'.'+field])?textRoleErrors.value[role]?.[field]||'':'';}
function textRoleConfigured(id){const role=config.value.provider.textRoles[id];return Boolean(String(role?.baseUrl||'').trim()&&String(role?.model||'').trim());}
function textRoleKeyReady(scope,id){const role=config.value.provider.textRoles[id],hasInput=Boolean(String(role?.baseUrl||'').trim()||String(role?.model||'').trim());if(!hasInput||role.protocol==='ollama')return true;const change=keyDrafts.value[scope];return change.action==='set'?!!change.value.trim():change.action==='keep'&&state.value.capabilityKeyConfigured?.[scope]===true;}
const textRoleErrorItems=computed(()=>config.value.provider.textRoles.enabled?textRoleDefinitions.flatMap(role=>[
 ...Object.entries(textRoleErrors.value[role.id]).map(([field,message])=>({id:'text-role-'+(field==='baseUrl'?'url':field==='maxTokens'?'tokens':'model')+'-'+role.id,message:role.name+'：'+message})),
 ...(!textRoleKeyReady(role.scope,role.id)?[{id:'key-action-'+role.scope,message:role.name+'：请单独配置角色密钥。'}]:[])
]):[]);
function focusTextRoleField(id){textRoleErrorSummary.value?.ownerDocument.getElementById(id)?.focus();}
function validateTextRoles(){
 textRoleValidationRequested.value=true;
 if(!config.value.provider.textRoles.enabled)return true;
 let valid=true;
 for(const role of textRoleDefinitions){
  if(Object.keys(textRoleErrors.value[role.id]).length)valid=false;
  if(!textRoleKeyReady(role.scope,role.id)){keyDrafts.value[role.scope].error='请为该角色单独配置密钥，不沿用全局或文本密钥。';valid=false;}
 }
 return valid;
}
const environmentEditor=ref(null),settingsSaving=ref(false),leaveDialog=ref(false),leaveSaving=ref(false),leaveError=ref('');
function generalSnapshot(){const {localEnvironment,...general}=config.value;return JSON.parse(JSON.stringify(general));}
const settingsBaseline=ref(JSON.stringify(generalSnapshot()));
const savedModelProvider=computed(()=>JSON.parse(settingsBaseline.value).provider||{});
const settingsDirty=computed(()=>JSON.stringify(generalSnapshot())!==settingsBaseline.value||!!key.value||changeKey.value||Object.values(keyDrafts.value).some(draft=>draft.action!=='keep'||!!draft.value));
const hasUnsavedSettings=computed(()=>settingsDirty.value||!!environmentEditor.value?.dirty);
let finishLeave=null;
function requestLeave(){if(settingsSaving.value||environmentEditor.value?.pending){notify('请等待设置操作完成后再离开');return false;}if(!hasUnsavedSettings.value)return true;if(finishLeave)return false;leaveDialog.value=true;leaveError.value='';return new Promise(resolve=>finishLeave=resolve);}
function resolveLeave(allowed){if(leaveSaving.value)return;leaveDialog.value=false;const finish=finishLeave;finishLeave=null;finish?.(allowed);}
async function saveAndLeave(){if(leaveSaving.value)return;leaveSaving.value=true;leaveError.value='';let allowed=false;try{if(settingsDirty.value&&!await save()){leaveError.value='设置未能保存，请检查错误提示并继续编辑。';return;}if(environmentEditor.value?.dirty&&!await environmentEditor.value.save()){leaveError.value='启动配置未能保存，已保留输入。请继续编辑后重试。';return;}if(hasUnsavedSettings.value){leaveError.value='保存期间有新修改，请再次保存或继续编辑。';return;}allowed=true;}catch(error){leaveError.value=error.message||'保存失败，输入已保留。';}finally{leaveSaving.value=false;if(allowed)resolveLeave(true);}}
const unregisterLeave=registerPageLeaveGuard?.(requestLeave);
const protocolDrafts=createProtocolDrafts();
const managedSources=createModelCenterSources(protocolDrafts);
// 模型中心是默认入口；高级配置仍使用同一份草稿，避免出现第二套保存状态。
function editManagedGlobalKey(payload){
 const value=String(payload?.value??'');
 key.value=value;
 changeKey.value=payload?.action==='clear'||Boolean(value.trim());
}
function switchManagedSource(selection){
 if(busy.value||settingsSaving.value)return;
 try{managedSources.switch(config.value.provider,selection?.key,selection?.protocol);}
 catch(error){notify(error.message,'error');}
}
const managedStoryFields=new Set(['storyImageBaseUrl','storyImageModel','storyImageArchitecture','storyImageZUnet','storyImageZClip','storyImageZVae','storyImageReferenceFit','storyImageDenoise','storyImagePromptLanguage','storyVideoBaseUrl','storyVideoModel','storyReferenceVideoModel','storyWanModel','storyWanClip','storyWanVae']);
function updateManagedStoryField(change){
 if(busy.value||settingsSaving.value||!managedStoryFields.has(change?.field))return;
 const value=change.field==='storyImageDenoise'?Number(change.value):String(change.value??'');
 if(change.field==='storyImageDenoise'&&(!Number.isFinite(value)||value<.1||value>1))return;
 config.value.provider[change.field]=value;
}
function switchProtocol(group,value){protocolDrafts.switch(config.value.provider,group,value);}
const capabilities=['text','vision','tts','asr'];
const discoveries=ref(Object.fromEntries(capabilities.map(name=>[name,{phase:'idle',models:[],voices:[],voicesAvailable:false,message:''}])));
const controllers=Object.fromEntries(capabilities.map(name=>[name,createDiscoveryController(payload=>call('discoverModels',payload),{cancel:payload=>call('cancelModelDiscovery',{requestId:payload.requestId})})]));
const voiceStudioVoices=computed(()=> (discoveries.value.tts.voices||[]).flatMap(voice=>{
 const id=typeof voice==='string'?voice:String(voice?.id||voice?.voice_id||voice?.name||'').trim();
 if(!id)return [];
 const label=typeof voice==='string'?voice:String(voice?.name||voice?.display_name||id);
 return [{id,label}];
}).filter((voice,index,list)=>list.findIndex(item=>item.id===voice.id)===index));
function discoverySignature(name){
 const p=config.value.provider,draft=keyDrafts.value[name];
 const connection=name==='text'?[p.textProtocol,p.baseUrl]:name==='vision'?[p.visionProtocol,p.visionBaseUrl||p.baseUrl]:name==='tts'?p.ttsProtocol==='voicestudio-local'?[p.ttsProtocol,p.voiceStudioBaseUrl]:p.ttsProtocol==='indextts-local'?[p.ttsProtocol,p.indexttsHome]:p.ttsProtocol==='compatible'?[p.ttsProtocol,p.ttsBaseUrl||p.baseUrl]:[p.ttsProtocol]:[p.asrProtocol,p.asrBaseUrl||p.baseUrl,p.asrModelPath,p.asrPythonPath];
 return JSON.stringify({connection,changeKey:changeKey.value,key:key.value,independent:{action:draft.action,value:draft.value},configured:state.value.capabilityKeyConfigured?.[name]===true,globalConfigured:state.value.keyConfigured===true});
}
for(const name of capabilities)watch(()=>discoverySignature(name),()=>{controllers[name].invalidate();discoveries.value[name]={phase:'idle',models:[],voices:[],voicesAvailable:false,message:'设置已变化，请刷新读取对应来源的模型。当前配置已保留。'};},{flush:'sync'});
function cancelDiscovery(name){controllers[name].invalidate();discoveries.value[name]={phase:'cancelled',models:[],voices:[],voicesAvailable:false,message:'已取消本次读取，当前配置已保留。'};}
const textRoleDiscoveries=ref(Object.fromEntries(textRoleDefinitions.map(({id})=>[id,{phase:'idle',models:[],message:''}])));
const textRoleControllers=Object.fromEntries(textRoleDefinitions.map(({id})=>[id,createDiscoveryController(payload=>call('discoverModels',payload),{cancel:payload=>call('cancelModelDiscovery',{requestId:payload.requestId})})]));
function textRoleDiscoverySignature(id){
 const definition=textRoleDefinitions.find(role=>role.id===id),role=config.value.provider.textRoles?.[id]||{},draft=keyDrafts.value[definition.scope];
 // 模型选择与输出额度不改变列表来源；凭据和地址变更才撤销该角色的旧查询。
 return JSON.stringify({protocol:role.protocol||'compatible',baseUrl:role.baseUrl,action:draft.action,value:draft.value,configured:state.value.capabilityKeyConfigured?.[definition.scope]===true});
}
for(const {id} of textRoleDefinitions)watch(()=>textRoleDiscoverySignature(id),()=>{
 textRoleControllers[id].invalidate();textRoleDiscoveries.value[id]={phase:'idle',models:[],message:'本角色服务或密钥已变化，请刷新列表。当前模型已保留。'};
},{flush:'sync'});
function cancelTextRoleDiscovery(id){textRoleControllers[id].invalidate();textRoleDiscoveries.value[id]={phase:'cancelled',models:[],message:'已取消本角色模型读取，当前模型已保留。'};}
function selectTextRoleModel(id,model,source){
 const discovery=textRoleDiscoveries.value[id],role=config.value.provider.textRoles[id];
 const manual=source?.manual===true&&role.protocol==='openai-responses';
 if(busy.value||settingsSaving.value||discovery.models.some(item=>item.id===model&&item.disabled)||!manual&&(discovery.phase==='loading'||!discovery.models.some(item=>item.id===model&&!item.disabled)))return;
 config.value.provider.textRoles[id].model=model;textRoleTouched.value[id+'.model']=true;
 if(!config.value.provider.textRoles.enabled)notify('已选择角色模型，但草稿角色链未启用；新请求仍按已保存配置执行（默认文本或角色模型）。请按需启用并保存。','info');
}
function setManagedRoleModel(id,model,source){
 if(source?.manual!==true){selectTextRoleModel(id,model,source);return;}
 if(busy.value||settingsSaving.value)return;
 config.value.provider.textRoles[id].model=model;
 textRoleTouched.value[id+'.model']=true;
}
function enableManagedChain(){
 if(busy.value||settingsSaving.value)return;
 config.value.provider.textRoles.enabled=true;
 notify('已启用三阶段角色链草稿，请补齐角色配置并保存后用于后续新请求。','info');
}
function applyManagedModel(selection){
 if(busy.value||settingsSaving.value)return;
 const role=String(selection?.role||'default'),model=String(selection?.model||'').trim(),endpoint=String(selection?.endpoint||'').trim();
 if(!model||!endpoint)return;
 if(role==='default'){
  config.value.provider.textProtocol='compatible';
  config.value.provider.model=model;
  config.value.provider.baseUrl=endpoint;
 }else if(config.value.provider.textRoles?.[role]){
  config.value.provider.textRoles[role].protocol='compatible';
  config.value.provider.textRoles[role].model=model;
  config.value.provider.textRoles[role].baseUrl=endpoint;
  textRoleTouched.value[role+'.model']=true;
  textRoleTouched.value[role+'.baseUrl']=true;
  config.value.provider.textRoles.enabled=true;
 }else return;
 notify(role==='default'?`已将 ${model} 填入默认文本模型草稿，请保存后用于后续新请求。`:`已将 ${model} 填入${textRoleDefinitions.find(item=>item.id===role)?.name}，并启用角色链草稿；请补齐独立密钥并保存。历史调用记录不会随设置改变。`,'info');
}
function updateManagedCatalog(catalog){
 config.value.provider.arkModelCatalog={checkedAt:String(catalog?.checkedAt||''),models:Array.isArray(catalog?.models)?catalog.models:[]};
}
async function discoverTextRole(id){
 const definition=textRoleDefinitions.find(role=>role.id===id);if(!definition||busy.value||settingsSaving.value||textRoleDiscoveries.value[id].phase==='loading')return;
 const role=config.value.provider.textRoles[id],protocol=role.protocol||'compatible';
 let changes={};
 try{
  if(!String(role.baseUrl||'').trim())throw Error('请先填写本角色的服务地址，再刷新模型列表。');
  if(textRoleErrors.value[id].baseUrl)throw Error(textRoleErrors.value[id].baseUrl);
  if(protocol!=='ollama'){
   if(!textRoleKeyReady(definition.scope,id)){keyDrafts.value[definition.scope].error='请配置本角色的独立密钥，不沿用全局或其他角色密钥。';throw Error(keyDrafts.value[definition.scope].error);}
   changes=keyChanges(keyDrafts.value,{validate:true,only:definition.scope});
  }
 }catch(error){textRoleDiscoveries.value[id]={phase:'error',models:[],message:error.message};return;}
 const requestId=crypto.randomUUID(),signature=textRoleDiscoverySignature(id);
 // 只发送本角色的连接草稿与独立密钥；不带默认地址、全局密钥或其他角色配置。
 const payload={requestId,capability:'text',role:id,provider:{textRoles:{[id]:{protocol,baseUrl:String(role.baseUrl).trim()}}},capabilityKeys:changes,timeoutMs:12000};
 textRoleDiscoveries.value[id]={phase:'loading',models:[],message:'正在读取'+definition.name+'的候选模型…'};
 const response=await textRoleControllers[id].run(payload);
 if(response.phase==='stale'||signature!==textRoleDiscoverySignature(id))return;
 if(response.phase!=='result'){textRoleDiscoveries.value[id]={phase:response.phase,models:[],message:response.message};return;}
 try{
  const result=response.result;
  if(!result||result.requestId!==requestId||result.capability!=='text'||result.role!==id||!['ready','empty','unavailable','error','cancelled'].includes(result.status))throw Error('本角色模型发现返回结构无效，请刷新重试。');
  const models=discoveryModels(result,'text'),phase=result.status==='ready'&&!models.length?'empty':result.status;
  textRoleDiscoveries.value[id]={phase:result.error?.code==='DISCOVERY_TIMEOUT'?'timeout':phase,models,message:[result.error?.message||result.message,'当前模型已保留；读取列表不代表已验证生成。'].filter(Boolean).join(' ')};
 }catch(error){textRoleDiscoveries.value[id]={phase:'error',models:[],message:error.message};}
}
watch(tab,(value,prior)=>{if(prior==='models'&&value!=='models'){for(const name of capabilities)if(discoveries.value[name].phase==='loading')cancelDiscovery(name);for(const {id} of textRoleDefinitions)if(textRoleDiscoveries.value[id].phase==='loading')cancelTextRoleDiscovery(id);}});
onBeforeUnmount(()=>{unregisterLeave?.();finishLeave?.(false);finishLeave=null;for(const name of capabilities)controllers[name].invalidate();for(const {id} of textRoleDefinitions)textRoleControllers[id].invalidate();});
async function discover(name){
 if(busy.value||settingsSaving.value||discoveries.value[name].phase==='loading')return;
 let changes;try{changes=keyChanges(keyDrafts.value,{validate:true,only:name});}catch(error){notify(error.message,'error');return;}
 const requestId=crypto.randomUUID(),signature=discoverySignature(name);
 const payload={requestId,capability:name,provider:JSON.parse(JSON.stringify(config.value.provider)),changeKey:changeKey.value,...(changeKey.value?{key:key.value}:{}),capabilityKeys:changes,timeoutMs:12000};
 discoveries.value[name]={phase:'loading',models:[],message:'正在读取当前设置的已有模型…'};
 const response=await controllers[name].run(payload);
 if(response.phase==='stale'||signature!==discoverySignature(name))return;
 if(response.phase!=='result'){discoveries.value[name]={phase:response.phase,models:[],voices:[],voicesAvailable:false,message:response.message};return;}
 const result=response.result;
 try{
  if(!result||result.requestId!==requestId||result.capability!==name||!['ready','empty','unavailable','error','cancelled'].includes(result.status))throw Error('模型发现返回结构无效，请重试。');
  const models=discoveryModels(result,name),phase=result.status==='ready'&&!models.length?'empty':result.status;
  const issues=Array.isArray(result.environment?.issues)?result.environment.issues.filter(issue=>typeof issue==='string').join('；'):'';
  const message=[result.error?.message||result.message,issues,'当前配置已保留；列表或文件检查不代表已验证生成。'].filter(Boolean).join(' ');
  discoveries.value[name]={phase:result.error?.code==='DISCOVERY_TIMEOUT'?'timeout':phase,models,voices:Array.isArray(result.voices)?result.voices:[],voicesAvailable:result.voicesAvailable===true,message};
 }catch(error){discoveries.value[name]={phase:'error',models:[],voices:[],voicesAvailable:false,message:error.message};}
}
const extractProtocol=computed({get:()=>config.value.provider.extractProtocol||(config.value.provider.extractUrl?'bridge':'local'),set:value=>config.value.provider.extractProtocol=value});
async function checkLinkExtractor(){if(!await save())return;const r=await act('检查链接解析器',()=>call('checkLinkExtractor'));if(r)showDialog('本地链接解析器可用','yt-dlp '+r.version+'\n版本检查通过，平台链接仍需实际解析验证。');}
async function openExtractBrowser(){const r=await act('打开抖音解析窗口',()=>call('openExtractBrowser'));if(r)showDialog('抖音解析窗口已打开','请在独立窗口中完成登录、验证码或其他平台验证，然后回到工作台点击“提取文案”。解析会使用该窗口的会话，不会读取其他浏览器的Cookie。');}
const currentFontPreset=computed(()=>fontPresets.find(preset=>preset.id===normalizeFontSize(state.value.settings.fontSize)));
async function changeFontSize(id){if(id===normalizeFontSize(state.value.settings.fontSize))return;const result=await act('切换界面字号',()=>call('saveAppearance',{fontSize:id}));if(result){config.value.fontSize=result.fontSize;const baseline=JSON.parse(settingsBaseline.value);baseline.fontSize=result.fontSize;settingsBaseline.value=JSON.stringify(baseline);notify('界面字号已切换为'+fontPresets.find(preset=>preset.id===id).label,'success');}}
// 启动配置通过专用组件保存，避免本页旧快照覆盖刚刚保存的新路径。
async function save(){
 if(settingsSaving.value)return false;
 usageError.value='';
 if(!['dailyTextRequests','dailyTokens'].every(name=>Number.isSafeInteger(config.value.usageLimits[name])&&config.value.usageLimits[name]>0)){usageError.value='每日文本与视觉请求次数与每日 token 上限都须填写大于零的整数。';tab.value='models';notify(usageError.value,'error');return false;}
 if(key.value&&!changeKey.value){notify('API Key 已填写，请勾选“更新密钥”后保存，或清空输入以保留原密钥。','error');return false;}
 if(!validateTextRoles()){tab.value='models';notify('分阶段模型设置不完整，请检查服务地址、模型 ID、输出上限与独立密钥。','error');await Promise.resolve();textRoleErrorSummary.value?.focus();return false;}
 let changes;try{changes=keyChanges(keyDrafts.value,{validate:true});}catch(error){notify(error.message,'error');return false;}
 const generalSettings=generalSnapshot(),submittedKey=key.value,submittedChangeKey=changeKey.value;
 const submittedDrafts=JSON.parse(JSON.stringify(keyDrafts.value));
 const payload={...generalSettings,...(submittedChangeKey?{key:submittedKey}:{}),capabilityKeys:changes};settingsSaving.value=true;
 try{const r=await act('保存设置',()=>call('saveSettings',payload));if(r){
  settingsBaseline.value=JSON.stringify(generalSettings);
  // 只清理本次已提交且未继续编辑的密钥，保留等待保存期间的新输入。
  if(key.value===submittedKey&&changeKey.value===submittedChangeKey){key.value='';changeKey.value=false;}
  const cleared=createKeyDrafts();
  for(const [scope,draft] of Object.entries(keyDrafts.value)){
   const submitted=submittedDrafts[scope];
   if(draft.action===submitted.action&&draft.value===submitted.value)keyDrafts.value[scope]=cleared[scope];
  }
  notify(settingsDirty.value?'设置已保存，保存期间的新修改仍待保存。':'设置已保存','success');checkEnvironment?.();
 }return r;}
 catch(error){notify(releaseMessage(error,'设置保存失败，请检查填写内容后重试。'),'error');return false;}
 finally{settingsSaving.value=false;}
}
async function check(action){if(!await save())return;const r=await act('检查连接',()=>call(action));if(r)showDialog(action==='checkMedia'?'媒体工具可用':'模型服务已连接',action==='checkMedia'?r.ffmpeg+'\n'+r.ffprobe:'服务返回 '+r.models.length+' 个模型。\n'+r.models.slice(0,15).join('、'));}
async function directory(){if(window.studio){const dir=await window.studio.chooseDirectory();if(dir)config.value.outputDir=dir;}else notify('浏览器预览中请填写绝对路径；桌面程序可打开文件夹选择器');}
async function backup(){const r=await act('备份任务与素材',()=>call('backup'));if(r)showDialog('备份已导出',r.directory+'\n已复制 '+r.assets+' 项素材。\n'+r.note);}
async function restoreDirectory(){if(desktop){const directory=await desktop.chooseDirectory();if(directory)restorePath.value=directory;}}
async function restore(){restoreDialog.value=false;const r=await act('恢复任务与素材',()=>call('restoreBackup',{directory:restorePath.value}));if(r){await refresh(true);managedSources.clear();config.value=JSON.parse(JSON.stringify(state.value.settings));initializeTextRoles(config.value.provider);textRoleTouched.value={};textRoleValidationRequested.value=false;settingsBaseline.value=JSON.stringify(generalSnapshot());showDialog('恢复完成','已恢复 '+r.drafts+' 个任务、'+r.assets+' 项素材。\n恢复前副本：'+r.safetyDirectory+'\n'+r.note);}}
function useOllama(){switchProtocol('text','ollama');config.value.mode='own';config.value.provider.baseUrl='http://127.0.0.1:11434/v1';config.value.provider.textMaxTokens='2048';notify('已在设置草稿中填写本机地址，保存后生效；请刷新读取已有模型。');}
async function checkLocalSpeech(){
 if(!await save())return;
 const r=await act('检查本地声音环境',()=>call('checkLocalSpeech'));if(!r)return;
 const lines=['环境目录：'+r.home,
  '独立 Python：'+(r.pythonPresent?'已找到':'缺失'),
  '依赖安装：'+(r.dependenciesInstalled?'已完成且版本一致':'尚未就绪')];
 if(r.cuda!==null)lines.push('CUDA：'+(r.cuda?'可用':'不可用')+' · Torch '+r.torch);
 else lines.push('Torch / CUDA：尚未检查');
 if(r.issues.length)lines.push(...r.issues);
 if(r.missingModels.length)lines.push('缺失模型或下载记录（'+r.missingModels.length+'项）：',...r.missingModels);
 if(!r.dependenciesInstalled)lines.push('请先查看原安装日志，安装进程仍在运行时不要重复安装。');
 else if(r.missingModels.length)lines.push('请补齐已确认来源的模型文件及下载记录，再重新检查。');
 lines.push('尚未执行声音推理，生成效果需要实际试听验收。');
 showDialog(r.ready?'本地声音环境检查通过':'本地声音环境尚未就绪',lines.join('\n'));
}
async function checkVoiceStudio(){
 if(!await save())return;
 const r=await act('检查 VoiceStudio 本地服务',()=>call('checkVoiceStudio'));if(!r)return;
 const lines=['服务地址：'+(r.baseUrl||config.value.provider.voiceStudioBaseUrl||'未填写'),'模型：'+(r.model||'未填写'),'音色：'+(r.voice||'未填写')];
 if(r.models?.length)lines.push('已发现模型：'+r.models.join('、'));
 if(r.voices?.length)lines.push('已发现音色：'+r.voices.join('、'));
 if(r.issues?.length)lines.push(...r.issues);
 lines.push(r.ready?'当前配置通过服务检查；仍需实际试听验收。':'当前服务尚未就绪，配置已保留。');
 showDialog(r.ready?'VoiceStudio 服务检查通过':'VoiceStudio 服务尚未就绪',lines.join('\n'));
}
async function checkLocalLipSync(){
 if(!await save())return;
 const r=await act('检查本地口型环境',()=>call('checkLocalLipSync'));if(!r)return;
 const missing=[...r.models,...r.sources].filter(item=>!item.present);
 const lines=['环境目录：'+r.home,'独立 Python：'+(r.isolatedPython?'匹配':'不匹配'),'模型与固定源码：'+(r.readyForCandidateTrial?'校验通过':'尚未就绪'),'CUDA：'+(r.device.cuda?'可用':'不可用')];
 if(missing.length)lines.push('缺失文件：'+missing.length+'项');
 const failed=r.dependencyImports.filter(item=>!item.ok);if(failed.length)lines.push(...failed.map(item=>item.name+'：'+item.error));
 lines.push('此检查不执行视频推理，生成效果请在实际视频中检查。');
 showDialog(r.readyForCandidateTrial?'本地口型环境检查通过':'本地口型环境尚未就绪',lines.join('\n'));
}
async function checkVoiceDesign(){if(!await save())return;const result=await act('检查自主音色环境',()=>call('checkVoiceDesign'));if(result)showDialog('自主音色环境检查通过','模型、固定依赖与CUDA检查通过。\n'+result.home+'\n此检查没有执行声音生成，效果需要实际试听。');}
async function checkAsr(){if(!await save())return;const r=await act('检查本地识别模型',()=>call('checkLocalAsr'));if(r)showDialog('本地识别模型可用','已成功加载已有模型。\nfaster-whisper '+r.version+' · CPU / int8\n可返回带时间轴的识别结果，实际文字请在生成后校对。');}

const headings={general:['常规设置','配置文件存储路径等基本选项'],models:['模型设置','配置AI模型相关参数'],prompts:['提示词管理','管理和自定义AI提示词模板'],learning:['创作学习','根据明确反馈，持续积累适合你的表达与镜头经验'],data:['数据设置','任务、素材备份与恢复等数据相关设置'],update:['软件更新','查看当前软件版本与更新服务状态']};
const currentHeading=computed(()=>headings[tab.value]);
</script>

<template>
<section class="management-page settings-page"><div class="settings-layout" :inert="settingsSaving||leaveSaving">
  <aside class="settings-nav"><header><I name="SettingOutlined" :size="currentFontPreset.pageTitle"/><h1>设置</h1></header><nav aria-label="设置分类"><button v-for="[id,label,icon] in tabs" :key="id" :class="{active:tab===id}" @click="tab=id"><I :name="icon" :size="currentFontPreset.body"/>{{label}}</button></nav><footer>本地版本 0.1.1</footer></aside>
  <article class="settings-content"><header class="settings-heading"><h2>{{currentHeading[0]}}</h2><p>{{currentHeading[1]}}</p><p v-if="hasUnsavedSettings" class="hint" role="status">设置有未保存的修改，离开前可保存或放弃。</p></header>
  <div class="settings-body" :class="'settings-'+tab">
    <div v-show="tab==='models'" class="settings-form-section"><LocalEnvironment ref="environmentEditor" configure/></div>
    <template v-if="tab==='general'">
      <div class="settings-form-section"><ActivationDialog :license="state.license" embedded @activated="updateLicense"/></div>
      <div class="settings-form-section">
        <label class="settings-field">界面主题<select v-model="config.theme" class="short-control" aria-label="界面主题"><option v-for="[id,label] in themeOptions" :key="id" :value="id">{{label}}</option></select></label><p class="hint">{{themeOptions.find(item=>item[0]===config.theme)?.[2]||'选择应用的配色主题'}}。点击本页底部“保存设置”后，工作台整体配色会同步更新。</p>
        <span class="settings-field field-title">界面字号</span><div class="segmented settings-choice" role="group" aria-label="界面字号"><button v-for="preset in fontPresets" :key="preset.id" :class="{active:normalizeFontSize(state.settings.fontSize)===preset.id}" :aria-pressed="normalizeFontSize(state.settings.fontSize)===preset.id" :disabled="!!busy" @click="changeFontSize(preset.id)">{{preset.label}}</button></div><p class="hint">调整应用内菜单、表单、按钮、表格和提示文字大小，更换后立即生效</p>
      </div>
      <div class="settings-form-section"><span class="field-title">默认工作流视图</span><div class="radio-group"><label><input v-model="config.view" type="radio" value="new"/>新工作流</label><label><input v-model="config.view" type="radio" value="old"/>旧工作流</label></div><p class="hint">下次启动时使用此视图</p></div>
      <div class="settings-form-section"><label class="settings-field">统一输出根目录<div class="inline"><input v-model="config.outputDir" placeholder="留空时使用本地数据目录下的 outputs"/><button @click="directory">选择</button></div></label><p class="hint">保存剪辑视频、封面和发布包</p></div>
      <div class="settings-form-section"><h3>媒体工具</h3><p class="hint">本地剪辑、音频抽取、截帧需要FFmpeg与FFprobe。</p><label class="settings-field">FFmpeg路径<input v-model="config.ffmpegPath" placeholder="ffmpeg.exe 的完整路径，或留空使用PATH"/></label><label class="settings-field">FFprobe路径<input v-model="config.ffprobePath" placeholder="ffprobe.exe 的完整路径，或留空使用PATH"/></label><button :disabled="!!busy" @click="check('checkMedia')">检查媒体工具</button></div>
      <div class="settings-form-section"><h3>字幕字体</h3><label class="settings-field">本地字体目录<input v-model="config.subtitleFontsDir" placeholder="选填，填写已有 TTF、OTF、TTC 字体所在目录"/></label><p class="hint">自动读取系统字体；指定目录后还可选择其中的已有字体。</p></div>
      <div class="settings-form-section"><h3>本地人物与背景优化</h3><p class="hint">在视频配置中打开“优化形象”，生成独立副本后选用。保留本人身份、衣着与动作；旧成片需重新生成。</p><label class="settings-field">画面处理 Python<input v-model="config.provider.portraitPython" aria-label="画面处理Python路径" :placeholder="localModelRoot+'/qwen3-tts-voice-design/.venv/Scripts/python.exe'"/></label><label class="settings-field">RVM 人像抠像模型<input v-model="config.provider.portraitModel" aria-label="人像抠像模型路径" :placeholder="localModelRoot+'/portrait-matting/rvm_mobilenetv3_fp32.onnx'"/></label><p class="hint">自然画面处理使用本机媒体工具；替换背景还需要该 Python 环境安装 onnxruntime，并配置已有 RVM 模型。任务不会自动下载模型。</p></div>
      <div class="settings-footer"><button class="primary" :disabled="!!busy" @click="save">保存设置</button></div>
    </template>
    <template v-else-if="tab==='models'">
      <ModelManagementPanel :provider="config.provider" :saved-provider="savedModelProvider" :key-drafts="keyDrafts" :capability-keys="state.capabilityKeyConfigured" :global-configured="state.keyConfigured" :key-recovery="state.keyRecovery||''" :dirty="settingsDirty" :saving="settingsSaving" :runs="state.runs" :workflow-jobs="state.workflowJobs" :change-key="changeKey" :global-key="key" :disabled="!!busy||settingsSaving" @enable-chain="enableManagedChain" @source="switchManagedSource" @edit-story="updateManagedStoryField" @edit-global-key="editManagedGlobalKey" @apply="applyManagedModel" @catalog="updateManagedCatalog">
        <template #text-model="{item,disabled}">
          <ModelPicker v-if="item.role" :label="'选择'+item.label+'模型'"
            :model-value="item.model" :models="textRoleDiscoveries[item.role].models"
            :phase="textRoleDiscoveries[item.role].phase" :message="textRoleDiscoveries[item.role].message"
            :disabled="disabled" allow-manual
            @update:model-value="(model,source)=>setManagedRoleModel(item.role,model,source)"
            @refresh="discoverTextRole(item.role)" @cancel="cancelTextRoleDiscovery(item.role)"/>
          <ModelPicker v-else label="选择默认文本模型" :model-value="config.provider.model"
            :models="discoveries.text.models" :phase="discoveries.text.phase" :message="discoveries.text.message"
            :disabled="disabled" allow-manual
            @update:model-value="config.provider.model=$event" @refresh="discover('text')" @cancel="cancelDiscovery('text')"/>
        </template>
      </ModelManagementPanel>
      <details class="settings-form-section model-advanced-settings">
       <summary>高级模型设置（可选）</summary>
       <p class="hint">普通使用只需在上方模型卡片选择来源、填写模型和必要密钥。下面的地址、额度、角色参数、节点映射和本地路径只在需要精细控制或排查时填写。</p>
       <div class="settings-form-section"><span class="field-title">按能力选择模型来源</span><p class="hint">文本、视觉、语音合成和语音识别可分别选择云端服务或已有本机引擎。刷新只读取列表或已有文件，不自动保存设置、下载模型或生成内容。</p></div>
      <div class="settings-form-section usage-limit-settings"><h3>云服务每日额度</h3><p class="hint">仅云端能力计入额度；本地 Ollama、ComfyUI、IndexTTS 不占云端额度。达到上限后会停止对应云端调用，并显示原因。</p><div class="two-fields"><label>每日文本与视觉请求次数<input v-model.number="config.usageLimits.dailyTextRequests" aria-label="每日文本请求次数" type="number" min="1" step="1" :aria-invalid="!!usageError" :aria-describedby="usageError?'usage-limits-error':undefined"/></label><label>每日 token 上限<input v-model.number="config.usageLimits.dailyTokens" aria-label="每日 token 上限" type="number" min="1" step="1" :aria-invalid="!!usageError" :aria-describedby="usageError?'usage-limits-error':undefined"/></label></div><p class="hint">默认文本与视觉共享每日 10 次请求、200000 token。请求按尝试次数累计，失败和取消也计入；上游未返回用量时按预留量估算。修改后需保存设置。</p><p v-if="usageError" id="usage-limits-error" class="usage-limit-error" role="alert">{{usageError}}</p></div>
      <div class="settings-form-section"><h3>全局服务密钥</h3><p v-if="state.keyRecovery" class="key-recovery-warning" role="alert">{{state.keyRecovery}}</p><label class="settings-field">公共回退 API Key</label><div class="inline"><input v-model="key" type="password" autocomplete="new-password" :placeholder="state.keyConfigured?'已配置，填写后勾选更新':'尚未配置'" aria-label="公共回退 API Key"/><label class="check-row"><input v-model="changeKey" type="checkbox"/>更新密钥</label></div><p class="key-instruction" role="note">{{globalKeyInstruction}}</p><p class="hint">未设置独立密钥的能力沿用此项。勾选更新后留空保存可清除全局密钥。桌面版使用 Windows 加密存储；浏览器预览仅在本次服务进程中使用。</p></div>
      <CapabilityKeys :drafts="keyDrafts" :configured="state.capabilityKeyConfigured" :global-configured="state.keyConfigured" :encrypted="!!desktop" :model-hints="capabilityModelHints"/>
       <div class="settings-form-section text-role-settings"><div class="text-role-heading"><h3>分阶段文本模型</h3><label class="check-row"><input v-model="config.provider.textRoles.enabled" type="checkbox" role="switch" aria-label="启用三阶段模型链" aria-describedby="text-role-chain-hint"/>启用三阶段模型链</label></div>
         <div class="text-role-flow" aria-label="三阶段模型流程"><span v-for="role in textRoleDefinitions" :key="role.id">{{role.name}}：{{config.provider.textRoles[role.id].model || '待配置'}}</span></div>
          <p id="text-role-chain-hint" class="hint">{{config.provider.textRoles.enabled?'三个角色可以分别选择云端兼容服务、OpenAI Responses（Codex）、Claude 原生接口或本地 Ollama；推理角色可刷新并切换服务返回的多个模型版本。已配置的角色才会接管对应阶段，未配置的角色会回退到下方默认文本模型。调用失败会保留原稿并显示原因。':'未启用时使用下方默认文本模型；打开后才按上面的三阶段流程分工。'}}{{desktop?'角色密钥由系统加密保存。':'浏览器预览中的密钥仅用于当前服务进程。'}}</p>
          <button type="button" @click="applyTextRoleChainPreset">填入豆包 → Claude → Claude 接口模板</button>
        <div v-if="textRoleValidationRequested&&textRoleErrorItems.length" ref="textRoleErrorSummary" class="text-role-validation" role="alert" tabindex="-1" aria-labelledby="text-role-error-heading"><h4 id="text-role-error-heading">请补全模型链配置</h4><ul><li v-for="item in textRoleErrorItems" :key="item.id"><a :href="'#'+item.id" @click.prevent="focusTextRoleField(item.id)">{{item.message}}</a></li></ul></div>
        <section v-for="role in textRoleDefinitions" :key="role.id" class="text-role-section" :aria-labelledby="'text-role-'+role.id">
           <h4 :id="'text-role-'+role.id">{{role.name}} · {{role.provider}}<small>{{role.description}}</small><template v-if="role.id==='reasoning'"><button class="text-role-preset-button" type="button" @click="applyClaudeReasoningPreset">填入 Claude 接口</button><button class="text-role-preset-button" type="button" @click="applyCodexReasoningPreset">填入 Codex（6.2 Sol）</button></template></h4>
          <div class="two-fields text-role-fields"><label>接入方式<select :disabled="!!busy||settingsSaving" :value="config.provider.textRoles[role.id].protocol" @change="switchManagedSource({key:role.id,protocol:$event.target.value})" :aria-label="role.name+'接入方式'"><option value="compatible">云端 / OpenAI 兼容接口</option><option value="openai-responses">OpenAI Responses（Codex）</option><option value="anthropic">Claude 原生接口</option><option value="ollama">本地 Ollama</option></select></label><label :for="'text-role-url-'+role.id">{{config.provider.textRoles[role.id].protocol==='ollama'?'本地服务地址':'HTTPS 服务地址'}}<input :id="'text-role-url-'+role.id" v-model="config.provider.textRoles[role.id].baseUrl" type="url" :aria-label="role.name+'服务地址'" :aria-invalid="!!textRoleFieldError(role.id,'baseUrl')" :aria-describedby="'text-role-url-error-'+role.id" autocomplete="off" :placeholder="config.provider.textRoles[role.id].protocol==='ollama'?'例如 http://127.0.0.1:11434/v1':config.provider.textRoles[role.id].protocol==='anthropic'?'例如 https://api.anthropic.com/v1':config.provider.textRoles[role.id].protocol==='openai-responses'?'例如 https://api.openai.com/v1':'填写兼容聊天接口的 Base URL'" @blur="textRoleTouched[role.id+'.baseUrl']=true"/><span :id="'text-role-url-error-'+role.id" class="text-role-error" role="status">{{textRoleFieldError(role.id,'baseUrl')}}</span></label><label :for="'text-role-model-'+role.id">模型 ID<input :id="'text-role-model-'+role.id" v-model="config.provider.textRoles[role.id].model" :aria-label="role.name+'模型 ID'" :aria-invalid="!!textRoleFieldError(role.id,'model')" :aria-describedby="'text-role-model-error-'+role.id" autocomplete="off" placeholder="填写服务实际提供的模型 ID" @blur="textRoleTouched[role.id+'.model']=true"/><span :id="'text-role-model-error-'+role.id" class="text-role-error" role="status">{{textRoleFieldError(role.id,'model')}}</span></label></div>
          <ModelPicker class="text-role-model-picker" :label="role.name+'模型'" :model-value="config.provider.textRoles[role.id].model" :models="textRoleDiscoveries[role.id].models" :phase="textRoleDiscoveries[role.id].phase" :message="textRoleDiscoveries[role.id].message" :allow-manual="config.provider.textRoles[role.id].protocol==='openai-responses'" :disabled="!!busy||settingsSaving" @update:model-value="(model,source)=>selectTextRoleModel(role.id,model,source)" @refresh="discoverTextRole(role.id)" @cancel="cancelTextRoleDiscovery(role.id)"/>
          <label class="settings-field text-role-token-field" :for="'text-role-tokens-'+role.id">输出上限（可选，token）<input :id="'text-role-tokens-'+role.id" v-model="config.provider.textRoles[role.id].maxTokens" type="number" min="64" max="32768" step="1" :aria-label="role.name+'输出上限'" :aria-invalid="!!textRoleFieldError(role.id,'maxTokens')" :aria-describedby="'text-role-tokens-hint-'+role.id+' text-role-tokens-error-'+role.id" placeholder="留空自动" @blur="textRoleTouched[role.id+'.maxTokens']=true"/><span :id="'text-role-tokens-hint-'+role.id" class="hint text-role-token-hint">留空自动，或填写 64 至 32768 的整数。此项控制模型输出额度，不代表文案字数。</span><span :id="'text-role-tokens-error-'+role.id" class="text-role-error" role="status">{{textRoleFieldError(role.id,'maxTokens')}}</span></label>
           <CapabilityKeys :drafts="keyDrafts" :configured="state.capabilityKeyConfigured" :scopes="[role.scope]" :encrypted="!!desktop" :model-hints="capabilityModelHints" :direct="true" :local="config.provider.textRoles[role.id].protocol==='ollama'" embedded/>
        </section>
        <p class="hint">已填写云端角色需要单独配置对应密钥；本地 Ollama 不需要云端密钥。留空角色会回退到下方默认文本模型。Claude 原生接口使用 x-api-key；OpenAI Responses（Codex）使用 OpenAI Bearer 鉴权和 /responses 请求。</p>
      </div>
      <div class="settings-form-section"><h3>默认文本模型</h3>
        <div class="two-fields"><label>文本来源<select :value="config.provider.textProtocol" aria-label="文本接入方式" @change="switchProtocol('text',$event.target.value)"><option value="compatible">云端 / 自有兼容聊天服务</option><option value="openai-responses">OpenAI Responses（Codex）</option><option value="anthropic">Claude 原生接口</option><option value="ollama">本机 Ollama 已有模型</option></select></label><label>文本输出上限<input v-model="config.provider.textMaxTokens" type="number" min="64" max="32768" placeholder="2048"/></label></div>
        <label class="settings-field">文本等待时间（秒）<input v-model="config.provider.textTimeoutSeconds" type="number" min="30" max="1800" step="1" :placeholder="config.provider.textProtocol==='ollama'?'留空默认600秒':'留空默认180秒'"/></label><p class="hint">可填写30至1800的整数秒；留空时本机Ollama默认600秒，云端服务默认180秒。仅影响文本生成，点击停止仍立即中断本次等待。</p>
        <button @click="useOllama">填写本机Ollama地址</button>
        <template v-if="config.provider.textProtocol==='ollama'"><label class="settings-field">本地上下文长度<input v-model="config.provider.textContextTokens" type="number" min="512" step="1" placeholder="留空使用本地服务默认值"/></label><p class="hint">短文可尝试8192；更大上下文占用更多内存。长文超出输入预算时需调大。</p></template>
        <label class="settings-field">文本服务 Base URL<input v-model="config.provider.baseUrl" aria-label="文本服务 Base URL" placeholder="填写服务完整地址，例如 http://127.0.0.1:11434/v1"/></label>
        <ModelPicker :disabled="!!busy||settingsSaving" label="文本模型" :model-value="config.provider.model" :models="discoveries.text.models" :phase="discoveries.text.phase" :message="discoveries.text.message" :allow-manual="['compatible','openai-responses'].includes(config.provider.textProtocol)" @update:model-value="config.provider.model=$event" @refresh="discover('text')" @cancel="cancelDiscovery('text')"/>
      </div>
      <div class="settings-form-section material-model-settings"><h3>素材视觉标记</h3><div class="two-fields"><label>视觉接入方式<select :value="config.provider.visionProtocol" @change="switchProtocol('vision',$event.target.value)" aria-label="视觉接入方式"><option value="ollama">本机 Ollama 已有模型</option><option value="compatible">云端 / 自有兼容多模态服务</option></select></label><span class="hint">模型能力以发现结果为准，未知能力不会标记为支持。</span></div><label class="settings-field">视觉服务地址<input v-model="config.provider.visionBaseUrl" aria-label="视觉服务地址" placeholder="留空沿用Base URL"/></label><ModelPicker :disabled="!!busy||settingsSaving" label="视觉模型" :model-value="config.provider.visionModel" :models="discoveries.vision.models" :phase="discoveries.vision.phase" :message="discoveries.vision.message" :allow-manual="config.provider.visionProtocol==='compatible'" @update:model-value="config.provider.visionModel=$event" @refresh="discover('vision')" @cancel="cancelDiscovery('vision')"/><button @click="switchProtocol('vision','ollama');config.provider.visionBaseUrl='http://127.0.0.1:11434'">填写本机视觉地址</button><p class="hint">视觉列表只读取服务现有元数据，不下载模型、不执行视觉推理。</p></div>
      <div class="settings-form-section"><h3>语音合成方式</h3><label class="settings-field">语音来源<select aria-label="语音接入" :value="config.provider.ttsProtocol" @change="switchProtocol('tts',$event.target.value)"><option value="compatible">云端 / 自有兼容语音服务</option><option value="voicestudio-local">本机 VoiceStudio 服务</option><option value="indextts-local">本机 IndexTTS 已有环境</option><option value="comfy-tts-local">本机 ComfyUI · TTS 工作流</option><option value="windows">本机 Windows 系统音色</option></select></label><template v-if="config.provider.ttsProtocol==='compatible'"><label class="settings-field">TTS服务地址<input aria-label="TTS服务地址" v-model="config.provider.ttsBaseUrl" placeholder="留空沿用文本服务 Base URL"/></label><ModelPicker :disabled="!!busy||settingsSaving" label="TTS模型" :model-value="config.provider.ttsModel" :models="discoveries.tts.models" :phase="discoveries.tts.phase" :message="discoveries.tts.message" allow-manual @update:model-value="config.provider.ttsModel=$event" @refresh="discover('tts')" @cancel="cancelDiscovery('tts')"/></template><template v-if="config.provider.ttsProtocol==='voicestudio-local'"><label class="settings-field">VoiceStudio 本地服务地址<input aria-label="VoiceStudio 本地服务地址" v-model="config.provider.voiceStudioBaseUrl" placeholder="例如 http://127.0.0.1:3900"/></label><ModelPicker :disabled="!!busy||settingsSaving" label="VoiceStudio模型" :model-value="config.provider.voiceStudioModel" :models="discoveries.tts.models" :phase="discoveries.tts.phase" :message="discoveries.tts.message" allow-manual @update:model-value="config.provider.voiceStudioModel=$event" @refresh="discover('tts')" @cancel="cancelDiscovery('tts')"/><ModelPicker :disabled="!!busy||settingsSaving" label="VoiceStudio音色" :model-value="config.provider.voiceStudioVoice" :models="voiceStudioVoices" :phase="discoveries.tts.phase" :message="discoveries.tts.voicesAvailable?'已读取 VoiceStudio 音色列表；当前音色可切换。':'服务未返回音色列表，可手动填写服务实际提供的音色 ID。'" allow-manual @update:model-value="config.provider.voiceStudioVoice=$event" @refresh="discover('tts')" @cancel="cancelDiscovery('tts')"/><div class="two-fields"><label>输出格式<select v-model="config.provider.voiceStudioResponseFormat"><option value="wav">WAV</option><option value="mp3">MP3</option></select></label><label>请求超时（秒）<input v-model="config.provider.voiceStudioTimeoutSeconds" type="number" min="5" max="1800" step="1"/></label></div><button :disabled="!!busy" @click="checkVoiceStudio">保存并检查 VoiceStudio 服务</button><p class="hint">刷新列表会读取 VoiceStudio 的模型、引擎和音色清单；模型与音色均可切换，选择后保存，后续配音按当前配置调用。音色接口未提供时保留手填入口。</p></template><template v-if="config.provider.ttsProtocol==='comfy-tts-local'"><label class="settings-field">ComfyUI TTS 服务地址<input v-model="config.provider.comfyTtsBaseUrl" placeholder="http://127.0.0.1:8188"/></label><label class="settings-field">TTS 工作流 JSON 路径<input v-model="config.provider.comfyTtsWorkflow" placeholder="填写 ComfyUI API 工作流 JSON 文件路径"/></label><label class="settings-field">文本节点 ID<input v-model="config.provider.comfyTtsNodeMap.text.nodeId" placeholder="例如 3"/></label><label class="settings-field">文本输入字段<input v-model="config.provider.comfyTtsNodeMap.text.input" placeholder="例如 text"/></label><label class="settings-field">TTS 模型 ID<input v-model="config.provider.comfyTtsModel" placeholder="工作流使用的模型或后端 ID"/></label><label class="settings-field">音色 ID<input v-model="config.provider.comfyTtsVoice" placeholder="工作流支持时填写"/></label><label class="settings-field">任务超时（秒）<input v-model="config.provider.comfyTtsTimeoutSeconds" type="number" min="30" max="7200"/></label><p class="hint">需要导出的 API 工作流 JSON，并映射实际文本节点；ComfyUI 只负责执行，输出必须包含可解析音轨。</p></template><template v-if="config.provider.ttsProtocol==='indextts-local'"><label class="settings-field">本地声音环境路径<input v-model="config.provider.indexttsHome" :placeholder="localModelRoot+'/indextts-2.5'" aria-label="本地声音环境路径"/></label><ModelPicker :disabled="!!busy||settingsSaving" fixed label="IndexTTS 环境" :models="discoveries.tts.models" :phase="discoveries.tts.phase" :message="discoveries.tts.message" @refresh="discover('tts')" @cancel="cancelDiscovery('tts')"/><button :disabled="!!busy" @click="checkLocalSpeech">保存并检查本地声音环境</button><p class="hint">刷新列表仅检查已有目录文件；“保存并检查”另行保存配置并执行完整环境检查。</p></template><template v-if="config.provider.ttsProtocol==='windows'"><p class="hint">使用本机已安装的系统音色朗读最终文案，音色效果需要试听。</p><ModelPicker :disabled="!!busy||settingsSaving" label="系统音色" :model-value="config.provider.systemVoice" :models="discoveries.tts.models" :phase="discoveries.tts.phase" :message="discoveries.tts.message" @update:model-value="config.provider.systemVoice=$event" @refresh="discover('tts')" @cancel="cancelDiscovery('tts')"/></template><label class="settings-field">默认音色ID<input v-model="config.provider.voice" placeholder="服务实际提供的音色ID"/></label></div>
      <div class="settings-form-section asr-settings"><h3>语音识别</h3><div class="two-fields"><label>识别接入方式<select :value="config.provider.asrProtocol" @change="switchProtocol('asr',$event.target.value)" aria-label="识别接入方式"><option value="compatible">云端 / 自有兼容识别服务</option><option value="local-whisper">本机 Whisper 已有模型</option></select></label><label v-if="config.provider.asrProtocol==='local-whisper'">识别语言<select v-model="config.provider.asrLanguage" aria-label="识别语言"><option value="zh">中文</option><option value="auto">自动识别语言</option><option value="en">英文</option></select></label></div><template v-if="config.provider.asrProtocol==='compatible'"><label class="settings-field">ASR服务地址<input aria-label="ASR服务地址" v-model="config.provider.asrBaseUrl" placeholder="留空沿用文本服务 Base URL"/></label><ModelPicker :disabled="!!busy||settingsSaving" label="ASR模型" :model-value="config.provider.asrModel" :models="discoveries.asr.models" :phase="discoveries.asr.phase" :message="discoveries.asr.message" allow-manual @update:model-value="config.provider.asrModel=$event" @refresh="discover('asr')" @cancel="cancelDiscovery('asr')"/></template><template v-if="config.provider.asrProtocol==='local-whisper'"><label class="settings-field">Python解释器路径<input v-model="config.provider.asrPythonPath" placeholder="已安装faster-whisper的python.exe完整路径"/></label><label class="settings-field">本地Whisper模型目录<input v-model="config.provider.asrModelPath" placeholder="含model.bin、config.json和tokenizer.json的目录"/></label><ModelPicker :disabled="!!busy||settingsSaving" fixed label="本地 Whisper 环境" :models="discoveries.asr.models" :phase="discoveries.asr.phase" :message="discoveries.asr.message" @refresh="discover('asr')" @cancel="cancelDiscovery('asr')"/><p class="hint">只检查已有模型目录，文件齐备不等于已验证生成。</p><button :disabled="!!busy" @click="checkAsr">保存并检查本地模型</button></template></div>
      <div class="settings-form-section"><h3>独立能力服务桥</h3><p class="hint">填入已部署并支持对应能力的服务地址。</p><label class="settings-field">视频接入方式<select v-model="config.provider.avatarProtocol" aria-label="视频接入方式"><option value="compatible">兼容口型服务桥</option><option value="comfy-h3">ComfyUI 本地 H3</option><option value="musetalk-local">MuseTalk 本地口型</option></select></label><template v-if="config.provider.avatarProtocol==='musetalk-local'"><label class="settings-field">本地口型环境路径<input v-model="config.provider.musetalkHome" :placeholder="localModelRoot+'/musetalk-1.5'" aria-label="本地口型环境路径"/></label><button :disabled="!!busy" @click="checkLocalLipSync">检查本地口型环境</button><p class="hint">使用形象原动作和背景，生成对应配音的新口型。支持1至600秒单形象和多镜头，素材不足时往返复用动作；多镜头按首镜头画幅等比补边；实际口型、牙齿及嘴周效果请检查。</p></template><label v-else class="settings-field">{{config.provider.avatarProtocol==='comfy-h3'?'ComfyUI 本机地址':'数字人口型生成接口'}}<input v-model="config.provider.avatarUrl" :placeholder="config.provider.avatarProtocol==='comfy-h3'?'http://127.0.0.1:8188':'填写实际口型服务的完整提交地址'" aria-label="视频生成服务地址"/></label><p v-if="config.provider.avatarProtocol==='comfy-h3'" class="hint">使用已有 H3 权重，支持单形象、长片分段和多镜头生成。人物画面重新生成，原驱动音轨用于最终封装；已完成本地成片与导出验证，连续口型、听感和参考效果仍待验收。</p><div v-if="config.provider.ttsProtocol!=='windows'" class="two-fields"><label>经典模型ID（选填）<input v-model="config.provider.ttsClassicModel" placeholder="留空使用通用TTS模型"/></label><label>快速模型ID（选填）<input v-model="config.provider.ttsFastModel" placeholder="留空使用通用TTS模型"/></label></div><label class="settings-field">自主音色环境路径<input v-model="config.provider.voiceDesignHome" aria-label="自主音色环境路径" :placeholder="localModelRoot+'/qwen3-tts-voice-design'"/></label><button :disabled="!!busy" @click="checkVoiceDesign">检查自主音色环境</button><p class="hint">在声音管理中打开“设计新音色”，通过文字描述生成并试听，保存后可作为本地配音参考。</p><label class="settings-field">声音克隆训练接口<input v-model="config.provider.cloneUrl" placeholder="填写克隆服务桥的完整地址"/></label><div class="link-extract-settings"><h3>分享链接提取</h3><label class="settings-field">链接提取方式<select v-model="extractProtocol" aria-label="链接提取方式"><option value="local">本地解析与语音识别</option><option value="browser-session">抖音浏览器会话解析</option><option value="bridge">外部提取服务</option></select></label><template v-if="extractProtocol==='local'"><label class="settings-field">链接解析 Python<input v-model="config.provider.extractPythonPath" aria-label="链接解析Python路径" placeholder="已安装Python解释器的完整路径"/></label><label class="settings-field">yt-dlp 包目录<input v-model="config.provider.extractPackagePath" aria-label="yt-dlp 包目录" placeholder="包含yt_dlp文件夹的目录"/></label><button :disabled="!!busy" @click="checkLinkExtractor">保存并检查链接解析器</button><p class="hint">下载单条视频的真实音轨，使用上方配置的语音识别提取正文。登录或平台验证失败会显示原因，可改用本地文件导入。</p></template><template v-else-if="extractProtocol==='browser-session'"><button :disabled="!!busy" @click="openExtractBrowser">打开抖音解析窗口</button><p class="hint">使用独立持久化浏览器会话完成抖音验证或登录，再回到工作台提取。会话只在解析时导出到临时文件，解析结束立即删除。</p></template><label v-else class="settings-field">分享链接提取接口<input v-model="config.provider.extractUrl" placeholder="填写链接解析与提取文案接口地址"/></label></div><label class="settings-field">账号主页文案采集接口<input v-model="config.provider.brainUrl" aria-label="账号主页文案采集接口" placeholder="选填，填写返回name和samples的真实文案采集服务"/></label><p class="hint">此接口仅负责采集真实文案样本，风格分析仍使用当前文本模型；未配置时可在IP大脑导入本地学习样本。</p></div>
       </details>
       <div class="settings-footer"><button class="primary" :disabled="!!busy" @click="save">保存设置</button></div>
    </template>
    <template v-else-if="tab==='prompts'"><PromptManager/></template>
    <template v-else-if="tab==='learning'"><CreativeLearning global/></template>
    <template v-else-if="tab==='data'">
      <div class="settings-form-section"><h3>数据备份与恢复</h3><button class="primary" :disabled="!!busy" @click="backup"><I name="Download"/>导出备份</button><p class="hint">复制任务、素材文件与执行记录，逐个计算校验值，不包含API Key。</p><p class="hint">备份保存到本地数据目录的backups文件夹，历史发布包需另外保留。</p></div>
      <div class="settings-form-section"><label class="settings-field">恢复备份文件夹<div class="inline"><input v-model="restorePath" placeholder="包含manifest.json的备份文件夹绝对路径"/><button v-if="desktop" @click="restoreDirectory">选择文件夹</button></div></label><button :disabled="!!busy||!restorePath.trim()" @click="restoreDialog=true">恢复任务与素材</button><p class="hint">恢复前自动保存当前数据副本。保留当前模型连接、密钥、输出目录和媒体工具路径。</p></div>
      <div class="settings-form-section"><h3>查看输出文件</h3><button @click="desktop?desktop.openOutput():showDialog('输出目录',config.outputDir||'项目 data/outputs 目录')"><I name="FolderOpen"/>打开目录</button><p class="hint">打开剪辑视频、封面和发布包所在目录</p></div><div class="data-counts"><p>创作任务：{{state.drafts.length}}</p><p>素材文件：{{state.assets.length}}</p><p>执行记录：{{state.runs.length}}</p></div>
    </template>
    <div v-else class="version-card"><span class="brand-symbol"><I name="Play" :size="28"/></span><h2>超级IP智能体</h2><strong>本地开发版 0.1.1</strong><p class="hint">参考界面版本：轻语IP 8.4.0</p><p>当前没有配置在线更新服务。</p></div>
  </div></article>
</div>
<Modal v-if="restoreDialog" title="确认恢复备份" @close="restoreDialog=false"><p>恢复将替换当前任务、资源列表及执行记录，并复制备份中的素材。当前数据会先保存为恢复前副本。</p><p class="hint">{{restorePath}}</p><template #footer><button @click="restoreDialog=false">取消</button><button class="primary" @click="restore">确认恢复</button></template></Modal>
<Modal v-if="leaveDialog" title="设置尚未保存" :close-disabled="leaveSaving" @close="resolveLeave(false)"><p>当前设置有未保存的修改。保存成功后再离开；选择放弃将丢弃本页尚未保存的输入。</p><p class="hint">模型设置与本地启动配置分别保存，密钥仅在明确保存时提交。</p><p v-if="leaveError" role="alert">{{leaveError}}</p><template #footer><button :disabled="leaveSaving" @click="resolveLeave(false)">继续编辑</button><button :disabled="leaveSaving" @click="resolveLeave(true)">放弃修改</button><button class="primary" :disabled="leaveSaving||!!busy||settingsSaving||!!(environmentEditor?.dirty&&environmentEditor?.blocked)" @click="saveAndLeave">{{leaveSaving?'正在保存…':'保存并离开'}}</button></template></Modal>
</section>
</template>
<style scoped>
.usage-limit-error{color:#ffc3b6;line-height:1.7;overflow-wrap:anywhere}.usage-limit-settings input[aria-invalid=true]{border-color:#c38476}.usage-limit-settings input:focus-visible{outline:2px solid #d9b2ff;outline-offset:3px}
.key-recovery-warning{margin:0 0 12px;padding:10px 12px;border:1px solid #b96878;border-radius:8px;color:#ffd0d2;background:rgba(185,104,120,.14);line-height:1.6}
.key-instruction{margin:10px 0 0;padding:10px 12px;border-left:3px solid var(--primary,#d48ab6);border-radius:0 6px 6px 0;background:color-mix(in srgb,var(--primary,#d48ab6) 9%,transparent);color:var(--text);font-size:12px;line-height:1.7;overflow-wrap:anywhere}
.text-role-heading{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:12px}.text-role-heading h3{margin:0}.text-role-heading .check-row{margin:0;min-height:36px}.text-role-flow{display:flex;align-items:center;flex-wrap:wrap;gap:6px 10px;margin:14px 0 8px;padding:10px 12px;border:1px solid var(--border);border-radius:8px;background:color-mix(in srgb,var(--panel,#202638) 72%,transparent);font-size:13px;line-height:1.5}.text-role-flow span{font-weight:600}.text-role-flow b{color:var(--muted);font-weight:400}.text-role-section{border-top:1px solid var(--border);padding:20px 0;min-width:0}.text-role-section h4{margin:0 0 14px;font-size:14px;line-height:1.6}.text-role-section h4 small{display:block;margin-top:3px;color:var(--muted);font-size:12px;font-weight:400;line-height:1.6}.text-role-preset-button{display:block;margin-top:8px}.text-role-fields{grid-template-columns:minmax(150px,.55fr) minmax(0,1fr) minmax(0,1fr);margin-bottom:14px;align-items:start}.text-role-fields>label{min-width:0}.text-role-fields input,.text-role-fields select,.text-role-token-field input{width:100%;min-width:0}.text-role-token-field{max-width:440px;min-width:0;margin:0 0 14px}.text-role-token-hint{display:block;margin-top:6px;line-height:1.6;overflow-wrap:anywhere}.text-role-error{display:block;min-height:22px;line-height:1.6;font-size:12px;color:var(--danger,#ffc3b6);overflow-wrap:anywhere}.text-role-fallback{margin:0 0 14px}.text-role-fields input[aria-invalid=true],.text-role-token-field input[aria-invalid=true]{border-color:var(--danger,#c38476)}.text-role-fields input:focus-visible,.text-role-token-field input:focus-visible{outline:2px solid var(--primary);outline-offset:3px}
.text-role-validation{border-left:3px solid var(--danger,#c38476);padding:12px 16px;margin:16px 0;line-height:1.7;overflow-wrap:anywhere}.text-role-validation h4{font-size:14px;margin:0}.text-role-validation ul{padding-left:20px;margin:8px 0 0}.text-role-validation a{color:var(--text);text-decoration:underline;text-underline-offset:3px}.text-role-validation:focus-visible{outline:2px solid var(--primary);outline-offset:3px}
.text-role-model-picker{margin:0 0 18px;min-width:0}
@media(max-width:1150px){.text-role-fields{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}}@media(max-width:720px){.text-role-fields{grid-template-columns:minmax(0,1fr)}}
</style>
