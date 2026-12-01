const test=require('node:test'),assert=require('node:assert/strict');
const {Providers}=require('../server/providers.cjs');
const {normalizeTextRoles,textRoleConfig}=require('../server/text-model-routing.mjs');

const roleSettings=()=>({
 enabled:true,
 copy:{baseUrl:'https://copy.transport.invalid/v1',model:'doubao-transport'},
 review:{baseUrl:'https://review.transport.invalid/v1',model:'gemini-transport'},
 reasoning:{baseUrl:'https://reasoning.transport.invalid/v1',model:'claude-transport'}
});
const requestOptions=role=>({role,textRolesSnapshot:roleSettings()});
function fixture({roles=roleSettings(),legacyLimit='128',protocol='compatible',result}={}){
 const config={baseUrl:'https://legacy.transport.invalid/v1',model:'legacy-transport',textProtocol:protocol,textMaxTokens:legacyLimit,textRoles:roles};
 const provider=new Providers({data:{settings:{provider:config}}},null,{}),calls=[],checkpoints=[],settlements=[];
 provider.headers=async scope=>({Authorization:'Bearer transport-fixture-'+scope});
 provider.request=async(url,options)=>{
  calls.push({url,body:JSON.parse(options.body),redirect:options.redirect});
  return {json:async()=>result??{id:'transport-request',model:'served-transport',choices:[{message:{content:'完整的中文测试正文。'},finish_reason:'stop'}],usage:{prompt_tokens:10,completion_tokens:20,total_tokens:30}}};
 };
 provider.usageGuard={reserve:()=>({id:'fixture-ticket'}),succeed:(ticket,usage)=>{settlements.push({status:'succeeded',usage});return {local:true};},fail:(ticket,details)=>settlements.push({status:'failed',...details})};
 const ctx={checkpoint:patch=>checkpoints.push(structuredClone(patch))};
 return {provider,calls,checkpoints,settlements,ctx,config};
}

test('角色输出上限规范化为空或十进制字符串，保留三角色独立设置',()=>{
 const roles=roleSettings();roles.copy.maxTokens=64;roles.review.maxTokens=' 8192 ';roles.reasoning.maxTokens=32768;
 const normalized=normalizeTextRoles(roles);
 assert.equal(normalized.copy.maxTokens,'64');assert.equal(normalized.review.maxTokens,'8192');assert.equal(normalized.reasoning.maxTokens,'32768');
 assert.equal(textRoleConfig({textRoles:roles},'review').maxTokens,'8192');
 for(const role of ['copy','review','reasoning'])assert.equal(normalizeTextRoles(roleSettings())[role].maxTokens,'');
 const blank=roleSettings();blank.copy.maxTokens='  ';assert.equal(normalizeTextRoles(blank).copy.maxTokens,'');
});

test('角色输出上限拒绝越界、小数、非数值类型及带换行输入',()=>{
 for(const value of [0,63,32769,64.5,NaN,Infinity,null,true,[],{},'64.5','1e3','0x100','abc','64\n','-64']){
  const roles=roleSettings();roles.copy.maxTokens=value;
  assert.throws(()=>normalizeTextRoles(roles),/输出上限/,String(value));
 }
 const roles=roleSettings();roles.enabled=false;roles.review.maxTokens='32769';
 assert.throws(()=>normalizeTextRoles(roles),/文案审核输出上限/);
});

for(const role of ['copy','review','reasoning']){
 test(role+'角色显式长稿预算不受旧全局上限影响',async()=>{
  const f=fixture();const result=await f.provider.text('系统','资料',f.ctx,{...requestOptions(role),maxTokens:12000});
  assert.equal(f.calls.length,1);assert.equal(f.calls[0].body.max_tokens,12000);
  assert.equal(f.calls[0].body.model,roleSettings()[role].model);assert.equal(f.calls[0].redirect,'error');
  assert.equal(result.request.parameters.max_tokens,12000);assert.equal(result.request.role,role);
  assert.equal(f.settlements[0].status,'succeeded');
 });
}

