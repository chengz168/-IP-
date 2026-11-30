const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {StoryStudio}=require('../server/story-studio.cjs');
const {StoryGenerator,Z_IMAGE_DEFAULTS,PROMPT_COMPILER_VERSION}=require('../server/story-generator.cjs');
const {createStory,hash,assetInput,shotInput,videoInput}=require('../server/story-contract.cjs');
const {assetImagePrompt}=require('../server/asset-image-prompt.cjs');
const {storyCandidateIssue}=require('../server/story-candidate-validity.mjs');
const commerce=require('../server/story-commerce.cjs');
const sha=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

// 仅使用隔离内存仓库和真实临时字节；模型、网络和恢复回包均为显式桩，不代表作品质量。
function fixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'asset-commerce-scope-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const file=path.join(root,'source.png');
 fs.writeFileSync(file,Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aaksAAAAASUVORK5CYII=','base64'));
 const material={id:'source-image',type:'image',path:file},bytes=sha(file);
 const draft={id:'scope-draft',confirmed:true,finalText:'小林介绍猫玩具。',sourceText:'小林介绍猫玩具。',video:{mode:'story',routing:{policy:'manual',mode:'story'}},voice:{audioId:''},edit:{},cover:{},publish:{},product:{title:'彩色羽毛逗猫棒',description:'商家提供的资料，不作实测结论',brand:'',sku:'A1',price:0,currency:'CNY',specifications:[],url:'https://example.invalid/product',sourceRunId:'collect-original',assetIds:[material.id],selectedIndices:[],imageRoles:{[material.id]:'product'}}};
 const story=createStory(draft);story.revision=1;story.style='自然窗光与真实材质';story.instructions='先有场景再介绍商品，不在图片上写标题';story.episodesSourceHash=hash([story.sourceText,story.episodeCount,story.episodeDuration]);
 const product={id:'source-product',kind:'prop',name:'核对商品',description:'单根长杆连接彩色羽毛',prompt:'白底单根长杆连接彩色羽毛，完整可见',selectedImageId:material.id,images:[]};
 product.images=[{id:material.id,status:'ready',imported:true,inputHash:hash(assetInput(story,product)),sourceSha256:bytes}];
 const sourceInput=structuredClone(assetInput(story,product));
 const assets=[product,{id:'character',kind:'character',name:'小林',description:'自然短发的成年女子',prompt:'一位成年女子站立，静态姿态'},{id:'scene',kind:'scene',name:'客厅',description:'米色沙发与木地板',prompt:'自然日光的真实客厅，场景中没有人物'},{id:'other-prop',kind:'prop',name:'靠垫',description:'一个米色方形靠垫',prompt:'单个米色方形靠垫'}];
 for(const asset of assets){asset.images??=[];asset.selectedImageId??='';}
 const shot=(id,assetIds)=>({id,text:'小林介绍猫玩具。',visual:'一个连续取景画面',action:'自然静止姿态',camera:'固定中景',sound:'静音',duration:5,imagePrompt:'指定主体在同一个连续空间中',videoPrompt:'固定机位，主体保持自然姿态',assetIds,images:[],videos:[],selectedImageId:'',selectedVideoId:''});
 const emptyShot=shot('without-product',[]),mixedShot=shot('with-character',[product.id,'character','scene']),productShot=shot('product-only-third',[product.id]);
 story.assets=assets;story.episodes=[{id:'episode',title:'第一集',text:story.sourceText,shots:[emptyShot,mixedShot,productShot],resultId:'',resultInputHash:'',results:[]}];draft.story=story;
 const reportProduct={...structuredClone(draft.product),images:[{url:'https://example.invalid/source.png',kind:'product'}],fetchedAt:'2026-12-01T00:00:00.000Z'};
 const report={id:'collect-original',draftId:draft.id,type:'product-collect',status:'succeeded',output:{stale:false,sourceUrl:draft.product.url,product:reportProduct}};
 const productInput=commerce.commerceProductInput(draft),source={kind:'product-collect',runId:report.id,sourceUrl:draft.product.url,fetchedAt:reportProduct.fetchedAt,reportHash:hash({sourceUrl:draft.product.url,details:productInput.input.details,images:reportProduct.images,fetchedAt:reportProduct.fetchedAt})};
 const facts=[{ref:'title',value:draft.product.title,kind:'merchant-claim'}],productAsset={id:product.id,selectedImageId:material.id,identityHash:hash({id:product.id,kind:product.kind,name:product.name,description:product.description,prompt:product.prompt,selectedImageId:product.selectedImageId})},images=[{id:material.id,sha256:bytes,role:'product',provenance:{kind:'imported',lineage:'unverified'}}];
 // 此处显式构造带有效摘要的测试合同，只用于同步当前性与提示范围回归，不冒充绑定接口验收。
 const preview={draftId:draft.id,revision:story.revision,productInputHash:productInput.productInputHash,source,facts,productAsset,images};
 const core={version:1,draftId:draft.id,productInputHash:productInput.productInputHash,source,facts,productAsset,images,reviewedStoryRevision:story.revision,review:{reviewHash:hash(preview),note:'测试合同，未验收作品',confirmedAt:'2026-12-01T00:00:00.000Z'},qualityAccepted:false};
 story.commerceBinding={...core,bindingHash:hash(core)};commerce.validateCommerceBinding(story.commerceBinding);
 const data={settings:{provider:{storyImageProtocol:'comfy',storyImageArchitecture:'z-image-turbo'}},drafts:[draft],assets:[material],runs:[report],workflowJobs:[]};
 let saves=0;const store={data,draft:id=>{assert.equal(id,draft.id);return draft;},asset:id=>{const asset=data.assets.find(a=>a.id===id);if(!asset)throw Error('测试素材不存在');return asset;},outputDir:()=>root,save:()=>{saves++;}};
 const providers={},generator=new StoryGenerator(store,{},providers),runtime={run:async(_type,_id,_parameters,work)=>work({})},studio=new StoryStudio({store,providers,generator,runtime});
 studio.assertCommerceCurrent(draft.id,story);
 return {root,file,bytes,material,draft,story,product,assets,emptyShot,mixedShot,productShot,sourceInput,data,store,generator,studio,saves:()=>saves};
}
// 迁移边界以旧版不存在范围字段的输入为基准，不改写任何候选或冻结凭据。
function oldInput(input){if(Array.isArray(input))return input.map(oldInput);if(!input||typeof input!=='object')return input;return Object.fromEntries(Object.entries(input).filter(([key])=>key!=='commerceImagePromptScope').map(([key,value])=>[key,oldInput(value)]));}
const zInfo=()=>({UNETLoader:{input:{required:{unet_name:[[Z_IMAGE_DEFAULTS.storyImageZUnet]]}}},CLIPLoader:{input:{required:{clip_name:[[Z_IMAGE_DEFAULTS.storyImageZClip]],type:[['lumina2']]}}},VAELoader:{input:{required:{vae_name:[[Z_IMAGE_DEFAULTS.storyImageZVae]]}}},KSampler:{input:{required:{sampler_name:[['res_multistep']],scheduler:[['simple']]}}},...Object.fromEntries(['ModelSamplingAuraFlow','CLIPTextEncode','EmptySD3LatentImage','VAEDecode','SaveImage'].map(name=>[name,{}]))});

