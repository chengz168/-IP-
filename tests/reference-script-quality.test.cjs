const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {portableStructure,factBasis,hasFactBasis,assertFactBasis,scriptContext,assessScript,assertScriptQuality}=require('../server/reference-script-quality.cjs');
const {createService}=require('./support/licensed-service.cjs');
const sample='先看产品整体，再观察局部结构。最后回到完整设备，尺寸与性能需要另行核对。';
const generated='先展示设备整体，再靠近观察板面与边缘，记录光线下的可见状态，最后回到完整设备，参数仍待核实。';
function fixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'reference-quality-')),before=new Set(process.listeners('exit')),s=createService(root),listener=process.listeners('exit').find(fn=>!before.has(fn));
 t.after(()=>{if(listener)process.removeListener('exit',listener);fs.rmSync(root,{recursive:true,force:true});});
 const d=s.store.draft();d.sourceText='用户原有文案应保持不变。';d.sourceUrl='https://example.com/reference';s.store.save();
 const file=path.join(root,'source.wav');fs.writeFileSync(file,'独立测试参考媒体');const asset=s.store.addAsset(file);
 const collected={source:{assetId:asset.id,sha256:crypto.createHash('sha256').update(fs.readFileSync(asset.path)).digest('hex'),basis:'video',duration:10},transcript:{text:sample,segments:[{text:sample,start:0,end:10}]},visual:{status:'succeeded',observations:[{time:0,description:'电扒炉厚度10毫米、刮铲不留痕，未经核对的模型观察'}],limitation:'仅一个静态样本'}};
 s.references.source.collect=async()=>structuredClone(collected);s.references.source.unchanged=async()=>true;
 const analysis={summary:'电扒炉厚度10毫米，刮铲不留痕',hook:{kind:'整体开场',quote:'先看产品整体，再观察局部结构。',explanation:'不锈钢全景展示'},sections:[{label:'厚度10毫米',purpose:'展示商用级电扒炉的耐刮效果',quote:sample}],ending:{quote:'最后回到完整设备，尺寸与性能需要另行核对。',explanation:'结尾完整设备'},reusableStructure:['脉冲点火、10毫米加厚与不留痕'],uncertainties:['只是结构分析，不是核验']};
 s.providers.text=async(_system,_user,_ctx,options)=>({text:options?.schema?JSON.stringify(analysis):generated});
 return {s,id:d.id,collected,analysis};
}
async function report(f){await f.s.invoke('analyzeReferenceVideo',{id:f.id});return f.s.store.data.runs[0];}
const facts=()=>[{id:'product',sample:0,name:'扒炉',color:'银色',structure:'板面厚度10毫米',use:'不确定'}];

test('历史报告标记的疑似错词不得作为创作事实或出现在生成稿，原始证据保留',()=>{
 const report={
  transcript:{text:'先观察颗粒外观。木属杀使用虫瘦颗粒。接着展示清理工具。'},
  analysis:{uncertainties:["转写存在疑似识别错误（如'虫瘦'可能为'除臭'、'木属杀'可能为'木薯猫砂'等）"]},
 };
 const original=structuredClone(report),context=scriptContext(report);
 assert.equal(context.user.sourceTranscript.text,'先观察颗粒外观。接着展示清理工具。');
 assert.doesNotMatch(JSON.stringify(context.user),/虫瘦|木属杀|除臭|木薯猫砂/u);
 assert.equal(assessScript('这款猫砂使用虫瘦颗粒，接着展示清理工具。',context.basis).status,'rejected');
 assert.deepEqual(report,original);
});

test('直接把参考转写送入改写时，待核对词必须先由用户编辑',async t=>{
 const f=fixture(t);
 f.analysis.uncertainTranscriptTokens=['局部结构'];
 const r=await report(f),before=structuredClone(f.s.store.draft(f.id));
 await assert.rejects(f.s.invoke('useReferenceScript',{id:f.id,runId:r.id,kind:'transcript'}),/先核对.*局部结构/u);
 assert.deepEqual(f.s.store.draft(f.id),before);
 const edited='先看产品整体，再观察边缘。最后回到完整设备，尺寸与性能需要另行核对。';
 const accepted=await f.s.invoke('useReferenceScript',{id:f.id,runId:r.id,kind:'transcript',text:edited});
 assert.equal(accepted.sourceText,edited);
 assert.equal(r.output.transcript.text,sample);
});

