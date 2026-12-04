const {createHash}=require('node:crypto');
const {normalizeTextRoles,textRoleConfig}=require('./text-model-routing.mjs');
const {compilePromptExpert,reviewPromptExpert,mergeClaudeReviewIntoQualityGate,EDIT_TITLE_ROUTE}=require('./prompt-expert.cjs');
const {preflightPromptExpert}=require('./prompt-expert-runtime.cjs');
const {canGenerateEditTitle,editTitlePrompt,editTitleSignature,editTitleVideo,editTitleLanguage}=require('./edit-title-request.mjs');

const hash=value=>createHash('sha256').update(value).digest('hex');
const defaultRoute=config=>({
 baseUrl:config.baseUrl,
 model:config.model,
 protocol:config.textProtocol||'compatible',
 maxTokens:config.textMaxTokens,
 contextTokens:config.textContextTokens
});
const titleRoute=config=>textRoleConfig(config,'copy')||defaultRoute(config);
const localHost=url=>['localhost','127.0.0.1','[::1]'].includes(url.hostname);

function parseTitle(text){
 const raw=String(text).trim();let value;
 // 正式请求沿用原版中文字段两行，保留旧JSON调用结果的兼容读取。
 if(raw.startsWith('{')||raw.startsWith('```')){try{value=JSON.parse(raw.replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,''));}catch{throw new Error('模型没有返回有效主副标题，原内容已保留');}}
 else{const field=name=>raw.match(new RegExp(name+'[：:][^\\S\\r\\n]*(.+?)(?=\\r?\\n|主标题[：:]|副标题[：:]|$)'))?.[1]?.trim()||'';value={title:field('主标题'),subtitle:field('副标题')};}
 if(!value||typeof value.title!=='string'||!value.title.trim()||value.title.length>100||typeof value.subtitle!=='string'||!value.subtitle.trim()||value.subtitle.length>100)throw new Error('模型返回的主副标题为空或过长，原内容已保留');
 return {title:value.title.trim(),subtitle:value.subtitle.trim()};
}
function prepareTitle(providers,draft){
 const config=providers.config(),route=titleRoute(config),role=textRoleConfig(config,'copy')?'copy':undefined;
 let url;
 try{url=new URL(route.baseUrl);}catch{throw Error('请先在模型设置中配置文案模型');}
 if(!['http:','https:'].includes(url.protocol)||!route.model){
  throw Error('剪辑标题缺少有效的文案模型，请检查模型设置');
 }
 if(!canGenerateEditTitle(draft))throw Error('缺少可用于生成标题的视频或文案');

 const signature=editTitleSignature(draft),prompt=editTitlePrompt(draft);
 const reviewedHash=hash(JSON.stringify({system:'',user:prompt}));
 const excerpt=prompt.length>18000;
 const auditPrompt=excerpt?prompt.slice(0,10000)+'\n【中段文案省略】\n'+prompt.slice(-7000):prompt;
 const settings=normalizeTextRoles(config.textRoles);
 const {promptCompilation,promptExpertReview}=compilePromptExpert({
  stage:'edit',
  route:EDIT_TITLE_ROUTE,
  model:{name:route.model,protocol:route.protocol},
  sourceSnapshot:{sourceKind:'edit-title-source',sourceHash:reviewedHash,assetIds:[editTitleVideo(draft)]},
  promptCompilerVersion:EDIT_TITLE_ROUTE,
  prompt:{user:auditPrompt}
 });
 const reviewRequest={prompt:auditPrompt,coverage:excerpt?'excerpt':'full',language:editTitleLanguage(draft)};
 return {route,role,local:localHost(url),settings,signature,prompt,reviewedHash,parameters:{
  input:{model:route.model,protocol:route.protocol},promptCompilation,promptExpertPolicy:'strict',
  promptExpertReview:{...promptExpertReview,promptCompilation,executionTitlePrompt:reviewRequest}
 }};
}

async function generateTitle(providers,draft,ctx,{prepared=prepareTitle(providers,draft),currentDraft=()=>draft}={}){
 const {route,role,local,settings,signature,prompt,reviewedHash,parameters}=prepared;
 const {promptCompilation}=parameters;
 let {promptExpertReview}=parameters,audit;
 const current=()=>editTitleSignature(currentDraft())===signature
  &&JSON.stringify(titleRoute(providers.config()))===JSON.stringify(route)
  &&JSON.stringify(normalizeTextRoles(providers.config().textRoles))===JSON.stringify(settings);
 const assertCurrent=()=>{
  ctx.signal?.throwIfAborted();
  if(!current())throw Error('文案、视频、原有标题或模型配置已变化，请重新生成主副标题');
 };
 try{
  assertCurrent();
  if(settings.enabled&&settings.review.model){
   ctx.progress?.(12,'正在审核剪辑标题提示词');
   ({promptExpertReview,audit}=await preflightPromptExpert({providers,stage:'edit',promptExpertReview,settings,ctx}));
   ctx.checkpoint?.({promptExpertReview});
  }
  assertCurrent();
  ctx.progress?.(45,'正在用所选文案模型生成主副标题');
  const result=await providers.text('',prompt,{...ctx,assertTextRequestCurrent:assertCurrent},{
   temperature:.8,maxTokens:300,...(role?{role,textRolesSnapshot:settings}:{}),
   promptAudit:{reviewedHash,compilerVersion:EDIT_TITLE_ROUTE,skills:[],stage:'edit-title'}
  });
  ctx.signal?.throwIfAborted();
  const outputTextHash=hash(result.text);
  const checked=reviewPromptExpert(parameters.promptExpertReview,{modelExecuted:true,outputTextHash,manualReview:false});
  promptExpertReview=audit?mergeClaudeReviewIntoQualityGate(checked,audit):checked;
  promptExpertReview.executionReceipt={model:result.request?.model||route.model,protocol:result.request?.protocol||route.protocol,
   requestId:result.requestId||'',requestHash:result.modelExecution?.requestHash||'',outputTextHash};
  let title;
  try{title=parseTitle(result.text);}catch(error){
   promptExpertReview={...promptExpertReview,status:'rejected',qualityGate:{...promptExpertReview.qualityGate,status:'rejected',issues:[...promptExpertReview.qualityGate.issues,error.message]}};
   error.evidence={rawText:result.text,request:result.request,promptSource:EDIT_TITLE_ROUTE};
   throw error;
  }
  const stale=!current();
  if(stale)promptExpertReview={...promptExpertReview,status:'stale',stale:true};
  return {...result,...title,rawText:result.text,signature,stale,local,model:route.model,promptSource:EDIT_TITLE_ROUTE,
   promptCompilation,promptExpertReview,
   quality:{accepted:false,status:'needs-review',scope:'已解析主副标题，事实与表达效果待人工复核'},
   parity:{visiblePrompt:true,referenceCloudModel:false,streaming:false}};
 }catch(error){
  error.evidence={...error.evidence,promptCompilation,promptExpertReview:error.evidence?.promptExpertReview||promptExpertReview};
  throw error;
 }
}
module.exports={generateTitle,prepareTitle,parseTitle};
