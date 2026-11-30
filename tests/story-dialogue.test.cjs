const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {StoryStudio}=require('../server/story-studio.cjs');
const {Runtime}=require('../server/runtime.cjs');
const {createStory}=require('../server/story-contract.cjs');
const {h3Prompt,referenceVideoPrompt,StoryGenerator}=require('../server/story-generator.cjs');
const {dialogueRows,explicitlySilent,nativeShotDialogue,dialoguePrompt}=require('../server/story-dialogue.cjs');

const dialogueText='场景一：早晨，玄关。\n小林：钥匙又找不到了，上班要迟到了。\n阿杰：先别急，钥匙在右边那一格。';
const expectedLines=[{speaker:'小林',text:'钥匙又找不到了，上班要迟到了。'},{speaker:'阿杰',text:'先别急，钥匙在右边那一格。'}];

async function fixture(t,{text=dialogueText,protocol='comfy-h3',narrationMode='none',instructions=''}={}){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'story-dialogue-contract-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const draft={id:'draft',title:'隔离双角色剧情',confirmed:true,finalText:text,voice:{},video:{mode:'story',routing:{policy:'manual',kind:'drama'}},edit:{captions:[]},cover:{},publish:{},artifacts:{}};
 const assets=new Map(),calls=[],responses=[];let sequence=0;
 const store={data:{runs:[],settings:{provider:{storyVideoProtocol:protocol}}},draft(id){assert.equal(id,'draft');return draft;},save(){},asset(id){const value=assets.get(id);if(!value)throw Error('隔离素材不存在');return value;}};
 const providers={text:async(system,user,_ctx,options)=>{calls.push({kind:'text',system,user,options});const next=responses.shift();assert(next,'隔离provider响应未配置');return {text:typeof next==='string'?next:JSON.stringify(next),requestId:'isolated-dialogue'};}};
 const generator={config:()=>store.data.settings.provider};
 for(const kind of ['image','video','compose'])generator[kind]=async input=>{calls.push({kind,input:structuredClone(input)});const id=kind+'-'+(++sequence),file=path.join(root,id+(kind==='image'?'.png':'.mp4'));fs.writeFileSync(file,'隔离合同文件：'+id);const material={id,path:file,type:kind==='image'?'image':'video',duration:input.duration||10};assets.set(id,material);return material;};
 const studio=new StoryStudio({store,providers,runtime:new Runtime(store),media:{},generator});
 const initial=createStory(draft);initial.episodeDuration=10;initial.narrationMode=narrationMode;initial.instructions=instructions;
 await studio.save({id:'draft',story:initial,revision:0});await studio.splitEpisodes({id:'draft'});
 const episodeId=draft.story.episodes[0].id;
 responses.push({shots:[{endUnit:require('../server/story-text-ranges.cjs').sourceUnits(text).length,visual:'玄关内小林与阿杰面对面',action:'小林翻找口袋，阿杰指向格子',camera:'固定中景',sound:'自然室内环境声',imagePrompt:'同一玄关两位成年室友',videoPrompt:'小林翻找口袋，阿杰指向右侧格子'}]});
 await studio.splitShots({id:'draft',episodeId});
 const target={id:'draft',episodeId,shotId:draft.story.episodes[0].shots[0].id};
 const image=await studio.generateImage(target);await studio.selectImage({...target,imageId:image.material.id});
 return {root,draft,store,studio,generator,providers,responses,calls,assets,target,shot:()=>draft.story.episodes[0].shots[0]};
}

// 下方只使用隔离Store、真实StoryStudio/Runtime与provider桩；不提交模型或GPU任务。
function contract(text=dialogueText,overrides={}){
 const story={sourceText:text,narrationMode:'none',instructions:'',...overrides.story};
  return nativeShotDialogue({draft:{video:{productionInstruction:'采用双角色剧情，无旁白。'},...overrides.draft},story,episode:{text},shot:{text,sound:'室内环境声',videoPrompt:'两位室友交流',...overrides.shot},instruction:overrides.instruction||'',previousShots:overrides.previousShots||[]});
}
function lines(value){return value.lines.map(({speaker,text})=>({speaker,text}));}

