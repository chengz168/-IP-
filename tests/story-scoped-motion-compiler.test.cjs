const {test}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {StoryStudio}=require('../server/story-studio.cjs');
const {createStory,hash,shotInput,videoInput}=require('../server/story-contract.cjs');
const {textSha256}=require('../server/motion-shot-scope.cjs');
const {resolveCreativePreset}=require('../server/creative-presets.mjs');

function fixture(t,{protocol='comfy-h3',scoped=true}={}){
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'story-scope-version-'));
 t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
 const draft={id:'d',confirmed:true,finalText:'展示同一商品的外观。',voice:{},video:{},edit:{},cover:{},publish:{},artifacts:{}};
 const story=createStory(draft);story.episodeDuration=8;
 story.instructions='客厅里的角色只用于另一镜。当前商品保持白底。';
 const first='客厅里的角色只用于另一镜。';
 const makeShot=id=>({id,text:draft.finalText,visual:'白底商品',action:'保持固定',camera:'固定机位',sound:'轻微环境声',duration:4,assetIds:[],referenceMode:'first-frame',imagePrompt:'白底商品',videoPrompt:'白底商品',images:[],videos:[],selectedImageId:'frame-'+id,selectedVideoId:'video-'+id});
 const shot=makeShot('s'),other=makeShot('other'),episode={id:'e',title:'测试集',text:draft.finalText,shots:[shot,other],resultId:''};
 if(scoped)shot.videoExecutionScope={version:1,sourceInstructionsSha256:textSha256(story.instructions),shotId:'s',clauses:[{start:0,end:first.length,text:first,textSha256:textSha256(first),appliesToShotIds:['other'],reason:'仅另一镜人物场景'}]};
 story.assets=[];story.episodes=[episode];story.episodesSourceHash=hash([story.sourceText,story.episodeCount,story.episodeDuration]);draft.story=story;
 const media=new Map();for(const id of ['frame-s','frame-other','video-s','video-other']){const file=path.join(directory,id);fs.writeFileSync(file,'独立合同夹具 '+id);media.set(id,{id,type:id.startsWith('frame')?'image':'video',path:file,duration:4});}
 let saves=0;const store={data:{runs:[],workflowJobs:[],assets:[...media.values()]},draft:()=>draft,asset:id=>{const value=media.get(id);if(!value)throw Error('夹具素材不存在');return value;},save(){saves++;}};
 const studio=new StoryStudio({store,generator:{config:()=>({storyVideoProtocol:protocol})}});
 const legacyHash=value=>hash(videoInput(story,value,{videoExecutionScope:value.videoExecutionScope}));
 for(const value of episode.shots){value.images=[{id:value.selectedImageId,status:'ready',inputHash:hash(shotInput(story,value)),creativePreset:resolveCreativePreset(draft,'image')}];value.videos=[{id:value.selectedVideoId,status:'ready',inputHash:legacyHash(value),creativePreset:resolveCreativePreset(draft,'video')}];}
 return {draft,story,episode,shot,other,studio,legacyHash,saves:()=>saves};
}

test('显式作用域的本地H3与Wan输入版本变化，旧候选摘要不能沿用',t=>{
 for(const protocol of ['comfy-h3','comfy-wan22']){
  const f=fixture(t,{protocol}),current=f.studio.videoHash(f.story,f.shot,'d');
  assert.notEqual(current,f.legacyHash(f.shot),protocol+'必须为审计字段隔离建立新指纹');
  assert.equal(f.studio.videoHash(f.story,f.other,'d'),f.legacyHash(f.other),'同故事无显式作用域镜头保持摘要');
 }
 const product=fixture(t,{protocol:'bridge'});product.story.productIntroduction={audioId:'voice',productHash:'confirmed-product'};
 assert.notEqual(product.studio.videoHash(product.story,product.shot,'d'),product.legacyHash(product.shot),'桥接商品介绍仍经过方案编译，需要相同作用域版本');
});

test('已有受影响候选重选与合成都拒绝，失败不改草稿与历史素材',async t=>{
 const f=fixture(t),before=structuredClone(f.draft);
 await assert.rejects(f.studio.selectVideo({id:'d',episodeId:'e',shotId:'s',videoId:'video-s'}),/过期/);
 assert.throws(()=>f.studio.composition(f.story,'e','d'),/过期/);
 assert.deepEqual(f.draft,before);assert.equal(f.saves(),0);
});

