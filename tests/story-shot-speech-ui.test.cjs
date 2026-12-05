const {test}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),nodeVm=require('node:vm');
const vue=require('vue'),sfc=require('@vue/compiler-sfc'),{compile}=require('@vue/compiler-dom'),{renderToString}=require('@vue/server-renderer');
const filename=path.resolve(__dirname,'../src/components/StoryShotSpeech.vue');
const clone=value=>JSON.parse(JSON.stringify(value));

async function fixture(t,overrides={}){
 assert(fs.existsSync(filename),'缺少单镜声音组件，无法从镜头明确选择外部画外配音');
 const role={id:'role',kind:'character',name:'小林',voiceReference:{version:1,speakerLabel:'小林',voiceId:'voice-c',sourceSampleId:'source',referenceSampleId:'clip',usage:'timbre-reference'}};
 const props=vue.reactive({draftId:'draft',episodeId:'episode',story:{narrationMode:'none',assets:[role]},shot:{id:'shot',text:'小林：请先看清款式。',duration:5},voices:[{id:'voice-c',name:'C 基准女声'}],media:[{id:'source',type:'audio'},{id:'clip',type:'audio'}],runs:[],provider:{ttsProtocol:'indextts-local',indexttsHome:'E:/models/indextts-2.5'},videoSubmission:null,videoModel:'H3 配置',disabled:false,disabledReason:'',dirty:false,sourceChanged:false,error:'',...overrides});
 const events=[],{descriptor}=sfc.parse(fs.readFileSync(filename,'utf8'),{filename});
 const source=sfc.compileScript(descriptor,{id:'shot-speech-ui'}).content.replace(/^import .*;\r?\n/gm,'').replace('export default','return');
 const helpers=await import('../src/story-ui.mjs'),names=['computed','ref','watch','mediaUrl','storySpeakerLabelCandidates','I'],values=[vue.computed,vue.ref,vue.watch,id=>'media://asset/'+id,helpers.storySpeakerLabelCandidates,{}];
 const scope=vue.effectScope(),component=new Function(...names,source)(...values),vm=scope.run(()=>component.setup(props,{expose(){},emit:(event,...args)=>events.push({event,args:clone(args)})}));
 t.after(()=>scope.stop());await vue.nextTick();return{vm,props,events,descriptor};
}

test('旧稿默认原生对白，选模式与角色不隐式保存，点击保存才发出 soundtrack',async t=>{
 const f=await fixture(t),before=clone(f.props.shot);assert.equal(f.vm.mode.value,'native');assert.equal(f.events.length,0);
 f.vm.mode.value='external-voiceover';f.vm.roleId.value='role';await vue.nextTick();assert.equal(f.events.length,0);assert.deepEqual(clone(f.props.shot),before);
 f.vm.saveChoice();assert.deepEqual(f.events,[{event:'save',args:[{version:1,mode:'external-voiceover',roleAssetId:'role'},{draftId:'draft',episodeId:'episode',shotId:'shot'}]}]);
 f.props.shot.soundtrack={version:1,mode:'external-voiceover',roleAssetId:'role'};await vue.nextTick();f.vm.mode.value='native';f.vm.saveChoice();assert.equal(f.events.at(-1).args[0],null);
 assert.deepEqual(sfc.compileTemplate({id:'shot-speech-ui',filename,source:f.descriptor.template.content}).errors,[]);
});

test('单镜前置错误就近显示，不能用外部配音绕过角色、旁白与模型配置',async t=>{
 const f=await fixture(t);f.vm.mode.value='external-voiceover';await vue.nextTick();assert.match(f.vm.configurationProblem.value,/选择.*角色/);
 f.vm.roleId.value='role';assert.equal(f.vm.configurationProblem.value,'');f.props.story.narrationMode='upstream';assert.match(f.vm.configurationProblem.value,/旁白/);f.vm.saveChoice();assert.equal(f.events.length,0);
 f.props.story.narrationMode='none';f.props.story.productIntroduction={};assert.match(f.vm.configurationProblem.value,/商品介绍/);delete f.props.story.productIntroduction;
 f.props.shot.text='阿杰：另一位角色。';assert.match(f.vm.configurationProblem.value,/原角色/);f.props.shot.text='小林：请先看清款式。';
 delete f.props.story.assets[0].voiceReference;assert.match(f.vm.configurationProblem.value,/声音引用/);
});

