const test=require('node:test'),assert=require('node:assert/strict');
const fixture=()=>({settings:{provider:{textProtocol:'ollama',baseUrl:'http://127.0.0.1:11434',model:'global',asrProtocol:'local-whisper',asrModelPath:'C:/models/whisper-small',ttsProtocol:'indextts-local',storyVideoProtocol:'comfy-wan22',storyImageProtocol:'comfy',avatarProtocol:'musetalk-local'}},prompts:[{id:'default',type:'copy',content:'写正文',model:'template-model'},{id:'title',type:'title',content:'写标题',model:'title-model'}],voices:[],runs:[]});
const draft=()=>({id:'current',template:'default',tab:'extract',voice:{model:'fast'},video:{mode:'single'}});
test('配音请求展示冻结的预审结果，区分过审、暂停与旧记录，并保留音频后审',async()=>{
 const {stepModelHistory}=await import('../src/workflow-models.mjs');
 const s=fixture(),d=draft(),sha256='a'.repeat(64);
 const speechCall={model:'omnivoice',capability:'speech',protocol:'voicestudio-local',phase:'returned',
  promptSource:{stage:'voice',compilerVersion:'voice-execution-review-v1'},audioValidation:{status:'verified',outputSha256:sha256}};
 s.runs=[{id:'voices',draftId:d.id,type:'speech',status:'succeeded',checkpoint:{modelCalls:[
  {...speechCall,qualityGate:{reviewId:'voice-review-one',status:'proposed',passed:false,preflightStatus:'approved',rawResponse:'private'}},
  {...speechCall,qualityGate:{reviewId:'voice-review-two',status:'proposed',passed:false,preflightStatus:'unavailable'}},
  {...speechCall,qualityGate:{reviewId:'voice-review-three',status:'proposed',passed:false}},
  {...speechCall,qualityGate:{reviewId:'invalid review',status:'proposed',passed:false,preflightStatus:'approved'}}
 ]}}];
 const [{items}]=stepModelHistory(s,d,2);
 assert.deepEqual(items.map(item=>item.speechPreflight),[
  {status:'approved',reviewId:'voice-review-one'},{status:'unavailable',reviewId:'voice-review-two'},undefined,undefined
 ]);
 assert.equal(items[0].audioStatus,'verified');
 assert.equal(items[0].outputSha256,sha256);
 assert.equal(items[0].promptSource.compilerVersion,'voice-execution-review-v1');
 assert(!JSON.stringify(items).includes('private'));
});
test('七步均展示模型或明确的本地处理，模板指定模型优先',async()=>{const {configuredStepModels}=await import('../src/workflow-models.mjs'),s=fixture(),d=draft();for(let i=0;i<7;i++)assert(configuredStepModels(s,d,i).length);assert.equal(configuredStepModels(s,d,1)[0].model,'template-model');assert.equal(configuredStepModels(s,d,1)[1].model,'global');assert.equal(configuredStepModels(s,d,2)[0].model,'IndexTTS-2.5');assert.equal(configuredStepModels(s,d,3)[0].model,'MuseTalk 1.5');assert.equal(configuredStepModels(s,d,5)[0].model,'title-model');assert.match(configuredStepModels(s,d,4).at(-1).source,/不调用生成模型/);});
test('阶段模型配置同时提供协议与可识别版本，未知版本明确待返回',async()=>{const {configuredStepModels}=await import('../src/workflow-models.mjs'),s=fixture(),d=draft();const voice=configuredStepModels(s,d,2)[0],video=configuredStepModels(s,{...d,video:{mode:'story'}},3),videoModel=video.find(item=>item.purpose==='镜头视频');assert.equal(voice.protocol,'indextts-local');assert.equal(voice.version,'2.5');assert.equal(videoModel.protocol,'comfy-wan22');assert.equal(videoModel.version,'2.2');});
test('步骤展示真实配置的服务主机和端口，本地文件引擎不误用其他模型的地址',async()=>{
 const {configuredStepModels}=await import('../src/workflow-models.mjs'),s=fixture(),d=draft();
 Object.assign(s.settings.provider,{
  baseUrl:'https://user:password@api.example:8443/token-path?key=secret#fragment',
  indexttsHome:'E:/AI-Runtimes/super-ip/indextts-2.5'
 });
 const text=configuredStepModels(s,d,1)[0],voice=configuredStepModels(s,d,2)[0];
 assert.equal(text.endpoint,'https://api.example:8443');
 assert.equal(voice.endpoint,'');
 assert.equal(voice.localDirectory,'indextts-2.5');
 Object.assign(s.settings.provider,{ttsProtocol:'voicestudio-local',voiceStudioBaseUrl:'http://127.0.0.1:3900',voiceStudioModel:'omnivoice'});
 assert.equal(configuredStepModels(s,d,2)[0].endpoint,'http://127.0.0.1:3900');
 d.video.mode='story';
 assert.equal(configuredStepModels(s,d,3).find(item=>item.purpose==='镜头视频').endpoint,'http://127.0.0.1:8188');
});
test('分镜路线准确区分Wan、H3首尾帧和H3资产参考，不把未使用H3当成当前Wan',async()=>{const {configuredStepModels}=await import('../src/workflow-models.mjs'),s=fixture(),d=draft();d.video.mode='story';let rows=configuredStepModels(s,d,3);assert(rows.some(r=>r.model.includes('wan2.2')));assert(!rows.some(r=>r.model.includes('minimax')));s.settings.provider.storyVideoProtocol='comfy-h3';rows=configuredStepModels(s,d,3);assert(rows.some(r=>r.model.includes('fl2va')));assert(rows.some(r=>r.model.includes('ref2va')));s.settings.provider.storyImageArchitecture='z-image-turbo';assert(configuredStepModels(s,d,3).some(r=>r.model.includes('z_image')));});
test('云端、本地兼容、未知位置与缺模型分开显示，旧接口地址不覆盖显式本地提取',async()=>{const {configuredStepModels}=await import('../src/workflow-models.mjs'),s=fixture(),d=draft();Object.assign(s.settings.provider,{textProtocol:'compatible',baseUrl:'https://api.example/v1',extractUrl:'https://old.example',extractProtocol:'local'});assert.match(configuredStepModels(s,d,1)[0].source,/远程/);assert.match(configuredStepModels(s,d,0)[0].source,/本地处理/);s.settings.provider.baseUrl='';assert.match(configuredStepModels(s,d,1)[0].source,/待确认/);s.settings.provider.visionModel='';d.tab='ref-analysis';assert.equal(configuredStepModels(s,d,0).find(x=>x.purpose==='画面理解').model,'尚未配置模型');});

