const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {productionReference,trustedPlan}=require('../server/reference-production.cjs');
const {inferProductionPlan,currentPlan,planPrompt,productionInput}=require('../server/video-production-plan.cjs');

function fixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'reference-production-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const file=path.join(root,'reference.mp4');fs.writeFileSync(file,'独立测试来源');
 const sha256=crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
 const draft={id:'draft',sourceUrl:'https://example.com/reference',finalText:'先展示设备整体，再用局部镜头观察结构。',video:{},referenceSelection:{sourceRunId:'analysis',sourceSha256:sha256,sourceUrl:'https://example.com/reference'}};
 const analysis={contentType:'music-visual',summary:'RAW_SUMMARY 商用级电扒炉10毫米',hook:{basis:'visual',kind:'全景开场',explanation:'RAW_HOOK 不锈钢'},sections:[{label:'RAW_LABEL 厚度10毫米',purpose:'RAW_PURPOSE 特写强调刮铲不留痕',basis:'visual',visualSamples:[0]}],ending:{basis:'visual',explanation:'RAW_END 结尾脉冲点火'},reusableStructure:['RAW_STRUCTURE 食品级电扒炉']};
 const run={id:'analysis',draftId:draft.id,type:'reference-analysis',status:'succeeded',snapshot:{sourceUrl:draft.sourceUrl},output:{source:{assetId:'video',sha256},analysis,visual:{status:'succeeded',observations:[{time:0,description:'RAW_OBSERVATION 3000W电扒炉，有3个旋钮'}]}}};
 const data={runs:[run],assets:[{id:'video',path:file}]};return {draft,run,data,file};
}
function provider(){const calls=[];return {calls,config:()=>({baseUrl:'http://127.0.0.1:11434',model:'isolated-local',textProtocol:'ollama',textContextTokens:32768}),text:async(system,user)=>{calls.push({system,user});return {text:JSON.stringify({presentation:'visual-story',narrationMode:'none',contentType:'non-verbal-visual',confidence:'medium',reason:'参考采用整体到局部的画面组织方法。',style:'',quotes:[{source:'text',quote:'先展示设备整体'}]})};}};}
const contamination=/RAW_|商用级|电扒炉|10毫米|不锈钢|刮铲不留痕|脉冲点火|食品级|3000W|3个旋钮/;

test('生产参考隔离全部原报告描述，仅保留固定方法及来源采样凭据',t=>{
 const f=fixture(t),before=structuredClone(f.run),ref=productionReference(f.draft,f.data,{verifyFile:true,strict:true});
 assert.doesNotMatch(JSON.stringify(ref),contamination);assert.equal(ref.sourceRunId,f.run.id);assert.equal(ref.sourceSha256,f.run.output.source.sha256);assert.match(ref.evidenceSha256,/^[a-f0-9]{64}$/);
 assert.equal(ref.contentType,'music-visual');assert(ref.reusableStructure.includes('先展示整体'));assert(ref.reusableStructure.includes('再展示局部细节'));assert.deepEqual(ref.sections[0].visualSamples,[0]);assert.equal(ref.sections[0].basis,'visual');assert.equal(ref.visualObservations[0].sample,0);assert.deepEqual(f.run,before);
});

test('参考蓝图只投影受限摘要并绑定来源哈希',t=>{
 const f=fixture(t);
 f.run.output.blueprint={
  version:1,
  media:f.run.output.source.media||{durationSec:12,width:1080,height:1920,aspectRatio:.5625,hasVideo:true,hasAudio:true,verified:true},
  contentType:'music-visual',
  rhythm:{beatCount:2,averageBeatDuration:6,beatDensity:.16,timingBasis:'validated-evidence'},
  shots:[{boundary:'sample-observation'},{boundary:'sample-observation'}],
  audio:{hasAudio:true,timingAvailable:true,segmentCount:2},
  captions:{status:'unconfirmed'},
  visualStyle:{status:'sampled',sampleCount:2},
  cta:{detected:false,basis:'none'},
  evidence:{sourceSha256:f.run.output.source.sha256},
  generationGuide:{keep:['原始观察不应直接进入生成'],replace:['当前素材']},
  learningSignals:{confidence:'candidate',candidateTechniques:['原始候选不应直接进入生成']}
 };
 const ref=productionReference(f.draft,f.data,{strict:true});
 assert.equal(ref.blueprint.sourceSha256,f.run.output.source.sha256);
 assert.equal(ref.blueprint.rhythm.beatCount,2);
 assert.equal(ref.blueprint.shots.sampleCount,2);
 assert.equal(ref.blueprint.generationGuide.keep[0],'开场与结尾的组织方式');
 assert.equal(ref.blueprint.learning.status,'candidate');
 assert.doesNotMatch(JSON.stringify(ref),/原始观察不应直接进入生成|原始候选不应直接进入生成/);
 f.run.output.blueprint.evidence.sourceSha256='b'.repeat(64);
 assert.equal(productionReference(f.draft,f.data),null);
});

