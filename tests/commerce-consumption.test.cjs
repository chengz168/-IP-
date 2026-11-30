const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto'),vm=require('node:vm');
const {createService}=require('./support/licensed-service.cjs');
const {createStory,assetInput,hash}=require('../server/story-contract.cjs');
const {previewCommerceBinding,buildCommerceBinding}=require('../server/story-commerce.cjs');
const {runProcess}=require('../server/media.cjs');
const {reviewItems,inputOf}=require('../server/production-review.cjs');
const {assertCoverCurrent}=require('../server/cover-source.cjs');
const {Store}=require('../server/store.cjs');

async function fixture(t,{viaIpc=false}={}){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'commerce-consumption-')),exitListeners=new Set(process.listeners('exit'));
 t.after(()=>{
  for(const listener of process.listeners('exit'))if(!exitListeners.has(listener))process.removeListener('exit',listener);
  assert.equal(path.dirname(path.resolve(root)).toLowerCase(),path.resolve(os.tmpdir()).toLowerCase());
  assert(path.basename(root).startsWith('commerce-consumption-'));
  fs.rmSync(root,{recursive:true,force:true});
 });
 const service=createService(root),store=service.store,d=store.draft(),id=d.id;
 const imageFile=path.join(root,'product.png');
 // 商品合同的图片是真实PNG，准入使用实际FFprobe和FFmpeg；不调用图片或视频模型。
 await runProcess(service.media.binaries().ffmpeg,['-v','error','-f','lavfi','-i','color=c=skyblue:s=128x128','-frames:v','1','-threads','1','-update','1',imageFile]);
 const image=store.addAsset(imageFile,{type:'image',origin:'import'});
 const videoFile=path.join(root,'video.mp4');
 fs.writeFileSync(videoFile,'非可播放视频夹具，仅验证存储、字节核对与消费顺序');
 const video=store.addAsset(videoFile,{type:'video'});
 Object.assign(d,{confirmed:true,sourceText:'商品介绍',rewrite:'商品介绍',finalText:'商品介绍'});
 d.product={title:'羽毛逗猫棒',description:'本地资料',url:'',sourceRunId:'',assetIds:[image.id],selectedIndices:[],imageRoles:{[image.id]:'product'},specifications:[]};
 d.story=createStory(d);d.story.sourceMode='custom';
 const prop={id:'product-prop',kind:'prop',name:'羽毛逗猫棒',description:'商品本体',prompt:'保持真实结构',selectedImageId:image.id,images:[]};
 prop.images.push({id:image.id,status:'ready',imported:true,inputHash:hash(assetInput(d.story,prop))});d.story.assets.push(prop);
 const request={id,sourceChoice:{kind:'local-import',note:'隔离测试导入，不声明商家或测量来源'},productAssetId:prop.id,imageIds:[image.id],factRefs:['title']};
 const context={store,media:service.media};
 let binding;
 if(viaIpc){const preview=await service.invoke('previewStoryProductBinding',request),result=await service.invoke('confirmStoryProductBinding',{...request,revision:preview.revision,expectedReviewHash:preview.reviewHash,reviewNote:'隔离测试核对'});binding=result.binding;}
 else {const preview=await previewCommerceBinding(context,request);binding=await buildCommerceBinding(context,{...request,revision:preview.revision,expectedReviewHash:preview.reviewHash,reviewNote:'隔离消费合同夹具'});d.story.commerceBinding=structuredClone(binding);}
 const current=store.draft(id);Object.assign(current.edit,{sourceId:video.id,resultId:'',subtitlesEnabled:false});current.cover.assetId=image.id;current.cover.title='测试封面';
 Object.assign(current.publish,{title:'测试标题',description:'测试描述',tags:['测试']});store.save();
 // 后续输出媒体探测明确使用夹具，不能将测试结果当成可播放成片或真实人工审看。
 const size=(await import('../server/cover-size.mjs')).coverSize(current.cover.scene);
 service.media.probe=async()=>({streams:[{codec_type:'video',width:size.width,height:size.height}],format:{duration:5}});
 const coverPayload=()=>({id,base64:'data:image/png;base64,'+fs.readFileSync(image.path).toString('base64'),expectedCommerceBindingHash:store.draft(id).story?.commerceBinding?.bindingHash||''});
 const newVideo=()=>store.addAsset(video.path,{type:'video'});
 return {root,service,store,id,image,video,binding,request,size,coverPayload,newVideo,draft:()=>store.draft(id)};
}
const checked=()=>Object.fromEntries(reviewItems.map(item=>[item.id,true]));
async function review(f,status='approved'){
 // 质量复核针对已选待交付视频，剪辑输入本身不代表成片已选用。
 f.draft().video.assetId=f.video.id;
 const view=await f.service.invoke('getProductionReview',{id:f.id});
 return f.service.invoke('saveProductionReview',{id:f.id,fingerprint:view.fingerprint,historyVersion:view.historyVersion,status,checked:checked(),notes:status==='approved'?'隔离凭据测试，不代表真人内容验收':'商品来源需要重新核对'});
}
async function until(fn){for(let i=0;i<300;i++){if(fn())return;await new Promise(resolve=>setTimeout(resolve,5));}throw Error('隔离自动流程等待超时');}

