const test=require('node:test');
const assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {createService}=require('./support/licensed-service.cjs');
const {memorySecrets}=require('../server/provider-keys.cjs');

const title=JSON.stringify({title:'封面标题',description:'封面描述'});
const metadata=JSON.stringify({title:'发布标题',description:'发布描述',tags:['商品介绍']});
const sha256=value=>createHash('sha256').update(value).digest('hex');

function completion(text,model,id){
 return new Response(JSON.stringify({id,model,choices:[{message:{content:text},finish_reason:'stop'}],usage:{prompt_tokens:10,completion_tokens:10,total_tokens:20}}),{status:200,headers:{'content-type':'application/json'}});
}
function fixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'workflow-prompt-binding-'));
 t.after(()=>{
  const resolved=path.resolve(root);
  assert.equal(path.dirname(resolved),path.resolve(os.tmpdir()));
  assert(path.basename(resolved).startsWith('workflow-prompt-binding-'));
  fs.rmSync(resolved,{recursive:true,force:true});
 });
 const secrets=memorySecrets();
 const service=createService(root,secrets);
 service.media.probe=async()=>({streams:[{codec_type:'video'},{codec_type:'audio'}]});
 const draft=service.store.draft();
 Object.assign(draft,{sourceText:'这是一段用于生成封面标题和发布信息的中文文案。',rewrite:'这是一段用于生成封面标题和发布信息的中文文案。',finalText:'这是一段用于生成封面标题和发布信息的中文文案。',confirmed:true});
 Object.assign(draft.cover,{title:'',assetId:''});
 Object.assign(draft.publish,{title:'',description:'',tags:[]});
 const provider=service.store.data.settings.provider;
 Object.assign(provider,{baseUrl:'https://legacy.workflow.invalid/v1',model:'legacy-model',textProtocol:'compatible',textRoles:{enabled:true,copy:{baseUrl:'https://copy.workflow.invalid/v1',model:'doubao-workflow'},review:{baseUrl:'https://review.workflow.invalid/v1',model:'gemini-workflow'},reasoning:{baseUrl:'https://reasoning.workflow.invalid/v1',model:'claude-workflow'}}});
 service.store.save();
 return {service,draft};
}
function configure(f){
 return f.service.invoke('saveSettings',{...f.service.store.data.settings,capabilityKeys:{textCopy:'copy-secret',textReview:'review-secret',textReasoning:'reasoning-secret'}});
}
function installProvider(t,{failReview=false,metadataText=metadata}={}){
 const calls=[];
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  const body=JSON.parse(options.body),host=new URL(url).hostname;
  calls.push({host,body,requestHash:sha256(options.body)});
  if(host==='copy.workflow.invalid'){
   const content=body.response_format.json_schema.schema.properties.tags?metadataText:title;
   return completion(content,'doubao-workflow','copy-'+calls.length);
  }
  if(host==='review.workflow.invalid'){
   const input=body.messages.find(message=>message.role==='user').content;
   const original=[metadataText,title].find(value=>input.includes(value));
   assert(original,'审核请求必须包含实际初稿');
   const result=failReview?'审核返回了非 JSON 正文':JSON.stringify({optimizedText:original,issues:[],changes:[]});
   return completion(result,'gemini-workflow','review-'+calls.length);
  }
  throw Error('未声明的测试地址：'+host);
 });
 return calls;
}
function asset(service,name,type){
 const file=path.join(service.store.root,name);fs.writeFileSync(file,'隔离测试素材');return service.store.addAsset(file,{type});
}

async function startReadyWorkflow(f,{generateTitle=false}={}){
 const video=asset(f.service,'workflow-result.mp4','video'),cover=asset(f.service,'workflow-cover.jpg','image');
 Object.assign(f.draft.edit,{sourceId:video.id,resultId:video.id});
 Object.assign(f.draft.video,{assetId:video.id});
 if(generateTitle){
  const {width,height}=(await import('../server/cover-size.mjs')).coverSize(f.draft.cover.scene);
  f.service.media.probe=async()=>({streams:[{codec_type:'video',width,height}]});
  f.service.renderCover=async()=>`data:image/png;base64,${Buffer.alloc(128).toString('base64')}`;
  f.draft.cover.backgroundId=cover.id;
 }else{
  Object.assign(f.draft.cover,{title:'已有封面标题',assetId:cover.id});
 }
 f.service.store.save();
 const job=await f.service.invoke('startWorkflow',{id:f.draft.id,mode:'background'});
 for(let i=0;i<300;i++){
  const current=f.service.store.data.workflowJobs.find(item=>item.id===job.id);
  if(current&&!['queued','running','stopping'].includes(current.status))return current;
  await new Promise(resolve=>setTimeout(resolve,5));
 }
 throw Error('等待自动流程结束超时');
}
function verifyReceipt(run,calls,output,offset=0){
 const audit=run?.output?.promptExpertReview;
 assert(audit?.executionReceipt,'缺少生成回执');
 assert(audit?.reviewReceipt,'缺少审核回执');
 assert.deepEqual(calls.map(call=>call.body.model),['doubao-workflow','gemini-workflow']);
 const requests=run.checkpoint.modelCalls;
 assert.deepEqual(requests.map(call=>call.role),['copy','review']);
 for(const [index,receipt] of [audit.executionReceipt,audit.reviewReceipt].entries()){
  const request=calls[index],record=requests[index];
  const [system,user]=request.body.messages.map(message=>message.content);
  const schema=request.body.response_format.json_schema.schema;
  const promptHash=sha256(JSON.stringify({system,user,schema}));
  assert.equal(record.requestHash,request.requestHash);
  assert.equal(record.promptSource.promptHash,promptHash);
  assert.equal(receipt.model,request.body.model);
  assert.equal(receipt.protocol,'compatible');
  assert.equal(receipt.requestId,`${record.role}-${offset+index+1}`);
  assert.equal(receipt.promptHash,promptHash);
 }
 assert.equal(audit.executionReceipt.outputTextHash,sha256(output));
 assert.equal(requests[0].outputTextHash,audit.executionReceipt.outputTextHash);
 const reviewResponse=JSON.stringify({optimizedText:output,issues:[],changes:[]});
 assert.equal(requests[1].outputTextHash,sha256(reviewResponse));
 assert.equal(audit.reviewReceipt.responseTextHash,requests[1].outputTextHash);
 assert.equal(audit.reviewReceipt.outputTextHash,sha256(output));
 assert.equal(run.checkpoint.promptExpertReview.reviewReceipt.responseTextHash,requests[1].outputTextHash);
 assert.equal(audit.reviewReceipt.status,'reviewed');
 assert.equal(audit.qualityGate.passed,false);
 assert(audit.qualityGate.needs.includes('待人工质量复核'));
 assert.deepEqual(run.parameters.promptExpertReview,audit);
}

