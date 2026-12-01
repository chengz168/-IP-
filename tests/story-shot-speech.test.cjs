const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {createStory,validateStory,hash,videoInput}=require('../server/story-contract.cjs');
const {StoryStudio}=require('../server/story-studio.cjs');
const {Runtime}=require('../server/runtime.cjs');
const {StoryAudioReferenceRuntime}=require('../server/story-audio-reference-runtime.cjs');
const {speechRequest,speechEvidence}=require('../server/speech-request.cjs');
const {dialoguePrompt}=require('../server/story-dialogue.cjs');
const digest=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

// 替身仅隔离模型/媒体解码；真实运行合同、文件SHA、候选、版本和合成输入逻辑，不代表听感验收。
function fixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'shot-speech-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const text='小林：这是猫玩具，长杆连着彩色羽毛。',draft={id:'draft',confirmed:true,finalText:text,video:{routing:{kind:'drama'}},voice:{speed:1,emotion:'',strength:.5},edit:{captions:[]},cover:{},publish:{},artifacts:{}};
 const durations=new Map(),assets=[],voices=[],calls={speech:0,decode:0},state={outputDuration:3.5,hook:null,probeHook:null};let seq=0;
 const store={data:{assets,voices,runs:[],settings:{provider:{ttsProtocol:'indextts-local',indexttsHome:'E:/AI-Runtimes/super-ip/indextts-2.5',storyVideoProtocol:'comfy-h3'}}},draft(){return draft;},asset(id){const a=assets.find(a=>a.id===id);if(!a)throw Error('素材不存在');return a;},outputDir:()=>root,save(){}};
 const add=(id,type,duration=4)=>{const file=path.join(root,id+(type==='audio'?'.wav':type==='image'?'.png':'.mp4'));fs.writeFileSync(file,'隔离媒体-'+id);const a={id,type,path:file,duration};assets.push(a);durations.set(file,duration);return a;};
 const sample=add('sample','audio');voices.push({id:'voice',name:'C',sampleId:sample.id});
 const audio=new StoryAudioReferenceRuntime({store,media:{},probe:async(file)=>{if(state.probeHook)await state.probeHook(file);return {streams:[{codec_type:'audio',duration:String(durations.get(file)),sample_rate:'24000',channels:1}],format:{duration:String(durations.get(file))}};},decode:async()=>{calls.decode++;}});
 const story=createStory(draft);Object.assign(story,{sourceMode:'custom',sourceKind:'custom',episodeDuration:5});
 story.assets=[{id:'role',kind:'character',name:'小林',description:'女声角色',prompt:'角色',images:[],selectedImageId:'',voiceReference:{version:1,speakerLabel:'小林',voiceId:'voice',sourceSampleId:sample.id,sourceSha256:digest(sample.path),referenceSampleId:sample.id,referenceSha256:digest(sample.path),sourceRange:{startMs:0,endMs:4000},usage:'timbre-reference'}}];
 story.episodes=[{id:'episode',title:'商品镜',text,shots:[{id:'shot',text,visual:'白底商品',action:'羽毛轻摆',camera:'固定',sound:'保留原对白',imagePrompt:'商品',videoPrompt:'轻摆一次',duration:5,assetIds:[],images:[],videos:[],selectedImageId:add('frame','image').id,selectedVideoId:'',soundtrack:{version:1,mode:'external-voiceover',roleAssetId:'role'}}],results:[],resultId:''}];story.episodesSourceHash=hash([story.sourceText,1,5]);draft.story=validateStory(story);
 const providers={speech:async(d,ctx,context)=>{calls.speech++;const request=speechRequest(d,context);if(state.hook)await state.hook(d,ctx,context);const a=add('speech-'+(++seq),'audio',state.outputDuration);a.speech={engine:'indextts-local',model:'IndexTTS-2.5',request:speechEvidence(request),referenceId:request.referenceId,referenceSha256:request.referenceSha256,outputSha256:digest(a.path)};if(state.afterSpeech)await state.afterSpeech(a);return a;}};
 const generator={config:()=>store.data.settings.provider,compose:async input=>{state.composition=input;return add('episode-'+(++seq),'video',5);}};
 const runtime=new Runtime(store),studio=new StoryStudio({store,providers,runtime,media:{},generator,audioReferences:audio});
 const storyNow=()=>draft.story,shot=()=>draft.story.episodes[0].shots[0],payload=()=>({id:'draft',episodeId:'episode',shotId:'shot',revision:storyNow().revision});
 const video=()=>{const a=add('video-'+(++seq),'video',5),s=storyNow(),sh=shot();sh.selectedVideoId=a.id;sh.videos.push({id:a.id,inputHash:studio.videoHash(s,sh,'draft','',{sampleFacts:[{sampleId:sample.id,sha256:digest(sample.path),duration:4,local:true,hasAudio:true,decoded:true}]}),status:'ready'});return a;};
 return {root,draft,store,studio,runtime,audio,providers,generator,calls,state,add,sample,story:storyNow,shot,payload,video};
}

