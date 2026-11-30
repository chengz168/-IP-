const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {Store}=require('../server/store.cjs');
const {Runtime}=require('../server/runtime.cjs');
const {Media,runProcess}=require('../server/media.cjs');
const {StoryStudio}=require('../server/story-studio.cjs');
const {StoryGenerator,DEFAULT_CHECKPOINT,DEFAULT_REFERENCE_H3,REFERENCE_H3_LORA}=require('../server/story-generator.cjs');
const {createStory,hash,assetInput,shotInput,videoInput,validateStory}=require('../server/story-contract.cjs');
const commerce=require('../server/story-commerce.cjs');
const sha=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

// Store、Runtime、图片字节和商品图片准入均真实执行；模型与网络为显式桩，不代表真实生成或作品质量。
async function fixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'story-commerce-integration-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const store=new Store(root),media=new Media(store),draft=store.draft(),id=draft.id;
 draft.confirmed=true;draft.finalText='小林拿起逗猫棒。';draft.sourceText=draft.finalText;
 draft.video.mode='story';draft.video.routing={policy:'manual',mode:'story'};
 draft.product={title:'羽毛逗猫棒',description:'用户提供资料',brand:'',sku:'A1',price:0,currency:'CNY',specifications:[{name:'材质',value:'PP'}],url:'',sourceRunId:'',assetIds:[],selectedIndices:[],imageRoles:{}};
 const file=path.join(root,'source.png');
 await runProcess(media.binaries().ffmpeg,['-v','error','-f','lavfi','-i','color=c=skyblue:s=128x128','-frames:v','1','-threads','1','-update','1',file]);
 const image=store.addAsset(file);draft.product.assetIds=[image.id];draft.product.imageRoles[image.id]='product';
 const story=createStory(draft);story.episodeDuration=4;story.episodesSourceHash=hash([story.sourceText,1,4]);
 const source={id:'source-prop',kind:'prop',name:'商品道具',description:'原核对本体',prompt:'单根逗猫棒',images:[],selectedImageId:image.id};
 source.images=[{id:image.id,status:'ready',inputHash:hash(assetInput(story,source)),createdAt:'2026-11-30T00:00:00.000Z',modelEvidence:'原导入凭据'}];
 const derived={id:'character',kind:'character',name:'小林',description:'一位青年',prompt:'青年',selectedImageId:image.id,images:[{id:image.id,status:'ready',inputHash:'old-derived'}]};
 const shot={id:'shot',text:draft.finalText,visual:'小林和单根逗猫棒',action:'举起逗猫棒',camera:'中景固定',sound:'无对白，静音',duration:4,imagePrompt:'A person with a feather toy',videoPrompt:'The person raises the feather toy.',assetIds:[source.id,derived.id],images:[],videos:[],selectedImageId:'',selectedVideoId:''};
 story.assets=[source,derived];story.episodes=[{id:'episode',title:'第一集',text:draft.finalText,shots:[shot],resultId:'',resultInputHash:'',results:[]}];
 draft.story=validateStory(story);store.save();
 const calls=[],providers={text:async()=>{throw Error('未配置模型桩');},headers:async()=>({}),request:async()=>{throw Error('禁止真实网络');}};
 const generator=new StoryGenerator(store,media,providers),studio=new StoryStudio({store,media,providers,generator,runtime:new Runtime(store)});
 const request={id,sourceChoice:{kind:'local-import',note:'用户本地原图，未证明父图关系'},productAssetId:source.id,imageIds:[image.id],factRefs:['title','specifications.0']};
 return {root,store,media,draft,id,image,file,studio,generator,providers,calls,request};
}
async function bind(f,extra={}){const preview=await f.studio.previewProductBinding(f.request);return f.studio.confirmProductBinding({...f.request,revision:preview.revision,expectedReviewHash:preview.reviewHash,reviewNote:'仅核对来源，未验收作品',...extra});}
const input=f=>({draftId:f.id,commerceBinding:structuredClone(f.draft.story.commerceBinding),prompt:'A person raises a feather toy in one continuous shot.',aspect:'9:16',duration:4,inputHash:'frozen',revision:f.draft.story.revision,image:{assetId:f.image.id},episodeId:'episode',shotId:'shot'});
const sdxlInfo=()=>({CheckpointLoaderSimple:{input:{required:{ckpt_name:[[DEFAULT_CHECKPOINT]]}}},...Object.fromEntries(['KSampler','CLIPTextEncode','EmptyLatentImage','VAEDecode','VAEEncode','LoadImage','SaveImage'].map(name=>[name,{}]))});
function comfyRemote(f){return {kind:'story-comfy-video-v1',baseUrl:'http://127.0.0.1:8188',clientId:'original-client',graph:{},input:input(f),mediaKind:'video',outputNode:'16',submissionState:'submitting'};}
function fakeVideo(f,name='video'){const file=path.join(f.root,name+'.mp4');fs.writeFileSync(file,'显式视频返回桩，不是真实视频');return f.store.addAsset(file,{duration:4});}
function prepareComposition(f){const story=f.draft.story,shot=story.episodes[0].shots[0],material=fakeVideo(f,'selected');shot.selectedImageId=f.image.id;shot.images=[{id:f.image.id,status:'ready',inputHash:hash(shotInput(story,shot))}];shot.selectedVideoId=material.id;shot.videos=[{id:material.id,status:'ready',inputHash:f.studio.videoHash(story,shot,f.id,'')}];return material;}

