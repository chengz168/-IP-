const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {StoryStudio}=require('../server/story-studio.cjs');
const {Runtime}=require('../server/runtime.cjs');
const {Media,runProcess}=require('../server/media.cjs');
const {createStory,validateStory,hash,assetInput,videoInput}=require('../server/story-contract.cjs');
const {h3Prompt}=require('../server/story-generator.cjs');
const {commercePrompt}=require('../server/story-commerce.cjs');

const originalLines=[
 '小林：这个角落正好能放下。',
 '阿杰：先看看它原来的样子。',
 '小林：只展示原商品，别把瓶子算成赠品。',
 '阿杰：外观还是和原图一样。',
 '小林：那就保持这个位置。',
 '阿杰：好，其他东西不动。'
];
const scopedInstructions='共六镜，每镜5秒。第1、2、4、5、6镜在同一明亮客厅，双角色按既定顺序单人反打，人物身份、服装和空间关系延续。第3镜是独立白底商品插入镜头，只展示原商品；瓶仅为布景。第3镜不出现人物、手、猫或桌面。保留原对白，不添加额外对白。音乐关闭。所有镜头保持商品结构、颜色和数量。';
const translatedPrompt='A single feather toy remains against a clean white background in a fixed close shot. Its feathers bend slightly once and settle back.';
const translatedResponse=()=>({text:JSON.stringify({prompt:translatedPrompt}),requestId:'isolated-shot-context'});

function deferred(){let resolve;const promise=new Promise(done=>{resolve=done;});return {promise,resolve};}
// 若正式入口提前失败，直接暴露错误，避免等待一个永远不会进入的异步阶段。
function reached(pending,phase){return Promise.race([phase.promise,pending.then(()=>{throw Error('隔离任务未进入预期阶段即已结束');})]);}

async function fixture(t,{commerce=false,numbered=true,narrationMode='none'}={}){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'motion-shot-context-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const draft={id:'draft',title:'镜号上下文隔离稿',confirmed:true,finalText:originalLines.join('\n'),voice:{},video:{mode:'story',routing:{policy:'manual',kind:'drama'},productionInstruction:'双角色剧情，无旁白。'},edit:{captions:[]},cover:{},publish:{},artifacts:{}};
 const assets=new Map(),calls=[],control={translate:async()=>translatedResponse(),beforeVideoResult:async()=>{}};
 const config={storyVideoProtocol:'comfy-h3',storyImageProtocol:'comfy',storyImageBaseUrl:'http://127.0.0.1:8188'};
 const store={data:{runs:[],settings:{provider:config}},draft(id){assert.equal(id,draft.id);return draft;},save(){},asset(id){const asset=assets.get(id);if(!asset)throw Error('隔离素材不存在：'+id);return asset;}};
 const media=new Media(store);
 const providers={text:async(system,user,ctx,options)=>{const source=JSON.parse(user);calls.push({kind:'text',system,source,options});return control.translate(source,ctx);},request:async()=>{throw Error('隔离测试禁止真实网络请求');}};
 let sequence=0;
 function material(kind,input){const id=kind+'-'+(++sequence),file=path.join(root,id+(kind==='image'?'.png':'.mp4'));fs.writeFileSync(file,'显式媒体返回桩，不是真实生成内容：'+id);const asset={id,type:kind,path:file,duration:input.duration||5};assets.set(id,asset);return asset;}
 const generator={config:()=>config,image:async input=>{calls.push({kind:'image',input:structuredClone(input)});return material('image',input);},video:async input=>{const call={kind:'video',input:structuredClone(input),h3Prompt:h3Prompt(input)};calls.push(call);await control.beforeVideoResult(call);return material('video',input);}};
 const studio=new StoryStudio({store,providers,runtime:new Runtime(store),media,generator});
 const story=createStory(draft);story.episodeDuration=30;story.narrationMode=narrationMode;story.style='自然写实，柔和顶光。';story.instructions=numbered?scopedInstructions:'每镜5秒。保持商品结构、颜色和数量。保留原对白，不添加额外对白。音乐关闭。';
 story.episodesSourceHash=hash([story.sourceText,story.episodeCount,story.episodeDuration]);
 const shots=originalLines.map((text,index)=>({id:'shot-'+(index+1),text,visual:index===2?'独立白底商品插入，单根羽毛逗猫棒和原瓶；不出现人物、手、猫或桌面。':'人物在既定位置观察商品。',action:index===2?'羽毛轻微弯动一次，然后回稳，商品结构保持不变。':'人物轻微转头。',camera:'固定近景机位，不推拉、不旋转、不切镜。',sound:'保留原台词，不新增角色对白，音乐关闭。',duration:5,imagePrompt:index===2?'A single feather toy and the original bottle on white.':'A person observes the same product.',videoPrompt:'保持已保存画面、动作、运镜和声音要求。',assetIds:[],images:[],videos:[],selectedImageId:'',selectedVideoId:''}));
 story.episodes=[{id:'episode',title:'隔离第一集',text:story.sourceText,shots,resultId:'',resultInputHash:'',results:[]}];
 if(commerce){
  const file=path.join(root,'source-product.png');
  // 只生成用于正式来源核对的隔离PNG，不调用模型、GPU或正式工作区。
  await runProcess(media.binaries().ffmpeg,['-v','error','-f','lavfi','-i','color=c=skyblue:s=128x128','-frames:v','1','-threads','1','-update','1',file]);
  assets.set('source-image',{id:'source-image',type:'image',path:file});
  draft.product={title:'羽毛逗猫棒',description:'用户提供的本地商品资料，未实测功效',brand:'',sku:'A1',price:0,currency:'CNY',specifications:[{name:'材质',value:'PP'}],url:'',sourceRunId:'',assetIds:['source-image'],selectedIndices:[],imageRoles:{'source-image':'product'}};
  const prop={id:'source-prop',kind:'prop',name:'原商品',description:'单根羽毛逗猫棒，瓶仅为布景',prompt:'保持原商品结构和颜色',images:[],selectedImageId:'source-image'};
  prop.images=[{id:'source-image',status:'ready',inputHash:hash(assetInput(story,prop))}];story.assets=[prop];shots[2].assetIds=[prop.id];
 }
 draft.story=validateStory(story);
 const target={id:draft.id,episodeId:'episode',shotId:'shot-3'};
 if(commerce){
  const request={id:draft.id,sourceChoice:{kind:'local-import',note:'隔离测试本地原图，不证明父图或商家来源'},productAssetId:'source-prop',imageIds:['source-image'],factRefs:['title','specifications.0']};
  const preview=await studio.previewProductBinding(request);
  await studio.confirmProductBinding({...request,revision:preview.revision,expectedReviewHash:preview.reviewHash,reviewNote:'只核对隔离资料关联，不代表视频质量验收'});
 }
 const image=await studio.generateImage(target);assert.equal(image.stale,false);
 await studio.selectImage({...target,imageId:image.material.id});
 calls.length=0;
 return {root,draft,store,studio,generator,providers,assets,calls,control,target,shot:()=>draft.story.episodes[0].shots.find(shot=>shot.id===target.shotId)};
}