test('外部画外音模式拒绝未知字段、错误角色、整集旁白和产品介绍冲突',t=>{
 const f=fixture(t);for(const edit of [s=>s.episodes[0].shots[0].soundtrack.path='C:/x.wav',s=>s.episodes[0].shots[0].soundtrack.roleAssetId='missing',s=>s.narrationMode='upstream',s=>s.productIntroduction={}]){const s=structuredClone(f.story());edit(s);assert.throws(()=>validateStory(s),/画外音|角色/);}
});

test('单镜生成使用准确原句及绑定来源，不改全文或自动选用并保留真实模型凭据',async t=>{
 const f=fixture(t),before=f.draft.finalText;const out=await f.studio.generateShotSpeech(f.payload());
 assert.equal(out.material.speech.request.textSha256,crypto.createHash('sha256').update('这是猫玩具，长杆连着彩色羽毛。').digest('hex'));
 assert.equal(out.material.speech.request.referenceId,'sample');assert.equal(out.material.shotSpeech.input.voiceReference.voiceId,'voice');assert.equal(out.material.shotSpeech.output.duration,3.5);
 assert.equal(out.candidate.status,'ready');assert.equal(out.candidate.qualityAccepted,false);assert.equal(f.shot().selectedSpeechId,'');assert.equal(f.draft.finalText,before);assert.equal(f.draft.voice.audioId,undefined);
 assert.equal(f.store.data.runs[0].type,'story-shot-speech');assert.equal(f.store.data.runs[0].parameters.promptExpertReview.stage,'voice');
});

test('显式画外音首帧不消费H3参考音频，未选新模式仍严格拒绝',async t=>{
 const f=fixture(t),s=f.story(),sh=f.shot(),facts=await f.studio.prepareAudio(s,{id:'draft',shot:sh});
 assert.equal(f.studio.audioPlan(s,sh,'draft','',facts),undefined);const native=f.studio.videoDialogue(s,sh,'draft');assert.equal(native.speechPolicy,'external-voiceover');assert.doesNotMatch(dialoguePrompt(native),/<d>/);assert.match(dialoguePrompt(native),/Do not generate/);
 delete sh.soundtrack;assert.throws(()=>f.studio.audioPlan(s,sh,'draft','',facts),/当前路线不支持/);
});

test('真实generateVideo调用编译投影，原sound和videoPrompt保持原稿但不带冲突台词到H3',async t=>{
 const f=fixture(t);f.shot().sound='小林以女性画外声音说原台词一次，建议0.40到4.40秒完成。';f.shot().videoPrompt='羽毛末梢轻摆一次。原台词由冻结对白合同编入，小林为女性画外声；不新增情节、人物、物体或新增旁白。';
 const prior=structuredClone(f.shot());f.providers.text=async(_system,user)=>{assert.doesNotMatch(user,/0\.40|4\.40|女性画外声|冻结对白合同/);assert.match(user,/羽毛末梢轻摆一次/);return {text:JSON.stringify({prompt:'The feather tip sways once. Fixed camera. No speech or music.'})};};
 f.generator.video=async input=>{f.state.videoInput=input;return f.add('generated-video','video',5);};
 const out=await f.studio.generateVideo({id:'draft',episodeId:'episode',shotId:'shot'});assert.equal(out.stale,false);assert.equal(f.shot().sound,prior.sound);assert.equal(f.shot().videoPrompt,prior.videoPrompt);
 assert.equal(f.state.videoInput.promptCompilation.audioPolicy,'external-voiceover-replace-all');assert.doesNotMatch(require('../server/story-generator.cjs').h3Prompt(f.state.videoInput),/<d>|0\.40|4\.40|女性画外声|这是猫玩具/);
});

