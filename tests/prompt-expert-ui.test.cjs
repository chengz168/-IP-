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

test('图片和视频后审回执向界面暴露实际生成请求与产物摘要',async()=>{
 const {normalizePromptExpertReview}=await import('../src/prompt-expert-ui.mjs');
 for(const stage of ['image','video']){
  const protocol=stage==='image'?'compatible':'comfy-h3';
  const model=stage==='image'?'gpt-image-2.5':'minimax-h3-fl2v';
  const compilerVersion=stage==='image'?3:7;
  const skills=[{id:stage==='image'?'image-composition':'h3-motion',version:stage==='image'?'v2':'v4'}];
  const requestHash='a'.repeat(64),promptHash='b'.repeat(64),outputHash='c'.repeat(64);
  const executionReceipt={
   phase:stage==='image'?'image-generation':'video-generation',
   model,protocol,requestId:`${stage}-request-123`,requestHash,outputHash,
   promptCompilerVersion:compilerVersion,
   ...(stage==='video'?{promptHash}:{})
  };
  const run={id:`${stage}-run`,remoteId:`${stage}-request-123`,remote:{modelExecution:{
   phase:'completed',protocol,submittedModel:model,promptId:`${stage}-request-123`,requestHash,outputHash,
   ...(stage==='video'?{promptHash,promptCompilerVersion:compilerVersion}:{}),
   promptSource:{compilerVersion,skills}
  }},output:{storyGeneration:{outputSha256:outputHash}}};
  const normalized=normalizePromptExpertReview({
   stage,
   model:{name:model,protocol},
   prompt:{compiled:'执行提示词'},
   executionReceipt,
   qualityGate:{passed:false,needs:['待人工质量复核']}
  },{run});
  assert.deepEqual(normalized.executionReceipt,{
   phase:executionReceipt.phase,model,protocol,requestId:`${stage}-request-123`,
   requestHash,promptHash:stage==='video'?promptHash:'',
   outputHash,promptCompilerVersion:String(compilerVersion),skillSources:skills,
   bindingStatus:'verified',bindingConflicts:[],unverifiableFields:[],bindingNote:''
  });
 }
});

test('图片和H3视频执行回执只暴露摘要白名单并保留原运行记录',async()=>{
 const {normalizePromptExpertReview}=await import('../src/prompt-expert-ui.mjs');
 const run={remote:{
  apiKey:'private-key',baseUrl:'https://private.invalid',
  modelExecution:{protocol:'comfy-h3',submittedModel:'minimax-h3',promptId:'task-1',requestHash:'a'.repeat(64),promptHash:'b'.repeat(64),promptCompilerVersion:7,promptSource:{compilerVersion:7,skills:[{id:'h3-skill',version:'v4'}]},headers:{authorization:'private-header'},rawPrompt:'private-prompt'}
 }};
 const review={stage:'video',executionReceipt:{phase:'video-generation',model:'minimax-h3',protocol:'comfy-h3',requestId:'task-1',requestHash:'a'.repeat(64),promptHash:'b'.repeat(64),outputHash:'c'.repeat(64),apiKey:'private-key',rawPrompt:'private-prompt'}};
 const before=JSON.stringify({run,review});
 const normalized=normalizePromptExpertReview(review,{run});
 const receipt=JSON.stringify(normalized.executionReceipt);
 for(const secret of ['private-key','private.invalid','private-header','private-prompt','apiKey','baseUrl','headers','rawPrompt'])assert(!receipt.includes(secret));
 assert.equal(normalized.executionReceipt.requestId,'task-1');
 assert.equal(JSON.stringify({run,review}),before);
});