test('未保存、不确定运行及当前编辑变化都阻止生成，不自动切换声音方式',async t=>{
 const f=await fixture(t);f.vm.mode.value='external-voiceover';f.vm.roleId.value='role';assert.match(f.vm.generationProblem.value,/保存/);f.vm.generate();assert.equal(f.events.length,0);
 f.props.shot.soundtrack={version:1,mode:'external-voiceover',roleAssetId:'role'};await vue.nextTick();assert.equal(f.vm.generationProblem.value,'');
 f.props.runs=[{id:'unknown-run',draftId:'draft',type:'story-shot-speech',status:'unknown',error:'连接中断，结果待确认',parameters:{input:{episodeId:'episode',shotId:'shot'}}}];assert.match(f.vm.generationProblem.value,/原任务|待确认/);f.vm.generate();assert.equal(f.events.length,0);
 f.props.runs=[];f.props.dirty=true;assert.match(f.vm.generationProblem.value,/保存/);f.props.dirty=false;f.props.provider.ttsProtocol='windows';assert.match(f.vm.generationProblem.value,/IndexTTS/);
 f.props.provider.ttsProtocol='indextts-local';f.vm.generate();assert.deepEqual(f.events.at(-1),{event:'generate',args:[{draftId:'draft',episodeId:'episode',shotId:'shot'}]});assert.equal(f.props.shot.selectedSpeechId,undefined);
});

test('候选展示实际请求模型与时长，失效和超长配音不能选用，选用不等于视频已配音',async t=>{
 const f=await fixture(t);f.props.shot.soundtrack={version:1,mode:'external-voiceover',roleAssetId:'role'};
 f.props.shot.speechCandidates=[{id:'audio',status:'ready',model:'历史候选模型',protocol:'indextts-local',voiceId:'voice-c',speakerLabel:'小林',duration:3.8,qualityAccepted:false},{id:'old',status:'stale',reason:'原句已变化',duration:4},{id:'long',status:'ready',duration:6,model:'IndexTTS-2.5'}];
 f.props.media.push({id:'audio',type:'audio',duration:3.8,speech:{request:{model:'IndexTTS-2.5',protocol:'indextts-local',referenceId:'clip'}}},{id:'old',type:'audio'},{id:'long',type:'audio',duration:6});await vue.nextTick();
 const [ready,stale,long]=f.vm.candidates.value;assert.equal(ready.model,'IndexTTS-2.5');assert.equal(ready.voice,'C 基准女声');assert.equal(ready.duration,3.8);assert.equal(ready.problem,'');assert.match(stale.problem,/原句已变化/);assert.match(long.problem,/超出/);
 f.vm.selectCandidate(stale);f.vm.selectCandidate(long);assert.equal(f.events.length,0);f.vm.selectCandidate(ready);assert.deepEqual(f.events.at(-1),{event:'select',args:['audio',{draftId:'draft',episodeId:'episode',shotId:'shot'}]});assert.equal(f.props.shot.selectedSpeechId,undefined);
 f.props.shot.selectedSpeechId='audio';assert.match(f.vm.selectionSummary.value,/合成/);assert.doesNotMatch(f.vm.selectionSummary.value,/视频已配|口型同步|质量通过/);
 f.props.media=f.props.media.filter(a=>a.id!=='audio');assert.match(f.vm.candidates.value[0].problem,/素材/);
});

test('前端只展示本镜任务的失败和真实进度，清除选用仍通过专门事件',async t=>{
 const f=await fixture(t);f.props.shot.soundtrack={version:1,mode:'external-voiceover',roleAssetId:'role'};f.props.shot.selectedSpeechId='audio';
 f.props.runs=[{id:'other',draftId:'draft',type:'story-shot-speech',status:'failed',error:'其他镜错误',parameters:{input:{episodeId:'episode',shotId:'other'}}},{id:'mine',draftId:'draft',type:'story-shot-speech',status:'failed',error:'配音 6.1 秒超过本镜 5 秒',parameters:{input:{episodeId:'episode',shotId:'shot'}}}];
 assert.equal(f.vm.latestRun.value.id,'mine');assert.match(f.vm.runMessage.value,/6.1/);f.vm.clearSelection();assert.deepEqual(f.events.at(-1),{event:'select',args:['',{draftId:'draft',episodeId:'episode',shotId:'shot'}]});
 f.props.runs[1].status='running';f.props.runs[1].progress=41;assert.equal(f.vm.runProgress.value,41);f.vm.clearSelection();assert.equal(f.events.length,1);
});