test('人物、场景和非商品道具隔离无关商品JSON，冻结合同与来源字节完整保留',t=>{
 const f=fixture(t),before=structuredClone(f.data);
 for(const asset of f.assets.slice(1)){
  const input=f.studio.imagePlan(f.story,{id:f.draft.id,assetId:asset.id});
  assert.equal(input.prompt,asset.prompt);assert.doesNotMatch(input.prompt,/商品来源资料|merchant-claim|彩色羽毛逗猫棒|"title"/);
  assert.deepEqual(input.commerceBinding,f.story.commerceBinding);assert.deepEqual(input.commerceImagePromptScope,{version:2,includeProductFacts:false});
  assert.equal(input.promptCompilerVersion,PROMPT_COMPILER_VERSION);assert.equal(f.studio.commerceInputCurrent(f.draft.id,input),true);
 }
 assert.deepEqual(f.data,before);assert.equal(sha(f.file),f.bytes);assert.equal(f.saves(),0);
});

test('商品道具及含商品镜头继续收到商品事实，无商品镜头不追加商品数据',t=>{
 const f=fixture(t),source=f.studio.imagePlan(f.story,{id:f.draft.id,assetId:f.product.id});
 assert.equal(source.prompt,f.product.prompt+commerce.commercePrompt(f.story));assert.equal(source.commerceImagePromptScope.includeProductFacts,true);
 for(const shot of [f.mixedShot,f.productShot]){
  for(const id of shot.assetIds){const asset=f.assets.find(a=>a.id===id);asset.selectedImageId=f.material.id;if(id!==f.product.id&&!asset.images.length)asset.images.push({id:f.material.id,status:'ready',inputHash:hash(assetInput(f.story,asset))});}
  const input=f.studio.imagePlan(f.story,{id:f.draft.id,episodeId:'episode',shotId:shot.id});
  assert.equal(input.prompt,shot.imagePrompt+commerce.commercePrompt(f.story));assert.match(input.prompt,/merchant-claim/);assert.deepEqual(input.commerceBinding,f.story.commerceBinding);
  assert.equal(input.promptCompilation.prompt.compiled,input.prompt);
 }
 const isolated=f.studio.imagePlan(f.story,{id:f.draft.id,episodeId:'episode',shotId:f.emptyShot.id});
 assert.equal(isolated.prompt,f.emptyShot.imagePrompt);assert.equal(isolated.commerceImagePromptScope.includeProductFacts,false);
});

