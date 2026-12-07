const {test}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const vue=require('vue'),sfc=require('@vue/compiler-sfc'),{compile}=require('@vue/compiler-dom'),{renderToString}=require('@vue/server-renderer');
const clone=value=>JSON.parse(JSON.stringify(value));

function compileSetup(relative,context,props){
 const filename=path.resolve(__dirname,'..',relative),{descriptor,errors}=sfc.parse(fs.readFileSync(filename,'utf8'),{filename});assert.deepEqual(errors,[]);
 const script=sfc.compileScript(descriptor,{id:'text-role-settings'}),code=script.content.replace(/^import .*;\r?\n/gm,'').replace('export default','return');
 const scope=vue.effectScope(),component=new Function(...Object.keys(context),code)(...Object.values(context)),vm=scope.run(()=>component.setup(props,{expose(){},emit(){}}));
 return {vm,descriptor,filename,dispose:()=>scope.stop()};
}
async function settingsFixture(t,options={}){
 const helpers=Object.assign({},...await Promise.all(['provider-key-drafts','model-settings','model-center','typography','themes','release-ui'].map(name=>import('../src/'+name+'.mjs'))));
 const provider={textProtocol:'ollama',baseUrl:'http://127.0.0.1:11434/v1',model:'existing-local-model',...options.provider};
 const state=vue.ref({settings:{theme:'default',fontSize:'comfortable',view:'new',provider,localEnvironment:{autoStart:true}},keyConfigured:true,capabilityKeyConfigured:{text:true,...options.configured},drafts:[],assets:[],runs:[]});
 const initial=clone(state.value),calls=[],messages=[];let guard,unmount;
 const call=async(action,payload)=>{calls.push({action,payload:clone(payload)});if(options.call)return options.call(action,payload,state);return true;};
 const studio={state,busy:vue.ref(''),act:async(_,work)=>work(),notify:message=>messages.push(message),showDialog(){},refresh:async()=>{},registerPageLeaveGuard:value=>{guard=value;return()=>{};}};
 const f=compileSetup('src/views/SettingsView.vue',{computed:vue.computed,inject:()=>studio,ref:vue.ref,watch:vue.watch,nextTick:vue.nextTick,onBeforeUnmount(fn){unmount=fn;},I:{},call,Modal:{},PromptManager:{},ModelPicker:{},ModelManagementPanel:{},CapabilityKeys:options.CapabilityKeys||{},LocalEnvironment:{},ActivationDialog:{},CreativeLearning:{},window:{studio:{}},...helpers},{initialTab:'models'});
 t.after(()=>{unmount?.();f.dispose();});return {...f,state,initial,calls,messages,guard:()=>guard,unmount:()=>unmount?.()};
}
function fillRoles(f,{keys=true}={}){
 f.vm.config.value.provider.textRoles.enabled=true;
 for(const {id,scope} of f.vm.textRoleDefinitions){
  f.vm.config.value.provider.textRoles[id]={baseUrl:'https://gateway.example.invalid/v1',model:'gateway-provided-'+id};
  if(keys)f.vm.keyDrafts.value[scope]={action:'set',value:'test-role-credential',error:''};
 }
}
async function renderKeys(t,overrides={}){
 const keys=await import('../src/provider-key-drafts.mjs'),props=vue.reactive({drafts:keys.createKeyDrafts(),configured:{},globalConfigured:true,encrypted:false,embedded:true,scopes:['textReview'],...overrides});
 const f=compileSetup('src/components/CapabilityKeys.vue',{computed:vue.computed},props);t.after(f.dispose);
 const render=new Function('Vue',compile(f.descriptor.template.content,{mode:'function',prefixIdentifiers:true}).code)(vue);
 return {props,vm:f.vm,html:await renderToString(vue.createSSRApp({setup:()=>({...vue.toRefs(props),...f.vm}),render}))};
}
async function settingsTree(f,components={}){
 const render=new Function('Vue',compile(f.descriptor.template.content,{mode:'function',prefixIdentifiers:true}).code)(vue),stub={render:()=>null};
 let tree;
 await renderToString(vue.createSSRApp({components:{I:stub,LocalEnvironment:stub,CapabilityKeys:components.CapabilityKeys||stub,ModelPicker:stub,ModelManagementPanel:stub,Modal:stub,PromptManager:stub,ActivationDialog:stub,CreativeLearning:stub},setup:()=>({...f.vm}),render(...args){tree=render.call(this,...args);return tree;}}));
 return tree;
}
async function capabilityKeyNodes(f){
 const render=new Function('Vue',compile(f.descriptor.template.content,{mode:'function',prefixIdentifiers:true}).code)(vue);
 const received=[],stub={render:()=>null},capabilityStub={
  props:['drafts','configured','globalConfigured','encrypted','embedded','scopes','modelHints'],
  setup(props){received.push(props);return()=>null;}
 };
 await renderToString(vue.createSSRApp({components:{I:stub,LocalEnvironment:stub,CapabilityKeys:capabilityStub,ModelPicker:stub,ModelManagementPanel:stub,Modal:stub,PromptManager:stub,ActivationDialog:stub,CreativeLearning:stub},setup:()=>({...f.vm}),render}));
 return received;
}
function findNode(tree,predicate){
 if(!tree||typeof tree!=='object')return;
 if(predicate(tree))return tree;
 for(const child of Array.isArray(tree.children)?tree.children:[]){const found=findNode(child,predicate);if(found)return found;}
}

test('角色表单本地与云端切换恢复各来源地址模型和额度，不覆盖已保存设置',async t=>{
 const f=await settingsFixture(t),before=clone(f.state.value);
 for(const {id,name} of f.vm.textRoleDefinitions){
  const cloud={protocol:'compatible',baseUrl:'https://'+id+'.example.invalid/v1',model:id+'-cloud',maxTokens:'8192'};
  f.vm.config.value.provider.textRoles[id]=clone(cloud);
  const select=findNode(await settingsTree(f),node=>node.type==='select'&&node.props?.['aria-label']===name+'接入方式');
  const choose=value=>select.props.onChange?select.props.onChange({target:{value}}):select.props['onUpdate:modelValue'](value);
  choose('ollama');
  Object.assign(f.vm.config.value.provider.textRoles[id],{baseUrl:'http://127.0.0.1:11434/v1',model:id+'-local',maxTokens:'4096'});
  choose('compatible');assert.deepEqual(clone(f.vm.config.value.provider.textRoles[id]),cloud);
  choose('ollama');assert.equal(f.vm.config.value.provider.textRoles[id].model,id+'-local');
 }
 assert.equal(f.calls.length,0);assert.deepEqual(clone(f.state.value),before);
});

test('Responses自定义输入可填写未列出的模型并在读取期间编辑，列表候选仍校验可选性',async t=>{
 const f=await settingsFixture(t);
 f.vm.config.value.provider.textRoles.reasoning.protocol='openai-responses';
 f.vm.textRoleDiscoveries.value.reasoning={phase:'loading',models:[],message:''};
 const picker=findNode(await settingsTree(f),node=>node.props?.label==='结构推理模型');
 picker.props['onUpdate:modelValue']('service-custom-reasoning',{manual:true});
 assert.equal(f.vm.config.value.provider.textRoles.reasoning.model,'service-custom-reasoning');
 picker.props['onUpdate:modelValue']('',{manual:true});
 assert.equal(f.vm.config.value.provider.textRoles.reasoning.model,'');
 f.vm.textRoleDiscoveries.value.reasoning={phase:'ready',models:[{id:'blocked',disabled:true}],message:''};
 f.vm.selectTextRoleModel('reasoning','blocked');assert.equal(f.vm.config.value.provider.textRoles.reasoning.model,'');
 f.vm.config.value.provider.textRoles.reasoning.protocol='compatible';
 f.vm.selectTextRoleModel('reasoning','not-listed',{manual:true});assert.equal(f.vm.config.value.provider.textRoles.reasoning.model,'');
 assert.equal(f.calls.length,0);
});

