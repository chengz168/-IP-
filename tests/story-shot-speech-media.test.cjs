const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {StoryStudio}=require('../server/story-studio.cjs');
const {StoryGenerator}=require('../server/story-generator.cjs');
const {StoryAudioReferenceRuntime}=require('../server/story-audio-reference-runtime.cjs');
const {Runtime}=require('../server/runtime.cjs');
const {Media,runProcess}=require('../server/media.cjs');
const {createStory,validateStory,hash}=require('../server/story-contract.cjs');
const {speechRequest,speechEvidence}=require('../server/speech-request.cjs');
const digest=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

// 真实FFmpeg只验证音轨装配、帧数与文件完整性；正弦音是测试信号，不冒充AI配音或自然度验收。
async function fixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'shot-speech-media-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const draft={id:'draft',confirmed:true,finalText:'小林：这是猫玩具。',voice:{speed:1,emotion:'',strength:.5},video:{routing:{kind:'drama'}},edit:{captions:[]},cover:{},publish:{},artifacts:{}},assets=[];
 const store={data:{assets,voices:[],runs:[],settings:{ffmpegPath:process.env.FFMPEG_PATH,ffprobePath:process.env.FFPROBE_PATH,provider:{ttsProtocol:'indextts-local',storyVideoProtocol:'comfy-h3',indexttsHome:'E:/AI-Runtimes/super-ip/indextts-2.5'}}},draft:()=>draft,outputDir:()=>root,save(){},asset(id){const a=assets.find(row=>row.id===id);if(!a)throw Error('素材不存在');return a;},addAsset(file,extra){const target=path.join(root,'asset-'+assets.length+path.extname(file));fs.copyFileSync(file,target);const a={id:'asset-'+assets.length,type:path.extname(file)==='.wav'?'audio':'video',path:target,...extra};assets.push(a);return a;}};
 const media=new Media(store);await media.check();const ffmpeg=media.binaries().ffmpeg;
 const add=async(id,duration,frequency,video=false)=>{const file=path.join(root,id+(video?'.mp4':'.wav'));const args=['-v','error','-y'];if(video)args.push('-f','lavfi','-i','testsrc2=s=96x54:r=24');args.push('-f','lavfi','-i','sine=frequency='+frequency+':sample_rate=48000','-t',String(duration));if(video)args.push('-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac');args.push(file);await runProcess(ffmpeg,args);const a={id,type:video?'video':'audio',path:file,duration};assets.push(a);return a;};
 const sample=await add('sample',4,220);store.data.voices.push({id:'voice',name:'测试信号',sampleId:sample.id});
 const ref={version:1,speakerLabel:'小林',voiceId:'voice',sourceSampleId:sample.id,sourceSha256:digest(sample.path),referenceSampleId:sample.id,referenceSha256:digest(sample.path),sourceRange:{startMs:0,endMs:4000},usage:'timbre-reference'};
 const s=createStory(draft);Object.assign(s,{sourceMode:'custom',sourceKind:'custom',aspect:'16:9',episodeDuration:30,originalAudioVolume:.25});
 s.assets=[{id:'role',kind:'character',name:'小林',description:'测试角色',prompt:'测试角色',images:[],selectedImageId:'',voiceReference:ref}];
 s.episodes=[{id:'episode',title:'隔离音轨测试',text:draft.finalText,shots:[],results:[],resultId:''}];
 for(let i=0;i<6;i++){const video=await add('video-'+i,5,330+i*110,true);s.episodes[0].shots.push({id:'shot-'+i,text:i===2?draft.finalText:'物件画面。',visual:'物件',action:'测试运动',camera:'固定',sound:'保留原对白',imagePrompt:'物件',videoPrompt:'运动',duration:5,assetIds:[],images:[],videos:[],selectedImageId:'frame',selectedVideoId:video.id,...(i===2?{soundtrack:{version:1,mode:'external-voiceover',roleAssetId:'role'}}:{})});}
 s.episodesSourceHash=hash([s.sourceText,1,30]);draft.story=validateStory(s);
 const providers={speech:async(d,_ctx,context)=>{const request=speechRequest(d,context),a=await add('speech',3.5,1210);a.speech={engine:'indextts-local',model:'IndexTTS-2.5',referenceId:request.referenceId,referenceSha256:request.referenceSha256,request:speechEvidence(request),outputSha256:digest(a.path)};return a;}};
 const audio=new StoryAudioReferenceRuntime({store,media}),generator=new StoryGenerator(store,media,providers),studio=new StoryStudio({store,media,providers,generator,runtime:new Runtime(store),audioReferences:audio});
 const out=await studio.generateShotSpeech({id:'draft',episodeId:'episode',shotId:'shot-2',revision:draft.story.revision});await studio.selectShotSpeech({id:'draft',episodeId:'episode',shotId:'shot-2',speechId:out.material.id,revision:draft.story.revision});
 const facts=await audio.collect([ref]);for(const sh of draft.story.episodes[0].shots)sh.videos=[{id:sh.selectedVideoId,status:'ready',inputHash:studio.videoHash(draft.story,sh,'draft','',facts)}];
 const input={...studio.composition(draft.story,'episode','draft',facts),draftId:'draft',inputHash:'isolated-media',revision:draft.story.revision};
 return {root,store,draft,studio,generator,audio,media,ffmpeg,input,speech:out.material,sample,add};
}