test('图片和H3视频保存回执逐字段绑定同一运行记录',async()=>{
 const {normalizePromptExpertReview}=await import('../src/prompt-expert-ui.mjs');
 for(const stage of ['image','video']){
  const phase=stage==='image'?'image-generation':'video-generation';
  const requestHash='a'.repeat(64),promptHash='b'.repeat(64),outputHash='c'.repeat(64);
  const executionReceipt={phase,model:'actual-model',protocol:'comfy-h3',requestId:'actual-task',requestHash,promptHash,outputHash,promptCompilerVersion:'compiler-7',skillSources:[{id:'h3-motion',version:'v4'}]};
  const modelExecution={phase:'completed',model:'actual-model',submittedModel:'actual-model',protocol:'comfy-h3',promptId:'actual-task',requestHash,promptHash,outputHash,promptCompilerVersion:'compiler-7',promptSource:{compilerVersion:'compiler-7',skills:[{id:'h3-motion',version:'v4'}]}};
  const run={id:'actual-run',remoteId:'actual-task',remote:{protocol:'comfy-h3',model:'actual-model',graphSha256:requestHash,promptExecution:{promptHash},modelExecution},output:{storyGeneration:{outputSha256:outputHash}}};
  const normalized=normalizePromptExpertReview({stage,executionReceipt},{run});
  assert.equal(normalized.executionReceipt.bindingStatus,'verified');
  assert.deepEqual(normalized.executionReceipt.bindingConflicts,[]);
  assert.deepEqual(normalized.executionReceipt.unverifiableFields,[]);

  const conflictingReceipt={...executionReceipt,phase:stage==='image'?'video-generation':'image-generation',model:'other-model',protocol:'other-protocol',requestId:'other-task',requestHash:'d'.repeat(64),promptHash:'e'.repeat(64),outputHash:'f'.repeat(64),promptCompilerVersion:'compiler-8',skillSources:[{id:'other-skill',version:'v1'}]};
  const conflict=normalizePromptExpertReview({stage,executionReceipt:conflictingReceipt},{run});
  assert.equal(conflict.executionReceipt.bindingStatus,'conflict');
  assert.deepEqual(conflict.executionReceipt.bindingConflicts,['阶段','模型','协议','任务 ID','请求摘要','提示词摘要','产物摘要','编译版本','技能来源']);
 }
});

test('图片和H3视频缺少关联运行记录时标记无法核对且不推断来源',async()=>{
 const {normalizePromptExpertReview}=await import('../src/prompt-expert-ui.mjs');
 const normalized=normalizePromptExpertReview({
  stage:'video',prompt:{version:'普通提示词版本-不可作编译版本'},
  sourceSnapshot:{skillIds:['planned-skill']},
  executionReceipt:{phase:'video-generation',requestId:'saved-task'}
 });
 assert.equal(normalized.executionReceipt.bindingStatus,'unverifiable');
 assert.match(normalized.executionReceipt.bindingNote,/无法核对/);
 assert.equal(normalized.executionReceipt.promptCompilerVersion,'');
 assert.deepEqual(normalized.executionReceipt.skillSources,[]);
 const noExecution=normalizePromptExpertReview({stage:'video',executionReceipt:{phase:'video-generation',requestId:'saved-task'}},{run:{id:'partial-run',remote:{model:'planned-model',input:{creativePreset:{skills:[{id:'planned-preset'}]}}}}});
 assert.equal(noExecution.executionReceipt.bindingStatus,'unverifiable');
 assert.match(noExecution.executionReceipt.bindingNote,/无法核对/);
});

test('回执缺技能或编译版本时不从计划字段或普通提示词版本补造',async()=>{
 const {normalizePromptExpertReview}=await import('../src/prompt-expert-ui.mjs');
 const run={id:'actual-run',remote:{input:{creativePreset:{skills:[{id:'planned-preset-skill'}]}},modelExecution:{protocol:'comfy-h3',submittedModel:'actual-model',promptId:'actual-task'}}};
 const normalized=normalizePromptExpertReview({
  stage:'video',prompt:{version:'ordinary-version'},sourceSnapshot:{skillIds:['planned-source-skill']},
  executionReceipt:{phase:'video-generation',model:'actual-model',protocol:'comfy-h3',requestId:'actual-task'}
 },{run});
 assert.equal(normalized.executionReceipt.promptCompilerVersion,'');
 assert.deepEqual(normalized.executionReceipt.skillSources,[]);
});

test('回执缺少阶段时标记无法核验，不误报阶段冲突',async()=>{
 const {normalizePromptExpertReview}=await import('../src/prompt-expert-ui.mjs');
 const normalized=normalizePromptExpertReview({
  stage:'video',
  executionReceipt:{model:'actual-model',protocol:'comfy-h3',requestId:'actual-task'}
 },{
  run:{id:'actual-run',remote:{modelExecution:{phase:'completed',submittedModel:'actual-model',protocol:'comfy-h3',promptId:'actual-task'}}}
 });
 assert.equal(normalized.executionReceipt.bindingStatus,'unverifiable');
 assert.deepEqual(normalized.executionReceipt.bindingConflicts,[]);
 assert(normalized.executionReceipt.unverifiableFields.includes('阶段'));
 assert.match(normalized.executionReceipt.bindingNote,/阶段/);
});

