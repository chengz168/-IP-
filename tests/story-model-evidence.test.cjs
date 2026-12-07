const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {StoryGenerator,createImageGenerationPlan,imageGraph,DEFAULT_CHECKPOINT,Z_IMAGE_DEFAULTS}=require('../server/story-generator.cjs');
const {StoryStudio}=require('../server/story-studio.cjs');
const {Runtime}=require('../server/runtime.cjs');
const {createStory,hash}=require('../server/story-contract.cjs');
const {graphSignature}=require('../server/comfy-h3.cjs');
const {Media}=require('../server/media.cjs');

// 网络、模型和素材来源均隔离；只有明确标注的收片用例使用真实FFmpeg解码。
function fixture(t,provider={}){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'story-model-evidence-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const draft={id:'draft',confirmed:true,finalText:'清晨玄关的独立场景资产。'},assets=[],calls={queries:[],uploads:[],submits:[],requests:[],headers:[],text:[],collected:[]};
 draft.story=createStory(draft);draft.story.assets=['a','b','c'].map(id=>({id,kind:'scene',name:'场景'+id,description:'白柜与完整入户门',prompt:'白色低柜，台面空置，禁止盆栽',images:[],selectedImageId:''}));
 const store={data:{runs:[],assets,settings:{provider:{storyImageProtocol:'comfy',...provider}}},draft:()=>draft,outputDir:()=>root,save(){},asset(id){const value=assets.find(a=>a.id===id);assert(value,'隔离素材不存在');return value;},addAsset(file,metadata){const id='material-'+assets.length,target=path.join(root,id+'.png');fs.copyFileSync(file,target);const value={id,path:target,type:'image',...metadata};assets.push(value);return value;}};
 const providers={headers:async capability=>{calls.headers.push(capability);return {Authorization:'Bearer isolated-header-secret'};},text:async(system,user,ctx,options)=>{calls.text.push({system,user,options});return {text:JSON.stringify({prompt:'One white low cabinet with a bare full countertop and a complete entrance door.',negativePrompt:'potted plants, keys, boxes'}),request:{model:'isolated-text-model',protocol:'ollama'}};},request:async(url,options)=>{calls.requests.push({url,options});return {json:async()=>({data:[{b64_json:Buffer.from('隔离结果').toString('base64')}]})};}};
 const generator=new StoryGenerator(store,new Media(store),providers),runtime=new Runtime(store),studio=new StoryStudio({store,generator,runtime,providers});
 studio.ready=()=>structuredClone(draft.story);studio.requireFacts=()=>null;studio.referenceFacts=()=>null;studio.assertMutable=()=>{};studio.sourceCurrent=()=>true;studio.write=(_id,value)=>{draft.story=value;return value;};
 const info=()=>({CheckpointLoaderSimple:{input:{required:{ckpt_name:[[DEFAULT_CHECKPOINT,'custom-a','custom-b']]}}},UNETLoader:{input:{required:{unet_name:[[Z_IMAGE_DEFAULTS.storyImageZUnet]]}}},CLIPLoader:{input:{required:{clip_name:[[Z_IMAGE_DEFAULTS.storyImageZClip]],type:[['lumina2']]}}},VAELoader:{input:{required:{vae_name:[[Z_IMAGE_DEFAULTS.storyImageZVae]]}}},KSampler:{input:{required:{sampler_name:[['res_multistep']],scheduler:[['simple']]}}},...Object.fromEntries(['ModelSamplingAuraFlow','CLIPTextEncode','EmptySD3LatentImage','EmptyLatentImage','VAEEncode','LoadImage','VAEDecode','SaveImage'].map(name=>[name,{}]))});
 generator.comfy.json=async(base,route)=>{calls.queries.push({base,route});assert.equal(route,'/object_info');return info();};
 generator.comfy.observe=async()=>({bind(){},close(){}});
 generator.comfy.upload=async(base,file)=>{calls.uploads.push({base,file});return {subfolder:'isolated',name:path.basename(file)};};
 generator.comfy.submit=async(base,graph,clientId)=>{calls.submits.push({base,graph:structuredClone(graph),clientId});return 'isolated-prompt-'+calls.submits.length;};
 generator.waitComfy=async(id,remote)=>{calls.collected.push(structuredClone(remote));return {id:'isolated-material-'+calls.collected.length,type:'image',storyGeneration:{modelExecution:structuredClone(remote.modelExecution)}};};
 const plan=()=>studio.imagePlan(draft.story,{id:'draft',assetId:'a'});
 const reference=()=>{const file=path.join(root,'reference.png');fs.writeFileSync(file,'隔离参考字节');assets.push({id:'reference',type:'image',path:file});return {assetId:'reference',storyAssetId:'source',kind:'scene',name:'参考场景'};};
 return {root,draft,store,generator,studio,runtime,providers,calls,info,plan,reference};
}

