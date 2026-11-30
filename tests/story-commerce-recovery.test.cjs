const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {Store}=require('../server/store.cjs');
const {Runtime}=require('../server/runtime.cjs');
const {Media,runProcess}=require('../server/media.cjs');
const {StoryStudio}=require('../server/story-studio.cjs');
const {createStory,validateStory,assetInput,shotInput,hash}=require('../server/story-contract.cjs');

const sha=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
// 只建隔离Store，图片及商品准入真实使用FFmpeg；模型/生成器全部禁止调用，旧视频为明确的状态夹具。
async function fixture(t,{bound=true}={}){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'story-commerce-recovery-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const store=new Store(root),media=new Media(store),d=store.draft(),id=d.id;
 d.confirmed=true;d.sourceText=d.finalText='小林拿起逗猫棒。';d.video.mode='story';d.video.routing={policy:'manual',mode:'story'};
 const file=path.join(root,'real-source.png');
 await runProcess(media.binaries().ffmpeg,['-v','error','-f','lavfi','-i','color=c=skyblue:s=128x128','-frames:v','1','-threads','1','-update','1',file]);
 const image=store.addAsset(file);d.product={title:'羽毛逗猫棒',description:'用户提供资料',brand:'',sku:'',price:'',currency:'',specifications:[],url:'',sourceRunId:'',assetIds:[image.id],selectedIndices:[],imageRoles:{[image.id]:'product'}};
 const story=createStory(d);story.episodeDuration=5;story.episodesSourceHash=hash([story.sourceText,1,5]);
 const source={id:'product-prop',kind:'prop',name:'商品原图道具',description:'已核对的本体',prompt:'浅蓝杆和彩色羽毛',selectedImageId:image.id,images:[]};
 source.images=[{id:image.id,status:'ready',imported:true,inputHash:hash(assetInput(story,source)),createdAt:'2026-11-30T00:00:00.000Z',revision:0,prompt:'用户导入',modelEvidence:{origin:'原导入记录'}}];
 story.assets=[source,{id:'character',kind:'character',name:'小林',description:'青年角色',prompt:'一名青年',images:[],selectedImageId:''}];
 story.episodes=[{id:'episode',title:'第一集',text:story.sourceText,shots:[{id:'shot',text:story.sourceText,visual:'人物和单根逗猫棒',action:'举起',camera:'中景固定',sound:'自然环境声',duration:5,imagePrompt:'人物和商品',videoPrompt:'人物举起逗猫棒',assetIds:['product-prop','character'],images:[],videos:[],selectedImageId:'',selectedVideoId:''}],resultId:'',resultInputHash:'',results:[]}];
 d.story=validateStory(story);store.save();let forbiddenCalls=0;
 const forbidden=()=>{forbiddenCalls++;throw Error('恢复测试不得调用模型或生成器');};
 const studio=new StoryStudio({store,media,runtime:new Runtime(store),providers:{text:forbidden},generator:{image:forbidden,video:forbidden,compose:forbidden,recover:forbidden}});
 const request={id,sourceChoice:{kind:'local-import',note:'隔离真实本地商品图'},productAssetId:source.id,imageIds:[image.id],factRefs:['title']};
 const f={root,store,media,studio,id,image,file,request,get draft(){return store.draft(id);},get forbiddenCalls(){return forbiddenCalls;}};
 if(bound)await bind(f);return f;
}
async function bind(f){const preview=await f.studio.previewProductBinding(f.request);return f.studio.confirmProductBinding({...f.request,revision:preview.revision,expectedReviewHash:preview.reviewHash,reviewNote:'仅核对隔离来源'});}
function clearRequest(f,extra={}){return {id:f.id,revision:f.draft.story.revision,expectedBindingHash:f.draft.story.commerceBinding?.bindingHash,reason:'来源设定已调整，明确解除后重新核对',...extra};}
function snapshotFiles(f){return f.store.data.assets.map(a=>({id:a.id,path:a.path,sha256:sha(a.path)}));}
function addOldOutputs(f,{active=true,shots=true}={}){
 const file=path.join(f.root,'old-result.mp4');fs.writeFileSync(file,'明确的历史视频状态夹具，不是生成成功证明');
 const result=f.store.addAsset(file,{duration:5,storyGeneration:{commerceBinding:structuredClone(f.draft.story.commerceBinding),qualityAccepted:false}}),story=f.draft.story,e=story.episodes[0],shot=e.shots[0];
 story.assets[1].images=[{id:f.image.id,status:'ready',inputHash:hash(assetInput(story,story.assets[1])),createdAt:'2026-11-30T00:00:00.000Z'}];story.assets[1].selectedImageId=f.image.id;
 shot.images=[{id:f.image.id,status:'ready',inputHash:hash(shotInput(story,shot)),createdAt:'2026-11-30T00:00:00.000Z'}];shot.selectedImageId=f.image.id;
 shot.videos=[{id:result.id,status:'ready',inputHash:f.studio.videoHash(story,shot,f.id,''),createdAt:'2026-11-30T00:00:00.000Z',remoteId:'original-remote'}];shot.selectedVideoId=result.id;
 e.results=[{id:result.id,inputHash:'old-compose',status:'ready',remoteId:'original-remote'}];e.resultId=result.id;e.resultInputHash='old-compose';e.resultNarrationAssetId='';story.activeEpisodeId=active?e.id:'';
 if(!shots)e.shots=[];
 f.draft.video.assetId=result.id;f.draft.edit.sourceId=result.id;f.draft.edit.resultId=result.id;f.draft.cover.assetId='old-cover';f.draft.cover.videoId=result.id;f.draft.publish.videoId=result.id;f.draft.publish.coverId='old-cover';f.draft.publish.recordId='old-publish';
 f.store.data.runs.push({id:'historic-run',draftId:f.id,type:'story-video',status:'succeeded',parameters:{input:{commerceBinding:structuredClone(story.commerceBinding),inputHash:'original-input'}},remoteId:'original-remote',remote:{kind:'story-comfy-video-v1',clientId:'original-client',submissionState:'accepted',input:{commerceBinding:structuredClone(story.commerceBinding)}}});
 f.store.save();return result;
}

