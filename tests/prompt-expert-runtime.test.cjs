const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {Store}=require('../server/store.cjs');
const {Runtime}=require('../server/runtime.cjs');
const {stageRecords}=require('../server/prompt-expert-bridge.cjs');
const {assertPromptExpertTransition}=require('../server/prompt-expert-bridge.cjs');

function fixture(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'superip-prompt-runtime-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const store=new Store(root);
  return {store,runtime:new Runtime(store),draft:store.draft()};
}

test('统一运行入口为声音任务登记提示词专家审计',async t=>{
  const f=fixture(t);
  await f.runtime.run('speech',f.draft.id,{input:{text:'自然地读出这段中文。',model:'local-tts'}},async()=>({id:'audio-1',type:'audio'}));
  const run=f.store.data.runs[0];
  assert.equal(run.parameters.promptExpertReview.stage,'voice');
  assert.equal(run.parameters.promptCompilation.stage,'voice');
  assert.equal(run.parameters.promptExpertReview.qualityGate.passed,false);
});

test('已有业务提示词专家记录不会被统一入口覆盖',async t=>{
  const f=fixture(t);
  const review={id:'existing-review',stage:'video',status:'proposed'};
  const compilation={version:'existing',stage:'video'};
  await f.runtime.run('story-video',f.draft.id,{promptExpertReview:review,promptCompilation:compilation},async()=>({ok:true}));
  const run=f.store.data.runs[0];
  assert.equal(run.parameters.promptExpertReview.id,'existing-review');
  assert.equal(run.parameters.promptCompilation.version,'existing');
});

test('嵌套在输入快照中的审计记录会被提升而不重复编译',async t=>{
  const f=fixture(t);
  const review={id:'nested-review',stage:'video',status:'proposed'};
  const compilation={version:'nested',stage:'video'};
  await f.runtime.run('story-video',f.draft.id,{input:{promptExpertReview:review,promptCompilation:compilation}},async()=>({ok:true}));
  const run=f.store.data.runs[0];
  assert.equal(run.parameters.promptExpertReview.id,'nested-review');
  assert.equal(run.parameters.promptCompilation.version,'nested');
});

test('视觉分析和营销候选任务也进入对应阶段，保留真实模型身份',async t=>{
  const f=fixture(t);
  await f.runtime.run('material-analysis',f.draft.id,{assetId:'asset-1',model:{name:'qwen-vl-local',protocol:'ollama',revision:'r2'},source:{sourceHash:'asset-hash'}},async()=>({description:'素材分析'}));
  const run=f.store.data.runs[0];
  assert.equal(run.parameters.promptExpertReview.stage,'assets');
  assert.equal(run.parameters.promptExpertReview.model.name,'qwen-vl-local');
  assert.equal(run.parameters.promptExpertReview.model.protocol,'ollama');
  await f.runtime.run('copy-marketing-candidates',f.draft.id,{input:{model:{name:'qwen-text-local',protocol:'ollama'},inputHash:'copy-hash'}},async()=>({candidates:[]}));
  const copyRun=f.store.data.runs[0];
  assert.equal(copyRun.parameters.promptExpertReview.stage,'rewrite');
  assert.equal(copyRun.parameters.promptExpertReview.model.name,'qwen-text-local');
});

test('没有真实媒体来源时质量门禁保持未通过，不用空哈希冒充来源',async t=>{
  const f=fixture(t);
  await f.runtime.run('story-video',f.draft.id,{model:'comfy-h3',prompt:'镜头动作'},async()=>({id:'video-1',type:'video'}));
  const gate=f.store.data.runs[0].parameters.promptExpertReview.qualityGate;
  assert.equal(gate.passed,false);
  assert.match(gate.issues.join(' '),/来源哈希|资产ID/);
});

test('运行结束后只依据显式输出证据写回提示词专家后审',async t=>{
  const f=fixture(t),records=stageRecords({stage:'video',model:'comfy-h3',prompt:'主体连续动作',source:{sourceHash:'source-video'},input:{duration:4}});
  const output=await f.runtime.run('story-video',f.draft.id,{promptCompilation:records.promptCompilation,promptExpertReview:records.promptExpertReview},async()=>({id:'video-1',type:'video',promptExpertEvidence:{modelExecuted:true,outputSha256:'a'.repeat(64),mediaChecks:[{label:'视频可解码',passed:true}],manualReview:false}}));
  const run=f.store.data.runs[0],review=run.parameters.promptExpertReview;
  assert.equal(output.promptExpertReview.id,review.id);
  assert.equal(review.qualityGate.evidence.modelExecuted,true);
  assert.equal(review.qualityGate.evidence.outputHash,'a'.repeat(64));
  assert.equal(review.qualityGate.passed,false);
  assert.match(review.qualityGate.needs.join(' '),/人工质量复核/);
});

test('没有显式后审证据时不把任意运行输出当成质量证据',async t=>{
  const f=fixture(t),records=stageRecords({stage:'video',model:'comfy-h3',prompt:'主体连续动作',source:{sourceHash:'source-video'},input:{duration:4}});
  await f.runtime.run('story-video',f.draft.id,{promptCompilation:records.promptCompilation,promptExpertReview:records.promptExpertReview},async()=>({id:'video-1',type:'video',sha256:'任意对象哈希'}));
  const review=f.store.data.runs[0].parameters.promptExpertReview;
  assert.equal(review.qualityGate.evidence.outputHash,'');
  assert.equal(review.qualityGate.passed,false);
});

test('严格生成前门禁阻断缺来源任务且不会调用模型',async t=>{
  const f=fixture(t);let invoked=false;
  await assert.rejects(f.runtime.run('story-video',f.draft.id,{promptExpertPolicy:'strict',model:'comfy-h3',prompt:'单镜头动作'},async()=>{invoked=true;return {id:'video'};}),/来源|阻断性/);
  assert.equal(invoked,false);
  assert.equal(f.store.data.runs.length,0);
});

test('阶段细节待复核允许生成但不允许媒体验收或发布',()=>{
  const records=stageRecords({stage:'video',model:'comfy-h3',prompt:'单一连续镜头',source:{sourceHash:'已登记来源'}});
  const review=records.promptExpertReview;
  assert.equal(review.qualityGate.passed,false);
  assert.equal(review.qualityGate.blocking,false);
  assert.doesNotThrow(()=>assertPromptExpertTransition(review,{phase:'generation'}));
  assert.throws(()=>assertPromptExpertTransition(review,{phase:'acceptance'}),/质量门禁尚未通过/);
  assert.throws(()=>assertPromptExpertTransition(review,{phase:'publish'}),/质量门禁尚未通过/);
});

test('过期或已人工拒绝的记录不能继续执行',()=>{
  const {promptExpertReview}=stageRecords({stage:'video',model:'comfy-h3',prompt:'单一连续镜头',source:{sourceHash:'已登记来源'}});
  assert.throws(()=>assertPromptExpertTransition({...promptExpertReview,status:'stale',stale:true}),/失效/);
  assert.throws(()=>assertPromptExpertTransition({...promptExpertReview,status:'rejected',decision:'reject'}),/结构检查未通过/);
  assert.throws(()=>assertPromptExpertTransition({...promptExpertReview,status:'rejected'}),/已被拒绝/);
});