test('真实预加载精确转发商品核对动作，不开放未登记动作',async()=>{
 let studio;const calls=[];
 const electron={contextBridge:{exposeInMainWorld:(name,value)=>{assert.equal(name,'studio');studio=value;}},ipcRenderer:{invoke:(...args)=>{calls.push(args);return Promise.resolve({});},send:()=>{}},webUtils:{getPathForFile:()=>''}};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../electron/preload.cjs'),'utf8'),{require:name=>{assert.equal(name,'electron');return electron;}});
 for(const action of ['previewStoryProductBinding','confirmStoryProductBinding']){const payload={id:'test',sourceChoice:{kind:'local-import',note:'原始参数'}};await studio.invoke(action,payload);assert.equal(calls.at(-1)[0],'studio:invoke');assert.equal(calls.at(-1)[1],action);assert.equal(calls.at(-1)[2],payload);}
 const before=calls.length;await assert.rejects(studio.invoke('overwriteStoryProductBinding',{}),/不支持/);assert.equal(calls.length,before);
});

test('服务IPC核对真实PNG并持久化商品绑定，重开Store仍可复核',async t=>{
 const f=await fixture(t,{viaIpc:true});
 assert.equal(f.draft().story.commerceBinding.bindingHash,f.binding.bindingHash);
 const reopened=new Store(f.root);assert.deepEqual(reopened.draft(f.id).story.commerceBinding,f.draft().story.commerceBinding);
 assert.equal(f.service.assertCommerceCurrent(f.id),f.binding.bindingHash);
 assert.equal(f.draft().story.assets[0].selectedImageId,f.image.id);
});

test('旧无绑定作品保留原质量指纹结构和字段顺序',async t=>{
 const f=await fixture(t);delete f.draft().story.commerceBinding;
 const snapshot=f.service.publisher.productionReview.freeze(f.id);
 assert.equal(snapshot.commerce,undefined);
 const expected=crypto.createHash('sha256').update(JSON.stringify({input:inputOf(f.draft()),media:snapshot.media})).digest('hex');
 assert.equal(snapshot.fingerprint,expected);
 const view=await f.service.invoke('getProductionReview',{id:f.id});assert(!view.checks.some(row=>row.id==='commerce'));
});

test('商品源图字节改变使既有批准失效，可保存需修改且不能重新批准或导出',async t=>{
 const f=await fixture(t),approved=await review(f),approval={reviewId:approved.currentReview.id,fingerprint:approved.fingerprint,historyVersion:approved.historyVersion};
 assert(approved.media.find(row=>row.id===f.image.id).roles.includes('商品来源图'));
 fs.appendFileSync(f.image.path,'字节变化');
 const view=await f.service.invoke('getProductionReview',{id:f.id});assert.equal(view.technicalPassed,false);assert.equal(view.status,'stale');assert.equal(view.checks.find(row=>row.id==='commerce').passed,false);
 assert.throws(()=>f.service.publisher.assertQualityCurrent(f.id,approval),/复核已变化或失效/);
 await assert.rejects(review(f),/技术检查/);assert.equal((await review(f,'needs-changes')).status,'needs-changes');
 await assert.rejects(f.service.invoke('exportPackage',{id:f.id}),/人工通过/);assert.equal(f.store.data.publishRecords.length,0);
});

test('缺失商品图片和无效合同只产生失败技术项，仍可记录否决',async t=>{
 const f=await fixture(t);fs.rmSync(f.image.path);let view=await f.service.invoke('getProductionReview',{id:f.id});assert.equal(view.technicalPassed,false);assert.equal((await review(f,'needs-changes')).status,'needs-changes');
 f.draft().story.commerceBinding={invalid:true};view=await f.service.invoke('getProductionReview',{id:f.id});assert.equal(view.checks.find(row=>row.id==='commerce').passed,false);assert.equal((await review(f,'needs-changes')).status,'needs-changes');
});