test('远程角色缺少独立密钥时工作流显示待配置，本地 Ollama 仍显示实际模型',async()=>{const {configuredStepModels}=await import('../src/workflow-models.mjs'),s=fixture(),d=draft();s.settings.provider.textRoles={enabled:true,copy:{protocol:'compatible',baseUrl:'https://copy.example/v1',model:'doubao-model'},review:{protocol:'compatible',baseUrl:'https://review.example/v1',model:'gemini-model'},reasoning:{protocol:'anthropic',baseUrl:'https://api.anthropic.com/v1',model:'claude-model'}};s.capabilityKeyConfigured={textCopy:true,textReview:true,textReasoning:false};d.tab='ref-analysis';let rows=configuredStepModels(s,d,0);assert.equal(rows.find(item=>item.purpose==='结构拆解').model,'尚未配置模型');assert.match(rows.find(item=>item.purpose==='结构拆解').note,/独立密钥/);assert.equal(rows.find(item=>item.purpose==='脚本创作').model,'doubao-model');s.settings.provider.textRoles.reasoning.protocol='ollama';s.capabilityKeyConfigured.textReasoning=false;rows=configuredStepModels(s,d,0);assert.equal(rows.find(item=>item.purpose==='结构拆解').model,'claude-model');});
test('远程角色缺少独立密钥状态时不把草稿模型显示为已接通',async()=>{const {configuredStepModels}=await import('../src/workflow-models.mjs'),s=fixture(),d=draft();s.settings.provider.textRoles={enabled:true,copy:{protocol:'compatible',baseUrl:'https://copy.example/v1',model:'doubao-model'},review:{protocol:'compatible',baseUrl:'https://review.example/v1',model:'gemini-model'},reasoning:{protocol:'anthropic',baseUrl:'https://api.anthropic.com/v1',model:'claude-model'}};d.tab='ref-analysis';const rows=configuredStepModels(s,d,0),reasoning=rows.find(item=>item.purpose==='结构拆解');assert.equal(reasoning.model,'尚未配置模型');assert.match(reasoning.note,/独立密钥/);});
test('工作流模型展示按实际角色拆分学习、法务、翻译和标题调用',async()=>{const {configuredStepModels}=await import('../src/workflow-models.mjs'),s=fixture(),d=draft();s.settings.provider.textRoles={enabled:true,copy:{protocol:'ollama',baseUrl:'http://127.0.0.1:11434',model:'copy-model'},review:{protocol:'ollama',baseUrl:'http://127.0.0.1:11434',model:'review-model'},reasoning:{protocol:'ollama',baseUrl:'http://127.0.0.1:11434',model:'reasoning-model'}};d.tab='brain';let rows=configuredStepModels(s,d,0);assert.equal(rows.find(item=>item.purpose==='风格分析').model,'reasoning-model');assert.equal(rows.find(item=>item.purpose==='选题与文案').model,'copy-model');d.tab='extract';rows=configuredStepModels(s,d,1);assert.equal(rows.find(item=>item.purpose==='AI法务').model,'reasoning-model');assert.equal(rows.find(item=>item.purpose==='文案翻译').model,'copy-model');assert.equal(configuredStepModels(s,d,5).find(item=>item.purpose==='标题生成').model,'copy-model');});
test('历史证据只属于本任务和本步，不用当前配置补造过去调用，模型变更不改历史',async()=>{const {stepModelHistory}=await import('../src/workflow-models.mjs'),s=fixture(),d=draft();s.runs=[{id:'other',draftId:'else',type:'rewrite',output:{request:{model:'wrong'}}},{id:'voice',draftId:d.id,type:'speech',status:'succeeded',output:{speech:{model:'voice-old',engine:'indextts-local'}}},{id:'r',draftId:d.id,type:'rewrite',status:'failed',failureOutput:{attempts:[{request:{model:'old',protocol:'ollama'}}]}},{id:'unknown',draftId:d.id,type:'rewrite',status:'succeeded',output:{text:'旧稿'}}];s.settings.provider.model='new';const rows=stepModelHistory(s,d,1);assert.deepEqual(rows.map(r=>r.id),['r','unknown']);assert.equal(rows[0].items[0].model,'old');assert.equal(rows[1].items.length,0);assert.equal(rows[1].submitted,null);assert.equal(stepModelHistory(s,d,2)[0].items[0].model,'voice-old');});
test('运行中的模型、生成产物和提交快照分开留证，不输出服务地址与密钥',async()=>{const {stepModelHistory}=await import('../src/workflow-models.mjs'),s=fixture(),d=draft();s.runs=[{id:'r',draftId:d.id,type:'story-video',status:'running',checkpoint:{modelCalls:[{model:'compiler',protocol:'ollama',phase:'requesting'}]},output:{material:{storyGeneration:{model:'wan',protocol:'comfy-wan22',baseUrl:'secret-url',apiKey:'secret-key'}}}},{id:'p',draftId:d.id,type:'rewrite',status:'running',parameters:{input:{generation:{model:'submitted',protocol:'compatible'}}}}];const h=stepModelHistory(s,d,3);assert.equal(h[0].items.length,2);assert(!JSON.stringify(h).includes('secret'));assert.match(stepModelHistory(s,d,1)[0].submitted.evidence,/不等于已完成/);});