test('桌面 IPC 仅开放两个单镜配音动作并原样传递版本，不开放任意动作',async()=>{
 let studio;const calls=[];nodeVm.runInNewContext(fs.readFileSync(path.resolve(__dirname,'../electron/preload.cjs'),'utf8'),{require:name=>{assert.equal(name,'electron');return{contextBridge:{exposeInMainWorld:(_,value)=>studio=value},ipcRenderer:{invoke:(...args)=>{calls.push(args);return Promise.resolve('ok');}},webUtils:{}};}});
 const generation={id:'draft',episodeId:'episode',shotId:'shot',revision:7},selection={...generation,speechId:'audio'};
 await studio.invoke('generateStoryShotSpeech',generation);await studio.invoke('selectStoryShotSpeech',selection);await assert.rejects(studio.invoke('arbitrary'),/不支持/);
 assert.deepEqual(calls,[['studio:invoke','generateStoryShotSpeech',generation],['studio:invoke','selectStoryShotSpeech',selection]]);
});

let studioSequence=0;
async function studioFixture(t,options={}){
 const helpers={...await import('../src/story-ui.mjs'),...await import('../src/story-history.mjs'),...await import('../server/shot-localization-view.mjs')};
 const story={version:1,revision:2,sourceMode:'custom',sourceText:'小林：请先看清款式。',episodeCount:1,episodeDuration:5,narrationMode:'none',assets:[{id:'role',name:'小林',kind:'character',voiceReference:{version:1,speakerLabel:'小林',voiceId:'voice-c',sourceSampleId:'source',referenceSampleId:'clip',usage:'timbre-reference'},images:[{id:'role-image',status:'ready'}],selectedImageId:'role-image'}],episodes:[{id:'episode',title:'配音测试',text:'小林：请先看清款式。',shots:[{id:'shot',text:'小林：请先看清款式。',duration:5,assetIds:['role'],images:[{id:'frame',status:'ready'}],selectedImageId:'frame',videos:[{id:'video',status:'ready'}],selectedVideoId:'video',speechCandidates:[{id:'audio',status:'ready',duration:3.8,model:'IndexTTS-2.5',protocol:'indextts-local',qualityAccepted:false}],selectedSpeechId:''}]}]};
 story.episodesSourceHash=await helpers.storyEpisodeFingerprint(story);
 const id='shot-speech-studio-'+ ++studioSequence,draft=vue.ref({id,voice:{audioId:''},story}),state=vue.ref({drafts:[draft.value],voices:[{id:'voice-c',name:'C 基准女声'}],runs:[],assets:[{id:'role-image',type:'image'},{id:'frame',type:'image'},{id:'video',type:'video'},{id:'source',type:'audio'},{id:'clip',type:'audio'},{id:'audio',type:'audio',duration:3.8}],settings:{provider:{ttsProtocol:'indextts-local',indexttsHome:'E:/models/indextts-2.5',storyVideoProtocol:'comfy-h3'}}}),calls=[];
 let vm;const studio={draft,state,busy:vue.ref(''),workflowLocked:vue.ref(false),act:async(_,work)=>work(),refresh:async()=>{},notify:()=>{},navigate:()=>{},registerDraftFlusher:()=>()=>{}};
 const call=async(action,payload)=>{
  calls.push({action,payload:clone(payload)});
  if(options.call){const result=await options.call(action,payload,{draft,state,vm});if(result)return result;}
  const saved=clone(payload.story||draft.value.story);
  if(action==='saveStory'){saved.revision++;draft.value.story=saved;}
  if(action==='selectStoryShotSpeech'){saved.episodes[0].shots[0].selectedSpeechId=payload.speechId;saved.revision++;draft.value.story=saved;}
  return {story:saved};
 };
 const parentFile=path.resolve(__dirname,'../src/components/StoryStudio.vue'),{descriptor}=sfc.parse(fs.readFileSync(parentFile,'utf8'),{filename:parentFile}),source=sfc.compileScript(descriptor,{id:'shot-speech-studio'}).content.replace(/^import .*;\r?\n/gm,'').replace('export default','return');
 const names=['computed','inject','ref','watch','nextTick','onBeforeUnmount','I','AssetPicker','Modal','StoryModelSettings','StoryImageEdit','StoryVoiceReference','StoryShotSpeech','CreativePresets','call','mediaUrl','setTimeout','clearTimeout',...Object.keys(helpers)],values=[vue.computed,key=>key==='studio'?studio:null,vue.ref,vue.watch,vue.nextTick,()=>{},{},{},{},{},{},{},{},{},call,id=>id,()=>1,()=>{},...Object.values(helpers)];
 const scope=vue.effectScope(),component=new Function('StorySplitHistory','VideoQualityCheck',...names,source)({},{},...values);vm=scope.run(()=>component.setup({productMode:false},{expose(){}}));
 t.after(()=>{scope.stop();helpers.storyUiDrafts.delete(id);});await vue.nextTick();vm.inputFingerprint.value=await helpers.storyEpisodeFingerprint(vm.story.value);await vue.nextTick();return{vm,draft,state,calls,descriptor,id};
}

