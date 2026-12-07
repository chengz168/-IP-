const {test}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const vue=require('vue'),sfc=require('@vue/compiler-sfc'),{compile}=require('@vue/compiler-dom'),{renderToString}=require('@vue/server-renderer');
const clone=value=>JSON.parse(JSON.stringify(value));
const provider=()=>({
 textProtocol:'compatible',baseUrl:'https://text.example.invalid/v1',model:'text-model',
 textRoles:{enabled:true,copy:{protocol:'compatible',baseUrl:'https://copy.example.invalid/v1',model:'copy-model'},review:{protocol:'anthropic',baseUrl:'https://review.example.invalid/v1',model:'review-model'},reasoning:{protocol:'ollama',baseUrl:'http://127.0.0.1:11434/v1',model:'reason-model'}},
 visionProtocol:'ollama',visionBaseUrl:'http://127.0.0.1:11434/v1',visionModel:'vision-model',
 ttsProtocol:'voicestudio-local',voiceStudioBaseUrl:'http://127.0.0.1:3900',voiceStudioModel:'voice-model',voiceStudioVoice:'voice',
 asrProtocol:'local-whisper',asrModelPath:'E:/models/whisper',asrPythonPath:'E:/runtime/python.exe',
 avatarProtocol:'comfy-h3',avatarUrl:''
});
async function helpers(){return Object.assign({},...await Promise.all(['model-center','model-settings','provider-key-drafts'].map(name=>import('../src/'+name+'.mjs'))));}
async function fixture(t,options={}){
 const lib=await helpers(),props=vue.reactive({provider:provider(),keyDrafts:lib.createKeyDrafts(),capabilityKeys:{textCopy:true,textReview:true},keyRecovery:'',disabled:false,dirty:false,saving:false,runs:[],workflowJobs:[],changeKey:false,globalKey:'',...options.props}),calls=[],events=[];
 const filename=path.resolve(__dirname,'../src/components/ModelManagementPanel.vue'),{descriptor,errors}=sfc.parse(fs.readFileSync(filename,'utf8'),{filename});assert.deepEqual(errors,[]);
 const script=sfc.compileScript(descriptor,{id:'model-center-test'}),context={...vue,...lib,call:async(action,payload)=>{calls.push({action,payload:clone(payload)});return options.call?.(action,payload);}};
 let unmount;context.onBeforeUnmount=fn=>{unmount=fn;};
 const code=script.content.replace(/^import .*;\r?\n/gm,'').replace('export default','return');
 const component=new Function(...Object.keys(context),code)(...Object.values(context)),scope=vue.effectScope(),vm=scope.run(()=>component.setup(props,{expose(){},emit:(...args)=>events.push(args)}));
 t.after(()=>{unmount?.();scope.stop();});
 const html=()=>{const render=new Function('Vue',compile(descriptor.template.content,{mode:'function',prefixIdentifiers:true}).code)(vue);return renderToString(vue.createSSRApp({setup:()=>({...vue.toRefs(props),...vm}),render}));};
 return {vm,props,calls,events,html,unmount:()=>unmount?.()};
}
function response(payload,overrides={}){return {requestId:payload.requestId,capability:payload.capability,...(payload.role?{role:payload.role}:{}),status:'ready',models:[{id:payload.role?payload.role+'-model':payload.capability==='text'?'text-model':payload.capability==='tts'?'voice-model':'vision-model',capabilities:{[payload.capability]:'supported'}}],...overrides};}

test('五类能力完整分组，文本四槽位不重复，视频空地址不得计为已配置',async()=>{
 const {modelCenterGroups}=await helpers(),groups=modelCenterGroups(provider());
 assert.deepEqual(groups.map(group=>group.key),['text','vision','tts','asr','video']);
 assert.deepEqual(groups[0].slots.map(slot=>slot.key),['copy','review','reasoning','default']);
 assert.equal(new Set(groups.flatMap(group=>group.slots.map(slot=>slot.key))).size,10);
 assert.equal(groups[2].slots[0].model,'voice-model');
 assert.equal(groups[4].slots[0].configured,false);
 const p=provider();p.textRoles.enabled=false;
 assert.equal(modelCenterGroups(p)[0].slots[0].inactive,true);
});

