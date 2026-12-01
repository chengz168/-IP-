const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createService}=require('./support/licensed-service.cjs');
const sample='收纳并不是把物品全部藏起来。先清点桌面上每天会用到的东西，再按使用频率分类。常用的放在手边，不常用的放进抽屉。先选一个小区域整理，观察拿取是否顺手，再调整分区。保持一个方便执行的习惯，比一次整理所有空间更容易坚持。';
const analysis=()=>({summary:'先澄清误区，再给出操作顺序。',tone:['清晰'],structure:['说明再展示'],strengths:['动作明确'],avoid:['不要夸大'],topicAngles:['桌面整理'],evidence:[{quote:'先选一个小区域整理',point:'提供具体行动顺序'}]});
const roleSettings=()=>({enabled:true,copy:{baseUrl:'https://copy.example.invalid/v1',model:'copy-unit'},review:{baseUrl:'https://review.example.invalid/v1',model:'review-unit'},reasoning:{baseUrl:'https://reasoning.example.invalid/v1',model:'reasoning-unit'}});
const originalItems=()=>[
 {title:'从小区域开始',text:'先清点桌面上每天使用的物品，把常用的放在手边，暂时不用的放进抽屉，再观察拿取是否顺手，慢慢调整分类。'},
 {title:'按使用顺序安排',text:'先观察每天拿取物品的顺序，再清点桌面上的东西，按照使用频率分类，常用的留在手边，慢慢调整自己的分区。'},
 {title:'保留方便的习惯',text:'先选择桌面上的一个小区域，清点每天会用到的物品，按使用频率放好位置，再观察是否顺手，保留方便执行的习惯。'}
];
const optimizedItems=()=>originalItems().map(item=>({...item,text:item.text.replace(/^先/u,'可以先')}));
const topicItems=()=>Array.from({length:5},(_,index)=>({title:'整理选题'+index,angle:'从一个小区域开始'}));
const response=(value,role)=>({text:JSON.stringify(value),finishReason:'stop',requestId:role+'-request',request:{model:role+'-unit',protocol:'compatible',role}});
function fixture(t,{account=false,enabled=true}={}){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'brain-text-roles-')),before=new Set(process.listeners('exit'));
 const profileId='MS4w_Role_Test',url='https://www.douyin.com/user/'+profileId,posts=Array.from({length:28},(_,index)=>({id:String(100+index),url:'https://www.douyin.com/video/'+(100+index),profileId,title:'作品'+index,caption:sample}));
 const profile={id:profileId,name:'账号分工测试',url,posts,discovery:{complete:true,reason:'已到末尾',discoveredCount:28,reportedCount:28,pages:3}};
 const videoParserBrowser={collectProfile:async(_url,{onPage})=>{await onPage(profile);return profile;}};
 const service=createService(root,undefined,account?{videoParserBrowser}:undefined),id=service.store.draft().id;
 const listeners=process.listeners('exit').filter(listener=>!before.has(listener));
 t.after(()=>{for(const listener of listeners)process.removeListener('exit',listener);fs.rmSync(root,{recursive:true,force:true});});
 const provider=service.providers.config();provider.textRoles=roleSettings();provider.textRoles.enabled=enabled;
 const draft=service.store.draft(id);draft.sourceText='保留当前正文';draft.wordLimit=String(originalItems()[0].text.length);
 Object.assign(draft.brain,{sampleText:account?'':sample,mode:'shallow',...(account?{url,profileSource:'caption',profileScope:'all'}:{})});
 service.store.save();
 const calls=[];
 const reply=(role,options)=>{
  if(role==='reasoning')return response(analysis(),role);
  if(role==='copy')return response(options.schema.properties.topics?{topics:topicItems()}:{candidates:originalItems()},role);
  if(role==='review')return response({optimizedText:JSON.stringify({candidates:optimizedItems()}),issues:[],changes:['调整开头语气']},role);
  throw Error('测试中出现未指定角色的模型调用');
 };
 const model=async(system,user,ctx,options)=>{calls.push({system,user,ctx,options});return reply(options.role,options);};
 service.providers.text=model;
 return {s:service,id,root,calls,model,reply};
}
async function prepareCopies(f){
 const brain=(await f.s.invoke('brainStudy',{id:f.id})).brain;
 const topics=(await f.s.invoke('brainTopics',{id:f.id,brainId:brain.id})).topics;
 return {brain,topics,input:{id:f.id,brainId:brain.id,topicId:topics.id,index:0}};
}
function retainOld(f,brain){
 f.s.brains.profile(brain.id).candidates={id:'old-candidates',items:[{title:'旧方案',text:'原来的候选正文'}]};
 return structuredClone(f.s.brains.profile(brain.id));
}

