const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const sfc=require('@vue/compiler-sfc');

async function load(){return import('../src/prompt-expert-ui.mjs');}

test('缺少运行记录时只保留计划模型，图片和视频明确显示没有提交凭据',async()=>{
 const {normalizePromptExpertReview}=await load();
 const rewrite=normalizePromptExpertReview({stage:'rewrite',model:{name:'text-plan'}});
 assert.equal(rewrite.model.name,'text-plan');
 assert.equal(rewrite.modelEvidence,null);
 for(const stage of ['image','video']){
  const row=normalizePromptExpertReview({stage,model:{name:'planned-model'}});
  assert.equal(row.model.name,'planned-model');
  assert.deepEqual(row.modelEvidence,{showSubmission:true,submission:null,modelCalls:[]});
 }
});

test('图片和视频提交状态按运行快照表述，未知状态不推断为模型执行',async()=>{
 const {normalizePromptExpertReview}=await load();
 for(const [submissionState,stateLabel]of [['submitting','提交意图已登记'],['accepted','服务已接受'],['completed','调用已返回']]){
  const row=normalizePromptExpertReview({stage:'image'},{run:{remote:{model:'sdxl',submissionState}}});
  assert.equal(row.modelEvidence.submission.model,'sdxl');
  assert.equal(row.modelEvidence.submission.stateLabel,stateLabel);
 }
 const unknown=normalizePromptExpertReview({stage:'video'},{run:{remote:{model:'h3',submissionState:'provider-state-unknown'}}});
 assert.equal(unknown.modelEvidence.submission.stateLabel,'提交状态未记录');
 const execution=normalizePromptExpertReview({stage:'image'},{run:{remote:{model:'planned-sdxl',modelExecution:{plannedModel:'planned-sdxl',submittedModel:'submitted-sdxl',returnedModel:'provider-sdxl',phase:'accepted'}}}});
 assert.equal(execution.modelEvidence.submission.model,'submitted-sdxl');
 assert.equal(execution.modelEvidence.submission.returnedModel,'provider-sdxl');
 assert.equal(execution.modelEvidence.submission.stateLabel,'服务已接受');
});

test('辅助调用分别保留能力、请求模型、调用阶段和服务返回模型',async()=>{
 const {normalizePromptExpertReview}=await load();
 const row=normalizePromptExpertReview({stage:'image'},{run:{
  remote:{model:'sdxl',submissionState:'accepted'},
  checkpoint:{modelCalls:[
   {capability:'text',model:'qwen-text',phase:'returned',returnedModel:'qwen-server'},
   {capability:'vision',model:'qwen-vision',phase:'failed',baseUrl:'https://secret.invalid',apiKey:'secret-key',headers:{authorization:'secret'},rawResponse:'secret-body'},
   {},null
  ]}
 }});
 assert.deepEqual(row.modelEvidence.modelCalls,[
  {capability:'text',capabilityLabel:'文本辅助调用',model:'qwen-text',phase:'returned',phaseLabel:'调用已返回',returnedModel:'qwen-server'},
  {capability:'vision',capabilityLabel:'视觉辅助调用',model:'qwen-vision',phase:'failed',phaseLabel:'请求失败',returnedModel:'服务端未报告'}
 ]);
 assert.equal(row.modelEvidence.submission.model,'sdxl');
});

test('裁剪模型证据不泄露敏感字段，也不改写原始运行记录',async()=>{
 const {normalizePromptExpertReview}=await load();
 const run={remote:{model:'sdxl',submissionState:'completed',baseUrl:'https://private.invalid',apiKey:'private-key',headers:{authorization:'private-header'},rawResponse:'private-response'},checkpoint:{modelCalls:[{capability:'text',model:'qwen',phase:'returned',returnedModel:'qwen-server',baseUrl:'private-url',apiKey:'private-key',messages:['private-prompt'],rawResponse:'private-response'}]}};
 const before=JSON.stringify(run);
 const normalized=normalizePromptExpertReview({stage:'image',model:{name:'planned-sdxl',protocol:'comfy'}},{run});
 const evidence=JSON.stringify(normalized.modelEvidence);
 for(const secret of ['private.invalid','private-key','private-header','private-response','private-url','private-prompt','headers','baseUrl','apiKey','rawResponse','messages'])assert(!evidence.includes(secret));
 assert.equal(JSON.stringify(run),before);
});

test('提示词专家面板只渲染归一化白名单并编译模板',()=>{
 const filename=path.resolve(__dirname,'../src/components/PromptExpertPanel.vue');
 const descriptor=sfc.parse(fs.readFileSync(filename,'utf8'),{filename}).descriptor;
 const template=descriptor.template.content;
 assert.deepEqual(sfc.compileTemplate({id:'prompt-expert-model-evidence',filename,source:template}).errors,[]);
 for(const field of ['record.modelEvidence.submission.model','record.modelEvidence.submission.stateLabel','call.capabilityLabel','call.model','call.phaseLabel','call.returnedModel'])assert(template.includes(field));
 for(const field of ['record.executionReceipt.model','record.executionReceipt.protocol','record.executionReceipt.requestId','record.executionReceipt.requestHash','record.executionReceipt.promptHash','record.executionReceipt.outputHash','record.executionReceipt.promptCompilerVersion','record.executionReceipt.skillSources'])assert(template.includes(field));
 assert.match(template,/record\.stage==='voice'\?'模型':'计划模型'/);
 assert.match(template,/不代表已核验服务端实际使用的物理权重/);
 for(const field of ['record.remote','record.checkpoint','record.modelEvidence.submission.baseUrl','record.modelEvidence.submission.apiKey','record.executionReceipt.rawPrompt','record.executionReceipt.apiKey'])assert(!template.includes(field));
});
