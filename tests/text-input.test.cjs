const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createService}=require('./support/licensed-service.cjs');
const delayedText='新的模型改写。';
function fixture(t){const root=fs.mkdtempSync(path.join(os.tmpdir(),'rewrite-input-')),before=new Set(process.listeners('exit')),s=createService(root),listener=process.listeners('exit').find(fn=>!before.has(fn));t.after(()=>{process.removeListener('exit',listener);fs.rmSync(root,{recursive:true,force:true});});const d=s.store.draft();d.template='default';d.sourceText='真实原文';d.wordLimit=String(delayedText.length);d.rewrite='保留的旧改写';d.finalText='保留的最终文案';d.confirmed=true;s.store.save();return s;}
function delayed(s){let finish,started,calls=0;const ready=new Promise(r=>started=r);s.providers.text=async()=>{if(calls++)return {text:delayedText};started();return new Promise(r=>finish=r);};return {ready,finish:()=>finish({text:delayedText})};}
test('实际模板内容与字数进入首次请求，限次修正留原包且快照不改业务文案',async t=>{const s=fixture(t),d=s.store.draft();s.store.data.prompts.push({id:'specific',name:'指定模板',content:'使用短句，保留事实。'});d.template='specific';d.wordLimit='137';let request;const returned='模型返回的正文。';s.providers.text=async(system,user)=>{if(!request)request={system,user};return {text:returned};};const r=await s.invoke('text',{id:d.id,kind:'rewrite'});assert.equal(request.system,'使用短句，保留事实。');assert.match(request.user,/约137字/);assert.match(request.user,/真实原文/);assert.equal(r.attempts[0].rawText,returned);assert.equal(r.stale,false);assert.equal(r.input.template.selectedId,'specific');assert.equal(d.rewrite,'保留的旧改写');assert.equal(d.confirmed,true);assert.equal(s.store.data.runs[0].output.text,r.text);});
test('改写达到字数后不再警告字数偏差，旧警告仍随首次回包保存',async t=>{
 const service=fixture(t),draft=service.store.draft();
 const short='先看看盆里的猫砂。';
 const corrected='先看看盆里的猫砂铺了多厚，再看看猫跑动时猫砂有没有散出盆外。';
 draft.sourceText='猫在砂盆里跑动，镜头展示猫砂厚度和砂盆边缘。';
 draft.wordLimit='29';
 service.providers.text=async(_system,user,_context,options)=>{
  if(!user.startsWith('自动长度修正：'))return {text:short};
  return {text:options.schema?JSON.stringify({[options.schema.required[0]]:corrected}):corrected};
 };
 const result=await service.invoke('text',{id:draft.id,kind:'rewrite'});
 const saved=service.store.data.runs[0].output;
 assert.equal(result.text,corrected);
 assert(result.quality.targetDeviation<=.05);
 assert.match(result.attempts[0].quality.issues.join('\n'),/相差超过20%/);
 assert.match(saved.attempts[0].quality.issues.join('\n'),/相差超过20%/);
 assert.doesNotMatch(result.quality.issues.join('\n'),/相差超过20%/);
 assert.doesNotMatch(saved.quality.issues.join('\n'),/相差超过20%/);
});
test('生成途中改原文、字数、所选模板或模板内容，旧结果均标记过期',async t=>{for(const change of [s=>s.store.draft().rewriteRequirements='改为讲给店老板听',s=>s.store.draft().sourceText='新原文',s=>s.store.draft().wordLimit='500',s=>s.store.draft().template='不存在的历史模板',s=>s.store.data.prompts[0].content='修改后的模板']){const s=fixture(t),job=delayed(s),pending=s.invoke('text',{id:s.store.draft().id,kind:'rewrite'});await job.ready;change(s);s.store.save();job.finish();const r=await pending;assert.equal(r.stale,true);assert.equal(s.store.draft().rewrite,'保留的旧改写');assert.equal(s.store.data.runs[0].status,'succeeded');assert.equal(s.store.data.runs[0].output.text,delayedText);}});
test('生成途中手工编辑改写或确认文案，旧结果不能覆盖目标',async t=>{for(const change of [d=>d.rewrite='手工新改写',d=>d.finalText='手工新最终文案',d=>d.confirmed=false]){const s=fixture(t),job=delayed(s),pending=s.invoke('text',{id:s.store.draft().id,kind:'rewrite'});await job.ready;change(s.store.draft());s.store.save();job.finish();assert.equal((await pending).stale,true);}});
test('分析对象原位改动可以识别，界面未保存变化和不同任务也不能匹配',async t=>{const {textInput,textInputMatches}=await import('../server/text-input.mjs'),s=fixture(t),d=s.store.draft();d.brain.analysis={summary:'原分析',evidence:[{quote:'原依据'}]};const input=textInput(d,'rewrite',s.store.data);d.brain.analysis.evidence[0].quote='更新依据';assert.equal(textInputMatches(input,d,'rewrite',s.store.data),false);assert.equal(input.fields.analysis.evidence[0].quote,'原依据');const copy=structuredClone(d),snapshot=textInput(copy,'rewrite',s.store.data);copy.id='其他任务';assert.equal(textInputMatches(snapshot,copy,'rewrite',s.store.data),false);copy.id=d.id;copy.rewrite='未保存手工文字';assert.equal(textInputMatches(snapshot,copy,'rewrite',s.store.data),false);});
test('切换页签、字号、任务名不使正文输入过期',async t=>{const s=fixture(t),job=delayed(s),d=s.store.draft(),pending=s.invoke('text',{id:d.id,kind:'rewrite'});await job.ready;d.step=4;d.title='改任务名称';s.store.data.settings.fontSize='large';s.store.save();job.finish();assert.equal((await pending).stale,false);});
test('同任务文案操作去重，停止后仍保留旧文案且不记录成功输出',async t=>{const s=fixture(t);let started;const ready=new Promise(r=>started=r);s.providers.text=async(system,user,ctx)=>{started();return new Promise((resolve,reject)=>ctx.signal.addEventListener('abort',()=>reject(Error('已取消')),{once:true}));};const d=s.store.draft(),pending=s.invoke('text',{id:d.id,kind:'rewrite'});await ready;await assert.rejects(s.invoke('text',{id:d.id,kind:'title'}),/已有文案操作/);const run=s.store.data.runs[0];await s.invoke('cancelRun',{id:run.id});await assert.rejects(pending,/取消/);assert.equal(run.status,'cancelled');assert.equal(run.output,undefined);assert.equal(d.rewrite,'保留的旧改写');assert.equal(d.finalText,'保留的最终文案');assert.equal(d.confirmed,true);});
test('非法字数、空原文及未知类型不调用模型或产生执行记录',async t=>{const s=fixture(t),d=s.store.draft();let calls=0;s.providers.text=async()=>{calls++;return {text:'不应产生'};};d.wordLimit='-1';await assert.rejects(s.invoke('text',{id:d.id,kind:'rewrite'}),/正整数/);d.wordLimit='200';d.sourceText=' ';await assert.rejects(s.invoke('text',{id:d.id,kind:'rewrite'}),/原文案/);await assert.rejects(s.invoke('text',{id:d.id,kind:'not-real'}),/未知文案/);assert.equal(calls,0);assert.equal(s.store.data.runs.length,0);});
test('翻译、标题及检查各自只匹配实际输入及写入目标',async t=>{const {textInput,textInputMatches}=await import('../server/text-input.mjs'),s=fixture(t),d=s.store.draft();for(const [kind,change]of [['translate',d=>d.language='英语'],['title',d=>d.cover.title='手工标题'],['legal',d=>d.rewrite='待复查的新正文']]){const before=structuredClone(d),input=textInput(d,kind,s.store.data);change(d);assert.equal(textInputMatches(input,d,kind,s.store.data),false);Object.assign(d,before);}});