test('有效合同可显式解除，同次保存完整历史，重开Store可读取',async t=>{
 const f=await fixture(t),before=structuredClone(f.draft),oldBinding=structuredClone(before.story.commerceBinding);let saves=0;const save=f.store.save.bind(f.store);f.store.save=()=>{saves++;save();};
 const result=await f.studio.clearProductBinding(clearRequest(f));assert.equal(saves,1);assert.equal(result.cleared,true);assert.equal(result.story.revision,before.story.revision+1);assert(!Object.hasOwn(result.story,'commerceBinding'));assert.equal(f.studio.assertCommerceCurrent(f.id),null);
 const entry=result.historyEntry;assert.equal(entry.action,'clear');assert.equal(entry.draftId,f.id);assert.equal(entry.previousRevision,before.story.revision);assert.deepEqual(entry.binding,oldBinding);assert.equal(entry.bindingHash,oldBinding.bindingHash);assert.equal(new Date(entry.clearedAt).toISOString(),entry.clearedAt);assert.equal(entry.reason,'来源设定已调整，明确解除后重新核对');assert.equal(entry.binding.qualityAccepted,false);
 assert.deepEqual(f.draft.product,before.product);const reopened=new Store(f.root);assert.deepEqual(reopened.draft(f.id).story.commerceBindingHistory,[entry]);assert.equal(f.forbiddenCalls,0);
 result.historyEntry.binding.source.note='客户端改返回对象';assert.notEqual(f.draft.story.commerceBindingHistory[0].binding.source.note,'客户端改返回对象');
});

test('商品字段或原图字节失效仍可解除，不依赖ready和当前性门禁',async t=>{
 for(const change of ['product','bytes']){
  const f=await fixture(t);if(change==='product')f.draft.product.title+='变化';else fs.writeFileSync(f.image.path,'同路径源图已变化');
  assert.throws(()=>f.studio.assertCommerceCurrent(f.id),/变化/);const product=structuredClone(f.draft.product),files=snapshotFiles(f);
  f.studio.ready=()=>{throw Error('不得调用ready');};f.studio.assertCommerceCurrent=()=>{throw Error('不得调用当前性');};
  const result=await f.studio.clearProductBinding(clearRequest(f));assert.equal(result.cleared,true);assert.deepEqual(f.draft.product,product);assert.deepEqual(snapshotFiles(f),files);assert.equal(f.forbiddenCalls,0);
 }
});

