const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {capabilityKeys,effectiveKey,keyState,saveKeys,memorySecrets,encryptedSecrets}=require('../server/provider-keys.cjs');
const {createService}=require('./support/licensed-service.cjs'),{Providers}=require('../server/providers.cjs'),{StoryGenerator}=require('../server/story-generator.cjs');
function fixture(t,secrets=memorySecrets()){const root=fs.mkdtempSync(path.join(os.tmpdir(),'provider-keys-')),listeners=new Set(process.listeners('exit')),service=createService(root,secrets);t.after(()=>{for(const listener of process.listeners('exit'))if(!listeners.has(listener))process.removeListener('exit',listener);fs.rmSync(root,{recursive:true,force:true});});return {root,service,secrets};}
const fresh=()=>crypto.randomUUID();

test('恢复标记清理失败时有效的新密钥存储不再显示恢复待处理',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'encrypted-recovery-cleanup-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const file=path.join(root,'provider-keys.enc'),recoveryFile=path.join(root,'provider-keys.recovery-pending');
 fs.writeFileSync(file,Buffer.from('invalid encrypted fixture'));
 const safeStorage={isEncryptionAvailable:()=>true,encryptString:value=>Buffer.from(value,'utf8'),decryptString:bytes=>Buffer.from(bytes).toString('utf8')};
 const secrets=encryptedSecrets(root,safeStorage);
 assert.match((await keyState(secrets)).keyRecovery,/无法解密/);
 const originalRmSync=fs.rmSync;
 fs.rmSync=function(target,...args){if(target===recoveryFile)throw Error('fixture recovery marker lock');return originalRmSync.call(fs,target,...args);};
 try{await saveKeys(secrets,{key:'synthetic replacement'});}finally{fs.rmSync=originalRmSync;}
 assert.equal(await secrets.get()!=='',true);
 assert.equal((await keyState(encryptedSecrets(root,safeStorage))).keyRecovery,undefined);
});

