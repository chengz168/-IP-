const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {StoryAudioReferenceRuntime,sourceError}=require('../server/story-audio-reference-runtime.cjs');
const {buildAudioReferencePlan,audioReferenceHash,audioReferenceProjection}=require('../server/story-audio-reference.cjs');
const {createStory,validateStory,assetInput,shotInput,videoInput,hash}=require('../server/story-contract.cjs');
const {StoryStudio}=require('../server/story-studio.cjs');
const {StoryGenerator,referenceVideoGraph,referenceVideoPrompt,inspectReferenceVideoModels,DEFAULT_H3,DEFAULT_REFERENCE_H3,REFERENCE_H3_LORA}=require('../server/story-generator.cjs');
const {nativeShotDialogue,dialoguePrompt}=require('../server/story-dialogue.cjs');
const {ComfyH3,graphSignature}=require('../server/comfy-h3.cjs');
const {Runtime}=require('../server/runtime.cjs');

const digest=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
// 文件仅用来验证实际字节与守卫；探测和解码由注入接口提供，不代表真实媒体或听感验收。
function fixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'story-audio-integration-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const source='阿杰：先看这里。\n小林：我听清楚了。',draft={id:'draft',confirmed:true,finalText:source,video:{routing:{kind:'drama'}},voice:{},edit:{captions:[]},cover:{},publish:{},artifacts:{}};
 const assets=[],voices=[],calls={probe:[],decode:[],upload:[],submit:0,observe:0,closed:0},durations=new Map();let sequence=0;
 const store={data:{assets,voices,runs:[],settings:{provider:{storyVideoProtocol:'comfy-h3'}}},draft(id){assert.equal(id,'draft');return draft;},asset(id){const found=this.data.assets.find(row=>row.id===id);if(!found)throw Error('素材不存在：'+id);return found;},outputDir:()=>root,save(){},addAsset(file,details){const id='result-'+(++sequence),target=path.join(root,id+path.extname(file));fs.copyFileSync(file,target);const asset={id,path:target,type:details.origin.endsWith('image')?'image':'video',...details};this.data.assets.push(asset);return asset;}};
 const add=(id,type,content)=>{const file=path.join(root,id+(type==='image'?'.png':type==='video'?'.mp4':'.wav'));fs.writeFileSync(file,content||'隔离夹具-'+id);const asset={id,type,path:file,duration:4};assets.push(asset);durations.set(file,4);return asset;};
 const audio=new StoryAudioReferenceRuntime({store,media:{},probe:async file=>{calls.probe.push(file);return {streams:[{codec_type:'audio',duration:String(durations.get(file))}],format:{duration:'999'}};},decode:async file=>{calls.decode.push(file);}});
 const s=createStory(draft);Object.assign(s,{sourceMode:'custom',sourceKind:'custom',sourceText:source,sourceHash:hash(source),episodeDuration:8});
 s.assets=['a','b'].map((id,index)=>{const image=add('image-'+id,'image'),sample=add('sample-'+id,'audio');voices.push({id:'voice-'+id,sampleId:sample.id});return {id:'role-'+id,kind:'character',name:index?'小林':'阿杰',description:'已保存角色外观'+id,prompt:'角色图片'+id,images:[],selectedImageId:image.id,voiceReference:{version:1,speakerLabel:index?'小林':'阿杰',voiceId:'voice-'+id,sourceSampleId:sample.id,sourceSha256:digest(sample.path),referenceSampleId:sample.id,referenceSha256:digest(sample.path),sourceRange:{startMs:0,endMs:4000},usage:'timbre-reference'}};});
 const shot=(id,text,role)=>({id,text,visual:'室内对话',action:'看向对方',camera:'固定中景',sound:'保留原对白',imagePrompt:'人物对话',videoPrompt:'人物自然说话',duration:4,referenceMode:'assets',assetIds:[role],images:[],videos:[],selectedImageId:'',selectedVideoId:''});
 s.episodes=[{id:'episode',title:'对话',text:source,shots:[shot('shot-a','阿杰：先看这里。','role-a'),shot('shot-b','小林：我听清楚了。','role-b')],resultId:'',results:[]}];
 s.episodesSourceHash=hash([s.sourceText,s.episodeCount,s.episodeDuration]);
 for(const role of s.assets)role.images=[{id:role.selectedImageId,inputHash:hash(assetInput(s,role)),status:'ready'}];
 draft.story=validateStory(s);
 const generator=new StoryGenerator(store,{}, {},{audioReferences:audio});
 generator.comfy.json=async()=>nodeInfo();
 generator.probe=async()=>({streams:[{codec_type:'video',width:576,height:1024}],format:{duration:'4'}});
 generator.comfy.upload=async(_base,file)=>{calls.upload.push(file);return {name:path.basename(file),subfolder:'isolated',type:'input',sha256:digest(file)};};
 generator.comfy.observe=async()=>{calls.observe++;return {bind(){},close(){calls.closed++;}};};
 generator.comfy.submit=async()=>{calls.submit++;return 'original-task';};
 generator.waitComfy=async(id,remote)=>({id:'generated',type:'video',remote,idFromProvider:id});
 const studio=new StoryStudio({store,providers:{},runtime:new Runtime(store),media:{},generator,audioReferences:audio});
 return {root,store,draft,calls,audio,generator,studio,add,story:()=>draft.story,shot:()=>draft.story.episodes[0].shots.find(row=>row.id==='shot-b'),role:()=>draft.story.assets[1]};
}
function nodeInfo(){return {
 ...Object.fromEntries(['MiniMaxH3SigmaShift','VAEDecodeAudio','CreateVideo','SaveVideo','BasicGuider','SamplerCustomAdvanced','RandomNoise','VAEDecode','LoadImage'].map(name=>[name,{}])),
 UNETLoader:{input:{required:{unet_name:[[DEFAULT_REFERENCE_H3,DEFAULT_H3]]}}},
 CLIPLoader:{input:{required:{clip_name:[['qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors']],type:[['minimax']]}}},
 VAELoader:{input:{required:{vae_name:[['minimax_h3_video_vae_int8_convrot.safetensors','minimax_h3_audio_vae_fp32.safetensors']]}}},
 LoraLoaderModelOnly:{input:{required:{lora_name:[[REFERENCE_H3_LORA]]}}},
 KSamplerSelect:{input:{required:{sampler_name:[['res_multistep']]}}},BasicScheduler:{input:{required:{scheduler:[['simple']]}}},
 LoadAudio:{input:{required:{audio:['COMBO',{options:['sample.wav']}]}}},
 MiniMaxH3ReferenceToVideo:{input:{required:{ref_image_size:[['match']]},optional:{vae:['VAE'],audio_vae:['VAE'],ref_images:['COMFY_AUTOGROW_V3',{template:{prefix:'ref_image_',min:0,max:9}}],ref_audios:['COMFY_AUTOGROW_V3',{template:{prefix:'ref_audio_',min:0,max:3,input:{required:{ref_audio:['AUDIO',{}]}}}}]}}}
};}
async function frozenInput(f,instruction=''){
 const story=f.story(),shot=f.shot(),facts=await f.studio.prepareAudio(story,{shot,id:'draft',instruction}),plan=f.studio.audioPlan(story,shot,'draft',instruction,facts);
 return {draftId:'draft',episodeId:'episode',shotId:shot.id,prompt:'固定机位，人物自然说话。',aspect:'9:16',duration:4,referenceMode:'assets',references:f.studio.videoReferences(story,shot),nativeDialogue:f.studio.videoDialogue(story,shot,'draft',instruction),instruction,revision:story.revision,inputHash:f.studio.videoHash(story,shot,'draft',instruction,facts),...(plan?{audioReferencePlan:plan,audioReferenceHash:audioReferenceHash(plan)}:{})};
}

