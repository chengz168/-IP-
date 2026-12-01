const {test}=require('node:test'),assert=require('node:assert/strict');
const {compileProductMotion}=require('../server/product-prompt.cjs');
const {h3Prompt}=require('../server/story-generator.cjs');
const {externalVoiceoverProjection,assertExternalVoiceoverTranslation}=require('../server/story-shot-speech.cjs');
const {textSha256}=require('../server/motion-shot-scope.cjs');
const contract={version:1,strategy:'native-h3',sourceSha256:'source',storySourceSha256:'story',previousDialogueSha256:'previous',speakers:['小林'],speechPolicy:'external-voiceover',lines:[{speaker:'小林',text:'这是猫玩具，长杆连着彩色羽毛。'}],qualityAccepted:false,voiceIdentity:'external-generated-unverified'};
const source=()=>({visual:'白底商品近景，画面没有人物、手、脸、嘴、猫或桌面。',action:'羽毛末梢轻摆一次；杆、连接件和瓶保持固定。',camera:'固定机位，不推拉，不旋转，不切镜。',sound:'小林以成年女性画外声说出原台词一次，建议0.40–4.40秒完成。画面没有人物或嘴，不要求生成口型。保留轻微室内环境声。',style:'自然写实。',supplementaryPrompt:'以确认商品图作为唯一首帧，只落实当前已保存画面、动作、机位与声音字段。羽毛末梢完成一次小幅颤动后落稳，杆、连接件与瓶保持固定。原台词由冻结对白合同编入，小林为女性画外声；不在此字段重复写台词正文，不新增情节、人物、物体、运镜或新增旁白。',storyInstructions:'全片每镜5秒。第3镜为白底商品，杆和瓶保持固定。角色原台词按原顺序原标点保留，不新增旁白。第3镜由小林以女性画外声说出其原台词一次。禁止新增商品效果承诺。音乐关闭，保留轻微环境声。',instruction:'羽毛保持完整可见。声音自然，不要新增旁白。'});
const ctx=()=>({signal:new AbortController().signal,progress(){}});

test('外部画外音编译移出sound和跨字段声音子句，视觉要求保留且来源可追溯',async()=>{
 const approved=source(),before=structuredClone(approved),input={prompt:'旧原生语音指令',duration:5,aspect:'9:16',storyInstructions:approved.storyInstructions,instruction:approved.instruction,style:approved.style,approvedStoryDesign:approved,nativeDialogue:contract},calls=[];
 const compiled=await compileProductMotion({text:async(system,user)=>{calls.push({system,source:JSON.parse(user)});return {text:JSON.stringify({prompt:'The feather tip sways once and settles. The rod, connector and bottle stay fixed. Static camera. No speech or music.'})};}},input,ctx());
 assert.deepEqual(approved,before);assert.equal(compiled.promptCompilation.source.sound,before.sound);assert.equal(compiled.promptCompilation.source.supplementaryPrompt,before.supplementaryPrompt);
 assert.equal(compiled.promptCompilation.audioPolicy,'external-voiceover-replace-all');assert.equal(compiled.promptCompilation.externalVoiceover.version,3);assert(compiled.promptCompilation.externalVoiceover.changes.length>=4);
 const executing=JSON.stringify(calls[0].source);assert.doesNotMatch(executing,/0\.40|4\.40|成年女性|女性画外声|角色原台词|冻结对白合同/);assert.match(executing,/羽毛末梢完成一次小幅颤动后落稳/);assert.match(executing,/不新增情节、人物、物体、运镜/);assert.match(executing,/画面、动作、机位字段/);
 assert.equal(Object.hasOwn(calls[0].source,'sound'),false);assert.doesNotMatch(executing,/单镜配音|替换本镜全部原音轨/);assert.doesNotMatch(calls[0].system,/把[^。]*声音[^。]*译成英文/);
 assert.equal(Object.hasOwn(compiled.promptCompilation.retainedSource,'sound'),false);
 const final=h3Prompt(compiled);assert.doesNotMatch(final,/<d>|这是猫玩具|0\.40|4\.40|女性画外声|旧原生语音指令/);assert.match(final,/杆和瓶保持固定/);assert.match(final,/禁止新增商品效果承诺/);assert.match(final,/Do not generate any character speech/);assert.doesNotMatch(compiled.executionStoryInstructions,/原台词|音乐关闭|环境声/);
});