test('关联运行未完成时不显示已核验，即使字段都能匹配',async()=>{
 const {normalizePromptExpertReview}=await import('../src/prompt-expert-ui.mjs');
 const hash='a'.repeat(64),output='b'.repeat(64);
 const normalized=normalizePromptExpertReview({
  stage:'image',
  executionReceipt:{phase:'image-generation',model:'image-model',protocol:'compatible',requestId:'task-1',requestHash:hash,outputHash:output,promptCompilerVersion:'image-v1'}
 },{
  run:{id:'run-1',remote:{modelExecution:{phase:'requesting',submittedModel:'image-model',protocol:'compatible',promptId:'task-1',requestHash:hash,outputHash:output,promptCompilerVersion:'image-v1'}}}
 });
 assert.equal(normalized.executionReceipt.bindingStatus,'unverifiable');
 assert.match(normalized.executionReceipt.bindingNote,/已完成的关联运行/);
});

test('无效哈希与异常字段被标记为无效并显示给用户',async()=>{
 const {normalizePromptExpertReview}=await import('../src/prompt-expert-ui.mjs');
 const normalized=normalizePromptExpertReview({
  stage:'video',
  executionReceipt:{
   phase:'video-generation',model:'actual-model',protocol:'comfy-h3',requestId:'task-1',
   requestHash:'not-a-sha256',promptHash:'z'.repeat(64),outputHash:'c'.repeat(64),
   promptCompilerVersion:'compiler-7',skillSources:[{id:'skill-ok',version:'v1'}]
  }
 },{
  run:{id:'run-1',remote:{modelExecution:{phase:'completed',submittedModel:'actual-model',protocol:'comfy-h3',promptId:'task-1',requestHash:'a'.repeat(64),promptHash:'b'.repeat(64),outputHash:'c'.repeat(64),promptCompilerVersion:'compiler-7',promptSource:{compilerVersion:'compiler-7',skills:[{id:'skill-ok',version:'v1'}]}}}}
 });
 assert.equal(normalized.executionReceipt.bindingStatus,'conflict');
 assert.deepEqual(normalized.executionReceipt.invalidFields,['请求摘要','提示词摘要']);
 assert.deepEqual(normalized.executionReceipt.bindingConflicts,[]);
});