test('范围升级使污染候选失效，但商品原图与仅绑定商品的第3镜首帧签名逐字段保持',t=>{
 const f=fixture(t);assert.deepEqual(assetInput(f.story,f.product),f.sourceInput);assert.equal(hash(assetInput(f.story,f.product)),f.product.images[0].inputHash);
 const productOnly=shotInput(f.story,f.productShot),beforeProductOnly=oldInput(productOnly);
 assert.deepEqual(productOnly,beforeProductOnly);assert.equal(Object.hasOwn(productOnly,'commerceImagePromptScope'),false);
 const acceptedFirstFrame={id:'confirmed-white-first-frame',status:'ready',inputHash:hash(beforeProductOnly)};
 f.productShot.images.push(acceptedFirstFrame);f.productShot.selectedImageId=acceptedFirstFrame.id;
 assert.equal(storyCandidateIssue(acceptedFirstFrame,{inputHash:hash(shotInput(f.story,f.productShot)),purpose:'reference',requireReady:true}),'');
 assert.equal(storyCandidateIssue(f.product.images[0],{inputHash:hash(assetInput(f.story,f.product)),purpose:'reference',requireReady:true}),'');
 for(const input of [...f.assets.slice(1).map(asset=>assetInput(f.story,asset)),shotInput(f.story,f.emptyShot),shotInput(f.story,f.mixedShot)]){
  const historical={id:'old-polluted',status:'ready',inputHash:hash(oldInput(input))};
  assert.notEqual(hash(input),historical.inputHash);assert.equal(storyCandidateIssue(historical,{inputHash:hash(input),purpose:'reference',requireReady:true}),'input');
 }
 assert.deepEqual(videoInput(f.story,f.productShot),{shot:beforeProductOnly,imageId:acceptedFirstFrame.id});assert.equal(sha(f.file),f.bytes);
});

test('独立资产专家记录与实际Z-Image正向图一致，完整封装、风格和修订可见',async t=>{
 const f=fixture(t),input=f.studio.imagePlan(f.story,{id:f.draft.id,assetId:'scene',instruction:'保留米色沙发，取消挂画'});
 const expected=assetImagePrompt(input,{architecture:'z-image-turbo'});
 assert.equal(input.promptCompilation.prompt.compiled,expected);assert.equal(input.promptExpertReview.prompt.compiled,expected);
 assert.match(expected,/一幅单一机位|米色沙发|取消挂画|自然窗光与真实材质/);assert.doesNotMatch(expected,/merchant-claim|商品来源资料|彩色羽毛逗猫棒/);
 assert.equal(input.promptExpertReview.qualityGate.passed,false);assert.equal(input.promptExpertReview.status,'proposed');
 let captured;f.generator.comfy.json=async()=>zInfo();f.generator.executeComfy=async remote=>{captured=remote;return {id:'explicit-generated-result-stub',type:'image'};};
 await f.generator.image(input);
 assert.equal(captured.graph['4'].inputs.text,input.promptCompilation.prompt.compiled);assert.deepEqual(captured.input.commerceBinding,input.commerceBinding);
 assert.deepEqual(captured.input.commerceImagePromptScope,input.commerceImagePromptScope);assert.equal(sha(f.file),f.bytes);assert.equal(f.saves(),0);
});

test('隔离提示仍要求原商品合同与源图当前，来源字节变化阻止准备',t=>{
 const f=fixture(t),binding=structuredClone(f.story.commerceBinding),input=f.studio.imagePlan(f.story,{id:f.draft.id,assetId:'scene'});
 fs.writeFileSync(f.file,'同路径替换后的真实测试字节');
 assert.equal(f.studio.commerceInputCurrent(f.draft.id,input),false);assert.throws(()=>f.studio.imagePlan(f.story,{id:f.draft.id,assetId:'scene'}),/变化/);
 assert.deepEqual(f.story.commerceBinding,binding);assert.equal(f.saves(),0);
});

