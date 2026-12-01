const test=require('node:test'),assert=require('node:assert/strict');
const fixture=()=>({settings:{provider:{textProtocol:'ollama',baseUrl:'http://127.0.0.1:11434',model:'global',asrProtocol:'local-whisper',asrModelPath:'C:/models/whisper-small',ttsProtocol:'indextts-local',storyVideoProtocol:'comfy-wan22',storyImageProtocol:'comfy',avatarProtocol:'musetalk-local'}},prompts:[{id:'default',type:'copy',content:'写正文',model:'template-model'},{id:'title',type:'title',content:'写标题',model:'title-model'}],voices:[],runs:[]});
const draft=()=>({id:'current',template:'default',tab:'extract',voice:{model:'fast'},video:{mode:'single'}});
test('七步均展示模型或明确的本地处理，模板指定模型优先',async()=>{const {configuredStepModels}=await import('../src/workflow-models.mjs'),s=fixture(),d=draft();for(let i=0;i<7;i++)assert(configuredStepModels(s,d,i).length);assert.equal(configuredStepModels(s,d,1)[0].model,'template-model');assert.equal(configuredStepModels(s,d,1)[1].model,'global');assert.equal(configuredStepModels(s,d,2)[0].model,'IndexTTS-2.5');assert.equal(configuredStepModels(s,d,3)[0].model,'MuseTalk 1.5');assert.equal(configuredStepModels(s,d,5)[0].model,'title-model');assert.match(configuredStepModels(s,d,4).at(-1).source,/不调用生成模型/);});
test('阶段模型配置同时提供协议与可识别版本，未知版本明确待返回',async()=>{const {configuredStepModels}=await import('../src/workflow-models.mjs'),s=fixture(),d=draft();const voice=configuredStepModels(s,d,2)[0],video=configuredStepModels(s,{...d,video:{mode:'story'}},3),videoModel=video.find(item=>item.purpose==='镜头视频');assert.equal(voice.protocol,'indextts-local');assert.equal(voice.version,'2.5');assert.equal(videoModel.protocol,'comfy-wan22');assert.equal(videoModel.version,'2.2');});
test('分镜路线准确区分Wan、H3首尾帧和H3资产参考，不把未使用H3当成当前Wan',async()=>{const {configuredStepModels}=await import('../src/workflow-models.mjs'),s=fixture(),d=draft();d.video.mode='story';let rows=configuredStepModels(s,d,3);assert(rows.some(r=>r.model.includes('wan2.2')));assert(!rows.some(r=>r.model.includes('minimax')));s.settings.provider.storyVideoProtocol='comfy-h3';rows=configuredStepModels(s,d,3);assert(rows.some(r=>r.model.includes('fl2va')));assert(rows.some(r=>r.model.includes('ref2va')));s.settings.provider.storyImageArchitecture='z-image-turbo';assert(configuredStepModels(s,d,3).some(r=>r.model.includes('z_image')));});
test('云端、本地兼容、未知位置与缺模型分开显示，旧接口地址不覆盖显式本地提取',async()=>{const {configuredStepModels}=await import('../src/workflow-models.mjs'),s=fixture(),d=draft();Object.assign(s.settings.provider,{textProtocol:'compatible',baseUrl:'https://api.example/v1',extractUrl:'https://old.example',extractProtocol:'local'});assert.match(configuredStepModels(s,d,1)[0].source,/远程/);assert.match(configuredStepModels(s,d,0)[0].source,/本地处理/);s.settings.provider.baseUrl='';assert.match(configuredStepModels(s,d,1)[0].source,/待确认/);s.settings.provider.visionModel='';d.tab='ref-analysis';assert.equal(configuredStepModels(s,d,0).find(x=>x.purpose==='画面理解').model,'尚未配置模型');});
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
