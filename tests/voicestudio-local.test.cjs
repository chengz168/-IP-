const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {VoiceStudioLocal}=require('../server/voicestudio-local.cjs');
const {Providers}=require('../server/providers.cjs');
const {createService}=require('./support/licensed-service.cjs');

function fixture(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'voicestudio-local-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const service=createService(root);const provider=service.providers;Object.assign(provider.config(),{ttsProtocol:'voicestudio-local',voiceStudioBaseUrl:'http://127.0.0.1:3900',voiceStudioModel:'omnivoice',voiceStudioVoice:'voice-c',voiceStudioResponseFormat:'wav',voiceStudioTimeoutSeconds:'10'});return {root,service,provider};
}

test('未配置 VoiceStudio 地址或模型音色时明确阻止，不伪造成功',async t=>{
  const f=fixture(t),engine=new VoiceStudioLocal(f.service.store,f.service.media);
  const missing=await engine.check({...f.provider.config(),voiceStudioBaseUrl:''});assert.equal(missing.ready,false);assert.equal(missing.status,'unconfigured');
  await assert.rejects(engine.synthesize({finalText:'测试',voice:{speed:1}},{signal:new AbortController().signal},{provider:{...f.provider.config(),voiceStudioBaseUrl:''}}),/地址无效|服务地址/);
});

test('VoiceStudio 生成请求保存 WAV/MP3 格式、输出校验和来源凭据',async t=>{
  const f=fixture(t),engine=f.provider.localVoiceStudio(),requests=[];engine.request=async(url,options)=>{requests.push({url,body:JSON.parse(options.body),accept:options.headers.Accept});return {headers:new Headers({'content-type':'audio/wav'}),arrayBuffer:async()=>Buffer.from('fake-wave')};};f.service.media.probe=async()=>({streams:[{codec_type:'audio'}],format:{duration:1.25}});
  const asset=await engine.synthesize({finalText:'自然地说完这句。',voice:{speed:1.1}},{signal:new AbortController().signal},{provider:f.provider.config()});
  assert.equal(asset.type,'audio');assert.equal(asset.origin,'voicestudio-local');assert.equal(asset.speech.format,'wav');assert.equal(requests[0].url,'http://127.0.0.1:3900/v1/audio/speech');assert.equal(requests[0].body.response_format,'wav');assert.equal(requests[0].body.model,'omnivoice');assert.equal(requests[0].body.voice,'voice-c');assert.equal(asset.speech.provenance.outputSha256.length,64);assert(fs.existsSync(asset.path));
});

test('无音轨、零时长和取消都不写入素材',async t=>{
  const f=fixture(t),engine=f.provider.localVoiceStudio();engine.request=async()=>({headers:new Headers({'content-type':'audio/mpeg'}),arrayBuffer:async()=>Buffer.from('fake')});
  f.service.media.probe=async()=>({streams:[{codec_type:'video'}],format:{duration:1}});await assert.rejects(engine.synthesize({finalText:'测试',voice:{speed:1}},{signal:new AbortController().signal},{provider:f.provider.config()}),/有效音轨/);assert.equal(f.service.store.data.assets.length,0);
  f.service.media.probe=async()=>({streams:[{codec_type:'audio'}],format:{duration:0}});await assert.rejects(engine.synthesize({finalText:'测试',voice:{speed:1}},{signal:new AbortController().signal},{provider:f.provider.config()}),/有效音轨/);assert.equal(f.service.store.data.assets.length,0);
  const controller=new AbortController();controller.abort();await assert.rejects(engine.synthesize({finalText:'测试',voice:{speed:1}},{signal:controller.signal},{provider:f.provider.config()}),/停止/);assert.equal(f.service.store.data.assets.length,0);
});

test('模型发现服务未提供音色接口时不伪造音色列表',async t=>{
  const f=fixture(t),discovery=new (require('../server/model-discovery.cjs').ModelDiscovery)(f.provider);f.provider.localVoiceStudio=()=>({discover:async()=>({status:'ready',models:['m1'],voices:[],voicesAvailable:false,issues:['VoiceStudio 未提供 /voices 音色发现接口，请手动填写音色 ID']})});
  const result=await discovery.discover({requestId:'vs-test',capability:'tts',provider:f.provider.config()});assert.equal(result.status,'ready');assert.deepEqual(result.models.map(item=>item.id),['m1']);assert.deepEqual(result.voices,[]);assert.equal(result.voicesAvailable,false);
});

test('兼容 VoiceStudio OpenAI 模型、真实音色详情和仅已安装根目录模型',async t=>{
  const f=fixture(t),engine=f.provider.localVoiceStudio();engine.health=async()=>({connected:true});
  engine.json=async url=>{if(url.endsWith('/v1/models'))return {data:[{id:'tts-1',voicestudio:{kind:'tts'}},{id:'whisper-1',voicestudio:{kind:'stt'}},{id:'omnivoice',voicestudio:{kind:'tts'}},{id:'pytorch-whisper',voicestudio:{kind:'stt'}}]};if(url.endsWith('/models'))return {models:[{id:'uninstalled',role:'TTS',installed:false}]};if(url.endsWith('/v1/audio/voices'))return {engines:[{id:'omnivoice'}],voices:[{voice_id:'voice-c',name:'超级IP C参考女声'}]};if(url.endsWith('/engines'))return {tts:{active:'omnivoice',backends:[{id:'omnivoice'}]}};const error=new Error('不存在');error.httpStatus=404;throw error;};
  const result=await engine.discover(f.provider.config());assert.deepEqual(result.models,['tts-1','omnivoice']);assert.deepEqual(result.voices,['voice-c']);assert.deepEqual(result.voiceDetails,[{id:'voice-c',name:'超级IP C参考女声'}]);assert.deepEqual(result.engines,['omnivoice']);
});
