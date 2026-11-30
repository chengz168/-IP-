const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {compileImagePrompt}=require('../server/sdxl-prompt.cjs');
const {Store}=require('../server/store.cjs');
const {Runtime}=require('../server/runtime.cjs');
const source='白色低柜，空台面，无植物。';
const rejected=async response=>{
 try{await compileImagePrompt({text:async()=>response},source,{}, {separateNegative:true});}
 catch(error){return error;}
 throw Error('夹具应被拒绝');
};

test('失败诊断区分格式、语言、字段与长度，保留实际回包而不放宽门禁',async()=>{
 const cases=[
  ['not-json',['invalid-json-or-response-text']],
  [JSON.stringify({prompt:'white 柜子',negativePrompt:''}),['contains-han']],
  [JSON.stringify({prompt:'cabinet'}),['invalid-fields','invalid-field-types']],
  [JSON.stringify({prompt:'a'.repeat(1801),negativePrompt:''}),['character-limit']],
  [JSON.stringify({prompt:Array(181).fill('white').join(' '),negativePrompt:''}),['word-limit']]
 ];
 for(const [rawProviderText,violations] of cases){
  const error=await rejected({text:rawProviderText,request:{headers:{Authorization:'must-not-record'},baseUrl:'must-not-record'},arbitrary:'must-not-record'});
  const evidence=error.evidence.imagePromptCompilationFailure;
  assert.deepEqual(evidence.violations,violations);assert.equal(evidence.rawProviderText,rawProviderText);
  assert.equal(evidence.rawProviderTextTruncated,false);assert.equal(evidence.qualityAccepted,false);
  assert.equal(JSON.stringify(evidence).includes('must-not-record'),false);
 }
});

test('失败证据长回包明确标注截取，实际字符计数不被截断伪装',async()=>{
 const text=JSON.stringify({prompt:'a'.repeat(40000),negativePrompt:''}),error=await rejected({text});
 const evidence=error.evidence.imagePromptCompilationFailure;
 assert.equal(evidence.rawProviderText.length,32768);assert.equal(evidence.rawProviderTextLength,text.length);
 assert.equal(evidence.rawProviderTextTruncated,true);assert.equal(evidence.characters,40000);assert.deepEqual(evidence.violations,['character-limit']);
});

test('真实Runtime将翻译失败证据持久化，重开后仍failed且没有图片提交句柄',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'superip-sdxl-failure-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const store=new Store(root),runtime=new Runtime(store),id=store.draft().id;
 const text=JSON.stringify({prompt:'a'.repeat(1801),negativePrompt:''});
 await assert.rejects(runtime.run('story-image',id,{input:{prompt:source}},ctx=>compileImagePrompt({text:async()=>({text})},source,ctx,{separateNegative:true})),/SDXL正负指令/);
 const reopened=new Store(root),run=reopened.data.runs[0];
 assert.equal(run.status,'failed');assert.equal(run.remoteId,'');assert.equal(run.remote,undefined);
 assert.deepEqual(run.failureOutput.imagePromptCompilationFailure.violations,['character-limit']);
 assert.equal(run.failureOutput.imagePromptCompilationFailure.rawProviderText,text);assert.equal(reopened.data.assets.length,0);
});

test('取消或provider原有失败保持原错误，不伪造编译失败回包',async()=>{
 const controller=new AbortController();controller.abort();let calls=0;
 await assert.rejects(compileImagePrompt({text:async()=>{calls++;return {text:'bad'};}},source,{signal:controller.signal},{separateNegative:true}),error=>error.name==='AbortError'&&!error.evidence);
 assert.equal(calls,0);
 const failure=Object.assign(Error('服务原错误'),{evidence:{original:true}});
 await assert.rejects(compileImagePrompt({text:async()=>{throw failure;}},source,{}, {separateNegative:true}),error=>error===failure&&error.evidence.original===true);
});
