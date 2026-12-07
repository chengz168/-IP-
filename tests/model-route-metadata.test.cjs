const test=require('node:test'),assert=require('node:assert/strict');
const {Providers}=require('../server/providers.cjs');
const {StoryGenerator}=require('../server/story-generator.cjs');

function fixture(config={}){
 const store={data:{settings:{provider:{baseUrl:'http://127.0.0.1:11434',textProtocol:'ollama',model:'requested-text',...config}}}};
 const provider=new Providers(store,null,{get:async()=>'',getScoped:async()=> 'isolated-key'});
 let checkpoint;
 const ctx={checkpoint:patch=>checkpoint=structuredClone(patch)};
 provider.request=async()=>({json:async()=>({model:'reported-text',message:{content:'正文'},done_reason:'stop',choices:[{message:{content:'正文'},finish_reason:'stop'}]})});
 return {store,provider,ctx,calls:()=>checkpoint?.modelCalls};
}

test('文本结果与调用证据区分请求模型、返回模型和角色回退原因',async()=>{
 const f=fixture({textRoles:{enabled:false}});
 const result=await f.provider.text('要求','资料',f.ctx,{role:'copy'});
 assert.equal(result.returnedModel,'reported-text');
 assert.equal(result.modelExecution.model,'requested-text');
 assert.equal(result.modelExecution.returnedModel,'reported-text');
 assert.equal(result.modelExecution.source,'local');
 assert.equal(result.modelExecution.provider,'ollama');
 assert.equal(result.modelExecution.fallback,true);
 assert.equal(result.modelExecution.fallbackReason,'text-roles-disabled');
 assert.equal(f.calls()[0].fallbackReason,'text-roles-disabled');
});

test('角色未配置记录回退原因；明确角色请求失败不补造返回模型',async()=>{
 const f=fixture({textRoles:{enabled:true,copy:{},review:{},reasoning:{}}});
 await f.provider.text('要求','资料',f.ctx,{role:'reasoning'});
 assert.equal(f.calls()[0].fallbackReason,'text-role-unconfigured');
 for(const role of ['copy','review','reasoning'])f.store.data.settings.provider.textRoles[role]={baseUrl:'https://route.invalid/v1',model:'requested-'+role};
 f.provider.request=async()=>{throw Error('隔离断网');};
 await assert.rejects(f.provider.text('要求','资料',f.ctx,{role:'reasoning'}),/隔离断网/);
 const failed=f.calls()[1];
 assert.equal(failed.source,'remote');
 assert.equal(failed.provider,'openai-compatible');
 assert.equal(failed.fallback,false);
 assert.equal(failed.fallbackReason,'');
 assert.equal(failed.returnedModel,undefined);
 assert.equal(failed.phase,'failed');
});

test('远程Ollama与回环兼容服务按实际地址分类，不将协议当执行位置',async()=>{
 for(const [baseUrl,textProtocol,source,provider]of [
  ['https://remote.invalid','ollama','remote','ollama'],
  ['http://127.0.0.1:1234/v1','compatible','local','openai-compatible']
 ]){
  const f=fixture({baseUrl,textProtocol}),result=await f.provider.text('要求','资料',f.ctx);
  assert.equal(result.modelExecution.source,source);
  assert.equal(result.modelExecution.provider,provider);
  assert.equal(result.modelExecution.fallback,false);
  assert(!JSON.stringify(result.modelExecution).includes(baseUrl));
 }
});

test('视觉回包透传上游报告的模型身份及本地来源',async()=>{
 const f=fixture({visionBaseUrl:'http://localhost:11434',visionModel:'requested-vision',visionProtocol:'ollama'});
 const result=await f.provider.vision('说明','图片',['isolated-image'],f.ctx);
 assert.equal(result.returnedModel,'reported-text');
 assert.equal(result.modelExecution.model,'requested-vision');
 assert.equal(f.calls()[0].source,'local');
});