test('两个独立进程的模块加载顺序均实际调用同步接口和旧合同投影',()=>{
 for(const order of [['story-contract','story-commerce','product-studio'],['story-commerce','product-studio','story-contract']]){
  const code=`const assert=require('node:assert/strict');${order.map(n=>`require('./server/${n}.cjs');`).join('')}const c=require('./server/story-commerce.cjs'),s=require('./server/story-contract.cjs');assert.equal(c.assertCommerceBindingCurrentSync({store:{draft:()=>({})}},{id:'old'}),null);assert.deepEqual(c.commerceFingerprint(s.createStory()),{});assert.equal(typeof require('./server/product-studio.cjs').ProductStudio,'function');assert.equal(typeof require('./server/story-studio.cjs').StoryStudio.prototype.assertCommerceCurrent,'function');process.stdout.write('checked');`;
  assert.equal(execFileSync(process.execPath,['-e',code],{cwd:path.resolve(__dirname,'..'),encoding:'utf8'}),'checked');
 }
});

test('无合同普通稿与旧产品介绍的JSON字段顺序和hash保持精确兼容',()=>{
 const s=createStory(),a={id:'prop',kind:'prop',name:'杯子',description:'白杯',prompt:'white cup',selectedImageId:'img'},sh={text:'看杯子',visual:'桌上的杯子',action:'举起',camera:'固定',sound:'静音',duration:4,imagePrompt:'cup',videoPrompt:'raise cup',assetIds:['prop'],selectedImageId:'frame'};s.assets=[a];
 for(const intro of [undefined,{audioId:'audio',productHash:'product'}]){
  if(intro)s.productIntroduction=intro;
  const oldAsset={aspect:s.aspect,style:s.style,instructions:s.instructions,kind:a.kind,name:a.name,description:a.description,prompt:a.prompt};
  const oldShot={aspect:s.aspect,style:s.style,instructions:s.instructions,text:sh.text,visual:sh.visual,action:sh.action,camera:sh.camera,sound:sh.sound,duration:sh.duration,imagePrompt:sh.imagePrompt,videoPrompt:sh.videoPrompt,primaryReferenceAssetId:'',...(intro?{product:{sellingPoint:'',evidence:'',iconIds:[],audioId:'audio',productHash:'product'}}:{}),assets:[{id:a.id,input:oldAsset,selectedImageId:'img'}]};
  for(const [actual,expected]of [[assetInput(s,a),oldAsset],[shotInput(s,sh),oldShot],[videoInput(s,sh),{shot:oldShot,imageId:'frame'}]]){assert.equal(JSON.stringify(actual),JSON.stringify(expected));assert.equal(hash(actual),crypto.createHash('sha256').update(JSON.stringify(expected)).digest('hex'));assert(!JSON.stringify(actual).includes('commerce'));}
 }
});