test('正式保存校验实际字节、探测与完整解码，角色声音不进入图片指纹',async t=>{
 const f=fixture(t),before=f.story(),imageHash=hash(assetInput(before,before.assets[1])),shotHash=hash(shotInput(before,f.shot())),next=structuredClone(before);next.assets[1].voiceReference=null;
 await f.studio.save({id:'draft',story:next,revision:before.revision});
 assert.equal(f.role().voiceReference,undefined);assert.equal(hash(assetInput(f.story(),f.role())),imageHash);assert.equal(hash(shotInput(f.story(),f.shot())),shotHash);assert.equal(f.role().selectedImageId,'image-b');
 const keep=structuredClone(f.story());keep.assets[1].voiceReference=before.assets[1].voiceReference;await f.studio.save({id:'draft',story:keep,revision:keep.revision});
 assert(f.calls.probe.includes(f.store.asset('sample-b').path));assert(f.calls.decode.includes(f.store.asset('sample-b').path));assert.deepEqual(f.role().voiceReference,before.assets[1].voiceReference);
});

test('正式保存拒绝角色标签歧义、错误声音关联及异步覆盖，原草稿完整保留',async t=>{
 const f=fixture(t),before=structuredClone(f.story());
 for(const change of [s=>{s.assets[1].voiceReference.speakerLabel='不存在';},s=>{s.assets[1].voiceReference.sourceSampleId='sample-a';},s=>{s.assets[1].voiceReference.speakerLabel='阿杰';}]){const next=structuredClone(before);change(next);await assert.rejects(f.studio.save({id:'draft',story:next,revision:next.revision}));assert.deepEqual(f.story(),before);}
 const decode=f.audio.decode;f.audio.decode=async(file,ctx)=>{await decode(file,ctx);f.story().revision=5;};
 await assert.rejects(f.studio.save({id:'draft',story:before,revision:before.revision}),/校验期间创作已更新/);assert.equal(f.story().revision,5);assert.equal(f.role().selectedImageId,'image-b');
});

