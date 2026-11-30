const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {StoryStudio}=require('../server/story-studio.cjs');
const {StoryGenerator,referenceVideoGraph,PROMPT_COMPILER_VERSION}=require('../server/story-generator.cjs');
const {createStory,validateStory,hash,assetInput,shotInput,videoInput,commerceVideoPromptScope}=require('../server/story-contract.cjs');
const commerce=require('../server/story-commerce.cjs');
const fileHash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const lines=['小林：你怎么把逗猫棒，摆成花了？','阿杰：啊？我还以为，是你买的新摆件。','小林：这是猫玩具，长杆连着彩色羽毛。','阿杰：怪不得，我刚还想给它浇点水。','小林：想挑这种玩具，款式和尺寸先看清。','阿杰：行，我先去商品页看看，别再认成花了。'];

// 只有隔离内存数据和临时文件；翻译、生成、恢复都是明确的返回桩，不代表真实模型或作品质量。
function fixture(t,{instructions=''}={}){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'video-commerce-scope-'));
 t.after(()=>{const resolved=path.resolve(root);assert.equal(path.dirname(resolved),path.resolve(os.tmpdir()));assert(path.basename(resolved).startsWith('video-commerce-scope-'));fs.rmSync(resolved,{recursive:true,force:true});});
 const assets=[],makeMaterial=(id,type='image')=>{const file=path.join(root,id+(type==='image'?'.png':'.mp4'));fs.writeFileSync(file,type==='image'?Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aaksAAAAASUVORK5CYII=','base64'):Buffer.from('明确的测试视频返回桩：'+id));const material={id,type,path:file,duration:type==='video'?5:undefined};assets.push(material);return material;};
 const sourceImage=makeMaterial('source-image'),characterImage=makeMaterial('character-image'),sceneImage=makeMaterial('scene-image'),otherCharacterImage=makeMaterial('other-character-image');
 const draft={id:'scope-draft',confirmed:true,finalText:lines.join('\n'),sourceText:lines.join('\n'),voice:{},video:{mode:'story',routing:{policy:'manual',kind:'drama'},productionInstruction:'双角色生活剧情，保留角色对白，无额外旁白。'},edit:{captions:[]},cover:{},publish:{},artifacts:{},product:{title:'商品源标题-TEST-MERCHANT',description:'仅商家来源资料，不作实测结论',brand:'',sku:'A1',price:0,currency:'CNY',specifications:[],url:'https://example.invalid/product',sourceRunId:'collect-original',assetIds:[sourceImage.id],selectedIndices:[],imageRoles:{[sourceImage.id]:'product'}}};
 const story=createStory(draft);story.revision=1;story.style='自然写实，柔和室内自然侧光。';story.instructions='保持人物身份与客厅环境；无新增功效、参数或附赠承诺。音乐关闭，保留角色对白与轻微环境声。'+instructions;story.episodeDuration=30;
 const product={id:'source-product',kind:'prop',name:'核对商品道具',description:'单根浅蓝长杆连接彩色羽毛，瓶仅布景',prompt:'白底单根长杆与原瓶',selectedImageId:sourceImage.id,images:[]};
 const character={id:'character',kind:'character',name:'小林',description:'虚构成年女性，深棕齐肩短发，米白衣领',prompt:'同一正面头颈身份，自然皮肤',selectedImageId:characterImage.id,images:[]};
 const scene={id:'scene',kind:'scene',name:'明亮客厅',description:'浅米沙发、小木茶几，柔和自然侧光',prompt:'同一个真实浅色客厅',selectedImageId:sceneImage.id,images:[]};
 const other={id:'other-character',kind:'character',name:'阿杰',description:'虚构成年男性室友',prompt:'同一成年男子身份',selectedImageId:otherCharacterImage.id,images:[]};
 story.assets=[product,character,scene,other];
 const shots=lines.map((text,index)=>({id:'shot-'+(index+1),text,visual:index===4?'小林单人中景，带笑看向阿杰所在的画外方向，商品与手在画外。':index===2?'独立白底商品细节插入镜头。':'角色单人中景，保持同一客厅。',action:index===4?'小林带笑看向对方，不新增物品拿放或交接。':'自然微小动作后停住。',camera:'固定机位，自然单人反打',sound:'自然说本镜原台词。音乐关闭，保留角色对白和轻微环境声。',duration:5,assetIds:index===2?[product.id]:index===0?[character.id,scene.id,product.id]:[index%2?other.id:character.id,scene.id],referenceMode:'assets',imagePrompt:index===4?'小林单人中景，带笑看向画外对方，商品与手在画外。':'当前角色或场景参考。',videoPrompt:index===4?'小林带笑看向对方，不新增物品拿放或交接。保留本镜原角色台词，不添加新对白。':'保持当前审核画面。',images:[],videos:[],selectedImageId:'',selectedVideoId:''}));
 story.episodes=[{id:'episode',title:'第一集',text:story.sourceText,shots,resultId:'',resultInputHash:'',results:[]}];story.episodesSourceHash=hash([story.sourceText,story.episodeCount,story.episodeDuration]);draft.story=story;
 const reportProduct={...structuredClone(draft.product),images:[{url:'https://example.invalid/source.png',kind:'product'}],fetchedAt:'2026-12-01T00:00:00.000Z'};
 const report={id:'collect-original',draftId:draft.id,type:'product-collect',status:'succeeded',output:{stale:false,sourceUrl:draft.product.url,product:reportProduct}};
 const productInput=commerce.commerceProductInput(draft),source={kind:'product-collect',runId:report.id,sourceUrl:draft.product.url,fetchedAt:reportProduct.fetchedAt,reportHash:hash({sourceUrl:draft.product.url,details:productInput.input.details,images:reportProduct.images,fetchedAt:reportProduct.fetchedAt})};
 const facts=[{ref:'title',value:draft.product.title,kind:'merchant-claim'}],productAsset={id:product.id,selectedImageId:sourceImage.id,identityHash:hash({id:product.id,kind:product.kind,name:product.name,description:product.description,prompt:product.prompt,selectedImageId:product.selectedImageId})},images=[{id:sourceImage.id,sha256:fileHash(sourceImage.path),role:'product',provenance:{kind:'imported',lineage:'unverified'}}];
 const preview={draftId:draft.id,revision:story.revision,productInputHash:productInput.productInputHash,source,facts,productAsset,images};
 const core={version:1,draftId:draft.id,productInputHash:productInput.productInputHash,source,facts,productAsset,images,reviewedStoryRevision:story.revision,review:{reviewHash:hash(preview),note:'明确的隔离测试合同，未验收作品',confirmedAt:'2026-12-01T00:00:00.000Z'},qualityAccepted:false};story.commerceBinding={...core,bindingHash:hash(core)};
 for(const asset of story.assets)asset.images=[{id:asset.selectedImageId,status:'ready',inputHash:hash(assetInput(story,asset)),imported:true}];draft.story=validateStory(story);
 const config={storyVideoProtocol:'comfy-h3'},data={settings:{provider:config},drafts:[draft],assets,runs:[report],workflowJobs:[]},calls=[],control={beforeTranslate:null,beforeVideo:null,afterVideo:null};let sequence=0;
 const store={data,draft:id=>{assert.equal(id,draft.id);return draft;},asset:id=>{const asset=assets.find(row=>row.id===id);if(!asset)throw Error('测试素材不存在：'+id);return asset;},save(){}};
 const providers={text:async(system,user,ctx,options)=>{const source=JSON.parse(user);calls.push({kind:'text',system,source:structuredClone(source),options});await control.beforeTranslate?.(source);return {text:JSON.stringify({prompt:'One continuous locked medium shot of the designated character in the living room. Preserve the saved action and original-language dialogue. '+JSON.stringify(source)}),model:'explicit-text-stub'};},request:async()=>{throw Error('专项禁止真实网络请求');}};
 const guard=new StoryGenerator(store,{},providers);
 const generator={config:()=>config,video:async input=>{guard.assertCommerceInput(input);const call={kind:'video',input:structuredClone(input)};if((config.storyVideoProtocol||'comfy-h3')==='comfy-h3'&&input.referenceMode==='assets')call.graph=referenceVideoGraph({input,images:input.references.map((_,i)=>'test/'+i+'.png'),references:input.references,seed:42});calls.push(call);await control.beforeVideo?.(input);guard.assertCommerceInput(input);const material=makeMaterial('video-'+(++sequence),'video');await control.afterVideo?.(input);return material;}};
 const runtime={run:async(type,id,parameters,work)=>{const run={id:'isolated-run-'+(++sequence),type,draftId:id,status:'running',parameters:structuredClone(parameters)};data.runs.push(run);try{const result=await work({progress(){},signal:new AbortController().signal});run.status='succeeded';run.output=result;return result;}catch(error){run.status='failed';run.error=error.message;throw error;}}};
 const studio=new StoryStudio({store,providers,generator,runtime});studio.assertCommerceCurrent(draft.id,draft.story);
 const target={id:draft.id,episodeId:'episode',shotId:'shot-5'};
 return {root,sourceImage,characterImage,sceneImage,draft,store,config,data,calls,control,studio,generator,guard,makeMaterial,target,story:()=>draft.story,shot:()=>draft.story.episodes[0].shots[4]};
}

// 精确重建本专项前的摘要形状，不改正式候选或运行记录；本夹具无按镜号范围过滤的全局条款。
function legacyHash(f,shot=f.shot(),instruction=''){
 const input=videoInput(f.story(),shot),dialogue=f.studio.videoDialogue(f.story(),shot,f.target.id,instruction,false);if(dialogue)input.nativeDialogue=dialogue;if(shot.referenceMode==='assets')input.references=f.studio.videoReferences(f.story(),shot);return hash(input);
}
function seedOtherVideos(f){for(const shot of f.story().episodes[0].shots){if(shot.id===f.target.shotId)continue;const material=f.makeMaterial('explicit-existing-'+shot.id,'video');shot.videos=[{id:material.id,status:'ready',inputHash:f.studio.videoHash(f.story(),shot,f.target.id,'')}];shot.selectedVideoId=material.id;}}

test('准入要求明确H3、资产参考、未绑定源商品及当前画面独立画外声明，缺省协议跟随实际H3',t=>{
 const f=fixture(t),s=f.story(),shot=f.shot(),scope={version:1,includeProductFacts:false};
 for(const visual of ['商品在画外。','产品不入画。','小林单人中景，商品与手在画外。','商品和双手均不出镜。'])assert.deepEqual(commerceVideoPromptScope(s,{...shot,visual},{protocol:'comfy-h3'}),scope,visual);
 for(const protocol of [undefined,'','bridge','video-bridge','comfy-wan22'])assert.equal(commerceVideoPromptScope(s,shot,{protocol}),undefined,String(protocol));
 for(const change of [{referenceMode:'first-frame'},{assetIds:[...shot.assetIds,s.commerceBinding.productAsset.id]},{visual:'小林单人中景，手在画外。'},{visual:'小林单人中景。'}])assert.equal(commerceVideoPromptScope(s,{...shot,...change},{protocol:'comfy-h3'}),undefined);
 assert.equal(commerceVideoPromptScope({...s,commerceBinding:undefined},shot,{protocol:'comfy-h3'}),undefined);assert.equal(commerceVideoPromptScope({...s,productIntroduction:{}},shot,{protocol:'comfy-h3'}),undefined);
 const expected=f.studio.videoHash(s,shot,f.target.id);delete f.config.storyVideoProtocol;assert.deepEqual(f.studio.videoCommerceScope(s,shot),scope);assert.equal(f.studio.videoHash(s,shot,f.target.id),expected);f.generator.config=undefined;assert.deepEqual(f.studio.videoCommerceScope(s,shot),scope);
});

test('双重否定、问句、条件句、其他镜号及冲突商品展示均不能误触发',t=>{
 const f=fixture(t),s=f.story(),shot=f.shot();
 const negatives=['并非商品不入画。','不再要求商品不入画。','商品不能不入画。','商品不入画？','商品不入画吗。','如果需要，商品不入画。','只有这一版本，商品不入画。','第3镜，商品不入画。','人物不入画。','不要把商品放在画外。','小林单人中景，商品不入画。随后展示商品。'];
 for(const visual of negatives)assert.equal(commerceVideoPromptScope(s,{...shot,visual},{protocol:'comfy-h3'}),undefined,visual);
 for(const field of ['action','camera','imagePrompt','videoPrompt'])assert.equal(commerceVideoPromptScope(s,{...shot,[field]:'最后展示商品。'},{protocol:'comfy-h3'}),undefined,field);
 for(const instruction of ['最后展示商品。','不再要求，商品不入画。','如果需要，商品不入画。','展示'+s.assets[0].name+'。'])assert.equal(commerceVideoPromptScope(s,shot,{protocol:'comfy-h3',instruction}),undefined,instruction);
 assert.equal(commerceVideoPromptScope(s,{...shot,visual:'小林在画面中央。',text:'小林：商品不入画。'},{protocol:'comfy-h3'}),undefined);
});

test('时间条件画外声明不代表整镜商品画外',t=>{
 const f=fixture(t),s=f.story(),shot=f.shot(),scope={version:1,includeProductFacts:false};
 const negatives=['当小林转身时，商品不入画。','一旦小林转身，商品不入画。','等到小林转身，商品不入画。','直到小林转身，商品不入画。','待到小林转身，商品不入画。','在小林转身时，商品不入画。','在小林转身后，商品不入画。'];
 for(const visual of negatives){const input={...shot,visual};assert.equal(commerceVideoPromptScope(s,input,{protocol:'comfy-h3'}),undefined,visual);assert.equal(input.visual,visual);}
 assert.equal(shot.visual,'小林单人中景，带笑看向阿杰所在的画外方向，商品与手在画外。');assert.deepEqual(commerceVideoPromptScope(s,shot,{protocol:'comfy-h3'}),scope);
});

test('正式第5镜输入三处统一隔离，最终真实六段图无自动商品来源而合同、原文与对白完整',async t=>{
 const f=fixture(t),before=structuredClone(f.story()),imageInputs=before.assets.map(a=>assetInput(before,a)),shotImageInput=shotInput(before,f.shot()),plainVideo=videoInput(before,f.shot()),oldHash=legacyHash(f);
 const result=await f.studio.generateVideo(f.target),run=f.data.runs.find(row=>row.type==='story-video'),raw=run.parameters.input,call=f.calls.find(row=>row.kind==='video'),input=call.input,prompt=call.graph['6'].inputs.prompt;
 assert.deepEqual(raw.commerceVideoPromptScope,{version:1,includeProductFacts:false});assert.deepEqual(input.commerceVideoPromptScope,raw.commerceVideoPromptScope);assert.notEqual(raw.inputHash,oldHash);assert.equal(raw.inputHash,f.studio.videoHash(f.story(),f.shot(),f.target.id));assert.equal(result.stale,false);
 for(const value of [raw.prompt,raw.storyInstructions,raw.approvedStoryDesign.storyInstructions,JSON.stringify(input.promptCompilation.translationSource),JSON.stringify(input.promptCompilation.retainedSource),prompt])assert.doesNotMatch(value,/商品来源资料|merchant-claim|商品源标题-TEST-MERCHANT|"productAssetId"|"sha256"/u);
 assert.equal(raw.storyInstructions,before.instructions);assert.equal(raw.approvedStoryDesign.storyInstructions,before.instructions);assert.deepEqual(raw.commerceBinding,before.commerceBinding);assert.deepEqual(input.commerceBinding,before.commerceBinding);assert.equal(f.studio.commerceInputCurrent(f.target.id,input),true);
 assert.equal(input.currentShotNumber,5);assert.equal(input.promptCompilation.shotScope.currentShotNumber,5);assert.match(prompt,/Approved source requirements \(original language\)/);assert.match(prompt,/小林单人中景/);assert.match(prompt,/商品与手在画外/);
 assert.deepEqual(input.nativeDialogue.lines.map(({speaker,text})=>({speaker,text})),[{speaker:'小林',text:'想挑这种玩具，款式和尺寸先看清。'}]);assert.equal(input.nativeDialogue.voiceIdentity,'model-native-unverified');assert.equal(input.nativeDialogue.speechPolicy,'exact-dialogue');assert.equal((prompt.match(/<d>/g)||[]).length,1);assert.match(prompt,/\(S1\) says: <d>\[Chinese\] 想挑这种玩具，款式和尺寸先看清。<\/d>/u);
 const sections=['subject_definitions:','summary:','retention_analysis:','detailed_description:','overall_soundscape:','non_diegetic_music:'];let previous=-1;for(const section of sections){const index=prompt.indexOf(section);assert(index>previous,section);previous=index;}
 assert.deepEqual(input.references.map(ref=>ref.storyAssetId),['character','scene']);assert.deepEqual(call.graph['6'].inputs['ref_images.ref_image_0'],['17',0]);assert.deepEqual(call.graph['6'].inputs['ref_images.ref_image_1'],['18',0]);assert.equal(call.graph['6'].class_type,'MiniMaxH3ReferenceToVideo');assert.equal(call.graph['10'].inputs.steps,4);assert.equal(call.graph['6'].inputs.width,576);assert.equal(call.graph['6'].inputs.height,1024);
 assert.equal(PROMPT_COMPILER_VERSION,10);assert.equal(raw.promptCompilerVersion,10);assert.deepEqual(f.story().assets.map(a=>assetInput(f.story(),a)),imageInputs);assert.deepEqual(shotInput(f.story(),f.shot()),shotImageInput);assert.deepEqual(videoInput(f.story(),f.shot()),plainVideo);assert.deepEqual(f.story().commerceBinding,before.commerceBinding);
});

test('仅停止服务端追加，不删除用户主动保存的JSON、商品文字或原角色台词',async t=>{
 const user='用户主动保留：{"merchant-claim":"这是用户自己的原文","note":"不升级为事实"}。',f=fixture(t,{instructions:user});
 const before=f.story().instructions,result=await f.studio.generateVideo(f.target),run=f.data.runs.find(row=>row.type==='story-video'),call=f.calls.find(row=>row.kind==='video');
 assert.equal(run.parameters.input.storyInstructions,before);assert.equal(run.parameters.input.approvedStoryDesign.storyInstructions,before);assert(call.input.promptCompilation.retainedSource.storyInstructions.includes(user));assert(call.graph['6'].inputs.prompt.includes('这是用户自己的原文'));assert.doesNotMatch(call.graph['6'].inputs.prompt,/商品源标题-TEST-MERCHANT|商品来源资料/u);assert.equal(result.stale,false);assert.equal(f.shot().text,lines[4]);
});

test('商品可见、无明确画外声明和首帧镜头保持旧视频摘要与自动来源输入',async t=>{
 for(const variant of ['visible','unspecified','first-frame']){
  const f=fixture(t);if(variant==='visible')f.shot().assetIds.push('source-product');if(variant==='unspecified')f.shot().visual='小林单人中景。';if(variant==='first-frame'){f.shot().referenceMode='first-frame';f.shot().selectedImageId=f.characterImage.id;f.shot().images=[{id:f.characterImage.id,status:'ready',inputHash:hash(shotInput(f.story(),f.shot())),imported:true}];}
  const old=legacyHash(f);assert.equal(f.studio.videoHash(f.story(),f.shot(),f.target.id),old,variant);await f.studio.generateVideo(f.target);const raw=f.data.runs.find(row=>row.type==='story-video').parameters.input;
  assert.equal(raw.commerceVideoPromptScope,undefined,variant);for(const text of [raw.prompt,raw.storyInstructions,raw.approvedStoryDesign.storyInstructions])assert.match(text,/商品来源资料.*merchant-claim/su,variant);
 }
});

test('显式非H3和无商品绑定不扩散范围，原videoInput及商品镜图片摘要不变',t=>{
 const f=fixture(t),s=f.story();s.narrationMode='upstream';
 for(const protocol of ['bridge','comfy-wan22']){f.config.storyVideoProtocol=protocol;assert.equal(f.studio.videoCommerceScope(s,f.shot()),undefined);assert.equal(f.studio.videoHash(s,f.shot(),f.target.id),legacyHash(f),protocol);}
 f.config.storyVideoProtocol='comfy-h3';for(const shot of [s.episodes[0].shots[0],s.episodes[0].shots[2]]){assert.equal(f.studio.videoCommerceScope(s,shot),undefined);assert.equal(f.studio.videoHash(s,shot,f.target.id),legacyHash(f,shot));assert.equal(Object.hasOwn(videoInput(s,shot),'commerceVideoPromptScope'),false);}
 const independent=structuredClone(s);delete independent.commerceBinding;assert.equal(f.studio.videoCommerceScope(independent,independent.episodes[0].shots[4]),undefined);assert.equal(Object.hasOwn(assetInput(s,s.assets[1]),'commerceVideoPromptScope'),false);assert.equal(Object.hasOwn(shotInput(s,f.shot()),'commerceVideoPromptScope'),false);
});

test('bridge资产参考与Wan首帧的实际生成输入继续追加来源，不误走H3新范围',async t=>{
 for(const protocol of ['bridge','comfy-wan22']){
  const f=fixture(t);f.config.storyVideoProtocol=protocol;f.story().narrationMode='upstream';if(protocol==='comfy-wan22'){f.shot().referenceMode='first-frame';f.shot().selectedImageId=f.characterImage.id;f.shot().images=[{id:f.characterImage.id,status:'ready',inputHash:hash(shotInput(f.story(),f.shot())),imported:true}];}
  const expected=legacyHash(f);await f.studio.generateVideo(f.target);const raw=f.data.runs.find(row=>row.type==='story-video').parameters.input;
  assert.equal(raw.inputHash,expected);assert.equal(raw.commerceVideoPromptScope,undefined);assert.match(raw.prompt,/商品来源资料.*merchant-claim/su);assert.match(raw.storyInstructions,/商品来源资料.*merchant-claim/su);assert.deepEqual(raw.commerceBinding,f.story().commerceBinding);if(protocol==='bridge')assert.equal(raw.approvedStoryDesign,undefined);else assert.match(raw.approvedStoryDesign.storyInstructions,/商品来源资料.*merchant-claim/su);
 }
});

test('生成、选用与合成使用候选原instruction判定同一scope，旧无范围视频被拒绝',async t=>{
 const f=fixture(t),old=f.makeMaterial('explicit-old-unscoped','video'),oldCandidate={id:old.id,status:'ready',inputHash:legacyHash(f),instruction:''};f.shot().videos.push(oldCandidate);f.shot().selectedVideoId=old.id;seedOtherVideos(f);
 await assert.rejects(f.studio.selectVideo({...f.target,videoId:old.id}),/过期/);assert.throws(()=>f.studio.composition(f.story(),f.target.episodeId,f.target.id),/过期/);assert.equal(oldCandidate.status,'ready');
 const instruction='商品来源备注只保留在已核对资料中。',scopeCalls=[],original=f.studio.videoCommerceScope.bind(f.studio);f.studio.videoCommerceScope=(s,shot,value='')=>{if(shot.id===f.target.shotId)scopeCalls.push(value);return original(s,shot,value);};
 const generated=await f.studio.generateVideo({...f.target,instruction});assert.equal(f.data.runs.find(row=>row.type==='story-video').parameters.input.commerceVideoPromptScope,undefined);assert.equal(generated.candidate.instruction,instruction);
 await f.studio.selectVideo({...f.target,videoId:generated.material.id});const composition=f.studio.composition(f.story(),f.target.episodeId,f.target.id);assert.equal(composition.shots[4].assetId,generated.material.id);assert(scopeCalls.length>=4);assert(scopeCalls.every(value=>value===instruction));
});

test('翻译后商品来源、上游稿或引用字节变化仍阻止生成，初始源字节变化也拒绝',async t=>{
 for(const variant of ['source-before','source-during','script-during','reference-during']){
  const f=fixture(t);if(variant==='source-before')fs.writeFileSync(f.sourceImage.path,'源商品图片已经变化');else f.control.beforeTranslate=()=>{if(variant==='source-during')f.draft.product.title+='已变化';if(variant==='script-during')f.draft.finalText+='\n已变化';if(variant==='reference-during')fs.writeFileSync(f.characterImage.path,'身份参考图片已经变化');};
  await assert.rejects(f.studio.generateVideo(f.target),/变化|核对/);assert.equal(f.calls.filter(row=>row.kind==='video').length,0,variant);assert.equal(f.shot().videos.length,0,variant);
 }
});

test('生成边界仍保留商品校验，返回后来源变化只形成过期候选不能选用',async t=>{
 const before=fixture(t);before.control.beforeVideo=()=>{before.draft.product.title+='调用边界已变化';};await assert.rejects(before.studio.generateVideo(before.target),error=>error.commerceChanged===true);assert.equal(before.shot().videos.length,0);
 const after=fixture(t);after.control.afterVideo=()=>{after.draft.product.title+='返回时已变化';};const result=await after.studio.generateVideo(after.target);assert.equal(result.stale,true);assert.equal(result.candidate.status,'stale');await assert.rejects(after.studio.selectVideo({...after.target,videoId:result.material.id}),/变化|核对|过期/);
});

test('旧unknown恢复沿原input、graph与远端ID，不重编译或重发，只按新hash登记过期',async t=>{
 const f=fixture(t);await f.studio.generateVideo(f.target);const recoveredMaterial=f.makeMaterial('explicit-old-recovered','video'),current=f.calls.find(row=>row.kind==='video'),input=structuredClone(current.input);delete input.commerceVideoPromptScope;input.inputHash=legacyHash(f);input.prompt='旧版完整冻结指令，禁止重编译。';
 const graph=structuredClone(current.graph);graph['6'].inputs.prompt='OLD FROZEN GRAPH, DO NOT RECOMPILE';const remote={kind:'story-comfy-video-v1',clientId:'original-client',submissionState:'accepted',input:structuredClone(input),graph,graphSha256:hash(graph)},run={id:'original-unknown-run',draftId:f.target.id,type:'story-video',status:'unknown',parameters:{input:structuredClone(input)},remoteId:'original-remote-id',remote:structuredClone(remote)};f.data.runs.push(run);
 const protectedInput=JSON.stringify(run.parameters),protectedRemote=JSON.stringify(run.remote),callCount=f.calls.length;let recoverCalls=0;
 f.generator.recover=async original=>{recoverCalls++;assert.equal(original.remoteId,'original-remote-id');assert.deepEqual(original.remote,remote);assert.deepEqual(original.parameters.input,input);return recoveredMaterial;};
 const recovered=await f.studio.recover({runId:run.id});assert.equal(recoverCalls,1);assert.equal(f.calls.length,callCount);assert.equal(JSON.stringify(run.parameters),protectedInput);assert.equal(JSON.stringify(run.remote),protectedRemote);assert.equal(run.remoteId,'original-remote-id');assert.equal(recovered.stale,true);assert.equal(recovered.candidate.inputHash,input.inputHash);assert.equal(recovered.candidate.status,'stale');assert.equal(f.shot().videos.find(candidate=>candidate.id===recoveredMaterial.id).status,'stale');assert.equal(Object.hasOwn(run.parameters.input,'commerceVideoPromptScope'),false);
});