test('真实图片预览只读，确认保留源图全部旧凭据并撤销派生选择与交接',async t=>{
 const f=await fixture(t),before=structuredClone(f.store.data),preview=await f.studio.previewProductBinding(f.request);assert.deepEqual(f.store.data,before);assert.equal(preview.images[0].sha256,sha(f.image.path));
 const source=structuredClone(f.draft.story.assets[0]),oldEpisodeHash=f.draft.story.episodesSourceHash;
 f.draft.story.episodes[0].resultId='old-result';f.draft.story.episodes[0].resultInputHash='old-hash';f.draft.story.activeEpisodeId='episode';f.draft.video.assetId='old-result';f.draft.edit.sourceId='old-result';
 const result=await f.studio.confirmProductBinding({...f.request,revision:preview.revision,expectedReviewHash:preview.reviewHash});
 assert.deepEqual(result.story.assets[0],source);assert.equal(result.story.assets[1].selectedImageId,'');assert.equal(result.story.assets[1].images[0].status,'stale');assert.equal(result.story.episodes[0].resultId,'');assert.equal(f.draft.edit.sourceId,'');assert.equal(result.story.episodesSourceHash,oldEpisodeHash);assert.equal(f.studio.assertCommerceCurrent(f.id).bindingHash,result.binding.bindingHash);assert.equal(f.studio.sourceCurrent(f.id,result.story),true);
 assert.equal(hash(assetInput(result.story,result.story.assets[0])),source.images[0].inputHash);assert.ok(Object.hasOwn(shotInput(result.story,result.story.episodes[0].shots[0]),'commerceBindingHash'));
});

test('确认的revision/摘要过时拒绝；等待探测期间版本变化不得安装',async t=>{
 const f=await fixture(t),preview=await f.studio.previewProductBinding(f.request);
 await assert.rejects(f.studio.confirmProductBinding({...f.request,revision:preview.revision+1,expectedReviewHash:preview.reviewHash}),/版本/);
 await assert.rejects(f.studio.confirmProductBinding({...f.request,revision:preview.revision,expectedReviewHash:'0'.repeat(64)}),/摘要/);
 const probe=f.media.probe.bind(f.media);f.media.probe=async(...args)=>{const result=await probe(...args);f.draft.story.revision++;return result;};
 await assert.rejects(f.studio.confirmProductBinding({...f.request,revision:preview.revision,expectedReviewHash:preview.reviewHash}),/变化|版本/);assert.equal(f.draft.story.commerceBinding,undefined);
});

test('确认最终同步核对失败及save失败都完整恢复旧draft',async t=>{
 const f=await fixture(t),preview=await f.studio.previewProductBinding(f.request),before=structuredClone(f.draft),assertCurrent=f.studio.assertCommerceCurrent.bind(f.studio),save=f.store.save.bind(f.store);
 f.studio.assertCommerceCurrent=()=>{assert.ok(f.draft.story.commerceBinding);throw Error('最终同步核对拒绝');};
 await assert.rejects(f.studio.confirmProductBinding({...f.request,revision:preview.revision,expectedReviewHash:preview.reviewHash}),/最终同步核对/);assert.deepEqual(f.draft,before);
 f.studio.assertCommerceCurrent=assertCurrent;f.store.save=()=>{assert.ok(f.draft.story.commerceBinding);throw Error('隔离磁盘保存失败');};
 await assert.rejects(f.studio.confirmProductBinding({...f.request,revision:preview.revision,expectedReviewHash:preview.reviewHash}),/磁盘保存/);assert.deepEqual(f.draft,before);f.store.save=save;
});

test('执行中、unknown或尚未写run的创作锁均阻止确认绑定',async t=>{
 const f=await fixture(t);
 for(const status of ['running','queued','unknown']){f.store.data.runs=[{id:'pending',draftId:f.id,type:'story-image',status}];await assert.rejects(f.studio.previewProductBinding(f.request),/执行中|结果待确认/);}
 f.store.data.runs=[];f.studio.locks.add(f.id+':image:preparing');await assert.rejects(f.studio.previewProductBinding(f.request),/尚未结束/);assert.equal(f.draft.story.commerceBinding,undefined);
});

