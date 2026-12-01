const {test}=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {audioReferenceProjection,audioReferenceHash}=require('../server/story-audio-reference.cjs');
const {compilePromptExpert,normalizeInput,promptFingerprint}=require('../server/prompt-expert.cjs');
const {stageRecords}=require('../server/prompt-expert-bridge.cjs');

function plan(){
 return {version:1,audioReferenceCompilerVersion:1,items:[{roleAssetId:'role_2',speakerLabel:'乙',speakerId:'S2',audioIndex:1,subjectIndex:3,voiceId:'voice_c',sourceSampleId:'source_1',sourceSha256:'a'.repeat(64),referenceSampleId:'trim_1',referenceSha256:'b'.repeat(64),sourceRange:{startMs:2000,endMs:5000},duration:3}],totalDuration:3};
}
function expertInput(overrides={}){
 const base={stage:'video',route:'story',model:{name:'h3',protocol:'comfy-h3'},sourceSnapshot:{sourceHash:'d'.repeat(64),assetIds:['image_3']},systemPreset:{id:'audio-test',rules:[],negative:['水印']},projectOverride:{},prompt:{system:'',user:'镜头声音参考',negative:'水印',compiled:'镜头声音参考'},promptCompilerVersion:8};
 const inputOverrides={...overrides},sourceSnapshot={...base.sourceSnapshot,...(inputOverrides.sourceSnapshot||{})};
 for(const key of ['sourceHash','assetIds','audioReferencePlan','audioReferenceHash'])if(Object.hasOwn(inputOverrides,key)){sourceSnapshot[key]=inputOverrides[key];delete inputOverrides[key];}
 delete inputOverrides.sourceSnapshot;
 return {...base,...inputOverrides,sourceSnapshot};
}
function records(audio=plan()){
 return stageRecords({stage:'video',route:'story',model:'h3',protocol:'comfy-h3',prompt:'镜头声音参考',source:{sourceHash:'d'.repeat(64)},input:{audioReferencePlan:audio,audioReferenceHash:audioReferenceHash(audio)},compilerVersion:8});
}
function runFixture(){
 const audio=plan(),hash=audioReferenceHash(audio),audit=records(audio);
 const remote={kind:'story-comfy-video-v1',submissionState:'accepted',input:{audioReferencePlan:structuredClone(audio),audioReferenceHash:hash},audioReferencePlan:structuredClone(audio),audioReferenceHash:hash,audioReferences:[{...structuredClone(audio.items[0]),name:'audio.wav',subfolder:'superip-story/prompt_1',type:'input',uploadedPath:'superip-story/prompt_1/audio.wav',uploadSha256:audio.items[0].referenceSha256}],graph:{'26':{class_type:'LoadAudio',inputs:{audio:'superip-story/prompt_1/audio.wav'}}},graphSha256:'c'.repeat(64),references:[{assetId:'image_1',storyAssetId:'scene_1',sha256:'1'.repeat(64)},{assetId:'image_2',storyAssetId:'prop_1',sha256:'2'.repeat(64)},{assetId:'image_3',storyAssetId:'role_2',sha256:'3'.repeat(64)}]};
 const material={id:'output_1',storyGeneration:{audioReferencePlan:structuredClone(audio),audioReferenceHash:hash,voiceIdentity:'reference-timbre-unverified',qualityAccepted:false}};
 const run={id:'run_1',draftId:'draft_1',type:'story-video',status:'running',remoteId:'prompt_1',parameters:{...audit,input:{audioReferencePlan:structuredClone(audio),audioReferenceHash:hash}},remote,output:{material}};
 return {audio,hash,audit,run};
}
async function normalize(fixture){
 const {normalizePromptExpertReview}=await import('../src/prompt-expert-ui.mjs');
 return normalizePromptExpertReview(fixture.audit.promptExpertReview,{run:fixture.run});
}
function fallbackBridge(){
 const filename=path.resolve(__dirname,'../server/prompt-expert-bridge.cjs'),module={exports:{}};
 // 隔离正式专家以覆盖既有兼容分支，不启动服务、Store 或模型。
 vm.runInNewContext(fs.readFileSync(filename,'utf8'),{module,exports:module.exports,Date,Error,structuredClone,require(id){if(id==='./prompt-expert.cjs')return {};if(id==='./story-audio-reference.cjs')return require('../server/story-audio-reference.cjs');if(id==='node:crypto')return crypto;throw Error('未允许的依赖：'+id);}},{filename});
 return module.exports;
}

