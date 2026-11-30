const {test}=require('node:test');
const assert=require('node:assert/strict');
const {StoryStudio}=require('../server/story-studio.cjs');
const {Runtime}=require('../server/runtime.cjs');
const {createStory,hash}=require('../server/story-contract.cjs');
const {sourceUnits}=require('../server/story-text-ranges.cjs');

const source='小林在玄关找不到钥匙。\n阿杰指向右侧抽屉。\n小林拿起钥匙走出门。';

function makeFixture(t,{text=source,assets=[]}={}){
 const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'story-continuity-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const draft={id:'draft',title:'连续性隔离稿',confirmed:true,finalText:text,video:{mode:'story',routing:{policy:'manual',kind:'drama'}},creativePreset:{},voice:{},edit:{},cover:{},publish:{},artifacts:{}};
 const storyAssets=structuredClone(assets),responses=[],calls=[],runs=[];
 const store={data:{runs,settings:{provider:{storyVideoProtocol:'comfy-h3',textProtocol:'ollama',textContextTokens:32768,textMaxTokens:8192}}},draft:()=>draft,save(){},asset(){throw Error('隔离测试不应访问素材')}};
 const providers={config:()=>store.data.settings.provider,text:async(system,user,ctx,options)=>{calls.push({system,user,ctx,options});const value=responses.shift();assert(value,'缺少隔离模型响应');return {text:typeof value==='string'?value:JSON.stringify(value),requestId:'continuity-test'};}};
 const runtime=new Runtime(store);runtime.run=async(type,id,parameters,work)=>{const run={id:'run-'+runs.length,type,draftId:id,status:'running',parameters};runs.push(run);try{const result=await work({signal:new AbortController().signal,progress(){}});run.status='succeeded';return result;}catch(error){run.status='failed';throw error;}};
 const studio=new StoryStudio({store,providers,runtime,media:{},generator:{config:()=>store.data.settings.provider}});
 const initial=createStory(draft);initial.episodeDuration=12;initial.episodeCount=1;initial.assets=storyAssets;return {draft,store,studio,providers,responses,calls,runs,initial};
}

async function prepare(f){
 await f.studio.save({id:'draft',story:f.initial,revision:0});
 await f.studio.splitEpisodes({id:'draft'});
 const units=sourceUnits(source);
 f.responses.push({shots:[{endUnit:1},{endUnit:units.length}]});
 f.responses.push({shots:[{endUnit:1,visual:'玄关中小林寻找钥匙',action:'小林翻找口袋，双手未持物',camera:'中景固定',sound:'小林说话并有室内环境声',imagePrompt:'玄关中的小林，灰色长袖衬衫，钥匙不在手中',videoPrompt:'小林从口袋开始寻找钥匙，镜头固定，最后仍未找到'}]});
 f.responses.push({shots:[{endUnit:units.length,visual:'小林拿钥匙走向门口',action:'小林拿起钥匙并走出门',camera:'跟拍',sound:'脚步声与对白',imagePrompt:'同一玄关和同一小林，手里拿一枚钥匙',videoPrompt:'小林从抽屉拿起钥匙后走向门口，镜头跟随'}]});
 const episodeId=f.draft.story.episodes[0].id;await f.studio.splitShots({id:'draft',episodeId});return episodeId;
}

test('逐镜实际请求包含完整集、前后范围、上一镜未验收提案和全量资产设定',async t=>{
 const f=makeFixture(t,{assets:[{id:'person-1',kind:'character',name:'小林',description:'灰色长袖衬衫、短黑发',prompt:'自然写实成年男性',images:[],selectedImageId:''},{id:'hall-1',kind:'scene',name:'玄关',description:'右侧有抽屉和门',prompt:'自然写实家庭玄关',images:[],selectedImageId:''}]});
 const episodeId=await prepare(f),designCalls=f.calls.filter(c=>c.user.includes('连续性上下文：'));
 assert.equal(designCalls.length,2);const first=JSON.parse(designCalls[0].user.match(/连续性上下文：(.+?)\n输入资料：/s)[1]);const second=JSON.parse(designCalls[1].user.match(/连续性上下文：(.+?)\n输入资料：/s)[1]);
 assert.equal(first.source.text,source);assert.equal(first.currentRange.text.trimEnd(),'小林在玄关找不到钥匙。');assert.equal(first.previousRange,null);assert.match(first.nextRange.text,/阿杰指向右侧抽屉/);
 assert.equal(second.previousDesign.qualityAccepted,false);assert.equal(second.previousDesign.origin,'model-proposal');assert.match(second.previousRange.text,/小林在玄关找不到钥匙/);assert.equal(second.nextRange,null);
 assert.deepEqual(second.knownAssets.map(a=>a.description),['灰色长袖衬衫、短黑发','右侧有抽屉和门']);assert.equal(f.draft.story.episodes[0].id,episodeId);
});

