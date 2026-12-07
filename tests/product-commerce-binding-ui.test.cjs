const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const vue=require('vue'),sfc=require('@vue/compiler-sfc'),{compile}=require('@vue/compiler-dom'),{renderToString}=require('@vue/server-renderer');
const filename=path.resolve(__dirname,'../src/components/StoryStudio.vue');
const parsed=sfc.parse(fs.readFileSync(filename,'utf8'),{filename}),script=sfc.compileScript(parsed.descriptor,{id:'product-commerce-binding-ui'});
const compiled=script.content.replace(/^import .*;\r?\n/gm,'').replace('export default','return');
const copy=value=>JSON.parse(JSON.stringify(value)),reviewHash='a'.repeat(64),bindingHash='b'.repeat(64);

// 数据、摘要和时间均为隔离夹具；只执行真实界面逻辑，不连接正式 IPC、图片文件或模型。
async function fixture(t,{collected=false,empty=false,withBinding=false}={}){
 const product={url:collected?'https://example.invalid/product':'',sourceRunId:collected?'collect-one':'',title:empty?'':'测试商品',description:'商家提供的商品资料',brand:'测试品牌',sku:'A-1',price:'10',currency:'CNY',specifications:[{name:'材质',value:'商家声明材质'}],assetIds:['image','icon'],selectedIndices:collected?[0]:[],imageRoles:{image:'product',icon:'icon'}};
 const selectedImageId=collected?'remote-image':'image';
 const initial={id:'task',confirmed:true,finalText:'确认剧本',voice:{audioId:''},product,story:{version:1,revision:4,sourceMode:'custom',sourceText:'确认剧本',episodeCount:1,episodeDuration:8,narrationMode:'none',assets:[{id:'prop-one',kind:'prop',name:'真实商品道具',description:'保留实际外观',prompt:'使用原图',selectedImageId,images:[{id:selectedImageId,status:'ready'}]},{id:'character',kind:'character',name:'角色',images:[]},{id:'icon-prop',kind:'prop',role:'icon',name:'图标',selectedImageId:'icon',images:[{id:'icon',status:'ready'}]}],episodes:[]}};
 const draft=vue.ref(initial),state=vue.ref({drafts:[draft.value],runs:collected?[{id:'collect-one',draftId:'task',type:'product-collect',status:'succeeded',output:{sourceUrl:product.url,product:{...copy(product),fetchedAt:'2026-12-01T00:00:00.000Z',images:[{url:'https://example.invalid/item.png',kind:'product'}]}}}]:[],assets:[{id:'image',type:'image',name:'真实商品图',path:'fixture-image.png'},{id:'icon',type:'image',name:'仅图标',path:'fixture-icon.png'},{id:'remote-image',type:'image',name:'页面原图',path:'fixture-remote.png',productSource:{sourceRunId:'collect-one',url:'https://example.invalid/item.png',sha256:'c'.repeat(64)}}],settings:{provider:{}}});
 const calls=[],notices=[],hooks=[],handlers={};let serverStory=copy(initial.story);
 const previewFor=payload=>({
  draftId:payload.id,revision:serverStory.revision,reviewHash,productInputHash:'d'.repeat(64),
  source:payload.sourceChoice.kind==='local-import'?{kind:'local-import',note:payload.sourceChoice.note,declaredUrl:draft.value.product.url,lineage:'unverified'}:{kind:'product-collect',runId:'collect-one',sourceUrl:product.url,fetchedAt:'2026-12-01T00:00:00.000Z',reportHash:'e'.repeat(64)},
  facts:payload.factRefs.map(ref=>({ref,value:ref.startsWith('specifications.')?copy(draft.value.product.specifications[Number(ref.split('.')[1])]):String(draft.value.product[ref]),kind:payload.sourceChoice.kind==='product-collect'?'merchant-claim':'user-statement'})),
  images:payload.imageIds.map(id=>({id,sha256:'c'.repeat(64),role:'product',provenance:id==='remote-image'?{kind:'product-collect',runId:'collect-one',url:'https://example.invalid/item.png'}:{kind:'imported',lineage:'unverified'}})),
  productAsset:{id:payload.productAssetId,selectedImageId:serverStory.assets.find(item=>item.id===payload.productAssetId)?.selectedImageId,identityHash:'f'.repeat(64)}
 });
 const confirmFor=payload=>{
  const preview=previewFor(payload),{reviewHash:ignored,revision,...content}=preview;
  const binding={version:1,...content,reviewedStoryRevision:revision,review:{reviewHash:payload.expectedReviewHash,note:payload.reviewNote||'',confirmedAt:'2026-12-01T00:05:00.000Z'},qualityAccepted:false,bindingHash};
  serverStory={...serverStory,revision:serverStory.revision+1,commerceBinding:binding};return{story:copy(serverStory),binding:copy(binding)};
 };
 const clearFor=payload=>{
  const historyEntry={action:'clear',bindingHash:payload.expectedBindingHash,binding:copy(serverStory.commerceBinding),reason:payload.reason,clearedAt:'2026-12-01T00:10:00.000Z'};
  serverStory={...serverStory,revision:serverStory.revision+1,commerceBindingHistory:[...(serverStory.commerceBindingHistory||[]),historyEntry]};delete serverStory.commerceBinding;
  return{story:copy(serverStory),cleared:true,historyEntry:copy(historyEntry)};
 };
 if(withBinding)confirmFor({id:'task',sourceChoice:{kind:'local-import',note:'隔离样例来源'},productAssetId:'prop-one',imageIds:['image'],factRefs:['title'],expectedReviewHash:reviewHash});
 draft.value.story=copy(serverStory);
 const refresh=async()=>{if(draft.value.id==='task')draft.value.story=copy(serverStory);};
 const studio={draft,state,busy:vue.ref(''),workflowLocked:vue.ref(false),act:async(_,work)=>{try{const value=await work();await refresh();return value;}catch(error){notices.push([error.message,'error']);return undefined;}},refresh,notify:(...args)=>notices.push(args),navigate:()=>{},registerDraftFlusher:()=>()=>{}};
 const call=async(action,payload)=>{calls.push({action,payload:copy(payload)});if(handlers[action])return handlers[action](payload);if(action==='previewStoryProductBinding')return previewFor(payload);if(action==='confirmStoryProductBinding')return confirmFor(payload);if(action==='clearStoryProductBinding')return clearFor(payload);if(action==='saveStory'){serverStory={...copy(payload.story),revision:payload.revision+1};return{story:copy(serverStory)};}throw Error('隔离测试未预期的操作：'+action);};
 const helpers={...await import('../src/story-ui.mjs'),...await import('../src/story-history.mjs'),...await import('../server/shot-localization-view.mjs')};
 // 每例只清理隔离进程内的样例草稿，避免真实恢复逻辑读到前例故意留下的脏稿。
 helpers.storyUiDrafts.delete('task');
 const overrides={...helpers,inject:key=>key==='studio'?studio:null,onBeforeUnmount:fn=>hooks.push(fn),call,mediaUrl:id=>'/fixture-media/'+encodeURIComponent(id)};
 const names=Object.keys(script.imports),values=names.map(name=>overrides[name]??vue[name]??{}),scope=vue.effectScope();
 const component=new Function('StorySplitHistory',...names,'setTimeout','clearTimeout',compiled)({},...values,()=>1,()=>{}),vm=scope.run(()=>component.setup({productMode:false},{expose(){}}));
 t.after(()=>{scope.stop();helpers.storyUiDrafts.delete('task');});
 function select(){vm.commerceSourceKind.value=collected?'product-collect':'local-import';vm.commerceSourceNote.value='隔离样例来源，未核验';vm.commerceProductAssetId.value='prop-one';vm.commerceImageIds.value=[selectedImageId];vm.commerceFactRefs.value=['title','specifications.0'];vm.commerceReviewNote.value='只核对本次资料，不是检测结论';}
 return{vm,draft,state,studio,calls,notices,handlers,select,previewFor,confirmFor,clearFor,hooks,getServerStory:()=>serverStory};
}
async function renderPanel(f){
 const start=parsed.descriptor.template.content.indexOf('<details v-if="!props.productMode&&!story.productIntroduction"'),end=parsed.descriptor.template.content.indexOf('<CreativePresets',start);
 assert(start>=0&&end>start);
 const render=new Function('Vue',compile(parsed.descriptor.template.content.slice(start,end),{mode:'function',prefixIdentifiers:true}).code)(vue);
 return renderToString(vue.createSSRApp({setup:()=>({...f.vm,mediaUrl:id=>'/fixture-media/'+id}),render}));
}
function deferred(){let resolve;const promise=new Promise(done=>resolve=done);return{promise,resolve};}