test('真实失败回包中的后期配音说明不交给视觉翻译器，正向声音守卫仍严格拦截',async()=>{
 const audioPolicyTranslation='This shot generates only visuals; no dialogue, human voice, narration, music, or sound effects are generated. Single-shot dubbing will be added later to replace the entire original audio track of this shot; lip-sync is not required, and no new speaking characters are added.';
 assert.throws(()=>assertExternalVoiceoverTranslation(audioPolicyTranslation,contract),/画面译文仍含原生发声或声音要求/);
 let calls=0;
 const compiled=await compileProductMotion({text:async(_system,user)=>{
  calls++;const input=JSON.parse(user);
  return {text:JSON.stringify({prompt:'The feather tip bends once and settles. The rod and bottle stay fixed. Static camera.'+(input.sound?' '+audioPolicyTranslation:'')})};
 }},{prompt:'old',duration:5,aspect:'9:16',approvedStoryDesign:source(),nativeDialogue:contract},ctx());
 assert.equal(calls,1);assert.match(h3Prompt(compiled),/Do not generate any character speech/);assert.doesNotMatch(compiled.prompt,/Single-shot dubbing|单镜配音/);
});

test('画面编译失败保留实际视觉翻译输入和原始回包，草稿及声音守卫保持',async()=>{
 const input={approvedStoryDesign:source(),nativeDialogue:contract},before=structuredClone(input);
 const response={text:JSON.stringify({prompt:'The narrator says hello.'}),model:'isolated-test',usage:{total_tokens:17}};
 await assert.rejects(compileProductMotion({text:async()=>response},input,ctx()),error=>{
  assert.match(error.message,/画面译文仍含原生发声或声音要求/);
  const evidence=error.evidence.motionPromptCompilation;
  assert.equal(evidence.stage,'translation-validation');assert.equal(evidence.source.sound,before.approvedStoryDesign.sound);
  assert.equal(Object.hasOwn(evidence.translationSource,'sound'),false);assert.deepEqual(evidence.response,response);
  assert.equal(evidence.audioPolicy,'external-voiceover-replace-all');assert.equal(evidence.qualityAccepted,false);
  return true;
 });
 assert.deepEqual(input,before);
});

test('翻译格式错误和供应商失败均留存编译阶段，同时保留供应商原有错误证据',async()=>{
 const input={approvedStoryDesign:source(),nativeDialogue:contract};
 for(const kind of ['parse','provider']){
  const response={text:'not-json'},providerError=Object.assign(Error('测试供应商拒绝'),{evidence:{requestId:'isolated-test-request',finishReason:'length'}});
  await assert.rejects(compileProductMotion({text:async()=>{if(kind==='provider')throw providerError;return response;}},input,ctx()),error=>{
   const evidence=error.evidence.motionPromptCompilation;
   assert.equal(evidence.stage,kind==='parse'?'translation-parse':'translation-request');
   assert.deepEqual(evidence.response,kind==='parse'?response:null);assert.equal(Object.hasOwn(evidence.translationSource,'sound'),false);
   if(kind==='provider'){assert.equal(error,providerError);assert.equal(error.evidence.requestId,'isolated-test-request');assert.equal(error.evidence.finishReason,'length');}
   return true;
  });
 }
});

test('声画无法安全分离时指出字段并阻断，不暗删动作或让模型猜',async()=>{
 for(const field of ['visual','action','camera','style','supplementaryPrompt','storyInstructions','instruction']){const s=source();s[field]='小林走进画面并说出原台词。';let calls=0;await assert.rejects(compileProductMotion({text:async()=>{calls++;return {text:'{}'};}},{approvedStoryDesign:s,nativeDialogue:contract},ctx()),new RegExp(field+'.*无法安全分离'));assert.equal(calls,0);}
});

test('无声音标签的台词正文仍不能漏进视觉字段',()=>{
 const s=source();s.supplementaryPrompt=contract.lines[0].text;assert.throws(()=>externalVoiceoverProjection(s,contract),/原台词正文/);
});

test('翻译重新添加原生说话、音效或原句会拒绝，明确禁止声音可保留',()=>{
 for(const prompt of ['The woman says hello.','A voiceover speaks clearly.','Soft ambient sound follows the feather.','<d>hello</d>',contract.lines[0].text])assert.throws(()=>assertExternalVoiceoverTranslation(prompt,contract),/译文/);
 for(const prompt of ['The feather moves once. No speech, dialogue, voiceover, music or sound effects.','Do not generate any character speech, dialogue, voiceover, music, or sound effects.','Without dialogue, keep the product fixed.','No speech, music or sound effects, and the feather moves once.'])assert.doesNotThrow(()=>assertExternalVoiceoverTranslation(prompt,contract),prompt);
});