test('可probe而完整解码失败的样本没有真实可用事实',async t=>{
 const f=fixture(t),refs=f.audio.references(f.story(),null,{all:true});f.audio.decode=async()=>{throw Error('隔离解码失败');};
 await assert.rejects(f.audio.collect(refs),/解码失败/);assert.equal(f.calls.probe.length,1);
});

test('无音轨、视频只有容器时长及解码期间源字节变化均拒绝',async t=>{
 for(const mode of ['no-audio','video-duration','changed']){const f=fixture(t),ref=f.role().voiceReference;
  if(mode==='no-audio')f.audio.probe=async()=>({streams:[{codec_type:'video'}],format:{duration:'4'}});
  if(mode==='video-duration'){f.store.asset(ref.sourceSampleId).type='video';f.audio.probe=async()=>({streams:[{codec_type:'audio'}],format:{duration:'4'}});}
  if(mode==='changed')f.audio.decode=async()=>{fs.writeFileSync(f.store.asset(ref.sourceSampleId).path,'解码中替换');};
  await assert.rejects(f.audio.collect([ref]),/音轨|字节已变化/);
 }
});

test('裁剪执行文件必须保留原源ID、区间及两端实际SHA',async t=>{
 const f=fixture(t),ref=f.role().voiceReference,trim=f.add('trim-b','audio');
 trim.voiceTrim={sourceId:ref.sourceSampleId,sourceSha256:ref.sourceSha256,start:0,end:4,outputSha256:digest(trim.path)};
 Object.assign(ref,{referenceSampleId:trim.id,referenceSha256:digest(trim.path)});const input=await frozenInput(f);
 await f.audio.verifyFrozen(input.audioReferencePlan);trim.voiceTrim.start=.1;assert.throws(()=>f.audio.assertFrozen(input.audioReferencePlan),/裁剪来源/);
});

test('本集S2、本镜Subject1和Audio1独立，原话只编入一次且画外角色不增加图',async t=>{
 const f=fixture(t),input=await frozenInput(f),item=input.audioReferencePlan.items[0],prompt=referenceVideoPrompt(input,input.references);
 assert.equal(item.speakerId,'S2');assert.equal(item.subjectIndex,1);assert.equal(item.audioIndex,1);
 assert.match(prompt,/<Audio 1> is the voice-timbre reference for <Subject 1> \(S2\)/);assert.match(prompt,/<Subject 1> \(S2\).*<d>\[Chinese\] 我听清楚了。<\/d>/);assert.equal((prompt.match(/<d>/g)||[]).length,1);
 const retention=prompt.split('retention_analysis:')[1].split('detailed_description:')[0];assert.doesNotMatch(retention,/\(S\d+\)/);assert.match(retention,/<Audio 1>: reference/);assert.match(prompt,/\[reference generation \+ audio reference\]/);
 const scene=f.add('scene-image','image'),s=f.story();s.assets.push({id:'room',kind:'scene',name:'房间',description:'客厅',prompt:'客厅',images:[],selectedImageId:scene.id});s.assets.at(-1).images=[{id:scene.id,inputHash:hash(assetInput(s,s.assets.at(-1))),status:'ready'}];f.shot().assetIds=['room'];
 const offscreen=await frozenInput(f);assert.equal(offscreen.audioReferencePlan.items[0].subjectIndex,undefined);assert.match(dialoguePrompt(offscreen.nativeDialogue,offscreen.audioReferencePlan),/Off-screen original character "小林" \(S2\)/);assert.equal(offscreen.references.length,1);
});