function imageReviewer(f,review){
 f.store.data.settings.provider.textRoles={enabled:true,review:{baseUrl:'https://review.invalid/v1',model:'gemini-test'}};
 const translate=f.providers.text;
 f.providers.text=async(system,user,ctx,options)=>{
  if(options.role!=='review')return translate(system,user,ctx,options);
  const execution=JSON.parse(user.split('\n\n')[1]);
  const denial=await review(execution);
  return {text:JSON.stringify({approved:!denial,score:denial?40:94,summary:denial||'提示词可执行',issues:denial?[{id:'conflict',severity:'blocking',description:denial,location:'user'}]:[],warnings:[],suggestions:[]}),requestId:'image-review-id',request:{model:'gemini-test',protocol:'compatible'}};
 };
}

test('批量生图逐项审查SDXL实际正负向，第二项拒绝时只提交第一项与第三项',async t=>{
 const f=fixture(t,{storyImagePromptLanguage:'english'}),seen=[];
 f.draft.story.assets[1].name='需要单独审核的柜子';
 imageReviewer(f,execution=>{
  seen.push(execution);
  assert.equal(f.calls.submits.length,seen.length===3?1:seen.length-1);
  assert.match(execution.positive,/One white low cabinet/);
  assert.match(execution.negative,/watermark.*potted plants, keys, boxes/);
  return seen.length===2?'第二项要求互相矛盾':null;
 });
 const review=f.providers.text,logged=new WeakMap();
 f.providers.text=async(system,user,ctx,options)=>{
  const requestId=options.role==='review'?'审核-'+(seen.length+1):'翻译-'+(seen.length+1);
  const modelCalls=[...(logged.get(ctx.checkpoint)||[]),{requestId}];
  logged.set(ctx.checkpoint,modelCalls);
  ctx.checkpoint({modelCalls});
  return review(system,user,ctx,options);
 };
 const result=await f.studio.generateAssetImages({id:'draft',assetIds:['a','b','c']});
 assert.deepEqual(result.items.map(item=>item.status),['succeeded','failed','succeeded']);
 for(const [submitted,index] of f.calls.submits.map((row,i)=>[row,i*2])){
  assert.equal(submitted.graph['2'].inputs.text,seen[index].positive);
  assert.equal(submitted.graph['3'].inputs.text,seen[index].negative);
  assert.equal(result.items[index].imagePreflight.promptExpertReview.executionRequestHash,graphSignature(seen[index]));
  assert.equal(result.items[index].imagePreflight.promptExpertReview.claudeReview.model,'gemini-test');
  assert.deepEqual(result.items[index].remote.input,result.items[index].input);
  assert.deepEqual(result.items[index].remote.modelExecution.promptSource,{
   compilerVersion:result.items[index].input.promptCompilerVersion,skills:[]
  });
  assert.equal(result.items[index].imagePreflight.promptExpertReview.sourceSnapshot.skillIds,undefined);
 }
 assert(result.items[1].evidence?.promptExpertReview);
 for(const [index,item] of result.items.entries()){
  assert.deepEqual(item.modelCalls.map(call=>call.requestId),['翻译-'+(index+1),'审核-'+(index+1)]);
  assert.equal(item.imagePreflight?.modelCalls,undefined);
 }
});

test('镜头图片记录送入生成节点的预设技能，纯资产图不继承计划技能',async t=>{
 const f=fixture(t);
 const input=f.plan();
 const planned=input.creativePreset.skills;
 assert(planned.length>0);
 const events=[];
 const ctx={remote:(id,remote)=>events.push({id,remote:structuredClone(remote)})};
 await f.generator.image(input,ctx);
 assert(!f.calls.submits[0].graph['2'].inputs.text.includes('本阶段制作技能'));
 assert.deepEqual(events.at(-1).remote.modelExecution.promptSource,{compilerVersion:input.promptCompilerVersion,skills:[]});

 const {assetDefinition,...shotInput}=input;
 await f.generator.image({...shotInput,target:{kind:'shot'}},ctx);
 assert.match(f.calls.submits[1].graph['2'].inputs.text,/本阶段制作技能/);
 assert.deepEqual(events.at(-1).remote.modelExecution.promptSource,{
  compilerVersion:input.promptCompilerVersion,skills:planned.map(({id,version})=>({id,version})),
  presetId:input.creativePreset.id,presetVersion:input.creativePreset.version,presetInput:'direct'
 });
});