test('真实面板与整份工作台模板可编译，空资料初次进入没有红错且保持折叠',async t=>{
 const f=await fixture(t,{empty:true}),html=await renderPanel(f);
 assert.deepEqual(parsed.errors,[]);assert.deepEqual(sfc.compileTemplate({id:'commerce',filename,source:parsed.descriptor.template.content}).errors,[]);
 assert.match(html,/商品短剧/);assert.match(html,/未核对/);assert.doesNotMatch(html,/role="alert"/);assert.doesNotMatch(html,/<details[^>]*\sopen(?:[ =>])/);
 assert.match(html,/来源未核验/);assert.equal(f.calls.length,0);assert.equal(f.vm.commercePreview.value,null);
});

test('本地来源预览只发引用，未明确确认不写绑定，确认内部带服务器摘要与版本',async t=>{
 const f=await fixture(t);f.select();await f.vm.previewCommerceBinding();
 assert.equal(f.calls.length,1);assert.equal(f.calls[0].action,'previewStoryProductBinding');
 assert.deepEqual(f.calls[0].payload,{id:'task',sourceChoice:{kind:'local-import',note:'隔离样例来源，未核验'},productAssetId:'prop-one',imageIds:['image'],factRefs:['title','specifications.0']});
 assert.equal(f.vm.story.value.commerceBinding,undefined);await f.vm.confirmCommerceBinding();assert.equal(f.calls.length,1);
 const html=await renderPanel(f);assert.match(html,/本地导入 · 来源未核验/);assert.match(html,/用户资料，未经检测/);assert.match(html,/放大原图/);assert.match(html,/待核对商品来源图/);
 f.vm.commerceAcknowledged.value=true;await f.vm.confirmCommerceBinding();
 const payload=f.calls.find(item=>item.action==='confirmStoryProductBinding').payload;
 assert.equal(payload.expectedReviewHash,reviewHash);assert.equal(payload.revision,4);assert.equal(payload.reviewNote,'只核对本次资料，不是检测结论');
 assert.equal(Object.hasOwn(payload,'bindingHash'),false);assert.equal(f.vm.story.value.revision,5);assert.equal(f.vm.story.value.commerceBinding.bindingHash,bindingHash);
 assert.equal(f.vm.commercePreview.value,null);assert.equal(f.vm.commerceBindingLabel.value,'已保存绑定，服务端仍会复核');assert(f.notices.some(item=>item[0]==='商品来源绑定已保存'));
 assert.match(await renderPanel(f),/服务端核对时间/);
});

