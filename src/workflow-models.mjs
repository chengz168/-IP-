import {resolvePrompt} from '../server/prompt-catalog.mjs';
import {textRoleConfigured} from '../server/text-model-routing.mjs';

export const modelStepNames=['学习对标','改写文案','声音生成','视频生成','网感剪辑','标题封面','一键发布'];
const name=value=>typeof value==='string'?value.trim():'';
const basename=value=>name(value).split(/[\\/]/u).filter(Boolean).at(-1)||'';
function modelVersion(model){const value=name(model);if(!value)return '';const match=value.match(/(?:^|[^0-9])(?:v)?(\d+(?:\.\d+){1,2})(?:[^0-9]|$)/i);return match?match[1]:'';}
function location(protocol,url){
 if(['local-whisper','indextts-local','musetalk-local','windows'].includes(protocol))return '本地';
 try{const host=new URL(url).hostname;if(['localhost','127.0.0.1','[::1]'].includes(host))return '本地服务';return '远程服务（云端 / 自建）';}catch{return '服务位置待确认';}
}
function endpointOrigin(value){
 // 网关路径也可能包含凭据，界面只显示协议、主机和端口。
 try{const url=new URL(value);return ['http:','https:'].includes(url.protocol)?url.origin:'';}catch{return '';}
}
const row=(purpose,model,protocol,url,note='')=>({purpose,model:name(model)||'尚未配置模型',version:modelVersion(model),source:location(protocol,url),protocol:name(protocol)||'协议待确认',endpoint:endpointOrigin(url),note});
const fileRow=(purpose,model,protocol,directory,note)=>({...row(purpose,model,protocol,'',note),localDirectory:basename(directory)});
const tool=(purpose,model,note='')=>({purpose,model,version:modelVersion(model),source:'本地处理 · 不调用生成模型',protocol:'本地处理',note});
function textRow(data,draft,purpose,kind,role){
 const p=data.settings?.provider||{};let selected;
 try{selected=kind?resolvePrompt(kind,data,draft.template):null;}catch{}
 const fallbackModel=selected?.model||p.model,fallbackLabel=selected?.model?'所选提示词指定的模型':'默认文本模型';
 if(role&&p.textRoles?.enabled){
  const route=p.textRoles[role];
   const remote=route?.protocol!=='ollama',keys=data.capabilityKeyConfigured;
   const scope={copy:'textCopy',review:'textReview',reasoning:'textReasoning'}[role];
   // 远程角色必须有明确的独立密钥状态；状态缺失时显示待配置，不能把草稿模型当成已接通。
   if(textRoleConfigured(route)&&(!remote||keys?.[scope]===true))return row(purpose,route.model,route.protocol||'compatible',route.baseUrl,'使用分阶段模型设置');
   if(textRoleConfigured(route)&&remote&&keys?.[scope]!==true)return row(purpose,'尚未配置模型',route.protocol||'compatible',route.baseUrl,'角色模型已填写，但独立密钥尚未配置');
  return row(purpose,fallbackModel,p.textProtocol||'compatible',p.baseUrl,'该角色未配置，回退'+fallbackLabel);
 }
 return row(purpose,fallbackModel,p.textProtocol||'compatible',p.baseUrl,(role?'角色链未启用；':'')+'使用'+fallbackLabel);
}
function asrRow(p){
 const note='读取音轨时使用，直接导入文案不调用';
 if(p.asrProtocol==='local-whisper')return fileRow('语音识别','Whisper · '+(basename(p.asrModelPath)||'模型目录未配置'),p.asrProtocol,p.asrModelPath,note);
 return row('语音识别',p.asrModel,p.asrProtocol,p.asrBaseUrl||p.baseUrl,note);
}
function visionRow(p){return row('画面理解',p.visionModel,p.visionProtocol||'ollama',p.visionBaseUrl||p.baseUrl,'仅在启用视觉分析时调用');}