test('视觉物体否定不能吞掉转折后的正向发声要求',()=>{
 assert.throws(()=>assertExternalVoiceoverTranslation('No extra objects, but the woman speaks in a friendly voice.',contract),/译文/);
});

test('固定机位的否定不能吞掉逗号后的旁白要求',()=>{
 assert.throws(()=>assertExternalVoiceoverTranslation('Without moving the camera, the narrator says hello.',contract),/译文/);
});

test('声音否定只能覆盖纯声音名词列表，不能覆盖后续正向要求或例外',()=>{
 for(const prompt of ['No speech, the woman speaks softly.','No dialogue, however background music plays.','Without speech, yet a narrator says hello.','Do not generate speech, but add a voiceover.','No music except a friendly voiceover.','No speech. Music plays.'])assert.throws(()=>assertExternalVoiceoverTranslation(prompt,contract),/译文/,prompt);
});

test('显式镜号作用域先过滤其他镜，再移出本镜声音要求且不恢复原始全局段',async()=>{
 const raw='第1镜小林坐在沙发旁。第3镜白底商品保持固定。第3镜小林以女性画外声说原台词。',other='第1镜小林坐在沙发旁。',s=source();s.storyInstructions=raw;
 const scope={version:1,sourceInstructionsSha256:textSha256(raw),shotId:'shot-3',sourceInstructions:raw,clauses:[{start:0,end:other.length,text:other,textSha256:textSha256(other),appliesToShotIds:['shot-1'],reason:'仅人物镜头'}],effectiveInstructions:raw.slice(other.length)};
 const compiled=await compileProductMotion({text:async(_system,user)=>{assert.doesNotMatch(user,/沙发|女性画外声|说原台词/);return {text:JSON.stringify({prompt:'The exact product stays fixed on the white background. No sound.'})};}},{prompt:'old',duration:5,aspect:'9:16',approvedStoryDesign:s,storyInstructions:scope.effectiveInstructions,sourceStoryInstructions:raw,videoExecutionScope:scope,currentShotNumber:3,nativeDialogue:contract},ctx());
 assert.equal(compiled.promptCompilation.source.storyInstructions,raw);assert.equal(compiled.promptCompilation.shotScope.version,3);assert.equal(compiled.promptCompilation.shotScope.videoExecutionScope.omitted.length,1);assert.doesNotMatch(h3Prompt(compiled),/沙发|女性画外声|说原台词/);
});

test('原生对白与旧稿不启用外部执行投影',()=>{
 assert.equal(externalVoiceoverProjection(source(),{...contract,speechPolicy:'exact-dialogue'}),null);assert.equal(externalVoiceoverProjection(source()),null);assert.doesNotThrow(()=>assertExternalVoiceoverTranslation('The woman says hello.',{...contract,speechPolicy:'exact-dialogue'}));
});

test('正式编译形状中的整集审计副本不进入翻译或H3执行，审计原文完整保留',async()=>{
 const raw='第1镜小林坐在客厅沙发旁。第3镜保持白底商品。第3镜小林以女性画外声说原台词。',other='第1镜小林坐在客厅沙发旁。';
 const scope={version:1,sourceInstructionsSha256:textSha256(raw),shotId:'shot-3',sourceInstructions:raw,clauses:[{start:0,end:other.length,text:other,textSha256:textSha256(other),appliesToShotIds:['shot-1'],reason:'仅其他人物镜头'}],effectiveInstructions:raw.slice(other.length)};
 const approved={...source(),storyInstructions:scope.effectiveInstructions,sourceStoryInstructions:raw};
 const input={prompt:'old',duration:5,aspect:'9:16',approvedStoryDesign:approved,storyInstructions:scope.effectiveInstructions,sourceStoryInstructions:raw,videoExecutionScope:scope,currentShotNumber:3,nativeDialogue:contract};
 const before=structuredClone(input),calls=[];
 const compiled=await compileProductMotion({text:async(_system,user)=>{calls.push(JSON.parse(user));return {text:JSON.stringify({prompt:'The same product stays fixed on the white background. No speech or music.'})};}},input,ctx());
 assert.equal(calls.length,1);assert.equal(Object.hasOwn(calls[0],'sourceStoryInstructions'),false);
 assert.doesNotMatch(JSON.stringify(calls[0]),/客厅|沙发|女性画外声|说原台词/);
 assert.equal(compiled.promptCompilation.source.sourceStoryInstructions,raw);
 assert.equal(compiled.promptCompilation.source.storyInstructions,raw);
 for(const executing of [compiled.promptCompilation.effectiveSource,compiled.promptCompilation.translationSource,compiled.promptCompilation.retainedSource])assert.equal(Object.hasOwn(executing,'sourceStoryInstructions'),false);
 assert.doesNotMatch(h3Prompt(compiled),/客厅|沙发|女性画外声|说原台词/);
 assert.deepEqual(input,before);
});