test('场景与道具也占完整Subject原索引，九图三音频节点互不覆盖',async t=>{
 const f=fixture(t),input=await frozenInput(f),base=input.audioReferencePlan.items[0];
 const items=Array.from({length:3},(_,i)=>({...base,roleAssetId:'role-'+i,speakerLabel:'角色'+i,speakerId:'S'+(i+1),audioIndex:i+1,subjectIndex:i*3+3,voiceId:'voice-'+i,sourceSampleId:'source-'+i,referenceSampleId:'source-'+i,sourceSha256:String(i+1).repeat(64),referenceSha256:String(i+1).repeat(64)}));
 const plan={version:1,audioReferenceCompilerVersion:1,items,totalDuration:12},references=Array.from({length:9},(_,i)=>({assetId:'image-'+i,storyAssetId:i%3===2?'role-'+((i-2)/3):'room-'+i,kind:i%3===2?'character':'scene'})),nativeDialogue={...input.nativeDialogue,speakers:items.map(item=>item.speakerLabel),lines:items.map(item=>({speaker:item.speakerLabel,text:'台词'+item.audioIndex}))};
 const graph=referenceVideoGraph({input:{...input,references,nativeDialogue,audioReferencePlan:plan},images:references.map((_,i)=>'r/'+i+'.png'),audios:items.map((_,i)=>'r/'+i+'.wav')});
 for(let i=0;i<9;i++)assert.equal(graph[String(17+i)].class_type,'LoadImage');
 for(let i=0;i<3;i++){assert.equal(graph[String(26+i)].class_type,'LoadAudio');assert.deepEqual(graph['6'].inputs['ref_audios.ref_audio_'+i],[String(26+i),0]);}
 assert.deepEqual(graph['6'].inputs.audio_vae,['4',0]);assert.match(graph['6'].inputs.prompt,/<Audio 1> is the voice-timbre reference for <Subject 3> \(S1\)/);
});

test('声音能力独立报告，不因缺LoadAudio或ref_audios使旧图片参考ready变差',()=>{
 const info=nodeInfo(),checked=inspectReferenceVideoModels(info);assert.equal(checked.ready,true);assert.equal(checked.audio.supported,true);assert.equal(checked.audio.generationVerified,false);
 assert.deepEqual([checked.audio.maxReferences,checked.audio.minDuration,checked.audio.maxDuration,checked.audio.maxTotalDuration,checked.audio.maxMixedReferences],[3,2,15,15,12]);
 delete info.LoadAudio;delete info.MiniMaxH3ReferenceToVideo.input.optional.ref_audios;const missing=inspectReferenceVideoModels(info);assert.equal(missing.ready,true);assert.equal(missing.audio.supported,false);assert.deepEqual(missing.audio.missingNodes,['LoadAudio']);assert(missing.audio.invalidOptions.includes('MiniMaxH3ReferenceToVideo.ref_audios'));
});

test('同一冻结声音计划进入真实上传映射、图与原任务凭据',async t=>{
 const f=fixture(t),input=await frozenInput(f),result=await f.generator.video(input),remote=result.remote;
 assert.equal(f.calls.submit,1);assert.deepEqual(f.calls.upload.map(file=>path.basename(file)),['image-b.png','sample-b.wav']);assert.equal(remote.audioReferenceHash,input.audioReferenceHash);assert.deepEqual(remote.audioReferencePlan,input.audioReferencePlan);assert.deepEqual(remote.input.audioReferencePlan,input.audioReferencePlan);
 assert.equal(remote.audioReferences[0].uploadSha256,input.audioReferencePlan.items[0].referenceSha256);assert.equal(remote.audioReferences[0].path,undefined);assert.equal(remote.audioReferences[0].uploadedPath,'isolated/sample-b.wav');assert.equal(remote.graph['26'].inputs.audio,'isolated/sample-b.wav');assert.equal(remote.graphSha256,graphSignature(remote.graph));
});

test('本镜预算超15秒时不上传，保存各角色配置不被全故事预算误阻断',async t=>{
 const f=fixture(t),next=structuredClone(f.story());for(const role of next.assets){role.voiceReference.sourceRange.endMs=8000;}
 f.audio.probe=async()=>({streams:[{codec_type:'audio',duration:'8'}]});await f.studio.save({id:'draft',story:next,revision:next.revision});
 f.shot().text=f.story().sourceText;f.shot().assetIds=['role-a','role-b'];f.story().episodes[0].shots.shift();
 await assert.rejects(frozenInput(f),/总时长不得超过15秒/);assert.equal(f.calls.upload.length,0);assert.equal(f.calls.submit,0);
});