test('saveStory拒绝注入替换删除，普通saveDraft仍保留服务端story并接受旧缺字段稿',async t=>{
 const f=await fixture(t);await bind(f);const before=structuredClone(f.draft.story);
 for(const change of [s=>delete s.commerceBinding,s=>s.commerceBinding.bindingHash='0'.repeat(64)]){const s=structuredClone(before);change(s);await assert.rejects(f.studio.save({id:f.id,story:s,revision:s.revision}),/服务端维护/);assert.deepEqual(f.draft.story,before);}
 const payload=structuredClone(f.draft);payload.story={commerceBinding:{fake:true}};f.store.updateDraft(payload);assert.deepEqual(f.store.draft(f.id).story,before);
 const legacy=structuredClone(f.store.draft(f.id));delete legacy.story;f.store.updateDraft(legacy);assert.deepEqual(f.store.draft(f.id).story,before);
 const bare=createStory();await assert.rejects(f.studio.save({id:f.id,story:bare,revision:before.revision}),/服务端维护/);
});

test('同步sourceCurrent和ready正确拒绝资料、源prop与同路径字节变化',async t=>{
 const f=await fixture(t);await bind(f);assert.equal(f.studio.sourceCurrent(f.id,f.studio.story(f.id)),true);assert.equal(typeof f.studio.ready(f.id).then,'undefined');assert.equal(typeof commerce.assertCommerceBindingCurrentSync({store:f.store},{id:f.id}).then,'undefined');
 const title=f.draft.product.title;f.draft.product.title+='变化';assert.equal(f.studio.sourceCurrent(f.id,f.studio.story(f.id)),false);assert.throws(()=>f.studio.ready(f.id),/变化/);f.draft.product.title=title;
 f.draft.story.assets[0].description+='变化';assert.throws(()=>f.studio.assertCommerceCurrent(f.id),/变化/);f.draft.story.assets[0].description='原核对本体';
 fs.writeFileSync(f.image.path,'同路径换字节');assert.equal(f.studio.sourceCurrent(f.id,f.studio.story(f.id)),false);assert.throws(()=>f.studio.ready(f.id),/变化/);
});

test('相同事实重绑保留源图旧证据但完整合同可变，脚本声音不改变净商品身份',async t=>{
 const f=await fixture(t),first=await bind(f),oldSource=structuredClone(f.draft.story.assets[0]),net=commerce.commerceProductInput(f.draft).productInputHash;
 f.draft.product.scriptRunId='new-script';f.draft.voice.audioId='new-voice';f.draft.product.shots=[{id:'generated'}];assert.equal(commerce.commerceProductInput(f.draft).productInputHash,net);
 const second=await bind(f,{reviewNote:'再次核对同一来源'});assert.notEqual(second.binding.bindingHash,first.binding.bindingHash);assert.deepEqual(f.draft.story.assets[0],oldSource);assert.equal(f.studio.assertCommerceCurrent(f.id).bindingHash,second.binding.bindingHash);
});

test('文本真实上下文含安全商品投影、排除核对备注，追加后预算不足不调用模型',async t=>{
 const f=await fixture(t);await bind(f,{reviewNote:'不要泄露此核对备注'});let user='',calls=0;f.providers.text=async(_system,value)=>{calls++;user=value;return {text:'{}'};};
 await f.studio.commerceText(f.id,input(f),'系统','用户',{},{});assert.match(user,/羽毛逗猫棒/);assert(!user.includes('不要泄露此核对备注'));assert(!user.includes(f.request.sourceChoice.note));
 f.providers.config=()=>({textProtocol:'ollama',textContextTokens:1024,textMaxTokens:128});await assert.rejects(f.studio.commerceText(f.id,input(f),'系统','用户',{}, {maxTokens:128}),/上下文/);assert.equal(calls,1);
});

test('文本模型等待后来源变更拒绝应用并保留原回包证据',async t=>{
 const f=await fixture(t);await bind(f);f.providers.text=async()=>{f.draft.product.title+='变化';return {text:'原模型回包',requestId:'explicit-stub'};};
 await assert.rejects(f.studio.commerceText(f.id,input(f),'系统','用户',{},{}),e=>e.evidence.textResult.text==='原模型回包');
});

test('正式资产抽取复用商品prop时保留已核对描述、原选图和原候选',async t=>{
 const f=await fixture(t);await bind(f);const source=structuredClone(f.draft.story.assets[0]);let modelUser='';
 f.providers.text=async(_system,user)=>{modelUser=user;return {text:JSON.stringify({assets:[{key:'source-prop',kind:'prop',name:source.name,description:'模型企图改写已核对本体',prompt:'模型新描述'}],bindings:[{shotId:'shot',assetKeys:['source-prop']}]})};};
 const result=await f.studio.extractAssets({id:f.id,episodeId:'episode'});assert.equal(result.stale,false);assert.deepEqual(f.draft.story.assets[0],source);assert.match(modelUser,/商品来源资料/);assert.ok(f.studio.assertCommerceCurrent(f.id));
});