test('普通能力模型发现尊重操作与保存锁定，选择器同步禁用且不发请求',async t=>{
 const f=await settingsFixture(t,{provider:{ttsProtocol:'compatible',asrProtocol:'compatible'},call:async(action,payload)=>({requestId:payload.requestId,capability:payload.capability,status:'empty',models:[]})});
 for(const lock of [f.vm.busy,f.vm.settingsSaving]){
  lock.value=lock===f.vm.busy?'受控操作':true;
  const tree=await settingsTree(f);
  for(const label of ['文本模型','视觉模型','TTS模型','ASR模型']){
   assert.equal(findNode(tree,node=>node.props?.label===label)?.props.disabled,true,label+'应禁用');
  }
  for(const {name} of f.vm.textRoleDefinitions){
   assert.equal(findNode(tree,node=>node.type==='select'&&node.props?.['aria-label']===name+'接入方式')?.props.disabled,true,name+'来源应禁用');
  }
  await Promise.all(['text','vision','tts','asr'].map(name=>f.vm.discover(name)));
  assert.equal(f.calls.length,0);
  lock.value=lock===f.vm.busy?'':false;
 }
});

test('VoiceStudio语音来源展示可刷新、切换和手填模型的统一选择器',async t=>{
 const f=await settingsFixture(t,{provider:{ttsProtocol:'voicestudio-local',voiceStudioBaseUrl:'http://127.0.0.1:3900',voiceStudioModel:'omnivoice'}});
 const tree=await settingsTree(f);
 const picker=findNode(tree,node=>node.props?.label==='VoiceStudio模型');
 assert(picker,'VoiceStudio应显示模型选择器');
 assert.equal(picker.props.modelValue??picker.props['model-value'],'omnivoice');
 assert.equal(typeof picker.props['onRefresh'],'function');
 assert.equal(typeof picker.props['onUpdate:modelValue'],'function');
 picker.props['onUpdate:modelValue']('voice-model-v2');
 assert.equal(f.vm.config.value.provider.voiceStudioModel,'voice-model-v2');
 assert.equal(f.calls.length,0);
});

test('兼容 TTS 与 VoiceStudio 切换时地址、模型和音色草稿各自保留并恢复',async t=>{
 const f=await settingsFixture(t,{provider:{
  ttsProtocol:'compatible',ttsBaseUrl:'https://tts.example.invalid/v1',ttsModel:'cloud-model',voice:'cloud-voice',
  voiceStudioBaseUrl:'http://127.0.0.1:3900',voiceStudioModel:'studio-model',voiceStudioVoice:'studio-voice'
 }});
 const choose=async value=>findNode(await settingsTree(f),node=>node.type==='select'&&node.props?.['aria-label']==='语音接入').props.onChange({target:{value}});
 await choose('voicestudio-local');
 assert.equal(f.vm.config.value.provider.voiceStudioBaseUrl,'http://127.0.0.1:3900');
 assert.equal(f.vm.config.value.provider.voiceStudioModel,'studio-model');
 assert.equal(f.vm.config.value.provider.voiceStudioVoice,'studio-voice');
 f.vm.config.value.provider.voiceStudioBaseUrl='http://127.0.0.1:3901';
 f.vm.config.value.provider.voiceStudioModel='studio-model-v2';
 f.vm.config.value.provider.voiceStudioVoice='studio-voice-v2';
 await choose('compatible');
 assert.equal(f.vm.config.value.provider.ttsBaseUrl,'https://tts.example.invalid/v1');
 assert.equal(f.vm.config.value.provider.ttsModel,'cloud-model');
 assert.equal(f.vm.config.value.provider.voice,'cloud-voice');
 await choose('voicestudio-local');
 assert.equal(f.vm.config.value.provider.voiceStudioBaseUrl,'http://127.0.0.1:3901');
 assert.equal(f.vm.config.value.provider.voiceStudioModel,'studio-model-v2');
 assert.equal(f.vm.config.value.provider.voiceStudioVoice,'studio-voice-v2');
 assert.equal(f.calls.length,0);
 assert.deepEqual(clone(f.state.value),f.initial);
});

test('VoiceStudio选择模型或编辑音色 ID 保留已发现列表，只有当前来源地址变更才刷新',async t=>{
 const f=await settingsFixture(t,{provider:{ttsProtocol:'voicestudio-local',voiceStudioBaseUrl:'http://127.0.0.1:3900',voiceStudioModel:'studio-v1',voiceStudioVoice:'voice-v1'},call:async(action,payload)=>action==='cancelModelDiscovery'?true:({
  requestId:payload.requestId,capability:'tts',status:'ready',models:[{id:'studio-v2',capabilities:{tts:'supported'}}],voices:['voice-v2'],voicesAvailable:true
 })});
 await f.vm.discover('tts');
 assert.equal(f.vm.discoveries.value.tts.phase,'ready');
 const picker=findNode(await settingsTree(f),node=>node.props?.label==='VoiceStudio模型');
 picker.props['onUpdate:modelValue']('studio-v2');
 await vue.nextTick();
 assert.equal(f.vm.config.value.provider.voiceStudioModel,'studio-v2');
 assert.equal(f.vm.discoveries.value.tts.phase,'ready');
 assert.equal(f.vm.discoveries.value.tts.models[0].id,'studio-v2');
 const voicePicker=findNode(await settingsTree(f),node=>node.props?.label==='VoiceStudio音色');
 assert(voicePicker,'VoiceStudio应显示音色选择器');
 voicePicker.props['onUpdate:modelValue']('voice-v2');
 assert.equal(f.vm.config.value.provider.voiceStudioVoice,'voice-v2');
 assert.equal(f.vm.discoveries.value.tts.voices[0],'voice-v2');
 f.vm.config.value.provider.voiceStudioVoice='voice-v2';
 f.vm.config.value.provider.ttsBaseUrl='https://unrelated.example.invalid/v1';
 await vue.nextTick();
 assert.equal(f.vm.discoveries.value.tts.phase,'ready');
 assert.equal(f.calls.filter(item=>item.action==='cancelModelDiscovery').length,0);
 f.vm.config.value.provider.voiceStudioBaseUrl='http://127.0.0.1:3901';
 assert.equal(f.vm.discoveries.value.tts.phase,'idle');
 assert.equal(f.vm.discoveries.value.tts.models.length,0);
});