test('样本在探测、上传、观察器或提交凭据保存时变化均不提交',async t=>{
 for(const stage of ['probe','upload','observe','persist']){const f=fixture(t),input=await frozenInput(f),replace=()=>fs.writeFileSync(f.store.asset('sample-b').path,'异步期间替换-'+stage);
  if(stage==='probe'){const probe=f.audio.probe;f.audio.probe=async(...args)=>{const result=await probe(...args);replace();return result;};}
  if(stage==='upload'){const upload=f.generator.comfy.upload;f.generator.comfy.upload=async(...args)=>{const result=await upload(...args);replace();return result;};}
  if(stage==='observe')f.generator.comfy.observe=async()=>{replace();return {close(){}};};
  await assert.rejects(f.generator.video(input,{remote:stage==='persist'?replace:undefined}),/字节已变化/);assert.equal(f.calls.submit,0);
 }
});

test('正式声音关联或角色配置在上传期间改变会阻断提交',async t=>{
 for(const change of [f=>{f.store.data.voices[1].sampleId='sample-a';},f=>{delete f.role().voiceReference;}]){const f=fixture(t),input=await frozenInput(f),upload=f.generator.comfy.upload;f.generator.comfy.upload=async(...args)=>{const result=await upload(...args);change(f);return result;};await assert.rejects(f.generator.video(input),/关联已变化|绑定已变化/);assert.equal(f.calls.submit,0);}
});

test('静默、上游旁白和产品介绍没有声音计划、上传或Audio文本，未配置旧图兼容',async t=>{
 const f=fixture(t),silent=await frozenInput(f,'全片静音');assert.equal(silent.audioReferencePlan,undefined);const result=await f.generator.video(silent);assert.equal(result.remote.audioReferences,undefined);assert.equal(result.remote.graph['26'],undefined);assert.doesNotMatch(result.remote.graph['6'].inputs.prompt,/<Audio /);assert.equal(f.calls.upload.length,1);
 for(const patch of [{narrationMode:'upstream'},{productIntroduction:{version:1}}]){const story={...f.story(),...patch};assert.deepEqual(f.audio.references(story,f.studio.videoDialogue(f.story(),f.shot(),'draft')),[]);assert.equal(buildAudioReferencePlan({story,nativeDialogue:silent.nativeDialogue}),undefined);}
 const next=structuredClone(f.story());for(const role of next.assets)delete role.voiceReference;const sh=next.episodes[0].shots[1],old=videoInput(next,sh);assert.equal(Object.hasOwn(old,'audioReferencePlan'),false);assert.equal(Object.hasOwn(referenceVideoGraph({input:{prompt:'自然动作',aspect:'9:16',duration:4,references:[{assetId:'x'}]},images:['x.png']}),'26'),false);
});

test('配置有声音而路线为首帧、Wan、云端或silent冲突时不上传',async t=>{
 const f=fixture(t),input=await frozenInput(f);
 for(const change of [value=>({...value,referenceMode:'first-frame'}),value=>({...value,nativeDialogue:{...value.nativeDialogue,speechPolicy:'silent',lines:[]}}),value=>({...value,productIntroduction:{version:1}})])await assert.rejects(f.generator.video(change(input)),/路线不能消费/);
 f.store.data.settings.provider.storyVideoProtocol='comfy-wan22';await assert.rejects(f.generator.video(input),/协议不能消费/);f.store.data.settings.provider.storyVideoProtocol='bridge';await assert.rejects(f.generator.video(input),/协议不能消费/);assert.equal(f.calls.upload.length,0);
});

test('每候选沿原instruction重算，选中静默候选保留，相关发声候选失效且旧stale不复活',async t=>{
 const f=fixture(t),spoken=await frozenInput(f),silent=await frozenInput(f,'全片静音'),shot=f.shot();
 shot.videos=[{id:'spoken',inputHash:spoken.inputHash,status:'ready',instruction:''},{id:'silent',inputHash:silent.inputHash,status:'ready',instruction:'全片静音'},{id:'old',inputHash:silent.inputHash,status:'stale',instruction:'全片静音'}];shot.selectedVideoId='silent';f.story().episodes[0].resultId='episode-result';
 const next=structuredClone(f.story());delete next.assets[1].voiceReference;await f.studio.save({id:'draft',story:next,revision:next.revision});
 assert.equal(f.shot().videos[0].status,'stale');assert.equal(f.shot().videos[1].status,'ready');assert.equal(f.shot().videos[2].status,'stale');assert.equal(f.shot().selectedVideoId,'silent');assert.equal(f.story().episodes[0].resultId,'episode-result');assert.equal(f.role().selectedImageId,'image-b');
});

