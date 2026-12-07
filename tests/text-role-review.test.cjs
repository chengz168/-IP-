const test=require('node:test'),assert=require('node:assert/strict');

const {reviewCopy,reviewTextOutput}=require('../server/text-role-review.cjs');
const settings=()=>({
 enabled:true,
 copy:{baseUrl:'https://copy.example.invalid/v1',model:'doubao-unit'},
 review:{baseUrl:'https://review.example.invalid/v1',model:'gemini-unit'},
 reasoning:{baseUrl:'https://reason.example.invalid/v1',model:'claude-unit'}
});
const original='这款收纳盒宽18厘米，不内置电池。可以按习惯把文具分格放好。';
const optimized='先按习惯给文具分好位置。这款收纳盒宽18厘米，不内置电池。';
function fixture(output={optimizedText:optimized,issues:[],changes:['调整句序，使开头更直接。']}){
 const calls=[],controller=new AbortController(),source={facts:'收纳盒宽18厘米，不内置电池。',requirements:'自然中文，保留参数和否定。'};
 const result={text:original,requestId:'copy-request',request:{model:'doubao-unit',protocol:'compatible'},finishReason:'stop'};
 const providers={text:async(system,user,ctx,options)=>{
  calls.push({system,user,ctx,options});
  return {text:JSON.stringify(output),requestId:'review-request',request:{model:'gemini-unit',protocol:'compatible'},finishReason:'stop'};
 }};
 const input={result,source,ctx:{signal:controller.signal},settings:settings()};
 return {calls,controller,source,result,providers,input};
}
function untouched(f,before){
 assert.deepEqual(f.result,before.result);
 assert.deepEqual(f.source,before.source);
 assert.deepEqual(f.input.settings,before.settings);
}
const snapshot=f=>structuredClone({result:f.result,source:f.source,settings:f.input.settings});

test('审核拒绝偏离初稿字数范围的 85 字稿，保留初稿；合格稿重新登记实际字数',async()=>{
 const opening='先看盒内的分格安排。桌面上零散的文具可以先集中摆好，再按取用先后分别放进不同格子。记事本和便签放在顺手的位置，需要时一打开就能找到。';
 const draft=opening+'收好以后关上盒盖，取用之后也把东西放回原处，桌面会更容易整理。最后看看有没有遗漏。';
 const originalText=draft.slice(0,99)+'。';
 const lengthAdjustment={targetCharacters:100,minCharacters:95,maxCharacters:105,outputCharacters:100,inRange:true,attemptCount:1};
 const adjust=(n)=>originalText.slice(0,n-1)+'。';
 const input={kind:'rewrite',generation:{textRoles:settings()},fields:{sourceText:'把分格收纳盒的文具摆放步骤重新组织。',wordLimit:100},template:{}};
 const result={text:originalText,lengthAdjustment};
 assert.equal(originalText.length,100);
 const checks=[];
 const call=n=>{
  const review=fixture({optimizedText:adjust(n),issues:[],changes:[]});
  return reviewTextOutput(review.providers,input,result,{checkpoint:row=>checks.push(row)}).finally(()=>{
   assert.match(review.calls[0].system,/95 至 105 字/);
   assert.match(review.calls[0].system,/初稿实测为 100 字/);
   assert.match(review.calls[0].system,/标点和内部换行均计入/);
  });
 };
 await assert.rejects(call(85),error=>{
  assert.match(error.message,/85 字.*95 至 105 字/);
  assert.equal(error.evidence.copyReview.originalText,originalText);
  return true;
 });
 const valid=await call(98);
 assert.equal(valid.text.length,98);
 assert.equal(valid.lengthAdjustment.outputCharacters,98);
 assert.equal(valid.lengthAdjustment.inRange,true);
 assert.equal(result.lengthAdjustment.outputCharacters,100);
 assert.equal(checks.at(-1).rewriteLength.outputCharacters,98);
});