test('错误revision和错误合同hash均CAS拒绝，不改历史或落盘',async t=>{
 const f=await fixture(t),before=structuredClone(f.store.data);let saves=0;f.store.save=()=>{saves++;};
 await assert.rejects(f.studio.clearProductBinding(clearRequest(f,{revision:f.draft.story.revision-1})),/版本已变化/);
 await assert.rejects(f.studio.clearProductBinding(clearRequest(f,{expectedBindingHash:'0'.repeat(64)})),/绑定已变化/);assert.equal(saves,0);assert.deepEqual(f.store.data,before);
});

test('解除参数缺失、空原因、过长原因及非整数版本均拒绝',async t=>{
 const f=await fixture(t),before=structuredClone(f.store.data);
 for(const patch of [{id:''},{id:undefined},{revision:1.5},{revision:-1},{expectedBindingHash:'bad'},{reason:''},{reason:'  '},{reason:'字'.repeat(2001)},{reason:{}}])await assert.rejects(f.studio.clearProductBinding(clearRequest(f,patch)),/需提供/);
 assert.deepEqual(f.store.data,before);
});

test('无合同不能解除，已解除请求重放不能重复记历史',async t=>{
 const f=await fixture(t,{bound:false});await assert.rejects(f.studio.clearProductBinding({id:f.id,revision:0,expectedBindingHash:'0'.repeat(64),reason:'没有合同'}),/没有可解除/);
 await bind(f);const request=clearRequest(f);await f.studio.clearProductBinding(request);await assert.rejects(f.studio.clearProductBinding(request),/版本已变化/);
 await assert.rejects(f.studio.clearProductBinding({...request,revision:f.draft.story.revision}),/没有可解除/);assert.equal(f.draft.story.commerceBindingHistory.length,1);
});

test('同稿running、queued、stopping、unknown任务均拒绝解除',async t=>{
 const f=await fixture(t);
 for(const status of ['running','queued','stopping','unknown']){f.store.data.runs=[{id:'pending',draftId:f.id,type:'story-image',status}];const before=structuredClone(f.store.data);await assert.rejects(f.studio.clearProductBinding(clearRequest(f)),/执行中|结果待确认/);assert.deepEqual(f.store.data,before);}
});

test('同稿活动或unknown自动流程拒绝，内部workflow身份也不能解除',async t=>{
 const f=await fixture(t);f.studio.workflowJobId='workflow';
 for(const status of ['running','queued','stopping','unknown']){f.store.data.workflowJobs=[{id:'workflow',draftId:f.id,status}];const before=structuredClone(f.store.data);await assert.rejects(f.studio.clearProductBinding(clearRequest(f)),/自动流程|执行中|结果待确认/);assert.deepEqual(f.store.data,before);}
});

test('商品绑定互斥锁与其他创作锁均拒绝，拒绝不释放他人持有的锁',async t=>{
 const f=await fixture(t);
 for(const key of [f.id+':commerce-binding',f.id+':image:preparing']){f.studio.locks.add(key);await assert.rejects(f.studio.clearProductBinding(clearRequest(f)),/正在执行|尚未结束/);assert(f.studio.locks.has(key));f.studio.locks.delete(key);}
 assert.equal(f.draft.story.commerceBindingHistory,undefined);
});

test('其他草稿unknown不误挡目标稿的显式解除',async t=>{
 const f=await fixture(t);f.store.data.runs.push({id:'foreign',draftId:'other',status:'unknown',type:'story-image'});f.store.data.workflowJobs=[{id:'foreign-job',draftId:'other',status:'unknown'}];assert.equal((await f.studio.clearProductBinding(clearRequest(f))).cleared,true);
});