test('默认文本模型槽位保留 Claude 原生协议选项，避免当前值没有对应下拉项',async()=>{
 const {modelCenterGroups}=await helpers(),p=provider();
 p.textProtocol='anthropic';
 p.baseUrl='https://api.anthropic.com/v1';
 p.model='claude-sonnet-5-5';
 const slot=modelCenterGroups(p)[0].slots.find(item=>item.key==='default');
 assert.equal(slot.protocol,'anthropic');
 assert(slot.options.some(([id])=>id==='anthropic'));
});

test('来源切换保留每个角色和视频协议草稿，允许恢复云端模型且不写正式配置',async()=>{
 const {createModelCenterSources}=await helpers(),sources=createModelCenterSources(),p=provider(),saved=clone(p);
 sources.switch(p,'copy','ollama');p.textRoles.copy.baseUrl='http://127.0.0.1:11434/v1';p.textRoles.copy.model='local-copy';
 sources.switch(p,'copy','compatible');assert.deepEqual(p.textRoles.copy,saved.textRoles.copy);
 sources.switch(p,'copy','ollama');assert.equal(p.textRoles.copy.model,'local-copy');
 assert.deepEqual(p.textRoles.review,saved.textRoles.review);
 p.avatarUrl='http://127.0.0.1:8188';sources.switch(p,'video','compatible');p.avatarUrl='https://video.example.invalid/submit';
 sources.switch(p,'video','comfy-h3');assert.equal(p.avatarUrl,'http://127.0.0.1:8188');
 assert.throws(()=>sources.switch(p,'copy','windows'),/来源/);
 assert.equal(saved.textRoles.copy.model,'copy-model');
});

test('切换推理角色到 Codex 时默认填入 6.2 Sol，可继续改成服务返回的其他版本',async()=>{
 const {createModelCenterSources,CODEX_DEFAULT_MODEL}=await helpers(),sources=createModelCenterSources(),p=provider();
 p.textRoles.reasoning={protocol:'anthropic',baseUrl:'https://api.anthropic.com/v1',model:''};
 sources.switch(p,'reasoning','openai-responses');
 assert.equal(p.textRoles.reasoning.protocol,'openai-responses');
 assert.equal(p.textRoles.reasoning.model,CODEX_DEFAULT_MODEL);
 p.textRoles.reasoning.model='gpt-6.1-sol';
 assert.equal(p.textRoles.reasoning.model,'gpt-6.1-sol');
});

test('非口播图片与视频来源切换分别保留各自权重草稿',async()=>{
 const {createModelCenterSources}=await helpers(),sources=createModelCenterSources(),p=provider();
 Object.assign(p,{
  storyImageProtocol:'comfy',storyImageBaseUrl:'http://127.0.0.1:8188',storyImageModel:'sdxl-local.safetensors',storyImageArchitecture:'sdxl',
  storyVideoProtocol:'comfy-h3',storyVideoBaseUrl:'http://127.0.0.1:8188',storyVideoModel:'h3-local.safetensors'
 });
 sources.switch(p,'storyImage','compatible');p.storyImageBaseUrl='https://image.example.invalid/v1';p.storyImageModel='cloud-image';
 sources.switch(p,'storyImage','comfy');assert.equal(p.storyImageModel,'sdxl-local.safetensors');assert.equal(p.storyImageBaseUrl,'http://127.0.0.1:8188');
 sources.switch(p,'storyImage','compatible');assert.equal(p.storyImageModel,'cloud-image');assert.equal(p.storyImageBaseUrl,'https://image.example.invalid/v1');
 sources.switch(p,'storyVideo','comfy-wan22');p.storyWanModel='wan-local.safetensors';
 sources.switch(p,'storyVideo','comfy-h3');assert.equal(p.storyVideoModel,'h3-local.safetensors');assert.equal(p.storyWanModel,undefined);
 sources.switch(p,'storyVideo','comfy-wan22');assert.equal(p.storyWanModel,'wan-local.safetensors');
});

test('云端图片协议显示云端模型，不读取旧的本地 Z-Image 权重',async()=>{
 const {modelCenterGroups}=await helpers(),p=provider();
 Object.assign(p,{
  storyImageProtocol:'compatible',
  storyImageArchitecture:'z-image-turbo',
  storyImageZUnet:'old-z-image.safetensors',
  storyImageModel:'gpt-image-2.6',
  storyImageBaseUrl:'https://image.example.invalid/v1'
 });
 const slot=modelCenterGroups(p).find(group=>group.key==='vision').slots.find(item=>item.key==='storyImage');
 assert.equal(slot.model,'gpt-image-2.6');
 assert.equal(slot.endpoint,'https://image.example.invalid/v1');
 assert.equal(slot.configured,true);
});