test('外部画外音编译版本3使旧视频过期，已选用的配音和冻结凭据保持',async t=>{
 const f=fixture(t),speech=await f.studio.generateShotSpeech(f.payload());await f.studio.selectShotSpeech({...f.payload(),speechId:speech.material.id});
 f.video();const s=f.story(),sh=f.shot(),facts=await f.studio.prepareAudio(s,{id:'draft',shot:sh}),input=videoInput(s,sh);
 input.nativeDialogue=f.studio.videoDialogue(s,sh,'draft','',false);assert.equal(input.soundtrack.compilerVersion,3);
 assert.equal(hash(input),f.studio.videoHash(s,sh,'draft','',facts));
 input.soundtrack.compilerVersion=2;sh.videos[0].inputHash=hash(input);
 const savedSpeech={id:sh.selectedSpeechId,candidates:structuredClone(sh.speechCandidates),proof:structuredClone(speech.material.shotSpeech)};
 await assert.rejects(f.studio.selectVideo({id:'draft',episodeId:'episode',shotId:'shot',videoId:sh.selectedVideoId}),/过期/);
 assert.throws(()=>f.studio.composition(s,'episode','draft',facts),/过期/);
 await f.studio.save({id:'draft',story:structuredClone(s),revision:s.revision});
 assert.equal(f.shot().selectedVideoId,'');assert.equal(f.shot().videos[0].status,'stale');assert.equal(f.shot().selectedImageId,'frame');
 assert.equal(f.shot().selectedSpeechId,savedSpeech.id);assert.deepEqual(f.shot().speechCandidates,savedSpeech.candidates);assert.deepEqual(speech.material.shotSpeech,savedSpeech.proof);
 const native=structuredClone(f.shot());delete native.soundtrack;assert.equal(Object.hasOwn(videoInput(f.story(),native),'soundtrack'),false);
});

test('正式运行时保存外部画外音翻译失败证据且不提交画面生成',async t=>{
 const f=fixture(t),response={text:JSON.stringify({prompt:'The narrator says hello.'}),model:'isolated-test'};
 f.providers.text=async()=>response;let generations=0;f.generator.video=async()=>{generations++;throw Error('不应提交画面生成');};
 await assert.rejects(f.studio.generateVideo({id:'draft',episodeId:'episode',shotId:'shot'}),/画面译文仍含原生发声或声音要求/);
 const run=f.store.data.runs[0];assert.equal(run.status,'failed');assert.equal(run.remoteId,'');assert.equal(generations,0);
 assert.equal(run.failureOutput.motionPromptCompilation.stage,'translation-validation');assert.deepEqual(run.failureOutput.motionPromptCompilation.response,response);
 assert.equal(Object.hasOwn(run.failureOutput.motionPromptCompilation.translationSource,'sound'),false);
});

test('超长新配音被拒绝并保留失败候选，不能截字或自动选用',async t=>{
 const f=fixture(t);f.state.outputDuration=5.01;await assert.rejects(f.studio.generateShotSpeech(f.payload()),/超过.*镜头/);assert.equal(f.shot().selectedSpeechId,'');assert.equal(f.shot().speechCandidates.length,1);assert.equal(f.shot().speechCandidates[0].status,'stale');assert.equal(f.store.data.runs[0].status,'failed');
});