test('角色对白逐字保留中文标点与来源位置，场景和旁白标签不朗读',()=>{
 const text='场景一：玄关\r\n  小林（着急）：  钥匙呢？别急！  \r\n阿杰: 在右边。\r\n旁白：清晨。\r\n价格：29元';
 const before=text,rows=dialogueRows(text);
 assert.deepEqual(rows.map(({speaker,text})=>({speaker,text})),[{speaker:'小林',text:'钥匙呢？别急！'},{speaker:'阿杰',text:'在右边。'}]);
 for(const row of rows)assert.equal(text.slice(row.sourceStart,row.sourceEnd),row.text);
 assert.equal(text,before);
 const value=contract();assert.deepEqual(lines(value),expectedLines);assert.equal(value.strategy,'native-h3');assert.equal(value.qualityAccepted,false);assert.equal(value.voiceIdentity,'model-native-unverified');
 assert.match(value.sourceSha256,/^[a-f0-9]{64}$/);assert.match(value.storySourceSha256,/^[a-f0-9]{64}$/);
});

test('参数表、无角色普通正文、整段旁白和商品介绍不创建原生角色对白',()=>{
 for(const text of ['品牌：测试\n价格：29元\n材质：PP\n规格：小号','这款收纳盒可以整理常用的小件。','小林走进玄关，阿杰指向收纳盒。'])assert.equal(contract(text),null);
 assert.equal(contract(dialogueText,{story:{narrationMode:'upstream'}}),null);
 assert.equal(contract(dialogueText,{story:{productIntroduction:{version:1,productHash:'existing-product'}}}),null);
 assert.equal(contract(dialogueText,{draft:{video:{productionInstruction:'不要剧情，采用商品演示。'}}}),null);
});

test('无旁白和普通环境声不等于角色静音，明确无对白才禁止朗读',()=>{
 for(const text of ['无旁白','不要旁白，只保留角色交流','环境声为清晨鸟鸣与衣物摩擦','不要静音，保留角色对白','不需要无声视频'])assert.equal(explicitlySilent(text),false,text);
 const original=contract();assert.equal(original.speechPolicy,'exact-dialogue');assert.deepEqual(lines(original),expectedLines);
 for(const text of ['静音','不要任何声音','禁止角色对白','只保留环境声','仅含自然生活音','no dialogue','sound effects only']){
  assert.equal(explicitlySilent(text),true,text);const value=contract(dialogueText,{instruction:text});assert.equal(value.speechPolicy,'silent');assert.deepEqual(value.lines,[]);assert(!dialoguePrompt(value).includes(expectedLines[0].text));
 }
});

test('限制新增对白的中英文短语保留原台词顺序和说话人，不等于整体禁言',()=>{
 const requirements=[
  '保留原台词，不添加额外对白。','保留原台词，不新增对白。','禁止新增任何角色对白。',
  '不再增加新的对白。','不要额外生成对白。','无额外对白。','不得生成任何新增的对白。',
  '不要补充台词，只按原台词说。','保留原对白，不产生其他人声。',
  'Keep the original dialogue. No extra speech.','No additional dialogue.','Without new voices.',
  'Do not add dialogue. Keep the original lines.','Do not introduce extra dialogue.',
  "Don't generate additional speech.",'Never produce any new voices.',
  'Do not add new character dialogue.','No other spoken dialogue.'
 ];
 for(const instruction of requirements){
  assert.equal(explicitlySilent(instruction),false,instruction);
  const value=contract(dialogueText,{instruction});
  assert.equal(value.speechPolicy,'exact-dialogue',instruction);assert.deepEqual(lines(value),expectedLines,instruction);
  assert.deepEqual(value.speakers,['小林','阿杰']);
  const prompt=dialoguePrompt(value);assert(prompt.indexOf(expectedLines[0].text)<prompt.indexOf(expectedLines[1].text));
 }
});

