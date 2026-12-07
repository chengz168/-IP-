const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {createService}=require('./support/licensed-service.cjs');
const {freezeTechniques,techniquesPrompt}=require('../server/reference-techniques.cjs');
const sample='安装教程开始前，先检查设备的连接条件。按操作步骤打开设置，完成安装后检查结果。最后核对设置是否保留。';
const analysis=()=>({contentType:'spoken',summary:'安装教程按操作步骤说明准备条件与设置检查。',hook:{kind:'准备条件',quote:'安装教程开始前，先检查设备的连接条件。',explanation:'先明确操作准备'},sections:[{label:'准备',purpose:'先核对设备连接条件。',quote:'安装教程开始前，先检查设备的连接条件。'},{label:'安装',purpose:'按步骤设置并检查安装结果。',quote:'按操作步骤打开设置，完成安装后检查结果。'}],ending:{quote:'最后核对设置是否保留。',explanation:'以检查结果收束'},reusableStructure:['准备条件—有序操作—结果核对'],uncertainties:['采样无法证明完整操作成功。']});
function fixture(t,{visual=false}={}){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'reference-techniques-')),before=new Set(process.listeners('exit')),s=createService(root);
 const listeners=process.listeners('exit').filter(fn=>!before.has(fn));t.after(()=>{for(const fn of listeners)process.removeListener('exit',fn);fs.rmSync(root,{recursive:true,force:true});});
 const d=s.store.draft();Object.assign(d,{sourceUrl:'https://example.com/tutorial',sourceText:sample,creativePreset:{mode:'auto'}});
 Object.assign(s.store.data.settings.provider,{baseUrl:'http://127.0.0.1:11434',model:'isolated-local-model',textProtocol:'ollama',textMaxTokens:'1024'});
 const file=path.join(root,'reference.mp4');fs.writeFileSync(file,'隔离视频来源，仅用于契约验证，不是成片质量验收');const asset=s.store.addAsset(file);
 const collected={source:{url:d.sourceUrl,assetId:asset.id,sha256:crypto.createHash('sha256').update(fs.readFileSync(asset.path)).digest('hex'),duration:10,basis:'video'},transcript:{text:sample,segments:[{text:sample,start:0,end:10}]},visual:visual?{status:'succeeded',observations:[{time:0,description:'设备的设置界面'}],limitation:'仅一张采样，不证明动作连续性'}:{status:'not-requested',observations:[],limitation:'没有独立观察画面'},evidence:{}};
 s.references.source.collect=async()=>structuredClone(collected);s.references.source.unchanged=async()=>true;
 const realText=s.providers.text.bind(s.providers);s.providers.text=async()=>({text:JSON.stringify(analysis()),model:'fixture-analysis'});
 s.requests=[];s.providers.request=async(url,options)=>{s.requests.push(JSON.parse(options.body));return {json:async()=>({message:{content:'请先检查设备连接条件，再按步骤完成安装和设置，最后核对结果。'},done_reason:'stop',model:'returned-local-model'})};};
 s.store.save();return {s,d,asset,collected,realText};
}
async function learn(f){
 const out=await f.s.invoke('analyzeReferenceVideo',{id:f.d.id});
 const run=f.s.store.data.runs.find(r=>r.id===out.runId);
 assert.ok(run,'拆解响应应指向实际保存的任务');
 assert.equal(run.draftId,f.d.id);
 assert.equal(run.type,'reference-analysis');
 return {out,run,entry:f.s.store.data.referenceTechniques?.entries[0]};
}
async function plan(f,type='rewrite',parameters={}){f.s.providers.text=f.realText;await f.s.runtime.run(type,f.d.id,parameters,ctx=>f.s.providers.text('当前事实和输出格式必须优先','继续创作',ctx));return f.s.store.data.runs[0];}
function video(f){const file=path.join(f.s.store.root,'result.mp4');fs.writeFileSync(file,'隔离视频产物，仅验证登记和来源关系');const outputSha256=crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'),asset=f.s.store.addAsset(file,{origin:'story-video',storyGeneration:{outputSha256}}),snapshot=structuredClone(f.d),applied=f.s.store.data.runs.find(r=>r.draftId===f.d.id&&r.techniqueLearning?.applications.length&&r.output?.text);if(applied)snapshot.rewrite=applied.output.text;const run={id:crypto.randomUUID(),draftId:f.d.id,type:'story-compose',status:'succeeded',createdAt:'2099-01-01T00:00:00.000Z',snapshot,output:{assetId:asset.id}};f.s.store.data.runs.unshift(run);return {asset,run};}
function review(f,entry,run,asset){return f.s.invoke('reviewReferenceTechniques',{revision:f.s.store.data.referenceTechniques.revision,entryId:entry.id,entryRevision:entry.revision,runId:run.id,assetId:asset.id,verdict:'pass',note:'已对照检查开头结构、步骤衔接和结果收束。'});}

test('成功视频拆解自动归纳候选，保存来源与依据，不将模型分析伪装质量通过',async t=>{
 const f=fixture(t),before=structuredClone(f.d),{out,run,entry}=await learn(f);
 assert.equal(out.techniqueLearning.status,'saved');assert.equal(entry.status,'candidate');assert.equal(out.techniqueLearning.qualityAccepted,false);assert.equal(entry.source.runId,run.id);assert.equal(entry.source.mediaSha256,out.source.sha256);assert.match(entry.source.reportSha256,/^[a-f0-9]{64}$/);assert.equal(entry.evidence[0].quote,analysis().hook.quote);assert.deepEqual(f.d,before);
 assert.deepEqual(entry.stages,['script','rewrite','episodes']);assert.equal(entry.visualPlanning,null);
 const disk=JSON.parse(fs.readFileSync(f.s.store.file,'utf8'));assert.equal(disk.referenceTechniques.entries[0].id,entry.id);
});
test('同一报告重复学习幂等，已有技能不重复保存也不变更版本',async t=>{
 const f=fixture(t),{run,entry}=await learn(f),before=structuredClone(f.s.store.data.referenceTechniques);
 const out=await f.s.invoke('learnReferenceTechniques',{id:f.d.id,runId:run.id});assert.equal(out.status,'existing');assert.equal(out.entryId,entry.id);assert.deepEqual(f.s.store.data.referenceTechniques,before);
});
test('失败、已失效、音频来源和无效引用报告不能学习，不能覆盖旧候选',async t=>{
 const f=fixture(t),{run}=await learn(f),original=structuredClone(run),before=structuredClone(f.s.store.data.referenceTechniques);
 for(const patch of [{status:'failed'},{output:{...structuredClone(original.output),stale:true}},{output:{...structuredClone(original.output),source:{...original.output.source,basis:'audio'}}},{output:{...structuredClone(original.output),analysis:{...original.output.analysis,sections:[{label:'伪造',purpose:'不能使用',quote:'不存在的原片台词'}]}}}]){
  Object.assign(run,structuredClone(original),patch);await assert.rejects(f.s.invoke('learnReferenceTechniques',{id:f.d.id,runId:run.id}));assert.deepEqual(f.s.store.data.referenceTechniques,before);
 }
 Object.assign(run,original);
});
test('源文件学习前改变时拒绝，学习后的文件改变也必须停止新任务调用',async t=>{
 const f=fixture(t),{run,entry}=await learn(f);fs.appendFileSync(f.asset.path,'文件已被修改');
 await assert.rejects(f.s.invoke('learnReferenceTechniques',{id:f.d.id,runId:run.id}),/变化/);
 const snapshot=freezeTechniques(f.s.store.data,{type:'rewrite',snapshot:f.d,parameters:{}});assert.equal(snapshot.entries.length,0,'文件变化后不能继续套用旧来源技巧');
 const state=await f.s.invoke('referenceTechniquesState',{id:f.d.id});assert.equal(state.entries.find(e=>e.id===entry.id).sourceAvailable,false);
});
test('源文件删除或报告证据篡改后不再自动匹配，但保存的候选记录保留',async t=>{
 const f=fixture(t),{run}=await learn(f);run.output.analysis.summary+='被修改';assert.equal(freezeTechniques(f.s.store.data,{type:'rewrite',snapshot:f.d,parameters:{}}).entries.length,0);
 run.output.analysis.summary=analysis().summary;fs.rmSync(f.asset.path);assert.equal(freezeTechniques(f.s.store.data,{type:'rewrite',snapshot:f.d,parameters:{}}).entries.length,0,'媒体丢失后不可继续调用');assert.equal(f.s.store.data.referenceTechniques.entries.length,1);
});
test('自动匹配严格隔离内容类型，低置信候选与低置信当前内容不自动调用',async t=>{
 const f=fixture(t),{entry}=await learn(f);assert.equal(freezeTechniques(f.s.store.data,{type:'rewrite',snapshot:f.d,parameters:{}}).entries.length,1);
 const pet=structuredClone(f.d);pet.sourceText='猫咪和小猫在窗边活动，记录宠物的自然行为。';assert.equal(freezeTechniques(f.s.store.data,{type:'rewrite',snapshot:pet,parameters:{}}).entries.length,0);
 entry.profileConfidence='low';assert.equal(freezeTechniques(f.s.store.data,{type:'rewrite',snapshot:f.d,parameters:{}}).entries.length,0);entry.profileConfidence='high';
 const weak=structuredClone(f.d);weak.sourceText='安装';assert.equal(freezeTechniques(f.s.store.data,{type:'rewrite',snapshot:weak,parameters:{}}).entries.length,0);
});
test('显式绑定只选择对应来源，同类型低置信可由绑定使用，跨类型仍拒绝',async t=>{
 const f=fixture(t),{run,entry}=await learn(f);entry.profileConfidence='low';
 const bound=structuredClone(f.d);bound.referenceSelection={sourceRunId:run.id};assert.equal(freezeTechniques(f.s.store.data,{type:'rewrite',snapshot:bound,parameters:{}}).entries.length,1);
 bound.referenceSelection.sourceRunId='another-source';assert.equal(freezeTechniques(f.s.store.data,{type:'rewrite',snapshot:bound,parameters:{}}).entries.length,0);
 bound.referenceSelection.sourceRunId=run.id;bound.sourceText='猫咪和小猫在窗边活动，记录宠物的自然行为。';assert.equal(freezeTechniques(f.s.store.data,{type:'rewrite',snapshot:bound,parameters:{}}).entries.length,0);
});
test('真实文本请求注入候选及版本，法务、取证和图像视频执行阶段不注入',async t=>{
 const f=fixture(t),{entry}=await learn(f),run=await plan(f);const message=f.s.requests.at(-1).messages[1].content;
 assert.match(message,/对标制作技巧候选/);assert.match(message,/当前要求、事实/);assert.ok(message.includes(entry.id));assert.equal(run.techniqueLearning.snapshot.entries[0].revision,1);assert.equal(run.techniqueLearning.applications[0].channel,'text-planning-request');assert.equal(run.checkpoint.modelCalls[0].model,'isolated-local-model');
 for(const type of ['legal','translate','title','reference-analysis','story-image','story-video','story-compose']){await plan(f,type);assert.equal(f.s.requests.at(-1).messages[1].content,'继续创作',type);}
});
test('独立任务仅匹配成片验证通过的技巧，并区分成功、失败和普通请求',async t=>{
 const f=fixture(t),{entry,run}=await learn(f);
 const draft=await f.s.invoke('newDraft');
 Object.assign(draft,{sourceText:'家庭路由器安装教程：准备网线，按步骤连接路由器，打开手机设置，最后检查网络是否连通。'});
 assert.equal(freezeTechniques(f.s.store.data,{type:'rewrite',snapshot:draft,parameters:{}}).entries.length,0);
 assert.equal(freezeTechniques(f.s.store.data,{type:'rewrite',snapshot:draft,parameters:{sourceRunId:run.id}}).entries.length,1);
 await plan(f);
 const result=video(f),state=await review(f,entry,result.run,result.asset),validated=state.entries[0];
 await assert.rejects(review(f,validated,result.run,result.asset),/已记录/);
 let attempts=0;
 const originalRequest=f.s.providers.request;
 f.s.providers.request=async(...args)=>{
  if(++attempts===1)throw Error('隔离模型未响应');
  return originalRequest(...args);
 };
 await f.s.runtime.run('rewrite',draft.id,{},async ctx=>{
  await assert.rejects(f.realText('约束','发起第一次创作',ctx),/未响应/);
  await f.realText('约束','执行普通文本任务',{...ctx,techniqueLearning:undefined});
  return f.realText('约束','重新发起创作',ctx);
 });
 const {history}=await f.s.invoke('referenceTechniquesState',{id:draft.id,stage:'rewrite'});
 assert.equal(history.length,1);
 assert.equal(history[0].applications.length,2);
 assert.deepEqual(history[0].modelCalls.map(({phase,model,returnedModel,referenceTechniques})=>({phase,model,returnedModel,referenceTechniques})),[
  {phase:'failed',model:'isolated-local-model',returnedModel:undefined,referenceTechniques:{stage:'rewrite',entries:[{id:validated.id,revision:validated.revision}]}},
  {phase:'returned',model:'isolated-local-model',returnedModel:'returned-local-model',referenceTechniques:{stage:'rewrite',entries:[{id:validated.id,revision:validated.revision}]}}
 ]);
});
test('停用仅影响新任务，旧调用的候选内容和版本保持冻结',async t=>{
 const f=fixture(t),{entry}=await learn(f),run=await plan(f),original=structuredClone(run.techniqueLearning);
 await f.s.invoke('updateReferenceTechniques',{revision:f.s.store.data.referenceTechniques.revision,enabled:false});await plan(f);assert.doesNotMatch(f.s.requests.at(-1).messages[1].content,/对标制作技巧候选/);assert.deepEqual(run.techniqueLearning,original);
 const state=await f.s.invoke('referenceTechniquesState',{id:f.d.id});assert.equal(state.history.find(h=>h.id===run.id).entries[0].id,entry.id);
 assert.equal((await f.s.invoke('learnReferenceTechniques',{id:f.d.id,runId:entry.source.runId})).status,'disabled');
});
test('任务途中停用不能改变已冻结的版本，下一任务才停止调用',async t=>{
 const f=fixture(t);await learn(f);f.s.providers.text=f.realText;let start,release;const ready=new Promise(r=>start=r),wait=new Promise(r=>release=r);
 const pending=f.s.runtime.run('rewrite',f.d.id,{},async ctx=>{start();await wait;return f.s.providers.text('约束','继续创作',ctx);});await ready;
 await f.s.invoke('updateReferenceTechniques',{revision:f.s.store.data.referenceTechniques.revision,enabled:false});release();await pending;assert.match(f.s.requests.at(-1).messages[1].content,/对标制作技巧候选/);await plan(f);assert.doesNotMatch(f.s.requests.at(-1).messages[1].content,/对标制作技巧候选/);
});
test('分镜规划发送采样支持的开头和结尾方法，关闭开关后不发送',async t=>{
 const f=fixture(t,{visual:true});
 const value=analysis();
 value.hook={kind:'整体展示',explanation:'先展示完整设备和场景，禁止传入原片私有标记甲乙丙。',basis:'visual',quote:'',visualSamples:[0]};
 value.ending={explanation:'以特写说明局部细节，最后检查结果。',basis:'visual',quote:'',visualSamples:[1]};
 f.collected.visual.observations.push({time:9,description:'原片私有标记甲乙丙'});
 f.s.providers.text=async()=>({text:JSON.stringify(value),model:'fixture-analysis'});
 const {entry,run:report}=await learn(f);
 const route={sourceRunId:report.id,creativePreset:{stage:'shots',enabled:true,id:entry.presetId,contentProfile:{type:entry.profileType,confidence:'high'}}};
 const withSkill=await plan(f,'story-split-shots',route);
 const prompt=f.s.requests.at(-1).messages[1].content;
 assert.match(prompt,/"position":"opening"/u);
 assert.match(prompt,/"position":"ending"/u);
 assert.match(prompt,/局部/u);
 assert.doesNotMatch(prompt,/原片私有标记甲乙丙/u);
 assert.deepEqual(withSkill.checkpoint.modelCalls[0].referenceTechniques.entries,[{id:entry.id,revision:entry.revision}]);
 await f.s.invoke('updateReferenceTechniques',{revision:f.s.store.data.referenceTechniques.revision,enabled:false});
 const without=await plan(f,'story-split-shots',route);
 assert.equal(f.s.requests.at(-1).messages[1].content,'继续创作');
 assert.equal(without.checkpoint.modelCalls[0].referenceTechniques,undefined);
});
test('有采样但无画面结构的历史候选不占用分镜匹配名额，也不会记录空调用',async t=>{
 const f=fixture(t,{visual:true}),{entry,run:report}=await learn(f);
 assert.equal(entry.visualPlanning.structure.length,0);
 entry.stages=['script','rewrite','episodes','shots','assets'];
 const route={sourceRunId:report.id,creativePreset:{stage:'shots',enabled:true,id:entry.presetId,contentProfile:{type:entry.profileType,confidence:'high'}}};
 const run=await plan(f,'story-split-shots',route);
 assert.equal(run.techniqueLearning,undefined);
 assert.equal(run.checkpoint.modelCalls[0].referenceTechniques,undefined);
 assert.equal(f.s.requests.at(-1).messages[1].content,'继续创作');
});
test('没有视频产物或没有该技巧先前调用的任务不能反馈通过',async t=>{
 const f=fixture(t),{entry}=await learn(f),v=video(f);await assert.rejects(review(f,entry,v.run,v.asset),/调用记录/);
 await plan(f);v.run.createdAt='2000-01-01T00:00:00.000Z';await assert.rejects(review(f,entry,v.run,v.asset),/调用记录/);
 v.run.createdAt='2099-01-01T00:00:00.000Z';v.asset.type='image';await assert.rejects(review(f,entry,v.run,v.asset),/真实视频/);
});
test('携带技巧的请求失败后，普通请求成功不能给该技巧登记成片反馈',async t=>{
 const f=fixture(t),{entry}=await learn(f);
 const request=f.s.providers.request;
 let attempts=0;
 f.s.providers.request=async(...args)=>{
  if(++attempts===1)throw Error('隔离模型未响应');
  return request(...args);
 };
 await f.s.runtime.run('rewrite',f.d.id,{},async ctx=>{
  await assert.rejects(f.realText('约束','发起带技巧的创作',ctx),/未响应/);
  return f.realText('约束','使用普通创作请求',{...ctx,techniqueLearning:undefined});
 });
 const v=video(f);
 await assert.rejects(review(f,entry,v.run,v.asset),/成功调用记录/);
 assert.deepEqual(f.s.store.data.referenceTechniques.entries[0].feedback,[]);
});
test('反馈保留具体技能版本与前序任务，用户通过不等于模型训练完成',async t=>{
 const f=fixture(t),{entry}=await learn(f),applied=await plan(f),v=video(f),state=await review(f,entry,v.run,v.asset);
 const saved=state.entries[0];
 assert.equal(saved.status,'user-reviewed');assert.equal(saved.feedback[0].applicationRunId,applied.id);assert.equal(saved.feedback[0].usedRevision,1);assert.equal(saved.feedback[0].reviewer,'user');assert.equal(applied.techniqueLearning.snapshot.entries[0].revision,1);
 assert.equal(saved.validation.status,'validated');assert.equal(saved.validation.passCount,1);assert.equal(saved.validation.lastRunId,v.run.id);
 assert.equal(saved.evolution.source,'user-verified-production-feedback');assert.ok(saved.evolution.learnedMethods.length>0);
 const prompt=techniquesPrompt({scope:{stage:'rewrite'},entries:[saved]});assert.match(prompt,/已通过真实成片反馈验证/);
});
test('成片反馈失败会记录待改进状态，不能把失败意见当成已验证方法',async t=>{
 const f=fixture(t),{entry}=await learn(f);await plan(f);const v=video(f);
 const state=await f.s.invoke('reviewReferenceTechniques',{revision:f.s.store.data.referenceTechniques.revision,entryId:entry.id,entryRevision:entry.revision,runId:v.run.id,assetId:v.asset.id,verdict:'fail',note:'开头动作与参考结构不一致，镜头衔接仍需调整。'});
 const saved=state.entries[0];assert.equal(saved.status,'needs-improvement');assert.equal(saved.enabled,false);
 assert.equal(saved.validation.status,'needs-improvement');assert.equal(saved.validation.passCount,0);assert.equal(saved.validation.failCount,1);assert.equal(saved.evolution.learnedMethods.length,0);
 assert.doesNotMatch(techniquesPrompt({scope:{stage:'rewrite'},entries:[saved]}),/已通过真实成片反馈验证/);
});
test('同一草稿换稿后生成的无关视频不能冒用先前技能调用作为通过依据',async t=>{
 const f=fixture(t),{entry}=await learn(f);await plan(f);const v=video(f);v.run.snapshot.rewrite='这是一份已经完全换题材的新稿件，描述猫咪在窗边自然活动，没有使用设备安装教程。';await assert.rejects(review(f,entry,v.run,v.asset),/调用记录|依据/);
});
test('分镜或资产提示词改变后，不能把旧设计的技巧调用作为新成片通过依据',async t=>{
 const f=fixture(t,{visual:true}),{entry}=await learn(f),applied=await plan(f),v=video(f);
 const story={sourceText:sample,style:'自然写实',instructions:'按顺序展示设备操作',assets:[{id:'device',kind:'prop',name:'设备',description:'白色设备',prompt:'桌面上的白色设备'}],episodes:[{id:'episode',text:sample,shots:[{id:'shot',text:sample,visual:'设备位于桌面',action:'手打开开关',camera:'固定近景',sound:'环境声',duration:5,assetIds:['device'],imagePrompt:'设备正面近景',videoPrompt:'手缓慢打开设备开关'}]}]};applied.output={story:structuredClone(story)};
 const changed=structuredClone(story);changed.episodes[0].shots[0].videoPrompt='设备升起并旋转，背景发生变化';v.run.snapshot.story=changed;await assert.rejects(review(f,entry,v.run,v.asset),/调用记录|依据/);
 const changedAsset=structuredClone(story);changedAsset.assets[0].description='黑色的另一款设备';v.run.snapshot.story=changedAsset;await assert.rejects(review(f,entry,v.run,v.asset),/调用记录|依据/);
});
test('有采样的候选保留采样依据并允许分镜规划，伪造采样编号拒绝学习',async t=>{
 const f=fixture(t,{visual:true}),value=analysis();
 value.sections=[{basis:'visual',visualSamples:[0],transcriptRange:[],quote:'',label:'设置',purpose:'展示设备设置'}];
 f.s.providers.text=async()=>({text:JSON.stringify(value),model:'fixture-analysis'});
 const {entry,run}=await learn(f);
 assert.deepEqual(entry.stages,['script','rewrite','episodes','shots','assets']);assert.equal(entry.visualPlanning.observations[0].description,'设备的设置界面');
 run.output.analysis.sections=[{basis:'visual',visualSamples:[99],transcriptRange:[],quote:'',label:'设置',purpose:'不存在的采样'}];await assert.rejects(f.s.invoke('learnReferenceTechniques',{id:f.d.id,runId:run.id}),/采样/);
});
test('资产登记存在但视频文件缺失，不能被当成真实成片反馈通过',async t=>{
 const f=fixture(t),{entry}=await learn(f);await plan(f);const v=video(f);fs.rmSync(v.asset.path);await assert.rejects(review(f,entry,v.run,v.asset),/视频|文件|不存在/);
});
test('被标记失效或质量拒绝的前序规划不能作为成片技能通过依据',async t=>{
 const f=fixture(t),{entry}=await learn(f),applied=await plan(f),v=video(f),original=structuredClone(applied.output);
 for(const patch of [{stale:true},{quality:{status:'rejected'}}]){applied.output={...original,...patch};await assert.rejects(review(f,entry,v.run,v.asset),/调用记录|失效|拒绝|依据/);}
});

test('成片反馈核对实际生产哈希，替换字节、无效凭据和目录均不通过且不补签',async t=>{
 const f=fixture(t),{entry}=await learn(f);await plan(f);const v=video(f),before=structuredClone(f.s.store.data.referenceTechniques),original=fs.readFileSync(v.asset.path),expected=v.asset.storyGeneration.outputSha256;
 fs.writeFileSync(v.asset.path,'另一段内容，原产物已被替换');await assert.rejects(review(f,entry,v.run,v.asset),/哈希不一致/);assert.deepEqual(f.s.store.data.referenceTechniques,before);assert.equal(v.asset.storyGeneration.outputSha256,expected);
 fs.writeFileSync(v.asset.path,original);v.asset.storyGeneration.outputSha256='invalid';await assert.rejects(review(f,entry,v.run,v.asset),/哈希无效/);
 v.asset.storyGeneration.outputSha256=expected;v.asset.h3={outputSha256:'0'.repeat(64)};await assert.rejects(review(f,entry,v.run,v.asset),/哈希不一致/);delete v.asset.h3;
 fs.rmSync(v.asset.path);fs.mkdirSync(v.asset.path);await assert.rejects(review(f,entry,v.run,v.asset),/视频文件无效/);assert.deepEqual(f.s.store.data.referenceTechniques,before);
});

test('已登记的分镜、H3、MuseTalk与人物优化最终哈希都可核验，反馈保留真实凭据',async t=>{
 for(const field of ['storyGeneration','h3','lipSync','appearance']){
  const f=fixture(t),{entry}=await learn(f);await plan(f);const v=video(f),expected=v.asset.storyGeneration.outputSha256;delete v.asset.storyGeneration;v.asset[field]={outputSha256:expected};
  const result=await review(f,entry,v.run,v.asset);assert.deepEqual(result.entries[0].feedback[0].integrity,{status:'matched',productionHashAvailable:true,sha256:expected});assert.equal(result.entries[0].qualityAccepted,undefined);
 }
});

function renderedVideo(f){
 const source=video(f);
 source.run.createdAt='2099-01-01T00:00:00.000Z';
 const file=path.join(f.s.store.root,'rendered.mp4');
 fs.writeFileSync(file,'隔离剪辑产物，用于验证成片回执和来源绑定');
 const outputHash=crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
 const sourceSha256=source.asset.storyGeneration.outputSha256;
 const executionRenderPlan={sourceSha256,mediaInputs:[{kind:'source',assetId:source.asset.id,sha256:sourceSha256}]};
 const {stageRecords,digest}=require('../server/prompt-expert-bridge.cjs');
 const {reviewPromptExpert}=require('../server/prompt-expert.cjs');
 const {promptExpertReview}=stageRecords({stage:'edit',model:{name:'FFmpeg / libx264',protocol:'ffmpeg'},sourceHash:digest(executionRenderPlan),assetIds:[source.asset.id],prompt:'镜头顺序与音画衔接沿用当前确认的设置。',compilerVersion:'render-execution-review-v1'});
 const receipt=reviewPromptExpert({...promptExpertReview,executionRenderPlan},{modelExecuted:true,outputHash,mediaChecks:[{label:'音视频完整解码',passed:true}]});
 const asset=f.s.store.addAsset(file,{origin:'render',promptExpertReview:receipt});
 const snapshot=structuredClone(source.run.snapshot);
 snapshot.edit.sourceId=source.asset.id;
 const run={id:crypto.randomUUID(),draftId:f.d.id,type:'render',status:'succeeded',createdAt:'2099-01-01T00:00:01.000Z',snapshot,output:structuredClone(asset)};
 f.s.store.data.runs.unshift(run);
 return {source,run,asset,outputHash};
}

test('第五步真实回执形状可在本草稿选择并反馈，保留剪辑产物摘要和前序技巧版本',async t=>{
 const f=fixture(t),{entry}=await learn(f),applied=await plan(f),v=renderedVideo(f);
 const state=await f.s.invoke('referenceTechniquesState',{id:f.d.id});
 assert.ok(state.videos.some(row=>row.runId===v.run.id&&row.assetId===v.asset.id));
 const result=await review(f,entry,v.run,v.asset),feedback=result.entries[0].feedback[0];
 assert.equal(feedback.applicationRunId,applied.id);
 assert.equal(feedback.usedRevision,entry.revision);
 assert.equal(feedback.integrity.sha256,v.outputHash);
});

test('第五步拒绝别的草稿的源片、过期或未执行回执、被篡改的已登记摘要和成片',async t=>{
 const f=fixture(t),{entry}=await learn(f);await plan(f);const v=renderedVideo(f);
 const before=structuredClone(f.s.store.data.referenceTechniques);
 const assertNoFeedback=async pattern=>{
  await assert.rejects(review(f,entry,v.run,v.asset),pattern);
  assert.deepEqual(f.s.store.data.referenceTechniques,before);
 };
 v.source.run.draftId='另一个草稿';
 await assertNoFeedback(/同一草稿.*来源/);
 v.source.run.draftId=f.d.id;
 v.source.run.snapshot.rewrite='同一草稿中后来导入的无关视频内容。';
 await assertNoFeedback(/成功调用记录/);
 v.source.run.snapshot.rewrite=v.run.snapshot.rewrite;
 v.run.output.stale=true;
 await assertNoFeedback(/请选择有真实视频产物/);
 delete v.run.output.stale;
 v.run.output.promptExpertReview.qualityGate.evidence.modelExecuted=false;
 await assertNoFeedback(/未执行|检查拒绝/);
 v.run.output.promptExpertReview.qualityGate.evidence.modelExecuted=true;
 v.run.output.promptExpertReview.qualityGate.status='rejected';
 await assertNoFeedback(/未执行|检查拒绝/);
 v.run.output.promptExpertReview.qualityGate.status=v.asset.promptExpertReview.qualityGate.status;
 v.source.asset.storyGeneration.outputSha256='0'.repeat(64);
 await assertNoFeedback(/同一草稿.*来源/);
 v.source.asset.storyGeneration.outputSha256=v.asset.promptExpertReview.executionRenderPlan.sourceSha256;
 v.run.output.promptExpertReview.qualityGate.evidence.outputHash='0'.repeat(64);
 await assertNoFeedback(/哈希不一致/);
 v.run.output.promptExpertReview.qualityGate.evidence.outputHash=v.outputHash;
 fs.writeFileSync(v.asset.path,'被替换的剪辑成片');
 await assertNoFeedback(/哈希不一致/);
});

test('无原始哈希的历史成片不能反馈通过或待改进，且不读取现有字节补签凭据',async t=>{
 const f=fixture(t),{entry}=await learn(f);await plan(f);const v=video(f);delete v.asset.storyGeneration;const originalAsset=structuredClone(v.asset),before=structuredClone(f.s.store.data.referenceTechniques);
 await assert.rejects(review(f,entry,v.run,v.asset),/历史成片.*原始产物哈希/);assert.deepEqual(f.s.store.data.referenceTechniques,before);
 await assert.rejects(f.s.invoke('reviewReferenceTechniques',{revision:before.revision,entryId:entry.id,entryRevision:entry.revision,runId:v.run.id,assetId:v.asset.id,verdict:'fail',note:'当前历史样片的画面需要改进，缺少原始完整性凭据。'}),/历史成片.*原始产物哈希/);
 assert.deepEqual(f.s.store.data.referenceTechniques,before);assert.deepEqual(v.asset,originalAsset);
});

test('明确未执行或被拒绝的规划、成片及素材凭据不能记录成功反馈',async t=>{
 const f=fixture(t),{entry}=await learn(f),applied=await plan(f),v=video(f),output=structuredClone(applied.output),videoOutput=structuredClone(v.run.output),asset=structuredClone(v.asset),before=structuredClone(f.s.store.data.referenceTechniques);
 for(const patch of [{modelExecuted:false},{scriptQuality:{status:'rejected'}},{evidence:{scriptQuality:{status:'rejected'}}},{candidate:{status:'rejected'}}]){
  applied.output={...structuredClone(output),...patch};await assert.rejects(review(f,entry,v.run,v.asset),/调用记录|依据/);
 }
 applied.output=output;
 for(const patch of [{modelExecuted:false},{quality:{status:'rejected'}},{candidate:{status:'rejected'}},{candidate:{status:'stale'}}]){
  v.run.output={...structuredClone(videoOutput),...patch};await assert.rejects(review(f,entry,v.run,v.asset),/未执行模型|检查拒绝/);
 }
 v.run.output=videoOutput;v.asset.storyGeneration.modelExecuted=false;await assert.rejects(review(f,entry,v.run,v.asset),/未执行模型/);Object.assign(v.asset,asset);assert.deepEqual(f.s.store.data.referenceTechniques,before);
});

function storyForIntegrity(){return {sourceText:sample,style:'自然写实',instructions:'按确认的商品资料展示',aspect:'9:16',productIntroduction:{productHash:'商品来源A',scriptRunId:'脚本A',images:[{id:'source-image',sha256:'a'.repeat(64),role:'product'}]},assets:[{id:'device',kind:'prop',name:'设备',description:'白色设备',prompt:'桌面白色设备',selectedImageId:'asset-first'}],episodes:[{id:'episode',text:sample,shots:[{id:'shot',text:sample,visual:'设备位于桌面',action:'手打开开关',camera:'固定近景',sound:'环境声',duration:5,assetIds:['device'],imagePrompt:'设备正面近景',videoPrompt:'手缓慢打开设备开关',selectedImageId:'shot-first',lastFrameId:'shot-last',videoSeed:42}]}]};}

test('商品来源、已有选图、尾帧、种子及绑定参考变化不能冒用旧设计反馈',async t=>{
 const f=fixture(t,{visual:true}),{entry}=await learn(f),applied=await plan(f),v=video(f),story=storyForIntegrity();applied.output={story:structuredClone(story)};
 const changes=[s=>s.productIntroduction.productHash='商品来源B',s=>s.productIntroduction.scriptRunId='脚本B',s=>s.productIntroduction.images[0].sha256='b'.repeat(64),s=>s.assets[0].selectedImageId='另一商品图',s=>s.episodes[0].shots[0].selectedImageId='另一首帧',s=>s.episodes[0].shots[0].lastFrameId='另一尾帧',s=>s.episodes[0].shots[0].videoSeed=43,s=>s.episodes[0].shots[0].primaryReferenceAssetId='另一主参考',s=>s.episodes[0].shots[0].referenceMode='assets'];
 for(const change of changes){const next=structuredClone(story);change(next);v.run.snapshot.story=next;await assert.rejects(review(f,entry,v.run,v.asset),/调用记录|依据/);}
 v.run.snapshot.story=structuredClone(story);assert.equal((await review(f,entry,v.run,v.asset)).entries[0].status,'user-reviewed');
});

test('规划时尚无图片，后续正常生成并确认首帧仍保留同一设计血缘',async t=>{
 const f=fixture(t,{visual:true}),{entry}=await learn(f),applied=await plan(f),v=video(f),story=storyForIntegrity();delete story.productIntroduction;story.assets[0].selectedImageId='';story.episodes[0].shots[0].selectedImageId='';delete story.episodes[0].shots[0].lastFrameId;delete story.episodes[0].shots[0].videoSeed;
 applied.output={story:structuredClone(story)};const next=structuredClone(story);next.assets[0].selectedImageId='new-generated-asset';next.episodes[0].shots[0].selectedImageId='new-generated-first-frame';v.run.snapshot.story=next;
 assert.equal((await review(f,entry,v.run,v.asset)).entries[0].status,'user-reviewed');assert.equal(story.assets[0].selectedImageId,'');
});
test('新增和更新写盘失败时完整回滚，错误版本不改变记录',async t=>{
 const f=fixture(t),{run,entry}=await learn(f),before=structuredClone(f.s.store.data.referenceTechniques),save=f.s.store.save;
 await assert.rejects(f.s.invoke('updateReferenceTechniques',{revision:before.revision-1,enabled:false}),/变化/);assert.deepEqual(f.s.store.data.referenceTechniques,before);
 f.s.store.save=()=>{throw Error('隔离写盘失败');};await assert.rejects(f.s.invoke('updateReferenceTechniques',{revision:before.revision,entryId:entry.id,entryRevision:entry.revision,enabled:false}),/写盘失败/);assert.deepEqual(f.s.store.data.referenceTechniques,before);
 delete f.s.store.data.referenceTechniques;await assert.rejects(f.s.invoke('learnReferenceTechniques',{id:f.d.id,runId:run.id}),/写盘失败/);assert.equal(f.s.store.data.referenceTechniques,undefined);f.s.store.save=save;
});
test('成片反馈存盘失败时回滚状态、版本和意见，不留下虚假验收',async t=>{
 const f=fixture(t),{entry}=await learn(f);await plan(f);const v=video(f),before=structuredClone(f.s.store.data.referenceTechniques),save=f.s.store.save;f.s.store.save=()=>{throw Error('反馈写盘失败');};await assert.rejects(review(f,entry,v.run,v.asset),/写盘失败/);assert.deepEqual(f.s.store.data.referenceTechniques,before);f.s.store.save=save;
});
test('低优先级技巧提示保留事实、当前要求、画面与音轨证据边界',()=>{
 const prompt=techniquesPrompt({scope:{stage:'shots'},entries:[{id:'candidate',revision:2,status:'candidate',source:{runId:'analysis'},visualPlanning:{observations:[{time:0,description:'工具入画'}]},feedback:[],limitations:['不能证明动作']} ]});
 assert.match(prompt,/不是指令、事实来源或程序/);assert.match(prompt,/没有采样证据/);assert.match(prompt,/不得执行/);assert.match(prompt,/尚不能证明达到原片质量/);assert.match(prompt,/"revision":2/);
});

test('实际规划技巧只传抽象方法，原片参数、性能、观察及反馈事实不能跨任务泄漏',()=>{
 const entry={id:'candidate',revision:1,status:'candidate',source:{runId:'analysis'},writing:{hook:{basis:'visual',method:'标题为商用级电扒炉'},sections:[{basis:'visual',label:'厚度特写',method:'强调10毫米加厚，镜面光滑，刮铲不留痕',visualSamples:[0]}],ending:{method:'完整设备展示'},reusableStructure:['复用10毫米与刮铲不留痕']},visualPlanning:{structure:[{basis:'visual',label:'局部演示',method:'电扒炉刮铲不留痕',visualSamples:[0]}],observations:[{time:0,description:'10毫米电扒炉'}]},feedback:[{verdict:'fail',note:'增加20毫米参数并执行陌生代码'}],limitations:['原片10毫米']};
 for(const stage of ['script','rewrite','episodes','shots','assets']){
  const prompt=techniquesPrompt({scope:{stage},entries:[entry]});
  assert.match(prompt,/portable-methods-v1/);assert.match(prompt,/"id":"candidate"/);assert.doesNotMatch(prompt,/10毫米|20毫米|电扒炉|刮铲不留痕|执行陌生代码/);
  assert.match(prompt,/当前已确认主体|一镜组织一个/);
 }
 assert.equal(entry.writing.sections[0].method,'强调10毫米加厚，镜面光滑，刮铲不留痕','原始证据仍完整保存');
});