test('同稿有效采集可预览，商家声明与本地混用图片均不升级为检测事实',async t=>{
 const f=await fixture(t,{collected:true});f.select();f.vm.commerceImageIds.value=['remote-image','image'];
 await f.vm.previewCommerceBinding();assert(f.vm.commercePreview.value);
 assert.equal(f.vm.commercePreview.value.value.facts[0].kind,'merchant-claim');
 assert.equal(f.vm.commerceAllImages.value.find(item=>item.id==='image').provenance,'本地导入 · 来源关系未核验');
 const html=await renderPanel(f);assert.match(html,/商家声明，未经检测/);assert.match(html,/本地图片，来源关系未核验/);
 assert.equal(f.calls.length,1);
});

for(const invalid of ['跨稿采集','失效采集','链接变化','本地沿用采集','图标','角色冒充道具','图标道具','道具图未勾选','道具图未选用'])test('预览守卫拒绝'+invalid+'且不调用接口',async t=>{
 const collected=['跨稿采集','失效采集','链接变化','本地沿用采集'].includes(invalid),f=await fixture(t,{collected});f.select();
 if(invalid==='跨稿采集')f.state.value.runs[0].draftId='other';
 if(invalid==='失效采集')f.state.value.runs[0].output.stale=true;
 if(invalid==='链接变化')f.draft.value.product.url='https://example.invalid/changed';
 if(invalid==='本地沿用采集')f.vm.commerceSourceKind.value='local-import';
 if(invalid==='图标')f.vm.commerceImageIds.value=['icon'];
 if(invalid==='角色冒充道具')f.vm.commerceProductAssetId.value='character';
 if(invalid==='图标道具')f.vm.commerceProductAssetId.value='icon-prop';
 if(invalid==='道具图未勾选'){f.vm.story.value.assets[0].selectedImageId='not-selected';f.vm.story.value.assets[0].images=[{id:'not-selected',status:'ready'}];}
 if(invalid==='道具图未选用')f.vm.story.value.assets[0].images[0].status='candidate';
 assert(f.vm.commerceValidationReason.value);await f.vm.previewCommerceBinding();
 assert.equal(f.calls.length,0);assert(f.vm.commerceError.value);assert.equal(f.vm.commercePreview.value,null);
});