test('预检异步返回后商品资料变化仍阻止生成提交',async t=>{
 const f=fixture(t),input=f.studio.imagePlan(f.story,{id:f.draft.id,assetId:'scene'});let submissions=0;
 f.generator.comfy.json=async()=>{f.draft.product.title+='已变化';return zInfo();};f.generator.executeComfy=async()=>{submissions++;};
 await assert.rejects(f.generator.image(input),error=>error.commerceChanged===true);assert.equal(submissions,0);assert.equal(f.saves(),0);
});

test('无商品绑定旧稿的资产和镜头输入形状及旧候选身份保持兼容',t=>{
 const f=fixture(t);delete f.story.commerceBinding;
 for(const asset of f.assets){const input=assetInput(f.story,asset);assert.deepEqual(input,oldInput(input));assert.equal(Object.hasOwn(input,'commerceImagePromptScope'),false);assert.equal(Object.hasOwn(input,'commerceBindingHash'),false);}
 for(const shot of f.story.episodes[0].shots){const input=shotInput(f.story,shot);assert.deepEqual(input,oldInput(input));assert.equal(Object.hasOwn(input,'commerceImagePromptScope'),false);}
 const input=f.studio.imagePlan(f.story,{id:f.draft.id,assetId:'scene'});assert.equal(Object.hasOwn(input,'commerceImagePromptScope'),false);assert.equal(Object.hasOwn(input,'commerceBinding'),false);assert.equal(input.prompt,f.assets.find(a=>a.id==='scene').prompt);
 assert.equal(hash(assetInput(f.story,f.product)),hash(f.sourceInput));assert.equal(f.saves(),0);
});

test('恢复旧污染任务沿用历史冻结输入与远程凭据，取回候选按新范围过期处理',async t=>{
 const f=fixture(t),planned=f.studio.imagePlan(f.story,{id:f.draft.id,assetId:'scene'}),historical=structuredClone(planned);
 delete historical.commerceImagePromptScope;historical.prompt+=commerce.commercePrompt(f.story);historical.inputHash=hash(oldInput(assetInput(f.story,f.assets.find(a=>a.id==='scene'))));
 const run={id:'historical-unknown',draftId:f.draft.id,type:'story-image',status:'unknown',parameters:{input:historical},remote:{kind:'story-comfy-image-v1',input:structuredClone(historical),graph:{old:{inputs:{text:historical.prompt}}}},remoteId:'original-remote-id'};
 f.data.runs.push(run);const frozenParameters=structuredClone(run.parameters),frozenRemote=structuredClone(run.remote);
 f.generator.recover=async original=>{assert.deepEqual(original.parameters,frozenParameters);assert.deepEqual(original.remote,frozenRemote);return {id:'recovered-image',type:'image',path:f.file};};
 const result=await f.studio.recover({runId:run.id});
 assert.equal(result.stale,true);assert.equal(result.candidate.status,'stale');assert.deepEqual(run.parameters,frozenParameters);assert.deepEqual(run.remote,frozenRemote);
 assert.equal(run.remoteId,'original-remote-id');assert.equal(result.story.assets.find(a=>a.id==='scene').selectedImageId,'');assert.equal(sha(f.file),f.bytes);
});

test('补修50：已选旧非商品资产不能跳过重选进入镜头构图生成',async t=>{
 const f=fixture(t);
 for(const id of f.mixedShot.assetIds){const asset=f.assets.find(a=>a.id===id);if(id===f.product.id)continue;asset.selectedImageId=f.material.id;asset.images.push({id:f.material.id,status:'ready',inputHash:hash(id==='scene'?oldInput(assetInput(f.story,asset)):assetInput(f.story,asset))});}
 const before=structuredClone(f.data);let runtimeCalls=0,generatorCalls=0;
 f.studio.runtime.run=async()=>{runtimeCalls++;throw Error('不应进入运行');};f.generator.image=async()=>{generatorCalls++;throw Error('不应调用模型');};
 await assert.rejects(f.studio.generateImage({id:f.draft.id,episodeId:'episode',shotId:f.mixedShot.id}),/旧资产图片.*已过期.*重新生成.*未提交生成/);
 assert.equal(runtimeCalls,0);assert.equal(generatorCalls,0);assert.deepEqual(f.data,before);assert.equal(f.saves(),0);assert.equal(sha(f.file),f.bytes);
});