test('请求与响应弱元数据不遮住真实返回模型及调用阶段',async()=>{
 const {stepModelHistory}=await import('../src/workflow-models.mjs'),s=fixture(),d=draft();
 s.runs=[{id:'r',draftId:d.id,type:'rewrite',status:'succeeded',output:{request:{model:' alias ',protocol:'ollama'},model:'alias',protocol:'ollama'},checkpoint:{modelCalls:[{model:'alias',protocol:'ollama',phase:'returned',returnedModel:'actual-model'}]}}];
 const items=stepModelHistory(s,d,1)[0].items;
 assert.equal(items.length,1);assert.equal(items[0].model,'alias');assert.equal(items[0].returnedModel,'actual-model');assert.equal(items[0].phase,'returned');assert.match(items[0].evidence,/已收到响应/);
});

test('调用记录保留真实模型版本，旧记录没有版本时仍明确待返回',async()=>{
 const {stepModelHistory}=await import('../src/workflow-models.mjs'),s=fixture(),d=draft();
 s.runs=[{id:'versioned',draftId:d.id,type:'rewrite',status:'succeeded',checkpoint:{modelCalls:[{model:'qwen-local',protocol:'ollama',version:'3.5.1',phase:'returned'}]}},{id:'legacy',draftId:d.id,type:'rewrite',status:'succeeded',output:{request:{model:'old',protocol:'ollama'}}}];
 const rows=stepModelHistory(s,d,1);assert.equal(rows[0].items[0].version,'3.5.1');assert.equal(rows[1].items[0].version,undefined);assert.match(rows[1].items[0].evidence,/模型请求记录/);
});