test('IP样本分析走推理，选题走创作，三份候选整体进入审核并保留初稿',async t=>{
 const f=fixture(t),{brain,input}=await prepareCopies(f),result=await f.s.invoke('brainCopies',input);
 assert.deepEqual(f.calls.map(call=>call.options.role),['reasoning','copy','copy','review']);
 assert(f.calls.every(call=>call.options.textRolesSnapshot.enabled));
 assert.deepEqual(result.candidates.items,optimizedItems());
 assert.deepEqual(JSON.parse(result.copyReview.originalText).candidates,originalItems());
 assert.equal(result.copyReview.status,'reviewed');assert.equal(result.copyReview.qualityAccepted,false);
 assert.equal(f.s.brains.profile(brain.id).candidates.id,result.candidates.id);
 assert(f.calls.at(-1).user.includes(sample));assert(f.calls.at(-1).user.includes(originalItems()[0].text));
 assert.equal(f.s.store.draft(f.id).sourceText,'保留当前正文');
});

test('关闭模型分工不新增审核请求，旧本地创作仍可保存',async t=>{
 const f=fixture(t,{enabled:false}),{input}=await prepareCopies(f),result=await f.s.invoke('brainCopies',input);
 assert.deepEqual(f.calls.map(call=>call.options.role),['reasoning','copy','copy']);
 assert.deepEqual(result.candidates.items,originalItems());assert.equal(result.copyReview,undefined);
});

test('Gemini审核错误保留旧候选和豆包完整初稿，不重复提交',async t=>{
 const f=fixture(t),{brain,input}=await prepareCopies(f),before=retainOld(f,brain);
 f.s.providers.text=async(...args)=>{const role=args[3].role;if(role==='review'){f.calls.push({options:args[3]});throw Error('审核服务离线');}return f.model(...args);};
 await assert.rejects(f.s.invoke('brainCopies',input),/审核.*离线/);
 assert.deepEqual(f.s.brains.profile(brain.id),before);
 const run=f.s.store.data.runs[0];assert.equal(run.status,'failed');
 assert.deepEqual(JSON.parse(run.failureOutput.copyReview.originalText).candidates,originalItems());
 assert.equal(f.calls.filter(call=>call.options.role==='review').length,1);
});

test('审核不允许改变候选数量、标题和顺序，旧候选继续保留',async t=>{
 for(const kind of ['count','title','order']){
  const f=fixture(t),{brain,input}=await prepareCopies(f),before=retainOld(f,brain),items=optimizedItems();
  if(kind==='count')items.pop();if(kind==='title')items[0].title='模型擅自更改标题';if(kind==='order')items.reverse();
  f.s.providers.text=async(...args)=>args[3].role==='review'?response({optimizedText:JSON.stringify({candidates:items}),issues:[],changes:[]},'review'):f.model(...args);
  await assert.rejects(f.s.invoke('brainCopies',input),/候选结构|顺序|绑定/);
  assert.deepEqual(f.s.brains.profile(brain.id),before);
 }
});