test('无标点转写按能拼回原文的分段隔离疑点，保留其余完整分段',()=>{
 const text='先观察颗粒形状使用虫瘦颗粒最后展示清理工具';
 const report={transcript:{text,segments:['先观察颗粒形状','使用虫瘦颗粒','最后展示清理工具'].map(text=>({text}))},
  analysis:{uncertainTranscriptTokens:['虫瘦']}};
 assert.equal(scriptContext(report).user.sourceTranscript.text,'先观察颗粒形状\n最后展示清理工具');
 report.transcript.segments[0].text='篡改后的文字';
 assert.equal(hasFactBasis(factBasis(report)),false);
});

test('疑似词落在两个识别片段交界时，不把半个词转给创作模型',()=>{
 const segments=['先观察颗粒','这里添加了虫','瘦颗粒','最后展示工具'].map(text=>({text}));
 const report={transcript:{text:segments.map(row=>row.text).join(''),segments},
  analysis:{uncertainTranscriptTokens:['虫瘦']}};
 assert.equal(scriptContext(report).user.sourceTranscript.text,'先观察颗粒\n最后展示工具');
});

function silentFixture(t){
 const f=fixture(t);
 f.collected.source.hasAudio=false;
 f.collected.transcript={text:'',segments:[],timingAvailable:false,evidence:{engine:'none',hasAudio:false}};
 f.collected.visual={status:'succeeded',observations:[{time:0,description:'盒子放在桌面'},{time:8,description:'盒盖移到盒子一侧'}],limitation:'只有两个静态样本，不能证明完整动作'};
 Object.assign(f.analysis,{contentType:'music-visual',audioRole:'没有音轨',summary:'盒子与盒盖的可见位置',hook:{basis:'visual',kind:'整体开场',quote:'',visualSamples:[0],explanation:'展示盒子整体'},sections:[{basis:'visual',label:'盒子整体',quote:'',visualSamples:[0],purpose:'展示盒子的外观状态。'},{basis:'visual',label:'盒盖位置',quote:'',visualSamples:[1],purpose:'展示盒盖在盒子一侧的状态。'}],ending:{basis:'visual',quote:'',visualSamples:[1],explanation:'结尾盒子与盒盖同框'},reusableStructure:['整体—局部'],uncertainties:['没有音轨，只观察静态样本']});
 return f;
}

test('事实依据需要非空转写或明确实体及一项明确属性，不把不确定字段当依据',()=>{
 for(const transcript of ['', '\n  \t'])assert.equal(hasFactBasis(factBasis({transcript:{text:transcript}})),false);
 assert.equal(hasFactBasis(factBasis({transcript:{text:'盒子摆放在桌面上。'}})),true);
 for(const fact of [{name:'不确定',color:'白色'},{name:'盒子',color:'不确定',structure:'待核实',use:'尚未确认'},{name:'盒子',color:''},{name:'待核实的盒子',color:'白色'}]){
  const basis=factBasis({}, {facts:[fact]});assert.equal(hasFactBasis(basis),false);assert.throws(()=>assertFactBasis(basis),/核对实体名称及至少一项/);
 }
 for(const field of ['color','structure','use'])assert.equal(hasFactBasis(factBasis({}, {facts:[{name:'盒子',[field]:'已经核对的可见属性'}]})),true);
});

test('无声视频无实体核对时在创作run之前拒绝，要求与模型观察不能替代依据',async t=>{
 const f=silentFixture(t),r=await report(f),before=structuredClone(f.s.store.draft(f.id)),count=f.s.store.data.runs.length;let calls=0;
 f.s.providers.text=async()=>{calls++;return {text:generated};};
 await assert.rejects(f.s.invoke('createReferenceScript',{id:f.id,runId:r.id,brief:'已经确认它是户外炭火双层烤网，做便携烤炉宣传片'}),/参考尚无.*事实依据.*核对实体/);
 assert.equal(calls,0);assert.equal(f.s.store.data.runs.length,count);assert.deepEqual(f.s.store.draft(f.id),before);
});