test('同模型逐次请求保留原顺序，后一次失败或停止不被首次成功覆盖',async()=>{
 const {stepModelHistory}=await import('../src/workflow-models.mjs'),s=fixture(),d=draft();
 const calls=[{model:'same',protocol:'ollama',phase:'returned',returnedModel:'actual-a'},{model:'same',protocol:'ollama',phase:'returned',returnedModel:'actual-b'},{model:'same',protocol:'ollama',phase:'failed'},{model:'same',protocol:'ollama',phase:'cancelled'}];
 s.runs=[{id:'r',draftId:d.id,type:'rewrite',status:'failed',failureOutput:{attempts:[{request:{model:'same',protocol:'ollama'}}]},checkpoint:{modelCalls:calls}}];
 const row=stepModelHistory(s,d,1)[0];assert.equal(row.status,'失败');assert.equal(row.items.length,4);
 assert.deepEqual(row.items.map(item=>item.phase),['returned','returned','failed','cancelled']);assert.deepEqual(row.items.map(item=>item.requestIndex),[1,2,3,4]);assert.deepEqual(row.items.map(item=>item.returnedModel),['actual-a','actual-b',undefined,undefined]);assert.match(row.items[2].evidence,/请求失败/);assert.match(row.items[3].evidence,/请求已停止/);
});

test('同模型真实产物证据不会被请求元数据或checkpoint去重吞掉',async()=>{
 const {stepModelHistory}=await import('../src/workflow-models.mjs'),s=fixture(),d=draft();
 s.runs=[{id:'r',draftId:d.id,type:'story-video',status:'succeeded',output:{request:{model:'same',protocol:'comfy-h3'},material:{h3:{model:'same'},storyGeneration:{model:'same',protocol:'comfy-h3'}}},checkpoint:{modelCalls:[{model:'same',protocol:'comfy-h3',phase:'returned'}]}}];
 const items=stepModelHistory(s,d,3)[0].items;assert.equal(items.length,3);assert(items.some(item=>item.evidence==='视频产物记录'));assert(items.some(item=>item.evidence==='分镜产物记录'));assert.equal(items.filter(item=>item.phase==='returned').length,1);assert(!items.some(item=>item.evidence==='模型请求记录'));
});

