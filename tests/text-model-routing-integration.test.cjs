const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createService}=require('./support/licensed-service.cjs');
const {memorySecrets}=require('../server/provider-keys.cjs');

const scopes=['textCopy','textReview','textReasoning'];
const roleSettings=()=>({
 enabled:true,
 copy:{baseUrl:'https://copy.integration.invalid/v1',model:'doubao-integration',maxTokens:''},
 review:{baseUrl:'https://review.integration.invalid/v1',model:'gemini-integration',maxTokens:''},
 reasoning:{baseUrl:'https://reasoning.integration.invalid/v1',model:'claude-integration',maxTokens:''}
});
const copyValue=()=>({candidates:[
 {text:'先把常用的笔分类，再按习惯放入收纳盒的分格，拿完后放回原位。'},
 {text:'桌面小件可以先分组，把常用文具收进盒内，再给其他物品另找位置。'},
 {text:'整理前先看看文具的类别，按平时的拿取习惯把它们分开收进盒内。'}
]});
const optimizedValue=()=>({candidates:[
 {text:'常用的笔先分好类，再按习惯放进收纳盒的分格，拿完后放回原位。'},
 {text:'桌面小件先分组，把常用文具收进盒内，再给其他物品另找位置。'},
 {text:'先看文具有哪些类别，再按平时的拿取习惯，把它们分开收进盒内。'}
]});
function jsonResponse(value,status=200){return new Response(JSON.stringify(value),{status,headers:{'content-type':'application/json'}});}
function completion(text,model,id='request-integration'){
 return jsonResponse({id,model,choices:[{message:{content:text},finish_reason:'stop'}],usage:{prompt_tokens:30,completion_tokens:40,total_tokens:70}});
}
function fixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'text-routing-integration-'));
 const previous=new Set(process.listeners('exit')),secrets=memorySecrets(),service=createService(root,secrets);
 t.after(()=>{
  for(const listener of process.listeners('exit'))if(!previous.has(listener))process.removeListener('exit',listener);
  const resolved=path.resolve(root),temporary=path.resolve(os.tmpdir());
  assert(path.dirname(resolved)===temporary&&path.basename(resolved).startsWith('text-routing-integration-'));
  fs.rmSync(resolved,{recursive:true,force:true});
 });
 const draft=service.store.draft();
 Object.assign(draft,{template:'default',sourceText:'保留的原始文案。',rewrite:'保留的手写稿。',finalText:'保留的已确认稿。',confirmed:true,wordLimit:'35'});
 Object.assign(draft.marketing,{name:'分格收纳盒',selling:'有分格，可整理文具'});
 draft.copyStudio={marketing:{candidates:{id:'old-batch',items:[{text:'保留的旧候选'}]}}};
 service.store.data.prompts.find(item=>item.id==='default').model='old-template-model';
 service.store.save();
 const keys=Object.fromEntries(scopes.map((scope,index)=>[scope,'integration-only-secret-'+index+'-'+scope]));
 return {root,service,secrets,keys,id:draft.id};
}
async function configure(f,roles=roleSettings(),keys=f.keys){
 const input=structuredClone(f.service.store.data.settings);
 input.provider={...input.provider,textProtocol:'compatible',baseUrl:'https://legacy.integration.invalid/v1',model:'old-text-model',textMaxTokens:'4096',textRoles:roles};
 await f.service.invoke('saveSettings',{...input,capabilityKeys:keys});
}
function mockChain(t,f,{review,copy,onCopy,preflight}={}){
 const seen=[];
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  const body=JSON.parse(options.body),headers=options.headers,host=new URL(url).hostname;
  seen.push({url,body,authorization:headers.Authorization,redirect:options.redirect});
  if(host==='copy.integration.invalid'||host==='new-copy.integration.invalid'){
   assert.equal(headers.Authorization,'Bearer '+f.keys.textCopy);
   assert.equal(body.model,f.service.store.data.settings.provider.textRoles.copy.model);
   await onCopy?.();
   return copy?copy(body):completion(JSON.stringify(copyValue()),'doubao-served','copy-request-integration');
  }
  if(host==='review.integration.invalid'){
   assert.equal(headers.Authorization,'Bearer '+f.keys.textReview);
   assert.equal(body.model,'gemini-integration');
   if(!seen.some(row=>row.body.model==='doubao-integration')){
    assert(body.messages.some(message=>message.content.includes('分格收纳盒')));
    return completion(JSON.stringify({issues:[],warnings:[],suggestions:[],score:95,approved:true,summary:'提示词明确',...preflight}),'gemini-served','preflight-request-integration');
   }
   assert(body.messages.some(message=>message.content.includes(JSON.stringify(copyValue()))));
   return review?review(body):completion(JSON.stringify({optimizedText:JSON.stringify(optimizedValue()),issues:[],changes:['调整开头和句序。']}),'gemini-served','review-request-integration');
  }
  throw Error('禁止访问未声明的测试地址：'+host);
 });
 return seen;
}
const generate=f=>f.service.invoke('copyCandidates',{id:f.id,kind:'marketing'});
function assertNoKeys(value,keys){
 const serialized=typeof value==='string'?value:JSON.stringify(value);
 for(const secret of Object.values(keys))assert(!serialized.includes(secret),'对外状态或磁盘泄露了测试密钥');
}