test('云端图片地址为空时不回退本地 ComfyUI 地址',async()=>{
 const {modelCenterGroups}=await helpers(),p=provider();
 Object.assign(p,{
  storyImageProtocol:'compatible',
  storyImageArchitecture:'z-image-turbo',
  storyImageZUnet:'old-z-image.safetensors',
  storyImageModel:'gpt-image-2.6',
  storyImageBaseUrl:''
 });
 const slot=modelCenterGroups(p).find(group=>group.key==='vision').slots.find(item=>item.key==='storyImage');
 assert.equal(slot.model,'gpt-image-2.6');
 assert.equal(slot.endpoint,'');
 assert.equal(slot.configured,false);
});

test('云端非口播视频地址为空时不回退本地 ComfyUI 地址',async()=>{
 const {modelCenterGroups}=await helpers(),p=provider();
 Object.assign(p,{
  storyVideoProtocol:'bridge',
  storyVideoModel:'cloud-video-v2',
  storyVideoBaseUrl:''
 });
 const slot=modelCenterGroups(p).find(group=>group.key==='video').slots.find(item=>item.key==='storyVideo');
 assert.equal(slot.model,'cloud-video-v2');
 assert.equal(slot.endpoint,'');
 assert.equal(slot.configured,false);
});

test('单槽位检查只发送本能力凭据，本地查询不带云密钥，视频无草稿接口',async()=>{
 const {modelCenterGroups,modelCheckPayload,createKeyDrafts}=await helpers(),p=provider(),keys=createKeyDrafts();
 keys.textCopy={action:'set',value:'copy-secret'};keys.textReview={action:'set',value:'other-secret'};
 const slots=modelCenterGroups(p).flatMap(group=>group.slots),options={requestId:'check-one',changeKey:true,globalKey:'global-secret'};
 const copy=modelCheckPayload(slots.find(slot=>slot.key==='copy'),p,keys,options);
 assert.deepEqual(copy.provider,{textRoles:{copy:{...p.textRoles.copy}}});
 assert.deepEqual(copy.capabilityKeys,{textCopy:'copy-secret'});assert.equal(copy.key,undefined);
 const local=modelCheckPayload(slots.find(slot=>slot.key==='reasoning'),p,keys,options);
 assert.deepEqual(local.capabilityKeys,{});assert.equal(local.key,undefined);
 const text=modelCheckPayload(slots.find(slot=>slot.key==='default'),p,keys,options);
 assert.equal(text.key,'global-secret');assert(!JSON.stringify(text.provider).includes('textRoles'));
 const story=modelCheckPayload(slots.find(slot=>slot.key==='storyImage'),p,keys,options);
 assert.equal(story.capability,'story');assert.equal(story.storyKind,'image');assert.equal(story.provider.storyImageProtocol,undefined);
 assert.equal(modelCheckPayload(slots.find(slot=>slot.key==='video'),p,keys,options),null);
});

test('模型配置卡片直接显示云端模型密钥输入，本地模型不要求云端密钥且高级独立密钥入口保留',async t=>{
 const p=provider();p.textRoles.reasoning.protocol='ollama';
 const f=await fixture(t,{props:{provider:p}});
 const html=await f.html();
 for(const label of ['文案生成','审核优化','默认文本模型']){
  const card=html.match(new RegExp('<article[^>]*data-model-slot="'+({文案生成:'copy',审核优化:'review','默认文本模型':'default'}[label])+'"[\\s\\S]*?<\\/article>'))?.[0]||'';
  assert(card.includes(label+'模型密钥'),label+'卡片应显示对应密钥字段');
  assert(card.includes('type="password"'),label+'卡片密钥应为密码输入');
 }
 const localCard=html.match(/<article[^>]*data-model-slot="reasoning"[\s\S]*?<\/article>/)?.[0]||'';
 assert(!localCard.includes('模型密钥'),'本地 Ollama 不应要求云端密钥');
 assert(html.includes('各能力独立密钥'),'高级独立密钥入口应继续保留');
});