test('SDXL翻译回执保存实际技能，生图审核拒绝后仍能核对原请求',async t=>{
 const {Providers}=require('../server/providers.cjs');
 const {createHash}=require('node:crypto');
 const f=fixture(t,{storyImagePromptLanguage:'english',baseUrl:'http://127.0.0.1:11434',model:'local-translator',textProtocol:'ollama'});
 const provider=new Providers(f.store);
 const bodies=[];
 provider.request=async(url,options)=>{
  assert.equal(url,'http://127.0.0.1:11434/api/chat');
  bodies.push(options.body);
  return {json:async()=>({id:'sdxl-translation-'+bodies.length,message:{content:JSON.stringify({prompt:'A white cabinet.',negativePrompt:'Plants.'})}})};
 };
 f.providers.text=provider.text.bind(provider);
 imageReviewer(f,()=> '图片构图未过审');
 const assetInput=f.plan(),{assetDefinition,...shotInput}=assetInput;
 const skills=shotInput.creativePreset.skills.map(({id,version})=>({id,version}));
 assert(skills.length>0);
 for(const [index,input] of [assetInput,{...shotInput,target:{kind:'shot'}}].entries()){
  await assert.rejects(
   f.runtime.run('story-image','draft',{},ctx=>f.generator.image(input,{...ctx,assertImageSource(){}})),
   /图片构图未过审/
  );
  const body=bodies[index];
  assert.equal(JSON.parse(body).messages.at(-1).content.includes('本阶段制作技能'),index===1);
  const [translation]=f.store.data.runs[0].checkpoint.modelCalls;
  assert.equal(translation.phase,'returned');
  assert.equal(translation.requestId,'sdxl-translation-'+(index+1));
  assert.equal(translation.requestHash,createHash('sha256').update(body).digest('hex'));
  assert.equal(translation.promptSource.compilerVersion,'sdxl-translation-v2');
  assert.equal(translation.promptSource.stage,'image-translation');
  assert.deepEqual(translation.promptSource.skills,index===1?skills:[]);
  assert.equal(translation.promptSource.presetInput,'translation-source');
 }
 assert.equal(f.calls.submits.length,0);
});

test('SDXL局部重绘拒绝后不会准备或上传参考图，也不会提交生成',async t=>{
 const f=fixture(t),input=f.plan(),reference=f.reference(),info=f.info;
 input.references=[reference];
 input.imageEditRegion={x:.2,y:.2,width:.2,height:.2};
 f.generator.comfy.json=async()=>({...info(),VAEEncodeForInpaint:{},LoadImageMask:{},ImageScale:{},ImageCompositeMasked:{}});
 f.generator.preparePrimary=async()=>assert.fail('拒绝后不应准备参考图');
 imageReviewer(f,execution=>{
  assert.match(execution.positive,/局部重绘目标/);
  assert.match(execution.negative,/rectangular patch/);
  assert.deepEqual(execution.region,input.imageEditRegion);
  return '选区要求互相矛盾';
 });
 await assert.rejects(f.generator.image(input,{assertImageSource(){}}),/选区要求互相矛盾/);
 assert.equal(f.calls.uploads.length,0);
 assert.equal(f.calls.submits.length,0);
});

for(const change of ['审核拒绝','首帧变动','换审核模型','换视频路线','取消'])test('H3首帧'+change+'时不上传也不提交',async t=>{
 const f=fixture(t),reference=f.reference(),controller=new AbortController();
 const file=f.store.asset(reference.assetId).path;
 await require('../server/media.cjs').runProcess(f.generator.media.binaries().ffmpeg,[
  '-v','error','-y','-f','lavfi','-i','color=blue:s=64x112','-frames:v','1','-update','1',file
 ]);
 const input={prompt:'窗边的人拿起一本书',aspect:'9:16',duration:4,image:{assetId:reference.assetId}};
 let reviewed=false;
 imageReviewer(f,execution=>{
  reviewed=true;
  assert.equal(execution.mode,'first-frame');
  assert.match(execution.prompt,/窗边的人拿起一本书/);
  assert.equal(execution.references[0].assetId,reference.assetId);
  assert.match(execution.references[0].prepared.sha256,/^[a-f0-9]{64}$/);
  if(change==='首帧变动')fs.writeFileSync(file,'改过的首帧');
  if(change==='换审核模型')f.store.data.settings.provider.textRoles.review.model='other';
  if(change==='换视频路线')f.store.data.settings.provider.storyVideoProtocol='comfy-wan22';
  if(change==='取消')controller.abort();
  return change==='审核拒绝'?'镜头动作冲突':null;
 });
 await assert.rejects(f.generator.video(input,{assertVideoSource(){},signal:controller.signal}),/镜头动作冲突|参考图片|配置|abort/i);
 assert(reviewed);
 assert.equal(f.calls.uploads.length,0);
 assert.equal(f.calls.submits.length,0);
});