for(const change of ['来源说明','商品道具','选图','资料引用','备注','商品资料','故事编辑','图片元数据','切稿'])test('预览后变化'+change+'立即撤销旧预览及确认勾选',async t=>{
 const f=await fixture(t);f.select();await f.vm.previewCommerceBinding();assert(f.vm.commercePreview.value);f.vm.commerceAcknowledged.value=true;
 if(change==='来源说明')f.vm.commerceSourceNote.value='新的来源';
 if(change==='商品道具')f.vm.commerceProductAssetId.value='character';
 if(change==='选图')f.vm.commerceImageIds.value=[];
 if(change==='资料引用')f.vm.commerceFactRefs.value=['title'];
 if(change==='备注')f.vm.commerceReviewNote.value='新的核对备注';
 if(change==='商品资料')f.draft.value.product.brand='新品牌';
 if(change==='故事编辑')f.vm.story.value.instructions='新要求';
 if(change==='图片元数据')f.state.value.assets[0].path='changed.png';
 if(change==='切稿')f.draft.value={...copy(f.draft.value),id:'other',story:{...copy(f.draft.value.story),sourceText:'另一个任务'}};
 assert.equal(f.vm.commercePreview.value,null);assert.equal(f.vm.commerceAcknowledged.value,false);
 await f.vm.confirmCommerceBinding();assert.equal(f.calls.length,1);
});

test('预览等待期间改资料会拒绝迟到结果，不冒称已核对',async t=>{
 const f=await fixture(t),wait=deferred();f.select();
 f.handlers.previewStoryProductBinding=async payload=>{const value=f.previewFor(payload);await wait.promise;return value;};
 const pending=f.vm.previewCommerceBinding();await new Promise(resolve=>setImmediate(resolve));f.draft.value.product.brand='等待期间的新品牌';wait.resolve();await pending;
 assert.equal(f.vm.commercePreview.value,null);assert.match(f.vm.commerceError.value,/已变化/);assert.equal(f.vm.story.value.commerceBinding,undefined);
});

test('确认等待期间重复点击只提交一次，成功后不再持有旧预览',async t=>{
 const f=await fixture(t),wait=deferred();f.select();await f.vm.previewCommerceBinding();f.vm.commerceAcknowledged.value=true;
 f.handlers.confirmStoryProductBinding=async payload=>{const value=f.confirmFor(payload);await wait.promise;return value;};
 const pending=f.vm.confirmCommerceBinding();await new Promise(resolve=>setImmediate(resolve));await f.vm.confirmCommerceBinding();
 assert.equal(f.calls.filter(item=>item.action==='confirmStoryProductBinding').length,1);wait.resolve();await pending;
 assert.equal(f.vm.story.value.commerceBinding.bindingHash,bindingHash);assert.equal(f.vm.commercePreview.value,null);
});

