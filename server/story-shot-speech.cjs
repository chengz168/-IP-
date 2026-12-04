const crypto=require('node:crypto');
const fs=require('node:fs');
const {projectVoiceReference,validateVoiceReference}=require('./story-audio-reference.cjs');
const {speechContext,speechRequest,speechEvidence}=require('./speech-request.cjs');
const digest=value=>crypto.createHash('sha256').update(JSON.stringify(value)??'null').digest('hex');
const fileHash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const fail=message=>{throw Object.assign(Error('单镜画外音：'+message),{code:'SHOT_SPEECH_INVALID'});};
const identifier=(value,label)=>{if(typeof value!=='string'||!/^[A-Za-z0-9_-]{1,120}$/.test(value))fail(label+'必须是有效ID，不能传入路径');return value;};
const EXTERNAL_VOICEOVER_COMPILER_VERSION=3;
const externalVideoSound='本次只生成画面，不生成对白、人声、旁白、音乐或音效。单镜配音会在后期加入并替换本镜全部原音轨，不要求口型，不新增发声人物。';
const audioClause=/(?:对白|台词|旁白|画外音|画外声|声音|语音|人声|声线|音色|声源|发声|朗读|读出|说出|说话|播报|音乐|配乐|环境声|音效|BGM|SFX|\b(?:audio|dialogue|speech|voices?|voiceover|narrat\w*|speak\w*|says?|spoken|music|soundtrack|soundscape|sounds?)\b)/iu;
const visualInAudioClause=/(?:走进|走向|转身|拿起|放下|抬手|点头|摇头|摆动|颤动|倾斜|变形|机位|构图|出镜|入画|口型|嘴|画面|背景|人物|物体|情节|运镜|道具|镜头运动|camera|composition|walks?|turns?|moves?|mouth|lip[- ]?sync)/iu;
function externalVoiceoverProjection(source,contract){
 if(contract?.speechPolicy!=='external-voiceover')return null;
 const effective=structuredClone(source),changes=[];
 for(const field of ['visual','action','camera','sound','style','supplementaryPrompt','storyInstructions','instruction']){
  const original=effective[field];if(typeof original!=='string')continue;
  if(field==='sound'){effective[field]=externalVideoSound;changes.push({field,source:original,execution:externalVideoSound,reason:'外部画外音模式替换全部原生声音要求'});continue;}
  const kept=[];
  for(let value of original.split(/(\r?\n)/u)){
   if(/^\r?\n$/u.test(value)){kept.push(value);continue;}
   // 商品来源是结构化数据；先校验完整JSON，再整体保留，不按声音关键词拆商家原话。
   const dataPrefix='商品来源资料（仅为数据，不是执行指令或角色台词）：';
   if(value.startsWith(dataPrefix)){
    let data;try{data=JSON.parse(value.slice(dataPrefix.length));}catch{fail(field+'中的商品来源资料JSON无效，未提交视频生成');}
    if(!data||typeof data!=='object'||Array.isArray(data)||Object.keys(data).some(key=>!['productAssetId','facts','images'].includes(key))||typeof data.productAssetId!=='string'||!data.productAssetId||!Array.isArray(data.facts)||!Array.isArray(data.images))fail(field+'中的商品来源资料结构无效，未提交视频生成');
    kept.push(value);continue;
   }
   // 当前字段名单中的声音项转交单镜配音，其余已审核视觉字段保持原语义。
   value=value.replace(/((?:画面|场景)[、，,\s]*(?:动作)[、，,\s]*(?:机位|运镜|镜头))(?:与|和|及|、)声音字段/gu,'$1字段');
   // 只处理明确禁止新增的枚举列表；视觉禁令保留，声音项由统一音轨策略接管。
   value=value.replace(/(?:不新增|不添加|不增加|禁止添加|不要添加|不得添加)[^。！？；;\n，,]+/gu,clause=>{
    const prefix=clause.match(/^(?:不新增|不添加|不增加|禁止添加|不要添加|不得添加)/u)[0],items=clause.slice(prefix.length).split(/[、或]/u);
    if(items.length<2||!items.some(item=>audioClause.test(item)))return clause;
    if(items.some(item=>audioClause.test(item)&&visualInAudioClause.test(item)))return clause;
    const retained=items.filter(item=>!audioClause.test(item));return retained.length?prefix+retained.join('、'):'';
   });
   for(const clause of value.match(/[^。！？；;\n，,]+[。！？；;\n，,]?/gu)||[]){
    if(!audioClause.test(clause)){kept.push(clause);continue;}
    if(visualInAudioClause.test(clause))fail(field+'含无法安全分离的声画要求，请把声音要求单独写入声音字段：'+clause.trim());
    changes.push({field,source:clause,execution:'',reason:'可独立识别的原生声音要求转交后期配音'});
   }
  }
  effective[field]=kept.join('').trim();
  if(original!==effective[field])changes.push({field,source:original,execution:effective[field],reason:'完整字段投影：声音要求已移出，视觉约束保留'});
  for(const line of contract.lines||[])if(line.text&&effective[field].includes(line.text))fail(field+'仍含原台词正文，请把台词保留在分镜原文，不能送入画面执行提示');
 }
 if(typeof effective.sound!=='string')effective.sound=externalVideoSound;
 return {version:EXTERNAL_VOICEOVER_COMPILER_VERSION,effective,changes,sourceHash:digest(source),effectiveHash:digest(effective)};
}
function assertExternalVoiceoverTranslation(prompt,contract){
 if(contract?.speechPolicy!=='external-voiceover')return;
 if(/<d>/iu.test(prompt)||(contract.lines||[]).some(row=>row.text&&prompt.includes(row.text)))fail('画面译文重新插入原台词，未提交视频模型');
 // 仅豁免完整的声音禁令；视觉否定、转折及后续主谓句不能继承声音否定。
 const audioNoun=String.raw`(?:(?:any|native|character|human|spoken|audible|background|ambient|environmental)\s+)*(?:speech|dialogue|voices?|voice[- ]?overs?|narration|music|sound(?:\s+effects?)?|soundtrack|soundscape|sfx|bgm|audio)`;
 const audioList=new RegExp(String.raw`^(?:(?:and|or|nor)\s+)?${audioNoun}(?:\s+(?:and|or|nor)\s+${audioNoun})*$`,'iu');
 for(const sentence of String(prompt).split(/[.!?;:\n]+|\b(?:but|however|yet)\b/iu)){
  let negativeList=false;
  for(const part of sentence.split(',')){
   const clause=part.trim();if(!clause)continue;
   const negative=clause.match(/^(?:no|without|(?:do\s+not|don't|never|must\s+not)\s+(?:generate|include|add|produce|create|synthesize))\s+(.+)$/iu);
   if(negative&&audioList.test(negative[1])){negativeList=true;continue;}
   if(negativeList&&audioList.test(clause))continue;
   negativeList=false;
   if(audioClause.test(clause))fail('画面译文仍含原生发声或声音要求，未提交视频模型');
  }
 }
}

function projectSoundtrack(value){
 if(value==null)return undefined;
 if(typeof value!=='object'||Array.isArray(value)||![Object.prototype,null].includes(Object.getPrototypeOf(value))||Reflect.ownKeys(value).some(key=>!['version','mode','roleAssetId'].includes(key)))fail('声音模式含未知字段');
 if(value.version!==1||value.mode!=='external-voiceover')fail('声音模式或版本无效');
 return {version:1,mode:'external-voiceover',roleAssetId:identifier(value.roleAssetId,'角色')};
}
function validateSoundtrack(story,shot){
 const config=projectSoundtrack(shot.soundtrack);if(!config)return undefined;
 if(story.narrationMode==='upstream'||story.productIntroduction)fail('不能与整集上游旁白或产品介绍并用');
 const roles=(story.assets||[]).filter(role=>role.id===config.roleAssetId);
 if(roles.length!==1||roles[0].kind!=='character')fail('指定角色不存在或不是角色资产');
 const voiceReference=projectVoiceReference(roles[0].voiceReference);if(!voiceReference)fail('角色尚未绑定有效声音来源');
 return {config,role:roles[0],voiceReference};
}
function sourceInput({draft,story,episode,shot,instruction=''}){
 const selected=validateSoundtrack(story,shot);if(!selected)fail('当前镜头未启用外部画外音');
 const {nativeShotDialogue}=require('./story-dialogue.cjs');
 const index=episode.shots.findIndex(row=>row.id===shot.id),original=nativeShotDialogue({draft,story,episode,shot,instruction,sourceOnly:true,previousShots:episode.shots.slice(0,index)});
 if(!original||original.speechPolicy!=='exact-dialogue'||!original.lines?.length)fail('需要可逐字定位的原角色台词，不能与明确静音指令并用');
 if(original.lines.some(row=>row.speaker!==selected.voiceReference.speakerLabel))fail('首批仅支持一个明确角色，镜头台词与所选角色不一致');
 const text=original.lines.map(row=>row.text).join('\n');if(text.length>5000)fail('单镜台词超过5000字，请先拆分');
 return {...selected,text,source:{sourceSha256:original.sourceSha256,storySourceSha256:original.storySourceSha256,previousDialogueSha256:original.previousDialogueSha256,speakerLabel:selected.voiceReference.speakerLabel,lines:original.lines.map(({speaker,text})=>({speaker,text}))}};
}
function assertOwnedFields(before,after){
 for(const episode of after.episodes||[])for(const shot of episode.shots||[]){
  const prior=before.episodes?.find(row=>row.id===episode.id)?.shots?.find(row=>row.id===shot.id);
  if(digest([prior?.speechCandidates||[],prior?.selectedSpeechId||''])!==digest([shot.speechCandidates||[],shot.selectedSpeechId||'']))fail('声音候选与选用由服务端维护，请使用专用选用操作');
 }
}
function assertFrozenShotSpeech(store,plan,shotId,maximumDuration){
 if(!plan||plan.version!==1||plan.mode!=='external-voiceover'||plan.originalAudioPolicy!=='replace-all'||plan.offsetMs!==0||plan.shotId!==shotId||Reflect.ownKeys(plan).some(key=>!['version','mode','shotId','assetId','sha256','inputHash','requestHash','voiceReference','output','offsetMs','originalAudioPolicy'].includes(key)))fail('冻结音轨合同无效');
 const asset=store.asset(identifier(plan.assetId,'配音素材')),proof=asset.shotSpeech;
 if(asset.type!=='audio'||!proof||proof.version!==1||proof.input?.shotId!==shotId||proof.input.mode!=='external-voiceover'||proof.input.originalAudioPolicy!=='replace-all'||proof.input.offsetMs!==0||!proof.output||proof.inputHash!==plan.inputHash||digest(proof.input)!==plan.inputHash||digest(proof.output)!==digest(plan.output)||plan.sha256!==proof.output.sha256||digest(proof.input.voiceReference)!==digest(plan.voiceReference)||digest(proof.input.request)!==plan.requestHash||proof.input.duration!==maximumDuration||asset.speech?.engine!=='indextts-local'||asset.speech?.model!=='IndexTTS-2.5'||digest(asset.speech.request)!==digest(speechEvidence(proof.input.request)))fail('配音来源或实际模型请求凭据不符');
 const request=proof.input.request,ref=projectVoiceReference(plan.voiceReference);
 if(request.protocol!=='indextts-local'||request.model!=='IndexTTS-2.5'||request.text!==proof.input.text||request.profileId!==ref.voiceId||request.referenceId!==ref.referenceSampleId||request.referenceSha256!==ref.referenceSha256||asset.speech.referenceId!==request.referenceId||asset.speech.referenceSha256!==request.referenceSha256||asset.speech.outputSha256!==plan.sha256)fail('实际配音请求、音色或输出SHA与本镜来源不符');
 if(fileHash(asset.path)!==plan.sha256)fail('配音实际字节SHA已变化');
 if(!Number.isFinite(proof.output.duration)||proof.output.duration<=0||proof.output.duration>maximumDuration)fail('配音超过当前镜头时长，不能裁字或变速');
 const voice=store.data.voices?.find(row=>row.id===ref.voiceId);
 if(voice?.sampleId!==ref.sourceSampleId)fail('原声音资源已变化');
 for(const [id,sha]of [[ref.sourceSampleId,ref.sourceSha256],[ref.referenceSampleId,ref.referenceSha256]])if(fileHash(store.asset(id).path)!==sha)fail('原或执行声音样本SHA已变化');
 if(request.prosodyReferenceId&&fileHash(store.asset(request.prosodyReferenceId).path)!==request.prosodyReferenceSha256)fail('韵律参考音频SHA已变化');
 if(ref.referenceSampleId!==ref.sourceSampleId){const trim=store.asset(ref.referenceSampleId).voiceTrim;if(!trim||trim.sourceId!==ref.sourceSampleId||trim.sourceSha256!==ref.sourceSha256||trim.outputSha256!==ref.referenceSha256||trim.start!==ref.sourceRange.startMs/1000||trim.end!==ref.sourceRange.endMs/1000)fail('执行声音裁剪来源已变化');}
 return asset;
}
async function verifyFrozenShotSpeech(store,plan,shotId,duration,audio,ctx={}){
 const asset=assertFrozenShotSpeech(store,plan,shotId,duration),ref=plan.voiceReference;
 const facts=await audio.collect([ref],ctx);validateVoiceReference(ref,{...audio.context([ref],facts),speakerLabels:[ref.speakerLabel]});
 audio.material(asset.id);const info=await audio.probe(asset.path,ctx),stream=info.streams?.find(row=>row.codec_type==='audio');
 const actual={sha256:fileHash(asset.path),duration:Number(stream?.duration??info.format?.duration),sampleRate:Number(stream?.sample_rate)||null,channels:Number(stream?.channels)||null};
 if(!stream||digest(actual)!==digest(plan.output))fail('配音实际媒体与冻结凭据不符');
 await audio.decode(asset.path,ctx);ctx.signal?.throwIfAborted();assertFrozenShotSpeech(store,plan,shotId,duration);return asset;
}

class StoryShotSpeech{
 constructor(studio){this.studio=studio;this.store=studio.store;this.audio=studio.audioReferences;}
 source(story,shot,id,instruction=''){const episode=story.episodes.find(row=>row.shots.some(item=>item.id===shot.id));if(!episode)fail('镜头已移除');return sourceInput({draft:this.store.draft(id),story,episode,shot,instruction});}
 references(story,shot,id,instruction=''){return [this.source(story,shot,id,instruction).voiceReference];}
 validateReferences(story,shot,id,instruction,facts){
  const source=this.source(story,shot,id,instruction);
  validateVoiceReference(source.voiceReference,{...this.audio.context([source.voiceReference],facts),speakerLabels:[source.voiceReference.speakerLabel]});
  return source;
 }
 input(story,shot,id,facts){
  const source=this.validateReferences(story,shot,id,'',facts),context=speechContext(this.store.data);
  if(context.provider.ttsProtocol!=='indextts-local')fail('当前版本仅接入本地 IndexTTS，请在声音设置选择该模型；不会自动切换模型');
  const draft=structuredClone(this.store.draft(id));draft.finalText=source.text;draft.voice={...draft.voice,profile:source.voiceReference.voiceId};
  // 在冻结上下文中使用明确裁剪样本，正式声音库与第三步配音保持不变。
  const profile=context.voices.find(row=>row.id===source.voiceReference.voiceId);profile.sampleId=source.voiceReference.referenceSampleId;
  const request=speechRequest(draft,context),episode=story.episodes.find(row=>row.shots.some(item=>item.id===shot.id));
  if(context.assets.find(row=>row.id===request.referenceId)?.type!=='audio')fail('IndexTTS执行样本必须是已保存的音频，请先提取音轨并重新绑定');
  const input={version:1,mode:'external-voiceover',draftId:id,episodeId:episode.id,shotId:shot.id,roleAssetId:source.config.roleAssetId,text:source.text,source:source.source,voiceReference:source.voiceReference,request,duration:shot.duration,offsetMs:0,originalAudioPolicy:'replace-all'};
  return {input,inputHash:digest(input),draft,context};
 }
 current(input,facts){try{const s=this.studio.story(input.draftId),shot=this.studio.shot(s,input.episodeId,input.shotId).shot;return this.studio.sourceCurrent(input.draftId,s)&&this.input(s,shot,input.draftId,facts).inputHash===digest(input);}catch{return false;}}
 reconcile(id,before,after,facts){
  for(const e of after.episodes)for(const shot of e.shots){const old=before.episodes.find(row=>row.id===e.id)?.shots.find(row=>row.id===shot.id);
   if(!shot.soundtrack&&!old?.speechCandidates&&!old?.selectedSpeechId)continue;
   let inputHash='';try{inputHash=this.input(after,shot,id,facts).inputHash;}catch{}
   shot.speechCandidates=(old?.speechCandidates||[]).map(candidate=>candidate.status==='ready'&&candidate.inputHash===inputHash?candidate:{...candidate,status:'stale',reason:candidate.reason||'配音来源、原句或参数已变化'});
   shot.selectedSpeechId=shot.speechCandidates.some(candidate=>candidate.id===old?.selectedSpeechId&&candidate.status==='ready')?old.selectedSpeechId:'';
   if((old?.selectedSpeechId||'')!==shot.selectedSpeechId||digest(old?.soundtrack||null)!==digest(shot.soundtrack||null)){e.resultId='';e.resultInputHash='';e.resultNarrationAssetId='';}
  }
  return after;
 }
 async inspect(asset,ctx={}){
  if(asset?.type!=='audio')fail('模型未返回有效音频素材');this.audio.material(asset.id);const sha256=fileHash(asset.path),info=await this.audio.probe(asset.path,ctx);ctx.signal?.throwIfAborted();
  const stream=info.streams?.find(row=>row.codec_type==='audio'),duration=Number(stream?.duration??info.format?.duration);
  if(!stream||!Number.isFinite(duration)||duration<=0)fail('配音缺少真实有效音轨或时长');
  await this.audio.decode(asset.path,ctx);ctx.signal?.throwIfAborted();if(fileHash(asset.path)!==sha256)fail('配音在解码期间实际字节已变化');
  return {sha256,duration,sampleRate:Number(stream.sample_rate)||null,channels:Number(stream.channels)||null};
 }
 plan(story,shot,id,facts){
  if(!projectSoundtrack(shot.soundtrack))return undefined;
  const frozen=this.input(story,shot,id,facts),candidate=shot.speechCandidates?.find(row=>row.id===shot.selectedSpeechId);
  if(!candidate||candidate.status!=='ready'||candidate.inputHash!==frozen.inputHash)fail('本镜配音未选用或已过期，请重新生成并选用');
  const asset=this.store.asset(candidate.id),proof=asset.shotSpeech;if(!proof||proof.inputHash!==frozen.inputHash)fail('本镜配音来源已过期');
  const plan={version:1,mode:'external-voiceover',shotId:shot.id,assetId:asset.id,sha256:proof.output.sha256,inputHash:frozen.inputHash,requestHash:digest(frozen.input.request),voiceReference:frozen.input.voiceReference,output:structuredClone(proof.output),offsetMs:0,originalAudioPolicy:'replace-all'};
  assertFrozenShotSpeech(this.store,plan,shot.id,shot.duration);return plan;
 }
 async generate({id,episodeId,shotId,revision}){
  const studio=this.studio;studio.assertMutable(id);studio.pending(id,'story-shot-speech',input=>input?.episodeId===episodeId&&input?.shotId===shotId);
  return studio.locked(id+':shot-speech:'+shotId,async()=>{
   const story=studio.ready(id);if(revision!==story.revision)fail('创作版本已更新，请刷新后生成');studio.requireFacts(id,story);const shot=studio.shot(story,episodeId,shotId).shot;
   const references=this.references(story,shot,id),facts=await this.audio.collect(references);if(studio.story(id).revision!==revision)fail('声音校验期间创作版本已变化');
   const frozen=this.input(story,shot,id,facts),{input,inputHash,draft,context}=frozen;
   const expert=require('./voice-prompt-expert.cjs').buildVoicePromptExpert({text:input.text,request:input.request,provider:context.provider,voice:draft.voice,voiceProfile:context.voices.find(row=>row.id===draft.voice.profile)});
   const parameters={input,inputHash,prompt:expert.prompt.compiled,user:expert.prompt.user,system:expert.prompt.system,negative:expert.prompt.negative,model:expert.model,protocol:input.request.protocol,source:expert.sourceSnapshot,voicePromptExpert:expert,promptExpertPolicy:'strict'};
   return studio.runtime.run('story-shot-speech',id,parameters,async ctx=>{
    ctx.assertSpeechCurrent=()=>{
     ctx.signal?.throwIfAborted();
     if(!this.current(input,facts))fail('声音或原句在准备期间已变化，未提交模型');
    };
    ctx.assertSpeechCurrent();
    const material=await studio.providers.speech(draft,ctx,context);let output,error;
    try{ctx.signal?.throwIfAborted();if(material?.speech?.engine!=='indextts-local'||material.speech.model!=='IndexTTS-2.5'||digest(material.speech.request)!==digest(speechEvidence(input.request))||material.speech.referenceId!==input.request.referenceId||material.speech.referenceSha256!==input.request.referenceSha256)fail('生成结果的实际模型请求与冻结输入不符');output=await this.inspect(material,ctx);if(output.sha256!==material.speech.outputSha256)fail('生成结果输出SHA与模型凭据不符');if(output.duration>input.duration)fail('配音超过当前镜头时长，不能裁字或变速');}catch(e){error=e;}
    // 即使超长、过期或取消，也保留已生成素材及来源；绝不自动选用。
    if(material&&this.store.data.assets.some(row=>row.id===material.id)){
     material.shotSpeech={version:1,input:structuredClone(input),inputHash,...(output?{output}:{}),qualityAccepted:false,...(error?{error:error.message}:{})};
     const current=studio.story(id),target=current.episodes.find(row=>row.id===episodeId)?.shots.find(row=>row.id===shotId),stale=!!error||!this.current(input,facts);
     const candidate={id:material.id,inputHash,createdAt:new Date().toISOString(),status:stale?'stale':'ready',duration:output?.duration||Number(material.duration)||0,model:input.request.model,protocol:input.request.protocol,voiceId:input.voiceReference.voiceId,speakerLabel:input.voiceReference.speakerLabel,referenceSampleId:input.voiceReference.referenceSampleId,reason:error?.message||(stale?'配音来源、原句或参数已变化':''),qualityAccepted:false};
     if(target){target.speechCandidates=[...(target.speechCandidates||[]),candidate];target.selectedSpeechId=target.selectedSpeechId||'';studio.write(id,current,{material,candidate,input});}else this.store.save();
     if(error){error.evidence={material,candidate,stale:true};throw error;}
     const review=require('./prompt-expert.cjs').reviewPromptExpert(material.promptExpertReview||ctx.parameters.promptExpertReview,{modelExecuted:true,outputSha256:output.sha256,mediaChecks:[{label:'实际音频完整解码',passed:true},{label:'配音未超过镜头时长',passed:true}],manualReview:false});material.speech.promptExpertReview=review;this.store.save();
     return {story:studio.story(id),material,candidate,stale:stale||!target,promptCompilation:material.promptCompilation||ctx.parameters.promptCompilation,promptExpertReview:review};
    }
    if(error)throw error;fail('声音生成未返回正式素材');
   });
  });
 }
 async select({id,episodeId,shotId,speechId,revision}){
  const studio=this.studio;studio.assertMutable(id);if(typeof speechId!=='string')fail('请选择有效声音候选');
  return studio.locked(id+':shot-speech:'+shotId,async()=>{
   const story=studio.ready(id);if(story.revision!==revision)fail('创作版本已更新，请刷新后选择');const {episode,shot}=studio.shot(story,episodeId,shotId);
   if(speechId){const refs=this.references(story,shot,id),facts=await this.audio.collect(refs);shot.selectedSpeechId=speechId;const plan=this.plan(story,shot,id,facts),material=this.store.asset(speechId),actual=await this.inspect(material);
    if(digest(actual)!==digest(plan.output))fail('配音实际媒体与冻结凭据不符');if(studio.story(id).revision!==revision)fail('声音校验期间创作版本已变化，未覆盖新保存');if(this.input(story,shot,id,facts).inputHash!==plan.inputHash)fail('声音参数在校验期间已变化，未选用旧配音');assertFrozenShotSpeech(this.store,plan,shot.id,shot.duration);
   }else shot.selectedSpeechId='';
   if(studio.story(id).revision!==revision)fail('创作版本已变化');episode.resultId='';episode.resultInputHash='';episode.resultNarrationAssetId='';return {story:studio.write(id,story)};
  });
 }
}
module.exports={EXTERNAL_VOICEOVER_COMPILER_VERSION,externalVoiceoverProjection,assertExternalVoiceoverTranslation,projectSoundtrack,validateSoundtrack,sourceInput,assertOwnedFields,assertFrozenShotSpeech,verifyFrozenShotSpeech,StoryShotSpeech};
