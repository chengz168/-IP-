import {createProtocolDrafts,modelGroups} from './model-settings.mjs';
import {keyChanges} from './provider-key-drafts.mjs';

// Codex 入口的默认版本；实际可用版本仍以服务返回的模型清单为准。
export const CODEX_DEFAULT_MODEL='gpt-6.2-sol';

const roles={copy:['文案生成','textCopy'],review:['审核优化','textReview'],reasoning:['结构推理','textReasoning']};
 const protocols={
  text:[['compatible','云端 / 自有兼容接口'],['openai-responses','OpenAI Responses（Codex）'],['anthropic','Claude 原生接口'],['ollama','本地 Ollama']],
 vision:[['compatible','云端 / 自有兼容接口'],['ollama','本地 Ollama']],
 tts:[['compatible','云端 / 自有兼容语音'],['voicestudio-local','本地 VoiceStudio'],['indextts-local','本地 IndexTTS'],['comfy-tts-local','本地 ComfyUI · TTS'],['windows','本地系统音色']],
 asr:[['compatible','云端 / 自有兼容识别'],['local-whisper','本地 Whisper']],
 video:[['compatible','远程 / 自有口型服务桥'],['comfy-h3','本地 ComfyUI · H3'],['musetalk-local','本地 MuseTalk']],
 storyImage:[['comfy','本地 ComfyUI · SDXL / Z-Image'],['compatible','云端兼容图片接口']],
 storyVideo:[['comfy-h3','本地 ComfyUI · H3'],['comfy-wan22','本地 ComfyUI · Wan2.2'],['bridge','云端视频服务桥']]
};
const localProtocols=new Set(['ollama','voicestudio-local','indextts-local','comfy-tts-local','windows','local-whisper','comfy','comfy-h3','comfy-wan22','musetalk-local']);
const textFields=['protocol','baseUrl','model','maxTokens'];
const copyFields=(object,fields)=>Object.fromEntries(fields.filter(key=>object[key]!==undefined).map(key=>[key,object[key]]));
const storyFields={
 storyImage:['storyImageProtocol','storyImageBaseUrl','storyImageModel','storyImageArchitecture','storyImageZUnet','storyImageZClip','storyImageZVae','storyImageReferenceFit','storyImageDenoise','storyImagePromptLanguage'],
 storyVideo:['storyVideoProtocol','storyVideoBaseUrl','storyVideoModel','storyReferenceVideoModel','storyWanModel','storyWanClip','storyWanVae']
};

// 设置卡片只展示草稿与已保存路由；历史调用仍由原任务的凭据决定。
export function modelCenterRoleState(provider,key,{savedProvider=null,capabilityKeys={},keyDrafts={},keyRecovery=''}={}){
 const role=provider.textRoles?.[key]||{},scope=roles[key]?.[1],draft=keyDrafts[scope];
 const fieldsReady=value=>Boolean(String(value?.model||'').trim()&&String(value?.baseUrl||'').trim());
 const credentialReady=role.protocol==='ollama'||(draft?.action==='set'?Boolean(String(draft.value||'').trim()):draft?.action==='clear'?false:capabilityKeys[scope]===true);
 const recoveryPending=Boolean(keyRecovery)&&role.protocol!=='ollama'&&!credentialReady;
 const configured=fieldsReady(role)&&credentialReady,enabled=provider.textRoles?.enabled===true;
 const signature=value=>JSON.stringify([value?.protocol||'compatible',String(value?.baseUrl||'').trim(),String(value?.model||'').trim(),String(value?.maxTokens||'')]);
 const changed=!savedProvider||enabled!==(savedProvider.textRoles?.enabled===true)||signature(role)!==signature(savedProvider.textRoles?.[key])||draft?.action&&draft.action!=='keep';
 const routeLabel=!enabled?'角色链未启用':!configured?'待配置':changed?'待保存':'已保存配置';
 const routeMessage=!enabled?'角色链未启用，此角色草稿不会接管对应请求。':
  !configured?'请补齐角色的地址、模型和独立密钥；本地 Ollama 无需云端密钥。':
  changed?'此角色有未保存修改，保存后才用于后续新请求。':'角色配置已保存，服务可用性和实际模型调用仍需单独核验。';
 const keyLabel=credentialReady?'密钥已配置':recoveryPending?'密钥恢复待处理':'密钥待配置';
 const keyMessage=recoveryPending
  ?'旧服务密钥无法解密，恢复备份已保留；请在当前工作区重新填写并保存此角色的独立密钥。'
  :credentialReady?'此角色密钥已保存；服务连接与模型可用性需单独检查。':
   role.protocol==='ollama'?'本地 Ollama 不需要云端密钥。':'该角色独立密钥未配置，请填写并保存后再连接或调用。';
 let savedMessage='尚未读取已保存路由，请以工作流调用记录为准。';
 if(savedProvider){
  const saved=savedProvider.textRoles?.[key],fallback='默认文本或提示词模型（默认：'+(savedProvider.model||'尚未配置')+'）';
  savedMessage=savedProvider.textRoles?.enabled!==true?'当前已保存：角色链未启用，使用'+fallback+'。':
   !fieldsReady(saved)?'当前已保存：此角色未配置，回退'+fallback+'。':
   '当前已保存：'+saved.model+(saved.protocol!=='ollama'&&capabilityKeys[scope]!==true?'；独立密钥尚未配置，请补齐后再调用。':'；实际请求以任务调用记录为准。');
 }
 return {configured,routeLabel,routeMessage,savedMessage,keyLabel,keyMessage,recoveryPending};
}