test('资产提取请求透传完整镜头字段和已有资产完整设定，且不增加模型调用次数',async t=>{
 const f=makeFixture(t,{assets:[{id:'old-prop',kind:'prop',name:'钥匙',description:'银色单枚钥匙',prompt:'银色金属钥匙',images:[],selectedImageId:''}]});
 const episodeId=await prepare(f);const shotId=f.draft.story.episodes[0].shots[0].id;
 f.responses.push({assets:[{key:'old-prop',kind:'prop',name:'钥匙',description:'银色单枚钥匙',prompt:'银色金属钥匙'}],bindings:[{shotId,assetKeys:['old-prop']},{shotId:f.draft.story.episodes[0].shots[1].id,assetKeys:['old-prop']}]});
 const before=f.calls.length;await f.studio.extractAssets({id:'draft'});const call=f.calls.at(-1),payload=JSON.parse(call.user.match(/输入资料：(.+)$/s)[1]);assert.equal(f.calls.length,before+1);assert.equal(payload.shots[0].imagePrompt,'玄关中的小林，灰色长袖衬衫，钥匙不在手中');assert.equal(payload.shots[0].camera,'中景固定');assert.equal(payload.availableForReuse[0].description,'银色单枚钥匙');assert.equal(payload.availableForReuse[0].prompt,'银色金属钥匙');assert.equal(payload.continuityVersion,1);assert.equal(f.draft.story.assets[0].description,'银色单枚钥匙');assert.equal(episodeId,f.draft.story.episodes[0].id);
});

test('分镜设计期间资产设定变化会返回过期结果且不覆盖新稿',async t=>{
 const f=makeFixture(t,{assets:[{id:'person-1',kind:'character',name:'小林',description:'灰色衬衫',prompt:'成年男性',images:[],selectedImageId:''}]});
 await f.studio.save({id:'draft',story:f.initial,revision:0});await f.studio.splitEpisodes({id:'draft'});const episodeId=f.draft.story.episodes[0].id;const units=sourceUnits(source);f.responses.push({shots:[{endUnit:1},{endUnit:units.length}]});
 let mutated=false;const original=f.providers.text;f.studio.providers.text=async(system,user,ctx,options)=>{const result=await original(system,user,ctx,options);if(!mutated&&user.includes('连续性上下文：')){mutated=true;f.draft.story.assets[0].description='黑色衬衫';}return result;};
 f.responses.push({shots:[{endUnit:1,visual:'玄关中小林寻找钥匙',action:'小林翻找口袋',camera:'中景固定',sound:'室内环境声',imagePrompt:'同一玄关中的小林',videoPrompt:'小林寻找钥匙'}]});
 f.responses.push({shots:[{endUnit:units.length,visual:'小林走向门口',action:'小林走出门',camera:'跟拍',sound:'脚步声',imagePrompt:'同一玄关中的小林',videoPrompt:'小林走向门口'}]});
 const result=await f.studio.splitShots({id:'draft',episodeId});assert.equal(result.stale,true);assert.equal(f.draft.story.episodes[0].shots.length,0);assert.equal(f.draft.story.assets[0].description,'黑色衬衫');
});

test('本地上下文预算不足时在首次请求前拒绝且不调用模型',async t=>{
 const long='内容'.repeat(4000)+'。\n'+'后续内容'.repeat(4000)+'。',f=makeFixture(t,{text:long});f.initial.episodeDuration=4;f.store.data.settings.provider.textContextTokens=512;await f.studio.save({id:'draft',story:f.initial,revision:0});
 await f.studio.splitEpisodes({id:'draft'});const episodeId=f.draft.story.episodes[0].id;await assert.rejects(f.studio.splitShots({id:'draft',episodeId}),/上下文|预算/);assert.equal(f.calls.length,0);assert.equal(f.draft.story.episodes[0].shots.length,0);
});