test('独立优先、各作用域隔离、缺省和明确清除回退全局，状态不回显密钥',async()=>{
 const secrets=memorySecrets(),global=fresh(),own=Object.fromEntries(capabilityKeys.map(scope=>[scope,fresh()]));await saveKeys(secrets,{key:global,capabilityKeys:own});
 for(const scope of capabilityKeys)assert(await effectiveKey(secrets,scope)===own[scope]);await saveKeys(secrets,{capabilityKeys:{tts:''}});assert(await effectiveKey(secrets,'tts')===global);assert(await effectiveKey(secrets,'text')===own.text);const state=await keyState(secrets);assert(state.keyConfigured);assert(!state.capabilityKeyConfigured.tts);for(const key of [global,...Object.values(own)])assert(!JSON.stringify(state).includes(key));await saveKeys(secrets,{key:''});assert(!await effectiveKey(secrets,'tts'));
});
test('保存、读取和清除普通云端公共密钥不影响三个文本角色独立密钥',async()=>{
 const secrets=memorySecrets(),global=fresh(),replacement=fresh(),roleKeys={
  textCopy:fresh(),
  textReview:fresh(),
  textReasoning:fresh()
 };
 await saveKeys(secrets,{key:global,capabilityKeys:roleKeys});
 assert.equal(await effectiveKey(secrets,'vision'),global);
 assert.equal(await effectiveKey(secrets,'tts'),global);
 for(const [scope,key] of Object.entries(roleKeys))assert.equal(await effectiveKey(secrets,scope),key);
 await saveKeys(secrets,{key:replacement});
 assert.equal(await secrets.get(),replacement);
 assert.equal(await effectiveKey(secrets,'vision'),replacement);
 assert.equal(await effectiveKey(secrets,'tts'),replacement);
 for(const [scope,key] of Object.entries(roleKeys))assert.equal(await effectiveKey(secrets,scope),key);
 const persistedState=await keyState(secrets);
 assert.equal(persistedState.keyConfigured,true);
 for(const scope of Object.keys(roleKeys))assert.equal(persistedState.capabilityKeyConfigured[scope],true);
 await saveKeys(secrets,{key:''});
 assert.equal(await secrets.get(),'');
 assert.equal(await effectiveKey(secrets,'vision'),'');
 assert.equal(await effectiveKey(secrets,'tts'),'');
 for(const [scope,key] of Object.entries(roleKeys))assert.equal(await effectiveKey(secrets,scope),key);
 const clearedState=await keyState(secrets);
 assert.equal(clearedState.keyConfigured,false);
 for(const scope of Object.keys(roleKeys))assert.equal(clearedState.capabilityKeyConfigured[scope],true);
});
test('旧get/set接口保持全局兼容，独立保存拒绝而不覆盖全局，非法scope不写',async()=>{
 let value=fresh(),writes=0;const secrets={get:async()=>value,set:async next=>{writes++;value=next;}},before=value;assert(await effectiveKey(secrets,'image')===before);await assert.rejects(saveKeys(secrets,{key:fresh(),capabilityKeys:{text:fresh()}}),/未更改/);assert(value===before);assert.equal(writes,0);await assert.rejects(saveKeys(secrets,{capabilityKeys:{global:fresh()}}),/能力无效/);await assert.rejects(saveKeys(secrets,{capabilityKeys:{tts:123}}),/格式/);await saveKeys(secrets,{key:''});assert.equal(writes,1);
});
test('加密字典兼容旧文件、一次替换多密钥、清全局不复活旧值，加密不可用保留文件',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'encrypted-keys-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 // 此处用AES测试替身核对存储契约，真实DPAPI另由隔离Electron验证。
 const encryptionKey=crypto.randomBytes(32);let available=true;const safe={isEncryptionAvailable:()=>available,encryptString:value=>{const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',encryptionKey,iv),body=Buffer.concat([cipher.update(value,'utf8'),cipher.final()]);return Buffer.concat([iv,cipher.getAuthTag(),body]);},decryptString:bytes=>{const decipher=crypto.createDecipheriv('aes-256-gcm',encryptionKey,bytes.subarray(0,12));decipher.setAuthTag(bytes.subarray(12,28));return Buffer.concat([decipher.update(bytes.subarray(28)),decipher.final()]).toString('utf8');}};
 const legacy=fresh(),own=fresh(),legacyFile=path.join(root,'provider-key.enc'),file=path.join(root,'provider-keys.enc');fs.writeFileSync(legacyFile,safe.encryptString(legacy));const oldBytes=fs.readFileSync(legacyFile),secrets=encryptedSecrets(root,safe);assert(await effectiveKey(secrets,'tts')===legacy);assert(!fs.existsSync(file));await saveKeys(secrets,{capabilityKeys:{tts:own}});assert(await effectiveKey(encryptedSecrets(root,safe),'tts')===own);assert(fs.readFileSync(legacyFile).equals(oldBytes));assert(!fs.readFileSync(file).includes(Buffer.from(own)));await saveKeys(secrets,{key:'',capabilityKeys:{tts:''}});assert(!await encryptedSecrets(root,safe).get());const bytes=fs.readFileSync(file);available=false;await assert.rejects(saveKeys(secrets,{capabilityKeys:{text:fresh()}}),/系统加密存储暂不可用/);assert(fs.readFileSync(file).equals(bytes));assert(!fs.readdirSync(root).some(name=>name.endsWith('.tmp')));
});
test('加密文件无法解密时保留恢复副本并允许重新保存新密钥',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'encrypted-recovery-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const encryptionKey=crypto.randomBytes(32);let decryptable=false;
 const safe={
  isEncryptionAvailable:()=>true,
  encryptString:value=>Buffer.from(value,'utf8'),
  decryptString:bytes=>{if(!decryptable)throw Error('DPAPI夹具解密失败');return bytes.toString('utf8');}
 };
 const file=path.join(root,'provider-keys.enc');fs.writeFileSync(file,Buffer.from('不可解密的旧密钥文件'));
 const secrets=encryptedSecrets(root,safe);
 assert.equal(await secrets.get(),'');
 assert(!fs.existsSync(file));
 const backups=fs.readdirSync(root).filter(name=>name.startsWith('provider-keys.enc.invalid-'));
 assert.equal(backups.length,1);
 assert.match(secrets.recoveryNotice(),/恢复备份/);
 assert.match((await keyState(encryptedSecrets(root,safe))).keyRecovery,/恢复备份/);
 decryptable=true;
 const rollback=await saveKeys(secrets,{key:'temporary-secret-value'});
 assert.equal((await keyState(encryptedSecrets(root,safe))).keyRecovery,undefined);
 await rollback();
 assert.match((await keyState(encryptedSecrets(root,safe))).keyRecovery,/恢复备份/);
 await saveKeys(secrets,{key:'new-secret-value'});
 assert.equal(await encryptedSecrets(root,safe).get(),'new-secret-value');
 assert.equal((await keyState(encryptedSecrets(root,safe))).keyRecovery,undefined);
 assert.equal(fs.readdirSync(root).filter(name=>name.startsWith('provider-keys.enc.invalid-')).length,1);
});
test('state IPC暴露密钥恢复待处理与角色缺失状态但不包含任何密钥值',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'encrypted-recovery-ipc-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 fs.writeFileSync(path.join(root,'provider-keys.enc'),Buffer.from('不可解密的旧密钥文件'));
 const secrets=encryptedSecrets(root,{isEncryptionAvailable:()=>true,decryptString:()=>{throw Error('解密失败夹具');},encryptString:value=>Buffer.from(value)});
 const service=createService(root,secrets),state=await service.invoke('state');
 assert.match(state.keyRecovery,/无法解密/);
 assert.match(state.keyRecovery,/恢复备份/);
 assert.equal(state.keyConfigured,false);
 for(const scope of ['textCopy','textReview','textReasoning'])assert.equal(state.capabilityKeyConfigured[scope],false);
 assert(!JSON.stringify(state).includes('不可解密的旧密钥文件'));
});
test('启动读取旧版服务密钥解密失败时也能进入恢复状态',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'legacy-recovery-ipc-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const legacy=path.join(root,'provider-key.enc');
 fs.writeFileSync(legacy,Buffer.from('不可解密的旧版服务密钥文件'));
 const secrets=encryptedSecrets(root,{isEncryptionAvailable:()=>true,decryptString:()=>{throw Error('旧版解密失败夹具');},encryptString:value=>Buffer.from(value)});
 const service=createService(root,secrets),state=await service.invoke('state');
 assert.match(state.keyRecovery,/恢复备份/);
 assert.equal(state.keyConfigured,false);
 assert(!fs.existsSync(legacy));
 assert.equal(fs.readdirSync(root).filter(name=>name.startsWith('provider-key.enc.invalid-')).length,1);
});
test('真实Store只保存布尔状态，不将顶层独立密钥放入studio、备份或运行snapshot',async t=>{
 const {service,secrets}=fixture(t),global=fresh(),own=fresh();await service.invoke('saveSettings',{...structuredClone(service.store.data.settings),key:global,capabilityKeys:{text:own},provider:{model:'fixture-model',apiKey:fresh()}});const state=await service.invoke('state');assert(state.keyConfigured&&state.capabilityKeyConfigured.text);assert(await effectiveKey(secrets,'text')===own);await service.runtime.run('key-route-fixture',service.store.draft().id,{},async()=>({ok:true}));const backup=await service.invoke('backup');for(const file of [service.store.file,path.join(backup.directory,'studio.json')]){const contents=fs.readFileSync(file,'utf8');assert(!contents.includes(global));assert(!contents.includes(own));assert(!contents.includes('capabilityKeys'));}assert(!JSON.stringify(state).includes(own));
});
test('设置写盘失败回退业务设置和本次全局及独立密钥，保留其他作用域',async t=>{
 const {service,secrets}=fixture(t),global=fresh(),own=fresh(),unchanged=fresh();await saveKeys(secrets,{key:global,capabilityKeys:{tts:own,text:unchanged}});const before=structuredClone(service.store.data.settings),disk=fs.readFileSync(service.store.file),save=service.store.save;service.store.save=()=>{throw Object.assign(Error('磁盘写入失败夹具'),{code:'ENOSPC'});};await assert.rejects(service.invoke('saveSettings',{...before,outputDir:'不能保存的目录',key:fresh(),capabilityKeys:{tts:''}}),/磁盘写入失败/);service.store.save=save;assert.deepEqual(service.store.data.settings,before);assert(fs.readFileSync(service.store.file).equals(disk));assert(await secrets.get()===global);assert(await effectiveKey(secrets,'tts')===own);assert(await effectiveKey(secrets,'text')===unchanged);
});