test('生成中保存新台词保留并发修改，旧输出只留历史',async t=>{
 const f=fixture(t);f.state.hook=async()=>{const s=structuredClone(f.story());s.episodes[0].shots[0].text='小林：这句变了。';await f.studio.save({id:'draft',story:s,revision:s.revision});};
 const out=await f.studio.generateShotSpeech(f.payload());assert.equal(out.stale,true);assert.equal(f.shot().text,'小林：这句变了。');assert.equal(f.shot().speechCandidates[0].status,'stale');
});

test('音频同ID换字节和普通保存伪造选用均拒绝',async t=>{
 const f=fixture(t),out=await f.studio.generateShotSpeech(f.payload());let s=structuredClone(f.story());s.episodes[0].shots[0].selectedSpeechId=out.material.id;await assert.rejects(f.studio.save({id:'draft',story:s,revision:s.revision}),/服务端维护/);
 fs.appendFileSync(out.material.path,'替换');await assert.rejects(f.studio.selectShotSpeech({...f.payload(),speechId:out.material.id}),/字节|SHA|变化/);
});

test('模型返回假请求、错来源或错输出SHA均保留失败候选并拒绝选用',async t=>{
 for(const change of [a=>a.speech.request.textSha256='forged',a=>a.speech.referenceId='old-listening-sample',a=>a.speech.outputSha256='0'.repeat(64)]){
  const f=fixture(t);f.state.afterSpeech=change;await assert.rejects(f.studio.generateShotSpeech(f.payload()),/请求|凭据/);
  assert.equal(f.shot().speechCandidates[0].status,'stale');assert.equal(f.shot().selectedSpeechId,'');
 }
});

test('非法角色台词、多角色、明确静音和非本地协议均不提交模型',async t=>{
 for(const change of [f=>f.shot().text='别的角色：不是原句。',f=>{f.story().episodes[0].text+='\n阿杰：另一句。';f.shot().text=f.story().episodes[0].text;},f=>f.shot().sound='全片无人声',f=>f.store.data.settings.provider.ttsProtocol='compatible']){
  const f=fixture(t);change(f);await assert.rejects(f.studio.generateShotSpeech(f.payload()),/角色|原句|原角色|静音|IndexTTS/);assert.equal(f.calls.speech,0);
 }
});

test('参考样本在生成前或生成期间同ID换字节均不能成为当前候选',async t=>{
 const before=fixture(t);fs.appendFileSync(before.sample.path,'换字节');await assert.rejects(before.studio.generateShotSpeech(before.payload()),/字节|SHA/);assert.equal(before.calls.speech,0);
 const during=fixture(t);during.state.hook=()=>fs.appendFileSync(during.sample.path,'换字节');const out=await during.studio.generateShotSpeech(during.payload());assert.equal(out.stale,true);assert.equal(during.shot().speechCandidates[0].status,'stale');
});

test('选用解码期间仅改全局声音参数也拒绝旧配音',async t=>{
 const f=fixture(t),out=await f.studio.generateShotSpeech(f.payload());f.state.probeHook=file=>{if(file===out.material.path)f.draft.voice.speed=1.2;};
 await assert.rejects(f.studio.selectShotSpeech({...f.payload(),speechId:out.material.id}),/声音参数.*变化/);assert.equal(f.shot().selectedSpeechId,'');
});

test('修改声音来源保留同模式画面，切换模式只使视频和声音失效',async t=>{
 const f=fixture(t),out=await f.studio.generateShotSpeech(f.payload());await f.studio.selectShotSpeech({...f.payload(),speechId:out.material.id});const v=f.video(),imageId=f.shot().selectedImageId;
 const next=structuredClone(f.story());next.assets[0].voiceReference.voiceId='voice-other';f.store.data.voices.push({id:'voice-other',name:'另一声音绑定',sampleId:f.sample.id});
 await f.studio.save({id:'draft',story:next,revision:next.revision});assert.equal(f.shot().selectedVideoId,v.id);assert.equal(f.shot().selectedSpeechId,'');assert.equal(f.shot().speechCandidates[0].status,'stale');
 const oldMode=structuredClone(f.story());delete oldMode.episodes[0].shots[0].soundtrack;await f.studio.save({id:'draft',story:oldMode,revision:oldMode.revision});assert.equal(f.shot().selectedVideoId,'');assert.equal(f.shot().selectedImageId,imageId);
});