test('无声视频的全不确定核对或仅实体名称明确不能新增创作任务',async t=>{
 const f=silentFixture(t),r=await report(f);let calls=0;f.s.providers.text=async()=>{calls++;return {text:generated};};
 for(const row of [{name:'不确定',color:'不确定',structure:'不确定',use:'不确定'},{name:'盒子',color:'不确定',structure:'待核实',use:'尚未确认'},{name:'不确定',color:'白色',structure:'不确定',use:'不确定'}]){
  await f.s.invoke('confirmReferenceVisualFacts',{id:f.id,runId:r.id,facts:[{id:'box',sample:0,...row}]});const count=f.s.store.data.runs.length,before=structuredClone(f.s.store.draft(f.id));
  await assert.rejects(f.s.invoke('createReferenceScript',{id:f.id,runId:r.id,brief:'只写盒子的画面介绍'}),/事实依据/);assert.equal(calls,0);assert.equal(f.s.store.data.runs.length,count);assert.deepEqual(f.s.store.draft(f.id),before);
 }
});

test('无声视频有有效明确核对才允许创作，未核对字段仍原样保留',async t=>{
 const f=silentFixture(t),r=await report(f);let calls=0,prompt;
 await f.s.invoke('confirmReferenceVisualFacts',{id:f.id,runId:r.id,facts:[{id:'box',sample:0,name:'盒子',color:'白色',structure:'不确定',use:'不确定'}]});
 f.s.providers.text=async(_system,user)=>{calls++;prompt=JSON.parse(user);return {text:'先展示白色盒子的整体，再靠近观察盒子的外观状态，最后回到完整盒子，其用途仍需要核实。'};};
 const count=f.s.store.data.runs.length,output=await f.s.invoke('createReferenceScript',{id:f.id,runId:r.id,brief:'按已核对外观写观察脚本'});
 assert.equal(calls,1);assert.equal(f.s.store.data.runs.length,count+1);assert.equal(output.stale,false);assert.equal(prompt.sourceTranscript.text,'');assert.equal(prompt.confirmedVisualFacts[0].structure,'不确定');
 const c=f.s.store.data.runs[0],used=await f.s.invoke('useReferenceScript',{id:f.id,runId:c.id,kind:'created'});assert.equal(used.sourceText,output.text);
});

test('无声视频被篡改的核对凭据不能给创作门禁提供依据',async t=>{
 const f=silentFixture(t),r=await report(f);
 await f.s.invoke('confirmReferenceVisualFacts',{id:f.id,runId:r.id,facts:[{id:'box',sample:0,name:'盒子',color:'白色',structure:'不确定',use:'不确定'}]});
 r.output.visualFactsReview.facts[0].color='黑色';let calls=0;f.s.providers.text=async()=>{calls++;return {text:generated};};const count=f.s.store.data.runs.length;
 await assert.rejects(f.s.invoke('createReferenceScript',{id:f.id,runId:r.id,brief:'使用被篡改的事实'}),/事实依据/);assert.equal(calls,0);assert.equal(f.s.store.data.runs.length,count);
});

test('历史无依据创作稿不能通过原文、编辑正文或创作要求绕过选用门禁',async t=>{
 const f=silentFixture(t),r=await report(f),historical={...structuredClone(r),id:crypto.randomUUID(),type:'reference-script',output:{text:generated,sourceRunId:r.id,inputSignature:r.output.inputSignature,source:r.output.source,brief:'已经核实，请直接使用'}};
 f.s.store.data.runs.unshift(historical);const before=structuredClone(f.s.store.draft(f.id)),count=f.s.store.data.runs.length;
 for(const text of [undefined,'全景展示盒子的整体外观，接着靠近观察边缘，所有产品性能都待核实。'])await assert.rejects(f.s.invoke('useReferenceScript',{id:f.id,runId:historical.id,kind:'created',...(text===undefined?{}:{text})}),/事实依据.*核对实体/);
 assert.equal(f.s.store.data.runs.length,count);assert.deepEqual(f.s.store.draft(f.id),before);
});