test('完整历史和原始素材运行凭据保留，派生选用及交接全部失效',async t=>{
 const f=await fixture(t),material=addOldOutputs(f),before=structuredClone(f.store.data),files=snapshotFiles(f),source=structuredClone(f.draft.story.assets[0]);
 const result=await f.studio.clearProductBinding(clearRequest(f)),s=result.story,shot=s.episodes[0].shots[0];
 assert.deepEqual(f.store.data.assets,before.assets);assert.deepEqual(f.store.data.runs,before.runs);assert.deepEqual(snapshotFiles(f),files);assert.deepEqual(f.draft.product,before.drafts[0].product);assert.deepEqual(s.assets[0],source);
 assert.equal(s.assets[1].selectedImageId,'');assert.equal(s.assets[1].images[0].status,'stale');assert.equal(shot.selectedImageId,'');assert.equal(shot.selectedVideoId,'');assert.equal(shot.images[0].status,'stale');assert.equal(shot.videos[0].status,'stale');assert.equal(shot.videos[0].remoteId,'original-remote');assert.equal(shot.videos[0].inputHash,before.drafts[0].story.episodes[0].shots[0].videos[0].inputHash);
 assert.equal(s.episodes[0].results[0].id,material.id);assert.equal(s.episodes[0].results[0].status,'stale');assert.equal(s.episodes[0].resultId,'');assert.equal(s.episodes[0].resultInputHash,'');assert.equal(s.activeEpisodeId,'');
 for(const [object,keys]of [[f.draft.video,['assetId']],[f.draft.edit,['sourceId','resultId']],[f.draft.cover,['assetId','videoId']],[f.draft.publish,['videoId','coverId','recordId']]])for(const key of keys)assert.equal(object[key],'');
 assert.equal(result.historyEntry.selection.videoAssetId,material.id);assert.equal(result.historyEntry.selection.editResultId,material.id);assert.equal(f.forbiddenCalls,0);
});

test('没有activeEpisodeId且分集空镜头时，旧结果与下游也不能沿用',async t=>{
 const f=await fixture(t);addOldOutputs(f,{active:false,shots:false});const result=await f.studio.clearProductBinding(clearRequest(f));assert.equal(result.story.episodes[0].resultId,'');assert.equal(result.story.episodes[0].results[0].status,'stale');assert.equal(f.draft.video.assetId,'');assert.equal(f.draft.edit.sourceId,'');assert.equal(f.draft.publish.videoId,'');
});

test('save写盘失败完整回滚合同、历史、交接和字幕，旧文件不变',async t=>{
 const f=await fixture(t);addOldOutputs(f);f.draft.edit.captions=[{start:0,end:1,text:'旧字幕'}];f.store.save();const before=structuredClone(f.store.data),disk=fs.readFileSync(f.store.file,'utf8'),files=snapshotFiles(f);let saves=0;
 f.store.save=()=>{saves++;assert.equal(f.draft.story.commerceBinding,undefined);assert.equal(f.draft.story.commerceBindingHistory.length,1);assert.equal(f.draft.edit.sourceId,'');throw Error('隔离磁盘写入失败');};
 await assert.rejects(f.studio.clearProductBinding(clearRequest(f)),/磁盘写入失败/);assert.equal(saves,1);assert.deepEqual(f.store.data,before);assert.equal(fs.readFileSync(f.store.file,'utf8'),disk);assert.deepEqual(snapshotFiles(f),files);assert.equal(f.studio.locks.size,0);
});

test('已有解除历史后再次保存失败仍保留完整旧历史',async t=>{
 const f=await fixture(t);await f.studio.clearProductBinding(clearRequest(f));await bind(f);const before=structuredClone(f.draft);f.store.save=()=>{assert.equal(f.draft.story.commerceBindingHistory.length,2);throw Error('第二次写入失败');};
 await assert.rejects(f.studio.clearProductBinding(clearRequest(f)),/第二次写入失败/);assert.deepEqual(f.draft,before);
});

test('普通saveStory拒绝删除合同及注入替换删除解除历史',async t=>{
 const f=await fixture(t);const s=structuredClone(f.draft.story);delete s.commerceBinding;await assert.rejects(f.studio.save({id:f.id,story:s,revision:s.revision}),/服务端维护/);
 const injected=structuredClone(f.draft.story);injected.commerceBindingHistory=[];await assert.rejects(f.studio.save({id:f.id,story:injected,revision:injected.revision}),/历史由服务端维护/);
 await f.studio.clearProductBinding(clearRequest(f));const before=structuredClone(f.draft.story);
 for(const mutate of [s=>delete s.commerceBindingHistory,s=>s.commerceBindingHistory=[],s=>s.commerceBindingHistory[0].reason='伪造',s=>s.commerceBindingHistory[0].binding.source.note='伪造来源']){const next=structuredClone(before);mutate(next);await assert.rejects(f.studio.save({id:f.id,story:next,revision:next.revision}),/历史由服务端维护/);assert.deepEqual(f.draft.story,before);}
});