for(const change of ['图片文件','审核模型','取消'])test('云端参考图预审中变更'+change+'时不提交图片',async t=>{
 const f=fixture(t,{storyImageProtocol:'compatible',storyImageModel:'cloud-a',storyImageBaseUrl:'https://image.invalid/v1'}),input=f.plan(),reference=f.reference(),controller=new AbortController();
 input.references=[reference];
 imageReviewer(f,execution=>{
  assert.match(execution.positive,/Reference images in order: scene 参考场景/);
  assert.deepEqual(execution.references.map(row=>[row.assetId,row.used]),[['reference',true]]);
  if(change==='图片文件')fs.writeFileSync(f.store.asset('reference').path,'不同参考字节');
  if(change==='审核模型')f.store.data.settings.provider.textRoles.review.model='different';
  if(change==='取消')controller.abort();
 });
 await assert.rejects(f.generator.image(input,{signal:controller.signal,assertImageSource(){},remote(){assert.fail('从未开始提交');}}),/参考图片|审核模型|abort/i);
 assert.equal(f.calls.headers.length,0);
 assert.equal(f.calls.requests.length,0);
});

test('缺省或空局部负向保持原SDXL文生图与图生图的固定签名',()=>{
 const text=imageGraph({prompt:'fixed baseline',seed:42}),guided=imageGraph({prompt:'fixed baseline',seed:42,image:'reference.png'});
 assert.equal(graphSignature(text),'2f1a50d1a019f203684444cb3a7aeb87edbb2f4614b00e41ed9b2841ce9384cd');
 assert.equal(graphSignature(guided),'7c159c9493c67e210d5391ac04bc6e94ba89c0b2c26c45fe061b605df3f8132a');
 assert.deepEqual(imageGraph({prompt:'fixed baseline',seed:42,negativePrompt:''}),text);
 assert.deepEqual(imageGraph({prompt:'fixed baseline',seed:42,image:'reference.png',negativePrompt:'  '}),guided);
});

test('局部负向只追加旧系统负向，不改正向、采样、参考与其他节点',()=>{
 const base=imageGraph({prompt:'A full white cabinet and entrance door',image:'reference.png',seed:91,denoise:.38}),before=structuredClone(base);
 const graph=imageGraph({prompt:'A full white cabinet and entrance door',image:'reference.png',seed:91,denoise:.38,negativePrompt:'potted plants, keys'});
 assert.equal(graph['3'].inputs.text,before['3'].inputs.text+', potted plants, keys');
 graph['3'].inputs.text=before['3'].inputs.text;assert.deepEqual(graph,before);assert.deepEqual(base,before);
 assert.throws(()=>imageGraph({prompt:'scene',negativePrompt:{text:'invalid'}}),/需为字符串/);
});

test('图片计划白名单深冻结，只记录有效配方与清洁路由且不含密钥或文本配置',()=>{
 const config={storyImageArchitecture:'z-image-turbo',storyImageBaseUrl:'http://127.0.0.1:8188/',apiKey:'private-key',model:'private-text-model',storyImageZClip:'clip-a'},plan=createImageGenerationPlan(config);
 assert(Object.isFrozen(plan));assert(Object.isFrozen(plan.weights));assert(Object.isFrozen(plan.missing));
 config.storyImageZClip='clip-b';assert.equal(plan.weights.clip,'clip-a');assert.equal(plan.baseUrl,'http://127.0.0.1:8188');assert.equal(plan.model,Z_IMAGE_DEFAULTS.storyImageZUnet);
 assert(!JSON.stringify(plan).includes('private-'));assert.match(plan.configHash,/^[a-f0-9]{64}$/);
 for(const suffix of ['?api_key=route-secret','#route-secret'])assert.throws(()=>createImageGenerationPlan({storyImageProtocol:'compatible',storyImageBaseUrl:'https://example.invalid/v1'+suffix}),e=>/图片服务地址/.test(e.message)&&!e.message.includes('route-secret'));
 assert.throws(()=>createImageGenerationPlan({storyImageProtocol:'compatible',storyImageBaseUrl:'https://user:route-secret@example.invalid/v1'}),e=>!e.message.includes('route-secret'));
});

test('缺配置计划保留空模型与缺项，实际云请求仍拒绝且不发网络请求',async t=>{
 const f=fixture(t,{storyImageProtocol:'compatible'}),input=f.plan();
 assert.equal(input.generationPlan.state,'unconfigured');assert.equal(input.generationPlan.model,'');assert.deepEqual(input.generationPlan.missing,['model','baseUrl']);assert.equal(input.promptCompilation.model.name,'');
 await assert.rejects(f.generator.image(input));assert.equal(f.calls.requests.length,0);assert.equal(f.calls.submits.length,0);
 assert.equal(fs.readdirSync(f.root).filter(name=>name.startsWith('.story-')).length,0);
});

test('Studio新图片审计使用SDXL、Z-Image和兼容协议各自的具体计划模型',t=>{
 for(const [provider,name,protocol,architecture]of [[{storyImageModel:'custom-a'},'custom-a','comfy','sdxl'],[{storyImageArchitecture:'z-image-turbo',storyImageModel:'ignored-checkpoint'},Z_IMAGE_DEFAULTS.storyImageZUnet,'comfy','z-image-turbo'],[{storyImageProtocol:'compatible',storyImageModel:'cloud-image',storyImageBaseUrl:'https://image.invalid/v1'},'cloud-image','compatible','']]){
  const f=fixture(t,provider),input=f.plan();assert.deepEqual(input.promptCompilation.model,{name,protocol,architecture});assert.equal(input.generationPlan.state,'configured');assert.equal(f.store.data.runs.length,0);assert.equal(f.calls.submits.length,0);
  assert.equal(input.promptExpertReview.qualityGate.passed,false);assert(!Object.hasOwn(input,'modelExecution'));assert(!JSON.stringify(input.promptCompilation).includes('image.invalid'));
 }
});

