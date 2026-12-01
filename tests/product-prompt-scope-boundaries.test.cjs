const test=require('node:test'),assert=require('node:assert/strict');
const {compileProductMotion}=require('../server/product-prompt.cjs');
const {validPrompt}=require('../server/story-generator.cjs');

// 翻译响应使用内存桩，仅验证真实编译入口与最终提示衔接，不代表模型或媒体验收。
function productDesign(){return {visual:'同一商品位于白底中央。',action:'羽毛向左偏转一次，再回到中间停住。',camera:'固定近景。',sound:'低环境声，无对白。',instruction:'保持原商品结构和数量。'};}
function productInput(extra={}){return {productIntroduction:{version:1},approvedProductDesign:productDesign(),prompt:'旧的隐藏提示',aspect:'9:16',duration:4,currentShotNumber:3,...extra};}
async function compile(input){
 const calls=[];
 const result=await compileProductMotion({text:async(system,user)=>{
  calls.push({system,source:JSON.parse(user)});
  return {text:JSON.stringify({prompt:'The approved product moves once and settles in a continuous static close shot.'})};
 }},input,{progress(){},signal:new AbortController().signal});
 return {result,calls};
}

test('产品顶层风格经过同一范围过滤，翻译和最终提示没有其他镜头要求',async()=>{
 const style='第1镜位于暖色客厅。第3镜使用纯白背景，禁止出现人物。所有镜头保留原商品颜色。';
 const input=productInput({style,approvedProductDesign:{...productDesign(),style:'第1镜使用旧办公室。'},storyInstructions:'第1镜人物拿起商品。第3镜只展示同一商品，无对白。'});
 const before=structuredClone(input),{result,calls}=await compile(input),audit=result.promptCompilation;
 assert.equal(calls.length,1);
 const expectedStyle='第3镜使用纯白背景，禁止出现人物。所有镜头保留原商品颜色。';
 assert.equal(result.style,expectedStyle);
 assert.equal(calls[0].source.style,expectedStyle);
 assert.equal(audit.translationSource.style,expectedStyle);
 assert.equal(audit.retainedSource.style,expectedStyle);
 assert.equal(audit.source.style,style);
 assert.match(audit.source.storyInstructions,/第1镜人物拿起商品/);
 assert.doesNotMatch(validPrompt(result),/暖色客厅|旧办公室|第1镜人物拿起商品/);
 assert.match(validPrompt(result),/纯白背景，禁止出现人物/);
 assert.match(validPrompt(result),/羽毛向左偏转一次/);
 assert.match(validPrompt(result),/低环境声，无对白/);
 assert.deepEqual(audit.shotScope.omitted.map(row=>row.field),['style','storyInstructions']);
 assert.equal(audit.qualityAccepted,false);
 assert.equal(audit.sourceHash.length,64);
 assert.equal(audit.effectiveSourceHash.length,64);
 assert.notEqual(audit.sourceHash,audit.effectiveSourceHash);
 assert.deepEqual(input,before);
});

test('产品风格全属于其他镜头时保持空值，不回退追加原始风格',async()=>{
 const input=productInput({style:'第1镜位于暖色客厅。第2镜使用蓝色办公室。'}),{result,calls}=await compile(input);
 assert.equal(result.style,'');
 assert.equal(calls[0].source.style,'');
 assert.equal(result.promptCompilation.retainedSource.style,'');
 assert.equal(result.promptCompilation.shotScope.omitted.length,2);
 assert.equal(result.promptCompilation.source.style,input.style);
 assert.doesNotMatch(validPrompt(result),/暖色客厅|蓝色办公室|Visual style:/);
});

test('产品风格中的非紧邻禁止切换要求到达翻译和最终提示',async()=>{
 const style='自然柔光，本镜禁止出现中景与近景交替。';
 const input=productInput({style}),{result,calls}=await compile(input);
 assert.equal(calls[0].source.style,style);
 assert.equal(result.style,style);
 assert.match(validPrompt(result),/禁止出现中景与近景交替/);
 assert.deepEqual(result.promptCompilation.shotScope.omitted,[]);
});