test('选中发声候选的声音变化会清当前集及已交接引用，人物图片保留',async t=>{
 const f=fixture(t),input=await frozenInput(f);f.shot().videos=[{id:'spoken',inputHash:input.inputHash,status:'ready',instruction:''}];f.shot().selectedVideoId='spoken';Object.assign(f.story().episodes[0],{resultId:'episode-result',resultInputHash:'prior'});f.story().activeEpisodeId='episode';f.draft.video.assetId='episode-result';f.draft.edit.sourceId='episode-result';
 const next=structuredClone(f.story());delete next.assets[1].voiceReference;await f.studio.save({id:'draft',story:next,revision:next.revision});assert.equal(f.shot().selectedVideoId,'');assert.equal(f.story().episodes[0].resultId,'');assert.equal(f.draft.video.assetId,'');assert.equal(f.draft.edit.sourceId,'');assert.equal(f.role().selectedImageId,'image-b');
});

test('选中静默候选收集事实时不受另一个未选发声候选的失效样本阻断',async t=>{
 const f=fixture(t),input=await frozenInput(f,'全片静音');f.shot().videos=[{id:'silent',inputHash:input.inputHash,status:'ready',instruction:'全片静音'},{id:'unused',status:'ready',instruction:''}];f.shot().selectedVideoId='silent';fs.writeFileSync(f.store.asset('sample-b').path,'未选用声音已变化');
 const facts=await f.studio.prepareAudio(f.story(),{id:'draft',episodeId:'episode',selectedOnly:true});assert.deepEqual(facts,{sampleFacts:[]});assert.equal(f.studio.videoHash(f.story(),f.shot(),'draft','全片静音',facts),input.inputHash);
});

test('上游正文与制作方案刷新必然使原视频失效，不依赖声音事实或触发新声音处理',async t=>{
 for(const kind of ['source','plan']){const f=fixture(t),input=await frozenInput(f);f.story().sourceMode='upstream';f.shot().videos=[{id:'old',inputHash:input.inputHash,status:'ready',instruction:''}];f.shot().selectedVideoId='old';
  if(kind==='source')f.draft.finalText+='\n小林：再听一遍。';else f.studio.productionPlan=()=>({inputHash:'changed-plan'});
  f.audio.collect=async()=>{throw Error('不应重新处理已全部失效的视频声音');};const refreshed=f.studio.currentSource('draft',true);
  assert.equal(refreshed.episodes[0].shots[1].videos[0].status,'stale');assert.equal(refreshed.episodes[0].shots[1].selectedVideoId,'');if(kind==='source')assert.equal(refreshed.sourceText,f.draft.finalText);else assert.equal(refreshed.productionPlanHash,'changed-plan');
 }
});

test('恢复沿用原graph、remoteId和clientId，当前声音sampleId变化不重传或重交',async t=>{
 const f=fixture(t),input=await frozenInput(f),created=await f.generator.video(input),remote=created.remote,before=structuredClone(remote);f.calls.upload.length=0;f.store.data.voices[1].sampleId='sample-a';delete f.role().voiceReference;
 const recovered=await f.generator.recover({remoteId:'original-task',remote});assert.equal(recovered.idFromProvider,'original-task');assert.deepEqual(remote,before);assert.equal(f.calls.upload.length,0);assert.equal(f.calls.submit,1);assert.equal(recovered.remote.clientId,before.clientId);assert.equal(recovered.remote.graphSha256,before.graphSha256);
});

test('无唯一原任务ID的恢复不降级为新submit，原冻结字节变更也不重传',async t=>{
 const f=fixture(t),input=await frozenInput(f),created=await f.generator.video(input);f.generator.comfy.discover=async()=>'';await assert.rejects(f.generator.recover({remote:created.remote}),/不能重新提交/);assert.equal(f.calls.submit,1);
 fs.writeFileSync(f.store.asset('sample-b').path,'原字节变化');await assert.rejects(f.generator.recover({remoteId:'original-task',remote:created.remote}),/字节已变化/);assert.equal(f.calls.submit,1);
});

test('正式恢复旧声音来源完整时能回收为stale，不要求当前仍绑定旧声音',async t=>{
 const f=fixture(t),input=await frozenInput(f),material=f.add('old-result','video');const run={id:'old-run',draftId:'draft',type:'story-video',status:'unknown',parameters:{input},remoteId:'original-task',remote:{kind:'story-comfy-video-v1',input}};f.store.data.runs.push(run);delete f.role().voiceReference;f.generator.recover=async()=>material;
 const result=await f.studio.recover({runId:run.id});assert.equal(result.stale,true);assert.equal(result.candidate.status,'stale');assert.equal(run.status,'succeeded');assert.equal(f.shot().selectedVideoId,'');
});