test('计划后修改模型协议路由架构或参考设置，首次生成副作用前拒绝',async t=>{
 for(const change of [{storyImageModel:'custom-a'},{storyImageProtocol:'compatible'},{storyImageBaseUrl:'http://127.0.0.1:8189'},{storyImageArchitecture:'z-image-turbo'},{storyImageReferenceFit:'cover'},{storyImageDenoise:.3},{storyImagePromptLanguage:'english'}]){
  const f=fixture(t),input=f.plan(),before=structuredClone(input);Object.assign(f.store.data.settings.provider,change);
  await assert.rejects(f.generator.image(input),e=>e.configurationChanged===true&&e.stopBatch===true);
  assert.equal(f.calls.queries.length,0);assert.equal(f.calls.requests.length,0);assert.equal(f.calls.submits.length,0);assert.deepEqual(input,before);assert.deepEqual(fs.readdirSync(f.root),[]);
 }
});

test('异步预检期间原地修改模型或Z编码器配方，不混用旧计划继续提交',async t=>{
 for(const [provider,change]of [[{}, {storyImageModel:'custom-a'}],[{storyImageArchitecture:'z-image-turbo'},{storyImageZClip:'changed-clip'}],[{storyImageArchitecture:'z-image-turbo'},{storyImageZVae:'changed-vae'}]]){
  const f=fixture(t,provider),input=f.plan();f.generator.comfy.json=async()=>{Object.assign(f.store.data.settings.provider,change);return f.info();};
  await assert.rejects(f.generator.image(input),e=>e.configurationChanged===true);assert.equal(f.calls.uploads.length,0);assert.equal(f.calls.submits.length,0);
 }
});

test('参考准备上传或建立观察连接期间切换配置，最终模型提交前停止',async t=>{
 for(const phase of ['prepare','upload','observe']){
  const f=fixture(t),input=f.plan(),reference=f.reference();input.references=[reference];
  f.generator.preparePrimary=async ref=>{if(phase==='prepare')f.store.data.settings.provider.storyImageModel='custom-a';return ref.path;};
  const upload=f.generator.comfy.upload;f.generator.comfy.upload=async(...args)=>{const result=await upload(...args);if(phase==='upload')f.store.data.settings.provider.storyImageBaseUrl='http://127.0.0.1:8189';return result;};
  f.generator.comfy.observe=async()=>{if(phase==='observe')f.store.data.settings.provider.storyImageModel='custom-a';return {bind(){},close(){}};};
  await assert.rejects(f.generator.image(input),e=>e.configurationChanged===true);assert.equal(f.calls.submits.length,0);if(phase==='prepare')assert.equal(f.calls.uploads.length,0);
 }
});

test('云端等待授权头期间切换地址或模型，最终请求前拒绝且不登记提交',async t=>{
 for(const change of [{storyImageModel:'cloud-b'},{storyImageBaseUrl:'https://other.invalid/v1'}]){
  const f=fixture(t,{storyImageProtocol:'compatible',storyImageModel:'cloud-a',storyImageBaseUrl:'https://image.invalid/v1'}),input=f.plan(),events=[];
  f.providers.headers=async()=>{Object.assign(f.store.data.settings.provider,change);return {Authorization:'Bearer header-secret'};};
  await assert.rejects(f.generator.image(input,{remote:(...args)=>events.push(args)}),e=>e.configurationChanged===true);assert.equal(f.calls.requests.length,0);assert.equal(events.length,0);
 }
});

test('最终校验后发生设置切换，实际请求仍用原快照且提交凭据不冒充回报',async t=>{
 const f=fixture(t),input=f.plan(),events=[];
 await f.generator.image(input,{remote:(id,remote)=>{events.push({id,remote:structuredClone(remote)});if(!id)f.store.data.settings.provider.storyImageModel='custom-b';}});
 assert.equal(f.calls.submits.length,1);assert.equal(f.calls.submits[0].graph['1'].inputs.ckpt_name,DEFAULT_CHECKPOINT);assert.equal(f.calls.submits[0].base,input.generationPlan.baseUrl);
 assert.equal(events[0].remote.modelExecution.phase,'submitting');assert.equal(events[1].remote.modelExecution.phase,'accepted');assert.equal(events[1].remote.modelExecution.promptId,events[1].id);
 assert.equal(events[1].remote.modelExecution.planHash,input.generationPlan.configHash);assert.equal(events[1].remote.modelExecution.compilationHash,input.promptCompilation.inputHash);assert.equal(events[1].remote.modelExecution.submittedModel,DEFAULT_CHECKPOINT);assert(!Object.hasOwn(events[1].remote.modelExecution,'returnedModel'));assert(!Object.hasOwn(events[1].remote.modelExecution,'modelExecuted'));
});

