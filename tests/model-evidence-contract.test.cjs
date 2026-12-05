const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {beginModelCall}=require('../server/model-call-evidence.cjs');
const {Providers}=require('../server/providers.cjs');
const {StoryGenerator,createImageGenerationPlan}=require('../server/story-generator.cjs');

function temporary(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'be-model-contract-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 return root;
}
function providerFixture(config={},root){
 const store={...(root?{root}:{}),data:{settings:{provider:{baseUrl:'https://provider.invalid/v1',textProtocol:'compatible',model:'requested-text',...config}}}};
 const provider=new Providers(store,null,{get:async()=>'',getScoped:async()=> '隔离密钥'});
 let last;
 return {store,provider,ctx:{checkpoint:patch=>last=structuredClone(patch)},calls:()=>last?.modelCalls};
}
function imageFixture(t){
 const root=temporary(t),config={storyImageProtocol:'compatible',storyImageBaseUrl:'https://image.invalid/v1',storyImageModel:'requested-image'},events=[];
 const providers={headers:async()=>({}),request:async()=>({json:async()=>({model:'reported-image',data:[{b64_json:Buffer.from('隔离字节').toString('base64')}]})})};
 const generator=new StoryGenerator({data:{settings:{provider:config}}},null,providers);
 generator.assertCommerceInput=()=>{};
 generator.assertRegisteredSources=()=>{};
 generator.fitImageAndRegister=async(file,input,details)=>details;
 return {root,generator,providers,input:{aspect:'9:16',generationPlan:createImageGenerationPlan(config)},ctx:{remote:(id,remote)=>events.push({id,remote:structuredClone(remote)})},events};
}
function videoFixture(){
 const generator=new StoryGenerator({data:{settings:{provider:{}}}},null,{}),events=[];
 generator.assertAudioRemote=()=>{};
 generator.assertAudioBindings=()=>{};
 generator.assertCommerceInput=()=>{};
 generator.comfy.observe=async()=>({bind(){},check(){},collecting(){},close(){}});
 generator.comfy.submit=async()=> 'prompt-id';
 const remote={kind:'story-comfy-video-v1',baseUrl:'http://127.0.0.1:8188',model:'requested-video',clientId:'client-id',graph:{},graphSha256:'graph-hash',input:{},submissionState:'submitting',mediaKind:'video'};
 return {generator,remote,events,ctx:{remote:(id,value)=>events.push({id,remote:structuredClone(value)})}};
}

test('通用调用明确记录requestedModel和origin，兼容旧model且不补造返回身份',()=>{
 const patches=[],finish=beginModelCall({checkpoint:x=>patches.push(x)},{capability:'text',model:'requested',protocol:'compatible',baseUrl:'https://private.invalid/v1'});
 assert.equal(patches[0].modelCalls[0].requestedModel,'requested');
 const result=finish('failed');
 assert.equal(result.model,'requested');
 assert.equal(result.origin,'remote');
 assert.equal(result.returnedModel,undefined);
 assert(!JSON.stringify(result).includes('private.invalid'));
});

test('模型调用把提示词版本、技能来源和质量门禁提升到可核对字段',()=>{
 const patches=[];
 const finish=beginModelCall({checkpoint:value=>patches.push(value)},{
  capability:'video',model:'h3',protocol:'comfy-h3',modelVersion:'weights-r7',
  promptSource:{compilerVersion:'prompt-compiler-9',skills:[{id:'knowledge-shot',version:'v2'}]},
  qualityGate:{status:'pending',passed:false}
 });
 const call=finish('returned');
 assert.equal(call.modelVersion,'weights-r7');
 assert.equal(call.promptVersion,'prompt-compiler-9');
 assert.deepEqual(call.skillSources,[{id:'knowledge-shot',version:'v2'}]);
 assert.deepEqual(call.qualityGate,{status:'pending',passed:false});
 assert.equal(patches.at(-1).modelCalls[0].promptSource.compilerVersion,'prompt-compiler-9');
});

test('其他阶段的编译版本和质量门禁不会误归入实际模型调用',()=>{
 const patches=[];
 const finish=beginModelCall({
  checkpoint:value=>patches.push(value),
  promptCompilation:{compilerVersion:'compiler-from-context',skills:[{id:'story-beat',version:'v1'}],model:{revision:'weights-v3'}},
  promptExpertReview:{qualityGate:{status:'proposed',passed:false}}
 },{
  capability:'speech',model:'voicestudio',protocol:'voicestudio-local',promptSource:{compilerVersion:8}
 });
 const call=finish('returned');
 assert.equal(call.promptVersion,8);
 assert.equal(call.modelVersion,undefined);
 assert.equal(call.skillSources,undefined);
 assert.equal(call.qualityGate,undefined);
});