// 用真实父组件模板取得传参，再渲染子组件按钮；不凭测试自行补一套保存状态。
async function speechPropsFromStudio(f){
 const fragment=f.descriptor.template.content.match(/<StoryShotSpeech\b[^]*?\/>/)?.[0];assert(fragment,'父组件缺少本镜声音入口');let captured;
 const render=new Function('Vue',compile(fragment,{mode:'function',prefixIdentifiers:true}).code)(vue);
 const capture={inheritAttrs:false,setup(_,{attrs}){captured=Object.fromEntries(Object.entries(attrs).map(([key,value])=>[key.replace(/-([a-z])/g,(_,letter)=>letter.toUpperCase()),value]));return()=>vue.h('span');}};
 await renderToString(vue.createSSRApp({components:{StoryShotSpeech:capture},setup:()=>({...f.vm}),render}));return captured;
}
async function renderSpeech(f){
 const render=new Function('Vue',compile(f.descriptor.template.content,{mode:'function',prefixIdentifiers:true}).code)(vue);
 return renderToString(vue.createSSRApp({components:{I:{render:()=>null}},setup:()=>({...vue.toRefs(f.props),...f.vm}),render}));
}
function soundtrackButton(html){const match=html.match(/<button\b([^>]*)>([^<]*(?:声音方式|沿用原生对白)[^<]*)<\/button>/);assert(match,'声音方式保存按钮未渲染');return{disabled:/\bdisabled(?:[\s=>]|$)/.test(match[1]),text:match[2]};}

test('声音方式保存失败真实回显待保存并可重试，其他未保存编辑不丢失',async t=>{
 let refuse=true;const f=await studioFixture(t,{call:async action=>{if(action==='saveStory'&&refuse)throw Error('测试版本冲突：服务器未确认保存');}});
 f.vm.story.value.assets[0].description='用户未保存的角色描述';f.vm.shot.value.visual='用户未保存的构图';
 const child=await fixture(t,await speechPropsFromStudio(f));child.vm.mode.value='external-voiceover';child.vm.roleId.value='role';child.vm.saveChoice();
 await f.vm.saveShotSoundtrack(...child.events.at(-1).args);await vue.nextTick();Object.assign(child.props,await speechPropsFromStudio(f));await vue.nextTick();
 const failedHtml=await renderSpeech(child),failedButton=soundtrackButton(failedHtml);
 assert.equal(failedButton.disabled,false,'保存失败后本镜必须允许重试');assert.doesNotMatch(failedButton.text,/已保存/);assert.match(failedHtml,/当前选择尚未保存/);assert.match(failedHtml,/服务器未确认保存/);
 assert.equal(f.vm.dirty.value,true);assert.equal(f.vm.story.value.assets[0].description,'用户未保存的角色描述');assert.equal(f.vm.shot.value.visual,'用户未保存的构图');assert.equal(f.draft.value.story.episodes[0].shots[0].soundtrack,undefined);
 child.vm.generate();assert.equal(child.events.filter(item=>item.event==='generate').length,0);
 refuse=false;child.vm.saveChoice();await f.vm.saveShotSoundtrack(...child.events.at(-1).args);await vue.nextTick();Object.assign(child.props,await speechPropsFromStudio(f));await vue.nextTick();
 const savedButton=soundtrackButton(await renderSpeech(child));assert.equal(savedButton.text,'声音方式已保存');assert.equal(savedButton.disabled,true);assert.equal(f.vm.dirty.value,false);assert.equal(child.props.error,'');
 assert.deepEqual(f.calls.map(item=>item.action),['saveStory','saveStory']);assert.equal(f.calls[1].payload.story.assets[0].description,'用户未保存的角色描述');assert.equal(f.calls[1].payload.story.episodes[0].shots[0].visual,'用户未保存的构图');
});