test('远程提交按模型与协议匹配，同名不同协议保留，同名同协议不重复',async()=>{
 const {stepModelHistory}=await import('../src/workflow-models.mjs'),s=fixture(),d=draft();
 s.runs=[{id:'r',draftId:d.id,type:'story-video',status:'running',output:{request:{model:'same',protocol:'ollama'}},remote:{model:'same',videoProtocol:'compatible'},checkpoint:{modelCalls:[{model:'same',protocol:'ollama',phase:'requesting'}]}}];
 let items=stepModelHistory(s,d,3)[0].items;assert.deepEqual(items.map(item=>item.protocol),['ollama','compatible']);assert.match(items[1].evidence,/不代表生成成功/);
 s.runs[0].remote.videoProtocol='ollama';items=stepModelHistory(s,d,3)[0].items;assert.equal(items.length,1);assert.equal(items[0].phase,'requesting');
});

test('调用凭据只取展示白名单，未知阶段不冒称成功且不改变原始记录',async()=>{
 const {stepModelHistory}=await import('../src/workflow-models.mjs'),s=fixture(),d=draft();
 s.runs=[{id:'r',draftId:d.id,type:'rewrite',status:'running',checkpoint:{modelCalls:[{model:'old',protocol:'compatible',phase:'future-phase',returnedModel:'actual',baseUrl:'secret-url',apiKey:'secret-key',messages:['secret-input'],rawResponse:'secret-response'}]}}];
 const original=JSON.stringify(s),items=stepModelHistory(s,d,1)[0].items;
 assert.deepEqual(Object.keys(items[0]).sort(),['evidence','model','phase','protocol','requestIndex','returnedModel'].sort());assert.match(items[0].evidence,/请求阶段未知/);assert.equal(items[0].phase,'future-phase');assert(!JSON.stringify(items).includes('secret'));assert.equal(JSON.stringify(s),original);
 s.settings.provider.model='changed-config';assert.deepEqual(stepModelHistory(s,d,1)[0].items,items);
});

test('缺失或异常checkpoint仍用旧记录，不从当前配置补造调用',async()=>{
 const {stepModelHistory}=await import('../src/workflow-models.mjs'),s=fixture(),d=draft();
 s.runs=[{id:'legacy',draftId:d.id,type:'rewrite',status:'succeeded',output:{request:{model:'legacy',protocol:'ollama'}},checkpoint:{modelCalls:{model:'broken'}}},{id:'none',draftId:d.id,type:'rewrite',status:'succeeded',output:{text:'只有旧正文'},checkpoint:{modelCalls:[null,{}, {model:123}]}}];
 const rows=stepModelHistory(s,d,1);assert.equal(rows[0].items[0].evidence,'模型请求记录');assert.equal(rows[0].items[0].model,'legacy');assert.equal(rows[1].items.length,0);assert.equal(rows[1].submitted,null);
});

test('商品脚本模型历史归属第一步且不在第二步重复显示',async()=>{
 const {stepModelHistory}=await import('../src/workflow-models.mjs');
 const s=fixture(),d=draft();
 s.runs=[{id:'product-script',draftId:d.id,type:'product-script',status:'succeeded',output:{request:{model:'product-text',protocol:'text'}}}];
 assert.equal(stepModelHistory(s,d,0).length,1);
 assert.equal(stepModelHistory(s,d,0)[0].items[0].model,'product-text');
 assert.equal(stepModelHistory(s,d,1).length,0);
});

test('当前集合成模型历史只归属第四步，网感剪辑记录仍归属第五步',async()=>{
 const {stepModelHistory}=await import('../src/workflow-models.mjs');
 const s=fixture(),d=draft();
 s.runs=[{id:'compose-run',draftId:d.id,type:'story-compose',status:'succeeded',output:{material:{storyGeneration:{model:'FFmpeg',protocol:'local-ffmpeg-concat'}}}},{id:'render-run',draftId:d.id,type:'render',status:'succeeded',output:{request:{model:'FFmpeg',protocol:'local'}}},{id:'unknown-type',draftId:d.id,type:'unknown-run',status:'succeeded',output:{request:{model:'unknown',protocol:'local'}}}];
 const composed=stepModelHistory(s,d,3);
 assert.deepEqual(composed.map(row=>row.id),['compose-run']);
 assert.equal(composed[0].items[0].model,'FFmpeg');
 assert.equal(composed[0].items[0].protocol,'local-ffmpeg-concat');
 assert.deepEqual(stepModelHistory(s,d,4).map(row=>row.id),['render-run']);
 for(const step of [0,1,2,5,6])assert.deepEqual(stepModelHistory(s,d,step),[]);
});

