const {hash}=require('./story-contract.cjs');
const {audioReferenceProjection}=require('./story-audio-reference.cjs');
const {dramaStructure,dramaInstruction}=require('./video-production-plan.cjs');
const excludedLabel=/^(?:场景|地点|时间|内景|外景|镜头|旁白|画外音|配音|标题|正文|品牌|价格|材质|规格|尺寸|厚度|参数|颜色|卖点|步骤|注意|文案|画面|动作|音效|字幕|产品|商品|型号|建议|原因|优点|缺点|提示|总结|结论|操作|第一|第二|第三)/;
function dialogueRows(text){
 const rows=[];for(const match of String(text||'').matchAll(/(?:^|\n)([\t ]*)([\u3400-\u9fffA-Za-z0-9_]{1,12})(?:[（(][^\n）)]{1,20}[）)])?[\t ]*[：:][\t ]*([^\n\r]+)/gu)){
  if(excludedLabel.test(match[2]))continue;
  const raw=match[3],value=raw.trim();if(!value)continue;
  const sourceStart=match.index+match[0].length-raw.length+raw.indexOf(value);
  rows.push({speaker:match[2],text:value,sourceStart,sourceEnd:sourceStart+value.length});
 }
 return rows;
}
function explicitlySilent(value){
 // 无旁白只是禁止整段解说，不等于禁止角色对白；“环境声为……”也不是明确静音。
 let text=String(value||'').replace(/(?:不要|不需要|无需|避免|禁止|不得|并非|不是|非)\s*(?:(?:全片|全程|完全|纯)?静音|无声视频|无对白|无人声|无人说话)|\b(?:do\s+not|don't|don’t|never|not)\s+(?:make\s+(?:it|the\s+video)\s+)?(?:a\s+)?(?:silent|mute)(?:\s+video)?\b/giu,'');
 // 仅移除“限制新增”的局部短语，后面的独立禁言要求仍参与判断。
 text=text.replace(/(?:没有|不要|不需要|无需|避免|禁止|不得|不|无)\s*(?:(?:再|另行|另外)\s*)?(?:(?:新增|增添|追加|补充|扩写)\s*(?:任何|新的?|额外的?|新增的?|其他的?|其它的?)?|(?:添加|增加|生成|产生|加入|加上?)\s*(?:任何\s*)?(?:新的?|额外的?|新增的?|其他的?|其它的?)|(?:任何\s*)?(?:新的?|额外的?|新增的?|其他的?|其它的?)\s*(?:(?:生成|添加|增加|产生|加入)\s*)?(?:任何\s*)?)\s*(?:人物|角色)?\s*(?:对白|对话|台词|人声|语音|旁白|画外音)/gu,'');
 text=text.replace(/\b(?:no|without)\s+(?:any\s+)?(?:new|extra|additional|added|other)\s+(?:character\s+|spoken\s+)?(?:dialogue|speech|voices?|lines?|narration|voice[- ]?overs?)\b|\b(?:do\s+not|don't|don’t|never)\s+(?:(?:add|introduce|append|invent)\s+(?:(?:new|extra|additional|other)\s+)?|(?:generate|produce|create)\s+(?:any\s+)?(?:new|extra|additional|other)\s+)(?:character\s+|spoken\s+)?(?:dialogue|speech|voices?|lines?|narration|voice[- ]?overs?)\b/giu,'');
 // 英文voiceover不是voice；禁止旁白不能因前缀匹配而关闭角色人声。
 text=text.replace(/\b(?:no|without)\s+(?:any\s+)?(?:narration|narrators?|voice[- ]?overs?)\b/giu,'');
 // 只排除完整且明确局限于非人声音轨的子句，不截取联合目标中的“配乐静音”。
 const track=String.raw`(?:所有|全部)?\s*(?:背景音乐|背景配乐|配乐|音乐|BGM|环境声音|环境声|环境音|背景音效|音效|SFX)(?:音轨|轨道|轨)?`;
 const tracks=String.raw`${track}(?:\s*(?:、|和|与|及|以及|/|&|and)\s*${track})*`;
 const keep=String.raw`(?:保留|保持)(?:原有|现有|原)?(?:人物|角色)?(?:对白|对话|台词|人声)(?:不变)?`;
 const trackMute=new RegExp(String.raw`^(?:${keep}\s*(?:并且|并|且|同时)\s*)?(?:(?:仅|只)?\s*(?:将|把|让|使|对)?\s*${tracks}\s*(?:[:：]\s*)?(?:全都|全部|都)?\s*(?:全片|全程|完全|保持|设为|设置为|改为|置为|调为|调成|调整为)?\s*静音|(?:仅|只)?\s*静音\s*${tracks})(?:处理|即可)?(?:\s*(?:并且|并|且|同时)\s*${keep})?$`,'iu');
 // 保留标点和字段换行；后续子句中的全片静音、无对白或人声静音仍然生效。
 text=text.split(/([，,。.!！?？;；\r\n])/u).map(part=>trackMute.test(part.trim())?'':part).join('');
 return /(?:静音|无声视频|纯静音|不要声音|不要任何声音|不产生声音|无任何声音|无人(?:说话|发声)|没有人(?:说话|发声)|(?:无|没有|不要|禁止|不得|不生成|不产生|不添加|不加|无需|不需要)\s*(?:任何\s*)?(?:人物|角色)?\s*(?:任何\s*)?(?:对白|对话|人声|语音)|(?:仅|只)(?:有|保留|含)?(?:自然|低|物理)?(?:环境声|生活音|音效)|只有(?:环境声|音效)|\b(?:no|without)\s+(?:any\s+)?(?:(?:character|human|spoken)\s+)?(?:speech|dialogue|voices?(?![- ]?over\b)|audio)\b|\b(?:do\s+not|don't|don’t|never)\s+(?:generate|produce|add|include|allow)\s+(?:any\s+)?(?:(?:character|human|spoken)\s+)?(?:speech|dialogue|voices?(?![- ]?over\b)|audio)\b|\b(?:no\s*one|nobody)\s+(?:(?:should|may|must|can)\s+|(?:is|was)\s+)?(?:speak(?:s|ing)?|talk(?:s|ing)?)\b|\b(?:silent|muted?)\s+video\b|\bmute\s+(?:all\s+)?(?:speech|dialogue|voices?|audio)\b|\bsound\s+effects\s+only\b)/iu.test(text);
}
function nativeShotDialogue({draft={},story,episode,shot,instruction='',validateSource=true,sourceOnly=false,previousShots=[]}){
 if(!story||!shot||story.productIntroduction||story.narrationMode==='upstream')return null;
 // 对白校验限定在当前分集，避免同名台词从其他分集被错误匹配。
 const intent=dramaInstruction({productionInstruction:draft.video?.productionInstruction||'',instruction:draft.creativePreset?.instruction||''}),source=String(episode?.text||story.sourceText||'');
 if(intent?.excluded||!(intent?.excluded===false||dramaStructure(source).explicit||draft.video?.routing?.kind==='drama'))return null;
 const sourceRows=dialogueRows(source),speakers=[...new Set(sourceRows.map(row=>row.speaker))],rows=dialogueRows(shot.text);
 if(!rows.length)return null;
 if(validateSource){
  if(rows.some(row=>!speakers.includes(row.speaker)))throw Error('镜头角色标签无法定位当前剧本，未提交视频生成');
  for(const row of rows){if(row.text.length>4000||row.text.includes('：')||/[A-Za-z\u3400-\u9fff]{1,12}:/.test(row.text))throw Error('当前镜头对白含不明确的行内角色标签，请将每个角色的台词单独换行后重试');}
  // 先消费当前分集前序镜头的台词，避免同一句原话跨镜重复通过校验。
  let sourceCursor=0;
  for(const prior of Array.isArray(previousShots)?previousShots:[]){
   for(const row of dialogueRows(prior?.text||'')){
    const index=sourceRows.findIndex((original,index)=>index>=sourceCursor&&original.speaker===row.speaker&&original.text===row.text);
    if(index<0)throw Error('前序镜头对白无法按当前分集原稿顺序逐字定位，未提交视频生成');
    sourceCursor=index+1;
   }
  }
  for(const row of rows){
   const index=sourceRows.findIndex((original,index)=>index>=sourceCursor&&original.speaker===row.speaker&&original.text===row.text);
   if(index<0)throw Error('镜头对白无法按原稿顺序与次数逐字定位当前确认剧本，请先同步剧本与分镜，未提交视频生成');
   sourceCursor=index+1;
  }
 }
 if(rows.length>50)throw Error('单镜对白超过50句，请先拆分镜头');
 const silent=explicitlySilent([draft.video?.productionInstruction,draft.creativePreset?.instruction,story.instructions,shot.sound,shot.videoPrompt,instruction].filter(Boolean).join('\n'));
 const previousDialogueText=(Array.isArray(previousShots)?previousShots:[]).flatMap(prior=>dialogueRows(prior?.text||'')).map(row=>row.speaker+'：'+row.text).join('\n');
 const external=shot.soundtrack?.mode==='external-voiceover'&&!sourceOnly;
 if(external&&silent)throw Error('单镜画外音不能与明确静音或无人声指令并用');
 return {version:1,strategy:'native-h3',sourceSha256:hash(String(shot.text||'')),storySourceSha256:hash(source),previousDialogueSha256:hash(previousDialogueText),speakers,speechPolicy:silent?'silent':external?'external-voiceover':'exact-dialogue',lines:silent?[]:rows,qualityAccepted:false,voiceIdentity:external?'external-generated-unverified':'model-native-unverified'};
}
function dialoguePrompt(contract,audioReferencePlan){
 const audio=audioReferenceProjection(audioReferencePlan);
 if(!contract){if(audio)throw Error('角色声音计划缺少本镜原对白合同');return '';}
 if(contract.version!==1||contract.strategy!=='native-h3'||!['silent','exact-dialogue','external-voiceover'].includes(contract.speechPolicy)||!Array.isArray(contract.lines))throw Error('角色对白冻结合同无效，未提交视频生成');
 if(contract.speechPolicy==='silent'){if(audio)throw Error('静默镜头不能消费角色声音计划');return '\nFrozen dialogue policy: Explicit silence / no spoken dialogue takes precedence. Do not generate any character speech or voiceover. Keep only explicitly permitted non-speech ambience.\n';}
 if(!contract.lines.length||contract.lines.some(row=>typeof row.speaker!=='string'||typeof row.text!=='string'||!row.text))throw Error('角色对白冻结台词无效，未提交视频生成');
 const speakers=Array.isArray(contract.speakers)?contract.speakers:[];
 if(contract.lines.some(row=>!speakers.includes(row.speaker)))throw Error('角色对白冻结说话人无效，未提交视频生成');
 if(contract.speechPolicy==='external-voiceover'){
  if(audio)throw Error('外部画外音镜头不能同时消费H3参考声音');
  return '\nFrozen external voiceover policy: Do not generate any character speech, dialogue, narration or voiceover. The approved original lines will be generated separately and added after this shot. Do not add a visible speaker or speaking mouth. Keep only explicitly permitted non-speech ambience; the entire generated audio track will be replaced during episode composition.\n';
 }
 if(audio?.items.some(item=>item.speakerId!=='S'+(speakers.indexOf(item.speakerLabel)+1)||!contract.lines.some(row=>row.speaker===item.speakerLabel)))throw Error('角色声音计划与本镜原对白编号不一致');
 // 全集原角色顺序确定稳定编号；对白只在此处编入，不交由画面翻译模型改写。
 const spoken=contract.lines.map(row=>{
  const item=audio?.items.find(item=>item.speakerLabel===row.speaker),speakerId='S'+(speakers.indexOf(row.speaker)+1);
  const identity=item?(item.subjectIndex?'<Subject '+item.subjectIndex+'> ('+speakerId+'), original character '+JSON.stringify(row.speaker):'Off-screen original character '+JSON.stringify(row.speaker)+' ('+speakerId+')'):'Original character '+JSON.stringify(row.speaker)+' ('+speakerId+')';
  return identity+' says'+(item?', referencing only the voice timbre and delivery of <Audio '+item.audioIndex+'>':'')+': <d>['+(/[\u3400-\u9fff]/u.test(row.text)?'Chinese':'Original language')+'] '+row.text+'</d>';
 }).join('\n');
 const identityPolicy=audio?'Configured reference timbres are unverified and require listening review; do not copy the reference recordings or their source words. Unconfigured speakers keep unverified native model voices. Off-screen speakers remain off-screen; an audio reference does not add a visible person.':'Native model voices are unverified, not an external cloned or fixed voice.';
 return '\nFrozen original-language character dialogue (authoritative over translated sound fields and generic ambience-only defaults):\n'+spoken+'\nSpeak every listed line exactly once in its original language, in the listed order, using its assigned original character label. Do not translate, paraphrase, omit or add speech. Character labels are identities and must not be spoken aloud. Preserve distinct assigned characters and their stable speaker IDs across shots; do not swap speakers. No added narrator, subtitles or written captions. '+identityPolicy+'\n';
}
function assertDialogueProtocol(contract,protocol){if(['exact-dialogue','external-voiceover'].includes(contract?.speechPolicy)&&protocol!=='comfy-h3')throw Error('当前角色对白与外部画外音仅接入本地H3画面路径；所选视频协议未验证，未提交生成');}
module.exports={dialogueRows,explicitlySilent,nativeShotDialogue,dialoguePrompt,assertDialogueProtocol};