test('VoiceStudio地址、手填模型和音色 ID 保存失败时保留，成功请求携带完整草稿',async t=>{
 let fail=true;
 const f=await settingsFixture(t,{provider:{ttsProtocol:'voicestudio-local',voiceStudioBaseUrl:'http://127.0.0.1:3900',voiceStudioModel:'saved-model',voiceStudioVoice:'saved-voice'},call:async(action)=>{
  if(action==='saveSettings'&&fail)throw Error('受控保存失败');
  return true;
 }});
 Object.assign(f.vm.config.value.provider,{voiceStudioBaseUrl:'http://127.0.0.1:3901',voiceStudioModel:'manual-model-v3',voiceStudioVoice:'voice-id-v3'});
 assert.equal(await f.vm.save(),false);
 for(const [field,value] of [['voiceStudioBaseUrl','http://127.0.0.1:3901'],['voiceStudioModel','manual-model-v3'],['voiceStudioVoice','voice-id-v3']])assert.equal(f.vm.config.value.provider[field],value);
 assert(f.messages.some(message=>message.includes('受控保存失败')));
 fail=false;
 assert.equal(await f.vm.save(),true);
 const payload=f.calls.filter(item=>item.action==='saveSettings').at(-1).payload;
 for(const [field,value] of [['voiceStudioBaseUrl','http://127.0.0.1:3901'],['voiceStudioModel','manual-model-v3'],['voiceStudioVoice','voice-id-v3']])assert.equal(payload.provider[field],value);
});

test('VoiceStudio模型发现加载和错误态不清空当前模型或音色输入',async t=>{
 let resolve;
 const f=await settingsFixture(t,{provider:{ttsProtocol:'voicestudio-local',voiceStudioBaseUrl:'http://127.0.0.1:3900',voiceStudioModel:'saved-model',voiceStudioVoice:'saved-voice'},call:async(action)=>action==='cancelModelDiscovery'?true:new Promise(done=>{resolve=done;})});
 const pending=f.vm.discover('tts');
 await Promise.resolve();
 assert.equal(f.vm.discoveries.value.tts.phase,'loading');
 assert.equal(f.vm.config.value.provider.voiceStudioModel,'saved-model');
 assert.equal(f.vm.config.value.provider.voiceStudioVoice,'saved-voice');
 resolve({requestId:f.calls[0].payload.requestId,capability:'tts',status:'error',error:{message:'VoiceStudio 服务不可用'},models:[]});
 await pending;
 assert.equal(f.vm.discoveries.value.tts.phase,'error');
 assert.match(f.vm.discoveries.value.tts.message,/VoiceStudio 服务不可用/);
 assert.equal(f.vm.config.value.provider.voiceStudioModel,'saved-model');
 assert.equal(f.vm.config.value.provider.voiceStudioVoice,'saved-voice');
});

test('普通能力校验提示变化不取消在途发现，成功回包仍进入当前列表',async t=>{
 let resolve,payload;
 const f=await settingsFixture(t,{call:async(action,input)=>action==='cancelModelDiscovery'?true:new Promise(done=>{resolve=done;payload=input;})});
 const pending=f.vm.discover('text');await Promise.resolve();await Promise.resolve();
 f.vm.keyDrafts.value.text.error='仅更新展示文案';
 assert.equal(f.vm.discoveries.value.text.phase,'loading');
 resolve({requestId:payload.requestId,capability:'text',status:'ready',models:[{id:'existing-local-model'}]});
 await pending;
 assert.equal(f.vm.discoveries.value.text.phase,'ready');
 assert.equal(f.calls.filter(item=>item.action==='cancelModelDiscovery').length,0);
});

test('保存等待期间新输入的密钥和模型草稿保留，已提交快照不冒充新输入已保存',async t=>{
 let finish;
 const f=await settingsFixture(t,{call:async()=>new Promise(resolve=>finish=resolve)});
 f.vm.key.value='submitted-global';f.vm.changeKey.value=true;
 f.vm.keyDrafts.value.text={action:'set',value:'submitted-text',error:''};
 const pending=f.vm.save();await Promise.resolve();
 f.vm.key.value='next-global';
 f.vm.keyDrafts.value.text.value='next-text';
 f.vm.keyDrafts.value.vision={action:'set',value:'next-vision',error:''};
 f.vm.config.value.provider.model='next-model';
 finish(true);assert.equal(await pending,true);
 assert.equal(f.vm.key.value,'next-global');assert.equal(f.vm.changeKey.value,true);
 assert.equal(f.vm.keyDrafts.value.text.value,'next-text');assert.equal(f.vm.keyDrafts.value.vision.value,'next-vision');
 assert.equal(f.vm.config.value.provider.model,'next-model');assert.equal(f.vm.savedModelProvider.value.model,'existing-local-model');
 assert.equal(f.vm.settingsDirty.value,true);
 assert.equal(f.calls[0].payload.key,'submitted-global');assert.equal(f.calls[0].payload.capabilityKeys.text,'submitted-text');
});

test('保存并离开期间出现新输入时留在设置页，避免已保留的新草稿随离开丢失',async t=>{
 let finish;
 const f=await settingsFixture(t,{call:async()=>new Promise(resolve=>finish=resolve)});
 f.vm.config.value.provider.model='submitted-model';
 const leaving=f.guard()(),saving=f.vm.saveAndLeave();await Promise.resolve();
 f.vm.keyDrafts.value.text={action:'set',value:'next-credential',error:''};
 finish(true);await saving;
 assert.equal(f.vm.leaveDialog.value,true);
 assert.match(f.vm.leaveError.value,/新修改.*保存/);
 assert.equal(f.vm.keyDrafts.value.text.value,'next-credential');assert.equal(f.vm.settingsDirty.value,true);
 f.vm.resolveLeave(false);assert.equal(await leaving,false);
});

test('旧设置保持默认文本来源，三角色不预填地址或模型且不修改已保存配置',async t=>{
 const f=await settingsFixture(t);
 assert.equal(f.vm.config.value.provider.textRoles.enabled,false);
  for(const {id} of f.vm.textRoleDefinitions)assert.deepEqual(clone(f.vm.config.value.provider.textRoles[id]),{protocol:'compatible',baseUrl:'',model:'',maxTokens:''});
 assert.equal(f.vm.config.value.provider.model,'existing-local-model');assert(!f.vm.settingsDirty.value);assert.deepEqual(clone(f.state.value),f.initial);assert.equal(f.calls.length,0);
});

test('模型中心来源切换复用设置草稿，恢复角色与默认文本来源且不调用保存',async t=>{
 const f=await settingsFixture(t),saved=clone(f.state.value);
 f.vm.config.value.provider.textRoles.copy={protocol:'compatible',baseUrl:'https://copy.example.invalid/v1',model:'cloud-copy',maxTokens:'8192'};
 f.vm.switchManagedSource({key:'copy',protocol:'ollama'});
 f.vm.config.value.provider.textRoles.copy.baseUrl='http://127.0.0.1:11434/v1';
 f.vm.config.value.provider.textRoles.copy.model='local-copy';
 f.vm.switchManagedSource({key:'copy',protocol:'compatible'});
 assert.equal(f.vm.config.value.provider.textRoles.copy.model,'cloud-copy');
 f.vm.switchManagedSource({key:'default',protocol:'compatible'});
 f.vm.config.value.provider.model='cloud-default';
 f.vm.switchProtocol('text','ollama');
 assert.equal(f.vm.config.value.provider.model,'existing-local-model');
 assert.equal(f.vm.settingsDirty.value,true);assert.equal(f.calls.length,0);assert.deepEqual(clone(f.state.value),saved);
});