test('原待查任务保留远端成功与本地收片失败证据，不解除禁止重交',async t=>{
 const f=fixture(t),input=await frozenInput(f),run={id:'local-pending',draftId:'draft',type:'story-video',status:'unknown',parameters:{input},remoteId:'original-task',remote:{kind:'story-comfy-video-v1',graph:{frozen:true},graphSha256:'original-graph'}};f.store.data.runs.push(run);f.generator.recover=async()=>{throw Object.assign(Error('本地登记失败'),{unknown:true,localProcessing:true,remoteStatus:'succeeded',evidence:{promptId:'original-task',remoteStatus:'succeeded',stage:'local-result-processing'}});};await assert.rejects(f.studio.recover({runId:run.id}));assert.equal(run.status,'unknown');assert.equal(run.remote.remoteStatus,'succeeded');assert.deepEqual(run.remote.graph,{frozen:true});assert.equal(run.remote.graphSha256,'original-graph');assert.equal(run.localProcessing.resultPending,true);assert.equal(run.terminalConfirmed,undefined);assert.throws(()=>f.studio.pending('draft','story-video',()=>true),/不能直接重交/);
});

test('收片探测与下载错误保存远端成功和本地失败，Runtime不标远端终结',async t=>{
 for(const stage of ['download','probe']){const f=fixture(t),input=await frozenInput(f),created=await f.generator.video(input),remote=created.remote;
  f.generator.comfy.request=async()=>stage==='download'?{ok:false,status:503}:{ok:true,arrayBuffer:async()=>Buffer.from('非真实媒体夹具')};f.generator.probe=async()=>{throw Error('本地探测失败');};
  await assert.rejects(new Runtime(f.store).run('story-video','draft',{input},async ctx=>{ctx.remote('original-task',remote);return f.generator.collectComfy({filename:'out.mp4',type:'output'},'original-task',remote,ctx);}),error=>error.localProcessing===true&&error.remoteStatus==='succeeded'&&error.unknown===true&&!error.remoteConfirmed);
  const run=f.store.data.runs[0];assert.equal(run.status,'unknown');assert.equal(run.terminalConfirmed,undefined);assert.equal(run.remote.remoteStatus,'succeeded');assert.equal(run.localProcessing.status,'failed');assert.equal(run.failureOutput.stage,'local-result-processing');assert.equal(f.calls.submit,1);
 }
});

test('原任务本地收片错误不终结为远端失败，只有真实failed/cancelled才结束原run',async t=>{
 for(const mode of ['local','failed','cancelled']){const f=fixture(t),input=await frozenInput(f),run={id:'old-run',draftId:'draft',type:'story-video',status:'unknown',parameters:{input},remoteId:'original-task',remote:{kind:'story-comfy-video-v1'}};f.store.data.runs.push(run);f.generator.recover=async()=>{throw mode==='local'?Object.assign(sourceError('旧源失效'),{remoteConfirmed:true}):Object.assign(Error('远端真实终态'),{remoteConfirmed:true,remoteStatus:mode,evidence:{remoteStatus:mode,historyStatus:{status_str:'error',messages:[[mode==='cancelled'?'execution_interrupted':'execution_error',{}]]}}});};
  await assert.rejects(f.studio.recover({runId:run.id}));assert.equal(run.status,mode==='local'?'unknown':mode);assert.equal(run.terminalConfirmed,mode==='local'?undefined:true);
 }
});

test('Comfy真实history失败与取消保留原响应证据，成功无输出保留本地待收片状态',async t=>{
 for(const status of ['failed','cancelled','missing-output']){const f=fixture(t),remote={baseUrl:'http://127.0.0.1:8188',input:{},graphSha256:'original-graph',outputNode:'16',mediaKind:'video'};f.generator.comfy.json=async()=>({'original-task':{status:status==='missing-output'?{status_str:'success'}:{status_str:'error',messages:[[status==='cancelled'?'execution_interrupted':'execution_error',{prompt_id:'original-task'}]]},outputs:{}}});
  await assert.rejects(StoryGenerator.prototype.waitComfy.call(f.generator,'original-task',remote,{}),error=>status==='missing-output'?error.localProcessing===true&&error.remoteStatus==='succeeded'&&!error.remoteConfirmed:error.remoteConfirmed===true&&error.remoteStatus===status&&Boolean(error.evidence.historyStatus));
 }
});