test('无编号的产品风格和已审动作声音保持原样，不修改输入',async()=>{
 const input=productInput({style:'自然柔光，保留商品原色与材质。',storyInstructions:'所有镜头保持同一商品，不新增配件。'});
 const before=structuredClone(input),{result,calls}=await compile(input);
 assert.equal(result.style,input.style);
 assert.equal(result.storyInstructions,input.storyInstructions);
 assert.equal(calls[0].source.action,input.approvedProductDesign.action);
 assert.equal(calls[0].source.sound,input.approvedProductDesign.sound);
 assert.deepEqual(result.promptCompilation.shotScope.omitted,[]);
 assert.deepEqual(result.promptCompilation.source,result.promptCompilation.effectiveSource);
 assert.equal(result.promptCompilation.sourceHash,result.promptCompilation.effectiveSourceHash);
 assert.deepEqual(input,before);
});

test('只有已审产品设计携带风格时照常过滤，不依赖顶层风格',async()=>{
 const input=productInput({approvedProductDesign:{...productDesign(),style:'第1镜在客厅。第3镜纯白背景。'}}),{result,calls}=await compile(input);
 assert.equal(result.promptCompilation.source.style,input.approvedProductDesign.style);
 assert.equal(result.style,'第3镜纯白背景。');
 assert.equal(calls[0].source.style,'第3镜纯白背景。');
 assert.doesNotMatch(validPrompt(result),/第1镜在客厅/);
});

test('产品没有任何风格字段时不凭空加入编译来源',async()=>{
 const input=productInput(),{result,calls}=await compile(input);
 assert.deepEqual(calls[0].source,input.approvedProductDesign);
 for(const source of [result.promptCompilation.source,result.promptCompilation.effectiveSource,result.promptCompilation.retainedSource])assert.equal(Object.hasOwn(source,'style'),false);
 assert.equal(result.style,undefined);
});

test('缺少已审设计的普通或桥接输入仍原对象返回且不调用翻译',async()=>{
 let calls=0;
 const providers={text:async()=>{calls++;throw Error('不应调用翻译');}};
 for(const input of [{prompt:'普通镜头',style:'自然柔光。'},{prompt:'桥接镜头',productIntroduction:{version:1},style:'第1镜在客厅。'}]){
  const result=await compileProductMotion(providers,input,{progress(){}});
  assert.equal(result,input);
 }
 assert.equal(calls,0);
});

test('原生视频编译也只把当前镜头范围发给翻译，整集审计字段只留在source',async()=>{
 const {textSha256}=require('../server/motion-shot-scope.cjs');
 const raw='第1镜客厅人物。第3镜白底商品。',other='第1镜客厅人物。';
 const scope={version:1,sourceInstructionsSha256:textSha256(raw),shotId:'shot-3',sourceInstructions:raw,effectiveInstructions:raw.slice(other.length),clauses:[{start:0,end:other.length,text:other,textSha256:textSha256(other),appliesToShotIds:['shot-1'],reason:'仅第一镜'}]};
 const input=productInput({sourceStoryInstructions:raw,storyInstructions:scope.effectiveInstructions,videoExecutionScope:scope,approvedProductDesign:{...productDesign(),sourceStoryInstructions:raw}}),before=structuredClone(input),{result,calls}=await compile(input);
 assert.equal(Object.hasOwn(calls[0].source,'sourceStoryInstructions'),false);
 assert.doesNotMatch(JSON.stringify(calls[0].source),/客厅人物/);assert.match(JSON.stringify(calls[0].source),/白底商品/);
 assert.equal(result.promptCompilation.source.sourceStoryInstructions,raw);assert.equal(result.promptCompilation.source.storyInstructions,raw);
 assert.equal(Object.hasOwn(result.promptCompilation.translationSource,'sourceStoryInstructions'),false);
 assert.doesNotMatch(validPrompt(result),/客厅人物/);assert.deepEqual(input,before);
});