test('方舟应用文案角色模型明确启用角色链草稿，保存前不改变当前工作流配置',async t=>{
 const f=await settingsFixture(t),original=clone(f.state.value);
 f.vm.applyManagedModel({role:'copy',model:'selected-copy',endpoint:'https://copy.example.invalid/v1'});
 assert.equal(f.vm.config.value.provider.textRoles.enabled,true);
 assert.equal(f.vm.config.value.provider.textRoles.copy.model,'selected-copy');
 assert.equal(f.vm.config.value.provider.model,'existing-local-model');
 assert.equal(f.vm.settingsDirty.value,true);assert.equal(f.calls.length,0);assert.deepEqual(clone(f.state.value),original);
 assert.match(f.messages.at(-1),/角色链.*草稿/);assert.match(f.messages.at(-1),/保存/);
 assert.deepEqual(clone(f.vm.savedModelProvider.value),JSON.parse(f.vm.settingsBaseline.value).provider);
});

test('仅选择模型不暗中开启角色链，关闭链提示默认路由；手动启用仍只改草稿',async t=>{
 const f=await settingsFixture(t);
 f.vm.textRoleDiscoveries.value.copy={phase:'ready',models:[{id:'chosen'}],message:''};
 f.vm.selectTextRoleModel('copy','chosen');
 assert.equal(f.vm.config.value.provider.textRoles.enabled,false);assert.match(f.messages.at(-1),/未启用.*默认/);
 f.vm.enableManagedChain();assert.equal(f.vm.config.value.provider.textRoles.enabled,true);assert.equal(f.calls.length,0);
 const defaultOnly=await settingsFixture(t);
 defaultOnly.vm.applyManagedModel({role:'default',model:'fallback',endpoint:'https://fallback.example.invalid/v1'});
 assert.equal(defaultOnly.vm.config.value.provider.textRoles.enabled,false);
});

test('角色应用保存失败保留旧路由，成功后才更新已保存快照并清除未保存状态',async t=>{
 let succeeds=false;
 const f=await settingsFixture(t,{configured:{textCopy:true},call:async()=>succeeds});
 f.vm.applyManagedModel({role:'copy',model:'new-copy',endpoint:'https://copy.example.invalid/v1'});
 const before=clone(f.vm.savedModelProvider.value);
 assert.equal(await f.vm.save(),false);assert.deepEqual(clone(f.vm.savedModelProvider.value),before);assert.equal(f.vm.settingsDirty.value,true);
 succeeds=true;assert.equal(await f.vm.save(),true);
 assert.equal(f.vm.savedModelProvider.value.textRoles.enabled,true);assert.equal(f.vm.savedModelProvider.value.textRoles.copy.model,'new-copy');
 assert.equal(f.vm.settingsDirty.value,false);
 assert.equal(f.calls.filter(call=>call.action==='saveSettings').length,2);
 assert.equal(f.calls.at(-1).payload.provider.textRoles.enabled,true);
});

test('接口模板按豆包、Claude、Claude预填三阶段地址并使用Claude原生协议',async t=>{
 const f=await settingsFixture(t);f.vm.applyTextRoleChainPreset();
 assert.equal(f.vm.config.value.provider.textRoles.enabled,true);
 assert.deepEqual(clone(f.vm.config.value.provider.textRoles),{
  enabled:true,
  copy:{protocol:'compatible',baseUrl:'https://ark.cn-beijing.volces.com/api/v3',model:'',maxTokens:'8192'},
  review:{protocol:'anthropic',baseUrl:'https://api.anthropic.com/v1',model:'',maxTokens:'8192'},
  reasoning:{protocol:'anthropic',baseUrl:'https://api.anthropic.com/v1',model:'',maxTokens:'8192'}
 });
 assert.match(f.messages.at(-1),/豆包.*Claude/);assert.doesNotMatch(f.messages.at(-1),/Gemini/);
 assert.equal(f.calls.length,0);
});

test('Claude接口按钮只补推理角色，保留已有豆包和Gemini设置',async t=>{
 const f=await settingsFixture(t);
 f.vm.config.value.provider.textRoles.copy={protocol:'compatible',baseUrl:'https://ark.example.invalid/v1',model:'doubao-test',maxTokens:'8192'};
 f.vm.config.value.provider.textRoles.review={protocol:'compatible',baseUrl:'https://gemini.example.invalid/v1',model:'gemini-test',maxTokens:'8192'};
 f.vm.applyClaudeReasoningPreset();
 assert.equal(f.vm.config.value.provider.textRoles.enabled,true);
 assert.deepEqual(clone(f.vm.config.value.provider.textRoles.copy),{protocol:'compatible',baseUrl:'https://ark.example.invalid/v1',model:'doubao-test',maxTokens:'8192'});
 assert.deepEqual(clone(f.vm.config.value.provider.textRoles.review),{protocol:'compatible',baseUrl:'https://gemini.example.invalid/v1',model:'gemini-test',maxTokens:'8192'});
 assert.deepEqual(clone(f.vm.config.value.provider.textRoles.reasoning),{protocol:'anthropic',baseUrl:'https://api.anthropic.com/v1',model:'',maxTokens:'8192'});
});

test('Codex预置使用Responses接口并预填6.2 Sol，保留已有豆包和Gemini设置',async t=>{
 const f=await settingsFixture(t);
 f.vm.config.value.provider.textRoles.copy={protocol:'compatible',baseUrl:'https://ark.example.invalid/v1',model:'doubao-test',maxTokens:'8192'};
 f.vm.config.value.provider.textRoles.review={protocol:'compatible',baseUrl:'https://gemini.example.invalid/v1',model:'gemini-test',maxTokens:'8192'};
 f.vm.applyCodexReasoningPreset();
 assert.equal(f.vm.config.value.provider.textRoles.enabled,true);
 assert.deepEqual(clone(f.vm.config.value.provider.textRoles.copy),{protocol:'compatible',baseUrl:'https://ark.example.invalid/v1',model:'doubao-test',maxTokens:'8192'});
 assert.deepEqual(clone(f.vm.config.value.provider.textRoles.review),{protocol:'compatible',baseUrl:'https://gemini.example.invalid/v1',model:'gemini-test',maxTokens:'8192'});
 assert.deepEqual(clone(f.vm.config.value.provider.textRoles.reasoning),{protocol:'openai-responses',baseUrl:'https://api.openai.com/v1',model:'gpt-6.2-sol',maxTokens:'8192'});
 assert.match(f.messages.at(-1),/多个版本/);
});

test('启用后允许角色留空，已填写的云端角色才校验地址模型和独立密钥',async t=>{
 const f=await settingsFixture(t);f.vm.config.value.provider.textRoles.enabled=true;
 f.vm.config.value.provider.textRoles.copy={protocol:'compatible',baseUrl:'https://gateway.example.invalid/v1',model:''};
 let focused=false;f.vm.textRoleErrorSummary.value={focus(){focused=true;}};
 assert.equal(f.vm.textRoleFieldError('copy','baseUrl'),'');
 assert.equal(await f.vm.save(),false);assert.equal(f.calls.length,0);
 assert.equal(f.vm.textRoleFieldError('copy','baseUrl'),'');assert.match(f.vm.textRoleFieldError('copy','model'),/模型 ID/);
 assert.match(f.vm.keyDrafts.value.textCopy.error,/单独配置/);
 assert.equal(f.vm.textRoleErrorItems.value.length,2);assert(focused);assert.equal(f.vm.settingsDirty.value,true);
});