test('声音统一入口记录真实完成和失败，不拿配置名伪造服务返回模型',async()=>{
 const f=fixture({ttsProtocol:'voicestudio-local',voiceStudioBaseUrl:'http://127.0.0.1:8800',voiceStudioModel:'requested-voice'});
 const draft={finalText:'配音正文',voice:{speed:1}},context={provider:f.store.data.settings.provider,voices:[]};
 f.provider.localVoiceStudio=()=>({synthesize:async()=>({id:'audio',speech:{engine:'voicestudio-local',model:'requested-voice'}})});
 const asset=await f.provider.speech(draft,f.ctx,context);
 assert.equal(asset.id,'audio');
 assert.equal(f.calls()[0].capability,'speech');
 assert.equal(f.calls()[0].provider,'voicestudio-local');
 assert.equal(f.calls()[0].source,'local');
 assert.equal(f.calls()[0].phase,'returned');
 assert.equal(f.calls()[0].returnedModel,undefined);
 f.provider.localVoiceStudio=()=>({synthesize:async()=>{throw Error('隔离声音失败');}});
 await assert.rejects(f.provider.speech(draft,f.ctx,context),/隔离声音失败/);
 assert.equal(f.calls()[1].phase,'failed');
});

test('Comfy视频提交与收片沿用同一执行证据，接受不伪称模型回报',async()=>{
 const generator=new StoryGenerator({data:{settings:{provider:{}}}},null,{}),events=[];
 generator.assertAudioRemote=()=>{};
 generator.assertAudioBindings=()=>{};
 generator.assertCommerceInput=()=>{};
 generator.comfy.observe=async()=>({bind(){},close(){}});
 generator.comfy.submit=async()=> 'isolated-prompt';
 generator.waitComfy=async(id,remote)=>remote;
 const result=await generator.executeComfy({kind:'story-comfy-video-v1',baseUrl:'http://127.0.0.1:8188',model:'submitted-h3',clientId:'client',graph:{},graphSha256:'hash',mediaKind:'video',input:{},submissionState:'submitting'},{remote:(id,value)=>events.push(structuredClone(value))});
 assert.equal(events[0].modelExecution.phase,'submitting');
 assert.equal(result.modelExecution.submittedModel,'submitted-h3');
 assert.equal(result.modelExecution.provider,'comfyui');
 assert.equal(result.modelExecution.source,'local');
 assert.equal(result.modelExecution.phase,'accepted');
 assert.equal(result.modelExecution.returnedModel,undefined);
});

test('前端归一化只透传安全路由字段，声音与远程提交都不丢执行来源',async()=>{
 const {normalizePromptExpertReview}=await import('../src/prompt-expert-ui.mjs');
 const metadata={provider:'ollama',source:'local',fallback:true,fallbackReason:'text-role-unconfigured'};
 const voice=normalizePromptExpertReview({stage:'voice'},{run:{checkpoint:{modelCalls:[{capability:'speech',model:'voice-a',phase:'returned',...metadata,baseUrl:'private',apiKey:'private'}]}}});
 assert.equal(voice.modelEvidence.modelCalls[0].source,'local');
 assert.equal(voice.modelEvidence.modelCalls[0].fallbackReason,metadata.fallbackReason);
 assert(!JSON.stringify(voice.modelEvidence).includes('private'));
 const video=normalizePromptExpertReview({stage:'video'},{run:{remote:{model:'h3',submissionState:'accepted',modelExecution:{provider:'comfyui',source:'local',fallback:false,fallbackReason:''}}}});
 assert.equal(video.modelEvidence.submission.provider,'comfyui');
 assert.equal(video.modelEvidence.submission.fallback,false);
});