test('关闭三模型链路时不请求审核，原结果完整保留',async()=>{
 const f=fixture();f.input.settings.enabled=false;const before=snapshot(f);
 const result=await reviewCopy(f.providers,f.input);
 assert.deepEqual(result,f.result);assert.equal(f.calls.length,0);untouched(f,before);
});

test('Gemini实际接收最终豆包正文和必要事实，返回优化稿并保存原稿',async()=>{
 const f=fixture(),before=snapshot(f),result=await reviewCopy(f.providers,f.input);
 assert.equal(f.calls.length,1);assert.equal(f.calls[0].options.role,'review');
 assert.match(f.calls[0].user,/宽18厘米/);assert(f.calls[0].user.includes(original));
 assert.equal(result.text,optimized);assert.equal(result.copyReview.originalText,original);
 assert.equal(result.copyReview.optimizedText,optimized);assert.deepEqual(result.copyReview.changes,['调整句序，使开头更直接。']);
 assert.equal(result.copyReview.qualityAccepted,false);assert.equal(result.copyReview.model,'gemini-unit');
 assert.equal(result.copyReview.requestId,'review-request');assert.equal(result.requestId,'copy-request');
 assert.deepEqual(result.request,f.result.request);untouched(f,before);
});

test('模型审核不等于人工内容验收，无修改稿也保留实际审核记录',async()=>{
 const f=fixture({optimizedText:original,issues:[],changes:[]});
 const result=await reviewCopy(f.providers,f.input);
 assert.equal(result.text,original);assert.equal(result.copyReview.qualityAccepted,false);
 assert.equal(result.copyReview.originalText,original);assert.equal(f.calls.length,1);
});

test('必要事实作为资料传入，原生成请求的地址和额外私有元数据不进入审核提示词',async()=>{
 const f=fixture();
 f.result.request={...f.result.request,baseUrl:'https://private-unit.invalid/v1',internalOnly:'private-route-marker'};
 const result=await reviewCopy(f.providers,f.input),prompt=f.calls[0].system+'\n'+f.calls[0].user;
 assert.doesNotMatch(prompt,/private-route-marker|private-unit\.invalid|copy\.example\.invalid|review\.example\.invalid|reason\.example\.invalid/);
 assert.equal(result.copyReview.qualityAccepted,false);
});

test('格式化单元拼接后的完整稿整体进入审核，审核结果交给本地validate复核',async()=>{
 const f=fixture(),text='第一段由应用保留。\n第二段由豆包改写。';
 f.result.text=text;let validated;
 f.providers.text=async(system,user,ctx,options)=>{
  f.calls.push({system,user,ctx,options});
  return {text:JSON.stringify({optimizedText:'第一段由应用保留。\n第二段经过审核。',issues:[],changes:['调整第二段表达。']}),request:{model:'gemini-unit'},requestId:'review-request'};
 };
 f.input.validate=value=>{validated=value;assert.match(value,/^第一段由应用保留。\n/);};
 const result=await reviewCopy(f.providers,f.input);
 assert(f.calls[0].user.includes(text));assert.equal(validated,result.text);
 assert.equal(result.copyReview.originalText,text);
});

for(const invalid of [
 ['非JSON','这是一段未按约定返回的优化稿。'],
 ['空正文',JSON.stringify({optimizedText:' ',issues:[],changes:[]})],
 ['缺少修改依据',JSON.stringify({optimizedText:optimized,issues:[]})],
 ['问题字段无效',JSON.stringify({optimizedText:optimized,issues:'没有问题',changes:[]})],
 ['修改字段无效',JSON.stringify({optimizedText:optimized,issues:[],changes:'调整过了'})]
])test('审核'+invalid[0]+'时拒绝替用初稿且不自动重试',async()=>{
 const f=fixture(),before=snapshot(f);
 f.providers.text=async()=>{f.calls.push({});return {text:invalid[1],request:{model:'gemini-unit'},requestId:'bad-review'};};
 await assert.rejects(reviewCopy(f.providers,f.input),error=>{
  assert(error.evidence?.copyReview);
  assert(JSON.stringify(error.evidence.copyReview).includes(original));
  return true;
 });
 assert.equal(f.calls.length,1);untouched(f,before);
});