test('未配置声音时保留旧来源结构与旧指纹，null 不增加空字段',()=>{
 const base=expertInput(),before=structuredClone(base),normalized=normalizeInput(base),compiled=compilePromptExpert(base);
 assert.deepEqual(compiled.promptCompilation.sourceSnapshot,{sourceHash:'d'.repeat(64),assetIds:['image_3']});
 const stable=value=>Array.isArray(value)?value.map(stable):value&&typeof value==='object'?Object.keys(value).sort().reduce((out,key)=>{if(value[key]!==undefined)out[key]=stable(value[key]);return out;},{}):value;
 const legacy={stage:'video',route:'story',model:{name:'h3',protocol:'comfy-h3'},source:{sourceHash:'d'.repeat(64),assetIds:['image_3']},systemPreset:normalized.systemPreset,projectOverride:{mode:'additive-only',rules:[],negative:[],style:'',notes:''},prompt:normalized.prompt,voicePromptExpert:null,compilerVersion:8};
 const expected=crypto.createHash('sha256').update(JSON.stringify(stable(legacy))).digest('hex');
 assert.equal(promptFingerprint(base),expected);
 assert.equal(promptFingerprint(expertInput({...base.sourceSnapshot,audioReferencePlan:null})),expected);
 assert.deepEqual(base,before);
 const fallback=fallbackBridge().createPromptCompilation({stage:'video',source:{sourceHash:'legacy'},prompt:'旧视频'});
 assert.equal(Object.hasOwn(fallback.sourceSnapshot,'audioReferencePlan'),false);
 assert.equal(Object.hasOwn(fallback.sourceSnapshot,'audioReferenceHash'),false);
});

test('正式专家与 bridge 正式及兼容分支沿用 BE 规范投影和声音摘要',()=>{
 const audio=plan(),expected=audioReferenceProjection(audio),hash=audioReferenceHash(audio);
 const direct=compilePromptExpert(expertInput({sourceHash:'d'.repeat(64),audioReferencePlan:audio,audioReferenceHash:hash}));
 const bridged=records(audio),fallback=fallbackBridge().stageRecords({stage:'video',prompt:'镜头声音参考',input:{audioReferencePlan:audio,audioReferenceHash:hash}});
 for(const result of [direct,bridged,fallback])for(const record of [result.promptCompilation,result.promptExpertReview]){
  assert.deepEqual(record.sourceSnapshot.audioReferencePlan,expected);
  assert.equal(record.sourceSnapshot.audioReferenceHash,hash);
  assert.equal(Object.hasOwn(record.sourceSnapshot,'audioReferences'),false);
  assert.equal(Object.hasOwn(record.sourceSnapshot,'graphSha256'),false);
 }
 const changed=plan();changed.items[0].voiceId='voice_other';
 assert.notEqual(promptFingerprint(expertInput({sourceHash:'d'.repeat(64),audioReferencePlan:audio})),promptFingerprint(expertInput({sourceHash:'d'.repeat(64),audioReferencePlan:changed})));
});

test('声音计划拒绝未知字段、路径ID、错误摘要和相互冲突的编译来源',()=>{
 const audio=plan(),hash=audioReferenceHash(audio);
 const unsafe=plan();unsafe.items[0].path='E:\\private\\voice.wav';
 assert.throws(()=>compilePromptExpert(expertInput({audioReferencePlan:unsafe})),/未知字段/);
 const pathId=plan();pathId.items[0].referenceSampleId='E:\\private\\voice.wav';
 assert.throws(()=>compilePromptExpert(expertInput({audioReferencePlan:pathId})),/不能传入路径/);
 assert.throws(()=>compilePromptExpert(expertInput({audioReferencePlan:audio,audioReferenceHash:'0'.repeat(64)})),/摘要与来源不符/);
 const different=plan();different.items[0].speakerLabel='丙';
 assert.throws(()=>stageRecords({stage:'video',prompt:'声音',source:{audioReferencePlan:different},input:{audioReferencePlan:audio,audioReferenceHash:hash}}),/来源冲突/);
 const safe=compilePromptExpert(expertInput({sourceHash:'d'.repeat(64),audioReferencePlan:audio,baseUrl:'https://private.invalid',apiKey:'private-token',path:'E:\\private\\voice.wav'}));
 assert.doesNotMatch(JSON.stringify(safe),/private\.invalid|private-token|E:\\\\private/);
});