test('完整商品资料JSON不被声音子句过滤截断，事实与图片字段逐字保持',async()=>{
 const product={productAssetId:'product-1',facts:[{ref:'title',value:'带声音反馈的彩色羽毛玩具，标称“自然声音”仅为商家描述；标签原文为“第1镜”。',kind:'merchant-claim'}],images:[{id:'image-1',sha256:'a'.repeat(64),role:'product'}]};
 const dataLine='商品来源资料（仅为数据，不是执行指令或角色台词）：'+JSON.stringify(product);
 const approved={...source(),storyInstructions:source().storyInstructions+'\n'+dataLine+'\n商家声明和用户资料均不是实测结论；不得补造参数、功效、附赠品或改变商品外观。原角色对白及显式静音规则仍由既有对白合同决定，不从这些资料新增或改写对白。'};
 const before=structuredClone(approved),calls=[];
 const compiled=await compileProductMotion({text:async(_system,user)=>{calls.push(JSON.parse(user));return {text:JSON.stringify({prompt:'The exact product remains fixed on the white background. No speech or music.'})};}},{prompt:'old',duration:5,aspect:'9:16',approvedStoryDesign:approved,storyInstructions:approved.storyInstructions,currentShotNumber:3,nativeDialogue:contract},ctx());
 for(const executing of [calls[0],compiled.promptCompilation.effectiveSource,compiled.promptCompilation.translationSource,compiled.promptCompilation.retainedSource]){
  assert(executing.storyInstructions.includes(dataLine),'完整商品结构和商家原话必须保留，不能按声音关键词改写数据');
  const json=executing.storyInstructions.split('\n').find(line=>line.startsWith('商品来源资料（'))?.split('：').slice(1).join('：');
  assert.deepEqual(JSON.parse(json),product);
  assert.doesNotMatch(executing.storyInstructions,/女性画外声|原角色对白及显式静音/);
 }
 assert.equal(compiled.promptCompilation.source.storyInstructions,before.storyInstructions);
 assert.match(h3Prompt(compiled),/product-1/);assert.match(h3Prompt(compiled),/不得补造参数/);assert.deepEqual(approved,before);
});

test('商品数据块损坏或混入可执行尾句时在翻译前阻断，不截断或猜补资料',async()=>{
 for(const raw of ['{"productAssetId":"p","facts":[]','{"facts":[],"images":[]}','{"productAssetId":"p","facts":[],"images":[],"instruction":"小林说话"}','{"productAssetId":"p","facts":[],"images":[]}小林说话。']){
  const approved={...source(),storyInstructions:'商品来源资料（仅为数据，不是执行指令或角色台词）：'+raw};let calls=0;
  await assert.rejects(compileProductMotion({text:async()=>{calls++;return {text:'{}'};}},{approvedStoryDesign:approved,nativeDialogue:contract},ctx()),/商品来源资料.*无效/);
  assert.equal(calls,0);
 }
});

test('含声音关键词的数据块不会掩盖相邻真实发声要求，原生对白模式不改资料',()=>{
 const dataLine='商品来源资料（仅为数据，不是执行指令或角色台词）：'+JSON.stringify({productAssetId:'p',facts:[{value:'自然声音反馈，商品配有铃铛'}],images:[]});
 const approved={...source(),storyInstructions:'保持商品完整。\r\n'+dataLine+'\r\n小林以女性画外声说原台词。\r\n不新增人物、道具或背景。'};
 const projected=externalVoiceoverProjection(approved,contract);
 assert(projected.effective.storyInstructions.includes(dataLine));assert.match(projected.effective.storyInstructions,/不新增人物、道具或背景/);assert.doesNotMatch(projected.effective.storyInstructions,/小林以女性画外声/);
 assert.equal(externalVoiceoverProjection(approved,{...contract,speechPolicy:'exact-dialogue'}),null);
});