test('审核后的正文长度仍需符合用户字数目标',async t=>{
 const f=fixture(t),{brain,input}=await prepareCopies(f),before=retainOld(f,brain),items=originalItems().map(item=>({...item,text:'太短。'}));
 f.s.providers.text=async(...args)=>args[3].role==='review'?response({optimizedText:JSON.stringify({candidates:items}),issues:[],changes:[]},'review'):f.model(...args);
 await assert.rejects(f.s.invoke('brainCopies',input),/字数不符合目标/);
 assert.deepEqual(f.s.brains.profile(brain.id),before);
});

test('豆包生成期间改模型配置不再请求审核，过期结果不替换旧候选',async t=>{
 const f=fixture(t),{brain,input}=await prepareCopies(f),before=retainOld(f,brain),start=f.calls.length;
 f.s.providers.text=async(...args)=>{const result=await f.model(...args);f.s.providers.config().textRoles.review.model='changed-review';return result;};
 const result=await f.s.invoke('brainCopies',input);
 assert.equal(result.stale,true);assert.deepEqual(f.s.brains.profile(brain.id),before);
 assert.deepEqual(f.calls.slice(start).map(call=>call.options.role),['copy']);
});

test('Gemini审核期间改模型配置只保留过期记录，不覆盖旧候选',async t=>{
 const f=fixture(t),{brain,input}=await prepareCopies(f),before=retainOld(f,brain);
 f.s.providers.text=async(...args)=>{const result=await f.model(...args);if(args[3].role==='review')f.s.providers.config().textRoles.reasoning.model='changed-reasoning';return result;};
 const result=await f.s.invoke('brainCopies',input);
 assert.equal(result.stale,true);assert.equal(result.copyReview.status,'reviewed');assert.deepEqual(f.s.brains.profile(brain.id),before);
});

test('模型配置变化后拒绝沿用旧选题或选用旧候选，不改当前正文',async t=>{
 const f=fixture(t),{input}=await prepareCopies(f),result=await f.s.invoke('brainCopies',input),start=f.calls.length;
 f.s.providers.config().textRoles.copy.model='changed-copy';
 await assert.rejects(f.s.invoke('brainCopies',input),/配置已变化/);
 await assert.rejects(f.s.invoke('useBrainCopy',{id:f.id,brainId:input.brainId,candidateId:result.candidates.id,index:0}),/配置已变化/);
 assert.equal(f.calls.length,start);assert.equal(f.s.store.draft(f.id).sourceText,'保留当前正文');
});

test('审核过程中停止会保存初稿证据，取消任务且不覆盖旧候选',async t=>{
 const f=fixture(t),{brain,input}=await prepareCopies(f),before=retainOld(f,brain);
 f.s.providers.text=async(...args)=>{const result=await f.model(...args);if(args[3].role==='review')f.s.runtime.cancel(f.s.store.data.runs[0].id);return result;};
 await assert.rejects(f.s.invoke('brainCopies',input),/停止|取消/);
 assert.deepEqual(f.s.brains.profile(brain.id),before);assert.equal(f.s.store.data.runs[0].status,'cancelled');
 assert.deepEqual(JSON.parse(f.s.store.data.runs[0].failureOutput.copyReview.originalText).candidates,originalItems());
});

test('学习期间切换推理模型不会保存过期档案',async t=>{
 const f=fixture(t);
 f.s.providers.text=async(...args)=>{const result=await f.model(...args);f.s.providers.config().textRoles.reasoning.model='changed-reasoning';return result;};
 const result=await f.s.invoke('brainStudy',{id:f.id});
 assert.equal(result.stale,true);assert.equal(f.s.store.data.brains.length,0);assert.equal(f.calls[0].options.role,'reasoning');
});

