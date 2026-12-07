const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {Store,createDraft}=require('./store.cjs');
const {Media,parseSrt,toSrt}=require('./media.cjs');
const {Runtime}=require('./runtime.cjs');
const {Providers}=require('./providers.cjs');
const {Backups}=require('./backup.cjs');
const {WindowsSpeech}=require('./windows-speech.cjs');
const {summarizeTasks}=require('./task-state.cjs');
const {SubtitleFonts}=require('./subtitle-fonts.cjs');
const {SubtitlePreview}=require('./subtitle-preview.cjs');
const {keyState,saveKeys}=require('./provider-keys.cjs');
const {textTimeoutSeconds}=require('./prompt-catalog.mjs');
const {normalizeTextRoles,textRoleNames,textRoleConfigured}=require('./text-model-routing.mjs');
const {reviewTextOutput,copyOptions}=require('./text-role-review.cjs');
const {buildVoicePromptExpert}=require('./voice-prompt-expert.cjs');
const {compilePromptExpert}=require('./prompt-expert.cjs');
const {preflightPromptExpert}=require('./prompt-expert-runtime.cjs');
const {STORY_MODEL_FIELDS,storyModelSettingsPatch}=require('./story-model-settings.cjs');
const {assertShortDramaSafety}=require('./short-drama-safety.cjs');
const supportedThemes=require('./themes.json').map(([id])=>id);

