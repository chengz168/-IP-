const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {StoryGenerator,videoDuration,videoGraph,h3Prompt}=require('../server/story-generator.cjs');
const {Media,runProcess}=require('../server/media.cjs');
const crypto=require('node:crypto'),stamp=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function fixture(t){const root=fs.mkdtempSync(path.join(os.tmpdir(),'product-dynamic-')),store={data:{settings:{ffmpegPath:process.env.FFMPEG_PATH||'F:/Software/轻语IP智能体/aigc-human/resources/ffmpeg/bin/ffmpeg.exe',ffprobePath:process.env.FFPROBE_PATH||'F:/Software/轻语IP智能体/aigc-human/resources/ffmpeg/bin/ffprobe.exe'},assets:[]},outputDir:()=>root,asset(id){const asset=this.data.assets.find(row=>row.id===id);if(!asset)throw Error('素材不存在');return asset;},save(){},addAsset(file,extra){const asset={id:'asset-'+this.data.assets.length,type:/\.png$/i.test(file)?'image':'video',path:path.join(root,'asset-'+this.data.assets.length+path.extname(file)),...extra};fs.copyFileSync(file,asset.path);this.data.assets.push(asset);return asset;}};t.after(()=>fs.rmSync(root,{recursive:true,force:true}));return {root,store,generator:new StoryGenerator(store,new Media(store),{headers:async()=>({}),request:async()=>{throw Error('不调用远端服务');}})};}
const input=(extra={})=>({draftId:'draft',episodeId:'episode',shotId:'shot',duration:1.25,aspect:'9:16',image:{assetId:'image'},prompt:'The existing feather tip gently bends and returns while the pole remains rigid. Keep the product shape and colors.',productIntroduction:{version:1},inputHash:'current',revision:1,...extra});
test('产品短镜头按至少四秒真实生成，通用故事时长约束不改变',()=>{assert.deepEqual(videoDuration(input()),{planned:1.25,generated:4});assert.throws(()=>videoDuration(input({productIntroduction:undefined})),/4至15/);for(const duration of [0,-1,15.1,NaN,'4'])assert.throws(()=>videoDuration(input({duration})),/15秒/);const graph=videoGraph({input:input(),image:'product.png'});assert(graph['6'].inputs.length>=96);assert.match(h3Prompt(input()),/4\.00 seconds/);assert.match(h3Prompt(input()),/Preserve the exact visible product shape/);assert.match(h3Prompt(input()),/Do not add written labels/);});
async function mediaFixture(t){const value=fixture(t),{root,store,generator}=value;try{await generator.media.check();}catch(error){t.skip('FFmpeg 未配置：'+error.message);return;}const video=path.join(root,'source.mp4'),narration=path.join(root,'voice.wav'),icon=path.join(root,'icon.png');await runProcess(generator.media.binaries().ffmpeg,['-v','error','-y','-f','lavfi','-i','color=c=navy:s=64x112:r=24','-f','lavfi','-i','sine=frequency=1200:sample_rate=48000','-t','1','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac',video]);await runProcess(generator.media.binaries().ffmpeg,['-v','error','-y','-f','lavfi','-i','sine=frequency=300:sample_rate=48000','-t','1','-c:a','pcm_s16le',narration]);await runProcess(generator.media.binaries().ffmpeg,['-v','error','-y','-f','lavfi','-i','color=c=magenta:s=40x40','-frames:v','1','-update','1',icon]);store.data.assets.push({id:'video',type:'video',path:video},{id:'voice',type:'audio',path:narration},{id:'icon',type:'image',path:icon});return value;}
function frequencyEnergy(buffer,frequency){let re=0,im=0;const begin=9600,count=24000;for(let i=0;i<count;i++){const value=buffer.readFloatLE((i+begin)*4),phase=2*Math.PI*frequency*i/48000;re+=value*Math.cos(phase);im+=value*Math.sin(phase);}return re*re+im*im;}
test('真实合成只保留第三步旁白，原图标与中文卖点准确叠加，媒体验证不等于模型质量通过',async t=>{const value=await mediaFixture(t);if(!value)return;const {generator,root,store}=value,source=fs.readFileSync(store.asset('video').path),voice=fs.readFileSync(store.asset('voice').path),result=await generator.compose(input({duration:1,productIntroduction:{version:1,images:[{id:'icon',role:'icon',sha256:stamp(store.asset('icon').path)}]},narration:{assetId:'voice'},shots:[{shotId:'one',assetId:'video',duration:1,text:'彩色羽毛',sellingPoint:'彩色羽毛',iconIds:['icon']}]}));assert.equal(result.storyGeneration.audioPolicy,'matched-step-three-narration-only');assert.equal(result.storyGeneration.qualityAccepted,false);assert.equal(result.storyGeneration.icons[0].assetId,'icon');assert.equal(result.storyGeneration.overlays[0].sellingPoint,'彩色羽毛');const pcm=path.join(root,'audio.f32');await runProcess(generator.media.binaries().ffmpeg,['-v','error','-y','-i',result.path,'-vn','-ac','1','-ar','48000','-f','f32le',pcm]);const audio=fs.readFileSync(pcm);assert(frequencyEnergy(audio,300)>frequencyEnergy(audio,1200)*100,'原视频 1200Hz 音轨不得混入旁白');const image=path.join(root,'frame.rgb');await runProcess(generator.media.binaries().ffmpeg,['-v','error','-y','-ss','0.5','-i',result.path,'-frames:v','1','-pix_fmt','rgb24','-f','rawvideo',image]);const frame=fs.readFileSync(image),pixel=(x,y)=>Array.from(frame.subarray((y*576+x)*3,(y*576+x)*3+3));const iconPixel=pixel(60,720);assert(iconPixel[0]>150&&iconPixel[2]>150&&iconPixel[1]<100);let white=0;for(let y=90;y<180;y++)for(let x=80;x<490;x++){const rgb=pixel(x,y);if(rgb.every(channel=>channel>180))white++;}assert(white>100,'卖点中文需要实际绘制');assert(source.equals(fs.readFileSync(store.asset('video').path)));assert(voice.equals(fs.readFileSync(store.asset('voice').path)));});
test('商品合成拒绝缺旁白、错误图标和未覆盖完整声音，不静默回退',async t=>{const value=await mediaFixture(t);if(!value)return;const {generator,root,store}=value,base=input({duration:1,shots:[{shotId:'one',assetId:'video',duration:1}]});await assert.rejects(generator.compose(base),/第三步/);await assert.rejects(generator.compose({...base,narration:{assetId:'voice'},shots:[{...base.shots[0],iconIds:['voice']}]}),/图标必须/);await assert.rejects(generator.compose({...base,narration:{assetId:'voice'},shots:[{...base.shots[0],sellingPoint:'x'.repeat(161)}]}),/卖点过长/);const longVoice=path.join(root,'long-voice.wav');await runProcess(generator.media.binaries().ffmpeg,['-v','error','-y','-f','lavfi','-i','sine=frequency=300:sample_rate=48000','-t','1.1','-c:a','pcm_s16le',longVoice]);store.data.assets.push({id:'long-voice',type:'audio',path:longVoice});await assert.rejects(generator.compose({...base,narration:{assetId:'long-voice'}}),/未覆盖完整旁白/);});
test('云桥产品镜头请求至少四秒并裁至计划长度，后处理失败保留远端成功及原任务待收片',async t=>{
 const value=await mediaFixture(t);if(!value)return;
 const {generator,root,store}=value;
 generator.config=()=>({storyVideoBaseUrl:'https://video.test/render',storyVideoModel:'model'});
 const source=store.asset('video');let requested,requestCount=0;
 generator.providers.request=async(url,options)=>{requestCount++;requested=options.body.get('duration');return {json:async()=>({status:'succeeded',jobId:'job',videoUrl:'https://video.test/result'})};};
 generator.download=async(_url,file)=>fs.copyFileSync(source.path,file);
 let actual;
 generator.register=async(file,kind,planned,details)=>{actual=await generator.probe(file);return {kind,duration:planned.duration,...details};};
 const image=path.join(root,'input.png');fs.copyFileSync(store.asset('icon').path,image);
 const result=await generator.cloudVideo(input({duration:.5}),{id:'image',path:image},{});
 assert.equal(requested,'4');assert.equal(result.duration,.5);assert(Math.abs(Number(actual.format.duration)-.5)<.1);
 generator.download=async(_url,file)=>fs.writeFileSync(file,'damaged-media');
 const remoteRecords=[];
 // unknown 表示本地产物尚未收妥；远端成功凭据必须保留，不能据此自动重交模型任务。
 await assert.rejects(generator.cloudVideo(input({duration:.5}),{id:'image',path:image},{remote:(id,record)=>remoteRecords.push({id,...record})}),error=>{
  assert.equal(error.localProcessing,true);
  assert.equal(error.remoteStatus,'succeeded');
  assert.equal(error.unknown,true);
  assert.equal(error.remoteConfirmed,undefined);
  assert.equal(error.terminalConfirmed,undefined);
  assert.equal(error.evidence.jobId,'job');
  assert.equal(error.evidence.remoteStatus,'succeeded');
  assert.equal(error.evidence.stage,'local-result-processing');
  return true;
 });
 assert.equal(requestCount,2,'两次显式调用各只提交一次，损坏媒体不能触发自动重试');
 assert.equal(remoteRecords.at(-1).id,'job');
 assert.equal(remoteRecords.at(-1).submissionState,'completed');
 assert.equal(remoteRecords.at(-1).remoteStatus,'succeeded');
});