test('三角色可用同一网关与密钥，显式保存才提交且不改变默认文本配置',async t=>{
 const f=await settingsFixture(t);fillRoles(f);assert.equal(f.calls.length,0);
 assert.equal(await f.vm.save(),true);assert.equal(f.calls.length,1);
 const payload=f.calls[0].payload;assert.equal(f.calls[0].action,'saveSettings');assert.equal(payload.provider.model,'existing-local-model');assert.equal(payload.provider.baseUrl,'http://127.0.0.1:11434/v1');
 assert.deepEqual(Object.keys(payload.capabilityKeys).sort(),['textCopy','textReasoning','textReview']);
 for(const {id,scope} of f.vm.textRoleDefinitions){assert.equal(payload.capabilityKeys[scope],'test-role-credential');assert.equal(payload.provider.textRoles[id].model,'gateway-provided-'+id);assert.equal(f.vm.keyDrafts.value[scope].value,'');}
 assert(!JSON.stringify(payload.provider).includes('test-role-credential'));assert.equal(f.vm.settingsDirty.value,false);
});

test('启用模型链允许仅配置豆包和Gemini，Claude留空时回退默认模型',async t=>{
 const f=await settingsFixture(t);
 f.vm.config.value.provider.textRoles.enabled=true;
 for(const {id,scope} of f.vm.textRoleDefinitions.filter(role=>role.id!=='reasoning')){
  f.vm.config.value.provider.textRoles[id]={baseUrl:'https://gateway.example.invalid/v1',model:'gateway-provided-'+id};
  f.vm.keyDrafts.value[scope]={action:'set',value:'test-role-credential',error:''};
 }
 f.vm.config.value.provider.textRoles.reasoning={protocol:'compatible',baseUrl:'',model:'',maxTokens:''};
 assert.equal(await f.vm.save(),true);
 assert.equal(f.calls.length,1);
 assert.equal(f.vm.textRoleFieldError('reasoning','baseUrl'),'');
 assert.match(f.descriptor.template.content,/回退到下方默认文本模型/);
 assert.match(f.descriptor.template.content,/未启用时使用下方默认文本模型/);
});

test('三个角色独立保存可选输出上限，不改默认文本模型的输出限制',async t=>{
 const f=await settingsFixture(t,{provider:{textMaxTokens:'256'}});fillRoles(f);
 const limits={copy:'8192',review:16384,reasoning:''};
 for(const [id,value] of Object.entries(limits))f.vm.config.value.provider.textRoles[id].maxTokens=value;
 assert.equal(f.calls.length,0);assert.equal(await f.vm.save(),true);
 const payload=f.calls[0].payload;
 for(const [id,value] of Object.entries(limits))assert.equal(payload.provider.textRoles[id].maxTokens,value);
 assert.equal(payload.provider.textMaxTokens,'256');assert.equal(f.vm.settingsDirty.value,false);
});

test('角色输出上限允许留空自动及整数边界，支持数字和输入框字符串',async t=>{
 const f=await settingsFixture(t,{configured:{textCopy:true,textReview:true,textReasoning:true}});fillRoles(f,{keys:false});
 for(const value of [undefined,'','   ',64,'64',32768,'32768','8192']){
  for(const {id} of f.vm.textRoleDefinitions)f.vm.config.value.provider.textRoles[id].maxTokens=value;
  assert.equal(await f.vm.save(),true,'应接受输出上限：'+String(value));
  for(const {id} of f.vm.textRoleDefinitions)assert.equal(f.vm.textRoleFieldError(id,'maxTokens'),'');
 }
 assert.equal(f.calls.length,8);
});

test('非法角色输出上限阻止保存并链接到原字段，修正后错误立即清除',async t=>{
 const f=await settingsFixture(t);fillRoles(f);let focused=false;f.vm.textRoleErrorSummary.value={focus(){focused=true;}};
 for(const value of [0,63,32769,-1,64.1,'64.5','64.0','1e3','+64','0x40','64\n','\n','无效',NaN,Infinity,null,true,[],{}]){
  for(const {id} of f.vm.textRoleDefinitions)f.vm.config.value.provider.textRoles[id].maxTokens=value;
  assert.equal(await f.vm.save(),false,'应拒绝输出上限：'+String(value));assert.equal(f.calls.length,0);
  for(const {id} of f.vm.textRoleDefinitions){
   assert.match(f.vm.textRoleFieldError(id,'maxTokens'),/64 至 32768.*整数/);
   assert(f.vm.textRoleErrorItems.value.some(item=>item.id==='text-role-tokens-'+id));
  }
 }
 assert(focused);
 f.vm.config.value.provider.textRoles.copy.maxTokens='';assert.equal(f.vm.textRoleFieldError('copy','maxTokens'),'');
});

test('保持已存角色密钥可保存，保存失败保留新模型密钥与离开保护',async t=>{
 const configured={textCopy:true,textReview:true,textReasoning:true},f=await settingsFixture(t,{configured,call:async()=>{throw Error('受控保存失败');}});fillRoles(f,{keys:false});f.vm.keyDrafts.value.textReview={action:'set',value:'new-review-credential',error:''};
 f.vm.config.value.provider.textRoles.review.maxTokens='12288';
 const waiting=f.guard()();assert(f.vm.leaveDialog.value);
 await f.vm.saveAndLeave();assert(f.vm.leaveDialog.value);assert.match(f.vm.leaveError.value,/未能保存/);assert.equal(f.vm.keyDrafts.value.textReview.value,'new-review-credential');
 assert.equal(f.vm.config.value.provider.textRoles.review.model,'gateway-provided-review');assert.equal(f.vm.config.value.provider.textRoles.review.maxTokens,'12288');assert.equal(f.vm.settingsDirty.value,true);
 f.vm.resolveLeave(false);assert.equal(await waiting,false);assert.deepEqual(clone(f.state.value),f.initial);
});

test('启用状态清除角色密钥会阻止保存，关闭链后可清除且保留角色地址与模型',async t=>{
 const f=await settingsFixture(t,{configured:{textCopy:true,textReview:true,textReasoning:true}});fillRoles(f,{keys:false});f.vm.keyDrafts.value.textReview.action='clear';
 assert.equal(await f.vm.save(),false);assert.equal(f.calls.length,0);
 f.vm.config.value.provider.textRoles.enabled=false;assert.equal(await f.vm.save(),true);assert.equal(f.calls[0].payload.capabilityKeys.textReview,'');
 assert.equal(f.calls[0].payload.provider.textRoles.review.model,'gateway-provided-review');assert.equal(f.calls[0].payload.provider.textRoles.copy.baseUrl,'https://gateway.example.invalid/v1');
});

test('角色地址拒绝 HTTP 和内嵌凭据，修正后字段错误及时消失',async t=>{
 const f=await settingsFixture(t);fillRoles(f);
 f.vm.config.value.provider.textRoles.copy.baseUrl='http://127.0.0.1:11434/v1';f.vm.config.value.provider.textRoles.review.baseUrl='https://user:secret@example.invalid/v1';
 assert.equal(await f.vm.save(),false);assert.equal(f.calls.length,0);assert.match(f.vm.textRoleFieldError('copy','baseUrl'),/HTTPS/);assert.match(f.vm.textRoleFieldError('review','baseUrl'),/账号或密钥/);
 f.vm.config.value.provider.textRoles.copy.baseUrl='https://gateway.example.invalid/v1';assert.equal(f.vm.textRoleFieldError('copy','baseUrl'),'');
});