test('saveSettings保存三角色与独立密钥，既有草稿和全局模型配置保持完整',async t=>{
 const f=fixture(t),before=structuredClone(f.service.store.data.drafts);
 await configure(f);
 assert.deepEqual(f.service.store.data.drafts,before);
 const state=await f.service.invoke('state'),persisted=JSON.parse(fs.readFileSync(f.service.store.file,'utf8'));
 assert.deepEqual(persisted.settings.provider.textRoles,roleSettings());
 assert.equal(persisted.settings.provider.model,'old-text-model');
 for(const scope of scopes){assert.equal(await f.secrets.getScoped(scope),f.keys[scope]);assert.equal(state.capabilityKeyConfigured[scope],true);}
 assertNoKeys(state,f.keys);assertNoKeys(persisted,f.keys);
});

test('切换审核为同一网关的Claude推理模型时，可在主进程复用已保存密钥',async t=>{
 const f=fixture(t),roles=roleSettings();
 roles.review.baseUrl=roles.reasoning.baseUrl;
 roles.reasoning.protocol='anthropic';
 await configure(f,roles);
 const before=await f.service.invoke('state');
 const settings=structuredClone(before.settings);
 settings.provider.textRoles.review={...roles.reasoning};
 await f.service.invoke('saveSettings',{...settings,reuseReasoningKeyForReview:true});
 const state=await f.service.invoke('state');
 assert.deepEqual(state.settings.provider.textRoles.review,state.settings.provider.textRoles.reasoning);
 assert.deepEqual(state.settings.provider.textRoles.copy,before.settings.provider.textRoles.copy);
 assert.deepEqual(state.settings.usageLimits,before.settings.usageLimits);
 assert.equal(await f.secrets.getScoped('textReview'),f.keys.textReasoning);
 assert.equal(await f.secrets.getScoped('textReasoning'),f.keys.textReasoning);
 assertNoKeys(state,f.keys);
});

test('复用Claude密钥时拒绝改换推理网关或同时提交审核密钥',async t=>{
 const f=fixture(t),roles=roleSettings();
 roles.review.baseUrl=roles.reasoning.baseUrl;
 roles.reasoning.protocol='anthropic';
 await configure(f,roles);
 const state=await f.service.invoke('state');
 const redirect=structuredClone(state.settings);
 redirect.provider.textRoles.reasoning.baseUrl='https://another.integration.invalid/v1';
 redirect.provider.textRoles.review={...redirect.provider.textRoles.reasoning};
 await assert.rejects(f.service.invoke('saveSettings',{...redirect,reuseReasoningKeyForReview:true}),/只能复用已保存的Claude接入/);
 const settings=structuredClone(state.settings);
 settings.provider.textRoles.review={...roles.reasoning};
 await assert.rejects(f.service.invoke('saveSettings',{...settings,reuseReasoningKeyForReview:true,capabilityKeys:{textReview:'conflict'}}),/不能同时填写审核密钥/);
 assert.deepEqual((await f.service.invoke('state')).settings,state.settings);
 assert.equal(await f.secrets.getScoped('textReview'),f.keys.textReview);
});

test('启用模型链允许只配置豆包和Gemini，Claude缺失时不要求推理密钥',async t=>{
 const f=fixture(t),roles=roleSettings();
 roles.reasoning={baseUrl:'',model:'',maxTokens:''};
 const keys={textCopy:f.keys.textCopy,textReview:f.keys.textReview};
 await configure(f,roles,keys);
 assert.equal(f.service.store.data.settings.provider.textRoles.enabled,true);
 assert.equal(f.service.store.data.settings.provider.textRoles.reasoning.model,'');
 assert.equal(await f.secrets.getScoped('textReasoning'),'');
});