async function decode(f,file,label){const raw=path.join(f.root,label+'.f32');await runProcess(f.ffmpeg,['-v','error','-y','-i',file,'-map','0:a:0','-ac','1','-ar','48000','-f','f32le',raw]);return fs.readFileSync(raw);}
function amplitude(buffer,frequency,start,length=.3){const n=Math.round(length*48000),offset=Math.round(start*48000);let re=0,im=0;for(let i=0;i<n;i++){const x=buffer.readFloatLE((offset+i)*4),a=2*Math.PI*frequency*i/48000;re+=x*Math.cos(a);im+=x*Math.sin(a);}return 2*Math.hypot(re,im)/n;}
function rms(buffer,start,length=.3){const offset=Math.round(start*48000),n=Math.round(length*48000);let total=0;for(let i=0;i<n;i++)total+=buffer.readFloatLE((offset+i)*4)**2;return Math.sqrt(total/n);}

test('真实六镜30秒只替换第三镜音轨，尾部静音、原声比例和720帧均正确',async t=>{
 const f=await fixture(t),sourceHashes=f.store.data.assets.map(a=>[a.id,digest(a.path)]),result=await f.generator.compose(f.input);
 const probe=await f.generator.probe(result.path),stream=probe.streams.find(s=>s.codec_type==='video');const inputRaw=await decode(f,f.store.asset('video-0').path,'aac-boundary');t.diagnostic('5秒输入AAC解码样本数='+inputRaw.length/4+'；输出视频帧数='+stream.nb_frames);assert.equal(Number(stream.nb_frames),720);assert.equal(Number(stream.duration),30);assert.equal(stream.avg_frame_rate,'24/1');
 const raw=await decode(f,result.path,'assembled');assert(raw.length/4>=30*48000&&raw.length/4<=30*48000+1024,'AAC尾部填充不应丢失有效时长');
 const original=await decode(f,f.store.asset('video-0').path,'original');assert(Math.abs(amplitude(raw,330,2)-amplitude(original,330,2)*.25)<.003,'其他镜头按原声音量保留');
 for(const i of [0,1,3,4,5])assert(amplitude(raw,330+i*110,i*5+2)>.01,'非目标镜头原音轨仍在');
 assert(amplitude(raw,1210,12)>.07,'新声音不受全局原声音量压低');assert(amplitude(raw,550,12)<.0005,'第三镜原音轨不应混入');assert(rms(raw,14)<.0001,'短音频末尾只补静音');
 assert.equal(result.storyGeneration.audioPolicy,'replace-selected-shot-audio-with-generated-speech');assert.equal(result.storyGeneration.qualityAccepted,false);assert.equal(result.storyGeneration.shots[2].soundtrackPlan.assetId,f.speech.id);assert(sourceHashes.every(([id,sha])=>digest(f.store.asset(id).path)===sha));
 const zero=await f.generator.compose({...f.input,audioMix:{version:1,originalAudioVolume:0,limiter:.95}}),zeroRaw=await decode(f,zero.path,'zero-original');assert(rms(zeroRaw,2)<.0001);assert(amplitude(zeroRaw,1210,12)>.07,'原声0%仍保留外部新配音');
});

test('真实单镜缺少原音轨也可补声，错误时长或来源变化不登记成片',async t=>{
 const f=await fixture(t),original=f.store.asset('video-2'),silentPath=path.join(f.root,'silent.mp4');await runProcess(f.ffmpeg,['-v','error','-y','-i',original.path,'-map','0:v:0','-an','-c:v','copy',silentPath]);f.store.data.assets.push({id:'silent',type:'video',path:silentPath,duration:5});
 const one={...f.input,shots:[{...f.input.shots[2],assetId:'silent',sha256:digest(silentPath)}]},result=await f.generator.compose(one),info=await f.generator.probe(result.path);assert.equal(Number(info.streams.find(s=>s.codec_type==='video').nb_frames),120);assert(amplitude(await decode(f,result.path,'silent-added'),1210,2)>.07);
 const count=f.store.data.assets.length;await assert.rejects(f.generator.compose({...one,narration:{assetId:f.speech.id}}),/整集旁白/);await assert.rejects(f.generator.compose({...one,productIntroduction:{}}),/产品介绍/);
 const bad=structuredClone(one);bad.shots[0].soundtrackPlan.output.duration=8;await assert.rejects(f.generator.compose(bad),/凭据|来源/);assert.equal(f.store.data.assets.length,count);
 fs.appendFileSync(f.speech.path,'changed');await assert.rejects(f.generator.compose(one),/字节SHA/);assert.equal(f.store.data.assets.length,count);
});

test('真实合成解码后来源被同ID替换，登记前再校验并保留源文件',async t=>{
 const f=await fixture(t),input={...f.input,shots:[f.input.shots[2]]},verify=f.generator.verify.bind(f.generator),count=f.store.data.assets.length;
 f.generator.verify=async(...args)=>{const checked=await verify(...args);fs.appendFileSync(f.sample.path,'同ID变更');return checked;};
 await assert.rejects(f.generator.compose(input),/样本SHA|实际字节/);assert.equal(f.store.data.assets.length,count);assert(fs.existsSync(f.sample.path));assert.equal(fs.readdirSync(f.root).filter(name=>name.startsWith('.story-compose-')).length,0);
});