test('角色使用各自上限与调用预算中的较小值，缺省不继承旧全局值',async()=>{
 const roles=roleSettings();roles.copy.maxTokens='4096';roles.review.maxTokens='16384';roles.reasoning.maxTokens='8000';
 const f=fixture({roles,legacyLimit:'64'});
 for(const [role,requested,expected] of [['copy',12000,4096],['review',12000,12000],['reasoning',undefined,8000]]){
  await f.provider.text('系统','资料',f.ctx,{role,...(requested===undefined?{}:{maxTokens:requested})});
  assert.equal(f.calls.at(-1).body.max_tokens,expected);
 }
 const defaulted=fixture({legacyLimit:'32768'});await defaulted.provider.text('系统','资料',defaulted.ctx,{role:'review'});
 assert.equal(defaulted.calls[0].body.max_tokens,2048);
 const oldInvalid=fixture({legacyLimit:'无效旧值'});await oldInvalid.provider.text('系统','资料',oldInvalid.ctx,{role:'copy',maxTokens:6000});
 assert.equal(oldInvalid.calls[0].body.max_tokens,6000);
});

test('角色缺省上限的旧快照继续可用，变更独立上限后拒绝旧快照',async()=>{
 const f=fixture();await f.provider.text('系统','资料',f.ctx,requestOptions('copy'));
 f.config.textRoles.copy.maxTokens='4096';
 await assert.rejects(f.provider.text('系统','资料',f.ctx,requestOptions('copy')),/配置已变化/);
 assert.equal(f.calls.length,1);
});

test('未启用角色的兼容与Ollama请求仍遵守旧全局上限',async()=>{
 for(const protocol of ['compatible','ollama']){
  const roles=roleSettings();roles.enabled=false;roles.copy.maxTokens='8192';
  const result=protocol==='ollama'?{message:{content:'完整正文'},done_reason:'stop'}:undefined;
  const f=fixture({roles,protocol,legacyLimit:'512',result});
  await f.provider.text('系统','资料',f.ctx,{role:'copy',maxTokens:6000});
  assert.equal(protocol==='ollama'?f.calls[0].body.options.num_predict:f.calls[0].body.max_tokens,512);
  assert.equal(f.calls[0].body.model,'legacy-transport');
 }
});

for(const finishReason of ['content_filter','tool_calls','function_call','max_tokens','error',null,'',false,10]){
 test('角色拒绝非正常结束 '+String(finishReason)+'，保留用量并且不重试',async()=>{
  const usage={prompt_tokens:10,completion_tokens:20,total_tokens:30},result={id:'abnormal-request',model:'abnormal-served',choices:[{message:{content:'不应被采用的正文'},finish_reason:finishReason}],usage};
  const f=fixture({result});
  await assert.rejects(f.provider.text('系统','资料',f.ctx,{role:'copy'}),error=>{
   assert.match(error.message,/非正常结束/);
   assert.equal(error.evidence.finishReason,finishReason);assert.equal(error.evidence.rawProviderText,'不应被采用的正文');
   assert.deepEqual(error.evidence.usage,usage);assert.equal(error.evidence.requestId,'abnormal-request');return true;
  });
  assert.equal(f.calls.length,1);assert.equal(f.settlements.length,1);assert.equal(f.settlements[0].status,'failed');
  assert.deepEqual(f.settlements[0].usage,usage);
  assert.equal(f.checkpoints.at(-1).modelCalls[0].phase,'failed');
  assert.equal(f.checkpoints.at(-1).modelCalls[0].returnedModel,'abnormal-served');
 });
}

test('角色保留长度截断报错和失败证据，不自动重试',async()=>{
 const result={choices:[{message:{content:'尚未结束'},finish_reason:'length'}],usage:{completion_tokens:4096}};
 const f=fixture({result});
 await assert.rejects(f.provider.text('系统','资料',f.ctx,{role:'review'}),error=>{
  assert.match(error.message,/长度上限/);assert.equal(error.evidence.finishReason,'length');return true;
 });
 assert.equal(f.calls.length,1);assert.equal(f.settlements[0].status,'failed');
});

test('角色兼容缺省finish_reason的既有JSON正文',async()=>{
 const f=fixture({result:{model:'legacy-compatible-served',choices:[{message:{content:'{"正文":"完整正文"}'}}]}});
 const result=await f.provider.text('系统','资料',f.ctx,{role:'review'});
 assert.equal(result.text,'{"正文":"完整正文"}');assert.equal(result.finishReason,undefined);
 assert.equal(f.calls.length,1);assert.equal(f.settlements[0].status,'succeeded');
});

test('旧非角色请求不新增终止原因限制',async()=>{
 const f=fixture({result:{choices:[{message:{content:'旧路径正文'},finish_reason:'content_filter'}]}});
 const result=await f.provider.text('系统','资料',f.ctx);
 assert.equal(result.text,'旧路径正文');assert.equal(result.finishReason,'content_filter');
});