async function moveTargetToFirst(f){
 const story=f.studio.story(f.target.id),shots=story.episodes[0].shots,index=shots.findIndex(shot=>shot.id===f.target.shotId);
 shots.unshift(...shots.splice(index,1));
 await f.studio.save({id:f.target.id,story,revision:story.revision});
}

test('正式生成从真实分镜顺序冻结镜号，最终H3保留白底、原台词和商品来源',async t=>{
 const f=await fixture(t,{commerce:true}),before=f.studio.story(f.target.id),sourceInstructions=before.instructions+commercePrompt(before);
 // 故意传入两个错误镜号，验证正式入口不会采信调用参数。
 for(const forgedNumber of [1,99]){
  const result=await f.studio.generateVideo({...f.target,currentShotNumber:forgedNumber});
  const call=f.calls.filter(call=>call.kind==='video').at(-1),input=call.input,compilation=result.promptCompilation;
  assert.equal(input.currentShotNumber,3);assert.equal(compilation.shotScope.currentShotNumber,3);assert.equal(result.stale,false);
  assert.equal(f.store.data.runs.find(run=>run.type==='story-video').parameters.input.currentShotNumber,3);
  assert.equal(input.nativeDialogue.speechPolicy,'exact-dialogue');
  assert.deepEqual(input.nativeDialogue.lines.map(({speaker,text})=>({speaker,text})),[{speaker:'小林',text:'只展示原商品，别把瓶子算成赠品。'}]);
  assert.equal(input.commerceBinding.bindingHash,before.commerceBinding.bindingHash);
  assert.equal(compilation.source.storyInstructions,sourceInstructions);assert.match(compilation.source.storyInstructions,/明亮客厅/);
  assert.equal(compilation.sourceHash,hash(compilation.source));assert.equal(compilation.effectiveSourceHash,hash(compilation.effectiveSource));assert.notEqual(compilation.sourceHash,compilation.effectiveSourceHash);
  assert(compilation.shotScope.omitted.some(row=>row.text.includes('第1、2、4、5、6镜')&&row.reason==='明确仅属于其他编号镜头'));
  for(const value of [JSON.stringify(f.calls.filter(call=>call.kind==='text').at(-1).source),call.h3Prompt]){
   assert.doesNotMatch(value,/明亮客厅|第1、2、4、5、6镜|living room/iu);
   assert.match(value,/白底商品插入/);assert.match(value,/羽毛轻微弯动一次/);assert.match(value,/商品来源资料/);
  }
  assert.match(call.h3Prompt,/<d>\[Chinese\] 只展示原商品，别把瓶子算成赠品。<\/d>/u);
  assert(call.h3Prompt.includes('"productAssetId":"source-prop"'));
  assert(call.h3Prompt.includes('"ref":"specifications.0"'));
  assert(call.h3Prompt.includes('"value":"PP"'));
  assert(call.h3Prompt.includes(before.commerceBinding.images[0].sha256));
  assert.equal(compilation.qualityAccepted,false);assert.equal(f.shot().selectedVideoId,'');
 }
 assert.equal(f.draft.finalText,originalLines.join('\n'));assert.equal(f.shot().text,originalLines[2]);assert.equal(f.draft.story.instructions,before.instructions);
 assert.equal(f.calls.filter(call=>call.kind==='text').length,2);assert.equal(f.calls.filter(call=>call.kind==='video').length,2);
});