test('全账号分批走推理角色，不沿用旧本地上下文限制',async t=>{
 const f=fixture(t,{account:true});f.s.providers.config().textContextTokens='512';
 const result=await f.s.invoke('brainStudy',{id:f.id});
 assert.equal(result.brain.collection.complete,true);assert.equal(result.brain.sources.length,28);
 assert.equal(f.calls.length,3);assert(f.calls.every(call=>call.options.role==='reasoning'));
 assert(result.evidence.profileAnalyses.every(record=>JSON.parse(record.textConfiguration).textRoles.reasoning.model==='reasoning-unit'));
});

test('全账号断点分析的缓存按模型分工隔离，换模型后重新分析旧批次',async t=>{
 const f=fixture(t,{account:true});let calls=0;
 f.s.providers.text=async(...args)=>{calls++;if(calls===2)throw Error('第二批推理离线');return f.model(...args);};
 await assert.rejects(f.s.invoke('brainStudy',{id:f.id}),/第二批推理离线/);
 assert.equal(f.s.store.data.runs[0].checkpoint.profileAnalyses.length,1);
 f.s.providers.config().textRoles.reasoning.model='new-reasoning';f.s.providers.text=f.model;
 const start=f.calls.length,result=await f.s.invoke('brainStudy',{id:f.id});
 assert.equal(f.calls.length-start,3);
 assert(result.evidence.profileAnalyses.every(record=>!record.reusedRunId));
 assert.equal(result.brain.collection.complete,true);
});

test('分批分析期间设置变化立即终止，保留采集与原始分析回包',async t=>{
 const f=fixture(t,{account:true});
 f.s.providers.text=async(...args)=>{const result=await f.model(...args);f.s.providers.config().textRoles.reasoning.model='changed';return result;};
 await assert.rejects(f.s.invoke('brainStudy',{id:f.id}),/模型配置已变化/);
 assert.equal(f.calls.length,1);assert.equal(f.s.store.data.brains.length,0);
 assert(f.s.store.data.runs[0].failureOutput.pendingAnalysis.response);
 assert.equal(f.s.store.data.runs[0].checkpoint.profileCollection.samples.length,28);
});

async function reviewedFixture(t){
 const f=fixture(t),file=path.join(f.root,'reference.mp4');fs.writeFileSync(file,'仅用于来源哈希验证的测试字节');
 const asset=f.s.store.addAsset(file),draft=f.s.store.draft(f.id);
 Object.assign(draft.brain,{sampleAssetId:asset.id,sampleText:'',mode:'shallow'});
 f.s.media.probe=async()=>({format:{duration:'10'},streams:[{codec_type:'video'},{codec_type:'audio'}]});
 f.s.providers.transcribe=async()=>({text:sample,segments:[{start:0,end:9,text:sample}]});
 const brain=(await f.s.invoke('brainStudy',{id:f.id})).brain;
 return {...f,brain,input:{id:f.id,brainId:brain.id,revision:brain.revision,segments:[{start:0,end:9,text:sample.replace('再调整分区','然后调整分区')}]}};
}

test('校对后的风格复分析仍走推理角色，保留原始转写',async t=>{
 const f=await reviewedFixture(t),start=f.calls.length,result=await f.s.invoke('brainReview',f.input);
 assert.deepEqual(f.calls.slice(start).map(call=>call.options.role),['reasoning']);
 assert.equal(result.brain.sources[0].media.transcription.text,sample);
 assert.equal(result.brain.sources[0].media.reviewedTranscription.text,f.input.segments[0].text);
});

test('校对复分析期间换角色配置不会覆盖原分析和原转写',async t=>{
 const f=await reviewedFixture(t),before=structuredClone(f.s.brains.profile(f.brain.id));
 f.s.providers.text=async(...args)=>{const result=await f.model(...args);f.s.providers.config().textRoles.reasoning.model='changed';return result;};
 const result=await f.s.invoke('brainReview',f.input);
 assert.equal(result.stale,true);assert.deepEqual(f.s.brains.profile(f.brain.id),before);
});