test('新图片提交图的模型或路由不符，不能用计划名称掩盖真实请求',async t=>{
 const f=fixture(t),input=f.plan();f.generator.comfy.observe=async remote=>{remote.graph['1'].inputs.ckpt_name='custom-b';return {bind(){},close(){}};};
 await assert.rejects(f.generator.image(input),/提交图或路由/);assert.equal(f.calls.submits.length,0);
});

test('英文SDXL显式v2透传正负条件，批次unknown仍保持三份冻结输入一致',async t=>{
 const f=fixture(t,{storyImagePromptLanguage:'english'});f.generator.comfy.submit=async(base,graph,clientId)=>{f.calls.submits.push({base,graph,clientId});throw Object.assign(Error('隔离回包丢失'),{unknown:true});};
 await assert.rejects(f.studio.generateAssetImages({id:'draft',assetIds:['a','b']}),/回包丢失/);
 const run=f.store.data.runs[0],input=run.parameters.input;
 assert.equal(run.status,'unknown');assert.deepEqual(run.parameters.batchItems.map(i=>i.status),['unknown','skipped']);assert.equal(f.calls.submits.length,1);
 assert.equal(hash(input),hash(run.parameters.batchItems[0].input));assert.equal(hash(input),hash(run.remote.input));assert(!Object.hasOwn(input,'imagePromptCompilation'));
 assert.equal(run.remote.imagePromptCompilation.version,2);assert.equal(run.remote.graph['2'].inputs.text,run.remote.imagePromptCompilation.prompt);assert(run.remote.graph['3'].inputs.text.endsWith(', '+run.remote.imagePromptCompilation.negativePrompt));
 assert.deepEqual(f.calls.text[0].options.schema.required,['prompt','negativePrompt']);assert.equal(run.remote.modelExecution.phase,'submitting');assert.equal(run.remote.modelExecution.submittedModel,DEFAULT_CHECKPOINT);assert.equal(run.remote.graphSha256,graphSignature(run.remote.graph));assert.equal(input.promptExpertReview.qualityGate.passed,false);
});

test('批次前项接受后切换图片配置，未提交后项失败并停止余项，不修改冻结配方',async t=>{
 const f=fixture(t),wait=f.generator.waitComfy;f.generator.waitComfy=async(...args)=>{const material=await wait(...args);f.store.data.settings.provider.storyImageModel='custom-b';return material;};
 await assert.rejects(f.studio.generateAssetImages({id:'draft',assetIds:['a','b','c']}),/图片配置/);
 const run=f.store.data.runs[0];assert.deepEqual(run.parameters.batchItems.map(i=>i.status),['succeeded','failed','skipped']);assert.equal(f.calls.submits.length,1);assert(run.parameters.batchItems.every(i=>i.input.generationPlan.model===DEFAULT_CHECKPOINT));
});

test('云端JSON和真实FormData请求分别登记请求模型与可选服务回报，不保存授权头',async t=>{
 for(const withReference of [false,true]){
  const f=fixture(t,{storyImageProtocol:'compatible',storyImageModel:'cloud-a',storyImageBaseUrl:'https://image.invalid/v1',apiKey:'private-setting-secret'}),input=f.plan(),events=[];if(withReference)input.references=[f.reference()];
  f.providers.request=async(url,options)=>{f.calls.requests.push({url,options});return {json:async()=>({...(withReference?{id:'provider-id',model:'provider-resolved-model'}:{}),data:[{b64_json:Buffer.from('隔离结果').toString('base64')}]})};};
  f.generator.fitImageAndRegister=async(file,original,details)=>{assert(fs.existsSync(file));assert.deepEqual(original,input);return {id:'cloud-output',type:'image',storyGeneration:details};};
  const result=await f.generator.image(input,{remote:(id,r)=>events.push({id,remote:structuredClone(r)})}),request=f.calls.requests[0];
  assert.equal(request.options.headers.Authorization,'Bearer isolated-header-secret');assert.equal(request.url,'https://image.invalid/v1/images/'+(withReference?'edits':'generations'));assert.equal(withReference?request.options.body.get('model'):JSON.parse(request.options.body).model,'cloud-a');
  if(withReference){assert(request.options.body instanceof FormData);assert.equal(request.options.body.getAll('image[]').length,1);assert.equal(result.storyGeneration.modelExecution.returnedModel,'provider-resolved-model');assert.equal(result.storyGeneration.modelExecution.providerRequestId,'provider-id');}
  else{assert(!Object.hasOwn(result.storyGeneration.modelExecution,'returnedModel'));assert.equal(result.storyGeneration.modelExecution.providerRequestId,'');}
  assert.equal(events[0].remote.modelExecution.phase,'submitting');assert.equal(events[1].remote.modelExecution.phase,'completed');assert.equal(events[0].remote.modelExecution.submittedModel,'cloud-a');assert.equal(f.calls.text.length,0);
  assert(!JSON.stringify(events).includes('private-setting-secret'));assert(!JSON.stringify(events).includes('isolated-header-secret'));assert(!JSON.stringify(events).includes('Authorization'));
 }
});