export function modelCenterGroups(p={}){
 const make=(key,capability,label,protocol,model,endpoint,configured,extra={})=>{
  let origin=localProtocols.has(protocol)?'本地':'远程';
  // 兼容协议可能连接本机桥，协议本身不能证明服务部署在云端。
  try{if(['localhost','127.0.0.1','[::1]'].includes(new URL(endpoint).hostname))origin='本地';}catch{}
  return {key,capability,label,protocol,model:String(model||''),endpoint:String(endpoint||''),configured:configured??Boolean(model&&endpoint),origin,options:protocols[capability],...extra};
 };
 const text=Object.entries(roles).map(([key,[label,scope]])=>{
  const role=p.textRoles?.[key]||{};
  return make(key,'text',label,role.protocol||'compatible',role.model,role.baseUrl,undefined,{scope,role:key,inactive:p.textRoles?.enabled!==true});
 });
  text.push(make('default','text','默认文本模型',p.textProtocol||'compatible',p.model,p.baseUrl,undefined,{scope:'text',options:protocols.text}));
 const ttsProtocol=p.ttsProtocol||'compatible',asrProtocol=p.asrProtocol||'compatible',videoProtocol=p.avatarProtocol||'compatible';
 const ttsModel=ttsProtocol==='windows'?p.systemVoice:ttsProtocol==='voicestudio-local'?p.voiceStudioModel:ttsProtocol==='indextts-local'?'IndexTTS-2.5':ttsProtocol==='comfy-tts-local'?(p.comfyTtsModel||p.ttsModel):p.ttsModel;
 const ttsEndpoint=ttsProtocol==='windows'?'本机系统音色':ttsProtocol==='voicestudio-local'?p.voiceStudioBaseUrl:ttsProtocol==='indextts-local'?p.indexttsHome:ttsProtocol==='comfy-tts-local'?(p.comfyTtsBaseUrl||'http://127.0.0.1:8188'):p.ttsBaseUrl||p.baseUrl;
 const videoModel=videoProtocol==='comfy-h3'?'H3':videoProtocol==='musetalk-local'?'MuseTalk':'口型服务桥';
 const imageProtocol=p.storyImageProtocol||'comfy',imageArchitecture=p.storyImageArchitecture||'sdxl';
 // Z-Image 权重只属于本地 ComfyUI；云端协议始终展示用户填写的云端模型 ID。
 const localZImage=imageProtocol==='comfy'&&imageArchitecture==='z-image-turbo';
 const imageModel=localZImage?p.storyImageZUnet:p.storyImageModel;
 // 云端地址为空时保持未配置，避免模型中心误显示本地 ComfyUI 地址。
 const imageEndpoint=imageProtocol==='comfy'?(p.storyImageBaseUrl||'http://127.0.0.1:8188'):(p.storyImageBaseUrl||'');
 const storyVideoProtocol=p.storyVideoProtocol||'comfy-h3';
 const storyVideoModel=storyVideoProtocol==='comfy-wan22'?p.storyWanModel:storyVideoProtocol==='comfy-h3'?p.storyVideoModel:p.storyVideoModel;
 // 只有本地 ComfyUI 路由允许使用默认回环地址；云端桥接必须显式填写地址。
 const storyVideoEndpoint=storyVideoProtocol==='comfy-h3'||storyVideoProtocol==='comfy-wan22'
  ? (p.storyVideoBaseUrl||'http://127.0.0.1:8188')
  : (p.storyVideoBaseUrl||'');
 return [
  {key:'text',label:'文本',description:'生成、审核、推理与默认回退；角色启用开关在下方详细设置。',slots:text},
  {key:'vision',label:'视觉',description:'素材识别、非口播构图与视觉标记',slots:[
   make('vision','vision','素材视觉标记',p.visionProtocol||'ollama',p.visionModel,p.visionBaseUrl||p.baseUrl,undefined,{scope:'vision'}),
   make('storyImage','storyImage','非口播图片生成',imageProtocol,imageModel,imageEndpoint,Boolean(imageModel&&imageEndpoint),{scope:'storyImage',keyScope:'image',storyKind:'image',architecture:imageArchitecture})
  ]},
  {key:'tts',label:'语音合成',description:'配音服务与本地音色',slots:[make('tts','tts','语音合成',ttsProtocol,ttsModel,ttsEndpoint,Boolean(ttsEndpoint&&ttsModel&&(ttsProtocol!=='voicestudio-local'||p.voiceStudioVoice)),{scope:'tts'})]},
  {key:'asr',label:'语音识别',description:'音频转写与时间轴识别',slots:[make('asr','asr','语音识别',asrProtocol,asrProtocol==='local-whisper'?p.asrModelPath:p.asrModel,asrProtocol==='local-whisper'?p.asrPythonPath:p.asrBaseUrl||p.baseUrl,undefined,{scope:'asr'})]},
  {key:'video',label:'视频',description:'非口播视频、人物口型与 H3 接入',slots:[
   make('storyVideo','storyVideo','非口播视频生成',storyVideoProtocol,storyVideoModel,storyVideoEndpoint,Boolean(storyVideoModel&&storyVideoEndpoint),{scope:'storyVideo',keyScope:'video',storyKind:'video'}),
   make('video','video','数字人口型',videoProtocol,videoModel,videoProtocol==='musetalk-local'?p.musetalkHome:p.avatarUrl,undefined,{scope:'video',keyScope:'avatar'})
  ]}
 ];
}