test('禁止旁白与voiceover不关闭角色对白，不因voice前缀匹配静音',()=>{
 for(const instruction of ['不要额外旁白。','不新增旁白。','无旁白但保留角色对白。','No voiceover.','No voice-over.','Without any voice overs.','No narration.','Do not add voiceover.']){
  assert.equal(explicitlySilent(instruction),false,instruction);
  const value=contract(dialogueText,{instruction});assert.equal(value.speechPolicy,'exact-dialogue');assert.deepEqual(lines(value),expectedLines);
 }
});

test('全面禁言与完全静音的中英文要求仍禁止原角色发声',()=>{
 for(const instruction of ['无对白','全片静音','不要任何对白','无人说话','无人发声','没有人说话','没有对白','不添加对白','禁止任何角色对白','不生成语音','No dialogue.','No human voices.','Without any spoken dialogue.','Do not generate speech.',"Don't add any dialogue.",'Nobody speaks.','No one should speak.','Silent video.','Mute all voices.']){
  assert.equal(explicitlySilent(instruction),true,instruction);
  const value=contract(dialogueText,{instruction});assert.equal(value.speechPolicy,'silent',instruction);assert.deepEqual(value.lines,[]);
  for(const row of expectedLines)assert(!dialoguePrompt(value).includes(row.text));
 }
});

test('限制新增和保留原对白不能覆盖同段或其他字段中的明确禁言',()=>{
 for(const instruction of ['保留原台词，不添加额外对白。全片静音。','不新增对白，但不要任何对白。','不要额外旁白，无人说话。','No extra dialogue. No speech.','No voiceover. Nobody speaks.','Do not add dialogue; sound effects only.','不要静音，只保留环境声。']){
  assert.equal(explicitlySilent(instruction),true,instruction);
  assert.equal(contract(dialogueText,{instruction}).speechPolicy,'silent',instruction);
 }
 for(const overrides of [
  {draft:{video:{productionInstruction:'双角色剧情，全片静音。'}}},
  {story:{instructions:'不要任何对白。'}},
  {shot:{sound:'无人说话，只有脚步声。'}},
  {shot:{videoPrompt:'Silent video.'}}
 ]){
  const value=contract(dialogueText,{...overrides,instruction:'保留原台词，不添加额外对白。'});
  assert.equal(value.speechPolicy,'silent');assert.deepEqual(value.lines,[]);
 }
});

test('否定静音与禁旁白继续保留原对白，后续独立禁言仍优先',()=>{
 for(const instruction of ['不要全片静音，保留原对白。','不是无声视频，无旁白。','禁止无对白，保留角色交流。','Do not make it silent. No voiceover.',"Don't mute the original dialogue.",'Not a silent video. No additional dialogue.']){
  assert.equal(explicitlySilent(instruction),false,instruction);assert.deepEqual(lines(contract(dialogueText,{instruction})),expectedLines);
 }
 assert.equal(explicitlySilent('不要全片静音，但不要任何对白，只保留环境声。'),true);
});

test('真实generateVideo的新增限制不删除冻结台词，两种H3提示保持原文与角色',async t=>{
 const f=await fixture(t);f.responses.push({prompt:'Two adult roommates talk in the hallway.'});
 const instruction='保留原台词，不添加额外对白、不新增旁白。';
 await f.studio.generateVideo({...f.target,instruction});
 const run=f.store.data.runs.find(row=>row.type==='story-video'),input=f.calls.find(row=>row.kind==='video').input;
 assert.equal(input.nativeDialogue.speechPolicy,'exact-dialogue');assert.deepEqual(lines(input.nativeDialogue),expectedLines);
 assert.deepEqual(input.nativeDialogue,run.parameters.input.nativeDialogue);
 for(const prompt of [h3Prompt(input),referenceVideoPrompt(input,[{kind:'character',name:'小林'},{kind:'character',name:'阿杰'}])]){
  assert.match(prompt,/Original character "小林" \(S1\) says/);assert.match(prompt,/Original character "阿杰" \(S2\) says/);
  for(const row of expectedLines)assert(prompt.includes(row.text));
 }
 assert.equal(f.draft.finalText,dialogueText);assert.equal(f.shot().text,dialogueText);assert.equal(input.nativeDialogue.voiceIdentity,'model-native-unverified');
});