test('英文编译失败或取消不会准备上传参考或提交，生成临时目录清理',async t=>{
 for(const mode of ['invalid-json','missing-negative','provider-failure','cancel']){
  const f=fixture(t,{storyImagePromptLanguage:'english'}),input=f.plan(),controller=new AbortController();input.references=[f.reference()];
  f.generator.preparePrimary=async()=>assert.fail('不应准备参考图');
  f.providers.text=async()=>{if(mode==='provider-failure')throw Error('隔离编译失败');if(mode==='cancel')controller.abort();return {text:mode==='invalid-json'?'invalid':JSON.stringify(mode==='missing-negative'?{prompt:'One cabinet'}:{prompt:'One cabinet',negativePrompt:'plants'})};};
  await assert.rejects(f.generator.image(input,{signal:controller.signal}));assert.equal(f.calls.uploads.length,0);assert.equal(f.calls.submits.length,0);assert.equal(fs.readdirSync(f.root).filter(n=>n.startsWith('.story-')).length,0);
 }
});

test('Z-Image实际提交保留独立权重且不调用SDXL英文编译',async t=>{
 const f=fixture(t,{storyImageArchitecture:'z-image-turbo',storyImagePromptLanguage:'english'}),input=f.plan(),events=[];
 await f.generator.image(input,{remote:(id,r)=>events.push({id,remote:structuredClone(r)})});
 const remote=events.at(-1).remote;assert.equal(remote.graph['1'].inputs.unet_name,Z_IMAGE_DEFAULTS.storyImageZUnet);assert.equal(remote.graph['2'].inputs.clip_name,Z_IMAGE_DEFAULTS.storyImageZClip);assert.equal(remote.graph['3'].inputs.vae_name,Z_IMAGE_DEFAULTS.storyImageZVae);assert.equal(remote.graph['5'].inputs.text,'');assert.equal(f.calls.text.length,0);assert.equal(remote.modelExecution.architecture,'z-image-turbo');assert(!Object.hasOwn(remote,'imagePromptCompilation'));
});

test('历史v1和v2远程图按原ID或原凭据查回，不读新配置不编译不补签',async t=>{
 for(const version of [1,2])for(const knownId of ['', 'original-id']){
  const f=fixture(t),graph=imageGraph({prompt:'Historical original',...(version===2?{negativePrompt:'plants'}:{})}),compilation={version,prompt:'Historical original',...(version===2?{negativePrompt:'plants'}:{})},input={prompt:'历史中文',aspect:'9:16',inputHash:'old-source',promptCompilation:{model:{name:'image'},inputHash:'old-audit'},imagePromptCompilation:compilation};
  const remote={kind:'story-comfy-image-v1',baseUrl:'http://127.0.0.1:8188',clientId:'historical-client',graph,graphSha256:graphSignature(graph),input,mediaKind:'image',model:DEFAULT_CHECKPOINT},before=structuredClone(remote);let discovered=0;
  f.generator.config=()=>assert.fail('旧恢复不读当前配置');f.providers.text=async()=>assert.fail('旧恢复不重新编译');f.generator.comfy.submit=async()=>assert.fail('旧恢复不重新提交');f.generator.comfy.discover=async original=>{discovered++;assert.deepEqual(original,before);return 'original-id';};
  f.generator.waitComfy=async(id,r)=>{assert.equal(id,'original-id');assert.deepEqual(r.input,before.input);assert.deepEqual(r.graph,before.graph);assert.equal(r.graphSha256,before.graphSha256);assert(!Object.hasOwn(r.input,'generationPlan'));assert(!Object.hasOwn(r,'modelExecution'));return {id:'recovered'};};
  await f.generator.recover({remoteId:knownId,remote});assert.equal(discovered,knownId?0:1);assert.deepEqual(remote,before);
 }
});

test('新计划任务accepted后配置改变，恢复仍只查询原图并保留原执行关联',async t=>{
 const f=fixture(t),events=[];await f.generator.image(f.plan(),{remote:(id,r)=>events.push({id,remote:structuredClone(r)})});
 const original=events.at(-1);f.generator.config=()=>assert.fail('查回不重新校验新配置');f.generator.comfy.submit=async()=>assert.fail('不能重交');
 f.generator.waitComfy=async(id,r)=>{assert.equal(id,original.id);assert.deepEqual(r.input,original.remote.input);assert.deepEqual(r.modelExecution,original.remote.modelExecution);assert.equal(r.graphSha256,original.remote.graphSha256);return {id:'recovered'};};
 await f.generator.recover({remoteId:original.id,remote:original.remote});
});

