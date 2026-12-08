const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');

const root=path.resolve(__dirname,'..');
const read=file=>fs.readFileSync(path.join(root,file),'utf8');

test('提示词专家面板接收生成前预检契约',()=>{
 const panel=read('src/components/PromptExpertPanel.vue');
 const models=read('src/components/WorkflowModels.vue');
 assert.match(panel,/preflight:\{type:Object,default:null\}/);
 assert.match(panel,/生成前检查/);
 assert.match(panel,/已配置模型 \/ 协议/);
 assert.match(models,/:preflight="stage\.preflight"/);
 assert.match(models,/buildPreflight\(step,rows,draft\.value\)/);
});

test('第四步底部按当前分集或商品预览的交接状态禁用下一步',()=>{
 const workflow=read('src/views/Workflow.vue');
 const story=read('src/components/StoryStudio.vue'),product=read('src/components/ProductStudio.vue');
 assert.match(workflow,/current\?\.draftId===d\.value\.id\)return current\.blockedReason\.value/);
 assert.match(story,/registerStoryHandoffStatus\?\.\(taskId,handoffBlockedReason\)/);
 assert.match(story,/请先完成当前集所有镜头并合成当前集，再进入网感剪辑。/);
 assert.match(product,/registerStoryHandoffStatus\?\.\(id,presentationHandoffReason\)/);
 assert.match(workflow,/:disabled="nextDisabled"/);
});

test('商品脚本和第一步生成入口的提示词审计记录归属第一步',async()=>{
 const {promptExpertHistory}=await import('../src/prompt-expert-ui.mjs');
 const draft={id:'draft-1'};
 for(const type of ['product-script','reference-script','brain-topics','brain-copies','copy-topic-candidates','copy-marketing-candidates','copy-copy-candidates']){
  const data={runs:[{id:type+'-run',draftId:draft.id,type,createdAt:'2026-12-01T10:00:00.000Z',output:{promptExpertReview:{stage:'rewrite',status:'accepted',model:{name:'text-local'}}}}]};
  assert.equal(promptExpertHistory(data,draft,0).length,1,type);
  assert.equal(promptExpertHistory(data,draft,0)[0].stage,'rewrite',type);
  assert.equal(promptExpertHistory(data,draft,1).length,0,type);
 }
 const data={runs:[{id:'rewrite-run',draftId:draft.id,type:'rewrite',output:{promptExpertReview:{stage:'rewrite'}}},{id:'other-draft',draftId:'draft-2',type:'product-script',output:{promptExpertReview:{stage:'rewrite'}}}]};
 assert.equal(promptExpertHistory(data,draft,0).length,0);
 assert.deepEqual(promptExpertHistory(data,draft,1).map(row=>row.runId),['rewrite-run']);
});

test('当前集合成保留edit审计且只在第四步展示，不混入网感剪辑记录',async()=>{
 const {promptExpertHistory}=await import('../src/prompt-expert-ui.mjs');
 const draft={id:'draft-1'},review={stage:'edit',model:{name:'ffmpeg',protocol:'local'}};
 const data={runs:[{id:'compose-run',draftId:draft.id,type:'story-compose',output:{promptExpertReview:review}},{id:'render-run',draftId:draft.id,type:'render',output:{promptExpertReview:review}},{id:'unknown-type',draftId:draft.id,type:'unknown-run',output:{promptExpertReview:review}}]};
 const composed=promptExpertHistory(data,draft,3);
 assert.deepEqual(composed.map(row=>row.runId),['compose-run']);
 assert.equal(composed[0].stage,'edit');
 assert.equal(composed[0].model.name,'ffmpeg');
 assert.deepEqual(promptExpertHistory(data,draft,4).map(row=>row.runId),['render-run']);
 for(const step of [0,1,2,5,6])assert.deepEqual(promptExpertHistory(data,draft,step),[]);
});
