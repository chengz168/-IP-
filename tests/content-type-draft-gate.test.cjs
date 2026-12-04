const {test}=require('node:test');
const assert=require('node:assert/strict');
const {inferProductionPlan}=require('../server/video-production-plan.cjs');

// 复用 video-production-plan.test.cjs 的夹具结构：本地回环模型服务 + 可控回复。
const body='人工智能可以帮我们处理重复工作。理解工具的边界，才能更好地使用工具。';
function draft(overrides={}){return {finalText:body,video:{},...overrides};}
function result(overrides={}){return {presentation:'narrated-scenes',narrationMode:'upstream',contentType:'knowledge',confidence:'medium',reason:'旁白解释工具的用途，分镜提供具体场景',style:'',quotes:[{source:'text',quote:'人工智能可以帮我们处理重复工作'}],...overrides};}
function provider(reply=result(),config={}){
 const calls=[],settings={baseUrl:'http://127.0.0.1:11434',model:'local-text',textProtocol:'ollama',textContextTokens:32768,...config};
 return {calls,settings,config:()=>({...settings}),text:async(system,user,ctx,options)=>{calls.push({system,user,ctx,options});return {text:JSON.stringify(reply),requestId:'request-local-1',usage:{total_tokens:400}};}};
}

test('模型语义判断选中 draft 空壳类型会被校验拒绝并回落为规则建议',async()=>{
 for(const contentType of ['food','store-visit','workplace','parenting','emotional','suspense-story','graphic-card']){
  const p=provider(result({contentType})),plan=await inferProductionPlan({draft:draft(),providers:p});
  assert.equal(p.calls.length,1,contentType);
  assert.equal(plan.status,'fallback',contentType);
  assert.notEqual(plan.contentType.id,contentType,contentType);
  assert.equal(plan.qualityAccepted,false);
 }
 // 对照：可用类型仍然被正常采用，说明拒绝的是 draft 而不是校验整体失效。
 const ok=await inferProductionPlan({draft:draft(),providers:provider(result({contentType:'knowledge'}))});
 assert.equal(ok.status,'inferred');
 assert.equal(ok.contentType.id,'knowledge');
});

test('制作方案指向 draft 类型时，创作预设不采用该类型，画像回落到正文识别结果',async()=>{
 const {resolveCreativePreset}=await import('../server/creative-presets.mjs');
 const plan=(contentTypeId)=>({version:'production-plan-v1',inputHash:'h',status:'inferred',presentation:'narrated-scenes',contentType:{id:contentTypeId,name:'测试'},confidence:'high',narrationMode:'upstream',style:'',steps:[],requirements:[],reference:null});
 const make=(contentTypeId)=>({story:{sourceText:'科普光的原理和适用范围'},video:{routing:{policy:'auto',productionPlan:plan(contentTypeId)}}});
 // draft 类型：不被采用，画像类型不能是 food，也不能带 draft 类型的规则。
 const blocked=resolveCreativePreset(make('food'),'shots');
 assert.notEqual(blocked.contentProfile?.type,'food');
 assert.equal(blocked.contentProfile?.type,'knowledge');
 // 可用类型：仍然按制作方案采用，证明拦截没有误伤。
 const allowed=resolveCreativePreset(make('story-drama'),'shots');
 assert.equal(allowed.contentProfile?.type,'story-drama');
});

test('发送给推理模型的题材释义和允许选择的枚举一致',async()=>{
 const p=provider();
 await inferProductionPlan({draft:draft(),providers:p});
 const [call]=p.calls;
 const descriptions=JSON.parse(call.system.match(/题材枚举释义：(\[[^\n]*?\])/u)[1]);
 assert.deepEqual(descriptions.map(({id})=>id).sort(),[...call.options.schema.properties.contentType.enum].sort());
});