test('原采集运行失效即使草稿JSON未变也撤销批准',async t=>{
 const f=await fixture(t),d=f.draft();d.product.sourceRunId='collect';d.product.url='https://example.invalid/product';
 const source={id:'collect',draftId:f.id,type:'product-collect',status:'succeeded',output:{stale:false,sourceUrl:d.product.url,product:{...structuredClone(d.product),fetchedAt:'2026-12-01T00:00:00.000Z',images:[]}}};f.store.data.runs.push(source);
 const context={store:f.store,media:new(require('../server/media.cjs').Media)(f.store)},request={...f.request,sourceChoice:{kind:'product-collect'}};
 delete d.story.commerceBinding;
 const preview=await previewCommerceBinding(context,request);d.story.commerceBinding=await buildCommerceBinding(context,{...request,revision:preview.revision,expectedReviewHash:preview.reviewHash,reviewNote:'隔离采集来源'});
 await review(f);const prior=JSON.stringify(d);source.output.stale=true;assert.equal(JSON.stringify(d),prior);
 const view=await f.service.invoke('getProductionReview',{id:f.id});assert.equal(view.status,'stale');assert.equal(view.technicalPassed,false);
});

test('异步探测期间原图变化，不能把旧检查绑定到当前内容',async t=>{
 const f=await fixture(t);f.draft().video.assetId=f.video.id;f.service.media.probe=async()=>{fs.appendFileSync(f.image.path,'探测期间替换');return {streams:[{codec_type:'video'}],format:{duration:5}};};
 await assert.rejects(f.service.invoke('getProductionReview',{id:f.id}),/检查期间/);assert.equal(f.draft().artifacts.productionReviews,undefined);
});

test('手动剪辑开始前来源失效则不调用渲染或创建运行',async t=>{
 const f=await fixture(t);let calls=0;f.service.pipMatching.render=async()=>{calls++;return f.newVideo();};fs.appendFileSync(f.image.path,'替换');
 await assert.rejects(f.service.invoke('render',{id:f.id}),/商品事实、图片或道具来源已变化/);assert.equal(calls,0);assert.equal(f.store.data.runs.length,0);
});

test('手动剪辑返回时来源过期，保留运行与资产且不选用',async t=>{
 const f=await fixture(t);let output;f.service.pipMatching.render=async()=>{output=f.newVideo();fs.appendFileSync(f.image.path,'渲染期间替换');return output;};
 const result=await f.service.invoke('render',{id:f.id});assert.equal(result.stale,true);assert.equal(f.draft().edit.resultId,'');assert(fs.existsSync(f.store.asset(output.id).path));
 const run=f.store.data.runs.find(row=>row.type==='render');assert.equal(run.output.stale,true);assert.equal(run.parameters.commerceBindingHash,f.binding.bindingHash);
});

test('自动生成剪辑调用同一守卫并在来源变化后停止，不交接旧片',async t=>{
 const f=await fixture(t);let calls=0;f.service.pipMatching.render=async()=>{calls++;const output=f.newVideo();fs.appendFileSync(f.image.path,'自动渲染期间替换');return output;};
 const job=await f.service.invoke('startWorkflow',{id:f.id,mode:'background'});await until(()=>f.store.data.workflowJobs.find(row=>row.id===job.id)?.status==='failed');
 assert.equal(calls,1);assert.equal(f.draft().edit.resultId,'');assert.equal(f.store.data.runs.find(row=>row.type==='render').output.stale,true);assert.equal(f.store.data.publishRecords.length,0);
});

test('自动复用点检查真实商品字节，计划与阶段核对均拒绝',async t=>{
 const f=await fixture(t);f.draft().edit.resultId=f.video.id;
 const plan=await f.service.invoke('planWorkflow',{id:f.id});assert.equal(plan.stages.find(row=>row.key==='render').action,'reuse');
 const {workflowInput}=require('../server/workflow-state.cjs'),job={draftId:f.id,expectedInput:workflowInput(f.draft()),settings:JSON.stringify(f.store.data.settings)};
 fs.appendFileSync(f.image.path,'JSON不变，只改文件');assert.equal(workflowInput(f.draft()),job.expectedInput);
 await assert.rejects(f.service.invoke('planWorkflow',{id:f.id}),/商品事实、图片或道具来源已变化/);
 assert.throws(()=>f.service.workflows.check(job,new AbortController().signal),/商品事实、图片或道具来源已变化/);
 assert.throws(()=>f.service.workflows.commit(job,next=>next.cover.title='不可提交'),/商品事实、图片或道具来源已变化/);assert.notEqual(f.draft().cover.title,'不可提交');
});