test('视频桥真实失败与取消可结束任务，成功后本地下载失败仍保留原任务待收片',async t=>{
 for(const status of ['failed','cancelled','succeeded']){const f=fixture(t),remote={kind:'story-video-bridge-v1',baseUrl:'http://127.0.0.1:8188',clientId:'bridge-client',input:{},submissionState:'accepted'},initial={jobId:'bridge-job',status,...(status==='succeeded'?{videoUrl:'http://127.0.0.1:8188/result.mp4'}:{error:'桥端终态'})};f.generator.download=async()=>{throw Error('隔离本地下载失败');};
  await assert.rejects(new Runtime(f.store).run('story-video','draft',{},async ctx=>{ctx.remote('bridge-job',remote);return f.generator.waitBridge(initial,'bridge-job',remote,ctx);}));
  const run=f.store.data.runs[0];assert.equal(run.status,status==='succeeded'?'unknown':status);assert.equal(run.terminalConfirmed,status==='succeeded'?undefined:true);assert.equal(run.remoteId,'bridge-job');if(status==='succeeded'){assert.equal(run.remote.remoteStatus,'succeeded');assert.equal(run.localProcessing.resultPending,true);}else assert.deepEqual(run.failureOutput.response,initial);
 }
});

test('仅声称remoteConfirmed和终态而没有原响应，不终结原待查任务',async t=>{
 const f=fixture(t),input=await frozenInput(f),run={id:'unproven-run',draftId:'draft',type:'story-video',status:'unknown',parameters:{input},remoteId:'original-task',remote:{kind:'story-comfy-video-v1'}};f.store.data.runs.push(run);f.generator.recover=async()=>{throw Object.assign(Error('没有原响应的状态声明'),{remoteConfirmed:true,remoteStatus:'failed'});};await assert.rejects(f.studio.recover({runId:run.id}));assert.equal(run.status,'unknown');assert.equal(run.terminalConfirmed,undefined);
});

test('Runtime初次工作已有远端任务但仅声明remoteConfirmed仍保留unknown',async t=>{
 const f=fixture(t),runtime=new Runtime(f.store);
 await assert.rejects(runtime.run('story-video','draft',{},async ctx=>{ctx.remote('original-task',{kind:'story-comfy-video-v1',submissionState:'accepted',graphSha256:'original-graph'});throw Object.assign(Error('没有原响应的状态声明'),{remoteConfirmed:true,remoteStatus:'failed'});}),error=>error.remoteConfirmed===true&&!error.evidence);
 const run=f.store.data.runs[0];assert.equal(run.remoteId,'original-task');assert.equal(run.status,'unknown');assert.equal(run.terminalConfirmed,undefined);assert.match(run.error,/没有原响应/);
});

test('明确未发起submit的来源错误是本地failed，已可能提交的408仍待确认',async t=>{
 const f=fixture(t),runtime=new Runtime(f.store);await assert.rejects(runtime.run('story-video','draft',{},async ctx=>{ctx.remote('',{kind:'story-comfy-video-v1',submissionState:'submitting'});throw Object.assign(sourceError('保存凭据时来源变动'),{submissionNotStarted:true});}));assert.equal(f.store.data.runs[0].status,'failed');assert.equal(f.store.data.runs[0].remote.submissionState,'not-submitted');
 const comfy=new ComfyH3(f.store,{});comfy.json=async()=>{throw Object.assign(Error('超时'),{httpStatus:408});};await assert.rejects(comfy.submit('http://127.0.0.1:8188',{},'client',{}),error=>error.unknown===true&&!error.remoteConfirmed);
 comfy.json=async()=>{throw Object.assign(Error('明确拒收'),{httpStatus:400});};await assert.rejects(comfy.submit('http://127.0.0.1:8188',{},'client',{}),error=>error.remoteConfirmed===true&&error.submissionRejected===true&&!error.remoteStatus);
});

test('登记同一声音计划与图证据，来源在媒体校验期间变化则不登记',async t=>{
 const f=fixture(t),input=await frozenInput(f),result=await f.generator.video(input),remote=result.remote,file=path.join(f.root,'completed.mp4');fs.writeFileSync(file,'隔离登记夹具');f.generator.verify=async()=>({duration:4,width:576,height:1024,hasAudio:true});
 const material=await f.generator.register(file,'video',input,{graphSha256:remote.graphSha256,audioReferences:remote.audioReferences},{});assert.deepEqual(material.storyGeneration.audioReferencePlan,input.audioReferencePlan);assert.equal(material.storyGeneration.audioReferenceHash,input.audioReferenceHash);assert.equal(material.storyGeneration.voiceIdentity,'reference-timbre-unverified');assert.equal(material.storyGeneration.qualityAccepted,false);
 const before=f.store.data.assets.length;f.generator.verify=async()=>{fs.writeFileSync(f.store.asset('sample-b').path,'校验中源变化');return {};};await assert.rejects(f.generator.register(file,'video',input,{},{}),/字节已变化/);assert.equal(f.store.data.assets.length,before);
});