test('模型路由和后续执行提示均不复制报告里的实体参数或性能',async t=>{
 const f=fixture(t),p=provider(),ref=productionReference(f.draft,f.data,{strict:true}),plan=await inferProductionPlan({draft:f.draft,reference:ref,providers:p});
 assert.equal(p.calls.length,1);assert.equal(plan.status,'inferred');assert.equal(plan.mode,'story');assert.equal(plan.narrationMode,'none');assert.doesNotMatch(p.calls[0].user,contamination);assert.doesNotMatch(planPrompt(plan),contamination);
 assert.match(p.calls[0].system,/evidenceSha256仅为报告修订校验指纹/);assert.equal(plan.qualityAccepted,false);
});

test('历史原文参考计划自然失效，不迁移或重签旧计划',async t=>{
 const f=fixture(t),a=f.run.output.analysis,raw={sourceRunId:f.run.id,sourceSha256:f.run.output.source.sha256,contentType:a.contentType,summary:a.summary,reusableStructure:a.reusableStructure,sections:a.sections,visualObservations:f.run.output.visual.observations.map((row,sample)=>({sample,description:row.description}))};
 const plan=await inferProductionPlan({draft:f.draft,reference:raw,providers:provider()});f.draft.video.productionPlan=plan;const before=structuredClone(f.draft);
 assert(currentPlan(f.draft));assert.equal(trustedPlan(f.draft,f.data,{verifyFile:true,strict:true}),null);assert.deepEqual(f.draft,before);
});

test('方法标签相同但原报告修订时指纹变化并使旧可信计划失效',async t=>{
 const f=fixture(t),ref=productionReference(f.draft,f.data,{strict:true}),plan=await inferProductionPlan({draft:f.draft,reference:ref,providers:provider()});f.draft.video.productionPlan=plan;
 assert.deepEqual(trustedPlan(f.draft,f.data),plan);
 f.run.output.visual.observations[0].description='另一段未经核对的观察';
 const changed=productionReference(f.draft,f.data,{strict:true});assert.deepEqual(changed.reusableStructure,ref.reusableStructure);assert.notEqual(changed.evidenceSha256,ref.evidenceSha256);assert(currentPlan(f.draft));assert.equal(trustedPlan(f.draft,f.data),null);
});

test('来源替换、错归属、过期与非成功状态仍受strict及verifyFile保护',t=>{
 for(const change of [f=>fs.writeFileSync(f.file,'替换后的来源'),f=>{f.run.draftId='other';},f=>{f.run.output.stale=true;},f=>{f.run.status='running';},f=>{f.draft.sourceUrl+='?changed';},f=>{f.draft.referenceSelection.sourceSha256='f'.repeat(64);}]){
  const f=fixture(t);change(f);assert.equal(productionReference(f.draft,f.data,{verifyFile:true}),null);assert.throws(()=>productionReference(f.draft,f.data,{verifyFile:true,strict:true}),/关联已失效/);
 }
 const f=fixture(t);delete f.draft.referenceSelection;assert.equal(productionReference(f.draft,f.data,{strict:true}),null);
});

test('新报告缺少媒体核验或默认文件哈希不匹配时不能进入生产参考',t=>{
 const f=fixture(t);
 f.run.output.source.media={durationSec:10,width:1080,height:1920,fps:30,aspectRatio:.5625,hasVideo:true,hasAudio:true,verified:false};
 f.run.output.blueprint={version:1,evidence:{sourceSha256:f.run.output.source.sha256},media:f.run.output.source.media,contentType:'music-visual',rhythm:{},audio:{},visualStyle:{},cta:{},shots:[],structure:{}};
 assert.equal(productionReference(f.draft,f.data),null);
 f.run.output.source.media.verified=true;
 fs.writeFileSync(f.file,'来源已被替换');
 assert.equal(productionReference(f.draft,f.data),null);
});

test('文字桥接和音频来源不能借历史视频兼容路径进入生产参考',t=>{
 const f=fixture(t);
 for(const basis of ['text-bridge','audio']){
  f.run.output.source.basis=basis;
  f.run.output.source.media=undefined;
  f.run.output.source.hasVideo=basis==='audio';
  f.run.output.source.hasAudio=true;
  f.data.assets[0].type='video';
  assert.equal(productionReference(f.draft,f.data),null);
 }
});

test('依据指纹兼容旧输入并校验格式，采样非法编号仍拒绝',t=>{
 const f=fixture(t),ref=productionReference(f.draft,f.data,{strict:true}),legacy=structuredClone(ref);delete legacy.evidenceSha256;
 assert.equal(productionInput(f.draft,{reference:legacy}).reference.evidenceSha256,undefined);assert.throws(()=>productionInput(f.draft,{reference:{...ref,evidenceSha256:'invalid'}}),/依据哈希/);
 f.run.output.analysis.sections[0].visualSamples=[-1];assert.equal(productionReference(f.draft,f.data),null);assert.throws(()=>productionReference(f.draft,f.data,{strict:true}),/关联已失效/);
});

test('历史visual类型保持原路由契约，未授权类型不降级放行',t=>{
 const f=fixture(t);f.run.output.analysis.contentType='visual';assert.equal(productionReference(f.draft,f.data,{strict:true}).contentType,'visual');
 f.run.output.analysis.contentType='arbitrary';assert.equal(productionReference(f.draft,f.data),null);assert.throws(()=>productionReference(f.draft,f.data,{strict:true}),/关联已失效/);
});