test('真实FFmpeg收片保留v2来源、计划和实际提交关联，内容质量仍未验收',async t=>{
 const f=fixture(t,{storyImagePromptLanguage:'english'}),ppm=Buffer.concat([Buffer.from('P6\n64 48\n255\n'),Buffer.alloc(64*48*3,100)]);
 assert(process.env.FFMPEG_PATH&&fs.existsSync(process.env.FFMPEG_PATH),'必须显式配置现有FFmpeg，不能跳过真实收片');assert(process.env.FFPROBE_PATH&&fs.existsSync(process.env.FFPROBE_PATH));
 f.generator.comfy.request=async()=>({ok:true,arrayBuffer:async()=>ppm});f.generator.waitComfy=async(id,remote)=>f.generator.collectComfy({filename:'isolated.png',type:'output'},id,remote);
 const result=await f.studio.generateImage({id:'draft',assetId:'a'}),run=f.store.data.runs[0],generation=result.material.storyGeneration;
 assert.equal(run.status,'succeeded');assert.equal(generation.qualityAccepted,false);assert.equal(generation.imagePromptCompilation.version,2);assert.equal(generation.imagePromptCompilation.qualityAccepted,false);assert.deepEqual(generation.generationPlan,run.parameters.input.generationPlan);assert.deepEqual(generation.modelExecution,run.remote.modelExecution);assert.deepEqual(result.candidate.modelExecution,generation.modelExecution);assert.equal(generation.promptCompilation.inputHash,run.parameters.input.promptCompilation.inputHash);assert.equal(generation.modelExecution.promptId,run.remoteId);assert.equal(generation.graphSha256,run.remote.graphSha256);assert.match(generation.outputSha256,/^[a-f0-9]{64}$/);assert.equal(result.material.width,768);assert.equal(result.material.height,1344);
 assert.equal(fs.readdirSync(f.root).filter(n=>n.startsWith('.story-')).length,0);
});

test('已预审的图片收片登记审核模型和实际输出哈希，仍等待人工验收',async t=>{
 const f=fixture(t),ppm=Buffer.concat([Buffer.from('P6\n64 48\n255\n'),Buffer.alloc(64*48*3,100)]);
 f.draft.creativePreset={mode:'manual',presetId:'product'};
 const story=f.draft.story;
 story.episodes=[{
  id:'episode',title:'单镜头',text:'已确认的镜头原文。',resultId:'',
  shots:[{
   id:'shot',text:'已确认的镜头原文。',visual:'画面主体',action:'保持静止',camera:'固定镜头',
   sound:'环境声',duration:4,imagePrompt:'单一清晰构图',videoPrompt:'保持静止',assetIds:[],
   images:[],videos:[],selectedImageId:'',selectedVideoId:''
  }]
 }];
 story.episodesSourceHash=hash([story.sourceText,story.episodeCount,story.episodeDuration]);
 imageReviewer(f,()=>null);
 f.generator.comfy.request=async()=>({ok:true,arrayBuffer:async()=>ppm});
 f.generator.waitComfy=async(id,remote)=>f.generator.collectComfy({filename:'isolated.png',type:'output'},id,{...remote,modelExecution:{...remote.modelExecution,phase:'completed'}});
 const result=await f.studio.generateImage({id:'draft',episodeId:'episode',shotId:'shot'});
 const generation=result.material.storyGeneration,review=result.candidate.promptExpertReview;
 assert.equal(review.claudeReview.model,'gemini-test');
 assert.equal(review.executionReceipt.outputHash,generation.outputSha256);
 assert.equal(review.executionReceipt.requestHash,generation.modelExecution.requestHash);
 assert.equal(review.executionReceipt.promptHash,generation.modelExecution.promptHash);
 assert.equal(review.executionReceipt.promptHash,require('node:crypto').createHash('sha256').update(f.calls.submits[0].graph['2'].inputs.text).digest('hex'));
 assert.equal(review.executionReceipt.promptCompilerVersion,generation.modelExecution.promptSource.compilerVersion);
 assert(generation.modelExecution.promptSource.skills.length>0);
 assert.deepEqual(review.executionReceipt.skillSources,generation.modelExecution.promptSource.skills);
 assert.equal(result.candidate.promptCompilation.inputHash,generation.modelExecution.compilationHash);
 assert.equal(review.qualityGate.evidence.manualReview,false);
 assert.equal(review.qualityGate.passed,false);
});

test('提交意图落盘失败时不发模型请求',async t=>{
 const f=fixture(t);await assert.rejects(f.generator.image(f.plan(),{remote:()=>{throw Error('隔离凭据保存失败');}}),/凭据保存失败/);assert.equal(f.calls.submits.length,0);
});