test('仅静音音乐环境音或音效保留原对白，完整音轨目标兼容前后置语序',()=>{
 for(const instruction of [
  '保留原角色对白，背景音乐静音。','BGM静音。','配乐保持静音。','背景配乐设为静音。',
  '环境音静音。','环境声：静音。','环境声音调为静音。','音效静音。','背景音效静音。','SFX静音。',
  '环境音轨全程静音。','背景音乐全片静音。','BGM轨道完全静音。','音效轨设为静音。',
  '仅将背景音乐静音。','只让音效静音。','静音BGM。','只静音环境声。',
  '保留原角色对白并将背景音乐静音。','背景音乐静音并保留原角色对白。'
 ]){
  assert.equal(explicitlySilent(instruction),false,instruction);
  const value=contract(dialogueText,{instruction});assert.equal(value.speechPolicy,'exact-dialogue',instruction);
  assert.deepEqual(lines(value),expectedLines);assert.deepEqual(value.speakers,['小林','阿杰']);
 }
});

test('仅由非人声音轨组成的静音目标列表不删除台词',()=>{
 for(const instruction of ['背景音乐和音效全部静音。','静音配乐与环境音。','所有音效及配乐设为静音。','BGM、环境声与SFX都静音。','只静音背景音乐/音效。','背景音乐 and 音效静音。']){
  assert.equal(explicitlySilent(instruction),false,instruction);
  assert.deepEqual(lines(contract(dialogueText,{instruction})),expectedLines,instruction);
 }
});

test('联合目标含所有人声或对白时不能局部清除静音，前后目标顺序均保留禁言',()=>{
 for(const instruction of [
  '配乐和所有人声静音。','所有人声和配乐静音。','静音配乐和所有人声。','静音所有人声和配乐。',
  'BGM、角色对白和音效全部静音。','人声与背景音乐静音。','音效与全部对白静音。',
  '配乐静音并且所有人声静音。','背景音乐静音后全片静音。',
  '保留原对白，但配乐和所有人声静音。'
 ]){
  assert.equal(explicitlySilent(instruction),true,instruction);
  const value=contract(dialogueText,{instruction});assert.equal(value.speechPolicy,'silent',instruction);assert.deepEqual(value.lines,[]);
  for(const row of expectedLines)assert(!dialoguePrompt(value).includes(row.text));
 }
});

test('局部音轨静音不覆盖同段或跨字段的全面禁言，字段换行保持作用域',()=>{
 for(const instruction of ['背景音乐静音，全片静音。','环境声静音；无对白。','音效静音。无人声。','全片静音，BGM静音。','配乐静音\n禁止角色对白。','BGM静音。No speech.','只保留环境声，音效静音。']){
  assert.equal(explicitlySilent(instruction),true,instruction);assert.equal(contract(dialogueText,{instruction}).speechPolicy,'silent');
 }
 for(const overrides of [
  {draft:{video:{productionInstruction:'双角色剧情，全片静音。'}}},
  {story:{instructions:'无人声。'}},
  {shot:{sound:'无对白。'}},
  {shot:{videoPrompt:'不要任何对白。'}}
 ])assert.equal(contract(dialogueText,{...overrides,instruction:'保留原角色对白，背景音乐静音。'}).speechPolicy,'silent');
 const value=contract(dialogueText,{story:{instructions:'背景音乐静音。'},shot:{sound:'音效静音。',videoPrompt:'保留原角色对白。'},instruction:'环境声静音。'});
 assert.equal(value.speechPolicy,'exact-dialogue');assert.deepEqual(lines(value),expectedLines);
});

