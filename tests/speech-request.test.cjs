const {test}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createService}=require('./support/licensed-service.cjs');
const {speechContext,speechRequest,speechCurrent,speechEvidence}=require('../server/speech-request.cjs');

function fixture(t){const root=fs.mkdtempSync(path.join(os.tmpdir(),'speech-input-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));const service=createService(root),d=service.store.draft();d.finalText='保留正文和旧音频。';d.voice.audioId='prior';Object.assign(service.store.data.settings.provider,{ttsProtocol:'compatible',baseUrl:'http://127.0.0.1:1/v1',ttsModel:'original-model',voice:'original-voice'});service.store.save();return {service,d};}

test('全局配音模型或音色中途变更，迟到结果仅留历史，不挂当前任务',async t=>{
 for(const change of [{ttsModel:'changed-model'},{voice:'changed-voice'},{baseUrl:'http://127.0.0.1:2/v1'},{ttsProtocol:'windows'}]){
  const {service,d}=fixture(t);let finish,context;service.providers.speech=async(_,__,captured)=>{context=captured;return new Promise(r=>finish=r);};const pending=service.handlers.speech({id:d.id});await service.invoke('saveSettings',{outputDir:'',provider:change});assert.equal(context.provider.ttsModel,'original-model');finish({id:'late-output'});assert.equal((await pending).stale,true);assert.equal(service.store.draft(d.id).voice.audioId,'prior');assert.equal(service.store.data.runs[0].output.stale,true);assert.equal(service.store.data.runs[0].parameters.input.model,'original-model');
 }
});

test('音色资源ID更新会使结果过期，固定任务音色不受无关全局音色变更影响',async t=>{
 const {service,d}=fixture(t);service.store.data.voices.push({id:'profile',remoteId:'voice-v1'});d.voice.profile='profile';let finish;service.providers.speech=async()=>new Promise(r=>finish=r);let pending=service.handlers.speech({id:d.id});service.store.data.voices[0].remoteId='voice-v2';finish({id:'old-profile'});assert.equal((await pending).stale,true);assert.equal(service.store.draft(d.id).voice.audioId,'prior');pending=service.handlers.speech({id:d.id});service.store.data.settings.provider.voice='unrelated-global';finish({id:'new-profile'});assert.equal((await pending).stale,undefined);assert.equal(service.store.draft(d.id).voice.audioId,'new-profile');
});

test('无关文字模型设置和其他未用的语音路由变化不错误丢弃有效结果',async t=>{
 const {service,d}=fixture(t);let finish;service.providers.speech=async()=>new Promise(r=>finish=r);const pending=service.handlers.speech({id:d.id});await service.invoke('saveSettings',{outputDir:'',provider:{model:'new-text-model',ttsClassicModel:'unused-classic'}});finish({id:'valid'});assert.equal((await pending).stale,undefined);assert.equal(service.store.draft(d.id).voice.audioId,'valid');
});

test('试听配置变化会标过期，并且不会替换正式配音',async t=>{
 const {service,d}=fixture(t);let finish;service.providers.speech=async()=>new Promise(r=>finish=r);const pending=service.handlers.testSpeech({id:d.id,text:'试听正文',speed:1,profile:'',model:'fast'});await service.invoke('saveSettings',{outputDir:'',provider:{voice:'changed'}});finish({id:'preview-old'});assert.equal((await pending).stale,true);assert.equal(d.voice.audioId,'prior');assert.equal(service.store.data.runs[0].parameters.input.text,'试听正文');
});

test('系统音色请求只比较实际输入，产物证据保留正文哈希且不泄露密钥',async t=>{
 const {service,d}=fixture(t);Object.assign(service.store.data.settings.provider,{ttsProtocol:'windows',systemVoice:'global',apiKey:'sensitive'});d.voice.systemVoice='task-voice';const context=speechContext(service.store.data),request=speechRequest(d,context),evidence=speechEvidence(request);service.store.data.settings.provider.systemVoice='changed-global';service.store.data.settings.provider.ttsModel='unused-model';assert.equal(speechCurrent(request,d,service.store.data),true);d.voice.systemVoice='changed-task';assert.equal(speechCurrent(request,d,service.store.data),false);assert.equal(context.provider.systemVoice,'global');assert.equal(evidence.textLength,d.finalText.length);assert.equal(evidence.textSha256.length,64);assert.equal(evidence.text,undefined);assert(!JSON.stringify(evidence).includes('sensitive'));
});

test('兼容服务使用冻结的真实模型、音色与正文，并把输入哈希写入素材',async t=>{
 const {service,d}=fixture(t),context=speechContext(service.store.data);service.store.data.settings.provider.ttsModel='changed';service.store.data.settings.provider.voice='changed';let body;service.providers.request=async(_,options)=>{body=JSON.parse(options.body);return {arrayBuffer:async()=>require('./support/speech-wav.cjs').speechWav()};};service.media.probe=async()=>({streams:[{codec_type:'audio'}],format:{duration:2}});const asset=await service.providers.speech(d,{},context);assert.equal(body.model,'original-model');assert.equal(body.voice,'original-voice');assert.equal(body.input,d.finalText);assert.equal(asset.speech.request.model,body.model);assert.equal(asset.speech.request.voice,body.voice);assert.equal(asset.speech.request.textLength,body.input.length);
});

test('VoiceStudio回执对齐实际请求，关闭审核时损坏音频也不能替换现有配音',async t=>{
 const {service,d}=fixture(t);
 const {createHash}=require('node:crypto'),{runProcess}=require('../server/media.cjs');
 const sha=value=>createHash('sha256').update(value).digest('hex');
 Object.assign(service.providers.config(),{
  ttsProtocol:'voicestudio-local',voiceStudioBaseUrl:'http://127.0.0.1:3900',
  voiceStudioModel:'omnivoice',voiceStudioVoice:'voice-c',textRoles:{enabled:false}
 });
 const file=path.join(service.store.outputDir(),'receipt-fixture.wav');
 await runProcess(service.media.binaries().ffmpeg,[
  '-v','error','-f','lavfi','-i','sine=frequency=330:sample_rate=16000','-t','0.25',file
 ]);
 const wav=fs.readFileSync(file),bodies=[];
 let audio=wav,requestId='voice-receipt-one';
 service.providers.localVoiceStudio().request=async(_url,options)=>{
  bodies.push(options.body);
  return new Response(audio,{headers:{'content-type':'audio/wav',...(requestId?{'x-request-id':requestId}:{})}});
 };
 const result=await service.invoke('speech',{id:d.id});
 const [call]=service.store.data.runs[0].checkpoint.modelCalls;
 assert.equal(call.requestId,requestId);
 assert.equal(call.requestHash,sha(bodies[0]));
 assert.equal(call.returnedModel,undefined);
 assert.equal(call.audioValidation.outputSha256,sha(wav));
 assert.equal(call.audioValidation.status,'verified');
 assert.equal(result.modelExecution.audioValidation.status,'verified');
 assert.equal(service.store.draft(d.id).voice.audioId,result.id);

 audio=wav.subarray(0,-1);requestId='';
 const assets=service.store.data.assets.length;
 await assert.rejects(service.invoke('speech',{id:d.id}),/配音产物检查失败/);
 const [rejected]=service.store.data.runs[0].checkpoint.modelCalls;
 assert.equal(rejected.phase,'returned');
 assert.equal(rejected.requestId,undefined);
 assert.equal(rejected.requestHash,sha(bodies[1]));
 assert.equal(rejected.audioValidation.status,'failed');
 assert.equal(rejected.audioValidation.outputSha256,undefined);
 assert.equal(service.store.draft(d.id).voice.audioId,result.id);
 assert.equal(service.store.data.assets.length,assets);
});

test('正式配音按冻结的台词与语音参数预审，拒绝时保留旧配音',async t=>{
 const {service,d}=fixture(t),calls=[];
 service.providers.config().textRoles={enabled:true,review:{model:'gemini-test',baseUrl:'https://review.invalid/v1'}};
 service.providers.text=async(_system,user,_ctx,options)=>{
  calls.push('review');
  assert.equal(options.role,'review');
  assert.match(user,/保留正文和旧音频。/);
  assert.match(user,/original-model/);
  assert.doesNotMatch(user,/127\.0\.0\.1/);
  return {text:JSON.stringify({issues:[{id:'voice-1',severity:'blocking',category:'text',description:'台词需要确认'}],warnings:[],suggestions:[],score:20,approved:false,summary:'需要核对台词'}),returnedModel:'gemini-test'};
 };
 service.providers.speechOutput=async()=>{calls.push('speech');throw Error('预审拒绝后仍触发了合成');};
 await assert.rejects(service.invoke('speech',{id:d.id}),/审查未通过/);
 assert.deepEqual(calls,['review']);
 assert.equal(service.store.draft(d.id).voice.audioId,'prior');
});

test('正式配音预审期间换音色不会提交旧请求，批准后只选用完整解码的音频',async t=>{
 const {service,d}=fixture(t),calls=[];
 const config=service.providers.config();
 config.textRoles={enabled:true,review:{model:'gemini-test',baseUrl:'https://review.invalid/v1'}};
 const approved={text:JSON.stringify({issues:[],warnings:[],suggestions:[],score:92,approved:true,summary:'审核通过'}),returnedModel:'gemini-test'};
 service.providers.text=async()=>{config.voice='new-voice';return approved;};
 service.providers.speechOutput=async()=>{calls.push('unexpected');};
 await assert.rejects(service.invoke('speech',{id:d.id}),/声音设置在预审期间变化/);
 assert.deepEqual(calls,[]);
 assert.equal(service.store.draft(d.id).voice.audioId,'prior');

 // 使用测试信号走真实解码，验证音频选用门禁，试听质量仍待人工验收。
 const {runProcess}=require('../server/media.cjs');
 const file=path.join(service.store.outputDir(),'review-fixture.wav');
 await runProcess(service.media.binaries().ffmpeg,[
  '-v','error','-f','lavfi','-i','sine=frequency=330:sample_rate=16000','-t','0.25',file
 ]);
 service.providers.text=async()=>{calls.push('review');return approved;};
 service.providers.speechOutput=async(draft,_ctx,context)=>{
  calls.push('speech');
  return service.store.addAsset(file,{duration:.25,speech:{request:speechEvidence(speechRequest(draft,context))}});
 };
 const asset=await service.invoke('speech',{id:d.id});
 assert.deepEqual(calls,['review','speech']);
 assert.equal(service.store.draft(d.id).voice.audioId,asset.id);
 assert.equal(asset.promptExpertReview.claudeReview.model,'gemini-test');
 assert.equal(asset.modelExecution.promptVersion,'voice-execution-review-v1');
 assert.equal(asset.modelExecution.qualityGate.reviewId,asset.promptExpertReview.id);
 assert.equal(asset.modelExecution.qualityGate.preflightStatus,'approved');
 assert.equal(asset.modelExecution.qualityGate.passed,false);
 assert.equal(service.store.data.runs[0].checkpoint.modelCalls.find(call=>call.capability==='speech').qualityGate.reviewId,asset.promptExpertReview.id);
 assert(asset.promptExpertReview.qualityGate.checks.some(check=>check.label==='实际音频完整解码'&&check.passed));
 assert.equal(asset.promptExpertReview.qualityGate.passed,false);
 assert.equal(asset.promptExpertReview.qualityGate.evidence.manualReview,false);
});

test('云端审核暂停时，手动 VoiceStudio 仍可在本机合成并标明审核未完成',async t=>{
 const {service,d}=fixture(t);
 const config=service.providers.config();
 Object.assign(config,{
  ttsProtocol:'voicestudio-local',voiceStudioBaseUrl:'http://127.0.0.1:3900',
  voiceStudioModel:'omnivoice',voiceStudioVoice:'voice-c',
  textRoles:{enabled:true,review:{model:'gemini-test',baseUrl:'https://review.invalid/v1'}}
 });
 service.providers.text=async()=>{throw Object.assign(Error('云端文本服务连续失败，今日已暂停调用'),{code:'USAGE_CIRCUIT_OPEN'});};
 const {runProcess}=require('../server/media.cjs');
 const file=path.join(service.store.outputDir(),'local-only.wav');
 await runProcess(service.media.binaries().ffmpeg,[
  '-v','error','-f','lavfi','-i','sine=frequency=340:sample_rate=16000','-t','0.25',file
 ]);
 service.providers.speechOutput=async(draft,_ctx,context)=>service.store.addAsset(file,{
  duration:.25,speech:{request:speechEvidence(speechRequest(draft,context))}
 });
 const result=await service.invoke('speech',{id:d.id});
 assert.equal(result.promptExpertReview.speechReviewAvailability.status,'unavailable');
 assert.equal(result.promptExpertReview.claudeReview,undefined);
 assert.equal(result.modelExecution.qualityGate.preflightStatus,'unavailable');
 assert.equal(result.promptExpertReview.qualityGate.passed,false);
 assert(result.promptExpertReview.qualityGate.needs.includes('待完成云端提示词审核'));
 assert.equal(service.store.draft(d.id).voice.audioId,result.id);

 service.providers.speechOutput=async()=>assert.fail('受限场景不应提交配音');
 // 自动流程及单镜画外音走同一预审，但没有手动入口的本机合成许可。
 await assert.rejects(service.providers.speech(d,{assertSpeechCurrent(){}}),/今日已暂停调用/);
 config.voiceStudioBaseUrl='https://voice.invalid';
 await assert.rejects(service.invoke('speech',{id:d.id}),/今日已暂停调用/);

 config.voiceStudioBaseUrl='http://127.0.0.1:3900';
 const review=service.providers.text;
 service.providers.text=async()=>{config.voiceStudioVoice='新音色';return review();};
 await assert.rejects(service.invoke('speech',{id:d.id}),/声音设置在预审期间变化/);
 assert.equal(service.store.draft(d.id).voice.audioId,result.id);
});