test('普通saveDraft保护story解除历史，合法saveStory保留历史而不新造合同',async t=>{
 const f=await fixture(t);await f.studio.clearProductBinding(clearRequest(f));const history=structuredClone(f.draft.story.commerceBindingHistory),payload=structuredClone(f.draft);payload.story.commerceBindingHistory=[];f.store.updateDraft(payload);assert.deepEqual(f.draft.story.commerceBindingHistory,history);
 const next=structuredClone(f.draft.story);next.episodes[0].title='合法修改标题';const saved=await f.studio.save({id:f.id,story:next,revision:next.revision});assert.deepEqual(saved.story.commerceBindingHistory,history);assert.equal(saved.story.commerceBinding,undefined);
});

test('全局设定变更后旧stale原ID不能复活，明确重新导入新ID后可核对恢复',async t=>{
 const f=await fixture(t),oldHash=f.draft.story.commerceBinding.bindingHash;let next=structuredClone(f.draft.story);next.style='修改后的自然光风格';await f.studio.save({id:f.id,story:next,revision:next.revision});
 assert.equal(f.draft.story.assets[0].selectedImageId,'');assert.equal(f.draft.story.assets[0].images[0].status,'stale');const originalCandidate=structuredClone(f.draft.story.assets[0].images[0]);
 await f.studio.clearProductBinding(clearRequest(f));assert.equal(f.draft.story.assets[0].selectedImageId,'');await assert.rejects(f.studio.selectImage({id:f.id,assetId:'product-prop',imageId:f.image.id}),/候选图片已过期/);assert.deepEqual(f.draft.story.assets[0].images[0],originalCandidate);
 // 模拟现有正式导入器的Store.addAsset复制行为，只在本测试隔离Store中重新导入同一真实字节。
 const imported=f.store.addAsset(f.image.path,{origin:'explicit-reimport'});assert.notEqual(imported.id,f.image.id);assert.equal(sha(imported.path),sha(f.image.path));
 const draft=structuredClone(f.draft);draft.product.assetIds=[imported.id];draft.product.imageRoles={[imported.id]:'product'};f.store.updateDraft(draft);
 await f.studio.selectImage({id:f.id,assetId:'product-prop',imageId:imported.id});assert.deepEqual(f.draft.story.assets[0].images[0],originalCandidate);assert.equal(f.draft.story.assets[0].images.at(-1).imported,true);assert.equal(f.draft.story.assets[0].images.at(-1).status,'ready');
 f.request.imageIds=[imported.id];const rebound=await bind(f);assert.notEqual(rebound.binding.bindingHash,oldHash);assert.equal(rebound.story.assets[0].selectedImageId,imported.id);assert.equal(f.studio.assertCommerceCurrent(f.id).bindingHash,rebound.binding.bindingHash);assert.equal(rebound.story.commerceBindingHistory[0].bindingHash,oldHash);assert.equal(f.forbiddenCalls,0);
});

test('两次显式解除追加独立历史，不覆盖旧合同且不自动重绑',async t=>{
 const f=await fixture(t),first=await f.studio.clearProductBinding(clearRequest(f,{reason:'第一次明确解除'}));assert.equal(f.draft.story.commerceBinding,undefined);const rebound=await bind(f),second=await f.studio.clearProductBinding(clearRequest(f,{reason:'第二次明确解除'}));
 assert.deepEqual(second.story.commerceBindingHistory[0],first.historyEntry);assert.equal(second.story.commerceBindingHistory[1].bindingHash,rebound.binding.bindingHash);assert.notEqual(second.historyEntry.id,first.historyEntry.id);assert.equal(second.story.commerceBinding,undefined);assert.equal(second.story.commerceBindingHistory.length,2);assert.equal(f.forbiddenCalls,0);
});

test('解除后旧视频候选不可选择，旧成片不能交接或被当作当前',async t=>{
 const f=await fixture(t),material=addOldOutputs(f);await f.studio.clearProductBinding(clearRequest(f));
 await assert.rejects(f.studio.selectVideo({id:f.id,episodeId:'episode',shotId:'shot',videoId:material.id}),/候选视频不存在或已过期/);await assert.rejects(f.studio.useEpisode({id:f.id,episodeId:'episode'}),/未确认|过期|还没有匹配/);assert.equal(f.draft.edit.sourceId,'');assert.equal(f.draft.video.assetId,'');assert.equal(f.forbiddenCalls,0);
});