test('真实generateVideo保留局部音乐静音要求与原对白，两种H3提示不丢原话',async t=>{
 const f=await fixture(t);f.responses.push({prompt:'Two adult roommates speak in the hallway without background music.'});
 const instruction='保留原角色对白，背景音乐静音。';await f.studio.generateVideo({...f.target,instruction});
 const input=f.calls.find(row=>row.kind==='video').input,run=f.store.data.runs.find(row=>row.type==='story-video');
 assert.equal(input.instruction,instruction);assert.equal(input.nativeDialogue.speechPolicy,'exact-dialogue');
 assert.deepEqual(lines(input.nativeDialogue),expectedLines);assert.deepEqual(run.parameters.input.nativeDialogue,input.nativeDialogue);
 for(const prompt of [h3Prompt(input),referenceVideoPrompt(input,[{kind:'character',name:'小林'},{kind:'character',name:'阿杰'}])]){
  assert(prompt.includes(instruction));for(const row of expectedLines)assert(prompt.includes(row.text));
  assert.match(prompt,/Original character "小林" \(S1\) says/);assert.match(prompt,/Original character "阿杰" \(S2\) says/);
 }
 assert.equal(f.draft.finalText,dialogueText);assert.equal(f.shot().text,dialogueText);assert.equal(input.nativeDialogue.voiceIdentity,'model-native-unverified');
});

test('并且连接的配乐静音与保留原对白兼容前后语序',()=>{
 for(const instruction of ['配乐静音并且保留原角色对白。','保留原角色对白并且配乐静音。']){
  assert.equal(explicitlySilent(instruction),false,instruction);
  const value=contract(dialogueText,{instruction});assert.equal(value.speechPolicy,'exact-dialogue',instruction);
  assert.deepEqual(lines(value),expectedLines);assert.deepEqual(value.speakers,['小林','阿杰']);
 }
});

test('并且连接包含人声禁言或全片静音时不吞掉禁言要求',()=>{
 for(const instruction of [
  '配乐静音并且所有人声静音。','所有人声静音并且配乐静音。',
  '配乐静音并且保留原角色对白并且所有人声静音。',
  '所有人声静音并且保留原角色对白并且配乐静音。',
  '全片静音。配乐静音并且保留原角色对白。',
  '保留原角色对白并且配乐静音。全片静音。'
 ]){
  assert.equal(explicitlySilent(instruction),true,instruction);
  const value=contract(dialogueText,{instruction});assert.equal(value.speechPolicy,'silent',instruction);assert.deepEqual(value.lines,[]);
  for(const row of expectedLines)assert(!dialoguePrompt(value).includes(row.text));
 }
});

test('并且保留对白不能覆盖前后任一声音指令字段的全片静音',()=>{
 const fields=[['draft','video','productionInstruction'],['draft','creativePreset','instruction'],['story','instructions'],['shot','sound'],['shot','videoPrompt'],['instruction']];
 const assign=(value,keys,text)=>{for(const key of keys.slice(0,-1))value=value[key]??={};value[keys.at(-1)]=text;};
 for(const keep of ['配乐静音并且保留原角色对白。','保留原角色对白并且配乐静音。']){
  for(const keepField of fields)for(const muteField of fields){
   if(keepField===muteField)continue;
   const overrides={};assign(overrides,keepField,keep);assign(overrides,muteField,'全片静音。');
   const value=contract(dialogueText,overrides),label=keepField.join('.')+' / '+muteField.join('.');
   assert.equal(value.speechPolicy,'silent',label);assert.deepEqual(value.lines,[],label);
  }
 }
});