test('补修50：普通首帧拒绝无商品镜头及内嵌非商品资产的旧已选图',async t=>{
 for(const shotId of ['without-product','with-character']){
  const f=fixture(t),shot=f.story.episodes[0].shots.find(row=>row.id===shotId);shot.selectedImageId=f.material.id;shot.images.push({id:f.material.id,status:'ready',inputHash:hash(oldInput(shotInput(f.story,shot)))});
  const before=structuredClone(f.data);let runtimeCalls=0,textCalls=0,generatorCalls=0;
  f.studio.runtime.run=async()=>{runtimeCalls++;throw Error('不应进入运行');};f.studio.providers.text=async()=>{textCalls++;throw Error('不应调用翻译');};f.generator.video=async()=>{generatorCalls++;throw Error('不应调用模型');};
  await assert.rejects(f.studio.generateVideo({id:f.draft.id,episodeId:'episode',shotId:shot.id}),/旧首帧.*已过期.*重新生成.*未提交生成/);
  assert.equal(runtimeCalls,0);assert.equal(textCalls,0);assert.equal(generatorCalls,0);assert.deepEqual(f.data,before);assert.equal(f.saves(),0);assert.equal(sha(f.file),f.bytes);
 }
});

test('补修50：摘要虽当前但状态过期的已选资产及首帧仍不得消费',async t=>{
 const f=fixture(t),scene=f.assets.find(asset=>asset.id==='scene');scene.selectedImageId=f.material.id;scene.images.push({id:f.material.id,status:'stale',inputHash:hash(assetInput(f.story,scene))});f.emptyShot.assetIds=[scene.id];
 assert.throws(()=>f.studio.imagePlan(f.story,{id:f.draft.id,episodeId:'episode',shotId:f.emptyShot.id}),/旧资产图片.*已过期/);
 f.emptyShot.selectedImageId=f.material.id;f.emptyShot.images.push({id:f.material.id,status:'stale',inputHash:hash(shotInput(f.story,f.emptyShot))});
 await assert.rejects(f.studio.generateVideo({id:f.draft.id,episodeId:'episode',shotId:f.emptyShot.id}),/旧首帧.*已过期/);assert.equal(f.saves(),0);
});

test('补修50：已确认商品及只绑定商品的第3镜仍通过构图和首帧生成入口',async t=>{
 const f=fixture(t),sourceHash=f.product.images[0].inputHash;f.productShot.selectedImageId=f.material.id;
 const firstFrame={id:f.material.id,status:'ready',inputHash:hash(oldInput(shotInput(f.story,f.productShot)))};f.productShot.images.push(firstFrame);
 const before=structuredClone(f.data),imagePlan=f.studio.imagePlan(f.story,{id:f.draft.id,episodeId:'episode',shotId:f.productShot.id});let captured;
 f.studio.runtime.run=async(type,id,parameters)=>{assert.equal(type,'story-video');assert.equal(id,f.draft.id);captured=parameters.input;return {explicitFrozenRuntimeStub:true};};
 const result=await f.studio.generateVideo({id:f.draft.id,episodeId:'episode',shotId:f.productShot.id});
 assert.equal(result.explicitFrozenRuntimeStub,true);assert.equal(captured.image.assetId,f.material.id);assert.deepEqual(captured.commerceBinding,f.story.commerceBinding);
 assert.equal(imagePlan.references[0].assetId,f.material.id);assert.equal(hash(assetInput(f.story,f.product)),sourceHash);assert.equal(hash(shotInput(f.story,f.productShot)),firstFrame.inputHash);
 assert.deepEqual(f.data,before);assert.equal(f.saves(),0);assert.equal(sha(f.file),f.bytes);
});

test('补修50：无商品绑定旧稿保持原已选图片入口行为，不引入本批迁移',async t=>{
 const f=fixture(t);delete f.story.commerceBinding;const scene=f.assets.find(asset=>asset.id==='scene');scene.selectedImageId=f.material.id;f.emptyShot.assetIds=[scene.id];f.emptyShot.selectedImageId=f.material.id;
 const before=structuredClone(f.data),imagePlan=f.studio.imagePlan(f.story,{id:f.draft.id,episodeId:'episode',shotId:f.emptyShot.id});let runtimeCalls=0;
 f.studio.runtime.run=async(type)=>{assert.equal(type,'story-video');runtimeCalls++;return {explicitLegacyRuntimeStub:true};};
 const result=await f.studio.generateVideo({id:f.draft.id,episodeId:'episode',shotId:f.emptyShot.id});
 assert.equal(result.explicitLegacyRuntimeStub,true);assert.equal(runtimeCalls,1);assert.equal(imagePlan.references[0].assetId,f.material.id);assert.deepEqual(f.data,before);assert.equal(f.saves(),0);
});