export function createModelCenterSources(ordinary=createProtocolDrafts()){
 const memory=new Map();
 return {
  switch(provider,key,protocol){
   const slot=modelCenterGroups(provider).flatMap(group=>group.slots).find(item=>item.key===key);
   if(!slot||!slot.options.some(([id])=>id===protocol))throw Error('不支持的模型来源');
   if(slot.protocol===protocol)return;
   if(roles[key]){
    const role=provider.textRoles[key]||{};
    memory.set(key+':'+slot.protocol,{...role});
    const nextRole={...(memory.get(key+':'+protocol)||role),protocol};
    if(protocol==='openai-responses'&&!String(nextRole.model||'').trim())nextRole.model=CODEX_DEFAULT_MODEL;
    provider.textRoles[key]=nextRole;
   }else if(key==='video'){
    const fields=['avatarUrl','musetalkHome'];
    memory.set(key+':'+slot.protocol,copyFields(provider,fields));
    const saved=memory.get(key+':'+protocol);
    if(saved)for(const field of fields){if(saved[field]===undefined)delete provider[field];else provider[field]=saved[field];}
    provider.avatarProtocol=protocol;
   }else if(storyFields[key]){
    const fields=storyFields[key];
    memory.set(key+':'+slot.protocol,copyFields(provider,fields));
    const saved=memory.get(key+':'+protocol);
    if(saved)for(const field of fields){if(saved[field]===undefined)delete provider[field];else provider[field]=saved[field];}
    provider[key==='storyImage'?'storyImageProtocol':'storyVideoProtocol']=protocol;
   }else ordinary.switch(provider,key==='default'?'text':key,protocol);
  },
  clear(){ordinary.clear();memory.clear();}
 };
}

export function modelCheckPayload(slot,provider,keyDrafts,{requestId,changeKey=false,globalKey=''}={}){
 if(slot.storyKind)return {requestId,capability:'story',storyKind:slot.storyKind,provider:copyFields(provider,storyFields[slot.key]||[]),timeoutMs:12000};
 if(slot.capability==='video')return null;
 const local=localProtocols.has(slot.protocol)||slot.origin==='本地';
 const localBridge=slot.protocol==='compatible'&&slot.origin==='本地';
 // 兼容桥会在后端沿用已存密钥，回环地址必须显式清空本次临时凭据。
 const keyScope=slot.keyScope||slot.scope;
 const capabilityKeys=localBridge?{[keyScope]:''}:local?{}:keyChanges(keyDrafts,{validate:true,only:keyScope});
 const draft=slot.role?{textRoles:{[slot.role]:copyFields(provider.textRoles?.[slot.role]||{},textFields)}}:
  copyFields(provider,[...new Set([...modelGroups[slot.capability].fields,modelGroups[slot.capability].protocol,'baseUrl'])]);
 return {requestId,capability:slot.capability,...(slot.role?{role:slot.role}:{}),provider:draft,capabilityKeys,timeoutMs:12000,
  ...(localBridge&&!slot.role?{changeKey:true,key:''}:!local&&!slot.role&&changeKey?{changeKey:true,key:globalKey}:{})};
}

export function modelRuntimeSummary(runs=[],workflowJobs=[]){
 const entries=[...(Array.isArray(runs)?runs:[]),...(Array.isArray(workflowJobs)?workflowJobs:[])];
 return {active:entries.filter(item=>['running','queued','stopping'].includes(item.status)).length,unknown:entries.filter(item=>item.status==='unknown').length};
}