// 这里只读取配置，不探测模型、不提交生成，也不根据历史配置推测实际调用。
export function configuredStepModels(data,draft,step){
 const p=data.settings?.provider||{},tab=draft.tab||'extract';
 const review=()=>p.textRoles?.enabled?[textRow(data,draft,'文案审核与优化',undefined,'review')]:[];
 if(step===0){
  if(tab==='topic'||tab==='marketing')return [textRow(data,draft,tab==='topic'?'选题与文案':'营销文案',tab,'copy'),...review()];
  if(tab==='product')return [tool('商品资料采集','页面 / 图片解析'),visionRow(p),textRow(data,draft,'商品脚本',undefined,'copy'),...review()];
  if(tab==='brain')return [asrRow(p),visionRow(p),textRow(data,draft,'风格分析','', 'reasoning'),textRow(data,draft,'选题与文案','', 'copy'),...review()];
  if(tab==='ref-analysis')return [asrRow(p),visionRow(p),...(p.textRoles?.enabled?[textRow(data,draft,'结构拆解',undefined,'reasoning'),textRow(data,draft,'脚本创作',undefined,'copy'),...review()]:[textRow(data,draft,'结构拆解 / 脚本创作')])];
  return [(p.extractProtocol||(p.extractUrl?'bridge':'local'))==='bridge'?row('链接提取','外部提取服务（内部模型未提供）','bridge',p.extractUrl):tool('链接提取','浏览器解析 / yt-dlp','解析链接本身不使用创作模型'),asrRow(p)];
 }
 if(step===1)return [textRow(data,draft,'文案改写','rewrite','copy'),...review(),textRow(data,draft,'AI法务','legal','reasoning'),textRow(data,draft,'文案翻译','translate','copy')];
 if(step===2){
  const v=draft.voice||{};
  const audits=p.textRoles?.enabled&&textRoleConfigured(p.textRoles.review)?[textRow(data,draft,'配音提示词审核',undefined,'review')]:[];
  if(p.ttsProtocol==='windows')return [row('配音','Windows 系统语音 · '+(v.systemVoice||p.systemVoice||'系统默认音色'),'windows',''),...audits];
  if(p.ttsProtocol==='voicestudio-local')return [row('配音','VoiceStudio · '+(p.voiceStudioModel||'未配置模型'),p.ttsProtocol,p.voiceStudioBaseUrl,(p.voiceStudioVoice||p.voice)?'音色：'+(p.voiceStudioVoice||p.voice):'尚未配置音色'),...audits];
  const voice=(data.voices||[]).find(item=>item.id===v.profile)?.name;
  const note=voice?'音色：'+voice:'尚未选择音色';
  if(p.ttsProtocol==='indextts-local')return [fileRow('配音','IndexTTS-2.5',p.ttsProtocol,p.indexttsHome,note),...audits];
  return [row('配音',v.model==='classic'?(p.ttsClassicModel||p.ttsModel):(p.ttsFastModel||p.ttsModel),p.ttsProtocol,p.ttsBaseUrl||p.baseUrl,note),...audits];
 }
 if(step===3){
  if(!['story','product'].includes(draft.video?.mode))return [...(p.textRoles?.enabled&&draft.video?.routing?.policy==='auto'?[textRow(data,draft,'自动选择制作方式',undefined,'reasoning')]:[]),p.avatarProtocol==='comfy-h3'?row('人物视频','MiniMax H3 · minimax_h3_fl2va_pruned_int8_convrot.safetensors',p.avatarProtocol,p.avatarUrl):p.avatarProtocol==='musetalk-local'?fileRow('人物口型','MuseTalk 1.5',p.avatarProtocol,p.musetalkHome):row('人物视频',draft.video?.model,p.avatarProtocol,p.avatarUrl,'内部模型以服务返回凭据为准')];
  const localImage=(p.storyImageProtocol||'comfy')==='comfy',z=p.storyImageArchitecture==='z-image-turbo';
  const rows=[textRow(data,draft,'拆集 / 分镜 / 资产描述',undefined,'reasoning'),row('资产与镜头图片',localImage?(z?(p.storyImageZUnet||'z_image_turbo_bf16.safetensors'):(p.storyImageModel||'sd_xl_base_1.0.safetensors')):p.storyImageModel,p.storyImageProtocol||'comfy',p.storyImageBaseUrl||(localImage?'http://127.0.0.1:8188':''))];
  const protocol=p.storyVideoProtocol||'comfy-h3';
  if(protocol==='comfy-wan22')rows.push(row('镜头视频',p.storyWanModel||'wan2.2_ti2v_5B_fp16.safetensors',protocol,p.storyVideoBaseUrl||'http://127.0.0.1:8188','Wan 2.2 · 首帧生成'));
  else if(protocol==='comfy-h3')rows.push(row('首尾帧视频',p.storyVideoModel||'minimax_h3_fl2va_pruned_int8_convrot.safetensors',protocol,p.storyVideoBaseUrl||'http://127.0.0.1:8188','按镜头选择的参考方式调用'),row('资产参考视频',p.storyReferenceVideoModel||'minimax_h3_ref2va_pruned_int8_convrot.safetensors',protocol,p.storyVideoBaseUrl||'http://127.0.0.1:8188','仅资产参考模式调用'));
  else rows.push(row('镜头视频',p.storyVideoModel,protocol,p.storyVideoBaseUrl));
  if(p.textRoles?.enabled&&textRoleConfigured(p.textRoles.review))rows.push(textRow(data,draft,'资产与镜头提示词审核',undefined,'review'));
  rows.push(tool('镜头合成','FFmpeg'));return rows;
 }
 if(step===4)return [asrRow(p),textRow(data,draft,'剪辑主副标题',undefined,'copy'),...(p.textRoles?.enabled&&textRoleConfigured(p.textRoles.review)?[textRow(data,draft,'剪辑标题提示词审核',undefined,'review')]:[]),{...textRow(data,draft,'字幕辅助 / 素材语义匹配'),note:'仅执行对应辅助操作时调用'},tool('剪辑 / 混音 / 字幕渲染','FFmpeg')];
 if(step===5)return [textRow(data,draft,'标题生成','title','copy'),tool('封面排版','本地绘制与 FFmpeg')];
 return [tool('发布 / 导出','平台接口 / 本地素材打包'),textRow(data,draft,'自动生成发布文案',undefined,'copy')];
}