test('逐角色保留独立 S、Audio、Subject 来源且计划不冒充上传或提交',async()=>{
 const fixture=runFixture();delete fixture.run.remote;fixture.run.remoteId='';delete fixture.run.output;
 const before=JSON.stringify(fixture.run),row=await normalize(fixture),evidence=row.audioReferenceEvidence;
 assert.deepEqual(evidence.plans.map(value=>value.phase),['compiled','parameters']);
 assert.deepEqual(evidence.plans[0].plan,audioReferenceProjection(fixture.audio));
 assert.equal(evidence.plans[0].plan.items[0].speakerId,'S2');
 assert.equal(evidence.plans[0].plan.items[0].audioIndex,1);
 assert.equal(evidence.plans[0].plan.items[0].subjectIndex,3);
 assert.deepEqual(evidence.uploads,[]);
 assert.equal(evidence.submission.accepted,false);
 assert.equal(evidence.submission.graphSha256,'');
 assert.equal(evidence.qualityAccepted,false);
 assert.equal(JSON.stringify(fixture.run),before);
});

test('已上传与服务已接受按原提交凭据分开，服务返回仍保留待试听',async()=>{
 const fixture=runFixture();fixture.run.remote.submissionState='submitting';fixture.run.remoteId='';
 let row=await normalize(fixture);
 assert.equal(row.audioReferenceEvidence.uploads.length,1);
 assert.equal(row.audioReferenceEvidence.submission.accepted,false);
 assert.equal(row.audioReferenceEvidence.submission.stateLabel,'提交结果待确认');
 fixture.run.remote.submissionState='accepted';
 row=await normalize(fixture);
 assert.equal(row.audioReferenceEvidence.submission.accepted,false);
 assert.equal(row.audioReferenceEvidence.submission.stateLabel,'提交凭据不完整，待核对');
 fixture.run.remoteId='prompt_1';fixture.run.remote.submissionState='completed';fixture.run.status='succeeded';
 row=await normalize(fixture);
 assert.equal(row.audioReferenceEvidence.submission.accepted,true);
 assert.equal(row.audioReferenceEvidence.submission.graphSha256,'c'.repeat(64));
 assert.equal(row.audioReferenceEvidence.uploads[0].matchesPlan,true);
 assert.equal(row.audioReferenceEvidence.imageReferences[2].roleAssetId,'role_2');
 assert.equal(row.audioReferenceEvidence.qualityAccepted,false);
 assert.match(row.audioReferenceEvidence.qualityLabel,/待本片试听复核/);
});

test('编译与执行计划冲突时保留两份来源并明确标为待核',async()=>{
 const fixture=runFixture(),other=plan();other.items[0].speakerLabel='丙';
 fixture.run.remote.input.audioReferencePlan=other;fixture.run.remote.input.audioReferenceHash=audioReferenceHash(other);
 fixture.run.remote.audioReferencePlan=structuredClone(other);fixture.run.remote.audioReferenceHash=audioReferenceHash(other);
 fixture.run.remote.audioReferences[0].speakerLabel='丙';
 const evidence=(await normalize(fixture)).audioReferenceEvidence;
 assert(evidence.conflicts.some(value=>value.includes('角色声音计划不一致')));
 assert.equal(evidence.plans.find(value=>value.phase==='compiled').plan.items[0].speakerLabel,'乙');
 assert.equal(evidence.plans.find(value=>value.phase==='remote').plan.items[0].speakerLabel,'丙');
 assert.equal(evidence.qualityAccepted,false);
 const differentHash=runFixture();differentHash.run.remote.audioReferenceHash='0'.repeat(64);
 assert((await normalize(differentHash)).audioReferenceEvidence.conflicts.some(value=>value.includes('角色声音计划不一致')));
});