test('SDXL预检、准备主图与上传返回后来源变化均不submit',async t=>{
 for(const boundary of ['preflight','prepare','upload']){
  const f=await fixture(t);await bind(f);f.store.data.settings.provider={storyImageProtocol:'comfy',storyImageModel:DEFAULT_CHECKPOINT,storyImagePromptLanguage:'original'};
  let uploaded=0,submitted=0;f.generator.comfy.json=async()=>{if(boundary==='preflight')f.draft.product.title+='变化';return sdxlInfo();};
  f.generator.preparePrimary=async()=>{if(boundary==='prepare')f.draft.product.title+='变化';return f.image.path;};
  f.generator.comfy.upload=async()=>{uploaded++;if(boundary==='upload')f.draft.product.title+='变化';return {subfolder:'stub',name:'ref.png'};};f.generator.comfy.submit=async()=>{submitted++;};
  await assert.rejects(f.generator.image({...input(f),references:[{assetId:f.image.id}]}),e=>e.commerceChanged===true);assert.equal(submitted,0);assert.equal(uploaded,boundary==='upload'?1:0);
 }
});

test('H3首帧上传完成后来源变化立即阻止第二张上传与任务提交',async t=>{
 const f=await fixture(t);await bind(f);let uploads=0,submitted=0;
 f.generator.comfy.json=async()=>({MiniMaxH3ImageToVideo:{input:{optional:{last_frame:{}}}}});
 f.generator.comfy.upload=async()=>{uploads++;f.draft.product.title+='变化';return {subfolder:'stub',name:'frame.png'};};f.generator.comfy.submit=async()=>{submitted++;};
 await assert.rejects(f.generator.video({...input(f),lastFrame:{assetId:f.image.id}}),e=>e.commerceChanged===true);assert.equal(uploads,1);assert.equal(submitted,0);
});

test('SDXL翻译等待期间变化阻断上传，真实请求上下文包含安全商品资料',async t=>{
 const f=await fixture(t);await bind(f);f.store.data.settings.provider={storyImageProtocol:'comfy',storyImagePromptLanguage:'english'};let uploads=0,user='';
 f.generator.comfy.json=async()=>sdxlInfo();f.generator.comfy.upload=async()=>{uploads++;};
 f.providers.text=async(_system,value)=>{user=value;f.draft.product.title+='变化';return {text:JSON.stringify({prompt:'One person with a feather toy.',negativePrompt:''})};};
 await assert.rejects(f.generator.image({...input(f),prompt:input(f).prompt+commerce.commercePrompt(f.draft.story),references:[{assetId:f.image.id}]}),e=>e.commerceChanged===true);assert.equal(uploads,0);assert.match(user,/羽毛逗猫棒/);
});

test('视频编译实际保留商品约束，编译等待后变化不得调用生成器',async t=>{
 for(const changed of [false,true]){
  const f=await fixture(t);await bind(f);await f.studio.selectImage({id:f.id,episodeId:'episode',shotId:'shot',imageId:f.image.id});let calls=0,compiled='',translated='';
  f.providers.text=async(_system,user)=>{translated=user;if(changed)f.draft.product.title+='变化';return {text:JSON.stringify({prompt:'One person raises a feather toy while the camera remains fixed.'})};};
  f.generator.video=async value=>{calls++;compiled=value.prompt;return fakeVideo(f,'compiled');};
  if(changed)await assert.rejects(f.studio.generateVideo({id:f.id,episodeId:'episode',shotId:'shot'}),/变化/);
  else{const result=await f.studio.generateVideo({id:f.id,episodeId:'episode',shotId:'shot'});assert.equal(result.stale,false);assert.match(compiled,/羽毛逗猫棒/);}
  assert.equal(calls,changed?0:1);assert.match(translated,/羽毛逗猫棒/);
 }
});

