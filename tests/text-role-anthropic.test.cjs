const test=require('node:test'),assert=require('node:assert/strict');
const {Providers}=require('../server/providers.cjs');
const {memorySecrets}=require('../server/provider-keys.cjs');

function fixture(){
 const secrets=memorySecrets();
 const provider=new Providers({data:{settings:{provider:{
  textRoles:{enabled:true,copy:{},review:{},reasoning:{protocol:'anthropic',baseUrl:'https://api.anthropic.com/v1',model:'claude-sonnet-test',maxTokens:''}},
  baseUrl:'https://legacy.invalid/v1',model:'legacy',textProtocol:'compatible',textMaxTokens:'2048'
 }}}},null,secrets);
 return {provider,secrets};
}

test('Claude 原生角色使用 Messages API、官方认证请求头和文本内容块',async()=>{
 const f=fixture();await f.secrets.update({textReasoning:'claude-secret'});
 let request;
 f.provider.request=async(url,options)=>{
  request={url,options,body:JSON.parse(options.body)};
  return {json:async()=>({id:'msg_1',model:'claude-sonnet-test',role:'assistant',content:[{type:'text',text:'结构规划结果'}],stop_reason:'end_turn',usage:{input_tokens:12,output_tokens:8}})};
 };
 const schema={type:'object',properties:{plan:{type:'string'}},required:['plan'],additionalProperties:false};
 const result=await f.provider.text('系统约束','用户资料',{checkpoint(){}},{role:'reasoning',textRolesSnapshot:f.provider.config().textRoles,schema});
 assert.equal(request.url,'https://api.anthropic.com/v1/messages');
 assert.equal(request.options.headers['x-api-key'],'claude-secret');
 assert.equal(request.options.headers['anthropic-version'],'2023-06-01');
 assert.equal(request.body.model,'claude-sonnet-test');
 assert.equal(request.body.system,'系统约束');
 assert.deepEqual(request.body.messages,[{role:'user',content:'用户资料'}]);
 assert.deepEqual(request.body.output_config,{format:{type:'json_schema',schema}});
 assert.equal(result.text,'结构规划结果');
 assert.equal(result.returnedModel,'claude-sonnet-test');
 assert.equal(result.request.protocol,'anthropic');
});
