const test=require('node:test'),assert=require('node:assert/strict');
const moduleReady=import('../server/edit-title-request.mjs');
const draft=()=>({id:'test',language:'zh',finalText:'把同主题读书卡片归组，再写小标题。',edit:{sourceId:'video',title:'原主标题',subtitle:'原副标题',captions:[{text:'字幕来源'}]}});

test('剪辑标题按已确认文案、改写、原稿、字幕回退，空白不阻断回退',async()=>{
 const m=await moduleReady,d=draft(),before=structuredClone(d);assert.equal(m.editTitleText(d),d.finalText);d.finalText='  ';d.rewrite='改写';d.sourceText='原稿';assert.equal(m.editTitleText(d),'改写');d.rewrite='';assert.equal(m.editTitleText(d),'原稿');d.sourceText='';d.edit.captions=[{text:'  第一句 '},{content:'第二句'},null,{text:' '}];assert.equal(m.editTitleText(d),'第一句\n第二句');assert.equal(before.finalText,'把同主题读书卡片归组，再写小标题。');
 assert.equal(m.canGenerateEditTitle(d),true);d.edit.sourceId='';assert.equal(m.canGenerateEditTitle(d),false);d.video={assetId:'generated'};assert.equal(m.canGenerateEditTitle(d),true);d.edit.captions=[];assert.equal(m.canGenerateEditTitle(d),false);
});
test('视频、字幕回退正文、语言和手工标题变化均阻止迟到覆盖',async()=>{
 const m=await moduleReady;
 for(const change of [d=>d.edit.sourceId='new',d=>d.language='en',d=>d.edit.captions[0].text='改变字幕',d=>d.edit.title='手工修改']){const d=draft();d.finalText='';const before=m.editTitleSignature(d);change(d);assert.notEqual(m.editTitleSignature(d),before);}
 const d=draft(),signature=m.editTitleSignature(d);d.edit.captions[0].text='未使用字幕不影响正文';assert.equal(m.editTitleSignature(d),signature);
});
test('原版剪辑标题提示词保留双行标签和4至8字要求，语言标签按区域回退',async()=>{
 const m=await moduleReady,d=draft(),prompt=m.editTitlePrompt(d);assert(prompt.startsWith('请根据视频文案生成新版灵动剪辑画面上方的双行标题。\n\n要求：\n目标语言：中文\n标题内容都必须使用中文。\n返回格式的字段名仍使用中文，字段值使用目标语言。\n主标题：4-8 个字'));assert(prompt.endsWith(d.finalText+'\n\n只输出：\n主标题：xxx\n副标题：xxx'));assert(!prompt.includes('JSON'));d.language='en-US';assert.equal(m.editTitleLanguage(d),'英语');d.language='zh-HK';assert.equal(m.editTitleLanguage(d),'粤语');d.language='中文';assert.equal(m.editTitleLanguage(d),'中文');
});
test('实际Provider请求使用原版提示正文、温度0.8和300上限，不再混入JSON包装',async()=>{
 const {Providers}=require('../server/providers.cjs'),{generateTitle}=require('../server/title-generation.cjs'),d=draft(),before=JSON.stringify(d),bodies=[],p=new Providers({data:{settings:{provider:{baseUrl:'http://127.0.0.1:11434',model:'test',textProtocol:'ollama',textMaxTokens:'2048'}}}},null,{get:async()=>''});
 p.request=async(url,options)=>{bodies.push(JSON.parse(options.body));return {json:async()=>({message:{content:'主标题：卡片分组技巧\n副标题：笔记更好整理'},done_reason:'stop'})};};
 const result=await generateTitle(p,d,{});assert.equal(bodies.length,1);assert.deepEqual(bodies[0].options,{num_predict:300,temperature:.8});assert.equal(bodies[0].format,undefined);assert.equal(bodies[0].messages[0].content,'');assert.equal(bodies[0].messages[1].content,(await moduleReady).editTitlePrompt(d));assert.equal(result.title,'卡片分组技巧');assert.equal(result.subtitle,'笔记更好整理');assert.equal(result.quality.accepted,false);assert.equal(result.parity.streaming,false);assert.equal(JSON.stringify(d),before);
});
test('模型格式失败保留请求回包，缺视频不发请求，取消不写原稿',async()=>{
 const {generateTitle}=require('../server/title-generation.cjs'),d=draft(),before=JSON.stringify(d);let calls=0;
 const p={config:()=>({baseUrl:'http://127.0.0.1:11434',model:'test'}),text:async()=>{calls++;return {text:'主标题：只有一行',request:{model:'test'}};}};
 await assert.rejects(generateTitle(p,d,{}),e=>e.evidence.rawText==='主标题：只有一行'&&e.evidence.request.model==='test');assert.equal(calls,1);d.edit.sourceId='';await assert.rejects(generateTitle(p,d,{}),/视频或文案/);assert.equal(calls,1);d.edit.sourceId='video';p.text=async()=>{throw new Error('请求已停止');};await assert.rejects(generateTitle(p,d,{}),/已停止/);assert.equal(JSON.stringify(d),before);
});
test('中文标签解析支持全角半角冒号和CRLF，仍拒绝空标题',()=>{
 const {parseTitle}=require('../server/title-generation.cjs');assert.deepEqual(parseTitle('主标题: 卡片归组\r\n副标题：方便复述'),{title:'卡片归组',subtitle:'方便复述'});for(const raw of ['主标题：\n副标题：没有主标题','主标题：只有一行','{错误格式}'])assert.throws(()=>parseTitle(raw));
});