test('可迁移方法采用固定标签，不复制模型观察、参数和性能为事实',()=>{
 const a={contentType:'music-visual',summary:'商用级电扒炉10毫米',hook:{kind:'整体开场',explanation:'食品级不锈钢',basis:'visual'},sections:[{label:'10毫米',purpose:'刮铲不留痕，特写边缘',basis:'visual'}],ending:{explanation:'结尾完整设备',basis:'visual'},reusableStructure:['脉冲点火']};
 const out=portableStructure(a);assert.deepEqual(out.hook.methods,['先展示整体']);assert.deepEqual(out.sections[0].methods,['再展示局部细节']);
 for(const word of ['10毫米','商用级','电扒炉','食品级','不锈钢','刮铲不留痕','脉冲点火'])assert(!JSON.stringify(out).includes(word));
 const context=scriptContext({analysis:a,transcript:{text:''},visual:{status:'succeeded',observations:[{description:'10毫米'}]}},null,{brief:'做商品介绍',targetWords:'200'});
 assert.equal(context.user.sourceTranscript.text,'');assert.deepEqual(context.user.confirmedVisualFacts,[]);assert.equal(context.user.visual,undefined);assert.equal(context.basis.sha256.length,64);
});

test('未核实的量化参数、明确性能和高风险商品分类被拒绝，保留质量边界',()=>{
 const text='这台不锈钢电扒炉采用10毫米板面，功率3000W，升温快，刮铲不留痕。';
 const q=assessScript(text,factBasis({transcript:{text:''}}));assert.equal(q.status,'rejected');
 for(const term of ['不锈钢','电扒炉','10毫米','3000W','升温快','刮铲不留痕'])assert(q.issues.some(row=>row.claim===term),term);
 assert.equal(q.qualityAccepted,false);assert.throws(()=>assertScriptQuality(text,factBasis({})),/未核实/);
});

test('已有来源陈述和有效核对事实可以使用，待核实字段不提供依据',()=>{
 const report={transcript:{text:'旧款A型炉板面厚度10毫米，材料是合金钢。'}};
 const basis=factBasis(report,{facts:[{name:'燃气扒炉',color:'银色',structure:'3个旋钮',use:'不确定，不能确认升温快'}],reviewSha256:'review'});
 assert.equal(assessScript('旧款A型炉板面厚度10毫米，材料是合金钢。燃气扒炉有3个旋钮。',basis).status,'checked');
 assert.equal(assessScript('它升温快。',basis).status,'rejected');
 assert.equal(assessScript('它有4个旋钮。',basis).status,'rejected');
});

test('清理动作中的重复疑问“粘不粘”不被误判为商品性能断言',()=>{
 const basis=factBasis({});
 assert.equal(assessScript('每天清理时留意粘不粘盆、剩砂潮不潮。',basis).status,'checked');
 assert.equal(assessScript('这款猫砂不粘盆。',basis).status,'rejected');
});

test('来源疑问、否定、条件与不确定句不能支持新的肯定参数',()=>{
 for(const source of ['请问它是否采用10毫米板面？','A型炉是否采用10毫米板面。','A型炉不是10毫米板面。','A型炉不采用10毫米板面。','A型炉采用10毫米板面待核实。','如果A型炉采用10毫米板面，就再比较。','A型炉可能采用10毫米板面。']){
  const out=assessScript('A型炉采用10毫米板面。',factBasis({transcript:{text:source}}));assert.equal(out.status,'rejected',source);assert(out.issues.some(row=>row.claim==='10毫米'));
 }
 assert.equal(assessScript('它采用10毫米板面。',factBasis({transcript:{text:'请问它是否采用10毫米板面？'}})).status,'rejected');
});

test('来源句必须保留肯定陈述与主体，不能跨句拼参数或改变主体',()=>{
 const basis=factBasis({transcript:{text:'旧款板面10毫米。另一款产品升温快。'}});
 assert.equal(assessScript('这款新设备采用10毫米板面，升温快。',basis).status,'rejected');
 assert.equal(assessScript('旧款板面10毫米，升温快。',basis).status,'rejected');
 assert.equal(assessScript('旧款板面10毫米。',basis).status,'checked');
 assert.equal(assessScript('它采用10毫米板面。',factBasis({transcript:{text:'它采用10毫米板面。'}})).status,'rejected');
 assert.equal(assessScript('板面10毫米。',factBasis({transcript:{text:'旧款板面10毫米。'}})).status,'rejected');
});