const stageTypes=[['extract','reference-analysis','reference-script','brain-study','brain-topics','brain-copies','copy-topics','copy-topic-candidates','copy-marketing-candidates','marketing','topic','product-collect','product-script'],['rewrite','legal','translate'],['speech','speech-test'],['avatar','avatar-optimize','avatar-background','video-plan','story-split-episodes','story-split-shots','story-extract-assets','story-image','story-video','story-shot-speech','story-align-narration','story-compose','story-translation','product-shot-design','product-introduction','product-video'],['transcribe','subtitle-proofread','render','edit-title'],['title','cover'],['publish','publish-metadata']];
const statusNames={running:'进行中',queued:'排队中',succeeded:'已返回结果',failed:'失败',cancelled:'已停止',unknown:'结果待确认',stopping:'停止中'};
const typeNames={extract:'链接文案提取','reference-analysis':'参考视频拆解','reference-script':'参考脚本创作','brain-study':'IP风格学习','brain-topics':'IP选题','brain-copies':'IP文案','copy-topics':'生成选题','copy-topic-candidates':'选题文案',marketing:'营销文案',topic:'选题',rewrite:'改写文案',legal:'AI法务',translate:'文案翻译',speech:'配音','speech-test':'配音试听',avatar:'人物视频','avatar-optimize':'人物优化','video-plan':'自动制作方案','story-split-episodes':'拆集','story-split-shots':'拆分镜头','story-extract-assets':'提取资产','story-image':'生成图片','story-video':'生成镜头视频','story-shot-speech':'本镜画外配音','story-compose':'合成视频','story-translation':'分镜翻译','product-collect':'商品资料采集','product-script':'商品脚本','product-shot-design':'商品镜头设计','product-introduction':'商品视频方案','product-video':'商品视频',transcribe:'识别字幕','subtitle-proofread':'字幕校对',render:'网感剪辑','edit-title':'剪辑主副标题',title:'生成标题',cover:'封面绘制',publish:'视频发布','publish-metadata':'发布文案'};
typeNames['avatar-background']='生成文案背景';
typeNames['story-align-narration']='旁白时间对齐';
const modelKey=(model,protocol)=>JSON.stringify([name(model),name(protocol)||'协议未记录']);
function modelEvidence(output){
 const items=[],seen=new Set();
 const add=(model,protocol,source,version='')=>{if(!name(model))return;const key=JSON.stringify([modelKey(model,protocol),source]);if(seen.has(key))return;seen.add(key);items.push({model:name(model),protocol:name(protocol)||'协议未记录',...(name(version)?{version:name(version)}:{}),evidence:source});};
 const visited=new Set();
 function read(value,depth=0){
  if(!value||typeof value!=='object'||visited.has(value)||depth>6)return;visited.add(value);
  if(Array.isArray(value)){for(const part of value.slice(0,30))read(part,depth+1);return;}
  if(value.request?.model)add(value.request.model,value.request.protocol,'模型请求记录',value.request.version||value.request.modelVersion);
  if(value.model&&value.protocol)add(value.model,value.protocol,'响应元数据',value.version||value.modelVersion);
  if(value.speech)add(value.speech.model||(value.speech.engine==='windows'?'Windows 系统语音 · '+(value.speech.systemVoice||'系统默认音色'):''),value.speech.engine,'音频产物记录',value.speech.version||value.speech.modelVersion);
  if(value.lipSync)add(value.lipSync.model,value.lipSync.engine,'口型产物记录',value.lipSync.version||value.lipSync.modelVersion);
  if(value.h3)add(value.h3.model,'comfy-h3','视频产物记录',value.h3.version||value.h3.modelVersion);
  if(value.storyGeneration)add(value.storyGeneration.model,value.storyGeneration.protocol,'分镜产物记录',value.storyGeneration.version||value.storyGeneration.modelVersion);
  // 只读取可审计元数据，跳过剧本全文、提示词、服务地址和密钥。
  for(const key of ['material','asset','evidence','generation','attempts','batches','result','results','response','transcription','visual','analysis','topics','candidates','promptCompilation'])read(value[key],depth+1);
 }
 read(output);return items;
}
const receiptId=value=>/^[A-Za-z0-9_.:-]{1,160}$/.test(name(value))?name(value):'';
const digest=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value)?value:'';
function promptProvenance(source,version=source?.compilerVersion){
 const compilerVersion=Number.isInteger(version)?version:receiptId(version);
 if(compilerVersion==='')return null;
 const skills=Array.isArray(source?.skills)?source.skills.slice(0,30).flatMap(skill=>{
  const id=receiptId(skill?.id),version=receiptId(String(skill?.version??''));
  return id?[{id,...(version?{version}:{})}]:[];
 }):null;
 const presetInput=['direct','translation-source'].includes(source?.presetInput)?source.presetInput:'';
 const attempt=[1,2].includes(source?.attempt)?source.attempt:null;
 const stage=['motion-translation','image-translation','edit-title'].includes(source?.stage)?source.stage:'';
 return {compilerVersion,...(presetInput?{presetInput}:{}),...(skills?{skills}:{}),...(attempt?{attempt}:{}),...(stage?{stage}:{})};
}
function revisions(source){
 return Array.isArray(source?.entries)?source.entries.slice(0,4).flatMap(item=>{
  const id=receiptId(item?.id),revision=item?.revision;
  return id&&Number.isSafeInteger(revision)?[{id,revision}]:[];
 }):[];
}
function requestEvidence(entries){
 return (Array.isArray(entries)?entries:[]).flatMap((call,index)=>{
   if(!name(call?.model))return [];
   const phase=name(call.phase)||'unknown',label=({requesting:'正在请求',returned:'已收到响应',failed:'请求失败',cancelled:'请求已停止'})[phase]||'请求阶段未知';
   const requestId=receiptId(call.requestId);
   const promptSource=promptProvenance(call.promptSource),requestHash=digest(call.requestHash);
   const feedback=revisions(call.creativeFeedback),techniques=revisions(call.referenceTechniques);
   const audioStatus=call.capability==='speech'&&['verified','failed','cancelled'].includes(call.audioValidation?.status)?call.audioValidation.status:'';
   const outputSha256=audioStatus==='verified'?digest(call.audioValidation.outputSha256):'';
   const reviewId=receiptId(call.qualityGate?.reviewId);
   const preflightStatus=call.qualityGate?.preflightStatus;
   const speechPreflight=call.capability==='speech'&&reviewId&&['approved','unavailable'].includes(preflightStatus)
    ?{status:preflightStatus,reviewId}:null;
   return [{model:name(call.model),protocol:name(call.protocol)||'协议未记录',phase,requestIndex:index+1,evidence:'第 '+(index+1)+' 次请求 · '+label,...(['local','remote'].includes(call.source)?{source:call.source}:{}),...(['copy','review','reasoning'].includes(call.role)?{role:call.role}:{}),...(['asr','speech'].includes(call.capability)?{capability:call.capability}:{}),...(name(call.version||call.modelVersion)?{version:name(call.version||call.modelVersion)}:{}),...(name(call.returnedModel)?{returnedModel:name(call.returnedModel)}:{}),...(requestId?{requestId}:{}),...(promptSource?{promptSource}:{}),...(requestHash?{requestHash}:{}),...(audioStatus?{audioStatus}:{}),...(outputSha256?{outputSha256}:{}),...(speechPreflight?{speechPreflight}:{}),...(feedback.length?{feedback}:{}),...(techniques.length?{techniques}:{})}];
 });
}
function generationEvidence(execution){
 const model=name(execution?.submittedModel),protocol=name(execution?.protocol);
 if(!model||!protocol)return [];
 const phase=name(execution.phase);
 const label=({submitting:'生成请求准备提交','not-submitted':'已确认未提交',accepted:'生成服务已接收',completed:'生成服务报告完成',cancelled:'生成已停止',failed:'生成失败'})[phase]||'生成结果待确认';
 const id=receiptId(execution.promptId||execution.providerRequestId);
 const requestHash=digest(execution.requestHash);
 const promptSource=promptProvenance(execution.promptSource,execution.promptSource?.compilerVersion??execution.promptCompilerVersion);
 return [{model,protocol,phase,evidence:label,...(id?{requestId:id}:{}),...(requestHash?{requestHash}:{}),
  ...(name(execution.returnedModel)?{returnedModel:name(execution.returnedModel)}:{}),
  ...(['local','remote'].includes(execution.source)?{source:execution.source}:{}),...(promptSource?{promptSource}:{})}];
}
export function stepModelHistory(data,draft,step){
 return (data.runs||[]).filter(run=>run.draftId===draft.id&&stageTypes[step]?.includes(run.type)).map(run=>{
  // 批次内每张图分别记录翻译、审核和生成，后项不能沿用前项凭据。
  const calls=requestEvidence(run.checkpoint?.modelCalls),frozen=run.parameters?.input;
  const output=run.output||run.failureOutput;
  const batch=run.type==='story-image'&&Array.isArray(run.parameters?.batchItems)?run.parameters.batchItems:null;
  const batchRows=batch?.flatMap((entry,index)=>{
   const remote=entry?.remote||(run.parameters.itemIndex===index?run.remote:null);
   const execution=entry?.material?.storyGeneration?.modelExecution||remote?.modelExecution;
   return [...requestEvidence(entry?.modelCalls),...generationEvidence(execution)].map(item=>({...item,batchIndex:index+1}));
  })||[];
  const generation=output?.material?.storyGeneration||output?.asset?.storyGeneration;
  const submittedRows=batchRows.length?batchRows:generationEvidence(generation?.modelExecution||run.remote?.modelExecution);
  const called=new Set(calls.map(item=>modelKey(item.model,item.protocol)));
  // 请求、响应元数据可由逐次调用凭据替代，真实产物凭据仍单独保留。
  const items=[...modelEvidence(output).filter(item=>{
   const key=modelKey(item.model,item.protocol);
   if(['模型请求记录','响应元数据'].includes(item.evidence)&&called.has(key))return false;
   return item.evidence!=='分镜产物记录'||!submittedRows.some(row=>modelKey(row.model,row.protocol)===key);
  }),...calls,...submittedRows];
  const remoteModel=name(run.remote?.model),remoteProtocol=name(run.remote?.videoProtocol||run.remote?.protocol||run.remote?.kind)||'协议未记录';
  if(remoteModel&&!run.remote?.modelExecution&&!items.some(item=>modelKey(item.model,item.protocol)===modelKey(remoteModel,remoteProtocol)))items.push({model:remoteModel,protocol:remoteProtocol,evidence:'生成服务提交记录（不代表生成成功）'});
  const configured=frozen?.generation||frozen?.config||frozen;
  const submitted=configured?.model?{model:configured.model,protocol:configured.protocol||'协议未记录',evidence:'本次提交配置（不等于已完成调用）'}:null;
  return {id:run.id,type:typeNames[run.type]||run.type,status:statusNames[run.status]||run.status,createdAt:run.createdAt,error:name(run.error||run.failureOutput?.error||''),items,submitted};
 });
}