const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createHash}=require('node:crypto');
const sha=value=>createHash('sha256').update(value).digest('hex');
const review=approved=>({approved,score:approved?95:60,issues:[],warnings:[],suggestions:[],summary:approved?'指令符合要求':'需要人工复核'});
const response=(id,body)=>({headers:{get:key=>key==='x-request-id'?id:null},json:async()=>body});

function serviceFixture(t,{enabled=true}={}){
 const {createService}=require('../tests/support/licensed-service.cjs');
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'edit-title-test-'));
 const prior=new Set(process.listeners('exit'));
 const service=createService(root);
 const listener=process.listeners('exit').find(fn=>!prior.has(fn));
 t.after(()=>{if(listener)process.removeListener('exit',listener);fs.rmSync(root,{recursive:true,force:true});});
 Object.assign(service.store.data.settings.provider,{
  baseUrl:'http://127.0.0.1:11434',model:'local-editor',textProtocol:'ollama',textMaxTokens:'2048',
  textRoles:{enabled,review:{baseUrl:'http://127.0.0.1:11435',model:'local-reviewer',protocol:'ollama'}}
 });
 const current=service.store.draft();
 Object.assign(current,draft(),{id:current.id,edit:{...current.edit,...draft().edit}});
 service.store.save();
 const bodies=[];
 service.providers.request=async(url,options,ctx)=>{
  const body=JSON.parse(options.body);
  bodies.push({url,body,hash:sha(options.body)});
  if(body.model==='local-reviewer')return response('review-1',{model:'reviewer-revision',message:{content:JSON.stringify(await fixture.audit(ctx))},done_reason:'stop'});
  return response('title-2',{model:'editor-revision',message:{content:await fixture.generate(ctx)},done_reason:'stop'});
 };
 const fixture={service,id:current.id,bodies,run:()=>service.store.data.runs.find(r=>r.type==='edit-title'),
  invoke:()=>service.invoke('generateEditTitle',{id:current.id}),audit:async()=>review(true),generate:async()=>'主标题：卡片分组技巧\n副标题：笔记更好整理'};
 return fixture;
}

test('第五步正式入口先审核再调用本机生成，两份回执对上实际请求',async t=>{
 const f=serviceFixture(t),out=await f.invoke(),run=f.run();
 assert.deepEqual(f.bodies.map(x=>x.body.model),['local-reviewer','local-editor']);
 assert.match(f.bodies[0].body.messages[1].content,/剪辑主副标题/);
 assert.match(f.bodies[0].body.messages[1].content,/字段值使用目标语言/);
 assert.match(f.bodies[0].body.messages[1].content,/把同主题读书卡片归组/);
 assert.equal(f.bodies[1].body.messages[1].content,(await moduleReady).editTitlePrompt(f.service.store.draft(f.id)));
 assert.deepEqual(run.checkpoint.modelCalls.map(x=>[x.requestId,x.requestHash]),[
  ['review-1',f.bodies[0].hash],['title-2',f.bodies[1].hash]
 ]);
 assert.equal(run.parameters.promptExpertReview.claudeReview.model,'reviewer-revision');
 assert.equal(out.promptExpertReview.executionReceipt.requestHash,f.bodies[1].hash);
 assert.equal(out.promptExpertReview.executionReceipt.outputTextHash,sha(out.rawText));
 assert.deepEqual(out.promptExpertReview.qualityGate.needs,['待人工质量复核']);
 assert.equal(out.quality.accepted,false);
 assert.equal(f.service.store.draft(f.id).edit.title,'原主标题');
 const {stepModelHistory}=await import('../src/workflow-models.mjs');
 const {promptExpertHistory}=await import('../src/prompt-expert-ui.mjs');
 const data=f.service.store.data,d=f.service.store.draft(f.id);
 const cover={id:'cover-title',draftId:d.id,type:'title',status:'succeeded',parameters:{promptExpertReview:{id:'cover-review',stage:'cover'}}};
 const legacy={id:'legacy-title',draftId:d.id,type:'edit-title',status:'succeeded',parameters:{promptExpertReview:{id:'legacy-review',stage:'cover'}}};
 const state={...data,runs:[run,cover,legacy]};
 assert.deepEqual(stepModelHistory(state,d,4).map(x=>x.type),['剪辑主副标题','剪辑主副标题']);
 assert.deepEqual(stepModelHistory(state,d,4)[0].items.map(x=>x.requestId),['review-1','title-2']);
 assert.deepEqual(stepModelHistory(state,d,5).map(x=>x.id),['cover-title']);
 assert.deepEqual(promptExpertHistory(state,d,4).map(x=>x.id),[out.promptExpertReview.id,'legacy-review']);
 assert.deepEqual(promptExpertHistory(state,d,5).map(x=>x.id),['cover-review']);
});