function rewriteExpertFixture(t,review){
 const s=fixture(t),d=s.store.draft(),calls=[];
 s.providers.config().textRoles={
  enabled:true,
  copy:{baseUrl:'https://copy.example.invalid/v1',model:'doubao-unit'},
  review:{baseUrl:'https://review.example.invalid/v1',model:'gemini-unit'}
 };
 s.providers.text=async(system,user,ctx,options)=>{
  const phase=options.schema?.properties?.score?'prompt':options.role==='review'?'edit':'copy';
  calls.push({phase,system,user});
  if(phase==='prompt'||phase==='copy'&&review)await review?.(s,ctx,phase);
  const approved={issues:[],warnings:[],suggestions:[],score:92,approved:true,summary:'指令清楚'};
  const value=phase==='prompt'?{...approved,...s.testAudit}:phase==='edit'?{optimizedText:delayedText,issues:[],changes:[]}:null;
  const model=phase==='copy'?'doubao-unit':'gemini-unit';
  return {text:value?JSON.stringify(value):delayedText,returnedModel:model+'-returned',request:{model,protocol:'compatible'},requestId:phase+'-receipt'};
 };
 return {s,d,calls,run:()=>s.invoke('text',{id:d.id,kind:'rewrite'})};
}

test('正式改写入口先审核实际创作指令，再生成并审校正文',async t=>{
 const {s,calls,run}=rewriteExpertFixture(t);
 const result=await run();
 assert.deepEqual(calls.map(call=>call.phase),['prompt','copy','edit']);
 assert.match(calls[0].user,/真实原文/);
 assert.match(calls[1].user,/真实原文/);
 const review=result.promptExpertReview;
 assert.equal(review.claudeReview.model,'gemini-unit-returned');
 assert.equal(review.claudeReview.requestId,'prompt-receipt');
 assert.equal(review.claudeReview.protocol,'compatible');
 assert.equal(review.claudeReview.stage,'rewrite');
 assert.equal(review.qualityGate.passed,false);
 assert.match(review.qualityGate.evidence.outputHash,/^[0-9a-f]{64}$/u);
 assert.equal(s.store.data.runs[0].parameters.promptExpertReview.id,review.id);
});

test('提示词审核阻断时，正式改写入口保留原稿和回执',async t=>{
 const {s,d,calls,run}=rewriteExpertFixture(t);
 s.testAudit={issues:[{id:'fact',severity:'blocking',description:'事实边界有冲突'}],score:40,approved:false};
 await assert.rejects(run(),/事实边界有冲突/);
 assert.deepEqual(calls.map(call=>call.phase),['prompt']);
 assert.equal(d.rewrite,'保留的旧改写');
 assert.equal(s.store.data.runs[0].failureOutput.promptExpertReview.claudeReview.requestId,'prompt-receipt');
});

test('提示词审核期间更换原文、模型或取消任务，不提交创作请求',async t=>{
 for(const change of [
  s=>{s.store.draft().sourceText='审核期间修改正文';},
  s=>{s.providers.config().textRoles.copy.model='切换后的模型';},
  s=>{s.runtime.cancel(s.store.data.runs[0].id);}
 ]){
  const {s,d,calls,run}=rewriteExpertFixture(t,change);
  await assert.rejects(run());
  assert.deepEqual(calls.map(call=>call.phase),['prompt']);
  assert.equal(d.rewrite,'保留的旧改写');
  assert.equal(s.store.data.runs[0].output,undefined);
 }
});
