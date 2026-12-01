const {test}=require('node:test');
const assert=require('node:assert/strict');
const {dialogueRows}=require('../server/story-dialogue.cjs');

test('角色候选保留原标签且与服务端现有对白解析边界一致，不把参数和旁白当人物',async()=>{
 const {storySpeakerLabelCandidates}=await import('../src/story-ui.mjs');
 const text=[
  '标题：店里的小误会',
  '场景：厨房',
  '旁白：这一刻她停了下来。',
  '  阿宁（小声）：你先别急。',
  '店主: 我们看一下实际尺寸。',
  '价格：一百元',
  '厚度：十毫米',
  'A_2(回头)：我在这里。',
  '阿宁：好。',
  '这是一行行文，行中 店员：不另猜角色。',
  '小周：  ',
  '小周：我来确认。'
 ].join('\n');
 assert.deepEqual(storySpeakerLabelCandidates(text),['阿宁','店主','A_2','小周']);
 assert.deepEqual(storySpeakerLabelCandidates(text),[...new Set(dialogueRows(text).map(row=>row.speaker))]);
 assert.deepEqual(storySpeakerLabelCandidates('只有讲述正文，没有对白标签。'),[]);
 assert.deepEqual(storySpeakerLabelCandidates('甲乙丙丁戊己庚辛壬癸子丑寅：超过原解析器的标签长度。'),[]);
});

function reference(){return {version:1,speakerLabel:'阿宁',voiceId:'voice-c',sourceSampleId:'sample-source',sourceSha256:'a'.repeat(64),referenceSampleId:'sample-clip',referenceSha256:'b'.repeat(64),sourceRange:{startMs:1200,endMs:7200},usage:'timbre-reference'};}

test('声音设置不覆盖共享资产设定，清除真正删字段，非人物仍可清理旧引用',async()=>{
 const {storyEditVoiceReference}=await import('../src/story-ui.mjs');
 const asset={id:'role-a',kind:'character',name:'外观资产名',images:[{id:'portrait'}],selectedImageId:'portrait',prompt:'原外观'};
 const input=reference(),edited=storyEditVoiceReference(asset,input);
 assert.equal(asset.voiceReference,undefined);
 assert.deepEqual(edited.voiceReference,input);
 assert.equal(edited.voiceReference.speakerLabel,'阿宁');
 assert.equal(edited.name,'外观资产名');
 input.sourceRange.startMs=0;
 assert.equal(edited.voiceReference.sourceRange.startMs,1200);
 const removed=storyEditVoiceReference(edited,null);
 assert.equal(Object.hasOwn(removed,'voiceReference'),false);
 assert.deepEqual(removed,asset);
 assert.equal(Object.hasOwn(storyEditVoiceReference({...edited,kind:'scene'},null),'voiceReference'),false);
 assert.throws(()=>storyEditVoiceReference({...asset,kind:'prop'},reference()),/只有人物/);
 assert.throws(()=>storyEditVoiceReference(asset,{}),/不完整/);
});

test('图片就绪、未保存检查与旧配置都不能冒充当前声音能力',async()=>{
 const {storyModelSettingsValue,storyAudioCapability}=await import('../src/story-ui.mjs');
 const provider={storyVideoProtocol:'comfy-h3',storyReferenceVideoModel:'本地参考模型.safetensors'},signature=JSON.stringify(storyModelSettingsValue(provider));
 const audio={supported:true,reason:'节点与参数支持',maxReferences:3,minDuration:2,maxDuration:15,maxTotalDuration:15,maxMixedReferences:12,missingNodes:[],missingModels:[],invalidOptions:[],generationVerified:false};
 const checked={inspection:{video:{reference:{ready:true,audio}}},providerSignature:signature,saved:true};
 assert.equal(storyAudioCapability({inspection:{video:{reference:{ready:true}}},providerSignature:signature,saved:true},signature),undefined);
 assert.equal(storyAudioCapability({...checked,saved:false},signature),undefined);
 assert.equal(storyAudioCapability(checked,JSON.stringify(storyModelSettingsValue({...provider,storyVideoBaseUrl:'http://127.0.0.1:9999'}))),undefined);
 const result=storyAudioCapability(checked,signature);
 assert.deepEqual(result,audio);
 assert.equal(result.generationVerified,false);
 result.missingNodes.push('不能回写服务报告');
 assert.deepEqual(audio.missingNodes,[]);
 const unsupported={...checked,inspection:{video:{reference:{ready:true,audio:{...audio,supported:false,reason:'缺少 LoadAudio'}}}}};
 assert.equal(storyAudioCapability(unsupported,signature).reason,'缺少 LoadAudio');
 assert.equal(storyAudioCapability(unsupported,signature).supported,false);
});

test('已配置和准备中的模型不算已提交，历史提交只读原任务或产物凭据',async()=>{
 const {storyVideoSubmission}=await import('../src/story-ui.mjs');
 const remote={kind:'story-comfy-video-v1',model:'实际提交的旧模型.safetensors',submissionState:'submitting',input:{audioReferencePlan:{items:[{speakerLabel:'阿宁',audioIndex:1}]}}};
 assert.equal(storyVideoSubmission(),null);
 assert.equal(storyVideoSubmission({run:{type:'story-video',parameters:{model:'当前配置的新模型'}}}),null);
 assert.equal(storyVideoSubmission({run:{type:'story-video',remoteId:'prompt-1',remote}}),null);
 assert.equal(storyVideoSubmission({run:{type:'story-video',remote:{...remote,submissionState:'accepted'}}}),null);
 const accepted=storyVideoSubmission({run:{type:'story-video',status:'unknown',remoteId:'prompt-1',remote:{...remote,submissionState:'accepted'}}});
 assert.equal(accepted.model,'实际提交的旧模型.safetensors');
 assert.equal(accepted.source,'原任务提交记录');
 assert.equal(accepted.audioReferencePlan.items[0].speakerLabel,'阿宁');
 assert.equal(storyVideoSubmission({material:{type:'video',storyGeneration:{model:'没有提交凭据'}}}),null);
 const material={type:'video',storyGeneration:{protocol:'comfy-h3',model:'产物原模型',promptId:'original-prompt',qualityAccepted:false}};
 assert.equal(storyVideoSubmission({material}).model,'产物原模型');
 assert.equal(storyVideoSubmission({material}).source,'产物提交记录');
 assert.equal(storyVideoSubmission({material:{...material,type:'audio'}}),null);
});
