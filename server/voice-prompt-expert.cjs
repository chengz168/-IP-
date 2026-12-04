const crypto=require('node:crypto');

// 声音阶段的提示词专家只负责把中文台词整理成可追溯的口语节奏计划。
// 它不向任何模型注入未经支持的控制标签，也不会覆盖用户已经保存的音色。
const VERSION='voice-prompt-expert-v1';
const STATUS=Object.freeze(['not-configured','configured','submitted','needs-review','verified','stale']);
const sha256=value=>crypto.createHash('sha256').update(String(value||'')).digest('hex');
const text=value=>String(value??'').replace(/\r\n/g,'\n').replace(/[ \t]+/g,' ').trim();

const pauseFor=punctuation=>punctuation==='，'||punctuation===','?180:
  punctuation==='、'?120:punctuation==='；'||punctuation===';'?260:
  punctuation==='：'||punctuation===':'?220:punctuation==='…'||punctuation==='...'?520:
  '！？!?'.includes(punctuation)?420:punctuation==='。'||punctuation==='.'?360:260;

function splitChineseText(value){
  const source=text(value);if(!source)return [];
  const rows=[];let buffer='';
  const push=(punctuation='')=>{const content=buffer.trim();if(!content)return;rows.push({index:rows.length+1,text:content+punctuation,punctuation,pauseMs:pauseFor(punctuation)});buffer='';};
  for(let i=0;i<source.length;i++){
    const char=source[i];
    if(char==='.'&&source[i+1]==='.'){buffer+='...';i++;push('...');continue;}
    if('，。！？；：、,.!?;:'.includes(char)){push(char);continue;}
    if(char==='\n'){push('');continue;}
    buffer+=char;
  }
  push('');
  return rows;
}

function emphasisTerms(textValue,extra=[]){
  const source=text(textValue),terms=new Set((Array.isArray(extra)?extra:[]).map(text).filter(Boolean));
  // 只标记已有台词中的数字、否定词和用户明确给出的词，不凭空添加商品卖点。
  for(const match of source.matchAll(/[0-9０-９]+(?:[.．][0-9０-９]+)?(?:毫米|厘米|米|元|%|％|秒|分钟|天|件|个|次)?/g))terms.add(match[0]);
  for(const match of source.matchAll(/(?:不要|不能|必须|关键|注意|最重要|第一|第二|最后|但是|不过)/g))terms.add(match[0]);
  return [...terms].filter(term=>source.includes(term)).slice(0,40);
}

function modelIdentity(input={}){
  const request=input.request||{},provider=input.provider||{};
  const protocol=String(request.protocol||provider.ttsProtocol||input.protocol||'').trim();
  if(protocol==='indextts-local')return {protocol,engine:'IndexTTS',name:'IndexTTS-2.5',revision:String(input.revision||'d9e41aac89fd00b3d71497fddb287b7f24613712'),version:'2.5',configured:true};
  if(protocol==='windows')return {protocol,engine:'Windows Speech',name:'本机系统语音',revision:'操作系统已安装语音',version:'系统版本待核验',configured:!!(request.systemVoice||input.systemVoice||provider.systemVoice)};
  if(protocol==='qwen-voice-design'||input.engine==='Qwen3-TTS VoiceDesign')return {protocol:protocol||'qwen-voice-design',engine:'Qwen3-TTS VoiceDesign',name:String(input.model||request.model||'Qwen3-TTS VoiceDesign'),revision:String(input.revision||''),version:String(input.version||''),configured:true};
  if(protocol==='voicestudio-local'){
    const name=text(request.model||provider.voiceStudioModel);
    return {protocol,engine:'VoiceStudio',name,revision:'',version:'',configured:Boolean(name)};
  }
  const name=String(request.model||input.model||provider.ttsModel||'').trim();
  return {protocol:protocol||'compatible',engine:'兼容语音服务',name,revision:String(input.revision||''),version:String(input.version||''),configured:!!name};
}

function voiceIdentity(input={}){
  const voice=input.voice||{},profile=input.voiceProfile||{};
  const protocol=String(input.request?.protocol||input.protocol||'');
  if(protocol==='voicestudio-local'){
    const voiceId=text(input.request?.voice||input.provider?.voiceStudioVoice);
    return {sourceKind:voiceId?'voicestudio-voice-id':'none',voiceId,preserved:true};
  }
  const sourceKind=input.voiceDesign||protocol==='qwen-voice-design'?'voice-description':voice.systemVoice||input.systemVoice?'windows-system-voice':profile.sampleId||voice.sampleId?'local-sample':profile.remoteId||voice.remoteId||input.remoteVoiceId?'remote-voice-id':'none';
  return {sourceKind,profileId:String(voice.profile||profile.id||''),sampleId:String(profile.sampleId||voice.sampleId||''),remoteId:String(profile.remoteId||voice.remoteId||input.remoteVoiceId||''),systemVoice:String(voice.systemVoice||input.systemVoice||''),preserved:true};
}

