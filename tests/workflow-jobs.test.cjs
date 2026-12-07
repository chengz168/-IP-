const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createService}=require('./support/licensed-service.cjs'),{Store}=require('../server/store.cjs'),{summarizeTasks}=require('../server/task-state.cjs');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function until(fn){for(let i=0;i<200;i++){if(fn())return;await sleep(5);}throw new Error('队列契约测试等待超时');}
function fixture(t){const root=fs.mkdtempSync(path.join(os.tmpdir(),'superip-jobs-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));const service=createService(root);service.media.probe=async()=>({streams:[{codec_type:'video'},{codec_type:'audio'}]});return service;}
function asset(service,name,type){const file=path.join(service.store.root,name);fs.writeFileSync(file,'队列契约占位文件，不作为真实媒体验收');return service.store.addAsset(file,{type});}
function ready(service){const s=service.store,d=s.draft(),video=asset(service,'source.mp4','video'),cover=asset(service,'cover.jpg','image');Object.assign(d,{sourceText:'实际输入文案',rewrite:'实际输入文案',finalText:'实际输入文案',confirmed:true});d.edit.sourceId=video.id;d.edit.subtitlesEnabled=false;d.cover.title='已有标题';d.cover.assetId=cover.id;Object.assign(d.publish,{title:'发布标题',description:'发布描述',tags:['标签']});s.save();return d;}
test('非口播单集交接后自动剪辑、字幕及发布信息均沿用当前集',async t=>{
 const service=fixture(t),d=ready(service),{createStory,hash}=require('../server/story-contract.cjs'),episodeText='红色便签贴在封底。';
 d.video.mode='story';d.video.assetId=d.edit.sourceId;d.story=createStory(d);d.story.sourceMode='custom';d.story.sourceText='完整独立剧本：'+episodeText+'另一个分集。';d.story.episodesSourceHash=hash([d.story.sourceText,d.story.episodeCount,d.story.episodeDuration]);d.story.activeEpisodeId='episode-a';d.story.episodes=[{id:'episode-a',text:episodeText,shots:[],resultId:d.edit.sourceId,resultInputHash:'composition',resultNarrationAssetId:''}];
 d.confirmed=false;d.edit.subtitlesEnabled=true;d.edit.captions=[];Object.assign(d.publish,{title:'',description:'',tags:[]});Object.assign(service.store.data.settings.provider,{baseUrl:'http://127.0.0.1:1/contract-only',model:'contract-only',asrModel:'contract-only'});
 service.media.probe=async()=>({streams:[{codec_type:'video'},{codec_type:'audio'}],format:{duration:4}});service.providers.transcribe=async()=>({text:'红色变迁贴在封底。',segments:[{start:0,end:4,text:'红色变迁贴在封底。'}]});
 let modelUser='',rendered;service.providers.text=async(_,user)=>{modelUser=user;return{text:JSON.stringify({title:'红色便签',description:'当前集内容',tags:['便签']})};};service.pipMatching.render=async snapshot=>{rendered=snapshot;return service.store.asset(d.edit.sourceId);};service.store.save();
 const plan=await service.invoke('planWorkflow',{id:d.id});assert.deepEqual(plan.issues,[]);assert.equal(plan.stages.find(s=>s.key==='speech').action,'skip');assert.equal(plan.stages.find(s=>s.key==='avatar').action,'reuse');
 await service.invoke('startWorkflow',{id:d.id,mode:'background'});await until(()=>['awaiting_publish','failed'].includes(service.store.data.workflowJobs[0].status));assert.equal(service.store.data.workflowJobs[0].status,'awaiting_publish',service.store.data.workflowJobs[0].error);
 assert.equal(modelUser,'文案：\n'+episodeText);assert.equal(rendered.edit.captions.map(row=>row.text).join(''),episodeText);assert.equal(service.store.draft(d.id).finalText,'实际输入文案');
});

test('自动流程重新剪辑旧版本自定义标题，版本3才复用',async t=>{
 const service=fixture(t),d=ready(service);d.edit.resultId=d.edit.sourceId;d.edit.titleEnabled=true;d.edit.title='已有标题';d.edit.titleDesign=(await import('../server/title-model.mjs')).titleDesign({});const video=service.store.asset(d.edit.resultId);video.renderedTitle={version:1};service.store.save();
 const old=await service.invoke('planWorkflow',{id:d.id});assert.equal(old.stages.find(s=>s.key==='render').action,'generate');video.renderedTitle.version=3;assert.equal((await service.invoke('planWorkflow',{id:d.id})).stages.find(s=>s.key==='render').action,'reuse');
});

test('字幕模板规则升级后自动流程拒绝复用旧成片，摘要同步标为待剪辑',async t=>{
 const service=fixture(t),d=ready(service);Object.assign(d.edit,{resultId:d.edit.sourceId,subtitlesEnabled:true,subtitleMode:'template',subtitleTemplate:'simple_blue_white',captions:[{start:0,end:1,text:'字幕'}]});const video=service.store.asset(d.edit.resultId);video.renderedSubtitleTemplate={templateId:'simple_blue_white',engineVersion:1};const before=JSON.stringify(d);
 assert.equal((await service.invoke('planWorkflow',{id:d.id})).stages.find(s=>s.key==='render').action,'generate');assert.equal(summarizeTasks(service.store.data)[0].stages[4].available,false);assert.match(summarizeTasks(service.store.data)[0].stages[4].message,/字幕模板生成规则/);assert.equal(JSON.stringify(d),before);
 video.renderedSubtitleTemplate.engineVersion=2;assert.equal((await service.invoke('planWorkflow',{id:d.id})).stages.find(s=>s.key==='render').action,'reuse');assert.equal(summarizeTasks(service.store.data)[0].stages[4].available,true);
});
test('未确认或缺实际服务时拒绝启动，不能建立成功任务或模拟产物',async t=>{const service=fixture(t),id=service.store.draft().id;await assert.rejects(service.invoke('startWorkflow',{id,mode:'auto'}),/确认最终文案/);assert.equal(service.store.data.workflowJobs,undefined);const d=service.store.draft();d.finalText='已确认';d.confirmed=true;d.video.routing={...(d.video.routing||{}),policy:'manual',mode:'single'};service.store.save();await assert.rejects(service.invoke('startWorkflow',{id,mode:'background'}),/口型服务/);assert.equal(service.store.data.runs.length,0);assert.equal(service.store.data.assets.length,0);});
test('带剧情的未确认稿不允许自动准备，也不能跳过远程任务待确认状态',async t=>{
 const service=fixture(t),d=service.store.draft();
 d.finalText='场景一：车间\n小林：板材准备好了吗？\n老赵：已经准备好了。';
 service.store.save();
 await assert.rejects(service.invoke('startWorkflow',{id:d.id,mode:'auto'}),/确认最终文案/);
 d.confirmed=true;
 service.store.data.runs.push({id:'previous',draftId:d.id,type:'reference-analysis',status:'unknown'});
 service.store.save();
 await assert.rejects(service.invoke('startWorkflow',{id:d.id,mode:'auto'}),/远程结果待确认/);
 assert.equal(service.store.data.workflowJobs,undefined);
});
test('自动短剧路由先准备分集分镜与资产，再停在人工审核门',async t=>{
 const service=fixture(t),d=service.store.draft();Object.assign(d,{finalText:'场景一：车间\n小林：板材准备好了吗？\n老赵：已经准备好了。\n场景二：仓库',confirmed:true});service.store.save();
 const calls=[];let story={episodes:[]};service.stories.story=()=>structuredClone(story);service.stories.splitEpisodes=async()=>{calls.push('episodes');story={episodes:[{id:'e1',shots:[]} ]};return {story};};service.stories.ready=()=>structuredClone(story);service.stories.splitShots=async()=>{calls.push('shots');story.episodes[0].shots=[{id:'s1',assetIds:[]}];return {story};};service.stories.extractAssets=async()=>{calls.push('assets');story.episodes[0].shots[0].assetIds=['a1'];return {story};};
 const job=await service.invoke('startWorkflow',{id:d.id,mode:'background'});await until(()=>service.store.data.workflowJobs[0].status==='awaiting_story_review');
 const saved=service.store.data.workflowJobs[0];assert.deepEqual(calls,['episodes','shots','assets']);assert.equal(saved.stages[0].status,'succeeded');assert.equal(saved.stages[1].status,'waiting');assert.equal(saved.progress,100);assert.equal(job.id,saved.id);
});
test('知识科普自动制作先用当前稿生成旁白，停在分镜审核时已能取到音频',async t=>{
 const service=fixture(t),draft=service.store.draft();
 const text='旁白配分镜，解释冰箱为什么能制冷。冷媒在蒸发器里吸热，再把热量送到箱外。';
 Object.assign(draft,{finalText:text,confirmed:true});
 draft.video.routing={policy:'auto'};
 draft.video.productionInstruction='旁白配分镜';
 service.store.data.settings.provider.ttsProtocol='windows';
 const {effectiveVideoRoute}=require('../server/video-routing.cjs');
 const {inferProductionPlan}=require('../server/video-production-plan.cjs');
 const {createStory}=require('../server/story-contract.cjs');
 draft.video.productionPlan=await inferProductionPlan({draft});
 assert.equal(effectiveVideoRoute(draft,service.store.data).productionPlan.presentation,'narrated-scenes');
 assert.equal(createStory(draft).narrationMode,'upstream');
 const previous=asset(service,'old-voice.wav','audio');
 draft.voice.audioId=previous.id;
 service.store.save();
 const calls=[];
 const audio=asset(service,'current-voice.wav','audio');
 service.providers.speech=async snapshot=>{
  assert.equal(snapshot.finalText,text);
  calls.push('speech');
  return audio;
 };
 service.stories.splitShots=async ({episodeId})=>{
  assert.equal(service.store.draft(draft.id).voice.audioId,audio.id);
  calls.push('shots');
  const story=service.stories.story(draft.id);
  story.assets=[{id:'asset',kind:'prop',name:'冰箱',description:'用于解说的示意资产',prompt:'冰箱'}];
  story.episodes.find(episode=>episode.id===episodeId).shots=[{id:'shot',duration:4,assetIds:['asset']}];
  service.stories.write(draft.id,story);
 };
 const plan=await service.invoke('planWorkflow',{id:draft.id});
 assert.deepEqual(plan.issues,[]);
 assert.equal(plan.stages[0]?.key,'speech');
 assert.equal(plan.stages[0].action,'generate');
 await service.invoke('startWorkflow',{id:draft.id,mode:'background'});
 await until(()=>['awaiting_story_review','failed'].includes(service.store.data.workflowJobs[0].status));
 const job=service.store.data.workflowJobs[0];
 assert.equal(job.status,'awaiting_story_review',job.error);
 assert.deepEqual(calls,['speech','shots']);
 assert.equal(job.stages[0].assetId,audio.id);
 assert.equal(service.store.draft(draft.id).voice.audioId,audio.id);
 const current=service.store.draft(draft.id);
 const {speechContext,speechRequest,speechEvidence}=require('../server/speech-request.cjs');
 service.store.asset(audio.id).speech={request:speechEvidence(speechRequest(current,speechContext(service.store.data)))};
 assert.equal((await service.invoke('planWorkflow',{id:draft.id})).stages[0].action,'reuse');
 current.story.episodeCount=2;
 const multi=await service.invoke('planWorkflow',{id:draft.id});
 assert(!multi.stages.some(stage=>stage.key==='speech'));
 assert.match(multi.stages.find(stage=>stage.key==='storyReview').reason,/逐集选择对应的旁白/);
});
test('自动短剧路由在文案未确认时启动前拒绝，不进入拆集流程',async t=>{
 const service=fixture(t),d=service.store.draft();
 Object.assign(d,{finalText:'场景一：车间\n小林：开始工作。',confirmed:false});service.store.save();
 const calls=[];service.stories.splitEpisodes=async()=>{calls.push('episodes');};
 await assert.rejects(service.invoke('startWorkflow',{id:d.id,mode:'background'}),/确认最终文案/);
 assert.deepEqual(calls,[]);
 assert.equal(service.store.data.workflowJobs,undefined);
});
test('商品自动准备需要旁白时，先生成配音再进入商品分镜准备',async t=>{
 const service=fixture(t),d=service.store.draft(),image=asset(service,'product-reference.jpg','image');
 Object.assign(d,{finalText:'展示商品细节并介绍使用方式。',confirmed:true,product:{narration:true,scriptRunId:'script-1',title:'测试商品',shots:[{imageId:image.id}]}});
 d.video.routing={policy:'auto'};service.store.data.settings.provider.ttsProtocol='windows';service.store.save();
 const plan=await service.invoke('planWorkflow',{id:d.id});
 assert.deepEqual(plan.issues,[]);
 assert.deepEqual(plan.stages.map(stage=>stage.key),['speech','prepareProduct','storyReview']);
 assert.equal(plan.stages[0].action,'generate');
 assert.equal(plan.stages[1].action,'prepare-product');
 const review=plan.stages.find(stage=>stage.key==='storyReview');
 assert.match(review.reason,/第四步商品宣传/);
});
test('商品自动准备在未开启旁白时给出启动前说明',async t=>{
 const service=fixture(t),d=service.store.draft(),image=asset(service,'product-reference.jpg','image');
 Object.assign(d,{finalText:'展示商品细节。',confirmed:true,product:{narration:false,scriptRunId:'script-1',title:'测试商品',shots:[{imageId:image.id}]}});
 d.video.routing={policy:'auto'};service.store.save();
 const plan=await service.invoke('planWorkflow',{id:d.id});
 assert.match(plan.issues.join('；'),/需要启用旁白/);
 assert.equal(plan.stages.some(stage=>stage.key==='prepareProduct'),true);
});
test('商品自动准备使用 VoiceStudio 自有配置，普通语音服务字段不会拦截',async t=>{
 const service=fixture(t),d=service.store.draft(),image=asset(service,'product-reference.jpg','image');
 Object.assign(d,{finalText:'展示商品细节。',confirmed:true,product:{narration:true,scriptRunId:'script-1',title:'测试商品',shots:[{imageId:image.id}]}});
 const provider=service.store.data.settings.provider;
 Object.assign(provider,{ttsProtocol:'voicestudio-local',baseUrl:'',ttsBaseUrl:'',ttsModel:'',ttsFastModel:'',voice:'',voiceStudioBaseUrl:'http://127.0.0.1:3900/v1',voiceStudioModel:'omnivoice',voiceStudioVoice:'voice-c'});
 service.store.save();
 const plan=await service.invoke('planWorkflow',{id:d.id});
 assert.deepEqual(plan.issues,[]);
 assert.equal(plan.stages[0].action,'generate');
 provider.voiceStudioModel='';
 assert.match((await service.invoke('planWorkflow',{id:d.id})).issues.join('；'),/VoiceStudio.*模型/);
});
test('兼容语音服务在自动流程启动前拒绝只有本地样本的音色',async t=>{
 const service=fixture(t),d=service.store.draft(),image=asset(service,'product-reference.jpg','image');
 Object.assign(d,{finalText:'展示商品细节。',confirmed:true,product:{narration:true,scriptRunId:'script-1',title:'测试商品',shots:[{imageId:image.id}]}});
 const provider=service.store.data.settings.provider;
 Object.assign(provider,{ttsProtocol:'compatible',ttsBaseUrl:'https://tts.example',ttsModel:'speech-test',voice:'default-voice'});
 const voice={id:'local-sample',sampleId:'existing-sample'};
 service.store.data.voices.push(voice);
 d.voice.profile=voice.id;
 service.store.save();
 await assert.rejects(service.invoke('startWorkflow',{id:d.id,mode:'auto'}),/没有可用的服务音色 ID/);
 assert.equal(service.store.data.workflowJobs,undefined);
 voice.remoteId='registered-voice';
 assert.deepEqual((await service.invoke('planWorkflow',{id:d.id})).issues,[]);
});
test('审核暂停时未交接成片会被拒绝，选用当前集后可继续后续剪辑',async t=>{
 const service=fixture(t),d=ready(service),source=service.store.asset(d.edit.sourceId);
 d.video.mode='story';d.story={activeEpisodeId:'episode-a',episodes:[{id:'episode-a',text:d.finalText,shots:[],resultId:'',resultInputHash:'',resultNarrationAssetId:''}]};
 service.store.data.workflowJobs=[{id:'review-job',draftId:d.id,mode:'background',status:'awaiting_story_review',stages:[]}];service.store.save();
 await assert.rejects(service.invoke('startWorkflow',{id:d.id,mode:'background'}),/请先在第四步确认分镜并选用当前集成片/);
 d.story.episodes[0].resultId=source.id;d.edit.sourceId=source.id;d.edit.resultId=source.id;d.video.assetId=source.id;service.store.save();
 await service.invoke('startWorkflow',{id:d.id,mode:'background'});
 await until(()=>['awaiting_publish','failed'].includes(service.store.data.workflowJobs[0].status));
 assert.equal(service.store.data.workflowJobs[0].status,'awaiting_publish',service.store.data.workflowJobs[0].error);
 assert.equal(service.store.data.workflowJobs[0].stages.find(stage=>stage.key==='avatar').name,'分镜成片');
 assert.equal(service.store.data.workflowJobs[0].id!=='review-job',true);
 assert.equal(service.store.data.workflowJobs[1].status,'awaiting_story_review');
});
test('有明确手选视频时跳过配音和数字人，准备完成只到待发布，不增加发布成功记录',async t=>{const service=fixture(t),d=ready(service);d.edit.resultId=d.edit.sourceId;service.store.save();const job=await service.invoke('startWorkflow',{id:d.id,mode:'background'});await until(()=>service.store.data.workflowJobs[0].status==='awaiting_publish');const current=service.store.data.workflowJobs[0];assert.equal(current.stages.find(s=>s.key==='speech').status,'skipped');assert.equal(current.stages.find(s=>s.key==='avatar').status,'reused');assert.equal(current.stages.find(s=>s.key==='publish').status,'waiting');assert.deepEqual(job.input.finalText,'实际输入文案');assert.equal(service.store.data.publishRecords.length,0);const summary=summarizeTasks(service.store.data)[0];assert.equal(summary.mode,'background');assert.equal(summary.stages[6].available,false);assert.notEqual(summary.status,'succeeded');assert.match(summary.statusLabel,/待发布/);});
test('活动任务拒绝重复启动和生产输入改写，允许切页；停止真正传到本地阶段',async t=>{const service=fixture(t),d=ready(service);let signal;service.media.render=(_,ctx)=>new Promise((resolve,reject)=>{signal=ctx.signal;ctx.signal.addEventListener('abort',()=>reject(new Error('已取消本地渲染')));});const job=await service.invoke('startWorkflow',{id:d.id,mode:'auto'});await until(()=>!!signal);await assert.rejects(service.invoke('startWorkflow',{id:d.id,mode:'auto'}),/不能重复/);const next=structuredClone(service.store.draft(d.id));next.finalText='运行中改稿';await assert.rejects(service.invoke('saveDraft',next),/先停止/);next.finalText=d.finalText;next.step=6;await service.invoke('saveDraft',next);assert.equal(service.store.draft(d.id).step,6);await assert.rejects(service.invoke('render',{id:d.id}),/先停止/);await assert.rejects(service.invoke('saveSettings',{outputDir:'',provider:{}}),/自动流程/);await service.invoke('stopWorkflow',{jobId:job.id});await until(()=>service.store.data.workflowJobs[0].status==='cancelled');assert.equal(signal.aborted,true);assert.equal(service.store.draft(d.id).edit.resultId,'');assert.equal(service.store.data.runs[0].status,'cancelled');});
test('后台队列按提交顺序串行，取消排队项不启动后端；完成阶段不切换当前任务',async t=>{const service=fixture(t),first=ready(service),second=await service.invoke('newDraft');Object.assign(second,structuredClone(first),{id:second.id,title:'第二任务',createdAt:second.createdAt});service.store.data.drafts[0]=second;service.store.save();let release,started=0;service.media.render=async()=>{started++;await new Promise(r=>release=r);return service.store.asset(first.edit.sourceId);};const a=await service.invoke('startWorkflow',{id:first.id,mode:'background'});await until(()=>started===1);const b=await service.invoke('startWorkflow',{id:second.id,mode:'background'});assert.equal(service.store.data.workflowJobs.find(j=>j.id===b.id).status,'queued');await service.invoke('stopWorkflow',{jobId:b.id});release();await until(()=>service.store.data.workflowJobs.find(j=>j.id===a.id).status==='awaiting_publish');assert.equal(started,1);assert.equal(service.store.data.workflowJobs.find(j=>j.id===b.id).status,'cancelled');assert.equal(service.store.data.currentId,second.id);assert.equal(service.store.data.workflowJobs.find(j=>j.id===a.id).input.edit.resultId,'');});
test('远程已有任务ID时取消保留unknown且禁止重交',async t=>{const service=fixture(t),d=ready(service),voice=asset(service,'voice.wav','audio');d.edit.sourceId='';d.voice.audioId=voice.id;d.video.routing={...(d.video.routing||{}),policy:'manual',mode:'single'};const avatar=asset(service,'avatar.mp4','video');service.store.data.avatars.push({id:'avatar',assetId:avatar.id});d.video.avatarId='avatar';service.store.data.settings.provider.avatarUrl='http://127.0.0.1:1/unused-contract-endpoint';service.store.save();let waiting=false;service.providers.avatar=(_,ctx)=>new Promise((resolve,reject)=>{ctx.remote('remote-contract-id');waiting=true;ctx.signal.addEventListener('abort',()=>reject(new Error('停止查询')));});const job=await service.invoke('startWorkflow',{id:d.id,mode:'background'});await until(()=>waiting);await service.invoke('stopWorkflow',{jobId:job.id});await until(()=>service.store.data.workflowJobs[0].status==='unknown');assert.equal(service.store.data.workflowJobs[0].remoteId,'remote-contract-id');await assert.rejects(service.invoke('startWorkflow',{id:d.id,mode:'background'}),/待确认/);await assert.rejects(service.invoke('deleteDraft',{id:d.id}),/待确认/);});

test('后台视频生成期间形象文件变化，结果留历史且不进入剪辑',async t=>{
 const service=fixture(t),d=ready(service),voice=asset(service,'voice.wav','audio'),avatar=asset(service,'avatar.mp4','video'),output=asset(service,'output.mp4','video');d.edit.sourceId='';d.voice.audioId=voice.id;d.video.routing={...(d.video.routing||{}),policy:'manual',mode:'single'};d.video.avatarId='avatar';service.store.data.avatars.push({id:'avatar',assetId:avatar.id});service.store.data.settings.provider.avatarUrl='http://127.0.0.1:1/fixture';let finish,rendered=0;service.providers.avatar=async()=>new Promise(r=>finish=r);service.pipMatching.render=async()=>{rendered++;return output;};service.store.save();await service.invoke('startWorkflow',{id:d.id,mode:'background'});await until(()=>!!finish);fs.appendFileSync(avatar.path,'资源已变');finish(output);await until(()=>service.store.data.workflowJobs[0].status==='failed');assert.equal(service.store.draft(d.id).video.assetId,'');assert.equal(rendered,0);const run=service.store.data.runs.find(r=>r.type==='avatar');assert.equal(run.output.stale,true);assert.equal(run.parameters.input.video.assetId,avatar.id);assert.match(service.store.data.workflowJobs[0].error,/未进入后续剪辑/);
});
test('重启将运行/排队流程标中断，带远程执行的流程保留待确认且不自动重跑',t=>{const service=fixture(t),d=ready(service);service.store.data.workflowJobs=[{id:'local',draftId:d.id,status:'queued',stages:[]},{id:'remote',draftId:d.id,status:'running',stages:[{status:'running'}]}];service.store.data.runs=[{id:'run',draftId:d.id,status:'running',remoteId:'actual-id',parameters:{workflowJobId:'remote'}}];service.store.save();const reopened=new Store(service.store.root);assert.equal(reopened.data.workflowJobs[0].status,'interrupted');assert.equal(reopened.data.workflowJobs[1].status,'unknown');assert.equal(reopened.data.runs[0].status,'unknown');assert.equal(reopened.data.workflowJobs[1].stages[0].status,'unknown');});
test('失败保留真实阶段结果，重试建立新快照并复用当前有效产物',async t=>{const service=fixture(t),d=ready(service);let count=0;service.media.render=async()=>{count++;if(count===1)throw new Error('已确认的媒体错误');return service.store.asset(d.edit.sourceId);};const first=await service.invoke('startWorkflow',{id:d.id,mode:'auto'});await until(()=>service.store.data.workflowJobs[0].status==='failed');assert.equal(service.store.data.runs[0].status,'failed');const second=await service.invoke('startWorkflow',{id:d.id,mode:'auto'});await until(()=>service.store.data.workflowJobs[0].status==='awaiting_publish');assert.notEqual(first.id,second.id);assert.equal(service.store.data.workflowJobs.length,2);assert.equal(service.store.data.workflowJobs[1].status,'failed');assert.equal(service.store.data.runs.length,2);assert.equal(service.store.draft().edit.resultId,d.edit.sourceId);});

test('复用封面必须仍是图片类型，素材类型变化时保留失败而不进入待发布',async t=>{
 const service=fixture(t),d=ready(service);d.edit.resultId=d.edit.sourceId;service.store.save();
 const originalProbe=service.media.probe;service.media.probe=async file=>{if(file===service.store.asset(d.edit.sourceId).path)service.store.asset(d.cover.assetId).type='video';return originalProbe(file);};
 await service.invoke('startWorkflow',{id:d.id,mode:'background'});await until(()=>service.store.data.workflowJobs[0].status==='failed');
 const job=service.store.data.workflowJobs[0];assert.equal(job.stages.find(s=>s.key==='cover').status,'failed');assert.match(job.error,/封面图片不能实际解码/);assert.equal(service.store.data.publishRecords.length,0);
});

test('后台封面签名拒绝后必须失败，不能无签名重新保存',async t=>{
 const service=fixture(t),d=ready(service);d.edit.resultId=d.edit.sourceId;d.cover.assetId='';const background=asset(service,'background.jpg','image');d.cover.backgroundId=background.id;service.renderCover=async()=> '契约测试数据';let saves=0;
 service.handlers.saveCover=async input=>{saves++;assert.equal(typeof input.signature,'string');throw new Error('封面输入已变化，拒绝过期图片');};service.store.save();
 await service.invoke('startWorkflow',{id:d.id,mode:'background'});await until(()=>service.store.data.workflowJobs[0].status==='failed');
 assert.equal(saves,1);assert.match(service.store.data.workflowJobs[0].error,/拒绝过期图片/);assert.equal(service.store.draft().cover.assetId,'');assert.equal(service.store.data.publishRecords.length,0);
});

for(const [mode,maxChars] of [['template',6],['custom',8]])test('自动'+mode+'字幕按实际词边界断句后进入剪辑',async t=>{
 const service=fixture(t),d=ready(service),text='夜晚出来沿着熟悉的小路慢慢散步聊天';
 Object.assign(d.edit,{subtitlesEnabled:true,subtitleMode:mode,subtitleTemplate:'simple_blue_white',subtitleMaxChars:8,captions:[]});
 Object.assign(service.store.data.settings.provider,{baseUrl:'http://127.0.0.1:1/contract-only',asrModel:'contract-only'});
 service.media.probe=async()=>({streams:[{codec_type:'video'},{codec_type:'audio'}],format:{duration:10}});
 const words=Array.from(text,(word,index)=>({word,start:index*.2,end:(index+1)*.2}));
 service.providers.transcribe=async()=>({text,segments:[{start:0,end:words.at(-1).end,text,words}]});
 let rendered;
 service.media.render=async draft=>{rendered=structuredClone(draft.edit.captions);return service.store.asset(draft.edit.sourceId);};
 service.store.save();await service.invoke('startWorkflow',{id:d.id,mode:'background'});
 await until(()=>['awaiting_publish','failed'].includes(service.store.data.workflowJobs[0].status));
 assert.equal(service.store.data.workflowJobs[0].status,'awaiting_publish',service.store.data.workflowJobs[0].error);
 assert(rendered.length>1,'不能把识别器整段原样送入短句字幕模板');
 assert.equal(rendered.map(row=>row.text).join(''),text);
 const recognitionRun=service.store.data.runs.find(run=>run.type==='transcribe');
 assert.deepEqual(recognitionRun.output.rawRecognition.segments,[{start:0,end:words.at(-1).end,text,words}],'后台断句后仍需保留识别器原始词级凭据');
 assert(rendered.every(row=>Array.from(row.text).length<=maxChars));
 let count=0;for(const row of rendered){assert.equal(row.start,words[count].start);count+=Array.from(row.text).length;assert.equal(row.end,words[count-1].end);}
});