test('第四步的早期拆镜、文案背景与旁白对齐记录仍可追溯',async()=>{
 const {stepModelHistory}=await import('../src/workflow-models.mjs');
 const s=fixture(),d=draft();
 s.runs=[
  ...Array.from({length:12},(_,index)=>({id:`video-${index}`,draftId:d.id,type:'story-video'})),
  {id:'background',draftId:d.id,type:'avatar-background',output:{asset:{storyGeneration:{model:'z-image',protocol:'comfy'}}}},
  {id:'alignment',draftId:d.id,type:'story-align-narration',checkpoint:{modelCalls:[{model:'whisper',protocol:'local-whisper'}]}},
  {id:'initial',draftId:d.id,type:'story-split-shots',checkpoint:{modelCalls:[{model:'claude',protocol:'anthropic'}]}},
  {id:'other',draftId:'another',type:'story-split-shots'}
 ];
 const history=stepModelHistory(s,d,3);
 assert.equal(history.length,15);
 assert.deepEqual(history.slice(-3).map(row=>[row.type,row.items[0].model]),[
  ['生成文案背景','z-image'],
  ['旁白时间对齐','whisper'],
  ['拆分镜头','claude']
 ]);
 assert.deepEqual(stepModelHistory(s,d,4),[]);
});

test('关闭角色链明确说明未使用已填写角色，缺角色回退保留提示词指定模型',async()=>{
 const {configuredStepModels}=await import('../src/workflow-models.mjs'),s=fixture(),d=draft();
 s.settings.provider.textRoles={enabled:false,copy:{protocol:'compatible',baseUrl:'https://copy.example/v1',model:'selected-copy'}};
 let current=configuredStepModels(s,d,1)[0];
 assert.equal(current.model,'template-model');assert.match(current.note,/角色链未启用/);
 s.settings.provider.textRoles.enabled=true;s.settings.provider.textRoles.copy={};
 current=configuredStepModels(s,d,1)[0];
 assert.equal(current.model,'template-model');assert.match(current.note,/提示词/);
});

test('批量生图逐项展示实际调用、编译版本和技能，拒绝项不显示生图成功',async()=>{
 const {stepModelHistory}=await import('../src/workflow-models.mjs');
 const s=fixture(),d=draft();
 const review={model:'review-model',role:'review',protocol:'compatible',phase:'returned',requestId:'review-two'};
 const execution={protocol:'comfy',submittedModel:'sdxl',phase:'completed',promptId:'image-one',promptSource:{
  compilerVersion:10,presetInput:'translation-source',skills:[{id:'asset-binding',version:'1',source:'/private/path'}]
 }};
 s.runs=[{id:'batch',draftId:d.id,type:'story-image',status:'succeeded',parameters:{batchItems:[
  {status:'succeeded',modelCalls:[{model:'translator',protocol:'ollama',phase:'returned'}],remote:{modelExecution:execution}},
  {status:'failed',modelCalls:[{model:'translator',protocol:'ollama',phase:'returned',requestId:'translate-two',promptSource:{
   compilerVersion:'sdxl-translation-v2',stage:'image-translation',presetInput:'translation-source',skills:[]
  }},review],remote:{modelExecution:{...execution,phase:'not-submitted',promptId:undefined}},input:{creativePreset:{skills:[{id:'planned-only'}]}}},
  {status:'succeeded',remote:{modelExecution:{...execution,promptId:'image-three',promptSource:{compilerVersion:10,skills:[]}}}}
 ]}}];
 const [{items}]=stepModelHistory(s,d,3);
 assert.deepEqual(items.map(item=>item.model),['translator','sdxl','translator','review-model','sdxl','sdxl']);
 assert.deepEqual(items.map(item=>item.batchIndex),[1,1,2,2,2,3]);
 assert.deepEqual(items.map(item=>item.requestId),[undefined,'image-one','translate-two','review-two',undefined,'image-three']);
 assert.deepEqual(items[1].promptSource,{compilerVersion:10,presetInput:'translation-source',skills:[{id:'asset-binding',version:'1'}]});
 assert.deepEqual(items[2].promptSource,{compilerVersion:'sdxl-translation-v2',presetInput:'translation-source',skills:[],stage:'image-translation'});
 assert.equal(items[4].evidence,'已确认未提交');
 assert.deepEqual(items[5].promptSource,{compilerVersion:10,skills:[]});
 assert(!JSON.stringify(items).includes('planned-only'));
 assert(!JSON.stringify(items).includes('/private/path'));
});

