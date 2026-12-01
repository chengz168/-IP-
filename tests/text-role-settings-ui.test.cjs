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
 const helpers=Object.assign({},...await Promise.all(['provider-key-drafts','model-settings','typography','release-ui'].map(name=>import('../src/'+name+'.mjs'))));
 const provider={textProtocol:'ollama',baseUrl:'http://127.0.0.1:11434/v1',model:'existing-local-model',...options.provider};
 const state=vue.ref({settings:{theme:'default',fontSize:'comfortable',view:'new',provider,localEnvironment:{autoStart:true}},keyConfigured:true,capabilityKeyConfigured:{text:true,...options.configured},drafts:[],assets:[],runs:[]});
 const initial=clone(state.value),calls=[],messages=[];let guard;
 const call=async(action,payload)=>{calls.push({action,payload:clone(payload)});if(options.call)return options.call(action,payload,state);return true;};
 const studio={state,busy:vue.ref(''),act:async(_,work)=>work(),notify:message=>messages.push(message),showDialog(){},refresh:async()=>{},registerPageLeaveGuard:value=>{guard=value;return()=>{};}};
 const f=compileSetup('src/views/SettingsView.vue',{computed:vue.computed,inject:()=>studio,ref:vue.ref,watch:vue.watch,nextTick:vue.nextTick,onBeforeUnmount(){},I:{},call,Modal:{},PromptManager:{},ModelPicker:{},CapabilityKeys:{},LocalEnvironment:{},ActivationDialog:{},CreativeLearning:{},window:{studio:{}},...helpers},{initialTab:'models'});
 t.after(f.dispose);return {...f,state,initial,calls,messages,guard:()=>guard};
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

test('旧设置保持默认文本来源，三角色不预填地址或模型且不修改已保存配置',async t=>{
 const f=await settingsFixture(t);
 assert.equal(f.vm.config.value.provider.textRoles.enabled,false);
 for(const {id} of f.vm.textRoleDefinitions)assert.deepEqual(clone(f.vm.config.value.provider.textRoles[id]),{baseUrl:'',model:'',maxTokens:''});
 assert.equal(f.vm.config.value.provider.model,'existing-local-model');assert(!f.vm.settingsDirty.value);assert.deepEqual(clone(f.state.value),f.initial);assert.equal(f.calls.length,0);
});

test('启用后逐项校验地址模型和独立密钥，不从全局或文本密钥推断可用',async t=>{
 const f=await settingsFixture(t);f.vm.config.value.provider.textRoles.enabled=true;
 let focused=false;f.vm.textRoleErrorSummary.value={focus(){focused=true;}};
 assert.equal(f.vm.textRoleFieldError('copy','baseUrl'),'');
 assert.equal(await f.vm.save(),false);assert.equal(f.calls.length,0);
 assert.match(f.vm.textRoleFieldError('copy','baseUrl'),/HTTPS/);assert.match(f.vm.textRoleFieldError('review','model'),/模型 ID/);
 for(const {scope} of f.vm.textRoleDefinitions)assert.match(f.vm.keyDrafts.value[scope].error,/单独配置/);
 assert.equal(f.vm.textRoleErrorItems.value.length,9);assert(focused);assert.equal(f.vm.settingsDirty.value,true);
});

test('三角色可用同一网关与密钥，显式保存才提交且不改变默认文本配置',async t=>{
 const f=await settingsFixture(t);fillRoles(f);assert.equal(f.calls.length,0);
 assert.equal(await f.vm.save(),true);assert.equal(f.calls.length,1);
 const payload=f.calls[0].payload;assert.equal(f.calls[0].action,'saveSettings');assert.equal(payload.provider.model,'existing-local-model');assert.equal(payload.provider.baseUrl,'http://127.0.0.1:11434/v1');
 assert.deepEqual(Object.keys(payload.capabilityKeys).sort(),['textCopy','textReasoning','textReview']);
 for(const {id,scope} of f.vm.textRoleDefinitions){assert.equal(payload.capabilityKeys[scope],'test-role-credential');assert.equal(payload.provider.textRoles[id].model,'gateway-provided-'+id);assert.equal(f.vm.keyDrafts.value[scope].value,'');}
 assert(!JSON.stringify(payload.provider).includes('test-role-credential'));assert.equal(f.vm.settingsDirty.value,false);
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

test('恢复旧版设置后补齐空角色表单，不留下待保存误报或覆盖默认模型',async t=>{
 const f=await settingsFixture(t,{call:async action=>{assert.equal(action,'restoreBackup');return{drafts:1,assets:0,safetyDirectory:'test-backup',note:'测试回执'};}});
 fillRoles(f,{keys:false});await f.vm.restore();assert.equal(f.calls.length,1);assert.equal(f.vm.config.value.provider.textRoles.enabled,false);
 assert.equal(f.vm.config.value.provider.model,'existing-local-model');assert.deepEqual(clone(f.vm.config.value.provider.textRoles.review),{baseUrl:'',model:'',maxTokens:''});assert(!f.vm.settingsDirty.value);
});

test('实际设置模板渲染三个角色的地址与模型输入，错误汇总链接均指向对应字段',async t=>{
 const f=await settingsFixture(t);f.vm.config.value.provider.textRoles.enabled=true;await f.vm.save();
 const render=new Function('Vue',compile(f.descriptor.template.content,{mode:'function',prefixIdentifiers:true}).code)(vue),stub={render:()=>null};
 const html=await renderToString(vue.createSSRApp({components:{I:stub,LocalEnvironment:stub,CapabilityKeys:stub,ModelPicker:stub,Modal:stub,PromptManager:stub,ActivationDialog:stub,CreativeLearning:stub},setup:()=>({...f.vm}),render}));
 for(const {id,name} of f.vm.textRoleDefinitions){
  assert(html.includes('aria-label="'+name+'服务地址"'));assert(html.includes('aria-label="'+name+'模型 ID"'));
  assert(html.includes('href="#text-role-url-'+id+'"'));assert(html.includes('id="text-role-url-'+id+'"'));
  assert(html.includes('aria-label="'+name+'输出上限"'));assert(html.includes('id="text-role-tokens-'+id+'"'));
  assert(html.includes('aria-describedby="text-role-tokens-hint-'+id+' text-role-tokens-error-'+id+'"'));
 }
 assert.match(html,/role="switch"/);assert.match(html,/请补全模型链配置/);assert.doesNotMatch(html,/gpt-|gemini-\d|doubao-\d|claude-\d/);
 assert.equal((html.match(/min="64" max="32768" step="1"/g)||[]).length,3);assert.match(html,/留空自动/);assert.match(html,/不代表文案字数/);
});

test('调用历史按实际 role 展示职责，未知或旧调用不补造角色',async t=>{
 const state=vue.ref({settings:{provider:{}}}),draft=vue.ref({id:'draft',sourceText:'实际原稿'}),roles=['copy','review','reasoning','unknown',''];
 const f=compileSetup('src/components/WorkflowModels.vue',{computed:vue.computed,inject:()=>({state,draft,navigate(){},notify(){},refresh(){}}),ref:vue.ref,configuredStepModels:()=>[],stepModelHistory:()=>[{id:'run',status:'已返回结果',type:'改写文案',items:roles.map((role,index)=>({role,model:'actual-model-'+index,protocol:'compatible',evidence:'实际请求'}))}],modelStepNames:['学习对标','改写文案'],promptExpertHistory:()=>[],PromptExpertPanel:{},call:async()=>{}},{step:1});t.after(f.dispose);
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