test('REF2VA与Wan预检返回后来源变化先被拦截，不继续上传',async t=>{
 for(const kind of ['reference','wan']){
  const f=await fixture(t);await bind(f);let uploads=0;
  f.generator.comfy.json=async()=>{f.draft.product.title+='变化';return {};};f.generator.comfy.upload=async()=>{uploads++;};
  const request=kind==='reference'?f.generator.referenceVideo({...input(f),image:undefined,referenceMode:'assets',references:[{assetId:f.image.id}]}):f.generator.wanVideo(input(f));
  await assert.rejects(request,e=>e.commerceChanged===true);assert.equal(uploads,0);
 }
});

test('REF2VA与Wan上传后变化立即停止，不提交模型任务',async t=>{
 for(const kind of ['reference','wan']){
  const f=await fixture(t);await bind(f);let uploads=0,submitted=0;
  const modelInputs=fields=>({input:{required:Object.fromEntries(Object.entries(fields).map(([key,value])=>[key,[value]]))}});
  const info=Object.fromEntries(['MiniMaxH3ReferenceToVideo','MiniMaxH3SigmaShift','VAEDecodeAudio','CreateVideo','SaveVideo','UNETLoader','CLIPLoader','VAELoader','LoraLoaderModelOnly','BasicScheduler','BasicGuider','SamplerCustomAdvanced','RandomNoise','KSamplerSelect','VAEDecode','LoadImage','Wan22ImageToVideoLatent','CLIPTextEncode','ModelSamplingSD3','KSampler'].map(n=>[n,{}]));
  if(kind==='reference'){
   info.UNETLoader=modelInputs({unet_name:[DEFAULT_REFERENCE_H3]});info.CLIPLoader=modelInputs({clip_name:['qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors'],type:['minimax']});info.VAELoader=modelInputs({vae_name:['minimax_h3_video_vae_int8_convrot.safetensors','minimax_h3_audio_vae_fp32.safetensors']});info.LoraLoaderModelOnly=modelInputs({lora_name:[REFERENCE_H3_LORA]});info.BasicScheduler=modelInputs({scheduler:['simple']});info.KSamplerSelect=modelInputs({sampler_name:['res_multistep']});info.MiniMaxH3ReferenceToVideo={input:{required:{ref_image_size:[['match']]},optional:{vae:{},audio_vae:{},ref_images:['DYNAMIC',{template:{prefix:'ref_image_',max:9}}]}}};
  }else{
   const {WAN_DEFAULTS:w}=require('../server/story-wan.cjs');info.UNETLoader=modelInputs({unet_name:[w.storyWanModel],weight_dtype:['default']});info.CLIPLoader=modelInputs({clip_name:[w.storyWanClip],type:['wan'],device:['default']});info.VAELoader=modelInputs({vae_name:[w.storyWanVae]});info.KSampler=modelInputs({sampler_name:['uni_pc'],scheduler:['simple']});info.SaveVideo=modelInputs({format:['auto'],'format.codec':['auto']});info.Wan22ImageToVideoLatent={input:{optional:{start_image:{}}}};
  }
  f.generator.comfy.json=async()=>info;f.generator.comfy.upload=async()=>{uploads++;f.draft.product.title+='变化';return {name:'ref.png',subfolder:'stub'};};f.generator.comfy.submit=async()=>{submitted++;};
  await assert.rejects(kind==='reference'?f.generator.referenceVideo({...input(f),image:undefined,referenceMode:'assets',references:[{assetId:f.image.id}]}):f.generator.wanVideo(input(f)),e=>e.commerceChanged===true);assert.equal(uploads,1);assert.equal(submitted,0);
 }
});

test('observe和保存提交意图后来源变化均确认本地拒绝且零submit',async t=>{
 for(const boundary of ['observe','remote']){
  const f=await fixture(t);await bind(f);let submitted=0,closed=0;
  f.generator.comfy.observe=async()=>{if(boundary==='observe')f.draft.product.title+='变化';return {close(){closed++;}};};f.generator.comfy.submit=async()=>{submitted++;};
  await assert.rejects(f.generator.executeComfy(comfyRemote(f),{remote(){if(boundary==='remote')f.draft.product.title+='变化';}}),e=>e.commerceChanged===true&&e.remoteConfirmed===true&&!e.unknown);
  assert.equal(submitted,0);assert.equal(closed,1);
 }
});