test('文本成功回包的正文编号写入任务模型调用历史',async()=>{
 const f=providerFixture({model:'requested-text',visionModel:'requested-vision'});
 f.provider.request=async()=>({json:async()=>({id:'text-success-1',model:'reported-text',choices:[{message:{content:'文本正文'},finish_reason:'stop'}]})});
 const text=await f.provider.text('要求','资料',f.ctx);
 assert.equal(text.requestId,'text-success-1');
 assert.equal(f.calls().find(item=>item.capability==='text').requestId,'text-success-1');
});

test('视觉成功回包仅有响应头编号时也写入任务模型调用历史',async()=>{
 const f=providerFixture({visionModel:'requested-vision'});
 f.provider.request=async()=>({
   headers:new Headers({'x-request-id':'vision-success-1'}),
   json:async()=>({model:'reported-vision',choices:[{message:{content:'画面描述'},finish_reason:'stop'}]})
 });
 const vision=await f.provider.vision('要求','画面',['isolated-image'],f.ctx);
 assert.equal(vision.requestId,'vision-success-1');
 assert.equal(f.calls().find(item=>item.capability==='vision').requestId,'vision-success-1');
});

for(const reason of ['empty','length'])test('视觉'+reason+'失败保留真实回包模型，失败不等于没有回包',async()=>{
 const f=providerFixture({visionModel:'requested-vision'});
 f.provider.request=async()=>({json:async()=>({model:'reported-vision',choices:[{message:{content:reason==='empty'?'':'截断正文'},finish_reason:reason==='length'?'length':'stop'}]})});
 await assert.rejects(f.provider.vision('要求','画面',['isolated-image'],f.ctx));
 assert.equal(f.calls()[0].phase,'failed');
 assert.equal(f.calls()[0].returnedModel,'reported-vision');
});

test('兼容语音识别在模型历史保留实际请求、服务回包和失败凭据',async t=>{
 const root=temporary(t),audio=path.join(root,'audio.wav');
 fs.writeFileSync(audio,'测试音频传输夹具');
 const f=providerFixture({asrModel:'requested-asr'},root);
 f.store.asset=()=>({type:'audio',path:audio,name:'audio.wav'});
 let reply={id:'asr-request-1',model:'reported-asr',text:'识别正文',segments:[]};
 f.provider.request=async(_url,options)=>{
  assert.equal(options.body.get('model'),'requested-asr');
  assert.equal(f.calls().at(-1).phase,'requesting');
  return {json:async()=>reply};
 };
 await f.provider.transcribe('sample',f.ctx);
 assert.deepEqual(f.calls().map(({capability,model,phase,returnedModel,requestId})=>({capability,model,phase,returnedModel,requestId})),[
  {capability:'asr',model:'requested-asr',phase:'returned',returnedModel:'reported-asr',requestId:'asr-request-1'}
 ]);
 reply={id:'asr-request-2',text:''};
 await assert.rejects(f.provider.transcribe('sample',f.ctx),/没有返回文本/);
 const failed=f.calls().at(-1);
 assert.equal(failed.phase,'failed');
 assert.equal(failed.requestId,'asr-request-2');
 assert.equal(failed.returnedModel,undefined);
});

test('Claude原生协议经过真实用量守卫，保留独立协议证据并按真实usage结算',async t=>{
 const f=providerFixture({textRoles:{enabled:true,copy:{protocol:'anthropic',baseUrl:'https://claude.invalid/v1',model:'requested-claude'}}},temporary(t));
 f.provider.request=async()=>({json:async()=>({model:'reported-claude',content:[{type:'text',text:'正文'}],stop_reason:'end_turn',usage:{input_tokens:10,output_tokens:5}})});
 const result=await f.provider.text('要求','资料',f.ctx,{role:'copy'});
 assert.equal(result.modelExecution.provider,'anthropic');
 assert.equal(result.modelExecution.requestedModel,'requested-claude');
 assert.equal(result.modelExecution.returnedModel,'reported-claude');
 assert.equal(f.provider.usageGuard.info().tokens,15);
});

test('云图成功记录真实提交名和真实返回名，计划名不能替代回包',async t=>{
 const f=imageFixture(t),result=await f.generator.cloudImage(f.input,'提示',[],f.root,f.ctx);
 assert.equal(result.modelExecution.requestedModel,'requested-image');
 assert.equal(result.modelExecution.submittedModel,'requested-image');
 assert.equal(result.modelExecution.returnedModel,'reported-image');
 assert.equal(result.modelExecution.origin,'remote');
});