test('外部配音恢复原生时保存失败仍可重试，不把本地删除当成已保存',async t=>{
 let refuse=false;const f=await studioFixture(t,{call:async action=>{if(action==='saveStory'&&refuse)throw Error('保存未成功，请重试');}}),context={draftId:f.id,episodeId:'episode',shotId:'shot'};
 await f.vm.saveShotSoundtrack({version:1,mode:'external-voiceover',roleAssetId:'role'},context);refuse=true;
 await f.vm.saveShotSoundtrack(null,context);await vue.nextTick();const child=await fixture(t,await speechPropsFromStudio(f)),button=soundtrackButton(await renderSpeech(child));
 assert.equal(child.vm.mode.value,'native');assert.equal(button.disabled,false,'恢复原生失败后必须可重试');assert.match(button.text,/保存/);assert.match(await renderSpeech(child),/当前选择尚未保存/);
 assert.equal(f.draft.value.story.episodes[0].shots[0].soundtrack.mode,'external-voiceover');child.vm.saveChoice();assert.equal(child.events.at(-1).args[0],null);
});

test('旧镜头保存失败返回后不把专属错误附到已切换的新镜头',async t=>{
 const f=await studioFixture(t,{call:async(action,_,{vm})=>{if(action==='saveStory'){vm.shotId.value='second';await vue.nextTick();throw Error('旧镜头保存失败');}}});
 const expanded=clone(f.vm.story.value);expanded.episodes[0].shots.push({...clone(expanded.episodes[0].shots[0]),id:'second'});f.vm.hydrate(expanded);await vue.nextTick();
 const second=clone(f.vm.story.value.episodes[0].shots[1]);await f.vm.saveShotSoundtrack({version:1,mode:'external-voiceover',roleAssetId:'role'},{draftId:f.id,episodeId:'episode',shotId:'shot'});await vue.nextTick();
 assert.equal(f.vm.shot.value.id,'second');assert.deepEqual(clone(f.vm.shot.value),second);assert.equal(f.vm.shotSpeechError.value,'','旧请求失败不应被标成新镜头的声音保存失败');
});

test('声音模式说明区分切换需重做视频与同模式只换配音',async t=>{
 const f=await fixture(t);f.vm.mode.value='external-voiceover';f.vm.roleId.value='role';await vue.nextTick();const html=await renderSpeech(f);
 assert.doesNotMatch(html,/画面继续使用已选视频/);assert.match(html,/切换[^<]*旧视频[^<]*失效/);assert.match(html,/重新生成并确认[^<]*视频/);assert.match(html,/同一外部[^<]*保留[^<]*画面/);
});

test('父工作台保存声音方式只改 soundtrack，保留服务端候选与选用记录',async t=>{
 const f=await studioFixture(t);assert.equal(typeof f.vm.saveShotSoundtrack,'function','缺少声音方式保存接线');
 const before=clone(f.vm.shot.value.speechCandidates),context={draftId:f.id,episodeId:'episode',shotId:'shot'};
 await f.vm.saveShotSoundtrack({version:1,mode:'external-voiceover',roleAssetId:'role'},context);
 assert.equal(f.calls.length,1);assert.equal(f.calls[0].action,'saveStory');assert.deepEqual(f.calls[0].payload.story.episodes[0].shots[0].soundtrack,{version:1,mode:'external-voiceover',roleAssetId:'role'});assert.deepEqual(f.calls[0].payload.story.episodes[0].shots[0].speechCandidates,before);assert.equal(f.calls[0].payload.story.episodes[0].shots[0].selectedSpeechId,'');
 await f.vm.saveShotSoundtrack(null,context);assert.equal(f.calls[1].payload.story.episodes[0].shots[0].soundtrack,undefined);assert.deepEqual(f.calls[1].payload.story.episodes[0].shots[0].speechCandidates,before);
 assert.match(f.descriptor.template.content,/<StoryShotSpeech\b/);assert.match(f.descriptor.template.content,/本镜全部原声音轨/);assert.deepEqual(sfc.compileTemplate({id:'shot-speech-studio',source:f.descriptor.template.content,filename:'StoryStudio.vue'}).errors,[]);
});