test('当前单镜提交显示已保存的 H3 凭据，已完成的旧模型记录继续兼容',async()=>{
 const {stepModelHistory}=await import('../src/workflow-models.mjs');
 const s=fixture(),d=draft();
 s.runs=[{id:'new',draftId:d.id,type:'story-video',status:'running',remote:{model:'h3',kind:'story-comfy-video-v1',modelExecution:{
  protocol:'comfy-h3',submittedModel:'h3',phase:'accepted',promptId:'h3-original',promptCompilerVersion:10
 }}},{id:'legacy',draftId:d.id,type:'story-video',status:'succeeded',output:{material:{storyGeneration:{model:'h3-old',protocol:'comfy-h3'}}}}];
 const rows=stepModelHistory(s,d,3);
 assert.equal(rows[0].items.length,1);
 assert.equal(rows[0].items[0].protocol,'comfy-h3');
 assert.equal(rows[0].items[0].requestId,'h3-original');
 assert.equal(rows[0].items[0].promptSource.compilerVersion,10);
 assert.match(rows[0].items[0].evidence,/已接收/);
 assert.equal(rows[1].items[0].model,'h3-old');
 assert.equal(rows[1].items[0].promptSource,undefined);
});

test('结构评分只展示同一草稿的当前审核稿，拒绝失效记录，保留无分原因',async()=>{
 const {currentCopyStructureReview}=await import('../src/workflow-models.mjs');
 const draft={id:'current',rewrite:'先给结论。\n再讲例子。'};
 const assessment={status:'recorded',weightedScore:92.5,plan:{beats:[{name:'给出结论',atSec:[1,3]}]},scores:{hook:{score:4,evidence:'先给结论。'},beatDensity:{score:3,evidence:draft.rewrite},ending:{score:3,evidence:'再讲例子。'},compliance:{score:4,evidence:''}}};
 const run={id:'run',type:'rewrite',draftId:draft.id,status:'succeeded',output:{text:draft.rewrite,copyReview:{status:'reviewed',optimizedText:draft.rewrite,model:'claude-review-model',structureAssessment:assessment}}};
 const detail=currentCopyStructureReview({runs:[{...run,draftId:'other',output:{...run.output,copyReview:{...run.output.copyReview,model:'wrong-model'}}},run]},draft);
 assert.equal(detail.weightedScore,92.5);
 assert.equal(detail.model,'claude-review-model');
 assert.equal(detail.scores[1].excerpt,draft.rewrite);
 assert.deepEqual(detail.beats,[{name:'给出结论',from:1,to:3}]);
 assert.equal(currentCopyStructureReview({runs:[run]},{...draft,rewrite:'改了字的当前稿。'}),null);
 for(const output of [{...run.output,stale:true},{...run.output,quality:{status:'rejected'}},{...run.output,copyReview:{...run.output.copyReview,optimizedText:'改过的版本'}}])assert.equal(currentCopyStructureReview({runs:[{...run,output}]},draft),null);
 const unavailable={...run,output:{...run.output,copyReview:{...run.output.copyReview,structureAssessment:{...assessment,status:'unavailable'}}}};
 const unavailableDetail=currentCopyStructureReview({runs:[unavailable,run]},draft);
 assert.equal(unavailableDetail.status,'unavailable');
 assert.equal(unavailableDetail.weightedScore,undefined);
 assert.equal(unavailableDetail.scores,undefined);
});