test('云图和云视频headers等待后来源变更零request，旧headers异常分类不变',async t=>{
 for(const kind of ['image','video']){
  const f=await fixture(t);await bind(f);f.store.data.settings.provider={storyImageProtocol:'compatible',storyImageBaseUrl:'https://stub.invalid/v1',storyImageModel:'stub',storyVideoBaseUrl:'https://stub.invalid/video'};
  let requests=0;f.providers.headers=async()=>{f.draft.product.title+='变化';return {};};f.providers.request=async()=>{requests++;};
  await assert.rejects(kind==='image'?f.generator.image(input(f)):f.generator.cloudVideo(input(f),f.image,{}),e=>e.commerceChanged===true&&e.remoteConfirmed&&!e.unknown);assert.equal(requests,0);
 }
 const f=await fixture(t);f.store.data.settings.provider.storyVideoBaseUrl='https://stub.invalid/video';f.providers.headers=async()=>{throw Error('旧headers异常');};
 await assert.rejects(f.generator.cloudVideo({prompt:'old input',duration:4,aspect:'9:16'},f.image),e=>e.unknown===true&&e.message==='旧headers异常');
});

test('提交意图持久化失败不会发送云请求或Comfy任务',async t=>{
 const f=await fixture(t);await bind(f);let submitted=0;f.generator.comfy.observe=async()=>({close(){}});f.generator.comfy.submit=async()=>{submitted++;};
 await assert.rejects(f.generator.executeComfy(comfyRemote(f),{remote(){throw Error('提交凭据保存失败');}}),/凭据保存失败/);assert.equal(submitted,0);
 f.store.data.settings.provider={storyImageProtocol:'compatible',storyImageBaseUrl:'https://stub.invalid/v1',storyImageModel:'stub'};f.providers.request=async()=>{submitted++;};
 await assert.rejects(f.generator.image(input(f),{remote(){throw Error('提交凭据保存失败');}}),/凭据保存失败/);assert.equal(submitted,0);
});

test('批量图片前项unknown保留原合同和远程ID，后项不发送',async t=>{
 const f=await fixture(t);await bind(f);let calls=0;f.generator.image=async(value,ctx)=>{calls++;ctx.remote('accepted-original',{kind:'story-comfy-image-v1',submissionState:'accepted',input:value});throw Object.assign(Error('回包丢失显式桩'),{unknown:true});};
 await assert.rejects(f.studio.generateAssetImages({id:f.id,assetIds:['character','source-prop']}),/回包丢失/);const run=f.store.data.runs.find(r=>r.type==='story-image');assert.equal(calls,1);assert.equal(run.status,'unknown');assert.equal(run.parameters.batchItems[0].status,'unknown');assert.equal(run.parameters.batchItems[1].status,'skipped');assert.equal(run.remoteId,'accepted-original');assert.equal(run.parameters.input.commerceBinding.bindingHash,f.draft.story.commerceBinding.bindingHash);
});

test('已接受后商品变化收片保留stale候选，不被确认原子门禁拦掉',async t=>{
 const f=await fixture(t);await bind(f);const frozen=f.draft.story.commerceBinding.bindingHash;
 f.generator.image=async(value,ctx)=>{ctx.remote('original',{kind:'story-comfy-image-v1',submissionState:'accepted',input:value});f.draft.product.title+='变化';return f.store.addAsset(f.image.path);};
 const result=await f.studio.generateImage({id:f.id,assetId:'character'});assert.equal(result.stale,true);assert.equal(result.candidate.status,'stale');assert.equal(f.draft.story.assets[1].images.at(-1).id,result.material.id);assert.equal(f.store.data.runs[0].parameters.input.commerceBinding.bindingHash,frozen);assert.equal(f.store.data.runs[0].remoteId,'original');
});

