const {test,after}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {createService}=require('./support/licensed-service.cjs');
const {stageRecords,assertPromptQualityGate}=require('../server/prompt-expert-bridge.cjs');

test('提示词专家桥接层为全部生产阶段生成可追溯记录且默认不通过质量门禁',()=>{
  for(const stage of ['parse','rewrite','episodes','shots','assets','image','video','voice','edit','cover','metadata']){
    const records=stageRecords({stage,model:'local-test',prompt:'中文阶段提示词',source:{sourceHash:'source-'+stage},input:{stage}});
    assert.equal(records.promptCompilation.stage,stage);
    assert.equal(records.promptExpertReview.stage,stage);
    assert.equal(records.promptExpertReview.qualityGate.passed,false);
    assert.doesNotThrow(()=>assertPromptQualityGate(records.promptExpertReview));
  }
  assert.throws(()=>assertPromptQualityGate({status:'stale',promptCompilation:{}}),/失效/);
  assert.throws(()=>assertPromptQualityGate({status:'rejected',promptCompilation:{}}),/失效/);
});

function fixture(t,{status='succeeded',reviewStatus='proposed'}={}){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'superip-prompt-expert-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const service=createService(root);
  const draft=service.store.draft();
  const review={id:'review-1',stage:'video',status:reviewStatus,qualityGate:{passed:false,issues:['待媒体复核']},promptCompilation:{version:'test',stage:'video'}};
  const run={id:'run-1',draftId:draft.id,type:'story-video',status,createdAt:new Date().toISOString(),parameters:{promptExpertReview:review,promptCompilation:review.promptCompilation},output:{promptExpertReview:structuredClone(review)}};
  service.store.data.runs.unshift(run);
  return {service,draft,run,review};
}

test('提示词专家决策接收前端 action 并追加审计历史，不改变质量门禁',async t=>{
  const f=fixture(t);
  const result=await f.service.invoke('promptExpertDecision',{id:f.draft.id,runId:f.run.id,reviewId:f.review.id,action:'accept',note:'已核对提示词和参考来源'});
  const review=f.run.parameters.promptExpertReview;
  assert.equal(result.status,'accepted');
  assert.equal(review.decision,'accept');
  assert.equal(review.status,'accepted');
  assert.equal(review.note,'已核对提示词和参考来源');
  assert.equal(review.qualityGate.passed,false);
  assert.equal(review.decisionHistory.length,1);
  assert.equal(f.run.output.promptExpertReview.status,'accepted');
});

test('提示词专家拒绝保留此前决策记录',async t=>{
  const f=fixture(t);
  await f.service.invoke('promptExpertDecision',{id:f.draft.id,runId:f.run.id,reviewId:f.review.id,decision:'accept'});
  const result=await f.service.invoke('promptExpertDecision',{id:f.draft.id,runId:f.run.id,reviewId:f.review.id,decision:'reject',note:'主体连续性证据不足'});
  const review=f.run.parameters.promptExpertReview;
  assert.equal(result.status,'rejected');
  assert.equal(review.status,'rejected');
  assert.deepEqual(review.decisionHistory.map(item=>item.decision),['accept','reject']);
  assert.equal(review.qualityGate.passed,false);
});

test('运行中、排队中或待确认任务不能提交提示词专家决策',async t=>{
  for(const status of ['running','queued','unknown']){
    const f=fixture(t,{status});
    await assert.rejects(f.service.invoke('promptExpertDecision',{id:f.draft.id,runId:f.run.id,decision:'accept'}),/尚未结束或结果待确认/);
    assert.equal(f.run.parameters.promptExpertReview.status,'proposed');
  }
});

test('提示词专家重新生成没有安全重入凭据时明确失败且不改记录',async t=>{
  const f=fixture(t),before=structuredClone(f.run);
  await assert.rejects(f.service.invoke('promptExpertDecision',{id:f.draft.id,runId:f.run.id,decision:'regenerate'}),/没有安全的同阶段重入凭据/);
  assert.deepEqual(f.run,before);
});

test('失效审查不能被采用，跨任务运行记录不能决策',async t=>{
  const stale=fixture(t,{reviewStatus:'stale'});
  await assert.rejects(stale.service.invoke('promptExpertDecision',{id:stale.draft.id,runId:stale.run.id,decision:'accept'}),/已失效/);
  let other=stale.service.store.data.drafts.find(item=>item.id!==stale.draft.id);
  if(!other){const next=await stale.service.invoke('newDraft');other=next;}
  await assert.rejects(stale.service.invoke('promptExpertDecision',{id:other.id,runId:stale.run.id,decision:'reject'}),/不属于当前任务/);
});

test('审查带有失效标记时，即使历史状态未更新也不能采用',async t=>{
  const f=fixture(t);
  f.review.stale=true;
  const before=structuredClone(f.run);
  await assert.rejects(f.service.invoke('promptExpertDecision',{
    id:f.draft.id,runId:f.run.id,reviewId:f.review.id,action:'accept'
  }),/已失效/);
  assert.deepEqual(f.run,before);
});

test('提示词专家决策写盘失败会完整回滚',async t=>{
  const f=fixture(t),before=structuredClone(f.run),save=f.service.store.save;
  f.service.store.save=()=>{throw new Error('测试写盘失败');};
  await assert.rejects(f.service.invoke('promptExpertDecision',{id:f.draft.id,runId:f.run.id,decision:'accept'}),/测试写盘失败/);
  f.service.store.save=save;
  assert.deepEqual(f.run,before);
});