test('Gemini请求失败时保存豆包原稿为失败证据，不冒称审核完成',async()=>{
 const f=fixture(),before=snapshot(f);
 f.providers.text=async()=>{f.calls.push({});throw Error('模拟Gemini服务不可达');};
 await assert.rejects(reviewCopy(f.providers,f.input),error=>{
  assert.match(error.message,/Gemini|审核|不可达/);
  assert(error.evidence?.copyReview);
  assert(JSON.stringify(error.evidence.copyReview).includes(original));
  return true;
 });
 assert.equal(f.calls.length,1);untouched(f,before);
});

test('审核JSON无效时保留实际审核原始回包，不能只留下豆包初稿',async()=>{
 const f=fixture(),raw='malformed-review-marker：审核服务返回的实际无效正文';
 f.providers.text=async()=>{f.calls.push({});return {text:raw,request:{model:'gemini-unit'},requestId:'bad-review'};};
 await assert.rejects(reviewCopy(f.providers,f.input),error=>{
  assert(error.evidence?.copyReview);
  assert(JSON.stringify(error.evidence.copyReview).includes(raw),'失败证据缺少实际审核原始回包');
  return true;
 });
 assert.equal(f.calls.length,1);
});

test('审核失败记录明确区分失败阶段，方便定位请求或输出校验错误',async()=>{
 const f=fixture();
 f.providers.text=async()=>{f.calls.push({});throw Error('模拟审核请求失败');};
 await assert.rejects(reviewCopy(f.providers,f.input),error=>{
  const record=error.evidence?.copyReview;
  assert(record);assert.equal(record.status,'failed');
  assert(Object.entries(record).some(([key,value])=>/phase|stage/iu.test(key)&&typeof value==='string'&&value.trim()),'审核失败证据缺少失败阶段');
  return true;
 });
 assert.equal(f.calls.length,1);
});

test('初稿已截断时在Gemini请求前拒绝，保留原始初稿证据',async()=>{
 const f=fixture();f.result.finishReason='length';const before=snapshot(f);
 await assert.rejects(reviewCopy(f.providers,f.input),error=>{
  assert(error.evidence?.copyReview);
  assert.equal(error.evidence.copyReview.originalText,original);return true;
 });
 assert.equal(f.calls.length,0);untouched(f,before);
});

test('自定义本地validate拒绝优化稿时不能返回成功输出',async()=>{
 const f=fixture(),before=snapshot(f);
 let validated=0;
 f.input.validate=text=>{validated++;assert.equal(text,optimized);throw Error('优化稿未保留用户要求的固定首段');};
 await assert.rejects(reviewCopy(f.providers,f.input),error=>{
  assert.match(error.message,/固定首段|校验|审核/);
  assert(error.evidence?.copyReview);return true;
 });
 assert.equal(validated,1);assert.equal(f.calls.length,1);untouched(f,before);
});

for(const [label,text]of [
 ['初稿数字','这款收纳盒宽20厘米，不内置电池。'],
 ['否定条款','这款收纳盒宽18厘米，内置电池。']
])test('内置字面检查拒绝改动'+label+'的优化稿',async()=>{
 const f=fixture({optimizedText:text,issues:[],changes:['调整表达。']}),before=snapshot(f);
 await assert.rejects(reviewCopy(f.providers,f.input));
 assert.equal(f.calls.length,1);untouched(f,before);
});

test('审核保留常见口语化否定改写，不把等义表达误判为遗漏限制',async()=>{
 const f=fixture({optimizedText:'桌面收纳盒能分类放文具和小物件。买之前先量好桌面空间，再看分隔结构适不适合你的东西。别光看外观，也别买尺寸不合的款式。',issues:[],changes:[]});
 f.result.text='桌面收纳盒可以分类放置文具和小物件。选购时先测量桌面空间，再检查分隔结构是否适合自己的物品。不要只看外观，也不要购买尺寸不合适的款式。';
 const result=await reviewCopy(f.providers,f.input);
 assert.equal(result.text,'桌面收纳盒能分类放文具和小物件。买之前先量好桌面空间，再看分隔结构适不适合你的东西。别光看外观，也别买尺寸不合的款式。');
});