function createService(root,secrets={get:async()=>'',set:async()=>{throw new Error('此环境尚未配置密钥存储');}},options={}){
  fs.mkdirSync(root,{recursive:true});const lockFile=path.join(root,'active-service.lock');const owner=crypto.randomUUID();
  if(fs.existsSync(lockFile)){let lock;try{lock=JSON.parse(fs.readFileSync(lockFile,'utf8'));}catch{throw new Error('数据目录正在初始化，请稍后重试');}let alive=true;try{process.kill(lock.pid,0);}catch(e){if(e.code==='ESRCH')alive=false;}if(alive)throw new Error('此数据目录已由另一个工作台进程使用，请先关闭浏览器开发服务或桌面实例');fs.rmSync(lockFile);}
  fs.writeFileSync(lockFile,JSON.stringify({pid:process.pid,owner}),{flag:'wx'});
  const release=()=>{try{if(JSON.parse(fs.readFileSync(lockFile,'utf8')).owner===owner)fs.rmSync(lockFile);}catch{}};process.once('exit',release);
  const store=new Store(root);const media=new Media(store);const runtime=new Runtime(store);const providers=new Providers(store,media,secrets);const prompts=new (require('./prompt-library.cjs').PromptLibrary)(store);
  const license=options.license||require('./license.cjs').createLicenseManager({root,safeStorage:options.safeStorage});
  const localEnvironment=options.localEnvironment||new (require('./local-environment.cjs').LocalEnvironment)(store,{enabled:options.manageLocalEnvironment===true});
  // 运行状态独立于业务数据，只有实际桌面入口启用服务管理，测试和只读脚本不启动模型服务。
  if(localEnvironment.enabled)store.localEnvironment=localEnvironment;
  if(options.builtinAvatars)require('./builtin-avatars.cjs').ensureBuiltinAvatars(store);
  const modelDiscovery=new (require('./model-discovery.cjs').ModelDiscovery)(providers);
  const backups=new Backups(store,runtime);
  const subtitleFonts=new SubtitleFonts(store),subtitlePreview=new SubtitlePreview(media,subtitleFonts);
  const bgmLibrary=new (require('./bgm-library.cjs').BgmLibrary)(store,media,providers);media.music=bgmLibrary;
  const templatePreview=new (require('./subtitle-template-preview.cjs').SubtitleTemplatePreview)(media);
  const run=async(type,id,parameters,work)=>runtime.run(type,id,parameters,work);
  const attach=(id,field,asset,snapshot)=>{const d=store.draft(id);const group=field.split('.')[0];const signature=value=>JSON.stringify(group==='voice'?{text:value.finalText,voice:{...value.voice,audioId:undefined}}:group==='video'?{voice:value.voice.audioId,video:{...value.video,assetId:undefined}}:{video:value.video.assetId,edit:{...value.edit,resultId:undefined}});if(signature(d)!==signature(snapshot))return {...asset,stale:true};const next=structuredClone(d);let target=next;const keys=field.split('.');for(const key of keys.slice(0,-1))target=target[key];target[keys.at(-1)]=asset.id;store.updateDraft(next,{preserveCurrentId:true});return asset;};
  const commerceToken=draft=>require('./story-commerce.cjs').assertCommerceBindingCurrentSync({store},{id:draft.id,story:draft.story})?.bindingHash||'';
  const assertCommerceToken=(id,token)=>{if(commerceToken(store.draft(id))!==token)throw Error('商品来源绑定已变化，本次结果已过期，请重新核对');};
  async function renderDraft(draft,ctx){
    // 手动与自动剪辑共用同一来源守卫，不把过期产物挂回当前作品。
    const token=commerceToken(draft),asset=await service.pipMatching.render(draft,ctx);
    ctx.signal?.throwIfAborted();
    try{assertCommerceToken(draft.id,token);}catch(error){return {...asset,stale:true,staleReason:error.message};}
    return asset;
  }
  // 声音任务在进入运行时前先由提示词专家生成中文节奏计划；该计划只读现有音色，不覆盖用户资源。
  const voiceRunParameters=(draft,input,context,extra={})=>{const profile=context.voices.find(item=>item.id===draft.voice?.profile),expert=buildVoicePromptExpert({text:input.text||draft.finalText,request:input,provider:context.provider,voice:draft.voice,voiceProfile:profile,remoteVoiceId:profile?.remoteId||context.provider.voice,systemVoice:input.systemVoice||draft.voice?.systemVoice||context.provider.systemVoice,...extra});return {...extra,input,prompt:expert.prompt.compiled,user:expert.prompt.user,system:expert.prompt.system,negative:expert.prompt.negative,model:{protocol:input.protocol||context.provider.ttsProtocol||'',name:input.model||expert.model.name,revision:expert.model.revision},protocol:input.protocol||context.provider.ttsProtocol||'',source:expert.sourceSnapshot,voicePromptExpert:expert};};
  const reviewGeneratedVoice=(asset,parameters)=>{const {reviewPromptExpert}=require('./prompt-expert.cjs');const base=parameters?.promptExpertReview;if(!base)return null;let outputHash='';try{outputHash=crypto.createHash('sha256').update(fs.readFileSync(asset.path)).digest('hex');}catch{}return reviewPromptExpert(base,{modelExecuted:true,outputSha256:outputHash,mediaChecks:[{label:'媒体类型为音频',passed:asset.type==='audio'},{label:'音频时长有效',passed:Number(asset.duration)>0}],manualReview:false});};
  // 文案创作前的提示词专家记录使用与实际请求相同的模板、用户输入和角色模型。
  const textPromptExpert=(input,kind,user)=>{
    const roles=input.generation?.textRoles;
    if(!roles?.enabled||!textRoleConfigured(roles.review))return null;
    const sourceHash=crypto.createHash('sha256').update(JSON.stringify({kind,input:input.fields,template:input.template,creativePreset:input.creativePreset||null})).digest('hex');
    const records=compilePromptExpert({
      stage:'rewrite',
      route:input.creativePreset?.id||kind,
      model:{name:input.generation.model||kind,protocol:input.generation.protocol},
      sourceSnapshot:{sourceKind:'text-input',sourceHash,creativePreset:input.creativePreset||undefined,contentType:kind},
      systemPreset:{id:'text-generation-default',rules:['保留原始事实、数字、限制和否定条款。','只生成用户要求的内容，不把模型成功当成质量通过。'],negative:['不得凭空新增事实、参数、功效或案例。']},
      projectOverride:{},
      prompt:{system:input.template.content,user,negative:'不得输出标题、分析或原文之外的附言。'}
    });
    return {...records,sourceHash};
  };
  const assertTextPromptCurrent=async(input,kind,settings,id)=>{
    const {textInputMatches}=await import('./text-input.mjs');
    if(!textInputMatches(input,store.draft(id),kind,store.data))throw Object.assign(new Error('文案输入在提示词审核期间已变化，请重新提交'),{evidence:{promptExpertError:'input-changed'}});
    const current=normalizeTextRoles(store.data.settings.provider.textRoles);
    if(JSON.stringify(current)!==JSON.stringify(settings))throw Object.assign(new Error('分阶段模型配置在提示词审核期间已变化，请重新提交'),{evidence:{promptExpertError:'text-role-config-changed'}});
  };
  const accounts=new (require('./account-connections.cjs').AccountConnections)(store,options.accountBrowser,media);
  const publisher=new (require('./publish-jobs.cjs').PublishJobs)(store,accounts,options.accountBrowser);
  // 原生文件选择与拖放/base64导入共用检查，读取已复制的素材，避免桌面导入缺少时长。
  async function importAsset(file,extra={}){
    const asset=store.addAsset(file,extra);
    if(asset.type!=='video'&&asset.type!=='audio')return asset;
    try{
      const info=await media.probe(asset.path),duration=Number(info.format?.duration);
      if(!Number.isFinite(duration)||duration<=0)throw new Error('未读取到有效媒体时长，请检查文件或媒体工具');
      asset.duration=duration;
      if(!info.streams.some(stream=>stream.codec_type==='video')&&info.streams.some(stream=>stream.codec_type==='audio'))asset.type='audio';
    }catch(error){asset.probeError=error.message;}
    // 写盘失败直接报告；不能把存储错误伪装成探测错误。
    store.save();
    return asset;
  }
  async function extractReferenceSource({id,assetId,preferVideo=false,allowSilentVideo=false,sourceUrl,profileIdentity},ctx){const d=structuredClone(store.draft(id)),shareText=sourceUrl===undefined?d.sourceUrl:sourceUrl,{LocalLinkExtractor,shareLink,extractionMode}=require('./local-link-extractor.cjs'),mode=assetId?'asset':profileIdentity?'browser-session':extractionMode(providers.config()),url=assetId?'':shareLink(shareText);if(assetId)return providers.transcribe(assetId,ctx);const parser=new LocalLinkExtractor(store,media,providers);if(mode==='local')return parser.extract(shareText,ctx,{preferVideo,allowSilentVideo});if(mode==='browser-session'){if(!options.videoParserBrowser)throw Error('当前桌面环境未提供抖音解析窗口');ctx.signal?.throwIfAborted();ctx.progress?.(5,'正在后台静默解析分享页');if(!options.videoParserBrowser.status().open)await options.videoParserBrowser.open({silent:true});return options.videoParserBrowser.withSession(url,async session=>{const result=await require('./browser-reference-media.cjs').extractBrowserMedia({browser:options.videoParserBrowser,session,parser,media,directory:store.outputDir(),shareText,preferVideo,allowSilentVideo,ctx});if(result){if(profileIdentity)result.linkSource.identity=session.identity;return result;}if(profileIdentity)throw Error('目标作品未返回可验证的音轨媒体');return parser.extract(shareText,ctx,{cookieFile:session.cookieFile,preferVideo,allowSilentVideo});},{signal:ctx.signal,preferVideo,expectedProfileId:profileIdentity});}const data=await providers.bridge(providers.config().extractUrl,{url},ctx,'extract');if(data?.jobId){ctx.remote(data.jobId,{kind:'reference-extract-v1'});const error=Error('链接服务返回异步任务ID，暂无可靠查询契约，请保留原任务等待确认');error.unknown=true;throw error;}if(typeof data.text!=='string'||!data.text.trim())throw new Error('链接提取服务没有返回文案');return data;}
  const usageState=()=>{try{return providers.usageGuard?.info()||null;}catch(error){return {available:false,message:require('./buyer-errors.cjs').buyerErrorMessage(error)};}};
  const publicState=()=>{const state=store.state();for(const run of state.runs||[])if(run.error)run.error=require('./buyer-errors.cjs').buyerErrorMessage(run.error);return state;};
  const handlers={
    reviewPublish:async({id})=>publisher.review(id),
    publishStatus:async({runId})=>publisher.status(runId),
    openAccountLogin:async({accountId})=>accounts.open(accountId),
    checkAccountConnection:async({accountId})=>accounts.check(accountId),
    closeAccountLogin:async({accountId})=>accounts.close(accountId),
    preparePublish:async({id})=>accounts.prepare(id),
    state:async()=>({...publicState(),brainCollection:{local:typeof options.videoParserBrowser?.collectProfile==='function',platform:'douyin',sampleLimits:{shallow:3,deep:6},scopes:['sample','all']},license:await license.info(),usage:usageState(),localEnvironment:localEnvironment.state(),accounts:accounts.publicState(),avatarQueryRunIds:[...avatarRecovery.controllers.keys()],taskSummaries:summarizeTasks(store.data),...await keyState(secrets)}),
    licenseInfo:async()=>license.info(),
    licenseActivate:async({code})=>license.activate(code),
    // 桌面启动时本地服务是异步拉起的；环境检查先等待同一启动协调器完成，
    // 避免 ComfyUI 仍在加载时把“连接被拒绝”缓存成顶部缺失提醒。
    environmentStatus:async()=>{await localEnvironment.start();return require('./buyer-environment.cjs').buyerEnvironment({store,providers,media,localEnvironment,subtitleFonts});},
    ensureLocalEnvironment:async()=>localEnvironment.start(),
    saveLocalEnvironment:async({settings})=>{if(localEnvironment.state().checking)throw Error('本地环境正在检查或启动，请稍候再保存');if(store.data.runs.some(run=>['running','queued'].includes(run.status))||(store.data.workflowJobs||[]).some(job=>['running','queued','stopping'].includes(job.status)))throw Error('当前有生成任务，请等待或停止后修改启动配置');const value=require('./local-environment.cjs').validateEnvironmentSettings(settings),before=structuredClone(store.data.settings);try{store.data.settings.localEnvironment=value;store.save();}catch(error){store.data.settings=before;throw error;}return localEnvironment.state();},
    avatarOptimize:async p=>{
      const id=p.id||store.data.currentId;store.draft(id);
      if(require('./workflow-state.cjs').workflowActive(store.data,id))throw Error('该任务的自动流程正在执行，请先停止后优化形象');
      if(store.data.runs.some(r=>['avatar','avatar-optimize','avatar-background'].includes(r.type)&&['running','queued','unknown'].includes(r.status)))throw Error('已有视频生成或形象优化任务尚未结束，请先等待或停止');
      if(store.data.runs.some(r=>['speech','speech-test','voice-design','story-image','story-video','story-recover'].includes(r.type)&&['running','queued','unknown'].includes(r.status)))throw Error('已有声音或画面模型任务尚未结束，请先等待、停止或查询原任务');
      return run('avatar-optimize',id,{avatarId:p.avatarId,look:p.look,background:p.background,beautyStrength:p.beautyStrength,backgroundAssetId:p.backgroundAssetId,sourceHash:p.sourceHash},ctx=>require('./avatar-appearance.cjs').processAvatarAppearance(store,media,{...p,id},ctx));
    },
    openExtractBrowser:async()=>{if(!options.videoParserBrowser)throw Error('当前桌面环境未提供抖音解析窗口');return options.videoParserBrowser.open();},
    closeExtractBrowser:async()=>options.videoParserBrowser?.close()||true,
    extractBrowserStatus:async()=>options.videoParserBrowser?.status()||{open:false,url:'',message:'当前环境未提供抖音解析窗口'},
    saveDraft:async p=>store.updateDraft(p),
    confirmCopy:async p=>service.videoPlanning.confirm(p),
    planVideo:async p=>service.videoPlanning.plan(p),
    videoAudioInfo:async({id})=>{const draft=store.draft(id),audioId=draft.video.audioId||draft.voice.audioId;if(!audioId)return null;const asset=store.asset(audioId),info=await media.probe(asset.path),duration=Number(info.format.duration);if(!info.streams.some(stream=>stream.codec_type==='audio')||!Number.isFinite(duration)||duration<=0)throw new Error('驱动文件没有有效音轨或时长，请重新选择音频');return {id:audioId,duration};},
    saveVideoShots:async({id,shots,signature})=>{const {shotInputSignature,validateShots}=await import('./video-shots.mjs');const draft=store.draft(id);if(store.data.runs.some(run=>run.draftId===id&&run.type==='avatar'&&['running','queued','unknown'].includes(run.status)))throw new Error('视频任务尚未结束或远程结果待确认，暂不能修改镜头');if(shotInputSignature(draft)!==signature)throw new Error('视频输入已变化，请重新打开镜头配置');const normalized=validateShots(shots,store.data.avatars);for(const shot of normalized){const avatar=store.data.avatars.find(avatar=>avatar.id===shot.avatarId),asset=store.asset(avatar.assetId);if(asset.type!=='video')throw new Error('镜头形象没有可用的视频素材，请重新上传');}const next=structuredClone(draft);next.video.shots=normalized;return store.updateDraft(next);},
    listSubtitleFonts:async()=>subtitleFonts.list(),
    listBgmResources:async()=>bgmLibrary.list(),
    previewBgmResource:async({resourceId})=>bgmLibrary.preview(resourceId),
    selectBgmResource:async({resourceId})=>{const asset=await bgmLibrary.select(resourceId);const {path:file,...publicAsset}=asset;return publicAsset;},
    coverFontData:async({fontId})=>{const font=subtitleFonts.catalog().find(item=>item.id===fontId);if(!font)throw new Error('所选封面字体已缺失，请重新选择');return {id:font.id,family:font.family,data:fs.readFileSync(font.file).toString('base64')};},
    saveCoverDefault:async({templateId})=>{const templates=require('./cover-templates.json');if(!templates.some(t=>t.id===templateId))throw new Error('封面模板不存在');const before=store.data.settings.coverDefaultTemplate;store.data.settings.coverDefaultTemplate=templateId;try{store.save();}catch(error){if(before===undefined)delete store.data.settings.coverDefaultTemplate;else store.data.settings.coverDefaultTemplate=before;throw error;}return {templateId};},
    subtitleSourceSize:async({id})=>{const draft=store.draft(id),sourceId=draft.edit.sourceId||draft.video.assetId;if(!sourceId)return {width:1080,height:1920};const info=await media.probe(store.asset(sourceId).path),video=info.streams.find(s=>s.codec_type==='video');if(!video?.width||!video?.height)throw new Error('当前视频没有有效画面尺寸，请重新选择视频');return {width:Number(video.width),height:Number(video.height)};},
    previewSubtitle:async({style})=>subtitlePreview.render(style),
    subtitlePreviewSource:async({referenceHeight})=>'data:image/png;base64,'+require('./preview-background.cjs').readPreviewBackground(referenceHeight).toString('base64'),
    previewEditFrame:async({assetId})=>require('./edit-preview-frame.cjs').previewEditFrame(media,assetId),
    previewSubtitleTemplate:async({templateId})=>templatePreview.render(templateId),
    subtitleAuxiliary:async({id,kind})=>{const draft=structuredClone(store.draft(id));return run('subtitle-auxiliary',id,{kind},ctx=>require('./subtitle-auxiliary.cjs').generateAuxiliary(providers,draft,kind,ctx));},
    restoreCaptionHistory:async({id,historyId,signature})=>{
      const {sourceId,archiveRows,restoreSignature}=require('./caption-history.cjs'),draft=store.draft(id),entry=structuredClone(draft.artifacts?.captionHistory?.find(e=>e.id===historyId));
      if(!entry)throw Error('字幕历史不存在，请刷新后重试');
      if(restoreSignature(draft)!==signature)throw Error('视频、字幕或历史已变化，请重新打开字幕历史');
      if(!entry.sourceId||entry.sourceId!==sourceId(draft))throw Error('此字幕属于其他视频，请先切回对应视频');
      const {sourceStamp}=require('./asr-request.cjs'),stamp=sourceStamp(store,entry.sourceId),asset=store.asset(entry.sourceId),info=await media.probe(asset.path),duration=Number(info.format.duration);
      if(asset.type!=='video'||!info.streams.some(s=>s.codec_type==='video')||!Number.isFinite(duration)||duration<=0)throw Error('原视频不可用，暂不能恢复字幕');
      const checked=(await import('./caption-recognition.mjs')).recognitionRows({segments:entry.rows},duration);
      if(restoreSignature(store.draft(id))!==signature||JSON.stringify(sourceStamp(store,entry.sourceId))!==JSON.stringify(stamp))throw Error('视频、字幕或历史已变化，本次未恢复');
      const current=store.draft(id),next=structuredClone(current);
      archiveRows(current,next,'before-restore');
      next.edit.captions=entry.rows.map((r,i)=>({...r,...checked[i]}));delete next.edit.subtitleProofread;
      return store.updateDraft(next,{preserveCurrentId:true});
    },
    proofreadSubtitles:async({id,allowReferenceMapping=false})=>{if(typeof allowReferenceMapping!=='boolean')throw Error('是否允许可信稿字幕映射必须为布尔值');const draft=structuredClone(store.draft(id));const result=await run('subtitle-proofread',id,{allowReferenceMapping},async()=>require('./subtitle-proofread.cjs').preview(draft,store.data,{allowReferenceMapping}));return {...result,runId:store.data.runs.find(r=>r.output===result)?.id};},
    applySubtitleProofread:async({id,runId,selected})=>{const record=store.data.runs.find(r=>r.id===runId&&r.draftId===id&&r.type==='subtitle-proofread'&&r.status==='succeeded');if(!record?.output)throw Error('校对记录不存在，请重新校对');const next=structuredClone(store.draft(id));next.edit.captions=require('./subtitle-proofread.cjs').apply(next,record.output,selected,store.data);next.edit.subtitleProofread={runId,selected,sourceId:next.edit.sourceId||next.video.assetId,referenceKind:record.output.reference.kind,referenceSha256:record.output.referenceSha256,captionsSha256:require('./subtitle-proofread.cjs').hash(JSON.stringify(next.edit.captions))};const prior=record.applications;record.applications=[...(prior||[]),{...next.edit.subtitleProofread,appliedAt:new Date().toISOString()}];try{return store.updateDraft(next);}catch(error){if(prior===undefined)delete record.applications;else record.applications=prior;throw error;}},
    generateEditTitle:async({id})=>{
      if(store.data.runs.some(record=>record.draftId===id&&record.type==='edit-title'&&['running','queued'].includes(record.status))){
        throw Error('该任务正在生成主副标题，请等待或停止后重试');
      }
      const {downstreamDraft}=require('./story-links.cjs');
      const {prepareTitle,generateTitle}=require('./title-generation.cjs');
      const currentDraft=()=>downstreamDraft(store.draft(id));
      const draft=currentDraft(),prepared=prepareTitle(providers,draft);
      return run('edit-title',id,prepared.parameters,ctx=>generateTitle(providers,draft,ctx,{prepared,currentDraft}));
    },
    saveSubtitleStyle:async({id,style})=>{const normalized=await subtitlePreview.validate(style),draft=structuredClone(store.draft(id));draft.edit.subtitleCustom=normalized;draft.edit.subtitleMode='custom';return store.updateDraft(draft);},
    saveAppearance:async({fontSize,theme}={})=>{
      if(fontSize!==undefined&&!['compact','standard','comfortable','large'].includes(fontSize))throw new Error('界面字号无效，请选择紧凑、标准、舒适或大');
      if(theme!==undefined&&!supportedThemes.includes(theme))throw new Error('界面主题无效，请重新选择');
      if(fontSize===undefined&&theme===undefined)throw new Error('没有可保存的外观设置');
      const before={fontSize:store.data.settings.fontSize,theme:store.data.settings.theme};
      if(fontSize!==undefined)store.data.settings.fontSize=fontSize;
      if(theme!==undefined)store.data.settings.theme=theme;
      try{store.save();}catch(error){Object.assign(store.data.settings,before);throw error;}
      return {fontSize:store.data.settings.fontSize,theme:store.data.settings.theme};
    },
    newDraft:async()=>{const d=createDraft();d.template=(await import('./prompt-catalog.mjs')).resolvePrompt('rewrite',store.data).id;d.voice.profile=require('./draft-defaults.cjs').localDefaultVoice(store.data);Object.assign(d.cover,{modelVersion:1,template:store.data.settings.coverDefaultTemplate||'default',fontSize:110,mask:0});store.data.drafts.unshift(d);store.data.currentId=d.id;store.save();return d;},
    selectDraft:async({id})=>{const d=store.draft(id);store.data.currentId=d.id;store.save();return d;},
    deleteDraft:async({id})=>{store.draft(id);if(store.data.workflowJobs?.some(j=>j.draftId===id&&['queued','running','stopping','unknown'].includes(j.status)))throw new Error('自动流程尚未结束或远程结果待确认，请先处理');if(store.data.runs.some(r=>r.draftId===id&&['running','queued'].includes(r.status)))throw new Error('任务正在运行或排队，请先停止');if(store.data.runs.some(r=>r.draftId===id&&r.status==='unknown'))throw new Error('远程任务结果尚未确认，暂不能删除其查询记录');const before=structuredClone(store.data);try{store.data.drafts=store.data.drafts.filter(d=>d.id!==id);if(store.data.extractionBatches)store.data.extractionBatches=store.data.extractionBatches.filter(batch=>batch.draftId!==id);store.data.runs=store.data.runs.filter(r=>r.draftId!==id);if(store.data.workflowJobs){store.data.workflowJobs=store.data.workflowJobs.filter(j=>j.draftId!==id);if(!store.data.workflowJobs.length)delete store.data.workflowJobs;}if(!store.data.drafts.length)store.data.drafts.push(createDraft());if(store.data.currentId===id)store.data.currentId=store.data.drafts[0].id;store.save();return true;}catch(error){store.data=before;throw error;}},
    saveSettings:async p=>{if(typeof p.outputDir!=='string'||!p.provider||typeof p.provider!=='object')throw new Error('设置参数不完整');const {key,capabilityKeys:submittedKeys,reuseReasoningKeyForReview,...settings}=p;let capabilityKeys=submittedKeys,usageLimits;
    if(reuseReasoningKeyForReview!==undefined&&reuseReasoningKeyForReview!==true)throw Error('复用审核密钥选项无效');
    if(reuseReasoningKeyForReview){
      const previous=normalizeTextRoles(store.data.settings.provider.textRoles);
      const next=normalizeTextRoles(settings.provider.textRoles);
      const source=previous.reasoning;
      const matchesSource=route=>route.protocol===source.protocol&&route.baseUrl===source.baseUrl&&route.model===source.model;
      if(!previous.enabled||!next.enabled||source.protocol!=='anthropic'||!textRoleConfigured(source)||!matchesSource(next.review)||!matchesSource(next.reasoning))throw Error('审核只能复用已保存的Claude接入，请核对协议、地址和模型');
      if(submittedKeys!==undefined&&(!submittedKeys||typeof submittedKeys!=='object'||Array.isArray(submittedKeys)))throw Error('独立密钥能力无效');
      if(Object.hasOwn(submittedKeys||{},'textReview')||Object.hasOwn(submittedKeys||{},'textReasoning'))throw Error('复用时不能同时填写审核密钥或推理密钥');
      const savedReasoningKey=await secrets.getScoped?.('textReasoning');
      if(!savedReasoningKey)throw Error('推理角色缺少已保存的Claude密钥');
      // 密钥只在主进程内复制，和模型配置一并提交或回滚。
      capabilityKeys={...submittedKeys,textReview:savedReasoningKey};
    }
    if(settings.usageLimits!==undefined){const value=settings.usageLimits;if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!['dailyTextRequests','dailyTokens'].includes(key))||['dailyTextRequests','dailyTokens'].some(key=>!Number.isSafeInteger(value[key])||value[key]<1||value[key]>1000000000))throw Error('云端额度需为1至1000000000的整数，请检查每日次数与token上限');usageLimits={dailyTextRequests:value.dailyTextRequests,dailyTokens:value.dailyTokens};}
    if(Object.hasOwn(settings.provider,'textTimeoutSeconds'))textTimeoutSeconds(settings.provider);if(key!==undefined&&typeof key!=='string')throw new Error('密钥格式无效');if(settings.fontSize!==undefined&&!['compact','standard','comfortable','large'].includes(settings.fontSize))throw new Error('界面字号无效，请选择紧凑、标准、舒适或大');if(settings.theme!==undefined&&!supportedThemes.includes(settings.theme))throw new Error('界面主题无效，请重新选择');
const allowed=['theme','fontSize','view','mode','outputDir','ffmpegPath','ffprobePath','subtitleFontsDir','subtitlePythonPath'];const provider=storyModelSettingsPatch(settings.provider,store.data.settings.provider);for(const k of [...new Set([...Object.keys(store.data.settings.provider),'visionProtocol','visionBaseUrl','visionModel','ttsBaseUrl','asrBaseUrl','ttsClassicModel','ttsFastModel','indexttsHome','voiceStudioBaseUrl','voiceStudioModel','voiceStudioVoice','voiceStudioResponseFormat','voiceStudioTimeoutSeconds','comfyTtsBaseUrl','comfyTtsWorkflow','comfyTtsNodeMap','comfyTtsModel','comfyTtsVoice','comfyTtsTimeoutSeconds','voiceDesignHome','musetalkHome','portraitPython','portraitModel','avatarProtocol','extractProtocol','extractPythonPath','extractPackagePath','textTimeoutSeconds'])]){if(k==='textRoles'||STORY_MODEL_FIELDS.includes(k))continue;const value=settings.provider[k];if(k==='comfyTtsNodeMap'&&value&&typeof value==='object')provider[k]=JSON.parse(JSON.stringify(value));else if(typeof value==='string')provider[k]=value.trim();else if(['textMaxTokens','textContextTokens','textTimeoutSeconds','voiceStudioTimeoutSeconds'].includes(k)&&typeof value==='number'&&Number.isFinite(value))provider[k]=String(value);}
    if(Object.hasOwn(settings.provider,'textRoles')){
      const previous=normalizeTextRoles(store.data.settings.provider.textRoles),next=normalizeTextRoles(settings.provider.textRoles);
      for(const [index,role] of textRoleNames.entries()){
        const scope=['textCopy','textReview','textReasoning'][index],label=['文案创作','文案审核','推理规划'][index];
        const changedOrigin=previous[role].baseUrl&&(!next[role].baseUrl||new URL(previous[role].baseUrl).origin!==new URL(next[role].baseUrl).origin);
        if(changedOrigin&&!Object.hasOwn(capabilityKeys||{},scope)&&secrets.getScoped&&await secrets.getScoped(scope))throw Error(label+'服务域名改变，请重新填写对应密钥或清除旧密钥');
        const available=Object.hasOwn(capabilityKeys||{},scope)?typeof capabilityKeys[scope]==='string'&&capabilityKeys[scope].trim():secrets.getScoped&&await secrets.getScoped(scope);
        const configured=textRoleConfigured(next[role]),protocol=next[role].protocol||'compatible';
        if(next.enabled&&configured&&protocol!=='ollama'&&!available)throw Error(label+'缺少独立服务密钥，不能启用分阶段模型');
      }
      provider.textRoles=next;
    }else if(store.data.settings.provider.textRoles?.enabled&&['textCopy','textReview','textReasoning'].some(scope=>typeof capabilityKeys?.[scope]==='string'&&!capabilityKeys[scope].trim()))throw Error('请先关闭分阶段模型，再清除角色密钥');
    const before=structuredClone(store.data.settings),rollback=await saveKeys(secrets,{key,capabilityKeys});try{for(const k of allowed)if(typeof settings[k]==='string')store.data.settings[k]=settings[k];if(usageLimits)store.data.settings.usageLimits=usageLimits;store.data.settings.provider={...store.data.settings.provider,...provider};store.save();}catch(error){store.data.settings=before;try{await rollback?.();}catch{throw Error('设置保存失败，密钥回退也未完成；请在模型设置核对密钥，原业务配置未更新');}throw error;}return true;},
    testConnection:async({role,format}={})=>role===undefined&&format===undefined
      ?providers.test()
      :providers.testTextRole(role,format),
    discoverModels:async p=>modelDiscovery.discover(p),
    discoverArkModels:async({provider,capabilityKeys,timeoutMs}={})=>{
      const {discoverArkModels,catalogForStorage}=require('./ark-model-manager.cjs');
      const result=await discoverArkModels({modelDiscovery,provider:provider||store.data.settings.provider,capabilityKeys,timeoutMs});
      if(result.status==='ready'){
        const before=store.data.settings.provider.arkModelCatalog;
        store.data.settings.provider.arkModelCatalog=catalogForStorage(result);
        try{store.save();}catch(error){store.data.settings.provider.arkModelCatalog=before;throw error;}
      }
      return result;
    },
    cancelModelDiscovery:async({requestId})=>modelDiscovery.cancel(requestId),
    checkLocalAsr:async()=>providers.localAsr().check(),
    checkLocalSpeech:async()=>providers.localIndexTTS().check(),
    checkVoiceStudio:async({provider:override}={})=>providers.localVoiceStudio().check(override?{...providers.config(),...override}:providers.config()),
    checkLocalLipSync:async()=>providers.localMuseTalk().check(),
    systemVoices:async()=>new WindowsSpeech(store,media).voices(),
    checkMedia:async()=>media.check(),
    importFile:async({name,base64})=>{if(!name||typeof base64!=='string'||base64.length>280000000)throw new Error('文件过大或格式不正确');const file=path.join(store.assetDir,crypto.randomUUID()+path.extname(path.basename(name)));fs.writeFileSync(file,Buffer.from(base64,'base64'));try{return await importAsset(file,{name:path.basename(name)});}finally{fs.rmSync(file,{force:true});}},
    assetText:async({id})=>{const a=store.asset(id);if(a.type!=='text'||a.size>10000000)throw new Error('请选择10MB以内的文本或字幕文件');return fs.readFileSync(a.path,'utf8');},
    updateAsset:async p=>materials.update(p),
    deleteAsset:async({id})=>{if(materials.locks.has(id)||brains.video.locks.has(id)||service.references.locks.has(id)||service.references.source.locks.has(id)||store.data.runs.some(r=>['reference-analysis','reference-script'].includes(r.type)&&['running','queued','unknown'].includes(r.status)&&(r.parameters?.assetId===id||r.local?.assetId===id)))throw new Error('素材正在分析或学习，请先停止后删除');const inUse=service.batchExtraction.assetInUse(id)||store.data.drafts.some(d=>JSON.stringify(d).includes(id))||store.data.brains.some(b=>b.sources?.some(source=>source.assetId===id))||[...store.data.avatars,...store.data.voices].some(p=>p.assetId===id||p.sampleId===id||p.posterId===id);if(inUse)throw new Error('素材正被任务或资源库引用，请先移除相关引用');const a=store.asset(id);fs.rmSync(a.path);store.data.assets=store.data.assets.filter(a=>a.id!==id);store.save();return true;},
    activatePrompt:async({id})=>prompts.activate(id),
    saveResource:async({type,item})=>{if(type==='account')return accounts.save(item);if(type==='prompt')return prompts.save(item);const key={voice:'voices',avatar:'avatars',brain:'brains',account:'accounts',prompt:'prompts'}[type];if(!key)throw new Error('资源类型无效');const value=structuredClone(item);if(!value.name?.trim())throw new Error('请填写名称');value.id=value.id||crypto.randomUUID();value.createdAt=value.createdAt||new Date().toISOString();if(type==='account')value.status='unconnected';if(type==='voice'&&value.sampleId&&!value.remoteId)value.status='sample-only';const i=store.data[key].findIndex(v=>v.id===value.id);if(i<0)store.data[key].push(value);else store.data[key][i]=value;if(type==='prompt'&&value.active)for(const p of store.data.prompts)p.active=p.id===value.id;store.save();return value;},
    deleteResource:async({type,id})=>{if(type==='prompt')return prompts.remove(id);const key={voice:'voices',avatar:'avatars',brain:'brains',account:'accounts',prompt:'prompts'}[type];if(!key||id==='default')throw new Error('此资源不能删除');if(store.data.drafts.some(d=>JSON.stringify(d).includes(id)))throw new Error('资源正被创作任务引用，请先解除引用');const before=store.data[key];store.data[key]=before.filter(r=>r.id!==id);try{store.save();}catch(error){store.data[key]=before;throw error;}if(type==='account')accounts.close(id);return true;},
    addCategory:async({name})=>{if(!name?.trim())throw new Error('请填写分类名称');if(!store.data.categories.includes(name))store.data.categories.push(name);store.save();return true;},
    text:async({id,kind})=>{
      const {textInput,textInputMatches}=await import('./text-input.mjs');
      const d=structuredClone(store.draft(id)),input=textInput(d,kind,store.data);
      if(['rewrite','marketing'].includes(kind)&&(!Number.isSafeInteger(Number(d.wordLimit))||Number(d.wordLimit)<=0))throw new Error('字数限制请输入正整数');
      let user;
      const brain=d.brain?.activeId?store.data.brains.find(b=>b.id===d.brain.activeId):null;
      const selectedAnalysis=d.brain?.analysis||brain?.analysis;
      const styleHint=selectedAnalysis?`\n\n请参考以下已学习档案，仅模仿表达方式，不新增事实：\n${JSON.stringify(selectedAnalysis)}`:'';
      switch(kind){
        case'rewrite':
          if(!d.sourceText.trim())throw new Error('请先输入原文案');
          user=(await import('./rewrite-request.mjs')).rewriteRequest(input).user;
          break;
        case'legal':
          user='请检查以下口播文案中可能存在的虚构、夸大、绝对化、误导性或侵权风险。逐项给出原句和修改建议，不承诺合规，不虚构法律条文：\n'+d.rewrite;
          break;
        case'marketing':
          if(!d.marketing.name.trim()&&!d.marketing.selling.trim())throw new Error('请至少输入产品名称或卖点');
          user='请生成约'+d.wordLimit+'字的营销口播正文。按资料已有的特点、使用步骤和适用条件组织内容，增减字数只调整这些信息的表达详略。保留资料原有的否定、范围和限制。结果只描述资料明确支持的内容。禁止虚构试用经历、评价、商品参数、价格或功效。只输出正文。\n产品资料：'+JSON.stringify(d.marketing)+styleHint;
          break;
        case'topic':
          if(!d.topic.industry.trim())throw new Error('请填写行业或产品');
          user='根据以下信息给出5条选题，每条包含标题、切入点和约200字口播文案，用清晰段落输出：'+JSON.stringify(d.topic)+styleHint;
          break;
        case'title':
          user='请为以下文案生成一个适合封面的简洁中文标题，仅输出标题：'+(d.finalText||d.rewrite||d.sourceText);
          break;
        case'translate':
          user='请将以下文案翻译成'+d.language+'，只输出译文：'+d.finalText;
          break;
        default:throw new Error('未知文案操作');
      }
      if(store.data.runs.some(r=>r.draftId===id&&r.status==='running'&&['rewrite','legal','marketing','topic','title','translate'].includes(r.type)))throw new Error('该任务已有文案操作正在执行，请等待或停止后重试');
      const creativePrompt=require('./creative-presets.mjs').creativePresetPrompt(input.creativePreset);
      const promptRecord=['rewrite','marketing','topic'].includes(kind)?textPromptExpert(input,kind,user+creativePrompt):null;
      const promptReview=promptRecord?{...promptRecord.promptExpertReview,promptCompilation:promptRecord.promptCompilation}:null;
      const parameters={kind,brainId:d.brain?.activeId||'',input,...(promptRecord?{promptCompilation:promptRecord.promptCompilation,promptExpertReview:promptReview,promptExpertPolicy:'strict'}:{})};
      return run(kind,id,parameters,async ctx=>{
          let expert=promptRecord?{...promptRecord,promptExpertReview:promptReview}:null;
        try{
          const shortDramaMode=kind==='rewrite'&&(
            d.video?.mode==='story'||
            input.creativePreset?.id==='story'||
            input.creativePreset?.contentProfile?.type==='story-drama'
          );
          if(shortDramaMode)assertShortDramaSafety(d.sourceText,{stage:'rewrite',mode:'story'});
          if(expert){
            const settings=input.generation.textRoles;
            await assertTextPromptCurrent(input,kind,settings,id);
            const audited=await preflightPromptExpert({providers,stage:'rewrite',promptExpertReview:expert.promptExpertReview,settings,ctx:{...ctx,textRolesSnapshot:settings}});
            expert={...expert,...audited};
            await assertTextPromptCurrent(input,kind,settings,id);
            ctx.checkpoint?.({promptCompilation:expert.promptCompilation,promptExpertReview:expert.promptExpertReview});
          }
          let result=kind==='title'?await require('./title-copy.cjs').generateCoverTitle(providers,d,store.data,ctx):kind==='rewrite'?await (await import('./rewrite-generation.mjs')).generateRewrite(providers,input,ctx):await providers.text(input.template.content,user+creativePrompt,ctx,{model:input.generation.model,...(input.generation.textRoles?(kind==='legal'?{role:'reasoning',textRolesSnapshot:input.generation.textRoles}:copyOptions(input.generation.textRoles)):{})});
          if(shortDramaMode)assertShortDramaSafety(result.text,{stage:'rewrite',mode:'story'});
          if(!['title','legal'].includes(kind)&&input.generation.textRoles&&textInputMatches(input,store.draft(id),kind,store.data))result=await reviewTextOutput(providers,input,result,ctx);
          if(expert&&typeof result.text==='string'){
            const receipt=[...(result.attempts||[]),result].reverse().find(item=>item?.request||item?.returnedModel||item?.requestId)||result;
            const hashText=text=>crypto.createHash('sha256').update(text).digest('hex');
            const outputTextHash=hashText(result.text);
            const optimization=result.copyReview?.status==='reviewed'?result.copyReview:null;
            expert.promptExpertReview=require('./prompt-expert.cjs').reviewPromptExpert(expert.promptExpertReview,{
              modelExecuted:true,
              outputTextHash,
              manualReview:false
            });
            expert.promptExpertReview.executionReceipt={
              phase:'rewrite-generation',
              model:receipt.returnedModel||receipt.request?.model||input.generation.model||'',
              protocol:receipt.request?.protocol||input.generation.protocol||'',
              requestId:receipt.requestId||'',
              outputTextHash:optimization?hashText(optimization.originalText):outputTextHash,
              finishedAt:new Date().toISOString()
            };
            if(optimization){
              expert.promptExpertReview.optimizationReceipt={
                phase:'rewrite-optimization',
                model:optimization.model||'',
                protocol:optimization.protocol||'',
                requestId:optimization.requestId||'',
                outputTextHash
              };
            }
          }
          let finalQuality=kind==='rewrite'?(await import('./copy-quality.mjs')).assessRewrite(d.sourceText,result.text,d.wordLimit,input.template,result.assembly):null;
          // 正常返回只提示最终稿；拒绝时保留各次失败原因，方便核对原始回包。
          if(finalQuality?.status==='rejected'&&Array.isArray(result.attempts)){
            const historicalIssues=result.attempts.flatMap(attempt=>attempt?.quality?.issues||[]);
            finalQuality={...finalQuality,issues:[...new Set([...finalQuality.issues,...historicalIssues])]};
          }
          const rejectedPreview=finalQuality?.status==='rejected'&&typeof result.rawText==='string'?result.rawText:result.text;
          return {...result,...(finalQuality?{quality:finalQuality}:{}),...(input.creativePreset?{creativePreset:input.creativePreset}:{}),...(expert?{promptCompilation:expert.promptCompilation,promptExpertReview:expert.promptExpertReview}:{}),input,text:rejectedPreview,stale:!textInputMatches(input,store.draft(id),kind,store.data)};
        }catch(error){
          if(expert){
            const failedReview=error.evidence?.promptExpertReview||expert.promptExpertReview;
            error.evidence={...(error.evidence||{}),promptCompilation:structuredClone(expert.promptCompilation),promptExpertReview:structuredClone(failedReview)};
          }
          throw error;
        }
      });
    },
    checkLinkExtractor:async()=>new (require('./local-link-extractor.cjs').LocalLinkExtractor)(store,media,providers).check(),
    extract:async({id,assetId})=>{service.batchExtraction.assertAvailable(id);if(store.data.runs.some(r=>r.draftId===id&&['extract','reference-analysis','reference-script'].includes(r.type)&&['running','queued','unknown'].includes(r.status)))throw Error('该任务已有文案提取或远程结果待确认，请等待、停止或确认后再试');const d=structuredClone(store.draft(id)),{shareLink,extractionMode}=require('./local-link-extractor.cjs'),mode=assetId?'asset':extractionMode(providers.config()),url=assetId?'':shareLink(d.sourceUrl);if(url)service.batchExtraction.assertSourcesAvailable([url]);return run('extract',id,{assetId:assetId||'',...(assetId?{}:{sourceUrl:url,originalShareText:d.sourceUrl,protocol:mode})},ctx=>extractReferenceSource({id,assetId},ctx));},
    speech:async({id})=>{
      if(store.data.runs.some(r=>r.draftId===id&&['speech','speech-test'].includes(r.type)&&['running','queued','unknown'].includes(r.status)))throw Error('该任务已有语音生成或试听，请等待或停止后再试');
      const draft=structuredClone(store.draft(id));
      const {speechContext,speechRequest,speechCurrent}=require('./speech-request.cjs');
      const context=speechContext(store.data),input=speechRequest(draft,context);
      const parameters=voiceRunParameters(draft,input,context);
      const current=()=>speechCurrent(input,store.draft(id),store.data);
      return run('speech',id,parameters,async ctx=>{
        ctx.allowLocalSpeechWithoutReview=true;
        ctx.assertSpeechCurrent=()=>{
          if(!current())throw Error('文案或声音设置在预审期间变化，未提交合成');
        };
        const asset=await providers.speech(draft,ctx,context);
        const review=asset.promptExpertReview||reviewGeneratedVoice(asset,ctx.parameters||parameters);
        if(asset.speech&&review&&!asset.promptExpertReview){
          asset.speech.promptExpertReview=structuredClone(review);
          store.save();
        }
        ctx.signal?.throwIfAborted();
        if(!current())return {...asset,promptExpertReview:review,stale:true};
        return {...attach(id,'voice.audioId',asset,draft),promptExpertReview:review};
      });
    },
    testSpeech:async({id,text,profile,speed,systemVoice,model})=>{if(typeof text!=='string'||!text.trim()||text.length>5000)throw new Error('请填写5000字以内的测试文本');if(store.data.runs.some(r=>r.draftId===id&&['speech','speech-test'].includes(r.type)&&['running','queued','unknown'].includes(r.status)))throw new Error('该任务已有语音生成或试听，请等待或停止后再试');const d=structuredClone(store.draft(id));d.finalText=text;d.voice.profile=profile;d.voice.speed=speed;d.voice.emotion='';if(model!==undefined)d.voice.model=model;if(systemVoice!==undefined)d.voice.systemVoice=systemVoice;const {speechContext,speechRequest,speechCurrent}=require('./speech-request.cjs'),context=speechContext(store.data),input=speechRequest(d,context),parameters=voiceRunParameters(d,input,context,{text,profile,speed,systemVoice:systemVoice||'',model:d.voice.model});return run('speech-test',id,parameters,async ctx=>{const asset=await providers.speech(d,ctx,context),review=reviewGeneratedVoice(asset,ctx.parameters||parameters);if(asset?.speech&&review){asset.speech.promptExpertReview=structuredClone(review);store.save();}return speechCurrent(input,d,store.data)?{...asset,promptExpertReview:review}:{...asset,promptExpertReview:review,stale:true};});},
    trainVoice:async({id,name,sampleId})=>{if(!name?.trim()||name.length>10)throw new Error('请填写10字以内的声音名称');store.asset(sampleId);return run('voice-training',id,{name,sampleId},async ctx=>{const result=await providers.cloneVoice(name,sampleId,ctx);return handlers.saveResource({type:'voice',item:{name,sampleId,remoteId:result.voiceId,status:'service-returned'}});});},
    avatar:async({id})=>{if(store.data.runs.some(r=>r.draftId===id&&r.type==='avatar'&&['running','queued','unknown'].includes(r.status)))throw Error('该任务已有视频生成或远程结果待确认，请等待、停止或确认远程结果后再试');const d=structuredClone(store.draft(id)),{avatarContext,avatarCurrent}=require('./avatar-request.cjs'),context=avatarContext(store,d);return run('avatar',id,{input:context.input},async ctx=>{const asset=await providers.avatar(d,ctx,context);ctx.signal.throwIfAborted();if(!avatarCurrent(context.input,store,store.draft(id)))return {...asset,stale:true};const next=structuredClone(store.draft(id));next.video.assetId=asset.id;store.updateDraft(next,{preserveCurrentId:true});return asset;});},
    analyzeSilence:async({id})=>{const d=structuredClone(store.draft(id));return run('silence-analysis',id,{},ctx=>media.analyzeSilence(d.edit.sourceId||d.video.assetId,d.edit,ctx));},
    render:async({id})=>{const d=structuredClone(store.draft(id));if(store.data.runs.some(r=>r.draftId===id&&r.type==='render'&&r.status==='running'))throw new Error('该任务正在剪辑，请等待或停止后重试');const token=commerceToken(d);return run('render',id,token?{commerceBindingHash:token}:{},async ctx=>{const asset=await renderDraft(d,ctx);return asset.stale?asset:attach(id,'edit.resultId',asset,d);});},
    transcribe:async({id,assetId})=>{if(store.data.runs.some(r=>r.draftId===id&&r.type==='transcribe'&&r.status==='running'))throw Error('该任务正在识别字幕，请等待或停止后重试');const {asrInput,asrCurrent}=require('./asr-request.cjs'),{subtitleReferenceInput,trustedSubtitleReference}=require('./subtitle-reference.mjs'),hash=require('./subtitle-proofread.cjs').hash,input=asrInput(store,assetId),referenceInput=subtitleReferenceInput(store.draft(id),store.data),reference=referenceInput.sourceId===assetId?trustedSubtitleReference(store.draft(id),store.data,hash):null,referenceSignature=hash(JSON.stringify(referenceInput));return run('transcribe',id,{assetId,input,reference,referenceSignature},async ctx=>{const result=await providers.transcribe(assetId,ctx);return {...result,sourceAssetId:assetId,reference,referenceInput,referenceSignature,...(!asrCurrent(store,input)||referenceSignature!==hash(JSON.stringify(subtitleReferenceInput(store.draft(id),store.data)))?{stale:true}:{})};});},
    frame:async({id,assetId,time})=>run('frame',id,{assetId,time},ctx=>media.frame(assetId,time,ctx)),
    imageData:async({id})=>{const a=store.asset(id);if(a.type!=='image'||a.size>30000000)throw new Error('请选择30MB以内的图片');const ext=path.extname(a.path).slice(1).replace('jpg','jpeg');return 'data:image/'+ext+';base64,'+fs.readFileSync(a.path).toString('base64');},
    coverSourceSize:async({assetId})=>{const asset=store.asset(assetId);if(asset.type!=='video')throw new Error('请选择有效的视频源');const info=await media.probe(asset.path),video=info.streams.find(s=>s.codec_type==='video');if(!video?.width||!video?.height)throw new Error('视频没有有效画面尺寸');return (await import('./cover-size.mjs')).displayVideoSize(video);},
    coverVideo:async({id})=>{const d=structuredClone(store.draft(id)),sources=require('./cover-source.cjs'),input={source:sources.fileInput(store,sources.sourceId(d),'video'),cover:sources.fileInput(store,d.cover.assetId,'image'),signature:sources.coverSignature(d.cover)};sources.assertCoverCurrent(store,d);const token=commerceToken(d);return run('cover-video',id,{input,...(token?{commerceBindingHash:token}:{})},async ctx=>{assertCommerceToken(id,token);const asset=await media.coverVideo(d,ctx),current=store.draft(id);try{assertCommerceToken(id,token);sources.assertCoverCurrent(store,current);if(JSON.stringify(input)!==JSON.stringify({source:sources.fileInput(store,sources.sourceId(current),'video'),cover:sources.fileInput(store,current.cover.assetId,'image'),signature:sources.coverSignature(current.cover)}))throw Error('封面或视频来源已变化');}catch(error){error.evidence={material:asset,stale:true};throw error;}return asset;});},
    importCaptions:async({text})=>{const rows=parseSrt(text);if(!rows.length)throw new Error('未解析到有效SRT字幕，请检查时间格式');return rows;},
    exportCaptions:async({id})=>{const d=store.draft(id);if(!d.edit.captions.length)throw new Error('字幕为空');const file=path.join(store.outputDir(),'subtitles-'+Date.now()+'.srt');fs.writeFileSync(file,toSrt(d.edit.captions));return {file};},
    saveCover:async({id,base64,signature,expectedCommerceBindingHash},internal={})=>{
      const coverSources=require('./cover-source.cjs'),fingerprint=coverSources.coverSignature,sourceInput=coverSources.coverInput(store,store.draft(id));
      const token=commerceToken(store.draft(id));
      if((token||expectedCommerceBindingHash!==undefined)&&expectedCommerceBindingHash!==token)throw Error('封面绘制时的商品来源绑定已变化或缺少核对凭据，请重新生成');
      signature=signature??fingerprint(store.draft(id).cover);
      if(signature!==undefined&&signature!==fingerprint(store.draft(id).cover))throw new Error('封面内容已变化，请重新生成，旧绘制结果未保存');
      const size=(await import('./cover-size.mjs')).coverSize(store.draft(id).cover.scene);
      assertCommerceToken(id,token);
      const match=typeof base64==='string'&&/^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(base64);if(!match)throw new Error('封面格式无效');
      const buffer=Buffer.from(match[2],'base64');if(buffer.length<100||buffer.length>30000000)throw new Error('封面数据无效');
      const extension=match[1]==='jpeg'?'jpg':'png',file=path.join(store.outputDir(),'cover-'+crypto.randomUUID()+'.'+extension);fs.writeFileSync(file,buffer);
      let pendingAsset;
      // 封面资产和任务引用在同一次原子保存中提交，失败时清理本次未提交资产。
      try{
        const info=await media.probe(file),image=info.streams.find(s=>s.codec_type==='video');
        if(!image||image.width!==size.width||image.height!==size.height)throw new Error('封面图片必须为'+size.width+'×'+size.height+'有效画面');
        try{assertCommerceToken(id,token);}catch(error){
          // 只保留独立证据，不把过期封面交给自动流程或覆盖当前封面。
          const stale=store.addAsset(file,{origin:'cover',stale:true,staleReason:error.message,commerceBindingHash:token,coverSignature:signature,coverSource:sourceInput,coverSha256:coverSources.hashFile(file),...size},{persist:false});
          try{store.save();}catch(saveError){store.data.assets=store.data.assets.filter(a=>a.id!==stale.id);fs.rmSync(stale.path,{force:true});throw saveError;}
          error.evidence={material:stale,stale:true};throw error;
        }
        if(signature!==undefined&&signature!==fingerprint(store.draft(id).cover))throw new Error('封面内容已变化，请重新生成，旧绘制结果未保存');
        if(JSON.stringify(sourceInput)!==JSON.stringify(coverSources.coverInput(store,store.draft(id))))throw new Error('封面来源在绘制期间已变化，请重新生成');
        pendingAsset=store.addAsset(file,{origin:'cover',coverSignature:signature,coverSource:sourceInput,coverSha256:coverSources.hashFile(file),...(token?{commerceBindingHash:token}:{}),...size},{persist:false});
        const d=structuredClone(store.draft(id));d.cover.assetId=pendingAsset.id;store.updateDraft(d,internal);return pendingAsset;
      }catch(error){if(pendingAsset){store.data.assets=store.data.assets.filter(a=>a.id!==pendingAsset.id);fs.rmSync(pendingAsset.path,{force:true});}fs.rmSync(file,{force:true});throw error;}
    },
    exportPackage:async({id})=>{
      const initial=store.draft(id),initialVideo=store.asset(initial.publish.videoId||initial.edit.resultId||initial.video.assetId);if(initialVideo.type!=='video')throw new Error('请选择发布视频');const coverId=initial.publish.coverId||initial.cover.assetId;if(coverId)require('./cover-source.cjs').assertPublicationCover(store,initial,initialVideo.id,coverId);
      const approval=await publisher.assertQualityApproved(id);
      // 异步质量探测结束后重取当前对象，不沿用检查前可能已被替换的草稿。
      const d=store.draft(id);publisher.assertQualityCurrent(id,approval);const video=store.asset(d.publish.videoId||d.edit.resultId||d.video.assetId);
      const dir=path.join(store.outputDir(),'publish-'+Date.now());fs.mkdirSync(dir,{recursive:true});fs.copyFileSync(video.path,path.join(dir,'video'+path.extname(video.path)));if(d.publish.coverId||d.cover.assetId){const c=store.asset(d.publish.coverId||d.cover.assetId);fs.copyFileSync(c.path,path.join(dir,'cover'+path.extname(c.path)));}
      publisher.assertQualityCurrent(id,approval);
      const metadata={title:d.publish.title,description:d.publish.description,tags:d.publish.tags,status:'exported',note:'此为本地发布素材包，尚未上传至任何平台。'};fs.writeFileSync(path.join(dir,'发布信息.json'),JSON.stringify(metadata,null,2));const record={id:crypto.randomUUID(),draftId:id,status:'exported',directory:dir,createdAt:new Date().toISOString(),...metadata};store.data.publishRecords.unshift(record);d.publish.recordId=record.id;store.save();return record;
    },
    publish:async p=>publisher.start(p),
    cancelRun:async({id})=>store.data.runs.some(r=>r.id===id&&r.type==='publish')?publisher.cancel(id):runtime.cancel(id),
    backup:async()=>backups.backup(),
    restoreBackup:async({directory})=>backups.restore(directory),
  };
  // 设置保存涉及密钥和工作台配置两份状态，同一事务期间拒绝其他设置写入，避免失败回滚覆盖成功请求。
  let settingsSaving=false;
  const service={store,media,runtime,providers,handlers,publisher,license,localEnvironment,renderCover:options.renderCover,renderDraft,assertCommerceCurrent:id=>commerceToken(store.draft(id)),profileBrowser:options.videoParserBrowser,extractReferenceSource,async invoke(action,p={}){
    // 守卫通过后才进入业务；同步结果无需额外微任务，异步校验必须完整等待。
    const authorization=license.assert(action);if(authorization&&typeof authorization.then==='function')await authorization;
    if(!Object.hasOwn(handlers,action))throw new Error('不支持的操作');
    if(['speech','testSpeech','avatar','avatarOptimize','generateAvatarBackground','designVoice','prepareVoicePreset','generateStoryImage','generateStoryAssetImages','generateStoryVideo','generateStoryShotSpeech','startWorkflow','checkLocalLipSync','saveSettings','saveStoryModels','backup','restoreBackup'].includes(action)&&store.data.runs.some(r=>['avatar-optimize','avatar-background'].includes(r.type)&&['running','queued'].includes(r.status)))throw Error('形象优化正在执行，请等待完成或停止后继续');
    if(['speech','testSpeech','avatar','avatarOptimize','generateAvatarBackground','startWorkflow','checkLocalSpeech','checkVoiceStudio','checkLocalLipSync','generateStoryImage','generateStoryAssetImages','generateStoryVideo','generateStoryShotSpeech'].includes(action)&&store.data.runs.some(run=>run.type==='voice-design'&&run.status==='running'))throw Error('自主音色模型正在生成，请等待或停止后再使用声音、视频模型');
    if(['saveSettings','backup','restoreBackup','saveStoryModels','saveLocalEnvironment'].includes(action)&&service.batchExtraction.batches().some(batch=>['queued','running','stopping'].includes(batch.status)))throw Error('批量提取正在执行，请先等待完成或停止后修改设置、备份或恢复');
    if(['analyzeReferenceVideo','createReferenceScript','useReferenceScript','confirmReferenceVisualFacts','detachReferenceSource'].includes(action)&&service.batchExtraction.batches().some(batch=>batch.draftId===p.id&&['queued','running','stopping','unknown'].includes(batch.status)))throw Error('该任务批量提取正在执行或结果待确认，请先等待、停止或核对原任务');
    if(action==='analyzeReferenceVideo'&&!p.assetId){const draft=store.draft(p.id);service.batchExtraction.assertSourcesAvailable([require('./local-link-extractor.cjs').shareLink(draft.sourceUrl)]);}
    if(action==='deleteDraft'&&service.batchExtraction.batches().some(batch=>batch.draftId===p.id&&['queued','running','stopping','unknown'].includes(batch.status)))throw Error('提取批次尚未结束或远程结果待确认，暂不能删除');
    if(backups.busy&&action!=='state')throw new Error('备份或恢复正在进行，请稍候');
    const jobs=store.data.workflowJobs||[],active=jobs.some(j=>['queued','running','stopping'].includes(j.status));
    if(active&&['saveSettings','saveAppearance','backup','restoreBackup'].includes(action))throw new Error('自动流程正在执行，请停止或等待完成后修改设置、备份或恢复');
    const protectedActions=['startExtractBatch','useExtractBatchItem','analyzeReferenceVideo','createReferenceScript','useReferenceScript','confirmReferenceVisualFacts','detachReferenceSource','confirmCopy','planVideo','copyTopics','copyCandidates','useCopyCandidate','analyzeMaterial','text','extract','speech','trainVoice','avatar','avatarOptimize','render','transcribe','frame','saveCover','coverVideo','importCaptions','saveSubtitleStyle','subtitleAuxiliary','generateEditTitle','brainStudy','brainReview','brainTopics','brainCopies','selectBrain','useBrainCopy','publish','preparePublish','reviewPublish','exportPackage','deleteDraft','collectProduct','createProductScript','useProductScript','syncProductShots','generateProductVideo','useProductVideo','prepareProductIntroduction','proposeProductShotDesign','translateProductDesign'];
    if(p.id&&(protectedActions.includes(action)||['saveVideoShots','testSpeech','prepareVoiceSample','trimVoiceSample','importVoiceSample','importRecording','designVoice','saveDesignedVoice','prepareVoicePreset'].includes(action))&&require('./workflow-state.cjs').workflowActive(store.data,p.id))throw new Error('该任务的自动流程正在执行，请先停止后手动操作');
    if(p.id&&/Story/.test(action)&&require('./workflow-state.cjs').workflowActive(store.data,p.id))throw new Error('该任务的自动流程正在执行，请先停止后编辑非口播内容');
    // 自动建议还未确认时，第四步的分镜和商品生成入口同样停止在提交前。
    const storyActions=['splitStoryEpisodes','splitStoryShots','extractStoryAssets','generateStoryImage','generateStoryAssetImages','generateStoryVideo','generateStoryShotSpeech','composeStoryEpisode'];
    const productActions=['generateProductVideo','prepareProductIntroduction'];
    if(p.id&&(storyActions.includes(action)||productActions.includes(action))){
      const draft=store.draft(p.id);
      if(['story','product'].includes(draft.video?.mode)){
        const route=require('./video-routing.cjs').effectiveVideoRoute(draft,store.data);
        const reason=require('./video-route-confirmation.mjs').videoRouteConfirmationReason(draft,route);
        if(reason)throw Error(reason);
      }
    }
    if(['proofreadSubtitles','applySubtitleProofread','restoreCaptionHistory'].includes(action)&&require('./workflow-state.cjs').workflowActive(store.data,p.id))throw new Error('该任务的自动流程正在执行，请先停止后校对或恢复字幕');
    if(['saveSettings','saveAppearance','saveStoryModels','saveLocalEnvironment','saveCoverDefault','restoreBackup'].includes(action)){
      if(settingsSaving)throw new Error('设置正在保存，请稍候再试');
      settingsSaving=true;
      const changesTextRoles=action==='restoreBackup'||action==='saveSettings'&&(p.provider&&Object.hasOwn(p.provider,'textRoles')||['textCopy','textReview','textReasoning'].some(scope=>Object.hasOwn(p.capabilityKeys||{},scope)));
      if(changesTextRoles)store.savingTextRoleConfig=true;
      try{return await handlers[action](p);}finally{if(changesTextRoles)delete store.savingTextRoleConfig;settingsSaving=false;}
    }
    return handlers[action](p);
  },importPath:async file=>{const authorization=license.assert('importFile');if(authorization&&typeof authorization.then==='function')await authorization;if(backups.busy)throw new Error('备份或恢复正在进行，请稍候');return importAsset(file);}};
  service.videoPlanning=new (require('./video-planning.cjs').VideoPlanning)(service);
  service.batchExtraction=new (require('./batch-link-extraction.cjs').BatchLinkExtraction)(service);
  const productionReview=new(require('./production-review.cjs').ProductionReview)(service);publisher.setProductionReview(productionReview);
  handlers.getProductionReview=p=>productionReview.get(p);handlers.saveProductionReview=p=>productionReview.save(p);
  for(const [action,method] of Object.entries({startExtractBatch:'start',extractBatchStatus:'status',cancelExtractBatch:'cancel',useExtractBatchItem:'use',reconcileExtractBatch:'reconcile',confirmExtractBatchTerminated:'confirmTerminated'}))handlers[action]=p=>service.batchExtraction[method](p);
  service.pipMatching=new (require('./pip-matching.cjs').PipMatching)(service);
  const voiceDesign=new (require('./voice-design.cjs').VoiceDesign)(service);service.voiceDesign=voiceDesign;
  handlers.checkVoiceDesign=()=>voiceDesign.check();handlers.designVoice=p=>voiceDesign.generate(p);handlers.saveDesignedVoice=p=>voiceDesign.save(p);
  const voicePresets=new (require('./voice-presets.cjs').VoicePresets)(service);service.voicePresets=voicePresets;
  handlers.listVoicePresets=()=>voicePresets.list();handlers.prepareVoicePreset=p=>voicePresets.prepare(p);
  const workflows=new (require('./workflow-jobs.cjs').WorkflowJobs)(service);service.workflows=workflows;
  handlers.planWorkflow=async({id})=>workflows.plan(id);
  handlers.startWorkflow=async({id,mode,reference,resumeId})=>workflows.enqueue(id,mode,{reference,resumeId});
  handlers.stopWorkflow=async({jobId})=>workflows.stop(jobId);
  const brains=new (require('./brain.cjs').Brain)(service);service.brains=brains;
  for(const [action,method]of Object.entries({brainStudy:'study',brainReview:'review',brainTopics:'topics',brainCopies:'copies',selectBrain:'select',useBrainCopy:'use',deleteBrain:'remove'}))handlers[action]=p=>brains[method](p);
  const copyStudio=new (require('./copy-studio.cjs').CopyStudio)(service);service.copyStudio=copyStudio;
  for(const [action,method]of Object.entries({copyTopics:'topics',copyCandidates:'copies',useCopyCandidate:'use'}))handlers[action]=p=>copyStudio[method](p);
  const materials=new (require('./materials.cjs').Materials)(service);service.materials=materials;
  service.references=new(require('./reference-analysis.cjs').ReferenceAnalysis)(service);
  service.techniques=new(require('./reference-techniques.cjs').ReferenceTechniques)(service);
  handlers.referenceTechniquesState=p=>service.techniques.state(p);
  handlers.learnReferenceTechniques=p=>service.techniques.learn(p);
  handlers.updateReferenceTechniques=p=>service.techniques.update(p);
  handlers.reviewReferenceTechniques=p=>service.techniques.review(p);
  service.analyzeReference=async(p,workflow)=>{
   const output=await service.references.analyze(p,workflow),record=store.data.runs.find(r=>r.output===output);
   workflow?.assertCurrent();
   // 技巧归纳失败不伪装成视频解析失败；原报告保留，界面独立显示学习状态。
   if(record&&!output.stale){try{output.techniqueLearning=service.techniques.learn({id:p.id,runId:record.id});}catch(error){output.techniqueLearning={status:'not-saved',message:error.message};}}
   store.save();return record?{...output,runId:record.id}:output;
  };
  handlers.analyzeReferenceVideo=p=>service.analyzeReference(p);
  handlers.createReferenceScript=async p=>{
   const output=await service.references.create(p),record=store.data.runs.find(r=>r.output===output);
   return record?{...output,runId:record.id}:output;
  };
  handlers.useReferenceScript=p=>service.references.use(p);handlers.confirmReferenceVisualFacts=p=>service.references.confirmVisualFacts(p);handlers.detachReferenceSource=p=>service.references.detach(p);
  service.products=new(require('./product-studio.cjs').ProductStudio)(service,{pageReader:options.productBrowser});
  for(const [action,method]of Object.entries({collectProduct:'collect',createProductScript:'create',useProductScript:'useScript',syncProductShots:'sync',generateProductVideo:'generate',useProductVideo:'use'}))handlers[action]=p=>service.products[method](p);
  handlers.prepareProductIntroduction=p=>require('./product-introduction.cjs').prepareIntroduction(service.products,p);
  handlers.proposeProductShotDesign=p=>require('./product-prompt.cjs').proposeProductShotDesign(service.products,p);
  handlers.translateStoryDesign=p=>require('./shot-localization.cjs').translateStoryDesign(service.products,p);
  handlers.translateProductDesign=p=>require('./shot-localization.cjs').translateProductDesign(service.products,p);
  const feedback=new (require('./creative-feedback.cjs').CreativeFeedback)(store);
  handlers.creativeLearningState=p=>feedback.state(p);
  handlers.saveCreativeFeedback=p=>feedback.add(p);
  handlers.updateCreativeFeedback=p=>feedback.update(p);
  handlers.deleteCreativeFeedback=p=>feedback.remove(p);
  handlers.creativePresetPreview=({id,stage,context={}})=>{const presets=require('./creative-presets.mjs');return {catalog:presets.creativeCatalog(),selection:presets.normalizeCreativeSelection(store.draft(id).creativePreset),route:presets.resolveCreativePreset(store.draft(id),stage,context)};};
  handlers.saveCreativePreset=({id,selection})=>{service.stories.assertMutable(id);const normalized=require('./creative-presets.mjs').normalizeCreativeSelection(selection),next=structuredClone(store.draft(id));next.creativePreset=normalized;return store.updateDraft(next,{preserveCurrentId:true});};
  handlers.materialDetail=p=>materials.detail(p);
  handlers.analyzeMaterial=async p=>{const result=await materials.analyze(p);return {...result,runId:store.data.runs.find(r=>r.output===result)?.id};};
  handlers.applyMaterialAnalysis=p=>materials.apply(p);
  const voiceSamples=new (require('./voice-samples.cjs').VoiceSamples)(service);handlers.importVoiceSample=p=>voiceSamples.save(p);
  handlers.prepareVoiceSample=p=>voiceSamples.prepare(p);
  handlers.trimVoiceSample=p=>voiceSamples.trim(p);
  const recordings=new (require('./recordings.cjs').Recordings)(service);handlers.importRecording=p=>recordings.import(p);
  const avatarRecovery=new (require('./avatar-recovery.cjs').AvatarRecovery)(service);service.avatarRecovery=avatarRecovery;
  handlers.queryAvatarResult=p=>avatarRecovery.query({...p,continueSequence:false});
  handlers.continueAvatarSegments=p=>avatarRecovery.query({...p,continueSequence:true});
  const storyGenerator=new (require('./story-generator.cjs').StoryGenerator)(store,media,providers);
  const avatarBackground=new(require('./avatar-background.cjs').AvatarBackground)({store,media,providers,generator:storyGenerator});
  const backgroundReady=id=>{
   store.draft(id);
   if(require('./workflow-state.cjs').workflowActive(store.data,id))throw Error('该任务的自动流程正在执行，请先停止后编辑背景');
   if(store.data.runs.some(r=>['avatar','avatar-optimize','avatar-background','voice-design','speech','speech-test','story-image','story-video','story-recover'].includes(r.type)&&['running','queued','unknown'].includes(r.status)))throw Error('已有声音、视频或背景模型任务尚未结束，请先等待、停止或查询原任务');
   if([...runtime.controllers.keys()].some(key=>store.data.runs.find(r=>r.id===key)?.type==='avatar-background'))throw Error('原背景任务正在查询，请等待或停止');
  };
  handlers.planAvatarBackground=p=>{backgroundReady(p.id);return avatarBackground.plan(p);};
  handlers.generateAvatarBackground=p=>{backgroundReady(p.id);return run('avatar-background',p.id,{...p},ctx=>avatarBackground.generate(p,ctx));};
  handlers.queryAvatarBackground=async p=>{
   const original=store.data.runs.find(r=>r.id===p.runId&&r.draftId===p.id&&r.type==='avatar-background');
   if(original&&runtime.controllers.has(original.id))throw Error('此背景任务正在查询中，请等待或停止');
   if(!original||original.status!=='unknown')throw Error('仅支持查询当前任务待确认的原背景生成记录');
   if(store.data.runs.some(r=>r.id!==original.id&&(['running','queued'].includes(r.status)||runtime.controllers.has(r.id))))throw Error('其他任务正在执行，请等待后查询原背景');
   if(require('./workflow-state.cjs').workflowActive(store.data,p.id))throw Error('自动流程正在执行，请先停止后查询原背景');
   const before=structuredClone(original),controller=new AbortController();let started=false;runtime.controllers.set(original.id,controller);
   const restore=value=>{for(const key of Object.keys(original))delete original[key];Object.assign(original,value);};
   // 查询也占用原任务的运行态，让既有模型互斥和停止入口覆盖查询期间；未确定的异常恢复unknown。
   original.unresolvedHistory??={status:before.status,error:before.error,endedAt:before.endedAt,progress:before.progress};original.status='running';original.queryStartedAt=new Date().toISOString();
   try{
    try{store.save();started=true;}catch(error){restore(before);throw error;}
    const checkpoint=patch=>{const prior=structuredClone(original);Object.assign(original,patch);try{store.save();}catch(error){restore(prior);throw error;}};
    const ctx={signal:controller.signal,progress:value=>{if(!controller.signal.aborted&&Number.isFinite(value))checkpoint({progress:Math.max(0,Math.min(99,value))});},remote:(remoteId,remote)=>{controller.signal.throwIfAborted();checkpoint({remoteId,remote:structuredClone(remote)});}};
    // 上次收取成功、最后状态写盘失败时复用已登记产物，避免再次下载登记同一远端结果。
    const input=original.remote?.input,existing=input?.inputHash&&store.data.assets.find(asset=>asset.storyGeneration?.inputHash===input.inputHash&&(original.remoteId?asset.storyGeneration.promptId===original.remoteId:asset.storyGeneration.clientId&&asset.storyGeneration.clientId===original.remote?.clientId)&&asset.storyGeneration?.target?.kind==='avatar-content-background-v1');
    let output;if(existing){if(!fs.existsSync(existing.path)||existing.storyGeneration.outputSha256&&crypto.createHash('sha256').update(fs.readFileSync(existing.path)).digest('hex')!==existing.storyGeneration.outputSha256)throw Error('原背景产物已缺失或变化，请先核对素材，未重复收取远端结果');const target=existing.storyGeneration.target;output={asset:existing,candidate:{id:target.candidateId,label:target.label,prompt:target.prompt},source:target.source,stale:!avatarBackground.current(target.source),qualityAccepted:false};}
    else output=await avatarBackground.recover(structuredClone(original),ctx);
    controller.signal.throwIfAborted();const current=structuredClone(original);Object.assign(original,{status:'succeeded',progress:100,output,recoveredAt:new Date().toISOString(),queryEndedAt:new Date().toISOString()});delete original.error;
    try{store.save();}catch(error){restore({...current,status:'unknown'});throw error;}return output;
   }catch(error){
    if(!started){restore(before);throw error;}
    // 只有服务明确确认失败才解除unknown；本地停止、网络和写盘错误不能伪称远端取消。
    if(original.status==='running')original.status=error.remoteConfirmed&&!controller.signal.aborted?'failed':'unknown';
    original.error=controller.signal.aborted?'已停止本地背景查询，远端结果仍待确认，可稍后查询原任务':error.message;original.queryEndedAt=new Date().toISOString();
    try{store.save();}catch(saveError){restore(before);throw saveError;}throw error;
   }finally{if(runtime.controllers.get(original.id)===controller)runtime.controllers.delete(original.id);}
  };
  const stories=new (require('./story-studio.cjs').StoryStudio)({store,media,providers,runtime,generator:storyGenerator,service});service.stories=stories;stories.normalizeBatchRuns();
  for(const [action,method] of Object.entries({saveStory:'save',splitStoryEpisodes:'splitEpisodes',splitStoryShots:'splitShots',extractStoryAssets:'extractAssets',alignStoryNarration:'alignNarration',generateStoryImage:'generateImage',generateStoryAssetImages:'generateAssetImages',selectStoryImage:'selectImage',generateStoryVideo:'generateVideo',selectStoryVideo:'selectVideo',generateStoryShotSpeech:'generateShotSpeech',selectStoryShotSpeech:'selectShotSpeech',composeStoryEpisode:'composeEpisode',useStoryEpisode:'useEpisode',queryStoryResult:'recover',confirmStoryLost:'confirmLost'}))handlers[action]=p=>stories[method](p);
  // 对齐正式分镜工作台的资产确认顺序，保留独立素材处理与历史查询接口。
  handlers.generateStoryImage=p=>stories.generateImage(p,{requireShotAssets:store.draft(p.id).video.mode==='story'});
  handlers.generateStoryVideo=p=>stories.generateVideo(p,{requireShotAssets:store.draft(p.id).video.mode==='story'});
  handlers.previewStoryProductBinding=p=>stories.previewProductBinding(p);
  handlers.confirmStoryProductBinding=p=>stories.confirmProductBinding(p);
  handlers.clearStoryProductBinding=p=>stories.clearProductBinding(p);
  handlers.promptExpertDecision=async({id,runId,reviewId,decision,action,note=''})=>{
    const draftId=id||store.data.currentId;
    if(typeof draftId!=='string'||!draftId)throw Error('提示词专家决策缺少任务ID');
    store.draft(draftId);
    if(typeof runId!=='string'||!runId)throw Error('提示词专家决策缺少运行记录ID');
    const runRecord=store.data.runs.find(item=>item.id===runId);
    if(!runRecord||runRecord.draftId!==draftId)throw Error('提示词专家运行记录不属于当前任务');
    if(['running','queued','unknown'].includes(runRecord.status))throw Error('运行记录尚未结束或结果待确认，暂不能提交提示词专家决策');
    const selected=decision||action;
    if(!['accept','reject','regenerate'].includes(selected))throw Error('提示词专家决策无效，请选择采用、拒绝或重新生成');
    const parameters=runRecord.parameters&&typeof runRecord.parameters==='object'?runRecord.parameters:null;
    const review=parameters?.promptExpertReview;
    if(!review||typeof review!=='object'||Array.isArray(review))throw Error('该运行记录缺少提示词专家审查凭据');
    if(reviewId&&review.id&&reviewId!==review.id)throw Error('提示词专家审查记录与运行记录不匹配');
    if(selected==='regenerate')throw Error('当前提示词专家记录没有安全的同阶段重入凭据，未重新生成；请返回对应步骤重新提交');
    if(selected==='accept'&&(review.status==='stale'||review.stale===true||runRecord.output?.stale===true)){
      throw Error('提示词专家审查已失效，请返回对应步骤重新生成审查记录');
    }
    if(note!==undefined&&typeof note!=='string')throw Error('提示词专家备注必须是文本');
    const trimmedNote=String(note||'').trim().slice(0,2000),before=structuredClone(runRecord),decidedAt=new Date().toISOString();
    const history=Array.isArray(review.decisionHistory)?review.decisionHistory.slice():[];
    history.push({decision:selected,note:trimmedNote,at:decidedAt});
    review.decision=selected;review.status=selected==='accept'?'accepted':'rejected';review.note=trimmedNote;review.decidedAt=decidedAt;review.decisionHistory=history;
    // 质量门禁只由真实输出、媒体检查和人工复核决定，决策按钮不能改写 passed。
    try{
      if(runRecord.output&&typeof runRecord.output==='object'&&runRecord.output.promptExpertReview&&typeof runRecord.output.promptExpertReview==='object'){
        runRecord.output.promptExpertReview=structuredClone(review);
      }
      store.save();
    }catch(error){
      for(const key of Object.keys(runRecord))delete runRecord[key];
      Object.assign(runRecord,before);
      throw error;
    }
    return {saved:true,runId,reviewId:review.id||reviewId||runId,decision:selected,status:review.status,qualityGate:structuredClone(review.qualityGate||{}),decidedAt};
  };
  handlers.checkStoryModels=({provider}={})=>{if(provider!==undefined&&(!provider||typeof provider!=='object'||Array.isArray(provider)))throw Error('模型检查草稿无效');const keys=['storyImageProtocol','storyImageBaseUrl','storyImageModel','storyImageArchitecture','storyImageZUnet','storyImageZClip','storyImageZVae','storyImageReferenceFit','storyImageDenoise','storyImagePromptLanguage','storyVideoProtocol','storyVideoBaseUrl','storyVideoModel','storyReferenceVideoModel','storyWanModel','storyWanClip','storyWanVae'];const draft={};for(const key of keys)if(provider?.[key]!==undefined){if(!['storyImageDenoise'].includes(key)&&(typeof provider[key]!=='string'||provider[key].length>1000))throw Error('模型检查字段无效');draft[key]=key==='storyImageDenoise'?provider[key]:provider[key].trim();}return storyGenerator.check({},draft);};
  handlers.saveStoryModels=async({provider})=>{
    if(store.data.runs.some(run=>['running','queued'].includes(run.status))||(store.data.workflowJobs||[]).some(job=>['running','queued','stopping'].includes(job.status)))throw Error('当前有任务正在执行，请结束后修改非口播模型设置');
    if(!provider||typeof provider!=='object'||Array.isArray(provider))throw Error('请选择有效的图片和视频服务');
    const checked=storyModelSettingsPatch(provider,store.data.settings.provider,{complete:true});
    const previous=store.data.settings.provider;store.data.settings.provider={...previous,...checked};try{store.save();}catch(error){store.data.settings.provider=previous;throw error;}return {saved:true};
  };
  return service;
}
module.exports={createService};