test('角色地址拒绝查询参数和片段，包括空分隔符，不回显地址内容',async t=>{
 const f=await settingsFixture(t);fillRoles(f);
 for(const suffix of ['?key=test-query-value','#test-fragment-value','?','#']){
  f.vm.config.value.provider.textRoles.copy.baseUrl='https://gateway.example.invalid/v1'+suffix;
  assert.equal(await f.vm.save(),false);assert.equal(f.calls.length,0);
  const message=f.vm.textRoleFieldError('copy','baseUrl');assert.match(message,/查询参数或片段/);assert.doesNotMatch(message,/test-query-value|test-fragment-value/);
 }
 f.vm.config.value.provider.textRoles.copy.baseUrl='https://gateway.example.invalid/v1';assert.equal(f.vm.textRoleFieldError('copy','baseUrl'),'');
});

test('角色密钥控件明确未配置且清除不继承全局，已配置桌面密钥只显示加密状态',async t=>{
 const missing=await renderKeys(t);assert.match(missing.html,/未配置独立密钥/);assert.match(missing.html,/>清除独立密钥<\/option>/);assert.doesNotMatch(missing.html,/沿用全局/);
 const saved=await renderKeys(t,{configured:{textReview:true},encrypted:true});assert.match(saved.html,/系统加密保存/);assert.doesNotMatch(saved.html,/<input/);
 const keys=await import('../src/provider-key-drafts.mjs'),drafts=keys.createKeyDrafts();drafts.textReview.action='set';
 const editing=await renderKeys(t,{drafts});assert.match(editing.html,/type="password"/);assert.match(editing.html,/审核优化独立密钥/);
 drafts.textReview.error='之前的空值错误';editing.vm.clearError('textReview');assert.equal(drafts.textReview.error,'');assert.equal(drafts.textReview.action,'set');
});