test('审核开始前已经取消时不再请求模型',async()=>{
 const f=fixture(),before=snapshot(f);f.controller.abort();
 await assert.rejects(reviewCopy(f.providers,f.input));
 assert.equal(f.calls.length,0);untouched(f,before);
});

test('审核返回时已取消不采用迟到优化稿，也不再提交第二次',async()=>{
 const f=fixture(),before=snapshot(f);
 f.providers.text=async()=>{
  f.calls.push({});f.controller.abort();
  return {text:JSON.stringify({optimizedText:optimized,issues:[],changes:[]}),request:{model:'gemini-unit'}};
 };
 await assert.rejects(reviewCopy(f.providers,f.input));
 assert.equal(f.calls.length,1);untouched(f,before);
});

const candidateSchema={
 type:'object',
 properties:{
  candidates:{type:'array',minItems:2,maxItems:2,items:{
   type:'object',
   properties:{id:{type:'string'},text:{type:'string'},assetIds:{type:'array',items:{type:'string'}}},
   required:['id','text','assetIds'],additionalProperties:false
  }},
  version:{type:'integer'}
 },
 required:['candidates','version'],additionalProperties:false
};
function structuredFixture(mutator){
 const value={candidates:[{id:'candidate-a',text:'收纳盒宽18厘米。',assetIds:['asset-a']},{id:'candidate-b',text:'把文具按分格放好。',assetIds:['asset-b']}],version:1};
 const next=structuredClone(value);next.candidates[0].text='这款收纳盒宽18厘米。';
 if(mutator)mutator(next);
 const f=fixture({optimizedText:JSON.stringify(next),issues:[],changes:['优化第一份正文。']});
 f.result.text=JSON.stringify(value);f.input.schema=candidateSchema;f.input.editableFields=['text'];
 return {f,value,next};
}

test('结构化候选仅优化允许文本字段，数量、ID与资产绑定完整保留',async()=>{
 const {f,value,next}=structuredFixture(),before=snapshot(f),result=await reviewCopy(f.providers,f.input);
 assert.deepEqual(JSON.parse(result.text),next);assert.deepEqual(JSON.parse(result.copyReview.originalText),value);
 assert.deepEqual(JSON.parse(result.text).candidates.map(row=>[row.id,row.assetIds]),value.candidates.map(row=>[row.id,row.assetIds]));
 assert.equal(f.calls.length,1);untouched(f,before);
});

for(const [label,change]of [
 ['候选ID',value=>value.candidates[0].id='new-id'],
 ['资产绑定',value=>value.candidates[0].assetIds=['invented-asset']],
 ['候选数量',value=>value.candidates.pop()],
 ['顶层版本',value=>value.version=2],
 ['新增后台字段',value=>value.candidates[0].debug='invented-field']
])test('结构化审核擅改'+label+'时拒绝且保留原结构',async()=>{
 const {f}=structuredFixture(change),before=snapshot(f);
 await assert.rejects(reviewCopy(f.providers,f.input),error=>{assert(error.evidence?.copyReview);return true;});
 assert.equal(f.calls.length,1);untouched(f,before);
});

test('结构化正文变成无效JSON时拒绝，不能用原候选冒充优化结果',async()=>{
 const {f}=structuredFixture(),before=snapshot(f);
 f.providers.text=async()=>{f.calls.push({});return {text:JSON.stringify({optimizedText:'第一份优化正文\n第二份优化正文',issues:[],changes:[]}),request:{model:'gemini-unit'}};};
 await assert.rejects(reviewCopy(f.providers,f.input));
 assert.equal(f.calls.length,1);untouched(f,before);
});
