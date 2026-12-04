const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const sfc=require('@vue/compiler-sfc');

test('提示词专家只读取当前任务真实运行记录并保留质量门禁',async()=>{
 const {promptExpertHistory,normalizePromptExpertReview,promptExpertQualityLabel}=await import('../src/prompt-expert-ui.mjs');
 const data={runs:[
  {id:'other',draftId:'other-task',type:'rewrite',status:'succeeded',parameters:{promptExpertReview:{stage:'rewrite',status:'accepted'}}},
  {id:'r1',draftId:'task-1',type:'rewrite',status:'succeeded',createdAt:'2026-11-30T10:00:00.000Z',parameters:{promptExpertReview:{version:'prompt-expert-v1',stage:'rewrite',route:'商品宣传',model:{name:'qwen-local',protocol:'ollama',revision:'r3'},prompt:{version:'compiler-2',summary:'先核实商品事实，再按指定字数组织卖点。'},sourceSnapshot:{sourceHash:'a'.repeat(64),assetIds:['asset-1']},qualityGate:{required:['商品事实可追溯','字数符合要求'],passed:false,issues:['缺少商品详情证据'],evidence:['改写审查']}}}},
  {id:'r2',draftId:'task-1',type:'story-image',status:'running',parameters:{promptCompilation:{stage:'image',compilerVersion:'pc-1',model:{name:'sdxl',protocol:'comfy'},summary:'固定主体数量和构图。'}}},
  {id:'r3',draftId:'task-1',type:'material-analysis',status:'succeeded',parameters:{promptExpertReview:{stage:'assets',model:{name:'qwen-vl'},qualityGate:{passed:false}}}}
 ]};
 const rows=promptExpertHistory(data,{id:'task-1'},1);
 assert.equal(rows.length,1);
 assert.equal(rows[0].model.name,'qwen-local');
 assert.equal(rows[0].qualityGate.passed,false);
 assert.deepEqual(rows[0].qualityGate.issues,['缺少商品详情证据']);
 assert.equal(promptExpertHistory(data,{id:'task-1'},3)[0].stage,'image');
 assert.equal(promptExpertHistory(data,{id:'task-1'},3).some(item=>item.stage==='assets'),true);
 const normalized=normalizePromptExpertReview({stage:'video',model:{name:'H3'},qualityGate:{passed:true}},{step:3});
 assert.equal(normalized.qualityGate.passed,true);
 assert.equal(normalized.status,'accepted');
 const acceptedButFailed=normalizePromptExpertReview({stage:'rewrite',status:'accepted',qualityGate:{passed:false}},{step:1});
 assert.equal(promptExpertQualityLabel(acceptedButFailed.qualityGate.passed),'质量门禁未通过');
 const voice=normalizePromptExpertReview({stage:'voice',voicePromptExpert:{status:'needs-review',emotion:'平静',emphasisTerms:['关键'],applicationMode:'structured-engine-parameters',model:{engine:'IndexTTS',name:'IndexTTS-2.5',protocol:'indextts-local'},voice:{sourceKind:'local-sample'},segments:[{index:1,text:'你好。',pauseMs:360}]}},{step:2});
 assert.equal(voice.voicePromptExpert.status,'待试听复核');
 assert.equal(voice.voicePromptExpert.voiceSource,'本地授权音频样本');
 assert.equal(voice.voicePromptExpert.segments[0].pauseMs,360);
 assert.equal(voice.voicePromptExpert.engine,'IndexTTS');
 assert.equal(voice.voicePromptExpert.modelName,'IndexTTS-2.5');
 assert.equal(voice.voicePromptExpert.protocol,'indextts-local');
 assert.equal(voice.voicePromptExpert.qualityAccepted,false);
 assert.deepEqual(voice.voicePromptExpert.needs,[]);
});

test('声音阶段没有真实输出时保留待复核状态，不显示质量通过',async()=>{
 const {normalizePromptExpertReview}=await import('../src/prompt-expert-ui.mjs');
 const voice=normalizePromptExpertReview({stage:'voice',voicePromptExpert:{status:'configured',model:{engine:'Windows Speech',name:'本机系统语音',protocol:'windows'},voice:{sourceKind:'windows-system-voice'},qualityGate:{qualityAccepted:false,needs:['真实音频输出哈希','人工试听复核']}}},{step:2});
 assert.equal(voice.voicePromptExpert.status,'已配置');
 assert.equal(voice.voicePromptExpert.qualityAccepted,false);
 assert.deepEqual(voice.voicePromptExpert.needs,['真实音频输出哈希','人工试听复核']);
});