test('视频桥结束回包报告的模型进入收片证据，不被请求模型覆盖',async t=>{
 const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),root=fs.mkdtempSync(path.join(os.tmpdir(),'route-bridge-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const generator=new StoryGenerator({outputDir:()=>root,data:{settings:{provider:{}}}},null,{}),events=[];
 generator.download=async(url,file)=>fs.writeFileSync(file,'隔离视频字节');
 generator.register=async(file,kind,input,details)=>({storyGeneration:details});
 const remote={baseUrl:'https://bridge.invalid/jobs',clientId:'client',model:'requested-video',input:{},modelExecution:{provider:'bridge',source:'remote',fallback:false,fallbackReason:'',submittedModel:'requested-video',phase:'accepted'}};
 const result=await generator.waitBridge({status:'succeeded',videoUrl:'https://cdn.invalid/video',model:'reported-video'},'job',remote,{remote:(id,value)=>events.push(value)});
 assert.equal(result.storyGeneration.modelExecution.returnedModel,'reported-video');
 assert.equal(result.storyGeneration.modelExecution.submittedModel,'requested-video');
 assert.equal(events[0].modelExecution.phase,'completed');
});

test('实际服务state透传运行模型证据，未回报的模型保持缺项',async t=>{
 const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),root=fs.mkdtempSync(path.join(os.tmpdir(),'route-ipc-'));
 const previous=new Set(process.listeners('exit'));
 t.after(()=>{for(const listener of process.listeners('exit'))if(!previous.has(listener))process.removeListener('exit',listener);fs.rmSync(root,{recursive:true,force:true});});
 const service=require('./support/licensed-service.cjs').createService(root),id=service.store.draft().id;
 Object.assign(service.providers.config(),{baseUrl:'http://127.0.0.1:11434',textProtocol:'ollama',model:'requested-ipc',textRoles:{enabled:false}});
 service.providers.request=async()=>({json:async()=>({message:{content:'隔离正文'},done_reason:'stop'})});
 await service.runtime.run('rewrite',id,{},ctx=>service.providers.text('要求','资料',ctx,{role:'copy'}));
 const state=await service.invoke('state'),run=state.runs.find(row=>row.draftId===id);
 assert.equal(run.output.modelExecution.source,'local');
 assert.equal(run.checkpoint.modelCalls[0].fallbackReason,'text-roles-disabled');
 assert.equal(run.checkpoint.modelCalls[0].returnedModel,undefined);
 const persisted=JSON.parse(fs.readFileSync(service.store.file,'utf8')).runs[0];
 assert.deepEqual(persisted.output.modelExecution,run.output.modelExecution);
});

test('数字人口型入口也透传服务适配器和执行来源，配置名不升级为返回名',async()=>{
 const f=fixture(),context={protocol:'musetalk-local',input:{model:'MuseTalk-1.5'}};
 f.provider.avatarOutput=async()=>({id:'avatar-video'});
 const result=await f.provider.avatar({},f.ctx,context);
 assert.equal(result.modelExecution.provider,'musetalk-local');
 assert.equal(result.modelExecution.source,'local');
 assert.equal(f.calls()[0].capability,'video');
 assert.equal(result.modelExecution.returnedModel,undefined);
});

test('数字人桥下载保留结束回包的模型与请求模型，两者分开记录',async t=>{
 const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),root=fs.mkdtempSync(path.join(os.tmpdir(),'route-avatar-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const f=fixture();
 Object.assign(f.store,{outputDir:()=>root,save(){},addAsset:(file,metadata)=>({id:'avatar',...metadata})});
 f.provider.media={probe:async()=>({streams:[{codec_type:'video'}],format:{duration:2}})};
 f.provider.request=async()=>({arrayBuffer:async()=>Buffer.from('隔离视频字节')});
 const asset=await f.provider.downloadAvatar({videoUrl:'https://cdn.invalid/video',model:'reported-avatar'},f.ctx,{avatarUrl:'https://avatar.invalid',model:'requested-avatar'});
 assert.equal(asset.modelExecution.submittedModel,'requested-avatar');
 assert.equal(asset.modelExecution.returnedModel,'reported-avatar');
 assert.equal(asset.modelExecution.source,'remote');
 assert.equal(asset.modelExecution.phase,'completed');
});