test('原ID恢复允许失效来源，只查原任务，冻结input不变且候选stale',async t=>{
 const f=await fixture(t);await bind(f);const frozen=f.studio.imagePlan(f.studio.story(f.id),{id:f.id,assetId:'character'}),remote={kind:'story-comfy-image-v1',baseUrl:'http://127.0.0.1:8188',clientId:'original-client',graph:{},input:structuredClone(frozen),submissionState:'accepted'};
 const run={id:'old-run',draftId:f.id,type:'story-image',status:'unknown',parameters:{input:structuredClone(frozen)},remoteId:'original-remote',remote};f.store.data.runs.push(run);const original=structuredClone(run.parameters.input);f.draft.product.title+='变化';let submits=0,queries=0;
 f.generator.comfy.submit=async()=>{submits++;};f.generator.comfy.observe=async()=>({bind(id){assert.equal(id,'original-remote');},close(){}});
 f.generator.waitComfy=async(id,r)=>{queries++;assert.equal(id,'original-remote');assert.deepEqual(r.input,original);return f.store.addAsset(f.image.path);};
 const result=await f.studio.recover({runId:run.id});assert.equal(queries,1);assert.equal(submits,0);assert.equal(result.stale,true);assert.equal(result.candidate.status,'stale');assert.deepEqual(run.parameters.input,original);assert.equal(run.remoteId,'original-remote');
});

test('旧无合同远程任务恢复不补签当前新合同',async t=>{
 const f=await fixture(t);await bind(f);const remote=comfyRemote(f);delete remote.input.commerceBinding;const original=structuredClone(remote.input);f.draft.product.title+='变化';let submissions=0;
 f.generator.comfy.submit=async()=>{submissions++;};f.generator.comfy.observe=async()=>({bind(){},close(){}});f.generator.waitComfy=async(_id,r)=>{assert.deepEqual(r.input,original);assert(!Object.hasOwn(r.input,'commerceBinding'));return {id:'old-result'};};
 assert.equal((await f.generator.recover({remoteId:'old-id',remote})).id,'old-result');assert.equal(submissions,0);
});

test('产物登记保留冻结商品合同与stale状态，实际参考字节变化仍拒绝登记',async t=>{
 const f=await fixture(t);await bind(f);const frozen=input(f),original=structuredClone(frozen),bytes=sha(f.image.path);f.draft.product.title+='变化';
 f.generator.verify=async()=>({width:128,height:128});const result=await f.generator.register(f.image.path,'image',frozen,{references:[]});assert.equal(result.storyGeneration.commerceStale,true);assert.deepEqual(result.storyGeneration.commerceBinding,original.commerceBinding);assert.equal(result.storyGeneration.qualityAccepted,false);assert.deepEqual(frozen,original);
 fs.writeFileSync(f.image.path,'实际引用源变更');await assert.rejects(f.generator.register(f.file,'image',frozen,{references:[{assetId:f.image.id,sha256:bytes}]}),/参考图片.*变化/);
});

test('合成前变化阻止消费，合成返回后变化保存stale候选并拒交接',async t=>{
 const f=await fixture(t);await bind(f);prepareComposition(f);let calls=0;f.generator.compose=async()=>{calls++;const material=fakeVideo(f,'composed');f.draft.product.title+='变化';return material;};
 const result=await f.studio.composeEpisode({id:f.id,episodeId:'episode'});assert.equal(calls,1);assert.equal(result.stale,true);assert.equal(f.draft.story.episodes[0].results.at(-1).status,'stale');assert.equal(f.draft.story.episodes[0].resultId,'');
 await assert.rejects(f.studio.composeEpisode({id:f.id,episodeId:'episode'}),/变化/);await assert.rejects(f.studio.useEpisode({id:f.id,episodeId:'episode'}),/变化/);assert.equal(calls,1);
});

test('普通saveDraft商品变化撤销已交接成片和下游引用，保留素材与历史',async t=>{
 const f=await fixture(t);await bind(f);const e=f.draft.story.episodes[0],result=fakeVideo(f,'handoff');e.resultId=result.id;e.resultInputHash='frozen-result';e.results=[{id:result.id,status:'ready'}];f.draft.story.activeEpisodeId=e.id;f.draft.video.assetId=result.id;f.draft.edit.sourceId=result.id;f.draft.edit.resultId='edited';f.draft.cover.assetId='cover';f.draft.publish.videoId='published';
 const next=structuredClone(f.draft);next.product.title+='变化';f.store.updateDraft(next);const current=f.store.draft(f.id);assert.equal(current.story.episodes[0].resultId,'');assert.equal(current.video.assetId,'');assert.equal(current.edit.sourceId,'');assert.equal(current.edit.resultId,'');assert.equal(current.cover.assetId,'');assert.equal(current.publish.videoId,'');assert.equal(current.story.episodes[0].results[0].id,result.id);assert.ok(fs.existsSync(f.store.asset(result.id).path));
});
