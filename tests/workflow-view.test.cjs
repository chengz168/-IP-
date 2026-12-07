const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {Store}=require('../server/store.cjs'),{workflowInput}=require('../server/workflow-state.cjs'),{summarizeTasks}=require('../server/task-state.cjs');
const {workflowView,workflowReviewResumeReady}=require('../server/workflow-view.mjs');
function fixture(t){const root=fs.mkdtempSync(path.join(os.tmpdir(),'superip-current-view-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));const store=new Store(root),draft=store.draft();
 // 文件内容仅用于可读性与引用契约，真实媒体由独立桌面验收证明。
 const asset=(name,type)=>{const file=path.join(root,name);fs.writeFileSync(file,'状态契约测试');return store.addAsset(file,{type});};
 const source=asset('source.mp4','video'),video=asset('result.mp4','video'),cover=asset('cover.jpg','image');Object.assign(draft,{sourceText:'原稿',rewrite:'口播',finalText:'口播',confirmed:true});draft.edit.sourceId=source.id;draft.edit.resultId=video.id;draft.cover.title='标题';draft.cover.assetId=cover.id;Object.assign(draft.publish,{title:'发布标题',description:'真实描述',tags:['标签'],videoId:video.id,coverId:cover.id});
 const job={id:'finished-contract',draftId:draft.id,mode:'background',status:'awaiting_publish',phase:'成片已就绪，等待发布',expectedInput:workflowInput(draft),stages:[{key:'speech',action:'skip',status:'skipped'},{key:'avatar',action:'reuse',status:'reused',assetId:source.id},{key:'render',status:'succeeded',assetId:video.id},{key:'cover',status:'succeeded',assetId:cover.id},{key:'publish',status:'waiting'}]};store.data.workflowJobs=[job];store.save();return {store,draft,job,source,video,cover};}
test('流程停止中按钮明确显示进行中状态并禁止重复停止',()=>{
 const filename=path.resolve(__dirname,'../src/components/WorkflowStatus.vue'),source=fs.readFileSync(filename,'utf8'),{descriptor,errors}=require('@vue/compiler-sfc').parse(source,{filename});
 assert.deepEqual(errors,[]);
 assert.match(descriptor.template.content,/<button v-if="workflowLocked" :disabled="job\.status==='stopping'" @click="stopWorkflow">/);
 assert.match(descriptor.template.content,/job\.status==='stopping'\?'正在停止…':'停止流程'/);
});

test('当前待发布与历史分开，手选视频明确跳过配音，当前步骤不再卡在声音生成',t=>{const {store,job}=fixture(t),before=JSON.stringify(job),item=summarizeTasks(store.data)[0];assert.equal(item.statusLabel,'成片就绪，待发布');assert.equal(item.workflow.status,'awaiting_publish');assert.equal(item.currentStep,6);assert.equal(item.progress,86);assert.equal(item.stages[2].status,'skipped');assert.equal(item.stages[2].available,false);assert.equal(item.stages[2].completed,true);assert.equal(item.stages[5].label,'已就绪');assert.equal(item.stages[6].available,false);assert.equal(JSON.stringify(job),before);});
test('改速和改封面使当前状态失效，历史快照/成功记录与素材保留',t=>{for(const field of ['speed','cover']){const {store,draft,job,video,cover}=fixture(t),history=JSON.stringify(job),next=structuredClone(draft);if(field==='speed')next.edit.speed=1.5;else next.cover.title='新标题';store.updateDraft(next);const item=summarizeTasks(store.data)[0];assert.equal(item.workflow.status,'stale');assert.equal(item.statusLabel,'需重新处理');assert.equal(item.currentStep,field==='speed'?4:5);assert.notEqual(item.status,'succeeded');assert.equal(JSON.stringify(job),history);assert.ok(fs.existsSync(video.path)&&fs.existsSync(cover.path));}});
test('文件缺失、空文件、目录和错误素材类型不沿用历史待发布，读取不写历史',t=>{for(const kind of ['missing','empty','directory','type']){const {store,job,video}=fixture(t),history=JSON.stringify(job);if(kind==='missing')fs.rmSync(video.path);if(kind==='empty')fs.writeFileSync(video.path,'');if(kind==='directory'){fs.rmSync(video.path);fs.mkdirSync(video.path);}if(kind==='type')video.type='audio';const item=summarizeTasks(store.data)[0];assert.equal(item.workflow.status,'stale');assert.equal(item.currentStep,4);assert.equal(JSON.stringify(job),history);}});
test('切页/页签/任务名/字号与导出记录不使当前制作过期，发布信息仍须完整',t=>{const {store,draft}=fixture(t);const next=structuredClone(draft);Object.assign(next,{step:5,tab:'brain',title:'改名'});next.publish.recordId='local-export';store.updateDraft(next);store.data.settings.fontSize='large';store.data.publishRecords.push({id:'local-export',draftId:draft.id,status:'exported'});let item=summarizeTasks(store.data)[0];assert.equal(item.workflow.status,'awaiting_publish');assert.equal(item.exportStatus,'exported');store.draft().publish.title='用户修改的真实标题';assert.equal(summarizeTasks(store.data)[0].workflow.status,'awaiting_publish');store.draft().publish.tags=[];item=summarizeTasks(store.data)[0];assert.equal(item.workflow.status,'stale');assert.equal(item.currentStep,6);});
test('未保存的制作修改立即投影过期，对象属性顺序和封面视频导出不产生误报',t=>{const {draft,job}=fixture(t),available=()=>true;let next=structuredClone(draft);next.edit.speed=1.2;assert.equal(workflowView(job,next,{available}).status,'stale');next=structuredClone(draft);next.edit=Object.fromEntries(Object.entries(next.edit).reverse());next.cover.videoId='valid-cover-video';next.publish.videoId='valid-cover-video';assert.equal(workflowView(job,next,{available}).status,'awaiting_publish');next.publish.videoId='unrelated-video';assert.equal(workflowView(job,next,{available}).pendingStep,6);assert.equal(workflowView(job,next,{available}).status,'stale');});
test('待确认远程结果优先于历史待发布，缺完成快照不能认定当前有效',t=>{const {store,draft,job}=fixture(t);store.data.runs.push({id:'unknown',draftId:draft.id,type:'avatar',status:'unknown',remoteId:'actual-contract-id'});let item=summarizeTasks(store.data)[0];assert.equal(item.status,'unknown');assert.equal(item.statusLabel,'待确认');assert.equal(item.workflow.status,'unknown');assert.equal(item.deletable,false);store.data.runs=[];delete job.expectedInput;item=summarizeTasks(store.data)[0];assert.equal(item.workflow.status,'stale');assert.equal(item.stages[2].status,'pending');});

test('审核暂停只有当前短剧集已交接且视频可读时允许继续后续剪辑',t=>{
 const {store,draft,source}=fixture(t),available=(id,type)=>{const item=store.data.assets.find(asset=>asset.id===id);return item?.type===type&&fs.statSync(item.path).size>0;};
 draft.video.mode='story';draft.story={activeEpisodeId:'episode-a',episodes:[{id:'episode-a',resultId:source.id}]};
 assert.equal(workflowReviewResumeReady(draft,{available}),true);
 draft.story.episodes[0].resultId='other-video';assert.equal(workflowReviewResumeReady(draft,{available}),false);
});

test('审核暂停只有商品视频已交接且选择关系完整时允许继续后续剪辑',t=>{
 const {store,draft,source,video}=fixture(t),available=(id,type)=>{const item=store.data.assets.find(asset=>asset.id===id);return item?.type===type&&fs.statSync(item.path).size>0;};
 draft.video.mode='product';draft.productSelection={kind:'script-driven-introduction',baseId:source.id,resultId:video.id};draft.edit.resultId=video.id;
 assert.equal(workflowReviewResumeReady(draft,{available}),true);
 draft.productSelection.resultId='missing';assert.equal(workflowReviewResumeReady(draft,{available}),false);
});
