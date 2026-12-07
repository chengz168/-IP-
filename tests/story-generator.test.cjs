const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {StoryGenerator,imageGraph,videoGraph,h3Prompt,canvas,validDuration,validPrompt,DEFAULT_CHECKPOINT,DEFAULT_H3}=require('../server/story-generator.cjs');
const {Media,runProcess}=require('../server/media.cjs');
test('素材登记保存失败标记停止批量并回滚副本，不删除源文件',async t=>{
 const {root,store,generator}=fixture(t),source=path.join(root,'source.png');fs.writeFileSync(source,'登记失败夹具');generator.verify=async()=>({width:768,height:1344});store.save=()=>{throw Error('无错误码的保存失败');};
 await assert.rejects(generator.register(source,'image',{aspect:'9:16',inputHash:'hash',revision:1},{},{}),error=>error.message==='无错误码的保存失败'&&error.stopBatch===true);
 assert.equal(store.data.assets.length,0);assert(fs.existsSync(source));assert(!fs.existsSync(path.join(root,'asset-0.png')));
});
function fixture(t){const root=fs.mkdtempSync(path.join(os.tmpdir(),'story-generator-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));const store={data:{assets:[],settings:{provider:{}}},outputDir:()=>root,asset(id){const asset=this.data.assets.find(row=>row.id===id);if(!asset)throw Error('素材不存在');return asset;},save(){},addAsset(file,extra){const asset={id:'asset-'+this.data.assets.length,type:/\.png$/i.test(file)?'image':'video',path:path.join(root,'asset-'+this.data.assets.length+path.extname(file)),...extra};fs.copyFileSync(file,asset.path);this.data.assets.push(asset);return asset;}};return {root,store,generator:new StoryGenerator(store,new Media(store),{headers:async()=>({Authorization:'Bearer secret'}),request:async()=>{throw Error('未配置测试请求');}})};}
function sdxlInfo(){return {CheckpointLoaderSimple:{input:{required:{ckpt_name:[[DEFAULT_CHECKPOINT]]}}},...Object.fromEntries(['KSampler','CLIPTextEncode','EmptyLatentImage','VAEDecode','VAEEncode','LoadImage','SaveImage'].map(name=>[name,{}]))};}
const input=()=>({draftId:'draft',episodeId:'episode',shotId:'shot',prompt:'A red paper kite rises as the child runs across a grassy field. The camera tracks left slowly. Soft wind and footsteps.',duration:4,aspect:'9:16',inputHash:'input-hash',revision:3,image:{assetId:'image'}});
async function frameRgb(generator,file){
 const raw=file+'.rgb';
 await runProcess(generator.media.binaries().ffmpeg,['-v','error','-y','-i',file,'-frames:v','1','-pix_fmt','rgb24','-f','rawvideo',raw]);
 try{return fs.readFileSync(raw);}finally{fs.rmSync(raw);}
}
const fileDigest=file=>require('node:crypto').createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const assertFullHeight=rgb=>{
 assert(rgb.subarray(0,3).some(value=>value>150),'顶部应有真实画面或延展画面');
 assert(rgb.subarray(-3).some(value=>value>150),'底部应有真实画面或延展画面');
};
test('云端竖屏镜头图入库无黑边，保留原始图片摘要，独立资产维持完整构图',async t=>{
 const {root,generator}=fixture(t),source=path.join(root,'cloud.ppm');
 await runProcess(generator.media.binaries().ffmpeg,['-v','error','-y','-f','lavfi','-i','color=red:s=1024x1536','-frames:v','1','-update','1',source]);
 const sha256=fileDigest(source);
 const shot=await generator.fitImageAndRegister(source,{...input(),target:{kind:'shot',shotId:'shot'}},{protocol:'compatible'},root,{});
 assertFullHeight(await frameRgb(generator,shot.path));
 assert.deepEqual(shot.storyGeneration.sourceImage,{width:1024,height:1536,sha256});
 const asset=await generator.fitImageAndRegister(source,{...input(),target:{kind:'asset',assetId:'prop'}},{protocol:'compatible'},root,{});
 assert.deepEqual((await frameRgb(generator,asset.path)).subarray(0,3),Buffer.alloc(3));
 assert.equal(fileDigest(source),sha256);
});
test('H3 上传旧版镜头时移除已确认的本机补边，普通素材保留原边缘',async t=>{
 const {root,store,generator}=fixture(t),source=path.join(root,'archives.png');
 await runProcess(generator.media.binaries().ffmpeg,['-v','error','-y','-f','lavfi','-i','color=red:s=768x1152','-vf','pad=768:1344:0:96,format=rgb24','-frames:v','1','-update','1',source]);
 const sha256=fileDigest(source),sourceAsset={id:'image',type:'image',origin:'story-image',path:source};
 store.data.assets.push(sourceAsset);
 const metadata={protocol:'compatible',fitPolicy:'aspect-fit-black-pad',target:{kind:'shot'},outputSha256:sha256};
 let uploaded;
 generator.comfy.upload=async(_base,file)=>{uploaded={digest:fileDigest(file),rgb:await frameRgb(generator,file)};return {subfolder:'test',name:'first.png',type:'input',sha256:uploaded.digest};};
 generator.executeComfy=async remote=>remote;
 sourceAsset.storyGeneration=metadata;
 const remote=await generator.video(input());
 assertFullHeight(uploaded.rgb);
 assert.deepEqual(remote.references[0].prepared,{width:576,height:1024,sha256:uploaded.digest,fit:'blur',sourceCrop:{x:0,y:96,width:768,height:1152}});
 sourceAsset.origin='import';
 await generator.video(input());
 assert.deepEqual(uploaded.rgb.subarray(0,3),Buffer.alloc(3));
 assert.equal(fileDigest(source),sha256);
});
test('H3 首帧送审绑定上传摘要，任务记录中的摘要变化时禁止提交',async t=>{
 const {generator,root,store}=fixture(t),source=path.join(root,'original.png');
 await runProcess(generator.media.binaries().ffmpeg,['-v','error','-y','-f','lavfi','-i','color=red:s=64x112','-frames:v','1','-update','1',source]);
 store.data.assets.push({id:'image',type:'image',path:source});
 store.data.settings.provider.textRoles={enabled:true,review:{baseUrl:'https://review.invalid/v1',model:'claude-test'}};
 let request,submits=0;
 generator.providers.text=async(_system,user)=>{
  assert(!user.includes('original.png'));
  assert(!user.includes('.story-video-input-'));
  request=JSON.parse(user.split('\n\n')[1]);
  return {text:JSON.stringify({approved:true,score:94,summary:'动作明确',issues:[],warnings:[],suggestions:[]}),request:{model:'claude-test',protocol:'compatible'}};
 };
 generator.comfy.upload=async(_base,file)=>{
  assert.equal(request.references[0].sha256,fileDigest(source));
  assert.equal(request.references[0].prepared.sha256,fileDigest(file));
  return {subfolder:'test',name:'first.png',type:'input',sha256:fileDigest(file)};
 };
 generator.comfy.observe=async()=>({bind(){},close(){}});
 generator.comfy.submit=async()=>{submits++;return 'original-prompt';};
 generator.waitComfy=async(id,remote)=>({id,remote});
 const result=await generator.video(input(),{assertVideoSource(){}});
 assert.deepEqual(result.remote.references[0].prepared,request.references[0].prepared);
 assert.equal(result.remote.references[0].path,undefined);
 await assert.rejects(generator.video(input(),{
  assertVideoSource(){},
  remote(id,record){if(!id)record.references[0].prepared.sha256='changed';}
 }),/首尾帧.*预审凭据不一致/);
 generator.comfy.upload=async()=>({subfolder:'test',name:'first.png',type:'input',sha256:'changed'});
 await assert.rejects(generator.video(input(),{assertVideoSource(){}}),/首尾帧上传凭据.*不符/);
 assert.equal(submits,1);
});
test('H3非口播图来自首帧，无口播音频和口型固定提示',()=>{const graph=videoGraph({input:input(),image:'first.png'});assert.equal(graph['11'].inputs.conditioning[0],'6');assert(!Object.values(graph).some(row=>['LoadAudio','MiniMaxH3AddGuide'].includes(row.class_type)));assert.equal(graph['1'].inputs.unet_name,DEFAULT_H3);assert.equal(graph['6'].inputs.length%17,5);assert(graph['6'].inputs.length>=4*24);assert.match(h3Prompt(input()),/integrated_multimodal_description:[\s\S]*overall_soundscape:[\s\S]*non_diegetic_music:/);assert.match(graph['6'].inputs.prompt,/4\.00 seconds/);assert.match(graph['6'].inputs.prompt,/kite/);});

test('H3提示词不重复追加已经包含在当前画面要求中的局部补充',()=>{
 const repeated='保持同一人物和收纳盒，双手留在裤袋内。';
 const prompt=validPrompt({prompt:`Scene: 玄关近景\nAction: ${repeated}`,aspect:'9:16',duration:5,instruction:repeated});
 assert.equal((prompt.match(new RegExp(repeated,'g'))||[]).length,1);
 assert.match(prompt,/Scene: 玄关近景/);
});
test('图片纯文本与参考图路径有不同latent和明确弱参考强度',()=>{const plain=imageGraph({prompt:'scene'}),guided=imageGraph({prompt:'scene',image:'refs.png'});assert.equal(plain['1'].inputs.ckpt_name,DEFAULT_CHECKPOINT);assert.deepEqual(plain['5'].inputs.latent_image,['4',0]);assert.equal(plain['5'].inputs.denoise,1);assert.deepEqual(guided['5'].inputs.latent_image,['8',0]);assert(guided['5'].inputs.denoise<1);assert.equal(guided['9'].inputs.image,'refs.png');});
test('画幅、时长、缺失图片与错误参考资产提前拒绝，不提交',async t=>{const {generator,store}=fixture(t);assert.throws(()=>canvas('2:3'),/画幅/);assert.deepEqual(canvas('4:3'),[1024,768]);assert.deepEqual(canvas('3:4',true),[768,1024]);for(const duration of [0,3.9,15.1,NaN,'4'])assert.throws(()=>validDuration(duration),/4至15/);await assert.rejects(generator.image({prompt:'',aspect:'9:16'}),/提示词/);await assert.rejects(generator.video({...input(),duration:3}),/4至15/);await assert.rejects(generator.video(input()),/素材不存在/);store.data.assets.push({id:'bad',type:'video'});await assert.rejects(generator.image({...input(),references:[{assetId:'bad'}]}),/参考资产必须/);assert.equal(store.data.assets.length,1);});
test('本地探测根据真实object_info模型列表与节点判断ready，不提交任务',async t=>{const {generator}=fixture(t);let calls=0;generator.comfy.json=async(base,route)=>{calls++;assert.equal(route,'/object_info');return {CheckpointLoaderSimple:{input:{required:{ckpt_name:[[DEFAULT_CHECKPOINT]]}}},UNETLoader:{input:{required:{unet_name:[[DEFAULT_H3]]}}},...Object.fromEntries(['KSampler','CLIPTextEncode','EmptyLatentImage','VAEDecode','VAEEncode','LoadImage','SaveImage','MiniMaxH3ImageToVideo','MiniMaxH3SigmaShift','VAEDecodeAudio','CreateVideo','SaveVideo','BasicScheduler','BasicGuider','SamplerCustomAdvanced','RandomNoise','KSamplerSelect'].map(name=>[name,{}])),CLIPLoader:{input:{required:{clip_name:[['qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors']]}}},VAELoader:{input:{required:{vae_name:[['minimax_h3_video_vae_int8_convrot.safetensors','minimax_h3_audio_vae_fp32.safetensors']]}}},LoraLoaderModelOnly:{input:{required:{lora_name:[['minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16.safetensors']]}}}};};const result=await generator.check();assert.equal(calls,2);assert(result.image.ready);assert(result.video.ready);});
test('提交回包丢失只提交一次，提前持久化完整图凭据',async t=>{const {generator}=fixture(t),events=[];let calls=0;generator.comfy.observe=async()=>({close(){}});generator.comfy.submit=async()=>{calls++;throw Object.assign(Error('连接断开'),{unknown:true});};const remote={kind:'story-comfy-image-v1',baseUrl:'http://127.0.0.1:8188',clientId:'client',graph:imageGraph({prompt:'scene'}),mediaKind:'image',outputNode:'7',input:input(),submissionState:'submitting'};await assert.rejects(generator.executeComfy(remote,{remote:(id,details)=>events.push({id,details})}),error=>error.unknown===true);assert.equal(calls,1);assert.equal(events[0].id,'');assert.deepEqual(events[0].details.graph,remote.graph);assert.equal(events[0].details.submissionState,'submitting');});
test('恢复只查找原任务再收集，不再次提交',async t=>{const {generator}=fixture(t);let discovered=0,submitted=0;generator.comfy.discover=async()=>{discovered++;return 'original';};generator.comfy.submit=async()=>{submitted++;};generator.comfy.observe=async()=>({bind(id){assert.equal(id,'original');},close(){}});generator.waitComfy=async(id,remote)=>{assert.equal(id,'original');return {id:'collected',input:remote.input};};const result=await generator.recover({remoteId:'',remote:{kind:'story-comfy-image-v1',baseUrl:'http://127.0.0.1:8188',graph:{},clientId:'client',input:input()}});assert.equal(result.id,'collected');assert.equal(discovered,1);assert.equal(submitted,0);});
test('取消仅定向当前prompt，保留未知待查询，不全局interrupt',async t=>{const {generator}=fixture(t),controller=new AbortController(),calls=[];generator.comfy.observe=async()=>({bind(){},close(){}});generator.waitComfy=async()=>{controller.abort();controller.signal.throwIfAborted();};generator.comfy.json=async(base,route,options)=>{calls.push([route,JSON.parse(options.body)]);return {};};await assert.rejects(generator.executeComfy({baseUrl:'http://127.0.0.1:8188',graph:{},clientId:'c'},{signal:controller.signal},'only-this'),error=>error.unknown===true);assert.deepEqual(calls,[['/queue',{delete:['only-this']}],['/interrupt',{prompt_id:'only-this'}]]);});
test('云图有参考必须走真实edits并上传全部图片，失败不回退纯文本',async t=>{const {generator,root,store}=fixture(t);const file=path.join(root,'ref.png');fs.writeFileSync(file,'fixture');store.data.settings.provider={storyImageProtocol:'compatible',storyImageBaseUrl:'https://model.test/v1',storyImageModel:'edit-model'};store.data.assets.push({id:'image',path:file,type:'image'});let submissions=0;generator.providers.request=async(url,options)=>{submissions++;assert.equal(url,'https://model.test/v1/images/edits');assert(options.body instanceof FormData);assert.equal(options.body.getAll('image[]').length,2);throw Error('服务不支持参考图');};await assert.rejects(generator.image({...input(),references:[{assetId:'image',storyAssetId:'character'},{assetId:'image',storyAssetId:'scene'}]}),error=>error.unknown===true&&/参考图/.test(error.message));assert.equal(submissions,1);});
test('跨域产物下载不泄露模型授权头',async t=>{const {generator,root}=fixture(t);generator.providers.request=async(url,options)=>{assert.equal(url,'https://cdn.test/output');assert.deepEqual(options.headers,{});return {arrayBuffer:async()=>Buffer.from('test')};};await generator.download('https://cdn.test/output',path.join(root,'download'),'https://model.test/v1');});
test('视频桥已确认失败不登记素材，未知ID不重交',async t=>{const {generator,store}=fixture(t);await assert.rejects(generator.waitBridge({status:'failed',error:'模型失败'},'job',{baseUrl:'https://bridge.test'}),error=>error.remoteConfirmed===true&&!error.unknown);await assert.rejects(generator.waitBridge({status:'running'},'job',{baseUrl:'https://bridge.test'}),error=>error.unknown===true);assert.equal(store.data.assets.length,0);});
test('云图明确HTTP拒绝可标失败，网络断开仍保留未知',async t=>{const {generator,store}=fixture(t);store.data.settings.provider={storyImageProtocol:'compatible',storyImageBaseUrl:'https://model.test/v1',storyImageModel:'model'};generator.providers.request=async()=>{throw Error('模型服务返回HTTP 404：接口不存在');};await assert.rejects(generator.image(input()),error=>error.remoteConfirmed===true&&!error.unknown);generator.providers.request=async()=>{throw Error('无法连接模型服务，请检查地址与网络');};await assert.rejects(generator.image(input()),error=>error.unknown===true);assert.equal(store.data.assets.length,0);});
test('本地多绑定必须明确主参考，只上传选定图并留存其余文本引用',async t=>{const {generator,root,store}=fixture(t);for(const id of ['paper','stream']){const file=path.join(root,id+'.png');fs.writeFileSync(file,id);store.data.assets.push({id,type:'image',path:file});}const data={...input(),references:[{assetId:'paper',storyAssetId:'paper-story',name:'纸船',prompt:'single red paper boat'},{assetId:'stream',storyAssetId:'stream-story',name:'溪流',description:'清澈水面',prompt:'clear shallow stream'}]};let submissions=0,uploaded;generator.comfy.json=async(_base,route)=>{assert.equal(route,'/object_info');return sdxlInfo();};generator.preparePrimary=async ref=>{assert.equal(ref.assetId,'paper');return ref.path;};generator.comfy.upload=async(base,file)=>{uploaded=file;return {name:'primary.png',subfolder:'test'};};generator.executeComfy=async remote=>{submissions++;assert.equal(remote.referenceMode,'single-primary-img2img');assert.deepEqual(remote.usedReferenceAssetIds,['paper']);assert.deepEqual(remote.unusedVisualReferenceAssetIds,['stream']);assert.equal(remote.references.length,2);assert.match(remote.graph['2'].inputs.text,/溪流/);assert.match(remote.referenceLimitation,/其他绑定以文本/);return {id:'generated'};};await assert.rejects(generator.image(data),/指定主参考/);await assert.rejects(generator.image({...data,primaryReferenceAssetId:'missing'}),/不在/);assert.equal(submissions,0);const result=await generator.image({...data,primaryReferenceAssetId:'paper-story'});assert.equal(result.id,'generated');assert.equal(uploaded,path.join(root,'paper.png'));assert.equal(submissions,1);});
async function realFixture(t){const value=fixture(t),{root,store,generator}=value;store.data.settings.ffmpegPath=process.env.FFMPEG_PATH||'F:/Software/轻语IP智能体/aigc-human/resources/ffmpeg/bin/ffmpeg.exe';store.data.settings.ffprobePath=process.env.FFPROBE_PATH||'F:/Software/轻语IP智能体/aigc-human/resources/ffmpeg/bin/ffprobe.exe';try{await generator.media.check();}catch(error){t.skip('FFmpeg未配置：'+error.message);return;}for(const [id,color,freq] of [['red','red',440],['blue','blue',880]]){const file=path.join(root,id+'.mp4');await runProcess(generator.media.binaries().ffmpeg,['-v','error','-y','-f','lavfi','-i',`color=c=${color}:s=64x48:r=24`,'-f','lavfi','-i',`sine=frequency=${freq}:sample_rate=48000`,'-t','1','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac',file]);store.data.assets.push({id,type:'video',path:file});}return value;}
test('真实FFmpeg顺序合成保留两段实际音轨，源hash不变，不代表真实模型生成',async t=>{const fixture=await realFixture(t);if(!fixture)return;const {generator,root,store}=fixture,before=store.data.assets.map(row=>fs.readFileSync(row.path)),shots=[{shotId:'one',assetId:'red',duration:1},{shotId:'two',assetId:'blue',duration:1}];const result=await generator.compose({draftId:'d',episodeId:'e',aspect:'16:9',shots,inputHash:'hash',revision:1});assert(result.duration>=1.99&&result.duration<=2.15);assert(result.hasAudio);assert.equal(result.storyGeneration.qualityAccepted,false);assert.deepEqual(result.storyGeneration.shots.map(row=>row.shotId),['one','two']);const pixels=path.join(root,'colors.rgb');await runProcess(generator.media.binaries().ffmpeg,['-v','error','-y','-i',result.path,'-vf','select=eq(n\\,0)+eq(n\\,24),scale=1:1','-fps_mode','passthrough','-pix_fmt','rgb24','-f','rawvideo',pixels]);const rgb=fs.readFileSync(pixels);assert.equal(rgb.length,6);assert(rgb[0]>rgb[2]);assert(rgb[5]>rgb[3]);const raw=path.join(root,'audio.f32');await runProcess(generator.media.binaries().ffmpeg,['-v','error','-y','-i',result.path,'-vn','-ac','1','-ar','48000','-f','f32le',raw]);const audio=fs.readFileSync(raw);for(const offset of [24000,72000]){let energy=0;for(let i=offset;i<offset+4000;i++)energy+=audio.readFloatLE(i*4)**2;assert(energy/4000>.0001);}assert(before.every((buffer,i)=>buffer.equals(fs.readFileSync(store.data.assets[i].path))));});
test('合成拒绝缺镜头、重复ID、错误时长和不匹配上一步旁白',async t=>{const fixture=await realFixture(t);if(!fixture)return;const {generator,store}=fixture,base={aspect:'16:9',shots:[{shotId:'one',assetId:'red',duration:1}]};await assert.rejects(generator.compose({...base,shots:[]}),/没有/);await assert.rejects(generator.compose({...base,shots:[...base.shots,...base.shots]}),/重复/);await assert.rejects(generator.compose({...base,shots:[{shotId:'one',assetId:'red',duration:4}]}),/时长不匹配/);await assert.rejects(generator.compose({...base,shots:[{shotId:'one',assetId:'missing',duration:1}]}),/不存在/);await assert.rejects(generator.compose({...base,shots:[...base.shots,{shotId:'two',assetId:'blue',duration:1}],narration:{assetId:'red'}}),/配音时长/);assert.equal(store.data.assets.length,2);});

// 实际媒体检查会异步返回，模拟检查期间和登记校验期间同路径文件被外部替换。
test('普通参考生成也拒绝参考图片在解码校验期间变化，不登记候选',async t=>{
 const {root,store,generator}=fixture(t),reference=path.join(root,'reference.png'),output=path.join(root,'result.png');fs.writeFileSync(reference,'原参考');fs.writeFileSync(output,'结果');store.data.assets.push({id:'reference',type:'image',path:reference});
 const sha256=require('node:crypto').createHash('sha256').update(fs.readFileSync(reference)).digest('hex');generator.verify=async()=>{fs.writeFileSync(reference,'不同参考');return {width:768,height:1344};};
 await assert.rejects(generator.register(output,'image',{aspect:'9:16'},{references:[{assetId:'reference',sha256}]}),/参考图片.*变化/);assert.equal(store.data.assets.length,1);assert(fs.existsSync(reference));
});
test('通用故事合成真实旁白摘要落盘，检查期间替换同长度旁白被拒绝',async t=>{
 const value=await realFixture(t);if(!value)return;const {root,store,generator}=value,ffmpeg=generator.media.binaries().ffmpeg,digest=file=>require('node:crypto').createHash('sha256').update(fs.readFileSync(file)).digest('hex');
 const narration=path.join(root,'narration.wav'),alternate=path.join(root,'alternate.wav');for(const [file,frequency] of [[narration,300],[alternate,900]])await runProcess(ffmpeg,['-v','error','-y','-f','lavfi','-i','sine=frequency='+frequency+':sample_rate=48000','-t','2',file]);store.data.assets.push({id:'narration',type:'audio',path:narration});
 const input={aspect:'16:9',shots:[{shotId:'one',assetId:'red',duration:1},{shotId:'two',assetId:'blue',duration:1}],narration:{assetId:'narration'},inputHash:'frozen',revision:1};
 const expected=digest(narration),result=await generator.compose(input);assert.equal(result.storyGeneration.narrationSha256,expected);assert.equal(result.storyGeneration.narrationAssetId,'narration');
 const count=store.data.assets.length,probe=generator.probe.bind(generator);let changed=false;generator.probe=async(file,ctx)=>{const data=await probe(file,ctx);if(file===narration&&!changed){changed=true;fs.copyFileSync(alternate,narration);}return data;};
 await assert.rejects(generator.compose(input),/检查期间旁白音频已变化/);assert(changed);assert.equal(store.data.assets.length,count);
});

test('真实FFmpeg混音按原声比例降低并启用峰值保护，旁白保持原响度',async t=>{
 const value=await realFixture(t);if(!value)return;const {root,generator}=value,ffmpeg=generator.media.binaries().ffmpeg;
 const narration=path.join(root,'narration-mix.wav');await runProcess(ffmpeg,['-v','error','-y','-f','lavfi','-i','sine=frequency=300:sample_rate=48000','-t','2',narration]);value.store.data.assets.push({id:'narration-mix',type:'audio',path:narration});
 const base={aspect:'16:9',shots:[{shotId:'one',assetId:'red',duration:1},{shotId:'two',assetId:'blue',duration:1}],narration:{assetId:'narration-mix'},inputHash:'mix',revision:1};
 const full=await generator.compose(base),reduced=await generator.compose({...base,audioMix:{version:1,originalAudioVolume:.2,limiter:.95}});
 assert.deepEqual(reduced.storyGeneration.audioMix,{version:1,originalAudioVolume:.2,limiter:.95});assert.match(reduced.storyGeneration.audioPolicy,/scale-original-and-mix.*limiter/);
 // 用不同频率区分旁白和原声，避免仅以总响度变小冒充旁白保真。
 const samples=async(file,channels=1)=>{const raw=path.join(root,path.basename(file)+'.f32');await runProcess(ffmpeg,['-v','error','-y','-i',file,'-vn','-ss','0.2','-t','0.6','-ac',String(channels),'-ar','48000','-f','f32le',raw]);const bytes=fs.readFileSync(raw);return Array.from({length:Math.floor(bytes.length/4)},(_,i)=>bytes.readFloatLE(i*4));};
 const amplitude=(audio,freq)=>{let re=0,im=0;for(let i=0;i<audio.length;i++){const angle=2*Math.PI*freq*i/48000;re+=audio[i]*Math.cos(angle);im+=audio[i]*Math.sin(angle);}return 2*Math.hypot(re,im)/audio.length;};
 const fullAudio=await samples(full.path),reducedAudio=await samples(reduced.path),originalRatio=amplitude(reducedAudio,440)/amplitude(fullAudio,440),narrationRatio=amplitude(reducedAudio,300)/amplitude(fullAudio,300);
 assert(originalRatio>.18&&originalRatio<.22,'原声440Hz应降到20%附近');assert(narrationRatio>.97&&narrationRatio<1.03,'旁白300Hz不应随原声一起变小');
 const silent=await generator.compose({...base,audioMix:{version:1,originalAudioVolume:0,limiter:.95}}),silentAudio=await samples(silent.path);assert(amplitude(silentAudio,440)<amplitude(fullAudio,440)*.01,'0%应去除镜头原声');assert(amplitude(silentAudio,300)>amplitude(fullAudio,300)*.97);
 // 构造相同高电平频率，检查相加超载时的峰值，而不是只检查有音轨。
 const loudNarration=path.join(root,'loud-narration.wav'),loudShot=path.join(root,'loud-shot.mp4');await runProcess(ffmpeg,['-v','error','-y','-f','lavfi','-i','sine=frequency=440:sample_rate=48000','-af','volume=7','-t','1',loudNarration]);await runProcess(ffmpeg,['-v','error','-y','-f','lavfi','-i','color=c=green:s=64x48:r=24','-i',loudNarration,'-t','1','-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac',loudShot]);value.store.data.assets.push({id:'loud-shot',type:'video',path:loudShot},{id:'loud-narration',type:'audio',path:loudNarration});
 const loud=await generator.compose({aspect:'16:9',shots:[{shotId:'loud-one',assetId:'loud-shot',duration:1}],narration:{assetId:'loud-narration'},audioMix:{version:1,originalAudioVolume:1,limiter:.95},inputHash:'loud',revision:1}),loudAudio=await samples(loud.path,2),peak=Math.max(...loudAudio.map(Math.abs));assert(peak>.8&&peak<1,'逐声道峰值保护经AAC解码后应仍留余量');
 const noNarration=await generator.compose({...base,narration:null,audioMix:{version:1,originalAudioVolume:0,limiter:.95}}),muted=await samples(noNarration.path);assert(Math.max(...muted.map(Math.abs))<1e-6,'无旁白的0%原声也应静音');
 t.diagnostic(JSON.stringify({originalRatio,narrationRatio,limitedDecodedPeak:peak,noNarrationMuted:true}));
 const info=await generator.probe(reduced.path);assert(info.streams.some(row=>row.codec_type==='audio'));assert(Number(info.format.duration)>1.9&&Number(info.format.duration)<2.1);
});
test('成片登记解码期间旁白文件变化不落盘，保留输入文件',async t=>{
 const {root,store,generator}=fixture(t),narration=path.join(root,'narration.wav'),output=path.join(root,'episode.mp4');fs.writeFileSync(narration,'原旁白');fs.writeFileSync(output,'成片');store.data.assets.push({id:'narration',type:'audio',path:narration});const narrationSha256=require('node:crypto').createHash('sha256').update(fs.readFileSync(narration)).digest('hex');
 generator.verify=async()=>{fs.writeFileSync(narration,'新旁白');return {width:1024,height:576,duration:2};};await assert.rejects(generator.register(output,'video',{aspect:'16:9'},{narrationAssetId:'narration',narrationSha256}),/旁白音频已变化/);assert.equal(store.data.assets.length,1);assert(fs.existsSync(narration));assert(fs.existsSync(output));
});

test('镜头冻结摘要与实际文件不符或探测期间替换时不开始合成',async t=>{
 const {root,store,generator}=fixture(t),file=path.join(root,'shot.mp4');fs.writeFileSync(file,'原镜头');store.data.assets.push({id:'shot',type:'video',path:file});
 const input={aspect:'9:16',shots:[{shotId:'one',assetId:'shot',duration:1,sha256:'wrong'}]};
 await assert.rejects(generator.compose(input),/镜头视频与当前集冻结内容不一致/);
 delete input.shots[0].sha256;generator.probe=async()=>{fs.writeFileSync(file,'新镜头');return {streams:[{codec_type:'video'}],format:{duration:1}};};
 await assert.rejects(generator.compose(input),/检查期间镜头视频已变化/);assert.equal(store.data.assets.length,1);
});

test('成片解码期间镜头视频变化不登记结果，保护原素材',async t=>{
 const {root,store,generator}=fixture(t),file=path.join(root,'shot.mp4'),output=path.join(root,'episode.mp4');fs.writeFileSync(file,'原镜头');fs.writeFileSync(output,'成片');store.data.assets.push({id:'shot',type:'video',path:file});
 const sha256=require('node:crypto').createHash('sha256').update(fs.readFileSync(file)).digest('hex');generator.verify=async()=>{fs.writeFileSync(file,'新镜头');return {width:576,height:1024,duration:1};};
 await assert.rejects(generator.register(output,'video',{aspect:'9:16'},{shots:[{assetId:'shot',sha256}]}),/合成期间镜头视频已变化/);assert.equal(store.data.assets.length,1);assert(fs.existsSync(file));
});

test('首尾帧图同时绑定两张图且尾帧时点对齐实际网格，缺少映射拒绝',()=>{
 const value={...input(),duration:5.31,lastFrame:{assetId:'last'}};const graph=videoGraph({input:value,image:'first.png',lastImage:'last.png',seed:0});
 assert.deepEqual(graph['6'].inputs.first_frame,['17',0]);assert.deepEqual(graph['6'].inputs.last_frame,['18',0]);assert.equal(graph['18'].inputs.image,'last.png');assert.equal(graph['8'].inputs.noise_seed,0);assert.match(graph['6'].inputs.prompt,/Picture 2.*5\.83-second/);assert.match(graph['6'].inputs.prompt,/reaching it at the final frame/);assert.throws(()=>videoGraph({input:value,image:'first.png'}),/缺少/);
});

test('云视频不静默丢弃尾帧或固定种子，非法种子和不支持节点都在上传前拒绝',async t=>{
 const {generator,root,store}=fixture(t),file=path.join(root,'ref.png');fs.writeFileSync(file,'参考夹具');store.data.assets.push({id:'image',type:'image',path:file});let submits=0;generator.cloudVideo=async()=>{submits++;};store.data.settings.provider={storyVideoProtocol:'bridge'};
 for(const extra of [{seed:0},{lastFrame:{assetId:'image'}}])await assert.rejects(generator.video({...input(),...extra}),/未声明支持/);assert.equal(submits,0);
 store.data.settings.provider={storyVideoProtocol:'comfy-h3'};generator.comfy.json=async()=>({MiniMaxH3ImageToVideo:{input:{optional:{}}}});generator.comfy.upload=async()=>{submits++;};await assert.rejects(generator.video({...input(),lastFrame:{assetId:'image'}}),/节点不支持尾帧/);await assert.rejects(generator.video({...input(),seed:-1}),/种子/);assert.equal(submits,0);
});

test('真实首尾帧收片保留生成末段，完整时间轴变速而非裁掉尾帧',async t=>{
 const value=await realFixture(t);if(!value)return;const {root,generator}=value,original=path.join(root,'keyframe-output.mp4'),ffmpeg=generator.media.binaries().ffmpeg;
 await runProcess(ffmpeg,['-v','error','-y','-f','lavfi','-i','color=c=red:s=64x112:r=24:d=5.875','-f','lavfi','-i','sine=frequency=440:sample_rate=48000:duration=5.875','-vf',"drawbox=x=0:y=0:w=iw:h=ih:color=blue:t=fill:enable='gte(t,5.5)'",'-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac','-shortest',original]);
 generator.comfy.request=async()=>({ok:true,arrayBuffer:async()=>fs.readFileSync(original)});
 const material=await generator.collectComfy({filename:'original.mp4'},'original-task',{baseUrl:'http://127.0.0.1:8188',mediaKind:'video',referenceMode:'first-last-frame',references:[],input:{...input(),duration:5.31,lastFrame:{assetId:'last'}}});
 assert.equal(material.storyGeneration.frameGridPolicy,'H3-full-keyframe-timeline-retimed-to-planned-duration');assert(Math.abs(material.duration-5.31)<.15);
 assert(material.storyGeneration.qualityEvidence.analyzedFrames>120);
 assert.equal(material.storyGeneration.qualityEvidence.manualReviewRequired,true);
 assert.equal(material.storyGeneration.qualityAccepted,false);
 const pixel=path.join(root,'last.rgb');await runProcess(ffmpeg,['-v','error','-y','-sseof','-0.1','-i',material.path,'-frames:v','1','-vf','scale=1:1','-pix_fmt','rgb24','-f','rawvideo',pixel]);const bytes=fs.readFileSync(pixel);assert(bytes[2]>bytes[0]+100,'尾帧蓝色末段必须保留，不能只得到裁剪后的红色前段');
});

test('商品首尾模式提示时序对齐网格且不沿用裁尾指令',()=>{
 const {productMotionTiming}=require('../server/product-prompt.cjs');const prompt=productMotionTiming({productIntroduction:{version:1},duration:1.2,lastFrame:{assetId:'tail'}});assert.match(prompt,/4\.42 seconds/);assert.match(prompt,/retimed to 1\.20 seconds/);assert.match(prompt,/no tail will be trimmed/);assert.doesNotMatch(prompt,/this tail will be trimmed/);
});


test('首尾图真实准备后绑定两份上传，固定零种子保持，尾帧上传期间改写首帧拒绝提交',async t=>{
 const value=await realFixture(t);if(!value)return;const {root,generator,store}=value,ffmpeg=generator.media.binaries().ffmpeg;
 for(const [id,color]of [['first','red'],['last','blue']]){const file=path.join(root,id+'.png');await runProcess(ffmpeg,['-v','error','-y','-f','lavfi','-i','color=c='+color+':s=64x112','-frames:v','1','-update','1',file]);store.data.assets.push({id,type:'image',path:file});}
 generator.comfy.json=async()=>({MiniMaxH3ImageToVideo:{input:{optional:{last_frame:['IMAGE']}}}});let uploaded=[],submitted=0;
 generator.comfy.upload=async(_base,file)=>{uploaded.push(path.basename(file));return {subfolder:'test',name:path.basename(file),type:'input',sha256:fileDigest(file)};};generator.executeComfy=async remote=>{submitted++;assert.equal(remote.referenceMode,'first-last-frame');assert.equal(remote.graph['8'].inputs.noise_seed,0);assert.deepEqual(remote.references.map(x=>[x.assetId,x.role]),[['first','first-frame'],['last','last-frame']]);assert.equal(remote.graph['18'].inputs.image,'test/last-frame.png');return {id:'mock-result'};};
 const data={...input(),image:{assetId:'first'},lastFrame:{assetId:'last'},seed:0};await generator.video(data);assert.deepEqual(uploaded,['first-frame.png','last-frame.png']);assert.equal(submitted,1);
 generator.comfy.upload=async(_base,file)=>{if(path.basename(file)==='last-frame.png')fs.writeFileSync(store.asset('first').path,'准备期间首帧被改写');return {subfolder:'test',name:path.basename(file),type:'input',sha256:fileDigest(file)};};await assert.rejects(generator.video(data),/上传期间已变化/);assert.equal(submitted,1);
});