test('云图回包有真实模型但没有图片时保留身份并记录unknown，不能伪称未提交',async t=>{
 const f=imageFixture(t);
 f.providers.request=async()=>({json:async()=>({model:'reported-image',data:[]})});
 await assert.rejects(f.generator.cloudImage(f.input,'提示',[],f.root,f.ctx),error=>error.unknown===true);
 assert.equal(f.events.at(-1).remote.modelExecution.phase,'submitting');
 assert.equal(f.events.at(-1).remote.modelExecution.status,'unknown');
 assert.equal(f.events.at(-1).remote.modelExecution.returnedModel,'reported-image');
});

for(const status of [400,503])test('云图HTTP '+status+'区分确认失败和提交未知，均不伪造返回模型',async t=>{
 const f=imageFixture(t);
 f.providers.request=async()=>{throw Error('模型服务返回HTTP '+status);};
 await assert.rejects(f.generator.cloudImage(f.input,'提示',[],f.root,f.ctx));
 assert.equal(f.events.at(-1).remote.modelExecution.phase,status===400?'failed':'submitting');
 assert.equal(f.events.at(-1).remote.modelExecution.status,status===400?'failed':'unknown');
 assert.equal(f.events.at(-1).remote.modelExecution.returnedModel,undefined);
});

for(const status of ['error','cancelled'])test('Comfy确认'+status+'落入执行凭据，保留原任务ID与无回包边界',async()=>{
 const f=videoFixture();
 f.generator.comfy.json=async()=>({'prompt-id':{status:{status_str:status,messages:[]}}});
 await assert.rejects(f.generator.executeComfy(f.remote,f.ctx),error=>error.remoteConfirmed===true&&error.remoteStatus===(status==='error'?'failed':'cancelled'));
 const last=f.events.at(-1);
 assert.equal(last.id,'prompt-id');
 assert.equal(last.remote.modelExecution.requestedModel,'requested-video');
 assert.equal(last.remote.modelExecution.phase,status==='error'?'failed':'cancelled');
 assert.equal(last.remote.modelExecution.returnedModel,undefined);
});

test('Comfy接受后断网保留unknown而非确认失败，不重新提交',async()=>{
 const f=videoFixture();let submits=0;
 f.generator.comfy.submit=async()=>{submits++;return 'prompt-id';};
 f.generator.comfy.json=async()=>{throw Error('隔离断网');};
 await assert.rejects(f.generator.executeComfy(f.remote,f.ctx),error=>error.unknown===true);
 assert.equal(submits,1);
 assert.equal(f.events.at(-1).remote.modelExecution.phase,'unknown');
});

for(const status of ['failed','cancelled'])test('视频桥确认'+status+'记录真实返回身份和失败阶段',async()=>{
 const f=videoFixture(),remote={kind:'story-video-bridge-v1',baseUrl:'https://bridge.invalid',clientId:'client-id',model:'requested-video',input:{},modelExecution:{requestedModel:'requested-video',submittedModel:'requested-video',phase:'accepted'}};
 await assert.rejects(f.generator.waitBridge({status,model:'reported-video'},'job-id',remote,f.ctx),error=>error.remoteConfirmed===true);
 assert.equal(f.events.at(-1)?.remote.modelExecution.phase,status);
 assert.equal(f.events.at(-1)?.remote.modelExecution.returnedModel,'reported-video');
});

test('历史视频无执行凭据时确认失败仍不按当前配置补造身份',async()=>{
 const f=videoFixture();
 await assert.rejects(f.generator.waitBridge({status:'failed',model:'reported-video'},'old-job',{kind:'story-video-bridge-v1',baseUrl:'https://bridge.invalid',input:{}},f.ctx));
 assert(f.events.every(row=>!row.remote.modelExecution));
});

test('图片服务已完成但本地收片失败时，模型完成身份不回退为生成失败',async t=>{
 const f=imageFixture(t);
 f.generator.fitImageAndRegister=async()=>{throw Error('隔离收片失败');};
 await assert.rejects(f.generator.cloudImage(f.input,'提示',[],f.root,f.ctx));
 assert.equal(f.events.at(-1).remote.modelExecution.phase,'completed');
 assert.equal(f.events.at(-1).remote.submissionState,'completed');
 assert.equal(f.events.at(-1).remote.modelExecution.returnedModel,'reported-image');
});