function qualityStatus({model,voice,outputHash,mediaChecks,manualReview,submitted=false,stale=false}){
  if(stale)return 'stale';
  if(!model.configured||voice.sourceKind==='none')return 'not-configured';
  if(submitted&&!outputHash)return 'submitted';
  if(outputHash&&Array.isArray(mediaChecks)&&mediaChecks.length&&mediaChecks.every(row=>row===true||row?.passed===true)&&manualReview===true)return 'verified';
  if(outputHash)return 'needs-review';
  return 'configured';
}

function buildVoicePromptExpert(input={}){
  const sourceText=text(input.text||input.finalText||input.request?.text),segments=splitChineseText(sourceText),model=modelIdentity(input),voice=voiceIdentity(input);
  const emphasis=emphasisTerms(sourceText,input.emphasisWords),emotion=text(input.emotion||input.voice?.emotion||'正常')||'正常';
  const status=qualityStatus({model,voice,outputHash:input.outputHash||input.outputSha256,mediaChecks:input.mediaChecks,manualReview:input.manualReview,submitted:input.submitted,stale:input.stale});
  const pausePlan=segments.map(row=>`${row.index}句末${row.pauseMs}毫秒`).join('；');
  const compiled=[
    `文本分句：共${segments.length}句，保留原文顺序和全部文字。`,
    `中文自然停顿：${pausePlan||'按中文语义停顿，不做等间隔停顿。'}`,
    `语义重音：${emphasis.length?`轻读重音词“${emphasis.join('、')}”，不改变原文字句。`:'未指定重音，按语义自然突出，不额外添加事实。'}`,
    `情绪匹配：${emotion}；情绪强度以当前引擎支持范围为准，不把文字标签当成模型能力。`,
    `音色匹配：来源为${voice.sourceKind==='local-sample'?'本地授权音频样本':voice.sourceKind==='voicestudio-voice-id'?'VoiceStudio 音色 ID':voice.sourceKind==='remote-voice-id'?'已配置服务音色ID':voice.sourceKind==='windows-system-voice'?'本机系统音色':'未配置音色'}，保留现有音色ID和样本，不覆盖用户资源。`,
    `模型与引擎：${model.engine}${model.name?`（${model.name}）`:''}，协议${model.protocol||'待确认'}，版本${model.version||'待核验'}。`,
    '负面约束：不要逐字等时长、机械停顿、平直念稿、错误断句、无依据的情绪夸张、替换用户音色。'
  ].join('\n');
  const sourceSnapshot={sourceKind:'voice-script',inputHash:sha256(sourceText),assetIds:[voice.sampleId].filter(Boolean)};
  const checks=[
    {id:'text-completeness',label:'文本完整性',passed:!!sourceText&&segments.length>0,detail:sourceText&&segments.length?'':'缺少可生成的中文台词'},
    {id:'segmentation',label:'文本分句/断句',passed:segments.length>0,detail:segments.length?'':'尚未完成分句'},
    {id:'pause-plan',label:'中文自然停顿',passed:segments.every(row=>Number.isFinite(row.pauseMs)&&row.pauseMs>=0),detail:segments.every(row=>Number.isFinite(row.pauseMs)&&row.pauseMs>=0)?'':'停顿计划无效'},
    {id:'emphasis-plan',label:'语义重音',passed:true,detail:''},
    {id:'emotion-match',label:'情绪与文案匹配',passed:!!emotion,detail:emotion?'':'未登记情绪'},
    {id:'voice-match',label:'音色来源匹配',passed:voice.sourceKind!=='none',detail:voice.sourceKind!=='none'?'':'未配置音色来源'},
    {id:'model-identity',label:'模型/引擎/版本/协议',passed:model.configured&&!!model.engine&&!!model.name,detail:model.configured&&!!model.engine&&!!model.name?'':'模型身份尚未完整登记'}
  ];
  const applicationMode=model.engine==='VoiceStudio'?'review-plan-only':model.engine==='IndexTTS'||model.engine==='Windows Speech'?'structured-engine-parameters':'model-instruction-supported';
  return {version:VERSION,status,stage:'voice',language:'中文',text:sourceText,textSha256:sha256(sourceText),segments,emphasisTerms:emphasis,emotion,voice,model,applicationMode,sourceSnapshot,prompt:{system:'你是中文声音提示词专家。',user:compiled,negative:'逐字等时长、机械停顿、平直念稿、错误断句、无依据的情绪夸张、替换用户音色。',compiled},qualityGate:{status,passed:status==='verified',qualityAccepted:status==='verified',checks,issues:checks.filter(row=>!row.passed).map(row=>row.detail||row.label),needs:status==='verified'?[]:['真实音频输出哈希','可解码音频检查','人工试听复核'].filter((_,index)=>!([!!(input.outputHash||input.outputSha256),Array.isArray(input.mediaChecks)&&input.mediaChecks.length>0,input.manualReview===true][index]))},createdAt:new Date().toISOString()};
}

module.exports={VERSION,STATUS,splitChineseText,emphasisTerms,modelIdentity,voiceIdentity,qualityStatus,buildVoicePromptExpert};