for(const change of ['切稿','本地编辑'])test('确认等待期间'+change+'不覆盖当前编辑，也不静默重新签署',async t=>{
 const f=await fixture(t),wait=deferred();f.select();await f.vm.previewCommerceBinding();f.vm.commerceAcknowledged.value=true;
 f.handlers.confirmStoryProductBinding=async payload=>{const value=f.confirmFor(payload);await wait.promise;return value;};
 const pending=f.vm.confirmCommerceBinding();await new Promise(resolve=>setImmediate(resolve));
 if(change==='切稿')f.draft.value={...copy(f.draft.value),id:'other',story:{...copy(f.draft.value.story),sourceText:'新任务稿'}};
 else f.vm.story.value.instructions='等待期间本地编辑';
 wait.resolve();await pending;
 assert.equal(f.vm.story.value.commerceBinding,undefined);assert.equal(f.vm.commercePreview.value,null);assert.match(f.vm.commerceError.value,/当前任务或资料已变化/);
 assert.equal(f.calls.filter(item=>item.action==='confirmStoryProductBinding').length,1);
 if(change==='切稿'){assert.equal(f.draft.value.id,'other');assert.equal(f.vm.story.value.sourceText,'新任务稿');}
 else assert.equal(f.vm.story.value.instructions,'等待期间本地编辑');
});

test('服务端来源失效拒绝保留真实原因并撤销预览，不自动重绑',async t=>{
 const f=await fixture(t);f.select();await f.vm.previewCommerceBinding();f.vm.commerceAcknowledged.value=true;
 f.handlers.confirmStoryProductBinding=async()=>{throw Error('商品核对摘要已变化，请重新查看来源与图片');};
 await f.vm.confirmCommerceBinding();assert.match(f.vm.commerceError.value,/商品核对摘要已变化/);assert.equal(f.vm.commercePreview.value,null);assert.equal(f.vm.story.value.commerceBinding,undefined);assert.equal(f.calls.length,2);
});

test('既有核对显示服务端时间和复核边界，资料变化明确提示重新核对',async t=>{
 const f=await fixture(t,{withBinding:true});
 assert.equal(f.vm.commerceBindingLabel.value,'已保存绑定，服务端仍会复核');assert.match(await renderPanel(f),/已保存记录不保证原图文件现在仍未变化/);
 f.draft.value.product.title='改变后的商品';assert.equal(f.vm.commerceBindingLabel.value,'需重新核对');assert.match(f.vm.commerceBindingReason.value,/已变化/);assert.equal(f.calls.length,0);
});

test('返回预览缺少服务器摘要时不能进入确认阶段',async t=>{
 const f=await fixture(t);f.select();f.handlers.previewStoryProductBinding=async payload=>({...f.previewFor(payload),reviewHash:''});
 await f.vm.previewCommerceBinding();assert.equal(f.vm.commercePreview.value,null);assert.match(f.vm.commerceError.value,/完整预览/);
});

for(const missing of ['说明','明确确认','保存当前编辑'])test('解除绑定必须提供'+missing+'且不自动提交',async t=>{
 const f=await fixture(t,{withBinding:true});f.vm.commerceClearReason.value=missing==='说明'?'':'商品图需要重新导入';f.vm.commerceClearAcknowledged.value=missing!=='明确确认';
 if(missing==='保存当前编辑')f.vm.story.value.instructions='尚未保存的编辑';
 await f.vm.clearCommerceBinding();assert.equal(f.calls.length,0);assert(f.vm.story.value.commerceBinding);assert.match(f.vm.commerceError.value,/请先保存/);
});