test('无法定位的镜头角色与行内混合角色标签在视频提交前拒绝',()=>{
 assert.throws(()=>contract(dialogueText,{shot:{text:'陌生人：这里有钥匙。'}}),/角色标签/);
 assert.throws(()=>contract(dialogueText,{shot:{text:'小林：钥匙呢？阿杰：就在右边。'}}),/行内角色标签/);
});

test('镜头不能给已有角色新增原稿不存在的台词或把原话交给另一角色',()=>{
 assert.deepEqual(lines(contract(dialogueText,{shot:{text:'阿杰：先别急，钥匙在右边那一格。'}})),[expectedLines[1]]);
 const repeated=dialogueText+'\n小林：钥匙又找不到了，上班要迟到了。';
 assert.deepEqual(lines(contract(repeated,{shot:{text:'小林：钥匙又找不到了，上班要迟到了。\n小林：钥匙又找不到了，上班要迟到了。'}})),[expectedLines[0],expectedLines[0]]);
 assert.throws(()=>contract(dialogueText,{shot:{text:'小林：这款商品百分百有效。'}}),/原稿|剧本|台词|对白/);
 assert.throws(()=>contract(dialogueText,{shot:{text:'小林：先别急，钥匙在右边那一格。\n阿杰：钥匙又找不到了，上班要迟到了。'}}),/原稿|剧本|台词|对白/);
 assert.throws(()=>contract(dialogueText,{shot:{text:'阿杰：先别急，钥匙在右边那一格。\n小林：钥匙又找不到了，上班要迟到了。'}}),/原稿|剧本|台词|对白/);
 assert.throws(()=>contract(dialogueText,{shot:{text:'小林：钥匙又找不到了，上班要迟到了。\n小林：钥匙又找不到了，上班要迟到了。'}}),/原稿|剧本|台词|对白/);
});

test('跨镜对白按当前分集顺序消费，重复前序台词会被拒绝',()=>{
 const first=expectedLines[0],second=expectedLines[1];
 assert.deepEqual(lines(contract(dialogueText,{shot:{text:second.speaker+'：'+second.text},previousShots:[{text:first.speaker+'：'+first.text}]})),[second]);
 assert.throws(()=>contract(dialogueText,{shot:{text:first.speaker+'：'+first.text},previousShots:[{text:first.speaker+'：'+first.text}]}),/原稿|剧本|台词|对白/);
});

test('H3首帧和多资产提示保留原角色原话并禁止翻译扩写，不称固定C音色',()=>{
 const nativeDialogue=contract(),input={prompt:'两位室友在玄关交谈，环境声自然。',aspect:'9:16',duration:10,nativeDialogue};
 const before=structuredClone(input);
 for(const prompt of [h3Prompt(input),referenceVideoPrompt(input,[{kind:'character',name:'小林'},{kind:'character',name:'阿杰'}])]){
  for(const row of expectedLines){assert(prompt.includes(row.speaker));assert(prompt.includes(row.text));}
  assert.match(prompt,/Do not translate, paraphrase, omit or add speech/);assert.match(prompt,/not an external cloned or fixed voice/);assert(!prompt.includes('C音色已绑定'));
 }
 assert.deepEqual(input,before);
});

test('显式静音的两种H3提示不发送冻结原话且保留静音优先级',()=>{
 const nativeDialogue=contract(dialogueText,{instruction:'不要任何声音'}),input={prompt:'两位室友位于玄关。',aspect:'9:16',duration:10,nativeDialogue};
 for(const prompt of [h3Prompt(input),referenceVideoPrompt(input,[{kind:'character',name:'小林'}])]){
  assert.match(prompt,/Explicit silence \/ no spoken dialogue takes precedence/);for(const row of expectedLines)assert(!prompt.includes(row.text));
 }
});

