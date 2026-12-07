const test=require('node:test');
const assert=require('node:assert/strict');
const {Providers}=require('../server/providers.cjs');
const {normalizeTextRoles}=require('../server/text-model-routing.mjs');

test('OpenAI Responses 角色按动态模型ID调用 /responses 并保留推理调用证据',async()=>{
 const model='codex-custom-model-id';
 const roles={
  enabled:true,
  copy:{baseUrl:'https://api.openai.example/v1',model:'copy-model'},
  review:{baseUrl:'https://review.example/v1',model:'review-model'},
  reasoning:{protocol:'openai-responses',baseUrl:'https://api.openai.example/v1',model}
 };
 assert.equal(normalizeTextRoles(roles).reasoning.protocol,'openai-responses');
 const store={data:{settings:{provider:{textRoles:roles,textProtocol:'compatible',baseUrl:'https://legacy.example/v1',model:'legacy'}}}};
 const secrets={getScoped:async scope=>scope==='textReasoning'?'responses-secret':''};
 const provider=new Providers(store,null,secrets);
 let request;
 provider.request=async(url,options)=>{
  request={url,options,body:JSON.parse(options.body)};
  return {json:async()=>({
   id:'resp_123',
   model:'codex-served-model',
   status:'completed',
   output_text:'结构推理结果',
   usage:{input_tokens:11,output_tokens:7,total_tokens:18}
  })};
 };
 const checkpoints=[];
 const result=await provider.text('系统规则','用户资料',{checkpoint:value=>checkpoints.push(value)},{role:'reasoning',textRolesSnapshot:roles,schema:{type:'object',properties:{plan:{type:'string'}},required:['plan'],additionalProperties:false}});
 assert.equal(request.url,'https://api.openai.example/v1/responses');
 assert.equal(request.options.redirect,'error');
 assert.equal(request.options.headers.Authorization,'Bearer responses-secret');
 assert.equal(request.body.model,model);
 assert.equal(request.body.store,false);
 assert.equal(request.body.instructions,'系统规则');
 assert.deepEqual(request.body.input,[{role:'user',content:[{type:'input_text',text:'用户资料'}]}]);
 assert.deepEqual(request.body.text.format,{type:'json_schema',name:'super_ip_output',strict:true,schema:{type:'object',properties:{plan:{type:'string'}},required:['plan'],additionalProperties:false}});
 assert.equal(result.text,'结构推理结果');
 assert.equal(result.returnedModel,'codex-served-model');
 assert.equal(result.request.model,model);
 assert.equal(result.request.protocol,'openai-responses');
 assert.equal(result.modelExecution.provider,'openai-responses');
 assert.equal(checkpoints.at(-1).modelCalls[0].model,model);
 assert.equal(checkpoints.at(-1).modelCalls[0].returnedModel,'codex-served-model');
});

test('OpenAI Responses 角色拒绝未完成响应，不把动态模型截断结果当成功',async()=>{
 const roles={enabled:true,copy:{},review:{},reasoning:{protocol:'openai-responses',baseUrl:'https://api.openai.example/v1',model:'codex-dynamic'}};
 const provider=new Providers({data:{settings:{provider:{textRoles:roles,textProtocol:'compatible',baseUrl:'https://legacy.example/v1',model:'legacy'}}}},null,{getScoped:async()=> 'secret'});
 const checkpoints=[];
 provider.request=async()=>({json:async()=>({id:'resp_incomplete',model:'codex-dynamic',status:'incomplete',incomplete_details:{reason:'max_output_tokens'},output_text:'半截结果',usage:{input_tokens:2,output_tokens:3}})});
 await assert.rejects(provider.text('系统','资料',{checkpoint:value=>checkpoints.push(value)},{role:'reasoning',textRolesSnapshot:roles}),/长度上限/);
 assert.equal(checkpoints.at(-1).modelCalls[0].phase,'failed');
 assert.equal(checkpoints.at(-1).modelCalls[0].returnedModel,'codex-dynamic');
});