test('切换协议后按原协议复核已合成镜头，新合成使用当前设置校验',async t=>{
 const f=fixture(t),{createVideoGenerationPlan}=require('../server/story-generator.cjs');
 for(const shot of f.episode.shots){
  const candidate=shot.videos[0];
  candidate.inputHash=f.studio.videoHash(f.story,shot,'d');
  candidate.videoModelProtocol='comfy-h3';
  candidate.videoModelConfigHash=createVideoGenerationPlan({}).configHash;
  delete candidate.creativePreset;
 }
 const original=f.studio.composition(f.story,'e','d');
 f.episode.resultId='video-other';
 f.episode.resultInputHash=hash({...original,draftId:'d'});
 f.studio.generator.config=()=>({storyVideoProtocol:'bridge',storyVideoBaseUrl:'https://video.example.invalid',storyVideoModel:'cloud-video'});
 assert.deepEqual(f.studio.composition(f.story,'e','d'),original);
 assert.throws(()=>f.studio.composition(f.story,'e','d',undefined,{requireCurrentVideoModels:true}),/视频模型配置已变化/);
 const handedOff=await f.studio.useEpisode({id:'d',episodeId:'e'});
 assert.equal(handedOff.assetId,'video-other');
});

test('正式保存沿现有协调路径标记旧作用域视频失效，首帧与无关镜头保留',async t=>{
 const f=fixture(t),candidateBefore=structuredClone(f.shot.videos[0]),result=await f.studio.save({id:'d',story:structuredClone(f.story),revision:f.story.revision});
 const current=result.story.episodes[0].shots[0],other=result.story.episodes[0].shots[1];
 assert.equal(current.selectedVideoId,'');assert.equal(current.videos[0].status,'stale');
 assert.equal(current.videos[0].id,candidateBefore.id);assert.equal(current.videos[0].inputHash,candidateBefore.inputHash);
 assert.equal(current.selectedImageId,'frame-s');assert.equal(current.images[0].status,'ready');
 assert.equal(other.selectedVideoId,'video-other');assert.equal(other.videos[0].status,'ready');assert.equal(f.saves(),1);
});

test('普通桥接和无显式作用域本地镜头的输入摘要保持，既有候选仍可选',async t=>{
 for(const options of [{protocol:'bridge',scoped:true},{protocol:'comfy-h3',scoped:false},{protocol:'comfy-wan22',scoped:false}]){
  const f=fixture(t,options);assert.equal(f.studio.videoHash(f.story,f.shot,'d'),f.legacyHash(f.shot));
  await f.studio.selectVideo({id:'d',episodeId:'e',shotId:'s',videoId:'video-s'});
  assert.equal(f.draft.story.episodes[0].shots[0].selectedVideoId,'video-s');
 }
});

test('具有新作用域版本摘要的候选仍可正常选用和合成，不补签旧候选',async t=>{
 const f=fixture(t);f.shot.videos[0].inputHash=f.studio.videoHash(f.story,f.shot,'d');
 const beforeHash=f.shot.videos[0].inputHash;
 await f.studio.selectVideo({id:'d',episodeId:'e',shotId:'s',videoId:'video-s'});
 assert.equal(f.draft.story.episodes[0].shots[0].videos[0].inputHash,beforeHash);
 assert.equal(f.studio.composition(f.draft.story,'e','d').shots[0].assetId,'video-s');
});

test('正式生成入口冻结作用域编译版本并传给生成器，审计原文不发给翻译',async t=>{
 const f=fixture(t),calls={};
 f.studio.providers={text:async(_system,user)=>{calls.translation=JSON.parse(user);return {text:JSON.stringify({prompt:'The same product remains fixed on the white background.'})};}};
 f.studio.runtime={run:async(_type,_id,parameters,work)=>{calls.parameters=structuredClone(parameters);return work({progress(){},signal:new AbortController().signal});}};
 f.studio.generator.video=async input=>{calls.video=input;return {id:'new-video',type:'video',duration:4};};
 const result=await f.studio.generateVideo({id:'d',episodeId:'e',shotId:'s',instruction:''});
 assert.equal(calls.parameters.input.motionScopeCompilerVersion,1);
 assert.equal(calls.video.motionScopeCompilerVersion,1);
 assert.equal(calls.video.promptCompilation.shotScope.motionScopeCompilerVersion,1);
 assert.equal(Object.hasOwn(calls.translation,'sourceStoryInstructions'),false);assert.doesNotMatch(JSON.stringify(calls.translation),/客厅里的角色/);
 assert.equal(calls.video.promptCompilation.source.sourceStoryInstructions,f.story.instructions);
 assert.equal(result.candidate.status,'ready');assert.equal(result.candidate.inputHash,f.studio.videoHash(f.draft.story,f.draft.story.episodes[0].shots[0],'d'));
});