test('手动标题入口保存实际生成与审核回执',async t=>{
 const f=fixture(t);await configure(f);const calls=installProvider(t);
 const result=await f.service.invoke('text',{id:f.draft.id,kind:'title'});
 assert.equal(result.text,'封面标题');
 verifyReceipt(f.service.store.data.runs.find(item=>item.type==='title'),calls,title);
});

test('自动流程生成封面标题和发布信息，各自保存实际生成与审核回执后进入待发布',async t=>{
 const f=fixture(t);await configure(f);const calls=installProvider(t);
 const current=await startReadyWorkflow(f,{generateTitle:true});
 assert.equal(current.status,'awaiting_publish',current.error);
 assert.equal(calls.length,4);
 verifyReceipt(f.service.store.data.runs.find(item=>item.type==='title'),calls.slice(0,2),title);
 verifyReceipt(f.service.store.data.runs.find(item=>item.type==='publish-metadata'),calls.slice(2),metadata,2);
 const draft=f.service.store.draft(f.draft.id);
 assert.equal(draft.cover.title,'封面标题');
 assert.equal(draft.publish.title,'发布标题');
 assert.equal(draft.publish.videoId,draft.edit.resultId);
 assert.equal(draft.publish.coverId,draft.cover.assetId);
 assert.equal(f.service.store.data.publishRecords.length,0);
});

test('发布信息审核返回无效正文时保留初稿并阻断流程',async t=>{
 const f=fixture(t);await configure(f);const calls=installProvider(t,{failReview:true});
 const current=await startReadyWorkflow(f);
 assert.equal(current.status,'failed');
 assert.match(current.error,/审核未通过/);
 assert.equal(current.stages.find(stage=>stage.key==='metadata').status,'failed');
 const run=f.service.store.data.runs.find(item=>item.type==='publish-metadata');
 assert.equal(run.status,'failed');
 assert.equal(run.failureOutput.copyReview.originalText,metadata);
 assert.equal(run.failureOutput.copyReview.status,'failed');
 assert.equal(f.service.store.draft(f.draft.id).publish.title,'');
 assert.equal(f.service.store.data.publishRecords.length,0);
 assert.deepEqual(calls.map(call=>call.body.model),['doubao-workflow','gemini-workflow']);
});

test('模型返回空发布标题时，子任务和自动流程都失败并保留两份回执',async t=>{
 const f=fixture(t);await configure(f);
 const metadataText=JSON.stringify({title:'',description:'发布描述',tags:['商品介绍']});
 installProvider(t,{metadataText});
 const current=await startReadyWorkflow(f);
 const run=f.service.store.data.runs.find(item=>item.type==='publish-metadata');
 assert.equal(current.status,'failed');
 assert.equal(run.status,'failed');
 assert.match(run.error,/格式不完整/);
 assert.equal(run.failureOutput.promptExpertReview.executionReceipt.outputTextHash,sha256(metadataText));
 assert.equal(run.failureOutput.promptExpertReview.reviewReceipt.status,'reviewed');
 assert.equal(f.service.store.draft(f.draft.id).publish.title,'');
});

test('发布初稿或审核缺少调用凭证时，正文可供人工检查，审计保留待核对状态',async t=>{
 for(const missingRole of ['copy','review']){
  await t.test(missingRole,async t=>{
   const f=fixture(t);await configure(f);
   const calls=installProvider(t);
   const text=f.service.providers.text.bind(f.service.providers);
   f.service.providers.text=async(...args)=>{
    const result=await text(...args);
    if(args[3]?.role===missingRole)delete result.modelExecution;
    return result;
   };
   const job=await startReadyWorkflow(f);
   const run=f.service.store.data.runs.find(item=>item.type==='publish-metadata');
   assert.equal(job.status,'awaiting_publish',job.error);
   assert.equal(run.status,'succeeded');
   assert.equal(run.output.copyReview.originalText,metadata);
   const review=run.output.promptExpertReview;
   assert.equal(review[missingRole==='copy'?'executionReceipt':'reviewReceipt'],undefined);
   assert(review.qualityGate.needs.includes('待确认模型真实执行'));
   assert.equal(review.qualityGate.evidence.modelExecuted,false);
   assert.equal(f.service.store.draft(f.draft.id).publish.title,'发布标题');
   assert.equal(f.service.store.data.publishRecords.length,0);
   assert.equal(calls.length,2);
  });
 }
});