test('真实generateVideo在Runtime冻结原对白，翻译漏掉台词也完整送达H3编译',async t=>{
 const f=await fixture(t);f.responses.push({prompt:'Two adult roommates exchange looks in the hallway.'});
 const before=structuredClone(f.draft),result=await f.studio.generateVideo(f.target);
 const run=f.store.data.runs.find(row=>row.type==='story-video'),input=f.calls.find(row=>row.kind==='video').input;
 assert.equal(run.status,'succeeded');assert.equal(result.stale,false);assert.deepEqual(lines(run.parameters.input.nativeDialogue),expectedLines);assert.deepEqual(input.nativeDialogue,run.parameters.input.nativeDialogue);
 assert.equal(input.nativeDialogue.qualityAccepted,false);assert.equal(input.nativeDialogue.voiceIdentity,'model-native-unverified');
 for(const row of expectedLines){assert(h3Prompt(input).includes(row.text));assert(referenceVideoPrompt(input,[{kind:'character',name:'小林'}]).includes(row.text));}
 assert.equal(f.shot().text,before.story.episodes[0].shots[0].text);assert.equal(f.draft.finalText,before.finalText);assert.equal(run.snapshot.story.episodes[0].shots[0].text,before.story.episodes[0].shots[0].text);
});

test('真实generateVideo遵守局部显式静音，不把正文台词作为语音提交',async t=>{
 const f=await fixture(t);f.responses.push({prompt:'Two roommates stand quietly in the hallway.'});
 await f.studio.generateVideo({...f.target,instruction:'只保留环境声，禁止角色对白。'});
 const input=f.calls.find(row=>row.kind==='video').input,run=f.store.data.runs.find(row=>row.type==='story-video');
 assert.equal(input.nativeDialogue.speechPolicy,'silent');assert.deepEqual(input.nativeDialogue.lines,[]);assert.deepEqual(run.parameters.input.nativeDialogue,input.nativeDialogue);
 for(const row of expectedLines)assert(!h3Prompt(input).includes(row.text));
});

test('对白生成期间改变镜头原话只保留过期候选，冻结请求不被新文本改写',async t=>{
 const f=await fixture(t),generate=f.generator.video;f.responses.push({prompt:'Two roommates talk in the hallway.'});
 f.generator.video=async input=>{const material=await generate(input);const next=structuredClone(f.draft.story);next.episodes[0].shots[0].text=next.episodes[0].shots[0].text.replace('钥匙又找不到了','钥匙终于找到了');await f.studio.save({id:'draft',story:next,revision:next.revision});return material;};
 const result=await f.studio.generateVideo(f.target),run=f.store.data.runs.find(row=>row.type==='story-video');
 assert.equal(result.stale,true);assert.equal(result.candidate.status,'stale');assert.equal(f.shot().selectedVideoId,'');assert.deepEqual(lines(run.parameters.input.nativeDialogue),expectedLines);
 await assert.rejects(f.studio.selectVideo({...f.target,videoId:result.material.id}),/过期|原稿|剧本|台词|对白/);
});

test('对白改动使当前视频指纹改变并撤销已选旧候选',async t=>{
 const f=await fixture(t);f.responses.push({prompt:'Two roommates talk in the hallway.'});const generated=await f.studio.generateVideo(f.target);await f.studio.selectVideo({...f.target,videoId:generated.material.id});
 const beforeHash=f.studio.videoHash(f.draft.story,f.shot(),'draft'),next=structuredClone(f.draft.story);next.episodes[0].shots[0].text=next.episodes[0].shots[0].text.replace('钥匙又找不到了','钥匙终于找到了');await f.studio.save({id:'draft',story:next,revision:next.revision});
 assert.notEqual(f.studio.videoHash(f.draft.story,f.shot(),'draft'),beforeHash);assert.equal(f.shot().selectedVideoId,'');assert.equal(f.shot().videos.find(row=>row.id===generated.material.id).status,'stale');
 await assert.rejects(f.studio.selectVideo({...f.target,videoId:generated.material.id}),/过期|原稿|剧本|台词|对白/);
});