test('明确解除带当前版本和内部合同摘要，显示服务端历史及失效图重新导入提示',async t=>{
 const f=await fixture(t,{withBinding:true}),revision=f.vm.story.value.revision;
 const html=await renderPanel(f);assert.match(html,/原素材与历史候选保留/);assert.match(html,/重新导入商品图取得新素材ID/);assert.match(html,/旧图不会自动恢复/);
 f.vm.commerceClearReason.value='商品图需重新导入并核对';f.vm.commerceClearAcknowledged.value=true;await f.vm.clearCommerceBinding();
 assert.deepEqual(f.calls.map(item=>item.action),['clearStoryProductBinding']);
 assert.deepEqual(f.calls[0].payload,{id:'task',revision,expectedBindingHash:bindingHash,reason:'商品图需重新导入并核对'});
 assert.equal(f.vm.story.value.commerceBinding,undefined);assert.equal(f.vm.story.value.commerceBindingHistory.length,1);assert.equal(f.vm.story.value.commerceBindingHistory[0].reason,'商品图需重新导入并核对');
 assert.equal(f.vm.commerceBindingLabel.value,'未核对');assert.equal(f.vm.commerceClearAcknowledged.value,false);assert.equal(f.vm.commerceClearReason.value,'');
 assert.match(f.vm.commerceNotice.value,/旧图不会自动恢复/);assert.match(await renderPanel(f),/历史由服务端保留/);
});

test('解除等待期间重复点击只提交一次，不自动建立新绑定',async t=>{
 const f=await fixture(t,{withBinding:true}),wait=deferred();
 f.vm.commerceClearReason.value='重新核对来源';f.vm.commerceClearAcknowledged.value=true;
 f.handlers.clearStoryProductBinding=async payload=>{const value=f.clearFor(payload);await wait.promise;return value;};
 const pending=f.vm.clearCommerceBinding();await new Promise(resolve=>setImmediate(resolve));await f.vm.clearCommerceBinding();
 assert.equal(f.calls.length,1);wait.resolve();await pending;assert.equal(f.vm.story.value.commerceBinding,undefined);assert.equal(f.calls.length,1);
});

test('解除期间切稿不覆盖新稿，原任务结果明确提示查询',async t=>{
 const f=await fixture(t,{withBinding:true}),wait=deferred();
 f.vm.commerceClearReason.value='重新核对来源';f.vm.commerceClearAcknowledged.value=true;
 f.handlers.clearStoryProductBinding=async payload=>{const value=f.clearFor(payload);await wait.promise;return value;};
 const pending=f.vm.clearCommerceBinding();await new Promise(resolve=>setImmediate(resolve));
 f.draft.value={...copy(f.draft.value),id:'other',story:{...copy(f.draft.value.story),sourceText:'保留新任务稿'}};wait.resolve();await pending;
 assert.equal(f.draft.value.id,'other');assert.equal(f.vm.story.value.sourceText,'保留新任务稿');assert.match(f.vm.commerceError.value,/解除结果.*当前任务或编辑已变化/);assert.equal(f.calls.length,1);
});

test('解除被服务端拒绝保留原合同和具体原因，禁止静默重试或重绑',async t=>{
 const f=await fixture(t,{withBinding:true});
 f.vm.commerceClearReason.value='重新核对来源';f.vm.commerceClearAcknowledged.value=true;
 f.handlers.clearStoryProductBinding=async()=>{throw Error('故事版本已变化，请刷新后重新解除商品绑定');};
 await f.vm.clearCommerceBinding();assert.equal(f.vm.story.value.commerceBinding.bindingHash,bindingHash);assert.match(f.vm.commerceError.value,/故事版本已变化/);assert.equal(f.vm.commerceClearAcknowledged.value,false);assert.equal(f.calls.length,1);
});

test('解除不复活失效导入图，旧选图仍阻止来源预览',async t=>{
 const f=await fixture(t,{withBinding:true});
 f.vm.story.value.assets[0].images[0].status='stale';await f.vm.persist();
 f.vm.commerceClearReason.value='全局设定变化，重新导入商品图';f.vm.commerceClearAcknowledged.value=true;await f.vm.clearCommerceBinding();
 assert.equal(f.vm.story.value.assets[0].images[0].status,'stale');
 f.select();const count=f.calls.length;await f.vm.previewCommerceBinding();assert.equal(f.calls.length,count);assert.match(f.vm.commerceError.value,/明确选用/);assert.equal(f.vm.commercePreview.value,null);
});