test('缺少密钥可先保存停用的云端角色，填好独立密钥后才允许启用',async t=>{
 const f=fixture(t),roles={...roleSettings(),enabled:false};
 await configure(f,roles,{});
 assert.deepEqual(JSON.parse(fs.readFileSync(f.service.store.file,'utf8')).settings.provider.textRoles,roles);
 assert.equal(f.service.store.data.settings.provider.model,'old-text-model');
 const enabled={...roles,enabled:true};
 await assert.rejects(configure(f,enabled,{}),/缺少独立服务密钥/);
 await configure(f,enabled,f.keys);
 const state=await f.service.invoke('state');
 assert.equal(state.settings.provider.textRoles.enabled,true);
 for(const scope of scopes)assert.equal(state.capabilityKeyConfigured[scope],true);
});

test('真实营销候选入口先预审，再生成和审核，只保存优化候选',async t=>{
 const f=fixture(t);await configure(f);const before=structuredClone(f.service.store.draft(f.id)),seen=mockChain(t,f);
 const result=await generate(f);
 assert.deepEqual(seen.map(row=>new URL(row.url).hostname),['review.integration.invalid','copy.integration.invalid','review.integration.invalid']);
 assert.deepEqual(seen.map(row=>row.body.model),['gemini-integration','doubao-integration','gemini-integration']);
 assert(seen.every(row=>row.redirect==='error'));
 const copyPrompt=JSON.stringify(seen[1].body);
 const reviewPrompt=JSON.stringify(seen[2].body);
 for(const angle of ['场景切入','特点切入','操作切入']){
  assert(copyPrompt.includes(angle),`出稿请求缺少${angle}`);
  assert(reviewPrompt.includes(angle),`审核请求缺少${angle}`);
 }
 assert(reviewPrompt.includes('保留各自的开头、正文重点和收束方式'));
 assert.deepEqual(result.candidates.items.map(item=>item.text),optimizedValue().candidates.map(item=>item.text));
 assert.equal(result.copyReview.originalText,JSON.stringify(copyValue()));
 assert.equal(result.copyReview.optimizedText,JSON.stringify(optimizedValue()));
 assert.equal(result.copyReview.qualityAccepted,false);
 const current=f.service.store.draft(f.id);
 for(const key of ['sourceText','rewrite','finalText','confirmed'])assert.deepEqual(current[key],before[key]);
 assert.equal(current.copyStudio.marketing.candidates.id,result.candidates.id);
 const run=f.service.store.data.runs[0];
 assert.equal(run.status,'succeeded');
 assert.equal(run.output.promptExpertReview.claudeRecommendation.action,'approve');
 assert.deepEqual(run.checkpoint.modelCalls.map(row=>[row.role,row.model,row.returnedModel,row.phase]),[
  ['review','gemini-integration','gemini-served','returned'],
  ['copy','doubao-integration','doubao-served','returned'],
  ['review','gemini-integration','gemini-served','returned']
 ]);
 assertNoKeys(await f.service.invoke('state'),f.keys);assertNoKeys(fs.readFileSync(f.service.store.file,'utf8'),f.keys);
});

test('营销候选预审明确拒绝时只调用审核角色并保留旧稿',async t=>{
 const f=fixture(t);await configure(f);
 const before=structuredClone(f.service.store.draft(f.id));
 const seen=mockChain(t,f,{preflight:{approved:false,score:55,summary:'商品事实不足'}});
 await assert.rejects(generate(f),/提示词专家审查未通过/);
 assert.deepEqual(seen.map(row=>row.body.model),['gemini-integration']);
 assert.deepEqual(f.service.store.draft(f.id),before);
 assert.equal(f.service.store.data.runs[0].failureOutput.promptExpertReview.claudeReview.review.approved,false);
});

test('历史模型UI保留三个阶段的角色及实际模型，不按后来设置重写旧记录',async t=>{
 const f=fixture(t);await configure(f);mockChain(t,f);await generate(f);
 const next=roleSettings();next.copy.model='future-doubao-model';next.review.model='future-gemini-model';
 await configure(f,next,{});
 const {promptExpertHistory}=await import('../src/prompt-expert-ui.mjs');
 const history=promptExpertHistory(f.service.store.state(),f.service.store.draft(f.id),0);
 const row=history.find(item=>item.runId===f.service.store.data.runs[0].id);
 assert(row?.modelEvidence);
 assert.deepEqual(row.modelEvidence.modelCalls.map(call=>call.role),['review','copy','review']);
 assert.deepEqual(row.modelEvidence.modelCalls.map(call=>call.model),['gemini-integration','doubao-integration','gemini-integration']);
 assert.deepEqual(row.modelEvidence.modelCalls.map(call=>call.returnedModel),['gemini-served','doubao-served','gemini-served']);
 assert.doesNotMatch(JSON.stringify(row.modelEvidence),/future-doubao-model|future-gemini-model/);
 assertNoKeys(row.modelEvidence,f.keys);
});