const copyScoreLabels = {
 hook: '开场',
 beatDensity: '节拍完整度',
 ending: '收尾',
 compliance: '事实与约束',
};

export function currentCopyStructureReview(data, draft) {
 const text = draft?.rewrite;
 if (typeof text !== 'string' || !text.trim()) return null;
 // 运行记录按提交时间倒序。只使用实际审核过、且与当前编辑区逐字相同的稿件。
 const run = (data.runs || []).find(run => run.draftId === draft.id && run.type === 'rewrite' && run.status === 'succeeded' &&
  run.output?.text === text && run.output.stale !== true && run.output.quality?.status !== 'rejected');
 const review = run?.output?.copyReview;
 const assessment = review?.structureAssessment;
 if (review?.status !== 'reviewed' || review.optimizedText !== text || !assessment) return null;
 const plan = assessment.plan;
 const beats = (Array.isArray(plan?.beats) ? plan.beats : []).flatMap(beat => {
  if (!Array.isArray(beat?.atSec)) return [];
  const [from, to] = beat.atSec;
  return typeof beat?.name === 'string' && Number.isFinite(from) && Number.isFinite(to) && from >= 0 && to >= from
   ? [{name: beat.name, from, to}] : [];
 });
 const summary = {model: name(review.model), requestId: name(review.requestId), beats};
 const seconds = plan?.duration ?? plan?.referenceDuration;
 if (Number.isFinite(seconds) && seconds > 0) {
  summary.duration = seconds;
  summary.referenceDuration = plan?.duration == null;
 }
 if (assessment.status !== 'recorded' || !Number.isFinite(assessment.weightedScore) || assessment.weightedScore < 0 || assessment.weightedScore > 100) {
  return {...summary, status: 'unavailable'};
 }
 const scores = Object.entries(copyScoreLabels).map(([key, label]) => {
  const item = assessment.scores?.[key];
  if (!Number.isInteger(item?.score) || item.score < 0 || item.score > 4 || typeof item.evidence !== 'string' || !text.includes(item.evidence)) return null;
  return {label, score: item.score, excerpt: item.evidence};
 });
 if (scores.includes(null)) return {...summary, status: 'unavailable'};
 return {...summary, status: 'recorded', weightedScore: assessment.weightedScore, scores};
}