test('真实后审证据、技能来源和声音版本能够展示，待人工复核不显示失败',async()=>{
 const {normalizePromptExpertReview,promptExpertQualityLabel}=await import('../src/prompt-expert-ui.mjs');
 const voice=normalizePromptExpertReview({stage:'voice',constraints:{required:['文本分句','中文自然停顿']},sourceSnapshot:{sourceHash:'a'.repeat(64),creativePresetId:'knowledge',creativePresetVersion:'v3',contentType:'knowledge',sourceIds:['official-skill'],skillIds:['voice-review']},prompt:{compilerVersion:8},voicePromptExpert:{status:'submitted',applicationMode:'structured-engine-parameters',model:{engine:'IndexTTS',name:'IndexTTS-2.5',protocol:'indextts-local',revision:'weights-sha-1'},voice:{sourceKind:'local-sample'},segments:[{index:1,text:'你好。',pauseMs:360}]},qualityGate:{passed:false,issues:[],needs:['待人工质量复核'],evidence:{modelExecuted:true,outputHash:'b'.repeat(64),manualReview:false}}},{step:2});
 assert.equal(voice.voicePromptExpert.model.version,'weights-sha-1');
 assert.equal(voice.source.creativePresetId,'knowledge');
 assert.deepEqual(voice.source.skillIds,['voice-review']);
 assert.deepEqual(voice.qualityGate.required,['文本分句','中文自然停顿']);
 assert.deepEqual(voice.qualityGate.needs,['待人工质量复核']);
 assert(voice.qualityGate.evidence.some(row=>row.label.includes('真实模型执行')));
 assert(voice.qualityGate.evidence.some(row=>row.label.includes('bbbbbbbbbbbb')));
 assert.equal(promptExpertQualityLabel(voice.qualityGate.passed,voice.qualityGate),'质量门禁待复核');
 assert.equal(voice.prompt.version,'8');
});

test('前置审核回执使用统一 model 字段时，界面仍显示实际审核模型和请求回执',async()=>{
 const {normalizePromptExpertReview}=await import('../src/prompt-expert-ui.mjs');
 const review=normalizePromptExpertReview({
  stage:'rewrite',
  model:{name:'doubao-seed-2-1-pro-260915',protocol:'compatible'},
  prompt:{compiled:'请保留事实'},
  qualityGate:{passed:false,needs:['待人工质量复核']},
  claudeReview:{model:'gemini-3.8-flash',protocol:'compatible',requestId:'review-123',reviewedAt:'2026-12-03T12:00:00.000Z',review:{score:91,approved:true,issues:[],warnings:[],suggestions:[],summary:'可提交'}}
 });
 assert.equal(review.claudeReview.model,'gemini-3.8-flash');
 assert.equal(review.claudeReview.protocol,'compatible');
 assert.equal(review.claudeReview.requestId,'review-123');
});

test('同一运行参数和输出中的同一审查记录只展示一次并采用最新回执',async()=>{
 const {promptExpertHistory}=await import('../src/prompt-expert-ui.mjs');
 const base={id:'same-review',stage:'rewrite',model:{name:'doubao'},qualityGate:{passed:false,needs:['待审核']}};
 const audited={...base,claudeReview:{model:'gemini-latest',protocol:'compatible',requestId:'latest-review',review:{score:90,approved:true,issues:[],warnings:[],suggestions:[],summary:'已审查'}}};
 const rows=promptExpertHistory({runs:[{id:'rewrite-run',draftId:'task',type:'rewrite',status:'succeeded',parameters:{promptExpertReview:base},output:{promptExpertReview:audited}}]},{id:'task'},1);
 assert.equal(rows.length,1);
 assert.equal(rows[0].claudeReview.model,'gemini-latest');
 assert.equal(rows[0].claudeReview.requestId,'latest-review');
});

test('剪辑进程失败时展示真实执行计划，合成成功时优先保留产物复核',async()=>{
 const {promptExpertHistory}=await import('../src/prompt-expert-ui.mjs');
 const draft={id:'draft'};
 const queued={id:'queued',stage:'edit',model:{name:'render',protocol:'workflow'}};
 const execution={id:'execution',stage:'edit',model:{name:'FFmpeg / libx264',protocol:'ffmpeg'},prompt:{version:'render-execution-review-v1'},executionRenderPlan:{expectedDuration:2},qualityGate:{passed:false,needs:['待核对音视频']}};
 const failed={id:'failed',type:'render',status:'failed',draftId:draft.id,parameters:{promptExpertReview:queued},checkpoint:{promptExpertReview:execution}};
 const rows=promptExpertHistory({runs:[failed]},draft,4);
 assert.equal(rows.length,1);
 assert.equal(rows[0].model.name,'FFmpeg / libx264');
 assert.equal(rows[0].prompt.version,'render-execution-review-v1');
 assert.equal(rows[0].qualityGate.passed,false);
 const manual={...failed,parameters:{promptExpertReview:{...queued,model:{name:'render',protocol:''}}}};
 const manualRows=promptExpertHistory({runs:[manual]},draft,4);
 assert.deepEqual(manualRows.map(row=>row.model.name),['FFmpeg / libx264']);
 const earlyFailure={...manual,checkpoint:{}};
 assert.deepEqual(promptExpertHistory({runs:[earlyFailure]},draft,4).map(row=>row.model.name),['render']);
 const completed={...failed,status:'succeeded',output:{promptExpertReview:{...execution,qualityGate:{passed:false,needs:['待人工复核'],evidence:{modelExecuted:true,outputHash:'a'.repeat(64),manualReview:false}}}}};
 const result=promptExpertHistory({runs:[completed]},draft,4);
 assert.equal(result.length,1);
 assert(result[0].qualityGate.evidence.some(item=>item.label.includes('真实输出哈希')));
});

test('提示词专家面板与模型面板模板可编译，保留无记录状态和动作入口',()=>{
 for(const file of ['src/components/PromptExpertPanel.vue','src/components/WorkflowModels.vue']){
  const filename=path.resolve(__dirname,'..',file);
  const descriptor=sfc.parse(fs.readFileSync(filename,'utf8'),{filename}).descriptor;
  assert.deepEqual(sfc.compileTemplate({id:'prompt-expert-ui',filename,source:descriptor.template.content}).errors,[],file);
  assert.match(descriptor.template.content,/提示词专家|模型/);
 }
});