test('上传样本和图片Subject冲突不能被同一角色名称掩盖，缺字段不能标为上传',async()=>{
 const fixture=runFixture();fixture.run.remote.audioReferences[0].uploadSha256='f'.repeat(64);fixture.run.remote.references[2].storyAssetId='different_role';
 let evidence=(await normalize(fixture)).audioReferenceEvidence;
 assert(evidence.conflicts.some(value=>value.includes('Audio 1')));
 assert(evidence.conflicts.some(value=>value.includes('Subject')));
 assert.equal(evidence.uploads[0].matchesPlan,false);
 delete fixture.run.remote.audioReferences[0].name;
 evidence=(await normalize(fixture)).audioReferenceEvidence;
 assert.equal(evidence.uploads.length,0);
 assert(evidence.notes.some(value=>value.includes('未将其标为已上传')));
});

test('公开展示仅保留白名单，原图、服务地址、上传路径及令牌不进入声音快照',async()=>{
 const fixture=runFixture(),remote=fixture.run.remote;
 remote.baseUrl='https://private.invalid';remote.apiKey='private-token';remote.graph.privatePath='E:\\private\\graph.json';
 remote.input.path='E:\\private\\input.wav';remote.audioReferences[0].name='private-name.wav';remote.audioReferences[0].subfolder='private-upload-folder';remote.audioReferences[0].uploadedPath='private-upload-path';remote.audioReferences[0].authorization='private-header';
 remote.references[2].path='E:\\private\\image.png';
 const before=JSON.stringify(fixture.run),evidence=(await normalize(fixture)).audioReferenceEvidence,serialized=JSON.stringify(evidence);
 for(const secret of ['private.invalid','private-token','private-name','private-upload-folder','private-upload-path','private-header','privatePath','uploadedPath','subfolder','authorization','baseUrl','apiKey','E:\\private'])assert(!serialized.includes(secret),secret);
 assert.equal(evidence.uploads.length,1);
 assert.equal(JSON.stringify(fixture.run),before);
});

test('旧编译记录不补签，产物只能按本次输出明确的素材ID关联',async()=>{
 const {promptExpertHistory,normalizePromptExpertReview}=await import('../src/prompt-expert-ui.mjs');
 const audio=plan(),generation={audioReferencePlan:audio,audioReferenceHash:audioReferenceHash(audio),graphSha256:'c'.repeat(64),audioReferences:[{...audio.items[0],uploadedPath:'private-upload-path'}],qualityAccepted:true};
 const review={stage:'video',sourceSnapshot:{sourceHash:'d'.repeat(64)},qualityGate:{passed:false}};
 const run={id:'old_run',draftId:'draft_1',type:'story-video',parameters:{promptExpertReview:review},output:{material:{id:'output_1'}}};
 const assets=[{id:'output_1',storyGeneration:generation},{id:'unrelated',storyGeneration:generation}];
 const data={runs:[run],assets,providers:{audioReferencePlan:audio}};
 const row=promptExpertHistory(data,{id:'draft_1',story:{assets:[{voiceReference:audio}]}},3)[0],evidence=row.audioReferenceEvidence;
 assert.deepEqual(evidence.plans.map(value=>value.phase),['artifact']);
 assert(evidence.notes.some(value=>value.includes('不回填编译历史')));
 assert.equal(evidence.submission.graphSha256,'');
 assert.deepEqual(evidence.uploads,[]);
 assert.equal(evidence.qualityAccepted,false);
 assert.equal(Object.hasOwn(row.source,'audioReferencePlan'),false);
 const unrelated=structuredClone(run);delete unrelated.output;
 assert.equal(normalizePromptExpertReview(review,{run:unrelated,assets}).audioReferenceEvidence,null);
 assert.equal(normalizePromptExpertReview({stage:'voice'},{run,assets}).audioReferenceEvidence,null);
});

test('面板只消费已归一化的声音字段并明确待试听，不直接渲染原始运行对象',()=>{
 const source=fs.readFileSync(path.resolve(__dirname,'../src/components/PromptExpertPanel.vue'),'utf8');
 for(const field of ['record.audioReferenceEvidence.plans','record.audioReferenceEvidence.uploads','record.audioReferenceEvidence.submission.stateLabel','record.audioReferenceEvidence.conflicts','item.speakerId','item.audioIndex','item.subjectIndex','item.sourceSampleId','item.referenceSampleId'])assert(source.includes(field),field);
 assert(source.includes('音色相似度、自然度和口型仍需检查实际成片并试听'));
 for(const field of ['record.remote','record.audioReferenceEvidence.graph','item.uploadedPath','item.subfolder','item.apiKey'])assert(!source.includes(field),field);
});