test('审核拒绝、改稿、切模型或取消均阻止本机标题请求并保留原标题',async t=>{
 for(const kind of ['rejected','edited','model-changed','cancelled']){
  const f=serviceFixture(t),draft=f.service.store.draft(f.id);
  f.audit=async()=>{
   if(kind==='rejected')return review(false);
   if(kind==='edited')await f.service.invoke('saveDraft',{...draft,finalText:'等待审核期间修改的文案'});
   if(kind==='model-changed')f.service.store.data.settings.provider.model='different-model';
   if(kind==='cancelled')await f.service.invoke('cancelRun',{id:f.run().id});
   return review(true);
  };
  await assert.rejects(f.invoke(),/审查|已变化|已停止|abort/i,kind);
  const run=f.run();
  assert.equal(run.status,kind==='cancelled'?'cancelled':'failed');
  assert.equal(run.failureOutput.promptExpertReview.stage,'edit');
  assert.equal(f.bodies.length,1,kind);
  assert.equal(f.service.store.draft(f.id).edit.title,'原主标题');
 }
});

test('关闭审核仍记录本机实际调用，生成期间编辑标题时返回过期结果',async t=>{
 const f=serviceFixture(t,{enabled:false});
 f.generate=async()=>{
  const next=structuredClone(f.service.store.draft(f.id));
  next.edit.title='手工标题';
  await f.service.invoke('saveDraft',next);
  return '主标题：模型生成标题\n副标题：不得覆盖原稿';
 };
 const out=await f.invoke();
 assert.equal(out.stale,true);
 assert.equal(out.promptExpertReview.status,'stale');
 assert.deepEqual(f.bodies.map(x=>x.body.model),['local-editor']);
 assert.equal(f.run().checkpoint.modelCalls[0].requestHash,f.bodies[0].hash);
 assert.equal(f.service.store.draft(f.id).edit.title,'手工标题');
});

test('剪辑标题使用所选云端文案角色和对应密钥，不将默认模型当成实际调用',async t=>{
 const f=serviceFixture(t),provider=f.service.store.data.settings.provider;
 provider.textRoles.copy={baseUrl:'https://copy.example.invalid/v1',model:'doubao-fixture',protocol:'compatible'};
 f.service.providers.secrets.getScoped=async scope=>scope==='textCopy'?'fixture-copy-key':'';
 const fixtureRequest=f.service.providers.request;
 let copyRequest;
 f.service.providers.request=async(url,options,ctx)=>{
  if(url.endsWith('/api/chat'))return fixtureRequest(url,options,ctx);
  copyRequest={url,body:JSON.parse(options.body),headers:options.headers};
  return response('cloud-title',{model:'doubao-fixture',choices:[{message:{content:'主标题：卡片分组技巧\n副标题：笔记更好整理'},finish_reason:'stop'}]});
 };
 const out=await f.invoke();
 assert.equal(out.local,false);
 assert.equal(copyRequest.url,'https://copy.example.invalid/v1/chat/completions');
 assert.equal(copyRequest.body.model,'doubao-fixture');
 assert.equal(copyRequest.headers.Authorization,'Bearer fixture-copy-key');
 assert.deepEqual(f.run().checkpoint.modelCalls.map(call=>call.role),['review','copy']);
 assert.equal(f.run().checkpoint.modelCalls[1].requestId,'cloud-title');
});