test('设置事务等待密钥时拒绝并发写入，失败回滚后释放入口且重试保持磁盘和密钥一致',async t=>{
 const original=memorySecrets(),initial=fresh(),first=fresh(),second=fresh();await original.set(initial);
 let unblock,notify,delay=true;const gate=new Promise(resolve=>unblock=resolve),started=new Promise(resolve=>notify=resolve);
 const secrets={...original,update:async changes=>{await original.update(changes);if(delay){delay=false;notify();await gate;}}};
 const {service}=fixture(t,secrets),before=structuredClone(service.store.data.settings),disk=fs.readFileSync(service.store.file),actualSave=service.store.save.bind(service.store);
 service.store.save=()=>{throw Error('并发事务磁盘失败夹具');};
 const pending=service.invoke('saveSettings',{...before,outputDir:'first-output',key:first});const failed=assert.rejects(pending,/并发事务磁盘失败/);await started;
 try{
  for(const [action,payload]of [['saveSettings',{...before,outputDir:'second-output',key:second}],['saveAppearance',{fontSize:'large'}],['saveStoryModels',{}],['saveCoverDefault',{templateId:'v1'}],['restoreBackup',{directory:'fixture'}]])await assert.rejects(service.invoke(action,payload),/设置正在保存/);
 }finally{unblock();}
 await failed;assert(await secrets.get()===initial);assert.deepEqual(service.store.data.settings,before);assert(fs.readFileSync(service.store.file).equals(disk));
 service.store.save=actualSave;await service.invoke('saveSettings',{...before,outputDir:'second-output',key:second});assert(await secrets.get()===second);assert.equal(service.store.data.settings.outputDir,'second-output');assert.equal(JSON.parse(fs.readFileSync(service.store.file,'utf8')).settings.outputDir,'second-output');
 // 成功事务后也应释放入口，避免后续普通外观设置一直被阻塞。
 await service.invoke('saveAppearance',{fontSize:'large'});assert.equal(service.store.data.settings.fontSize,'large');
 // 默认封面也写入同一份设置：事务结束后可正常保存，内存和磁盘必须一致。
 await service.invoke('saveCoverDefault',{templateId:'v1'});assert.equal(service.store.data.settings.coverDefaultTemplate,'v1');assert.equal(JSON.parse(fs.readFileSync(service.store.file,'utf8')).settings.coverDefaultTemplate,'v1');
});
test('文本视觉配音识别克隆及各服务桥实际请求入口各用对应密钥，本地请求不读凭据',async t=>{
 const {root,service,secrets}=fixture(t),keys=Object.fromEntries(capabilityKeys.map(scope=>[scope,fresh()]));await saveKeys(secrets,{key:fresh(),capabilityKeys:keys});const p=service.providers,config=p.config(),draft=service.store.draft();Object.assign(config,{baseUrl:'https://text.invalid/v1',model:'text',textProtocol:'compatible',visionProtocol:'compatible',visionBaseUrl:'https://vision.invalid/v1',visionModel:'vision',ttsProtocol:'compatible',ttsBaseUrl:'https://tts.invalid/v1',ttsModel:'tts',voice:'voice',asrProtocol:'compatible',asrBaseUrl:'https://asr.invalid/v1',asrModel:'asr',cloneUrl:'https://clone.invalid/train'});draft.finalText='测试';const file=path.join(root,'sample.wav');fs.writeFileSync(file,'接口夹具');const audio=service.store.addAsset(file);service.media.probe=async()=>({format:{duration:1},streams:[{codec_type:'audio'}]});const seen=[];
 p.request=async(url,options)=>{const scope=new URL(url).hostname.split('.')[0];seen.push(scope);assert(options.headers.Authorization==='Bearer '+keys[scope]);return {arrayBuffer:async()=>require('./support/speech-wav.cjs').speechWav(),json:async()=>url.endsWith('/audio/transcriptions')?{text:'识别'}:scope==='clone'?{voiceId:'remote'}:{choices:[{message:{content:'输出'}}]}};};
 await p.text('系统','用户',{});await p.vision('系统','用户',['sample'],{});await p.speech(draft,{});await p.transcribe(audio.id,{});await p.cloneVoice('音色',audio.id,{});for(const scope of ['extract','brain'])await p.bridge('https://'+scope+'.invalid/task',{}, {},scope);assert.deepEqual(seen,['text','vision','tts','asr','clone','extract','brain']);
 config.textProtocol=config.visionProtocol='ollama';p.secrets={get:()=>{throw Error('本地不应读取');},getScoped:()=>{throw Error('本地不应读取');}};p.request=async(url,options)=>{assert(!options.headers.Authorization);return {json:async()=>url.endsWith('/api/tags')?{models:[]}:{message:{content:'本地输出'}}};};await p.text('系统','用户',{});await p.vision('系统','用户',['sample'],{});await p.test();
});
test('分阶段文案健康检查使用文案创作服务地址模型和 textCopy 密钥',async t=>{
 const secrets=memorySecrets(),copyKey=fresh(),globalKey=fresh();await saveKeys(secrets,{key:globalKey,capabilityKeys:{textCopy:copyKey}});
 const p=new Providers({data:{settings:{provider:{baseUrl:'https://default.invalid/v1',model:'default-model',textProtocol:'compatible',textRoles:{enabled:true,copy:{protocol:'compatible',baseUrl:'https://copy.invalid/v1',model:'copy-model'}}}}}},null,secrets),requests=[];
 p.request=async(url,options)=>{requests.push({url,authorization:options.headers.Authorization});return {json:async()=>({data:[{id:'copy-model'}]})};};
 const result=await p.test({}, {role:'copy'});
 assert.deepEqual(requests,[{url:'https://copy.invalid/v1/models',authorization:'Bearer '+copyKey}]);
 assert.deepEqual(result.models,['copy-model']);assert.equal(result.model,'copy-model');assert.equal(result.baseUrl,'https://copy.invalid/v1');
});
test('默认文本与文案角色完全一致时共用角色密钥，其他地址仍使用默认密钥',async()=>{
 const secrets=memorySecrets(),copyKey=fresh(),defaultKey=fresh();
 await saveKeys(secrets,{capabilityKeys:{textCopy:copyKey,text:defaultKey}});
 const copy={baseUrl:'https://copy.invalid/v1',model:'copy-model',protocol:'compatible'};
 const provider={...copy,textProtocol:copy.protocol,textRoles:{enabled:true,copy}};
 const providers=new Providers({data:{settings:{provider}}},null,secrets);
 const requests=[];
 providers.request=async(url,options)=>{
  requests.push([url,options.headers.Authorization,options.redirect]);
  return {json:async()=>url.endsWith('/models')?{data:[]}:{choices:[{message:{content:'测试成功'}}]}};
 };
 await providers.test();
 await providers.text('测试','请确认',{}, {maxTokens:64});
 provider.baseUrl='https://other.invalid/v1';
 await providers.test();
 assert.deepEqual(requests,[
  [copy.baseUrl+'/models','Bearer '+copyKey,'error'],
  [copy.baseUrl+'/chat/completions','Bearer '+copyKey,'error'],
  [provider.baseUrl+'/models','Bearer '+defaultKey,undefined]
 ]);
});
test('非口播图片、视频、查询与下载按能力鉴权，跨源产物不携带密钥',async t=>{
 const {root,service,secrets}=fixture(t),imageKey=fresh(),videoKey=fresh(),avatarKey=fresh();await saveKeys(secrets,{capabilityKeys:{image:imageKey,video:videoKey,avatar:avatarKey}});const p=service.providers,g=new StoryGenerator(service.store,service.media,p),input={prompt:'测试画面',aspect:'16:9',duration:4},seen=[];Object.assign(p.config(),{storyImageProtocol:'compatible',storyImageBaseUrl:'https://image.invalid/v1',storyImageModel:'image',storyVideoProtocol:'bridge',storyVideoBaseUrl:'https://video.invalid/submit',storyVideoModel:'video'});g.fitImageAndRegister=async()=>({id:'image-fixture'});g.register=async()=>({id:'video-fixture'});const file=path.join(root,'input.png');fs.writeFileSync(file,'图片接口夹具');const image={id:'image',path:file,name:'input.png'};
 p.request=async(url,options)=>{const host=new URL(url).hostname,scope=host.split('.')[0],expected=scope==='image'?imageKey:scope==='video'?videoKey:'';assert((options.headers.Authorization||'')===(expected?'Bearer '+expected:''));seen.push({url,scope});if(url.endsWith('/images/generations'))return {json:async()=>({data:[{url:'https://image.invalid/file.png'}]})};if(url.endsWith('/submit'))return {json:async()=>({status:'succeeded',jobId:'job',videoUrl:'https://video.invalid/file.mp4'})};return {arrayBuffer:async()=>Buffer.from('产物接口夹具')};};await g.cloudImage(input,'提示',[],root,{});await g.cloudVideo(input,image,{});await g.download('https://cdn.invalid/file',path.join(root,'cdn'),'https://image.invalid/v1',{},'image');assert.deepEqual(seen.map(row=>row.scope),['image','image','video','video','cdn']);assert((await p.sameOriginHeaders('https://avatar.invalid/result','https://avatar.invalid/submit','avatar')).Authorization==='Bearer '+avatarKey);assert.deepEqual(await p.sameOriginHeaders('https://cdn.invalid/result','https://avatar.invalid/submit','avatar'),{});
});
test('模型发现优先独立密钥，明确清除草稿沿用临时全局，忽略未勾选值且不持久化',async t=>{
 const {service,secrets}=fixture(t),own=fresh(),global=fresh(),temporary=fresh();await saveKeys(secrets,{key:global,capabilityKeys:{tts:own}});const discovery=service.providers;const {ModelDiscovery}=require('../server/model-discovery.cjs'),finder=new ModelDiscovery(discovery);let expected=own;finder.json=async(url,options)=>{assert(options.headers.Authorization==='Bearer '+expected);return {data:[{id:'模型'}]};};const input={requestId:'key-discovery',capability:'tts',provider:{ttsProtocol:'compatible',ttsBaseUrl:'https://tts.invalid/v1'}};assert.equal((await finder.discover(input)).status,'ready');expected=temporary;assert.equal((await finder.discover({...input,changeKey:true,key:temporary,capabilityKeys:{tts:''}})).status,'ready');expected=global;assert.equal((await finder.discover({...input,changeKey:false,key:temporary,capabilityKeys:{tts:''}})).status,'ready');assert(await effectiveKey(secrets,'tts')===own);
});
test('数字人口型提交与同源产物下载使用avatar独立密钥，不读取其他能力',async t=>{
 const {root,service,secrets}=fixture(t),own=fresh();await saveKeys(secrets,{key:fresh(),capabilityKeys:{avatar:own,video:fresh()}});const p=service.providers,d=service.store.draft();Object.assign(p.config(),{avatarProtocol:'compatible',avatarUrl:'https://avatar.invalid/submit'});const audioFile=path.join(root,'drive.wav'),videoFile=path.join(root,'reference.mp4');fs.writeFileSync(audioFile,'音频路由夹具');fs.writeFileSync(videoFile,'视频路由夹具');const audio=service.store.addAsset(audioFile),video=service.store.addAsset(videoFile);service.store.data.avatars.push({id:'shape-fixture',assetId:video.id,name:'形象'});d.video.avatarId='shape-fixture';d.video.audioId=audio.id;d.video.mode='single';service.media.probe=async()=>({format:{duration:1},streams:[{codec_type:'video'}]});const calls=[];p.request=async(url,options)=>{assert(options.headers.Authorization==='Bearer '+own);calls.push(url);return {json:async()=>({status:'succeeded',videoUrl:'https://avatar.invalid/result.mp4'}),arrayBuffer:async()=>Buffer.from('数字人接口产物夹具')};};await p.avatar(d,{signal:new AbortController().signal,remote(){}});assert.deepEqual(calls,['https://avatar.invalid/submit','https://avatar.invalid/result.mp4']);
});
test('独立密钥草稿仅明确修改时发送，空值需明确清除，输入校验保留草稿',async()=>{
 const {createKeyDrafts,keyChanges}=await import('../src/provider-key-drafts.mjs'),drafts=createKeyDrafts();assert.deepEqual(keyChanges(drafts,{validate:true}),{});drafts.tts.action='set';assert.throws(()=>keyChanges(drafts,{validate:true}),/尚未填写/);assert(drafts.tts.error);drafts.tts.value=fresh();assert(Object.hasOwn(keyChanges(drafts,{validate:true}),'tts'));assert.equal(drafts.tts.error,'');drafts.tts.action='clear';assert.deepEqual(keyChanges(drafts),{tts:''});assert.deepEqual(keyChanges(drafts,{only:'text'}),{});
});