test('图片服务返回实际下载地址后下载失败，保留生成完成与真实模型身份',async t=>{
 const f=imageFixture(t);
 f.providers.request=async()=>({json:async()=>({model:'reported-image',data:[{url:'https://cdn.invalid/output.png'}]})});
 f.generator.download=async()=>{throw Error('隔离下载失败');};
 await assert.rejects(f.generator.cloudImage(f.input,'提示',[],f.root,f.ctx),error=>error.localProcessing===true&&error.remoteStatus==='succeeded');
 assert.equal(f.events.at(-1).remote.modelExecution.phase,'completed');
 assert.equal(f.events.at(-1).remote.modelExecution.returnedModel,'reported-image');
});

test('数字人桥失败回包中的真实模型保留在统一调用记录中',async t=>{
 const root=temporary(t),file=path.join(root,'input.bin');fs.writeFileSync(file,'隔离素材');
 const source={assetId:'input',path:file,type:'video',size:fs.statSync(file).size,mtimeMs:fs.statSync(file).mtimeMs};
 const f=providerFixture(),context={protocol:'compatible',avatarUrl:'https://avatar.invalid',audio:{path:file,name:'audio'},video:{path:file,name:'video'},input:{model:'requested-avatar',audio:source,video:source,shotAvatars:[],shots:[]}};
 f.provider.request=async()=>({json:async()=>({status:'failed',model:'reported-avatar',error:'隔离失败'})});
 await assert.rejects(f.provider.avatar({},f.ctx,context),/隔离失败/);
 assert.equal(f.calls()[0].phase,'failed');
 assert.equal(f.calls()[0].requestedModel,'requested-avatar');
 assert.equal(f.calls()[0].returnedModel,'reported-avatar');
});

test('模型发现清单只代表列举，不产生生成执行证据',async()=>{
 const {ModelDiscovery}=require('../server/model-discovery.cjs'),f=providerFixture(),discovery=new ModelDiscovery(f.provider);
 discovery.json=async()=>({data:[{id:'listed-model'}]});
 const result=await discovery.discover({requestId:'evidence-list-only',capability:'text'});
 assert.equal(result.status,'ready');
 assert.equal(result.generationVerified,false);
 assert.equal(result.models[0].generationVerified,false);
 assert.equal(result.models[0].returnedModel,undefined);
 assert.equal(result.modelExecution,undefined);
 assert.equal(f.calls(),undefined);
});

for(const [status,jobId,phase]of [['cancelled','','cancelled'],['running','accepted-job','unknown']])test('数字人桥'+status+'如实记录'+phase+'，不丢已回包身份',async t=>{
 const root=temporary(t),file=path.join(root,'input.bin');fs.writeFileSync(file,'隔离素材');
 const stat=fs.statSync(file),source={assetId:'input',path:file,type:'video',size:stat.size,mtimeMs:stat.mtimeMs};
 const f=providerFixture(),context={protocol:'compatible',avatarUrl:'https://avatar.invalid',audio:{path:file,name:'audio'},video:{path:file,name:'video'},input:{model:'requested-avatar',audio:source,video:source,shotAvatars:[],shots:[]}};
 f.ctx.remote=()=>{};
 f.provider.request=async()=>({json:async()=>({status,jobId,model:'reported-avatar'})});
 await assert.rejects(f.provider.avatar({},f.ctx,context));
 assert.equal(f.calls()[0].phase,phase);
 assert.equal(f.calls()[0].returnedModel,'reported-avatar');
});

test('Comfy未知提交查回原任务成功后更新状态，不遗留unknown或重提',async()=>{
 const f=videoFixture();let submits=0;
 f.generator.comfy.submit=async()=>{submits++;throw Object.assign(Error('隔离提交丢包'),{unknown:true});};
 await assert.rejects(f.generator.executeComfy(f.remote,f.ctx));
 const original=f.events.at(-1).remote;
 assert.equal(original.modelExecution.phase,'submitting');
 assert.equal(original.modelExecution.status,'unknown');
 f.generator.comfy.json=async()=>({'found-id':{status:{status_str:'success'},outputs:{out:{videos:[{filename:'output.mp4',type:'output'}]}}}});
 f.generator.collectComfy=async(file,id,remote)=>remote;
 const result=await f.generator.executeComfy({...original,outputNode:'out'},f.ctx,'found-id');
 assert.equal(submits,1);
 assert.equal(result.modelExecution.phase,'completed');
 assert.equal(result.modelExecution.status,'completed');
 assert.equal(result.modelExecution.requestedModel,'requested-video');
 assert.equal(result.modelExecution.returnedModel,undefined);
});