test('Claude 审查只投影显式摘要元数据且不暴露请求原文或凭据',async()=>{
 const {normalizePromptExpertReview}=await import('../src/prompt-expert-ui.mjs');
 const privateValue='private-payload';
 const input={stage:'rewrite',prompt:{version:'ordinary-version'},sourceSnapshot:{skillIds:['planned-skill']},claudeReview:{
  model:'review-model',requestHash:'a'.repeat(64),promptHash:'b'.repeat(64),promptCompilerVersion:'review-compiler-2',skillSources:[{id:'review-skill',version:'v3'}],
  apiKey:privateValue,baseUrl:'https://private.invalid',headers:{authorization:privateValue},rawBody:privateValue,messages:[privateValue],
  review:{score:90,approved:true,issues:[],warnings:[],suggestions:[],summary:'reviewed'}
 }};
 const before=JSON.stringify(input);
 const review=normalizePromptExpertReview(input);
 assert.equal(review.claudeReview.requestHash,'a'.repeat(64));
 assert.equal(review.claudeReview.promptHash,'b'.repeat(64));
 assert.equal(review.claudeReview.promptCompilerVersion,'review-compiler-2');
 assert.deepEqual(review.claudeReview.skillSources,[{id:'review-skill',version:'v3'}]);
 const normalized=JSON.stringify(review.claudeReview);
 for(const secret of [privateValue,'private.invalid','apiKey','baseUrl','headers','rawBody','messages'])assert(!normalized.includes(secret));
 assert.equal(JSON.stringify(input),before);
 const metadataMissing=normalizePromptExpertReview({stage:'rewrite',prompt:{version:'ordinary-version'},sourceSnapshot:{skillIds:['planned-skill']},claudeReview:{review:{score:90,approved:true,issues:[],warnings:[],suggestions:[],summary:'reviewed'}}});
 assert.equal(metadataMissing.claudeReview.requestHash,'');
 assert.equal(metadataMissing.claudeReview.promptHash,'');
 assert.equal(metadataMissing.claudeReview.promptCompilerVersion,'');
 assert.deepEqual(metadataMissing.claudeReview.skillSources,[]);
 const filename=path.resolve(__dirname,'../src/components/PromptExpertPanel.vue');
 const template=sfc.parse(fs.readFileSync(filename,'utf8'),{filename}).descriptor.template.content;
 assert.deepEqual(sfc.compileTemplate({id:'prompt-expert-receipt-review',filename,source:template}).errors,[]);
 for(const field of ['record.executionReceipt.bindingStatus','record.executionReceipt.bindingConflicts','record.executionReceipt.unverifiableFields','record.claudeReview.requestHash','record.claudeReview.promptHash','record.claudeReview.promptCompilerVersion','record.claudeReview.skillSources'])assert(template.includes(field));
 assert.match(template,/record\.executionReceipt\?\(record\.executionReceipt\.promptCompilerVersion\|\|'版本未记录'\)/);
 assert.doesNotMatch(template,/record\.executionReceipt\?\.promptCompilerVersion\|\|record\.prompt\.version/);
 assert.match(template,/不能作为本次有效证据/);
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

test('标题生成和审核分别核对同一运行内的一次完整调用',async()=>{
 const {promptExpertHistory}=await import('../src/prompt-expert-ui.mjs');
 const draft={id:'draft'};
 const generation={model:'gateway-copy-v2',protocol:'compatible',requestId:'copy-id',requestHash:'a'.repeat(64),promptHash:'b'.repeat(64),outputTextHash:'c'.repeat(64)};
 const review={status:'reviewed',model:'requested-review',protocol:'ollama',requestHash:'d'.repeat(64),promptHash:'e'.repeat(64),outputTextHash:'f'.repeat(64),responseTextHash:'1'.repeat(64)};
 const copyCall={capability:'text',role:'copy',phase:'returned',model:'requested-copy',returnedModel:'gateway-copy-v2',protocol:'compatible',requestId:'copy-id',requestHash:generation.requestHash,outputTextHash:generation.outputTextHash,promptSource:{stage:'cover-title',promptHash:generation.promptHash}};
 const reviewCall={capability:'text',role:'review',phase:'returned',model:'requested-review',protocol:'ollama',requestHash:review.requestHash,outputTextHash:review.responseTextHash,promptSource:{stage:'cover-title-review',promptHash:review.promptHash}};
 const run={id:'title-run',draftId:draft.id,type:'title',checkpoint:{modelCalls:[copyCall,reviewCall]},output:{promptExpertReview:{stage:'cover',executionReceipt:generation,reviewReceipt:review}}};
 const project=(runs)=>promptExpertHistory({runs},draft,5).find(record=>record.runId===run.id);
 const [generated,reviewed]=project([run]).titleReceipts;
 assert.deepEqual([generated.bindingStatus,generated.requestedModel,generated.returnedModel],['verified','requested-copy','gateway-copy-v2']);
 assert.deepEqual([reviewed.bindingStatus,reviewed.requestedModel,reviewed.returnedModel],['verified','requested-review','']);
 assert.equal(reviewed.outputTextHash,review.outputTextHash);
 assert.equal(reviewed.responseTextHash,review.responseTextHash);

 const old=structuredClone(run);
 delete old.checkpoint.modelCalls[0].outputTextHash;
 delete old.output.promptExpertReview.reviewReceipt.responseTextHash;
 assert.deepEqual(project([old]).titleReceipts.map(receipt=>receipt.bindingStatus),['partial','partial']);

 const split=structuredClone(run);
 split.checkpoint.modelCalls[0].promptSource.promptHash=review.promptHash;
 split.checkpoint.modelCalls.push({...copyCall,requestId:'other-id',requestHash:'f'.repeat(64)});
 assert.equal(project([split]).titleReceipts[0].bindingStatus,'conflict');
 const foreign=structuredClone(run);
 foreign.checkpoint.modelCalls=[copyCall];
 assert.equal(project([foreign,{...run,id:'another-run'}]).titleReceipts[1].bindingStatus,'unverifiable');
 const swapped=structuredClone(run);
 swapped.output.promptExpertReview.reviewReceipt={...generation,status:'reviewed'};
 assert.equal(project([swapped]).titleReceipts[1].bindingStatus,'unverifiable');
 const mismatched=structuredClone(run);
 mismatched.output.promptExpertReview.reviewReceipt.responseTextHash=review.outputTextHash;
 assert.equal(project([mismatched]).titleReceipts[1].bindingStatus,'conflict');
 const previous=structuredClone(run);
 delete previous.output.promptExpertReview.executionReceipt;
 delete previous.output.promptExpertReview.reviewReceipt;
 assert.deepEqual(project([previous]).titleReceipts,[]);
});

test('图片和视频运行中的实际预审替换对应的预检记录',async()=>{
 const {promptExpertHistory}=await import('../src/prompt-expert-ui.mjs');
 const draft={id:'draft'};
 for(const stage of ['image','video']){
  const plan={id:'plan',stage};
  const audit={id:'current',stage,claudeReview:{model:'auditor'}};
  const run={id:'run',draftId:draft.id,type:'story-'+stage,status:'running',parameters:{promptExpertReview:plan},checkpoint:{promptExpertReview:audit}};
  const rows=promptExpertHistory({runs:[run]},draft,3);
  assert.deepEqual(rows.map(row=>[row.id,row.claudeReview?.model]),[['current','auditor']]);
  const completed={...run,output:{promptExpertReview:{...audit,id:'result',status:'accepted'}}};
  assert.deepEqual(promptExpertHistory({runs:[completed]},draft,3).map(row=>row.id),['result']);
 }
});

test('批量图片按各项审核和执行回执展示，活动任务的远端状态只绑定当前项',async()=>{
 const {promptExpertHistory}=await import('../src/prompt-expert-ui.mjs');
 const draft={id:'draft'},hash='a'.repeat(64),output='b'.repeat(64);
 const review={id:'same',stage:'image',executionReceipt:{phase:'image-generation',model:'first-model',protocol:'compatible',requestId:'first-request',requestHash:hash,outputHash:output,promptCompilerVersion:3}};
 const items=[
  {name:'第一张',status:'succeeded',material:{storyGeneration:{requestId:'first-request',outputSha256:output,promptExpertReview:review,modelExecution:{phase:'completed',providerRequestId:'first-request',submittedModel:'first-model',protocol:'compatible',requestHash:hash,promptSource:{compilerVersion:3}}}},modelCalls:[{model:'only-first-auditor'}]},
  {name:'第二张',status:'running',imagePreflight:{promptExpertReview:{id:'same',stage:'image',claudeReview:{model:'only-second-auditor'}}},modelCalls:[{model:'only-second-auditor'}]},
  {name:'后续',status:'queued',input:{promptExpertReview:{id:'same',stage:'image'}}}
 ];
 const run={id:'batch',draftId:draft.id,type:'story-image',status:'running',parameters:{itemIndex:1,batchItems:items},remote:{model:'second-model',submissionState:'accepted'},checkpoint:{modelCalls:[{model:'root-call'}]}};
 const before=structuredClone(run);
 const rows=promptExpertHistory({runs:[run]},draft,3);
 const [first,second,queued]=[1,2,3].map(index=>rows.find(row=>row.batchIndex===index));
 assert.equal(first.modelEvidence.submission.model,'first-model');
 assert.equal(first.executionReceipt.bindingStatus,'verified');
 assert.deepEqual(first.modelEvidence.modelCalls.map(call=>call.model),['only-first-auditor']);
 assert.equal(second.modelEvidence.submission.model,'second-model');
 assert.equal(second.claudeReview.model,'only-second-auditor');
 assert.equal(queued.modelEvidence.submission,null);
 assert.equal(queued.canRecordDecision,false);
 assert.equal(new Set(rows.map(row=>row.id)).size,3);
 assert.deepEqual(run,before);
});

test('提示词专家面板与模型面板模板可编译，保留无记录状态和动作入口',()=>{
 for(const file of ['src/components/PromptExpertPanel.vue','src/components/WorkflowModels.vue']){
  const filename=path.resolve(__dirname,'..',file);
  const descriptor=sfc.parse(fs.readFileSync(filename,'utf8'),{filename}).descriptor;
  assert.deepEqual(sfc.compileTemplate({id:'prompt-expert-ui',filename,source:descriptor.template.content}).errors,[],file);
  assert.match(descriptor.template.content,/提示词专家|模型/);
 }
});