test('来源明确的完整肯定句可以沿用，无法可靠对应的改写保守要求核实',()=>{
 const text='A型炉采用10毫米板面，升温快。',basis=factBasis({transcript:{text}});
 assert.equal(assessScript(text,basis).status,'checked');
 assert.equal(assessScript('A型炉采用10毫米板面。',basis).status,'rejected');
 assert.equal(assessScript('A型炉升温快。',factBasis({transcript:{text:'A型炉不升温快。'}})).status,'rejected');
 assert.equal(assessScript('A型炉不粘锅。',factBasis({transcript:{text:'A型炉不粘锅。'}})).status,'checked');
});

test('核对事实按单个实体与属性绑定，不能从其他实体借用同值或性能',()=>{
 const basis=factBasis({}, {facts:[{name:'A型炉',structure:'板面厚度10毫米',use:'用途待核实'},{name:'B型炉',structure:'板面厚度12毫米',use:'升温快'}]});
 assert.equal(assessScript('A型炉板面厚度10毫米。B型炉升温快。',basis).status,'checked');
 for(const text of ['A型炉板面厚度10毫米，升温快。','A型炉板面厚度12毫米。','新设备板面厚度10毫米，升温快。','板面厚度10毫米。','A型炉炉脚厚度10毫米。'])assert.equal(assessScript(text,basis).status,'rejected',text);
});

test('同一参数在正确句与其他主体句重复时，正确句不能为后句免责',()=>{
 const basis=factBasis({transcript:{text:'A型炉板面厚度10毫米。'}});
 const out=assessScript('A型炉板面厚度10毫米。B型炉板面厚度10毫米。',basis);
 assert.equal(out.status,'rejected');assert(out.issues.some(row=>row.claim==='10毫米'));
 const factsBasis=factBasis({}, {facts:[{name:'A型炉',structure:'板面厚度10毫米'}]});
 assert.equal(assessScript('B型炉介绍。板面厚度10毫米。',factsBasis).status,'rejected');
});

test('当前分句明确待核实或否定性能可通过，别处免责声明不能放行断言',()=>{
 const basis=factBasis({});
 for(const text of ['板面厚度10毫米待核实。','是否采用不锈钢仍不确定。','不能宣称刮铲不留痕。','它并非电扒炉。','视频时长30秒，第2镜做细节，第3镜结束。','镜头保持主体不变形，禁止新增零件。'])assert.equal(assessScript(text,basis).status,'checked',text);
 assert.equal(assessScript('参数待核实。这台电扒炉采用10毫米板面，刮铲不留痕。',basis).status,'rejected');
 assert.equal(assessScript('尺寸待核实，它的功率3000W。',basis).status,'rejected');
 assert.equal(assessScript('无法确认它是否不生锈，材料为不锈钢。',basis).status,'rejected');
});

test('普通拍摄方案及当前分句的真实提问保留，后置反问不放行前句断言',()=>{
 const basis=factBasis({transcript:{text:'请问它是否采用10毫米板面？'}});
 for(const text of ['全景展示设备，局部观察边缘，最后回到整体。','请问A型炉是否采用10毫米板面？','A型炉采用10毫米板面吗？','A型炉采用10毫米板面？','A型炉的板面厚度10毫米待核实。'])assert.equal(assessScript(text,basis).status,'checked',text);
 assert.equal(assessScript('A型炉采用10毫米板面，你知道吗？',basis).status,'rejected');
});

test('转折前后的不确定限定不能为另一侧肯定参数免责',()=>{
 const basis=factBasis({});
 for(const text of ['板面厚度10毫米待核实但功率3000W已经确认。','板面厚度10毫米已确认但功率3000W待核实。','板面厚度10毫米是否属实但功率3000W已确认。'])assert.equal(assessScript(text,basis).status,'rejected',text);
 const quality=assessScript('板面厚度10毫米待核实但功率3000W已经确认。',basis);assert(quality.issues.some(row=>row.claim==='3000W'));assert(!quality.issues.some(row=>row.claim==='10毫米'));
 assert.equal(assessScript('板面厚度10毫米待核实但功率3000W也待核实。',basis).status,'checked');
});