test('模型密钥输入旁明确显示对应服务商与当前模型 ID',async t=>{
 const p=provider();
 p.textRoles.copy.baseUrl='https://ark.cn-beijing.volces.com/api/v3';
 p.textRoles.copy.model='doubao-seed-2-1-pro';
 p.textRoles.review.protocol='anthropic';
 p.textRoles.review.model='claude-sonnet-5-5';
 p.baseUrl='https://api.example.invalid/v1';
 p.model='default-text-model';
 const f=await fixture(t,{props:{provider:p}});
 const html=await f.html();
 const card=(key)=>html.match(new RegExp('<article[^>]*data-model-slot="'+key+'"[\\s\\S]*?<\\/article>'))?.[0]||'';
 assert.match(card('copy'),/对应：火山方舟（豆包）：doubao-seed-2-1-pro/);
 assert.match(card('review'),/对应：Claude：claude-sonnet-5-5/);
 assert.match(card('default'),/对应：api\.example\.invalid：default-text-model/);
 assert.match(card('copy'),/独立密钥：填写 火山方舟（豆包）：doubao-seed-2-1-pro 的 API Key；仅用于生成初稿、改写和营销文案/);
 assert.match(card('review'),/独立密钥：填写 Claude：claude-sonnet-5-5 的 API Key；仅用于审核文案和提示词/);
 assert.match(card('default'),/公共回退密钥：填写 api\.example\.invalid：default-text-model 的 API Key/);
});

test('本地视觉模型显示具体模型名并可直接检查，不要求云端密钥',async t=>{
 const p=provider();p.visionModel='';
 const f=await fixture(t,{props:{provider:p},call:async(action,payload)=>{
  assert.equal(action,'discoverModels');
  assert.deepEqual(payload.capabilityKeys,{});
  assert.equal(payload.key,undefined);
  return response(payload,{models:[{id:'qwen2.5-vl',capabilities:{vision:'supported'}}]});
 }});
 const card=markup=>markup.match(/<article[^>]*data-model-slot="vision"[\s\S]*?<\/article>/)?.[0]||'';
 let html=await f.html();
 assert(card(html).includes('尚未选择模型'));
 assert(card(html).includes('待配置'));
 assert(!card(html).includes('模型密钥'));
 f.props.provider.visionModel='qwen2.5-vl';
 html=await f.html();
 assert(card(html).includes('qwen2.5-vl'));
 assert(card(html).includes('已配置'));
 await f.vm.testSlot('vision');
 assert.equal(f.vm.checks.value.vision.phase,'available');
 assert.match(f.vm.checks.value.vision.message,/服务声明支持此能力/);
});

test('模型配置处直接填写的云端密钥只进入对应能力保存载荷，不写入模型配置',async t=>{
 const {createKeyDrafts}=await helpers(),p=provider(),keys=createKeyDrafts();
 keys.textCopy={action:'set',value:'copy-direct-secret',error:''};
 const f=await fixture(t,{props:{provider:p,keyDrafts:keys},call:async(action,payload)=>response(payload)});
 await f.vm.testSlot('copy');
 assert.equal(f.calls.length,1);
 const payload=f.calls[0].payload;
 assert.deepEqual(payload.capabilityKeys,{textCopy:'copy-direct-secret'});
 assert(!JSON.stringify(payload.provider).includes('copy-direct-secret'));
 assert.equal(payload.provider.textRoles.copy.model,'copy-model');
});

test('模型配置处直接填写空云端密钥时阻止检查且不发起连接请求',async t=>{
 const {createKeyDrafts}=await helpers(),keys=createKeyDrafts();
 keys.textCopy={action:'set',value:'',error:''};
 const f=await fixture(t,{props:{keyDrafts:keys}});
 await f.vm.testSlot('copy');
 assert.equal(f.calls.length,0);
 assert.equal(f.vm.checks.value.copy.phase,'unconfigured');
 assert.match(f.vm.checks.value.copy.message,/独立密钥|密钥/);
});

