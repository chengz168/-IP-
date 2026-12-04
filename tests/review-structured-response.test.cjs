const {test}=require('node:test');
const assert=require('node:assert/strict');
const {Providers}=require('../server/providers.cjs');

const schema={type:'object',properties:{optimizedText:{type:'string'}},required:['optimizedText'],additionalProperties:false};
const args=JSON.stringify({optimizedText:'这是完整的审核稿。'});

function replay(message = {content:null,tool_calls:[functionTool()]}, finishReason = 'tool_calls'){
 const provider=new Providers({data:{settings:{provider:{
  textRoles:{enabled:true,review:{baseUrl:'https://review.example.invalid/v1',model:'review-model'}}
 }}}},null,{getScoped:async()=> 'review-test-key'});
 provider.request=async()=>({json:async()=>({
  id:'review-request',model:'review-model',choices:[{finish_reason:finishReason,message}],
  usage:{prompt_tokens:10,completion_tokens:20}
 })});
 return provider;
}
function functionTool(name='subtitle_auxiliary',argumentsText=args){
 return {type:'function',function:{name,arguments:argumentsText}};
}

test('审核网关以请求指定的结构化函数返回 JSON 时读取审核数据',async()=>{
 const response=await replay().text('审核','文案',{}, {role:'review',schema});
 assert.equal(response.text,args);
 assert.equal(response.modelExecution.phase,'returned');
 assert.equal(response.modelExecution.fallback,false);
});

test('不把其他函数的参数或格式无效的参数当成审核稿',async()=>{
 for(const tool of [functionTool('unrelated_action'),functionTool(undefined,'不是 JSON'),functionTool(undefined,'[]'),functionTool(undefined,null)]){
  const provider=replay({content:null,tool_calls:[tool]});
  await assert.rejects(provider.text('审核','文案',{}, {role:'review',schema}),/工具调用/);
 }
});

test('结构化审核兼容空白正文、对象参数及旧版 function_call',async()=>{
 const replies=[
  replay({content:' \n',tool_calls:[functionTool()]}),
  replay({content:null,tool_calls:[functionTool(undefined,{optimizedText:'这是完整的审核稿。'})]}),
  replay({content:null,tool_calls:[{function:{name:'subtitle_auxiliary',arguments:args}}]}),
  replay({content:null,function_call:functionTool().function},'function_call')
 ];
 for(const provider of replies){
  const result=await provider.text('审核','文案',{}, {role:'review',schema});
  assert.deepEqual(JSON.parse(result.text),{optimizedText:'这是完整的审核稿。'});
  assert.equal(result.requestId,'review-request');
 }
});

test('拒绝无关或多个工具以及同时给出两种工具字段的回包',async()=>{
 const messages=[
  {content:null,tool_calls:[functionTool(),functionTool('unrelated_action')]},
  {content:null,tool_calls:[functionTool(),functionTool()]},
  {content:null,tool_calls:[{...functionTool(),type:'custom'}]},
  {content:null,tool_calls:[functionTool()],function_call:functionTool().function}
 ];
 for(const message of messages){
  await assert.rejects(replay(message).text('审核','文案',{}, {role:'review',schema}),error=>{
   assert.match(error.message,/工具调用/);
   assert.equal(error.evidence.requestId,'review-request');
   assert.equal(error.evidence.finishReason,'tool_calls');
   assert.deepEqual(error.evidence.usage,{prompt_tokens:10,completion_tokens:20});
   return true;
  });
 }
});

test('普通正文调用没有请求结构化结果时拒绝工具参数',async()=>{
 const malformedTool={type:'function',function:{arguments:args}};
 for(const tool of [functionTool(),functionTool('unrelated_action'),malformedTool]){
  await assert.rejects(replay({content:null,tool_calls:[tool]}).text('审核','文案',{}, {role:'review'}),/工具调用/);
 }
});