test('三阶段能力密钥明确显示对应服务商和实际模型用途',async t=>{
 const rendered=await renderKeys(t,{
  scopes:['textCopy','textReview','textReasoning'],
  modelHints:{
   textCopy:'火山方舟（豆包）：doubao-seed-2.1-pro',
   textReview:'Claude：claude-sonnet-4-5',
   textReasoning:'OpenAI Responses（Codex）：gpt-6.2-sol'
  }
 });
 for(const [label,hint] of [
  ['文案生成','火山方舟（豆包）：doubao-seed-2.1-pro'],
  ['审核优化','Claude：claude-sonnet-4-5'],
  ['结构推理','OpenAI Responses（Codex）：gpt-6.2-sol']
 ]){
  assert.match(rendered.html,new RegExp(label+'密钥'));
  assert.match(rendered.html,new RegExp('对应：'+hint.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')));
 }
 assert.match(rendered.html,/请填写：火山方舟（豆包）：doubao-seed-2\.1-pro 的 API Key（仅用于文案生成）/);
 assert.match(rendered.html,/请填写：Claude：claude-sonnet-4-5 的 API Key（仅用于审核优化）/);
 assert.match(rendered.html,/请填写：OpenAI Responses（Codex）：gpt-6\.2-sol 的 API Key（仅用于结构推理）/);
});

test('能力密钥提示覆盖当前本地与云端模型，不回退为泛化提示',async t=>{
 const received=[];
 const CapabilityKeys={
  props:['drafts','configured','globalConfigured','encrypted','embedded','scopes','modelHints'],
  setup(props){received.push(props);return()=>null;}
 };
 const f=await settingsFixture(t,{provider:{
  visionProtocol:'ollama',
  visionBaseUrl:'http://127.0.0.1:11434/v1',
  visionModel:'qwen2.5-vl',
  ttsProtocol:'voicestudio-local',
  voiceStudioBaseUrl:'http://127.0.0.1:3900',
  voiceStudioModel:'voice-studio-v2',
  asrProtocol:'local-whisper',
  asrPythonPath:'E:/runtime/python.exe',
  asrModelPath:'E:/models/whisper-large-v3',
  storyImageProtocol:'compatible',
  storyImageBaseUrl:'https://images.example.invalid/v1',
  storyImageModel:'gpt-image-2.5',
  storyVideoProtocol:'comfy-h3',
  storyVideoBaseUrl:'http://127.0.0.1:8188',
  storyVideoModel:'h3-local',
  avatarProtocol:'comfy-h3',
  avatarUrl:'http://127.0.0.1:8188'
 },CapabilityKeys});
 await settingsTree(f,{CapabilityKeys});
 const global=received.find(node=>!Array.isArray(node.scopes)||node.scopes.length===0);
 assert(global,'设置页应渲染全局能力密钥组件');
 const hints=global.modelHints;
 assert(hints&&typeof hints==='object','全局能力密钥组件应接收模型提示映射');
 for(const scope of ['vision','tts','asr','image','video','avatar']){
  assert.equal(typeof hints[scope],'string',scope+' 应有明确模型提示');
  assert.notEqual(hints[scope],'按当前模型设置',scope+' 不应显示泛化提示');
  assert(hints[scope].includes('无需云端密钥')||hints[scope].includes('qwen2.5-vl')||hints[scope].includes('voice-studio-v2')||hints[scope].includes('gpt-image-2.5')||hints[scope].includes('h3-local'),scope+' 提示应包含实际协议、模型或本机密钥说明');
 }
 for(const scope of ['clone','extract','brain']){
  assert.equal(typeof hints[scope],'string',scope+' 应说明当前服务或密钥要求');
  assert.notEqual(hints[scope],'按当前模型设置',scope+' 不应显示泛化提示');
 }
});

test('模型尚未配置或服务商未知时显示明确的通用回退说明',async t=>{
 const rendered=await renderKeys(t,{
  scopes:['textCopy','textReview','textReasoning'],
  modelHints:{textCopy:'',textReview:'   '}
 });
 assert.match(rendered.html,/对应：火山方舟（豆包）文案模型/);
 assert.match(rendered.html,/对应：Claude 审核模型/);
 assert.match(rendered.html,/对应：Claude \/ 当前推理模型/);
});

test('本地模型密钥区域明确显示无需配置，不再展示沿用全局密钥操作',async t=>{
 const rendered=await renderKeys(t,{
  scopes:['vision'],
  modelHints:{vision:'本地 Ollama 视觉模型：qwen3-vl（无需云端密钥）'}
 });
 assert.match(rendered.html,/本地模型无需云端密钥/);
 assert.match(rendered.html,/当前选中的模型在本机运行，无需填写云端 API Key/);
 assert.doesNotMatch(rendered.html,/沿用全局密钥/);
 assert.doesNotMatch(rendered.html,/清除并沿用全局/);
 assert.doesNotMatch(rendered.html,/type="password"/);
});

test('恢复旧版设置后补齐空角色表单，不留下待保存误报或覆盖默认模型',async t=>{
 const f=await settingsFixture(t,{call:async action=>{assert.equal(action,'restoreBackup');return{drafts:1,assets:0,safetyDirectory:'test-backup',note:'测试回执'};}});
 fillRoles(f,{keys:false});await f.vm.restore();assert.equal(f.calls.length,1);assert.equal(f.vm.config.value.provider.textRoles.enabled,false);
 assert.equal(f.vm.config.value.provider.model,'existing-local-model');assert.deepEqual(clone(f.vm.config.value.provider.textRoles.review),{protocol:'compatible',baseUrl:'',model:'',maxTokens:''});assert(!f.vm.settingsDirty.value);
});

test('实际设置模板渲染三个角色的地址与模型输入，空角色不显示错误汇总',async t=>{
 const f=await settingsFixture(t);f.vm.config.value.provider.textRoles.enabled=true;await f.vm.save();
 const render=new Function('Vue',compile(f.descriptor.template.content,{mode:'function',prefixIdentifiers:true}).code)(vue),stub={render:()=>null};
 const html=await renderToString(vue.createSSRApp({components:{I:stub,LocalEnvironment:stub,CapabilityKeys:stub,ModelPicker:stub,ModelManagementPanel:stub,Modal:stub,PromptManager:stub,ActivationDialog:stub,CreativeLearning:stub},setup:()=>({...f.vm}),render}));
 for(const {id,name} of f.vm.textRoleDefinitions){
  assert(html.includes('aria-label="'+name+'服务地址"'));assert(html.includes('aria-label="'+name+'模型 ID"'));
  assert(html.includes('id="text-role-url-'+id+'"'));
  assert(html.includes('aria-label="'+name+'输出上限"'));assert(html.includes('id="text-role-tokens-'+id+'"'));
  assert(html.includes('aria-describedby="text-role-tokens-hint-'+id+' text-role-tokens-error-'+id+'"'));
 }
 assert.match(html,/role="switch"/);assert.doesNotMatch(html,/请补全模型链配置/);assert.doesNotMatch(html,/gpt-|gemini-\d|doubao-\d|claude-\d/);
 assert.equal((html.match(/min="64" max="32768" step="1"/g)||[]).length,3);assert.match(html,/留空自动/);assert.match(html,/不代表文案字数/);
});

test('调用历史按实际 role 展示职责，未知或旧调用不补造角色',async t=>{
 const state=vue.ref({settings:{provider:{}}}),draft=vue.ref({id:'draft',sourceText:'实际原稿'}),roles=['copy','review','reasoning','unknown',''];
 const f=compileSetup('src/components/WorkflowModels.vue',{computed:vue.computed,inject:()=>({state,draft,navigate(){},notify(){},refresh(){}}),ref:vue.ref,watch:vue.watch,configuredStepModels:()=>[],stepModelHistory:()=>[{id:'run',status:'已返回结果',type:'改写文案',items:roles.map((role,index)=>({role,model:'actual-model-'+index,protocol:'compatible',evidence:'实际请求'}))}],modelStepNames:['学习对标','改写文案'],promptExpertHistory:()=>[],PromptExpertPanel:{},call:async()=>{}},{step:1});t.after(f.dispose);
 const render=new Function('Vue',compile(f.descriptor.template.content,{mode:'function',prefixIdentifiers:true}).code)(vue);
 const html=await renderToString(vue.createSSRApp({components:{PromptExpertPanel:{render:()=>null}},setup:()=>({...f.vm,step:1}),render}));
 assert.match(html,/文案生成 · /);assert.match(html,/审核优化 · /);assert.match(html,/结构推理 · /);
 assert.equal((html.match(/class="workflow-model-role"/g)||[]).length,3);assert(html.includes('actual-model-4'));
});

test('本批三份真实 Vue 模板与 scoped 样式均可编译',()=>{
 for(const relative of ['src/views/SettingsView.vue','src/components/CapabilityKeys.vue','src/components/WorkflowModels.vue']){
  const filename=path.resolve(__dirname,'..',relative),{descriptor,errors}=sfc.parse(fs.readFileSync(filename,'utf8'),{filename});assert.deepEqual(errors,[]);
  const script=sfc.compileScript(descriptor,{id:'text-role-compile'});assert.deepEqual(sfc.compileTemplate({source:descriptor.template.content,filename,id:'text-role-compile',compilerOptions:{bindingMetadata:script.bindings}}).errors,[]);
  for(const style of descriptor.styles)assert.deepEqual(sfc.compileStyle({source:style.content,filename,id:'text-role-compile',scoped:style.scoped}).errors,[]);
 }
});

const discoveryReply=(payload,extra={})=>({requestId:payload.requestId,capability:'text',role:payload.role,status:'ready',models:[{id:payload.role+'-candidate',capabilities:{text:'supported'}}],...extra});

test('角色选择器独立读取候选，仅发送本角色地址与密钥且不自动修改当前模型',async t=>{
 const f=await settingsFixture(t,{call:async(action,payload)=>discoveryReply(payload)});fillRoles(f);
 f.vm.key.value='global-only';f.vm.changeKey.value=true;
 for(const {id,scope} of f.vm.textRoleDefinitions){f.vm.config.value.provider.textRoles[id].baseUrl='https://'+id+'.example.invalid/v1';f.vm.keyDrafts.value[scope].value=id+'-secret';}
 await Promise.all(f.vm.textRoleDefinitions.map(({id})=>f.vm.discoverTextRole(id)));
 assert.equal(f.calls.length,3);
 for(const {id,scope} of f.vm.textRoleDefinitions){
  const {action,payload}=f.calls.find(c=>c.payload.role===id);
  assert.equal(action,'discoverModels');assert.equal(payload.capability,'text');
  assert.deepEqual(payload.provider,{textRoles:{[id]:{protocol:'compatible',baseUrl:'https://'+id+'.example.invalid/v1'}}});
  assert.deepEqual(payload.capabilityKeys,{[scope]:id+'-secret'});assert(!('key'in payload));assert(!('changeKey'in payload));
  assert.equal(f.vm.textRoleDiscoveries.value[id].models[0].id,id+'-candidate');
  assert.equal(f.vm.config.value.provider.textRoles[id].model,'gateway-provided-'+id);
 }
 f.vm.selectTextRoleModel('review','review-candidate');
 assert.equal(f.vm.config.value.provider.textRoles.review.model,'review-candidate');
 assert.equal(f.vm.config.value.provider.textRoles.copy.model,'gateway-provided-copy');
 assert.equal(f.vm.config.value.provider.model,'existing-local-model');assert.deepEqual(clone(f.state.value),f.initial);
});

test('角色发现复用已存独立密钥，本地角色不发送任何云端密钥',async t=>{
 const f=await settingsFixture(t,{configured:{textCopy:true},call:async(action,payload)=>discoveryReply(payload)});
 f.vm.config.value.provider.textRoles.copy={protocol:'anthropic',baseUrl:'https://copy.example.invalid/v1',model:'saved'};
 await f.vm.discoverTextRole('copy');assert.deepEqual(f.calls[0].payload.capabilityKeys,{});
 assert.equal(f.calls[0].payload.provider.textRoles.copy.protocol,'anthropic');
 f.vm.config.value.provider.textRoles.reasoning={protocol:'ollama',baseUrl:'http://127.0.0.1:11434/v1',model:'local-old'};
 f.vm.keyDrafts.value.textReasoning={action:'set',value:'cloud-key-unused-locally',error:''};
 await f.vm.discoverTextRole('reasoning');
 assert.deepEqual(f.calls[1].payload.capabilityKeys,{});
 assert(!JSON.stringify(f.calls[1].payload).includes('cloud-key-unused-locally'));
});

test('角色发现拒绝空地址、无效地址和缺少独立密钥，不借用全局密钥',async t=>{
 const f=await settingsFixture(t);f.vm.key.value='global-only';f.vm.changeKey.value=true;
 await f.vm.discoverTextRole('copy');assert.equal(f.calls.length,0);assert.equal(f.vm.textRoleDiscoveries.value.copy.phase,'error');
 Object.assign(f.vm.config.value.provider.textRoles.copy,{baseUrl:'https://copy.example.invalid/v1',model:''});
 await f.vm.discoverTextRole('copy');assert.equal(f.calls.length,0);assert.match(f.vm.textRoleDiscoveries.value.copy.message,/独立密钥/);
 f.vm.keyDrafts.value.textCopy={action:'set',value:'copy-only',error:''};
 f.vm.config.value.provider.textRoles.copy.baseUrl='https://copy.example.invalid/v1?key=not-for-display';
 await f.vm.discoverTextRole('copy');assert.equal(f.calls.length,0);assert.doesNotMatch(f.vm.textRoleDiscoveries.value.copy.message,/not-for-display/);
 f.vm.config.value.provider.textRoles.copy.baseUrl='https://copy.example.invalid/v1';
 f.vm.keyDrafts.value.textCopy.action='clear';await f.vm.discoverTextRole('copy');assert.equal(f.calls.length,0);
});

test('地址或密钥变更只取消本角色，旧回包不能填入新来源且模型输入保留',async t=>{
 const waiting={};
 const f=await settingsFixture(t,{call:async(action,payload)=>action==='cancelModelDiscovery'?true:new Promise(resolve=>waiting[payload.role]={payload,resolve})});fillRoles(f);
 const copy=f.vm.discoverTextRole('copy'),review=f.vm.discoverTextRole('review');await Promise.resolve();await Promise.resolve();
 f.vm.config.value.provider.textRoles.copy.baseUrl='https://changed.example.invalid/v1';
 await copy;assert.equal(f.vm.textRoleDiscoveries.value.copy.phase,'idle');assert.equal(f.vm.textRoleDiscoveries.value.review.phase,'loading');
 assert.deepEqual(f.calls.filter(c=>c.action==='cancelModelDiscovery').map(c=>c.payload.requestId),[waiting.copy.payload.requestId]);
 waiting.copy.resolve(discoveryReply(waiting.copy.payload));waiting.review.resolve(discoveryReply(waiting.review.payload));await review;
 assert.equal(f.vm.textRoleDiscoveries.value.copy.models.length,0);assert.equal(f.vm.textRoleDiscoveries.value.review.models[0].id,'review-candidate');
 f.vm.keyDrafts.value.textReview.value='review-key-changed';assert.equal(f.vm.textRoleDiscoveries.value.review.models.length,0);
 assert.equal(f.vm.config.value.provider.textRoles.copy.model,'gateway-provided-copy');
});

test('角色发现重复刷新不重提，取消、离开页签和卸载会结束等待',async t=>{
 const f=await settingsFixture(t,{call:async action=>action==='cancelModelDiscovery'?true:new Promise(()=>{})});fillRoles(f);
 let pending=f.vm.discoverTextRole('copy');await Promise.resolve();await f.vm.discoverTextRole('copy');assert.equal(f.calls.filter(c=>c.action==='discoverModels').length,1);
 f.vm.cancelTextRoleDiscovery('copy');await pending;assert.equal(f.vm.textRoleDiscoveries.value.copy.phase,'cancelled');
 pending=f.vm.discoverTextRole('review');await Promise.resolve();f.vm.tab.value='general';await vue.nextTick();await pending;assert.equal(f.vm.textRoleDiscoveries.value.review.phase,'cancelled');
 f.vm.tab.value='models';pending=f.vm.discoverTextRole('reasoning');await Promise.resolve();f.unmount();await pending;
 assert.equal(f.calls.filter(c=>c.action==='cancelModelDiscovery').length,3);
});

test('空列表、超时、错误和角色不匹配均保留已填模型，不接受禁止选用候选',async t=>{
 let response={};
 const f=await settingsFixture(t,{call:async(action,payload)=>discoveryReply(payload,response)});fillRoles(f);
 for(const [reply,phase] of [[{status:'empty',models:[]},'empty'],[{status:'error',error:{code:'DISCOVERY_TIMEOUT',message:'受控超时'},models:[]},'timeout'],[{role:'review'},'error'],[{models:null},'error']]){
  response=reply;await f.vm.discoverTextRole('copy');assert.equal(f.vm.textRoleDiscoveries.value.copy.phase,phase);assert.equal(f.vm.config.value.provider.textRoles.copy.model,'gateway-provided-copy');
 }
 response={models:[{id:'blocked',capabilities:{text:'unsupported'}}]};await f.vm.discoverTextRole('copy');f.vm.selectTextRoleModel('copy','blocked');f.vm.selectTextRoleModel('copy','not-listed');
 assert.equal(f.vm.config.value.provider.textRoles.copy.model,'gateway-provided-copy');
});

test('三个角色真实模板使用共享选择器，列表加载和错误提示独立呈现',async t=>{
 const f=await settingsFixture(t);fillRoles(f);
 const pickerDescriptor=sfc.parse(fs.readFileSync(path.resolve('src/components/ModelPicker.vue'),'utf8')).descriptor;
 const pickerCode=sfc.compileScript(pickerDescriptor,{id:'role-picker'}).content.replace(/^import .*;\r?\n/gm,'').replace('export default','return');
 const picker=new Function('computed','useId',pickerCode)(vue.computed,vue.useId);
 const pickerRender=new Function('Vue',compile(pickerDescriptor.template.content,{mode:'function',prefixIdentifiers:true}).code)(vue);
 const pickerComponent={...picker,setup(props,ctx){return {...vue.toRefs(props),...picker.setup(props,ctx)};},render:pickerRender};
 f.vm.textRoleDiscoveries.value.copy={phase:'loading',models:[],message:'仅文案生成读取中'};
 f.vm.textRoleDiscoveries.value.review={phase:'error',models:[],message:'仅审核优化读取失败'};
 f.vm.textRoleDiscoveries.value.reasoning={phase:'ready',models:[{id:'reasoning-choice',label:'推理候选',disabled:false}],message:'推理列表已更新'};
 const render=new Function('Vue',compile(f.descriptor.template.content,{mode:'function',prefixIdentifiers:true}).code)(vue),stub={render:()=>null};
 const html=await renderToString(vue.createSSRApp({components:{I:stub,LocalEnvironment:stub,CapabilityKeys:stub,ModelPicker:pickerComponent,ModelManagementPanel:stub,Modal:stub,PromptManager:stub,ActivationDialog:stub,CreativeLearning:stub},setup:()=>({...f.vm}),render}));
 for(const role of f.vm.textRoleDefinitions){assert(html.includes('aria-label="'+role.name+'模型列表"'));assert(html.includes('aria-label="刷新'+role.name+'模型列表"'));}
 assert.match(html,/仅文案生成读取中/);assert.match(html,/仅审核优化读取失败/);assert.match(html,/推理候选/);assert.match(html,/gateway-provided-copy（当前配置/);
 assert.match(html,/aria-label="文本模型列表"/);assert.match(html,/aria-label="取消读取文案生成模型列表"/);
 assert.match(f.descriptor.template.content,/@update:model-value="\(model,source\)=>selectTextRoleModel\(role.id,model,source\)"/);
 assert.match(f.descriptor.template.content,/填入 Codex（6\.2 Sol）/);
 assert.match(f.descriptor.template.content,/OpenAI Responses（Codex）/);
});