test('对白翻译期间角色原话变化时拒绝提交视频，不以旧冻结输入继续生成',async t=>{
 const f=await fixture(t);f.providers.text=async()=>{const next=structuredClone(f.draft.story);next.episodes[0].shots[0].text=next.episodes[0].shots[0].text.replace('钥匙又找不到了','钥匙终于找到了');await f.studio.save({id:'draft',story:next,revision:next.revision});return {text:JSON.stringify({prompt:'Two roommates exchange looks.'})};};
 await assert.rejects(f.studio.generateVideo(f.target),/翻译期间|已变化|原稿|剧本|台词|对白/);assert(!f.calls.some(row=>row.kind==='video'));assert.equal(f.shot().selectedVideoId,'');
});

test('剧情对白使用未验证视频协议时在翻译与生成器调用前拒绝',async t=>{
 for(const protocol of ['bridge','comfy-wan22','unknown-video-protocol']){
  const f=await fixture(t,{protocol});const before=f.calls.length;await assert.rejects(f.studio.generateVideo(f.target),/角色对白.*本地H3|视频协议.*对白能力/);
  assert(!f.calls.slice(before).some(row=>['video','text'].includes(row.kind)));assert(!f.store.data.runs.some(row=>row.type==='story-video'));
 }
});

test('生成器本身也在上传前拒绝未支持的原生对白协议，不能靠绕过Studio丢台词',async()=>{
 for(const protocol of ['bridge','comfy-wan22','unknown-video-protocol']){
  const store={data:{settings:{provider:{storyVideoProtocol:protocol}}},asset(){assert.fail('不应读取或上传参考素材');}};
  const generator=new StoryGenerator(store,{},{});generator.comfy.upload=async()=>assert.fail('不应上传');generator.cloudVideo=async()=>assert.fail('不应调用云端');generator.wanVideo=async()=>assert.fail('不应调用无音轨路线');
  await assert.rejects(generator.video({prompt:'玄关交流',aspect:'9:16',duration:10,nativeDialogue:contract()}),/角色对白.*本地H3|视频协议.*对白能力/);
 }
});

test('旧无对白稿保持原有输入结构与生成路线，不自动补造声音合同',async t=>{
 const f=await fixture(t,{text:'商品在桌面上。镜头展示收纳格子。'});f.responses.push({prompt:'A storage box sits on the table.'});await f.studio.generateVideo(f.target);
 const input=f.calls.find(row=>row.kind==='video').input,run=f.store.data.runs.find(row=>row.type==='story-video');
 assert(!Object.hasOwn(input,'nativeDialogue'));assert(!Object.hasOwn(run.parameters.input,'nativeDialogue'));assert(!Object.hasOwn(f.draft.story,'nativeDialogue'));
});

test('产物登记保存实际原生对白快照且不把旧产物补签为已绑定音色',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'story-dialogue-register-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));const file=path.join(root,'output.mp4');fs.writeFileSync(file,'隔离登记输入');
 const stored=[],store={data:{settings:{provider:{storyVideoProtocol:'comfy-h3'}}},save(){},addAsset(_file,metadata){const value={id:'registered-'+stored.length,...metadata};stored.push(value);return value;}};
 const generator=new StoryGenerator(store,{},{});generator.verify=async()=>({duration:10,width:576,height:1024});
 const nativeDialogue=contract(),input={prompt:'玄关角色交流',aspect:'9:16',duration:10,nativeDialogue,inputHash:'frozen-dialogue-hash',revision:1};
 const modern=await generator.register(file,'video',input,{protocol:'comfy-h3'});assert.deepEqual(modern.storyGeneration.nativeDialogue,nativeDialogue);assert.equal(modern.storyGeneration.qualityAccepted,false);assert.equal(modern.storyGeneration.nativeDialogue.voiceIdentity,'model-native-unverified');
 const legacy=await generator.register(file,'video',{prompt:'旧普通镜头',aspect:'9:16',duration:10},{});assert(!Object.hasOwn(legacy.storyGeneration,'nativeDialogue'));assert.equal(legacy.storyGeneration.qualityAccepted,false);
});