test('封面绘制前绑定凭据缺失或变更时拒绝，不登记新图',async t=>{
 const f=await fixture(t),payload=f.coverPayload(),before=f.store.data.assets.length;
 delete payload.expectedCommerceBindingHash;await assert.rejects(f.service.invoke('saveCover',payload),/缺少核对凭据/);
 payload.expectedCommerceBindingHash='0'.repeat(64);await assert.rejects(f.service.invoke('saveCover',payload),/商品来源绑定已变化/);
 payload.expectedCommerceBindingHash=f.binding.bindingHash;delete f.draft().story.commerceBinding;
 await assert.rejects(f.service.invoke('saveCover',payload),/商品来源绑定已变化/);assert.equal(f.store.data.assets.length,before);
});

test('封面返回期间来源变化只持久化stale证据，无法选回或复用',async t=>{
 const f=await fixture(t),payload=f.coverPayload(),oldCover=f.draft().cover.assetId;
 f.service.media.probe=async()=>{fs.appendFileSync(f.image.path,'封面探测期间替换');return {streams:[{codec_type:'video',...f.size}],format:{duration:5}};};
 let failure;try{await f.service.handlers.saveCover(payload);}catch(error){failure=error;}
 assert(failure);assert.equal(failure.evidence.stale,true);const stale=failure.evidence.material;assert.equal(stale.stale,true);assert.equal(stale.commerceBindingHash,f.binding.bindingHash);assert(fs.existsSync(stale.path));assert.equal(f.draft().cover.assetId,oldCover);
 const reopened=new Store(f.root);assert.equal(reopened.asset(stale.id).stale,true);assert.equal(reopened.asset(stale.id).coverSha256,crypto.createHash('sha256').update(fs.readFileSync(stale.path)).digest('hex'));
 f.draft().cover.assetId=stale.id;assert.throws(()=>assertCoverCurrent(f.store,f.draft()),/过期结果/);
});

test('过期封面证据写盘失败时回滚数组和复制文件，不留下伪成功',async t=>{
 const f=await fixture(t),payload=f.coverPayload(),before=f.store.data.assets.map(row=>row.id),files=fs.readdirSync(f.store.assetDir).sort(),save=f.store.save;
 f.service.media.probe=async()=>{fs.appendFileSync(f.image.path,'写盘前来源替换');f.store.save=()=>{throw Error('隔离存盘失败');};return {streams:[{codec_type:'video',...f.size}],format:{duration:5}};};
 try{await assert.rejects(f.service.handlers.saveCover(payload),/隔离存盘失败/);}finally{f.store.save=save;}
 assert.deepEqual(f.store.data.assets.map(row=>row.id),before);assert.deepEqual(fs.readdirSync(f.store.assetDir).sort(),files);assert.equal(new Store(f.root).data.assets.length,before.length);
});

test('正常新封面冻结绑定hash，重绑相同资料也不能复用旧封面',async t=>{
 const f=await fixture(t),cover=await f.service.invoke('saveCover',f.coverPayload());assert.equal(cover.commerceBindingHash,f.binding.bindingHash);assert.doesNotThrow(()=>assertCoverCurrent(f.store,f.draft()));
 const context={store:f.store,media:new(require('../server/media.cjs').Media)(f.store)},preview=await previewCommerceBinding(context,f.request);
 f.draft().story.commerceBinding=await buildCommerceBinding(context,{...f.request,revision:preview.revision,expectedReviewHash:preview.reviewHash,reviewNote:'隔离重新核对，备注不同保证合同变化'});
 assert.notEqual(f.draft().story.commerceBinding.bindingHash,cover.commerceBindingHash);assert.throws(()=>assertCoverCurrent(f.store,f.draft()),/商品来源绑定已变化/);assert(fs.existsSync(cover.path));
});

test('封面视频返回过期时保留失败证据，不覆盖发布引用',async t=>{
 const f=await fixture(t);let output;f.service.media.coverVideo=async()=>{output=f.newVideo();fs.appendFileSync(f.image.path,'封面合成期间替换');return output;};
 await assert.rejects(f.service.invoke('coverVideo',{id:f.id}),/商品事实、图片或道具来源已变化/);
 const run=f.store.data.runs.find(row=>row.type==='cover-video');assert.equal(run.status,'failed');assert.equal(run.failureOutput.stale,true);assert.equal(run.failureOutput.material.id,output.id);assert(fs.existsSync(f.store.asset(output.id).path));assert(!f.draft().publish.videoId);
});