test('翻译期间仅重排镜头也会阻断正式视频提交',async t=>{
 const f=await fixture(t,{narrationMode:'upstream'}),entered=deferred(),finish=deferred();
 f.control.translate=async source=>{entered.resolve(source);await finish.promise;return translatedResponse();};
 t.after(()=>finish.resolve());
 const before=f.studio.story(f.target.id),oldHash=f.studio.videoHash(before,f.shot(),f.target.id),pending=f.studio.generateVideo({...f.target,currentShotNumber:99});
 await reached(pending,entered);await moveTargetToFirst(f);
 const current=f.studio.story(f.target.id);
 // 排除画面、素材或对白上下文变更，摘要差异必须来自有效编号范围。
 assert.equal(hash(videoInput(before,before.episodes[0].shots[2])),hash(videoInput(current,f.shot())));
 assert.notEqual(f.studio.videoHash(current,f.shot(),f.target.id),oldHash);
 finish.resolve();await assert.rejects(pending,/镜头或来源在指令翻译期间已变化，未提交视频生成/);
 assert.equal(f.calls.filter(call=>call.kind==='video').length,0);assert.equal(f.shot().videos.length,0);
 const run=f.store.data.runs.find(run=>run.type==='story-video');
 assert.equal(run.parameters.input.currentShotNumber,3);assert.equal(run.status,'failed');
});

test('视频已进入生成后重排只保存过期候选，不能自动选用或人工误选',async t=>{
 const f=await fixture(t,{narrationMode:'upstream'}),entered=deferred(),finish=deferred();
 f.control.beforeVideoResult=async call=>{entered.resolve(call);await finish.promise;};t.after(()=>finish.resolve());
 const pending=f.studio.generateVideo(f.target),call=await reached(pending,entered);
 assert.equal(call.input.currentShotNumber,3);assert.equal(call.input.nativeDialogue,undefined);
 await moveTargetToFirst(f);finish.resolve();const result=await pending;
 assert.equal(f.calls.filter(call=>call.kind==='video').length,1);assert.equal(result.stale,true);assert.equal(result.candidate.status,'stale');
 assert.equal(result.candidate.inputHash,call.input.inputHash);assert.equal(result.promptCompilation.shotScope.currentShotNumber,3);
 assert.equal(f.draft.story.episodes[0].shots[0].id,f.target.shotId);assert.equal(f.shot().selectedVideoId,'');assert.equal(f.draft.story.episodes[0].resultId,'');
 assert(f.shot().videos.some(candidate=>candidate.id===result.material.id&&candidate.status==='stale'));
 await assert.rejects(f.studio.selectVideo({...f.target,videoId:result.material.id}),/候选视频不存在或已过期/);
 assert(f.assets.has(result.material.id));assert(fs.existsSync(result.material.path));
});

test('无编号旧稿保持原视频摘要，仅重排不额外引入镜号失效',async t=>{
 const f=await fixture(t,{numbered:false,narrationMode:'upstream'}),before=f.studio.story(f.target.id),legacyHash=hash(videoInput(before,f.shot()));
 assert.equal(f.studio.videoHash(before,f.shot(),f.target.id),legacyHash);
 const result=await f.studio.generateVideo({...f.target,currentShotNumber:99});
 assert.equal(result.stale,false);assert.equal(f.calls.find(call=>call.kind==='video').input.currentShotNumber,3);
 await moveTargetToFirst(f);const current=f.studio.story(f.target.id);
 assert.equal(hash(videoInput(current,f.shot())),legacyHash);assert.equal(f.studio.videoHash(current,f.shot(),f.target.id),legacyHash);
 await f.studio.selectVideo({...f.target,videoId:result.material.id});assert.equal(f.shot().selectedVideoId,result.material.id);
});