test('实际封面标题先创作再审稿，风险检查只调用推理模型',async t=>{
 const f=fixture(t);await configure(f);
 const seen=[],title={title:'桌面文具怎么整理',description:''};
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  const {model}=JSON.parse(options.body);seen.push(model);
  if(model==='doubao-integration')return completion(JSON.stringify(title),model);
  if(model==='gemini-integration')return completion(JSON.stringify({optimizedText:JSON.stringify(title),issues:[],changes:[]}),model);
  if(model==='claude-integration')return completion('没有发现具体风险陈述。',model);
  throw Error('测试请求发送到了旧模型或未知模型');
 });
 const cover=await f.service.invoke('text',{id:f.id,kind:'title'});
 assert.equal(cover.text,title.title);assert.equal(cover.copyReview.status,'reviewed');
 const legal=await f.service.invoke('text',{id:f.id,kind:'legal'});
 assert.equal(legal.text,'没有发现具体风险陈述。');assert.equal(legal.copyReview,undefined);
 assert.deepEqual(seen,['doubao-integration','gemini-integration','claude-integration']);
});

test('文案任务保留提示词预审、初稿和成稿审核三次实际调用',async t=>{
 const f=fixture(t);
 await configure(f);
 Object.assign(f.service.store.draft(f.id).topic,{industry:'桌面收纳'});
 const draftText='先按用途把文具分组，再放进收纳盒。';
 const optimizedText='常用文具按用途分组，再放进收纳盒。';
 const replies=[
  completion(JSON.stringify({issues:[],warnings:[],suggestions:[],score:95,approved:true,summary:'提示词明确'}),'gemini-served','preflight-id'),
  completion(draftText,'doubao-served','copy-id'),
  completion(JSON.stringify({optimizedText,issues:[],changes:['调整开头']}),'gemini-served','review-id')
 ];
 const requests=[];
 t.mock.method(globalThis,'fetch',async(_url,options)=>{
  requests.push(options.body);
  assert(replies.length,'出现额外模型调用');
  return replies.shift();
 });
 const result=await f.service.invoke('text',{id:f.id,kind:'topic'});
 assert.equal(result.text,optimizedText);
 assert.deepEqual(requests.map(body=>JSON.parse(body).model),['gemini-integration','doubao-integration','gemini-integration']);
 const run=JSON.parse(fs.readFileSync(f.service.store.file,'utf8')).runs[0];
 assert.deepEqual(run.checkpoint.modelCalls.map(({role,returnedModel,phase})=>[role,returnedModel,phase]),[
  ['review','gemini-served','returned'],
  ['copy','doubao-served','returned'],
  ['review','gemini-served','returned']
 ]);
 const hash=text=>require('node:crypto').createHash('sha256').update(text).digest('hex');
 const reviewRequest=JSON.parse(requests[2]);
 const [system,user]=reviewRequest.messages.map(message=>message.content);
 const reviewSchema=reviewRequest.response_format.json_schema.schema;
 const auditCall=run.checkpoint.modelCalls[2];
 assert.equal(auditCall.promptVersion,'copy-review-prompt-v1');
 assert.deepEqual(auditCall.skillSources,[]);
 assert.equal(auditCall.requestHash,hash(requests[2]));
 assert.equal(auditCall.promptSource.promptHash,hash(JSON.stringify({system,user,schema:reviewSchema})));
 assert.equal(auditCall.requestId,'review-id');
 assert.equal(result.copyReview.requestHash,auditCall.requestHash);
 assert.equal(result.copyReview.promptHash,auditCall.promptSource.promptHash);
 const audit=run.output.promptExpertReview;
 assert.equal(audit.executionReceipt.model,'doubao-served');
 assert.equal(audit.executionReceipt.requestId,'copy-id');
 assert.equal(audit.executionReceipt.outputTextHash,hash(draftText));
 assert.deepEqual(audit.optimizationReceipt,{
  phase:'rewrite-optimization',model:'gemini-served',protocol:'compatible',
  requestId:'review-id',outputTextHash:hash(optimizedText)
 });
 assert.equal(audit.qualityGate.evidence.outputHash,hash(optimizedText));
 assert.equal(audit.qualityGate.passed,false);
 assertNoKeys(run,f.keys);
});

