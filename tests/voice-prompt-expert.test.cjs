const test=require('node:test');
const assert=require('node:assert/strict');
const {splitChineseText,emphasisTerms,buildVoicePromptExpert}=require('../server/voice-prompt-expert.cjs');

test('中文台词按语义标点分句并生成非等间隔停顿',()=>{
 const rows=splitChineseText('先看这里，关键是10毫米。真的很方便吗？');
 assert.equal(rows.length,3);
 assert.equal(rows[0].punctuation,'，');
 assert.ok(rows[1].pauseMs>rows[0].pauseMs);
 assert.match(rows[1].text,/10毫米/);
});

test('语义重音只取原文中的数字和强调词，不凭空扩写',()=>{
 const terms=emphasisTerms('重点不是更快，而是必须稳定10秒。');
 assert.deepEqual(terms,['10秒','必须']);
});

test('IndexTTS提示词专家记录中文节奏、模型身份和本地音色来源',()=>{
 const out=buildVoicePromptExpert({
  finalText:'大家好，今天介绍一款10毫米板材。',
  request:{protocol:'indextts-local',model:'IndexTTS-2.5'},
  provider:{ttsProtocol:'indextts-local'},
  voice:{profile:'voice-c',emotion:'平静'},
  voiceProfile:{id:'voice-c',sampleId:'sample-c'}
 });
 assert.equal(out.model.engine,'IndexTTS');
 assert.equal(out.model.name,'IndexTTS-2.5');
 assert.equal(out.voice.sourceKind,'local-sample');
 assert.match(out.prompt.compiled,/中文自然停顿/);
 assert.match(out.prompt.compiled,/语义重音/);
 assert.match(out.prompt.compiled,/不要逐字等时长/);
 assert.equal(out.qualityGate.qualityAccepted,false);
});

test('没有真实输出和人工试听时不会标记声音质量通过',()=>{
 const out=buildVoicePromptExpert({finalText:'你好，欢迎观看。',request:{protocol:'windows'},provider:{ttsProtocol:'windows',systemVoice:'Microsoft Huihui Desktop'},systemVoice:'Microsoft Huihui Desktop'});
 assert.equal(out.status,'configured');
 assert.equal(out.qualityGate.passed,false);
 assert.match(out.qualityGate.needs.join(' '),/真实音频输出哈希/);
});

test('VoiceStudio 记录实际运行的本地模型与音色，不把节奏建议列为模型指令',()=>{
 const out=buildVoicePromptExpert({
  request:{text:'先看这里，等一下。',protocol:'voicestudio-local',model:'omnivoice',voice:'voice-c'},
  voice:{profile:'old-profile',systemVoice:'旧系统音色'},
  voiceProfile:{id:'old-profile',sampleId:'unused-sample'}
 });
 assert.equal(out.model.engine,'VoiceStudio');
 assert.equal(out.model.name,'omnivoice');
 assert.equal(out.voice.sourceKind,'voicestudio-voice-id');
 assert.equal(out.voice.voiceId,'voice-c');
 assert.deepEqual(out.sourceSnapshot.assetIds,[]);
 assert.equal(out.applicationMode,'review-plan-only');
 assert.equal(out.status,'configured');
});

test('真实输出、媒体检查和人工试听完成后才标记verified',()=>{
 const out=buildVoicePromptExpert({finalText:'你好，欢迎观看。',request:{protocol:'indextts-local',model:'IndexTTS-2.5'},provider:{ttsProtocol:'indextts-local'},voice:{profile:'v'},voiceProfile:{id:'v',sampleId:'s'},outputSha256:'a'.repeat(64),mediaChecks:[{passed:true}],manualReview:true});
 assert.equal(out.status,'verified');
 assert.equal(out.qualityGate.qualityAccepted,true);
});