test('本机兼容桥检查显式禁止后端回退已存云密钥，未填写的其他能力草稿不影响查询',async()=>{
 const {modelCenterGroups,modelCheckPayload,createKeyDrafts}=await helpers(),p=provider(),keys=createKeyDrafts();
 p.baseUrl='http://127.0.0.1:8080/v1';keys.textReview={action:'set',value:''};
 const slot=modelCenterGroups(p)[0].slots.find(slot=>slot.key==='default');
 const payload=modelCheckPayload(slot,p,keys,{requestId:'local-bridge'});
 assert.deepEqual(payload.capabilityKeys,{text:''});
 assert.equal(payload.changeKey,true);assert.equal(payload.key,'');
});

test('真实面板单个测试区分检查与生成，重复点击不重复提交且不保存',async t=>{
 let finish;const f=await fixture(t,{call:(_,payload)=>new Promise(resolve=>{finish=()=>resolve(response(payload));})});
 const pending=f.vm.testSlot('copy');await Promise.resolve();await Promise.resolve();
 assert.equal(f.vm.checks.value.copy.phase,'checking');
 assert.match(await f.html(),/正在检查模型配置，编辑和其他检查暂时不可用/);
 await f.vm.testSlot('copy');assert.equal(f.calls.length,1);
 finish();await pending;
 assert.equal(f.vm.checks.value.copy.phase,'available');
 assert.match(f.vm.checks.value.copy.message,/未验证生成/);
 assert.deepEqual(f.calls.map(call=>call.action),['discoverModels']);assert.equal(f.events.length,0);
});

test('全部测试串行执行，单项失败仍继续，视频明确未验证且没有伪造IPC',async t=>{
 let active=0,maximum=0;
 const f=await fixture(t,{call:async(_,payload)=>{active++;maximum=Math.max(maximum,active);await Promise.resolve();active--;if(payload.role==='review')throw Error('连接失败');if(payload.capability==='story')return {image:{protocol:'comfy',ready:true},video:{protocol:'comfy-h3',ready:true}};return response(payload);}});
 await f.vm.testAll();
 assert.equal(maximum,1);
 assert.equal(f.calls.length,9);
 assert(f.calls.filter(call=>call.action==='discoverModels').length===7);
 assert(f.calls.filter(call=>call.action==='checkStoryModels').length===2);
 assert.equal(f.vm.checks.value.review.phase,'failed');
 assert.equal(f.vm.checks.value.video.phase,'unsupported');
 assert.match(f.vm.checks.value.video.message,/接口/);
 assert.equal(f.vm.batchRunning.value,false);
});

test('错误角色回包、当前模型缺席和服务未声明能力均不能显示验证通过',async t=>{
 const f=await fixture(t,{call:(_,payload)=>response(payload,{role:'review'})});
 await f.vm.testSlot('copy');assert.equal(f.vm.checks.value.copy.phase,'failed');
 const missing=await fixture(t,{call:(_,payload)=>response(payload,{models:[{id:'different-model'}]})});
 await missing.vm.testSlot('copy');assert.equal(missing.vm.checks.value.copy.phase,'unknown');
 const unknown=await fixture(t,{call:(_,payload)=>response(payload,{models:[{id:'copy-model',capabilities:{text:'unknown'}}]})});
 await unknown.vm.testSlot('copy');assert.equal(unknown.vm.checks.value.copy.phase,'unknown');
});

test('配置变化或卸载立即取消旧检查，迟到响应不能覆盖新来源',async t=>{
 let finish;const f=await fixture(t,{call:(action,payload)=>action==='discoverModels'?new Promise(resolve=>{finish=()=>resolve(response(payload));}):{cancelled:true}});
 const pending=f.vm.testSlot('copy');await Promise.resolve();await Promise.resolve();
 f.props.provider.textRoles.copy.model='changed';await vue.nextTick();finish();await pending;
 assert.equal(f.vm.checks.value.copy.phase,'idle');
 assert(f.calls.some(call=>call.action==='cancelModelDiscovery'));
 const second=f.vm.testSlot('copy');await Promise.resolve();await Promise.resolve();f.unmount();finish();await second;
 assert.notEqual(f.vm.checks.value.copy.phase,'available');
});

test('修正空密钥后可重试，清除字段错误不能让检查卡在加载态',async t=>{
 const f=await fixture(t,{call:(_,payload)=>response(payload)});
 f.props.keyDrafts.textCopy.action='set';
 await f.vm.testSlot('copy');assert.equal(f.vm.checks.value.copy.phase,'unconfigured');
 f.props.keyDrafts.textCopy.value='draft-secret';
 await f.vm.testSlot('copy');
 assert.equal(f.vm.checks.value.copy.phase,'available');
 assert.equal(f.props.keyDrafts.textCopy.error,'');
});