test('普通保存不能删改声音历史，无有效选用不能合成，清除只清本镜声音',async t=>{
 const f=fixture(t),out=await f.studio.generateShotSpeech(f.payload());f.video();const facts=await f.studio.prepareAudio(f.story(),{id:'draft',episodeId:'episode',selectedOnly:true});
 assert.throws(()=>f.studio.composition(f.story(),'episode','draft',facts),/未选用/);
 for(const change of [s=>delete s.episodes[0].shots[0].speechCandidates,s=>s.episodes[0].shots[0].speechCandidates[0].qualityAccepted=true]){const s=structuredClone(f.story());change(s);await assert.rejects(f.studio.save({id:'draft',story:s,revision:s.revision}),/服务端维护/);}
 await f.studio.selectShotSpeech({...f.payload(),speechId:out.material.id});const videoId=f.shot().selectedVideoId;await f.studio.selectShotSpeech({...f.payload(),speechId:''});assert.equal(f.shot().selectedSpeechId,'');assert.equal(f.shot().selectedVideoId,videoId);assert.equal(f.shot().speechCandidates.length,1);
});

test('选用只写本镜音轨，改声音保留画面且合成凭据过期',async t=>{
 const f=fixture(t),out=await f.studio.generateShotSpeech(f.payload());await f.studio.selectShotSpeech({...f.payload(),speechId:out.material.id});const v=f.video(),facts=await f.studio.prepareAudio(f.story(),{id:'draft',episodeId:'episode',selectedOnly:true}),input=f.studio.composition(f.story(),'episode','draft',facts);
 assert.equal(input.shots[0].soundtrackPlan.assetId,out.material.id);assert.equal(input.shots[0].soundtrackPlan.originalAudioPolicy,'replace-all');assert.equal(input.narration,null);
 const s=structuredClone(f.story());s.assets[0].voiceReference.sourceRange.endMs=4000;await f.studio.save({id:'draft',story:s,revision:s.revision});assert.equal(f.shot().selectedVideoId,v.id);
 f.draft.voice.speed=1.1;assert.throws(()=>f.studio.composition(f.story(),'episode','draft',facts),/配音.*过期|声音.*变化/);
});

test('选用异步解码期间保存新版本，不能覆盖并发保存',async t=>{
 const f=fixture(t),out=await f.studio.generateShotSpeech(f.payload());let once=false;f.state.probeHook=async file=>{if(file===out.material.path&&!once){once=true;const s=structuredClone(f.story());s.style='新风格';await f.studio.save({id:'draft',story:s,revision:s.revision});}};
 await assert.rejects(f.studio.selectShotSpeech({...f.payload(),speechId:out.material.id}),/版本|已变化|已更新/);assert.equal(f.story().style,'新风格');assert.equal(f.shot().selectedSpeechId,'');
});

test('未知任务和重复调用均不重新提交声音模型，取消后不选用',async t=>{
 const f=fixture(t);f.store.data.runs.push({draftId:'draft',type:'story-shot-speech',status:'unknown',parameters:{input:{episodeId:'episode',shotId:'shot'}}});await assert.rejects(f.studio.generateShotSpeech(f.payload()),/待确认|不能直接重交/);assert.equal(f.calls.speech,0);f.store.data.runs=[];
 f.state.hook=async(_d,ctx)=>{await assert.rejects(f.studio.generateShotSpeech(f.payload()),/正在执行|待确认/);f.runtime.cancel(f.store.data.runs[0].id);};await assert.rejects(f.studio.generateShotSpeech(f.payload()),/取消|abort/i);assert.equal(f.shot().selectedSpeechId,'');assert.equal(f.store.data.runs[0].status,'cancelled');
});