test('Gemini HTTP错误即使回显密钥也不泄露，旧候选和正文全部保留',async t=>{
 const f=fixture(t);await configure(f);const before=structuredClone(f.service.store.draft(f.id));
 const seen=mockChain(t,f,{review:()=>jsonResponse({error:{message:'echo '+f.keys.textReview}},401)});
 let failed;
 await assert.rejects(generate(f),error=>{failed=error;assert.match(error.message,/HTTP 401/);return true;});
 assert.equal(seen.length,3);assert.deepEqual(f.service.store.draft(f.id),before);
 const run=f.service.store.data.runs[0];
 assert.equal(run.status,'failed');assert.equal(run.output,undefined);
 assert.equal(run.failureOutput.copyReview.originalText,JSON.stringify(copyValue()));
 assert.equal(run.failureOutput.copyReview.phase,'request');
 assert.deepEqual(run.checkpoint.modelCalls.map(row=>[row.role,row.phase]),[['review','returned'],['copy','returned'],['review','failed']]);
 assertNoKeys({message:failed.message,evidence:failed.evidence,state:await f.service.invoke('state')},f.keys);
 assertNoKeys(fs.readFileSync(f.service.store.file,'utf8'),f.keys);
});

test('审核截断回包在错误证据与历史中隐藏当前服务密钥，不伪造成功输出',async t=>{
 const f=fixture(t);await configure(f);const before=structuredClone(f.service.store.draft(f.id));
 mockChain(t,f,{review:()=>jsonResponse({
  id:'echo-'+f.keys.textReview,model:'gemini-'+f.keys.textReview,
  choices:[{message:{content:'未完成的审核稿 '+f.keys.textReview},finish_reason:'length'}],
  usage:{prompt_tokens:30,completion_tokens:40,total_tokens:70}
 })});
 let failed;
 await assert.rejects(generate(f),error=>{failed=error;return true;});
 const run=f.service.store.data.runs[0];
 assert.equal(run.status,'failed');assert.equal(run.output,undefined);
 assert.deepEqual(f.service.store.draft(f.id),before);
 assertNoKeys({message:failed.message,evidence:failed.evidence,run,state:await f.service.invoke('state')},f.keys);
 assertNoKeys(fs.readFileSync(f.service.store.file,'utf8'),f.keys);
});

test('角色服务跨域改址拒绝复用旧密钥，拒绝时磁盘配置和凭据均不变',async t=>{
 const f=fixture(t);await configure(f);
 const before=structuredClone(f.service.store.data.settings),disk=fs.readFileSync(f.service.store.file),next=roleSettings();
 next.copy.baseUrl='https://new-copy.integration.invalid/v1';
 await assert.rejects(configure(f,next,{}),/服务域名改变/);
 assert.deepEqual(f.service.store.data.settings,before);assert(fs.readFileSync(f.service.store.file).equals(disk));
 for(const scope of scopes)assert.equal(await f.secrets.getScoped(scope),f.keys[scope]);
});

test('角色跨域改址显式配置新密钥后才允许生成，新密钥只发送给新地址',async t=>{
 const f=fixture(t);await configure(f);
 const next=roleSettings(),previous=f.keys.textCopy;next.copy.baseUrl='https://new-copy.integration.invalid/v1';
 f.keys.textCopy='integration-only-new-copy-secret';
 await configure(f,next,{textCopy:f.keys.textCopy});
 const seen=mockChain(t,f);await generate(f);
 assert.equal(new URL(seen[1].url).hostname,'new-copy.integration.invalid');
 assert.equal(seen[1].authorization,'Bearer '+f.keys.textCopy);
 assert(seen.every(row=>row.authorization!=='Bearer '+previous));
});

test('豆包执行期间修改角色配置后不提交Gemini旧审核，也不覆盖当前旧候选',async t=>{
 const f=fixture(t);await configure(f);const before=structuredClone(f.service.store.draft(f.id));
 const seen=mockChain(t,f,{onCopy:async()=>{
  const next=roleSettings();next.review.model='later-gemini-model';await configure(f,next,{});
 }});
 const result=await generate(f);
 assert.equal(seen.length,2);assert.equal(result.stale,true);
 assert.equal(result.copyReview,undefined);assert.deepEqual(f.service.store.draft(f.id),before);
});