test('真实模板显示五组、每槽位来源与测试、保存状态以及活动/待核验任务',async t=>{
 const f=await fixture(t,{props:{dirty:true,runs:[{status:'running'},{status:'unknown'}],workflowJobs:[{status:'queued'}]}});
 const html=await f.html();
 for(const label of ['文本','视觉','语音合成','语音识别','视频'])assert(html.includes(label));
 assert.equal((html.match(/data-model-group=/g)||[]).length,5);
 assert.equal((html.match(/aria-label="[^"]*模型来源"/g)||[]).length,10);
 assert(html.includes('全部测试'));assert(html.includes('单个测试'));assert(html.includes('未保存'));
 assert(html.includes('运行中 2'));assert(html.includes('待核验 1'));
 f.props.dirty=false;assert((await f.html()).includes('已保存'));
 f.props.saving=true;assert((await f.html()).includes('保存中'));
 f.vm.switchSource('copy','ollama');assert.equal(f.events.length,0);
 f.props.saving=false;
 f.vm.switchSource('copy','ollama');assert.deepEqual(f.events.at(-1),['source',{key:'copy',protocol:'ollama'}]);
 f.props.disabled=true;f.vm.switchSource('copy','compatible');assert.equal(f.events.length,1);
});

test('模型功能模块默认只展开文本，折叠只改变展示状态并保留配置与操作事件',async t=>{
 const f=await fixture(t,{props:{dirty:true}});
 assert.equal(f.vm.openGroups.value.text,true);
 assert.equal(f.vm.openGroups.value.vision,false);
 assert.equal(f.vm.openGroupCount.value,1);
 let html=await f.html();
 assert(html.includes('aria-expanded="true"'));
 assert(html.includes('全部展开'));assert(html.includes('全部收起'));
 const before=clone(f.props.provider),events=f.events.length,calls=f.calls.length;
 f.vm.toggleGroup('vision');
 assert.equal(f.vm.openGroups.value.vision,true);
 assert.equal(f.vm.openGroupCount.value,2);
 assert.deepEqual(f.props.provider,before);
 assert.equal(f.events.length,events);assert.equal(f.calls.length,calls);
 f.vm.setAllGroups(true);
 assert.equal(f.vm.openGroupCount.value,5);
 f.vm.setAllGroups(false);
 assert.equal(f.vm.openGroupCount.value,0);
 html=await f.html();
 assert(html.includes('aria-expanded="false"'));
 assert(html.includes('折叠只影响页面显示'));
});

test('模型模块标题提供无障碍展开关系，方舟清单默认折叠',async t=>{
 const f=await fixture(t);
 const html=await f.html();
 for(const key of ['text','vision','tts','asr','video']){
  assert(html.includes(`aria-controls="model-group-${key}"`));
 }
 assert(html.includes('aria-expanded="false"'));
 assert(html.includes('火山方舟实时模型清单'));
 assert(html.includes('aria-controls="ark-model-catalog"'));
 assert(html.includes('全部测试'));
});

test('设置页模型中心绑定真实保存/运行状态及来源草稿处理，模板可编译',()=>{
 const filename=path.resolve(__dirname,'../src/views/SettingsView.vue'),source=fs.readFileSync(filename,'utf8'),{descriptor}=sfc.parse(source,{filename});
 const tag=descriptor.template.content.match(/<ModelManagementPanel\b[^>]+>/u)?.[0]||'';
 for(const binding of [':dirty="settingsDirty"',':saving="settingsSaving"',':runs="state.runs"',':workflow-jobs="state.workflowJobs"',':key-recovery="state.keyRecovery||\'\'"','@source="switchManagedSource"'])assert(tag.includes(binding),binding);
 const script=sfc.compileScript(descriptor,{id:'model-center-settings'});
 assert.deepEqual(sfc.compileTemplate({source:descriptor.template.content,filename,id:'model-center-settings',compilerOptions:{bindingMetadata:script.bindings}}).errors,[]);
 assert.match(source,/function switchManagedSource\(/);
});

test('远程文本角色缺少独立密钥时显示待配置，本地 Ollama 不要求云密钥',async t=>{
 const f=await fixture(t,{props:{capabilityKeys:{textCopy:true}}});
 let html=await f.html();
 const card=(markup,key)=>markup.match(new RegExp('<article[^>]*data-model-slot="'+key+'"[\\s\\S]*?<\\/article>'))?.[0]||'';
 assert(card(html,'copy').includes('已配置</span>'));
 assert(card(html,'review').includes('待配置</span>'));
 assert(card(html,'reasoning').includes('已配置</span>'));
 f.props.capabilityKeys={textCopy:true,textReview:true,textReasoning:true};
 f.props.provider.textRoles.review.protocol='ollama';
 html=await f.html();
 assert(card(html,'review').includes('已配置</span>'));
});

test('恢复待处理时云端角色分别说明密钥未恢复、备份保留和当前工作区重配步骤',async t=>{
 const f=await fixture(t,{props:{
  capabilityKeys:{textCopy:false,textReview:false,textReasoning:false},
  keyRecovery:'旧服务密钥无法解密，原文件已保留为恢复备份；请在当前工作区重新填写并保存全局及各角色密钥。'
 }});
 for(const key of ['copy','review','reasoning'])f.props.provider.textRoles[key].protocol='compatible';
 const html=await f.html(),card=(key)=>html.match(new RegExp('<article[^>]*data-model-slot="'+key+'"[\\s\\S]*?<\\/article>'))?.[0]||'';
 assert(html.includes('旧服务密钥无法解密'));
 for(const key of ['copy','review','reasoning']){
  const content=card(key);
  assert(content.includes('密钥恢复待处理'));
  assert(content.includes('恢复备份'));
  assert(content.includes('当前工作区'));
  assert(content.includes('独立密钥'));
  assert(content.includes('待配置'));
  assert(!content.includes('连接失败'));
  assert(!content.includes('不可解密的旧密钥文件'));
 }
 const {modelCenterRoleState}=await helpers();
 const p=provider();
 const roleState=modelCenterRoleState(p,'copy',{capabilityKeys:{},keyRecovery:'旧服务密钥无法解密'});
 assert.equal(roleState.routeLabel,'待配置');
 assert.equal(roleState.keyLabel,'密钥恢复待处理');
 assert.match(roleState.keyMessage,/恢复备份/);
 assert.match(roleState.keyMessage,/当前工作区/);
});

test('缺少云端角色密钥时单个检查标记待配置且不发起连接请求',async t=>{
 const f=await fixture(t,{props:{capabilityKeys:{textCopy:false,textReview:false,textReasoning:false}}});
 await f.vm.testSlot('copy');
 assert.equal(f.calls.length,0);
 const content=(await f.html()).match(/<article[^>]*data-model-slot="copy"[\s\S]*?<\/article>/)?.[0]||'';
 assert(content.includes('待配置'));
 assert(content.includes('请填写并保存后再连接或调用'));
 assert(!content.includes('连接失败'));
});

test('角色路由区分关闭链、待保存与已保存，清除密钥草稿不能显示配置完成',async()=>{
 const {modelCenterRoleState,createKeyDrafts}=await helpers(),p=provider(),saved=clone(p),keys=createKeyDrafts(),options={savedProvider:saved,capabilityKeys:{textCopy:true},keyDrafts:keys};
 assert.equal(modelCenterRoleState(p,'copy',options).routeLabel,'已保存配置');
 p.textRoles.copy.model='new-copy';
 let state=modelCenterRoleState(p,'copy',options);
 assert.equal(state.routeLabel,'待保存');assert.match(state.savedMessage,/copy-model/);assert(!state.savedMessage.includes('new-copy'));
 p.textRoles.enabled=false;state=modelCenterRoleState(p,'copy',options);
 assert.equal(state.routeLabel,'角色链未启用');assert.match(state.routeMessage,/不会接管/);
 p.textRoles.enabled=true;keys.textCopy.action='clear';
 assert.equal(modelCenterRoleState(p,'copy',options).configured,false);
});

test('模型中心实际卡片显示独立密钥与路由状态，提供就地启用并明确历史记录不变',async t=>{
 const saved=provider();saved.textRoles.enabled=false;
 const p=clone(saved),f=await fixture(t,{props:{provider:p,savedProvider:saved,capabilityKeys:{textCopy:true}}});
 let html=await f.html();
 assert(html.includes('三阶段模型链：未启用'));assert(html.includes('启用三阶段模型链'));
 assert(html.includes('历史调用记录不会随设置改变'));
 const copyCard=html.match(/<article[^>]*data-model-slot="copy"[\s\S]*?<\/article>/)?.[0]||'';
 assert(copyCard.includes('角色链未启用'));assert(copyCard.includes('当前已保存'));
 f.vm.enableChain();assert.deepEqual(f.events.at(-1),['enable-chain']);
 f.props.provider.textRoles.enabled=true;f.props.provider.textRoles.copy.model='new-copy';f.props.dirty=true;
 html=await f.html();assert(html.includes('三阶段模型链：已启用（待保存）'));
 const changedCard=html.match(/<article[^>]*data-model-slot="copy"[\s\S]*?<\/article>/)?.[0]||'';
 assert(changedCard.includes('待保存'));assert(changedCard.includes('new-copy'));
 f.props.keyDrafts.textCopy.action='clear';
 const cleared=(await f.html()).match(/<article[^>]*data-model-slot="copy"[\s\S]*?<\/article>/)?.[0]||'';
 assert(cleared.includes('待配置'));assert(!cleared.includes('已配置</span>'));
 f.props.disabled=true;const before=f.events.length;f.vm.enableChain();assert.equal(f.events.length,before);
});

test('模型中心非口播图片与视频槽位直接编辑当前草稿并提供架构专属参数',async t=>{
 const p=provider();Object.assign(p,{
  storyImageProtocol:'comfy',storyImageBaseUrl:'http://127.0.0.1:8188',storyImageModel:'sdxl.safetensors',storyImageArchitecture:'sdxl',
  storyVideoProtocol:'comfy-wan22',storyVideoBaseUrl:'http://127.0.0.1:8188',storyWanModel:'wan2.2.safetensors',storyWanClip:'umt5.safetensors',storyWanVae:'wan-vae.safetensors'
 });
 const f=await fixture(t,{props:{provider:p,dirty:true}}),html=await f.html();
 for(const [key,label] of [['storyImage','非口播图片生成'],['storyVideo','非口播视频生成']]){
  const card=html.match(new RegExp('<article[^>]*data-model-slot="'+key+'"[\\s\\S]*?<\\/article>'))?.[0]||'';
  assert(card.includes('服务地址'));assert(card.includes(label+'模型 ID'));assert(!card.includes('第四步'));
 }
 assert(html.includes('SDXL Checkpoint'));assert(html.includes('本地图片架构'));
 assert(html.includes('Wan 视频模型'));assert(html.includes('Wan 文本编码器'));assert(html.includes('Wan VAE'));
 f.vm.editStoryField('storyImageBaseUrl','http://127.0.0.1:8288');
 f.vm.editStoryField('storyWanModel','wan-replacement.safetensors');
 assert.deepEqual(f.events.slice(-2),[
  ['edit-story',{field:'storyImageBaseUrl',value:'http://127.0.0.1:8288'}],
  ['edit-story',{field:'storyWanModel',value:'wan-replacement.safetensors'}]
 ]);
});

test('非口播模型中心检查使用当前草稿且不会保存或提交生成',async t=>{
 const p=provider();Object.assign(p,{
  storyImageProtocol:'compatible',storyImageBaseUrl:'https://images.example.invalid/v1',storyImageModel:'cloud-image-v2',
  storyVideoProtocol:'comfy-wan22',storyVideoBaseUrl:'http://127.0.0.1:8188',storyWanModel:'wan-current.safetensors'
 });
 const f=await fixture(t,{props:{provider:p},call:async(action,payload)=>{
  if(action==='checkStoryModels')return {image:{protocol:'compatible',ready:false},video:{protocol:'comfy-wan22',ready:true}};
  return response(payload);
 }});
 await f.vm.testSlot('storyImage');
 assert.equal(f.vm.checks.value.storyImage.phase,'unknown');
 assert.deepEqual(f.calls.at(-1),{action:'checkStoryModels',payload:{provider:{
  storyImageProtocol:'compatible',storyImageBaseUrl:'https://images.example.invalid/v1',storyImageModel:'cloud-image-v2'
 }}});
 assert.equal(f.events.length,0);
});
