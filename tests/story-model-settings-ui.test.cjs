const {test}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const vue=require('vue'),sfc=require('@vue/compiler-sfc'),{compile}=require('@vue/compiler-dom'),{renderToString}=require('@vue/server-renderer');
const clone=value=>JSON.parse(JSON.stringify(value));
async function fixture(t,options={}){
 const {storyModelSettingsValue}=await import('../src/story-ui.mjs');
 const state=vue.ref({settings:{provider:{storyImageProtocol:'compatible',storyImageBaseUrl:'https://image.example.invalid/v1',storyImageModel:'saved-image',storyVideoProtocol:'bridge',storyVideoBaseUrl:'https://video.example.invalid/submit',storyVideoModel:'saved-video'}},runs:[],workflowJobs:[]});
 const props=vue.reactive({disabled:false,disabledReason:'',...options.props}),calls=[],refreshes=[],messages=[],events=[];
 let saved;
 const call=async(action,payload)=>{calls.push({action,payload:payload?clone(payload):undefined});if(options.call)return options.call(action,payload);if(action==='saveStoryModels'){saved=clone(payload.provider);return saved;}return {image:{protocol:'compatible'},video:{protocol:'bridge'}};};
 const refresh=async(...args)=>{refreshes.push(args);if(options.refresh)return options.refresh(state,args);if(saved)state.value.settings.provider={...state.value.settings.provider,...saved,storyImageModel:saved.storyImageModel.trim()};};
 const busy=vue.ref(''),workflowLocked=vue.ref(false),studio={state,busy,workflowLocked,notify:(...args)=>messages.push(args),refresh};
 const filename=path.resolve(__dirname,'../src/components/StoryModelSettings.vue'),{descriptor,errors}=sfc.parse(fs.readFileSync(filename,'utf8'),{filename});assert.deepEqual(errors,[]);
 const script=sfc.compileScript(descriptor,{id:'story-model-settings-test'}),context={...vue,call,storyModelSettingsValue,inject:()=>studio};
 const code=script.content.replace(/^import .*;\r?\n/gm,'').replace('export default','return'),component=new Function(...Object.keys(context),code)(...Object.values(context)),scope=vue.effectScope();
 const vm=scope.run(()=>component.setup(props,{expose(){},emit:(...args)=>events.push(args)}));t.after(()=>scope.stop());
 const html=()=>{const render=new Function('Vue',compile(descriptor.template.content,{mode:'function',prefixIdentifiers:true}).code)(vue);return renderToString(vue.createSSRApp({setup:()=>({...vue.toRefs(props),...vm}),render}));};
 return {vm,props,state,busy,workflowLocked,calls,refreshes,messages,events,html,descriptor,filename};
}

test('折叠入口可见保存状态和展开说明，云端地址及实际模型ID有独立填写提示',async t=>{
 const f=await fixture(t);let html=await f.html();
 assert(html.includes('已保存'));assert(html.includes('展开后填写服务地址与模型 ID'));
 f.vm.open();html=await f.html();
 assert(html.includes('云端图片模型 ID'));assert(html.includes('填写服务商实际提供的模型 ID'));
 const address=html.match(/<input[^>]*aria-label="非口播图片服务地址"[^>]*>/)?.[0]||'';
 assert(address.includes('Base URL'));assert(!address.includes('placeholder="http://127.0.0.1:8188"'));
 assert(html.includes('保存后会刷新当前配置'));assert(html.includes('检查不会提交生成'));
 f.vm.config.value.storyImageModel='changed';assert((await f.html()).includes('未保存'));
});

test('非口播保存采用显式状态刷新，读回服务端规范化配置且不改变任务',async t=>{
 const f=await fixture(t),runs=clone(f.state.value.runs);
 f.vm.config.value.storyImageModel='  new-image  ';
 await f.vm.save(false);
 assert.deepEqual(f.refreshes,[[false,{priority:'explicit'}]]);
 assert.equal(f.calls[0].action,'saveStoryModels');assert.equal(f.calls.length,1);
 assert.equal(f.vm.config.value.storyImageModel,'new-image');assert.equal(f.vm.dirty.value,false);assert.equal(f.vm.currentConfigSaved.value,true);
 assert((await f.html()).includes('已保存'));assert.deepEqual(clone(f.state.value.runs),runs);
});

test('保存失败保留模型输入且不刷新，不显示已保存成功',async t=>{
 const f=await fixture(t,{call:async()=>{throw Error('保存失败夹具');}});
 f.vm.config.value.storyImageModel='unsaved-model';await f.vm.save(false);
 assert.equal(f.refreshes.length,0);assert.equal(f.vm.config.value.storyImageModel,'unsaved-model');assert.equal(f.vm.dirty.value,true);
 assert.equal(f.messages.at(-1)[1],'error');assert((await f.html()).includes('未保存'));
});

test('保存并检查先刷新后检查已存配置，云端检查只标为配置待验证',async t=>{
 const f=await fixture(t);f.vm.open();f.vm.config.value.storyImageModel='new-image';
 await f.vm.save(true);
 assert.deepEqual(f.calls.map(call=>call.action),['saveStoryModels','checkStoryModels']);
 assert.deepEqual(f.refreshes,[[false,{priority:'explicit'}]]);
 assert.equal(f.vm.inspectionSaved.value,true);
 const html=await f.html();assert(html.includes('云端配置 · 需实际生成验证'));assert(!html.includes('所需节点与权重齐备，尚未验证生成'));
});

test('禁用原因在折叠状态也可读，展开可查看但保存检查和所有输入均禁用',async t=>{
 const f=await fixture(t,{props:{disabled:true,disabledReason:'角色声音处理中，请稍候'}});
 assert((await f.html()).includes('角色声音处理中，请稍候'));
 f.vm.open();const html=await f.html();
 for(const control of html.match(/<(?:input|select)\b[^>]*>/g)||[])assert(control.includes('disabled'),control);
 await f.vm.save(false);await f.vm.discover();assert.equal(f.calls.length,0);
});

test('后台刷新保留未保存模型；已保存页同步新配置且过期检查立即失效',async t=>{
 const f=await fixture(t);await f.vm.discover();assert(f.vm.inspection.value);
 f.state.value.settings.provider.storyImageModel='external-model';await vue.nextTick();
 assert.equal(f.vm.inspection.value,null);assert.equal(f.vm.config.value.storyImageModel,'external-model');
 f.vm.config.value.storyImageModel='my-unsaved-model';
 f.state.value.settings.provider.storyImageModel='external-model-two';await vue.nextTick();
 assert.equal(f.vm.config.value.storyImageModel,'my-unsaved-model');assert.equal(f.vm.serverChanged.value,true);
});

test('真实非口播模型表单脚本模板样式可编译',async t=>{
 const f=await fixture(t),script=sfc.compileScript(f.descriptor,{id:'story-model-compile'});
 assert.deepEqual(sfc.compileTemplate({filename:f.filename,id:'story-model-compile',source:f.descriptor.template.content,compilerOptions:{bindingMetadata:script.bindings}}).errors,[]);
 for(const style of f.descriptor.styles)assert.deepEqual(sfc.compileStyle({filename:f.filename,id:'data-v-story-model-compile',source:style.content,scoped:style.scoped}).errors,[]);
});