test('真实服务创作输入不带污染报告，失败保留原响应与问题，不改原稿',async t=>{
 const f=fixture(t),r=await report(f),before=structuredClone(f.s.store.draft(f.id));let prompt;
 f.s.providers.text=async(_system,user)=>{prompt=JSON.parse(user);return {text:'全景展示商用级不锈钢电扒炉，字幕强调10毫米加厚，手部轻抚边缘演示刮铲不留痕。'};};
 await assert.rejects(f.s.invoke('createReferenceScript',{id:f.id,runId:r.id,brief:'制作设备介绍，不要猜参数'}),/未核实/);
 assert(!JSON.stringify(prompt.referenceStructure).includes('10毫米'));assert.equal(prompt.sourceTranscript.text,sample);assert.deepEqual(prompt.confirmedVisualFacts,[]);
 const run=f.s.store.data.runs[0];assert.equal(run.status,'failed');assert.match(run.failureOutput.response.text,/刮铲不留痕/);assert.equal(run.failureOutput.scriptQuality.status,'rejected');assert.deepEqual(f.s.store.draft(f.id),before);
});

test('创作稿可编辑选用，历史及人工编辑的污染稿均不能绕过复核',async t=>{
 const f=fixture(t),r=await report(f);await f.s.invoke('createReferenceScript',{id:f.id,runId:r.id,brief:'只写画面观察，不许猜测参数'});const c=f.s.store.data.runs[0],before=structuredClone(f.s.store.draft(f.id));
 assert.equal(c.output.evidence.scriptQuality.status,'checked');assert.equal(c.output.qualityAccepted,false);
 await assert.rejects(f.s.invoke('useReferenceScript',{id:f.id,runId:c.id,kind:'created',text:generated+'这台电扒炉采用10毫米板面，刮铲不留痕。'}),/未核实/);assert.deepEqual(f.s.store.draft(f.id),before);
 delete c.output.factBasisSha256;c.output.text=generated+'这台电扒炉采用10毫米板面，刮铲不留痕。';
 await assert.rejects(f.s.invoke('useReferenceScript',{id:f.id,runId:c.id,kind:'created'}),/未核实/);assert.deepEqual(f.s.store.draft(f.id),before);
 const used=await f.s.invoke('useReferenceScript',{id:f.id,runId:c.id,kind:'created',text:generated});assert.equal(used.sourceText,generated);assert.equal(used.confirmed,false);
});

test('已核对参数进入创作依据，核对版本在生成或选用期间变化使结果失效',async t=>{
 for(const phase of ['create','use']){
  const f=fixture(t),r=await report(f);await f.s.invoke('confirmReferenceVisualFacts',{id:f.id,runId:r.id,facts:facts()});
  if(phase==='create'){
   let release,notify;const started=new Promise(resolve=>notify=resolve);
   f.s.providers.text=async()=>{notify();return new Promise(resolve=>release=resolve);};const pending=f.s.invoke('createReferenceScript',{id:f.id,runId:r.id,brief:'按当前已核对厚度介绍'});await started;
   // 任务锁禁止并发核对；独立夹具模拟核对凭据在等待模型期间失效。
   r.output.visualFactsReview.facts[0].structure='板面厚度12毫米';release({text:generated+'扒炉板面厚度10毫米。'});
   const output=await pending;assert.equal(output.stale,true);assert.equal(output.qualityAccepted,false);
  }else{
   f.s.providers.text=async()=>({text:generated+'扒炉板面厚度10毫米。'});await f.s.invoke('createReferenceScript',{id:f.id,runId:r.id,brief:'按当前已核对厚度介绍'});const c=f.s.store.data.runs[0];let release,notify;const started=new Promise(resolve=>notify=resolve);
   f.s.references.source.unchanged=async()=>{notify();return new Promise(resolve=>release=resolve);};const pending=f.s.invoke('useReferenceScript',{id:f.id,runId:c.id,kind:'created'});await started;
   // 模拟核对记录在异步核验期间失效，不通过另一个正式Store写入。
   r.output.visualFactsReview.facts[0].structure='板面厚度12毫米';release(true);
   await assert.rejects(pending,/事实.*变化/);assert.equal(f.s.store.draft(f.id).sourceText,'用户原有文案应保持不变。');
  }
 }
});