test('本镜配音生成与选用使用保存后的 revision，不自动选用',async t=>{
 const f=await studioFixture(t);assert.equal(typeof f.vm.generateShotSpeech,'function','缺少配音生成接线');assert.equal(typeof f.vm.selectShotSpeech,'function','缺少配音选用接线');
 f.vm.shot.value.soundtrack={version:1,mode:'external-voiceover',roleAssetId:'role'};
 await f.vm.generateShotSpeech({draftId:f.id,episodeId:'episode',shotId:'shot'});
 assert.deepEqual(f.calls.map(item=>item.action),['saveStory','generateStoryShotSpeech']);assert.deepEqual(f.calls[1].payload,{id:f.id,episodeId:'episode',shotId:'shot',revision:3});assert.equal(f.vm.shot.value.selectedSpeechId,'');
 await f.vm.selectShotSpeech('audio',{draftId:f.id,episodeId:'episode',shotId:'shot'});
 assert.deepEqual(f.calls[2],{action:'selectStoryShotSpeech',payload:{id:f.id,episodeId:'episode',shotId:'shot',speechId:'audio',revision:3}});assert.equal(f.vm.shot.value.selectedSpeechId,'audio');
});

test('保存期间切换镜头不得把配音提交到新上下文，旧事件不修改新镜头',async t=>{
 const f=await studioFixture(t,{call:async(action,payload,{vm})=>{if(action==='saveStory'){const saved=clone(payload.story);saved.revision=3;vm.shotId.value='second';return{story:saved};}}});assert.equal(typeof f.vm.generateShotSpeech,'function');
 f.vm.episode.value.shots.push({...clone(f.vm.shot.value),id:'second'});f.vm.shot.value.soundtrack={version:1,mode:'external-voiceover',roleAssetId:'role'};
 await f.vm.generateShotSpeech({draftId:f.id,episodeId:'episode',shotId:'shot'});assert.deepEqual(f.calls.map(item=>item.action),['saveStory']);assert.match(f.vm.shotSpeechError.value,/变化|切换/);
 const before=clone(f.vm.shot.value);await f.vm.saveShotSoundtrack(null,{draftId:f.id,episodeId:'episode',shotId:'shot'});assert.deepEqual(clone(f.vm.shot.value),before);assert.equal(f.calls.length,1);
});

test('合成门禁逐镜检查外部配音选用、素材、过期和时长，旧原生视频不受影响',async t=>{
 const f=await studioFixture(t);assert.equal(typeof f.vm.shotSpeechComposeReason?.value,'string','缺少单镜配音合成检查');assert.equal(f.vm.composeReason.value,'');
 f.vm.shot.value.soundtrack={version:1,mode:'external-voiceover',roleAssetId:'role'};assert.match(f.vm.shotSpeechComposeReason.value,/镜头 1.*配音/);assert.match(f.vm.composeReason.value,/镜头 1.*配音/);
 f.vm.shot.value.selectedSpeechId='audio';assert.equal(f.vm.shotSpeechComposeReason.value,'');
 f.vm.shot.value.speechCandidates[0].status='stale';assert.match(f.vm.shotSpeechComposeReason.value,/失效/);f.vm.shot.value.speechCandidates[0].status='ready';
 f.state.value.assets.find(a=>a.id==='audio').duration=6;assert.match(f.vm.shotSpeechComposeReason.value,/超出/);f.state.value.assets=f.state.value.assets.filter(a=>a.id!=='audio');assert.match(f.vm.shotSpeechComposeReason.value,/素材/);
 delete f.vm.shot.value.soundtrack;assert.equal(f.vm.shotSpeechComposeReason.value,'');
});

test('视频步骤的模型历史展示单镜配音实际 IndexTTS，不借用 H3 配置',async()=>{
 const {stepModelHistory}=await import('../src/workflow-models.mjs');
 const history=stepModelHistory({settings:{provider:{storyVideoModel:'H3 配置'}},runs:[{id:'speech',draftId:'draft',type:'story-shot-speech',status:'succeeded',parameters:{input:{config:{model:'IndexTTS-2.5',protocol:'indextts-local'}}},output:{material:{speech:{engine:'indextts-local',model:'IndexTTS-2.5',request:{model:'IndexTTS-2.5',protocol:'indextts-local'}}}}}]},{id:'draft'},3);
 assert.equal(history.length,1);assert.equal(history[0].type,'本镜画外配音');assert(history[0].items.some(item=>item.model==='IndexTTS-2.5'&&item.protocol==='indextts-local'));assert(!history[0].items.some(item=>/H3/.test(item.model)));
});
