const {createHash}=require('node:crypto');
const {reviewCopy,copyOptions}=require('./text-role-review.cjs');
const {compilePromptExpert,reviewPromptExpert}=require('./prompt-expert.cjs');
const {textRoleConfig}=require('./text-model-routing.mjs');
const {assertShortDramaSafety,shortDramaSafetySpec}=require('./short-drama-safety.cjs');

const hash=text=>createHash('sha256').update(text).digest('hex');
const compilerVersion='publication-copy-v1';
const hasDigest=value=>typeof value==='string'&&/^[a-f0-9]{64}$/u.test(value);
const hasCallReceipt=receipt=>Boolean(receipt?.model?.trim()&&receipt.protocol?.trim()&&
 hasDigest(receipt.requestHash)&&hasDigest(receipt.promptHash));

async function generatePublicationCopy(providers,ctx,{stage,source,system,user,schema,settings,model,assertCurrent,safetyMode=false}){
 if(safetyMode)assertShortDramaSafety(source?.content,{stage:'cover',mode:'story'});
 const safetyPrompt=safetyMode
  ?'\n\n短剧封面标题安全规范（系统强制，不能关闭）：\n'+shortDramaSafetySpec().redLines.map(item=>'【'+item.name+'】避免：'+item.avoid.join('、')).join('\n')+'\n触及风险时改为安全、克制且不伤害他人的表达；无法安全改写时拒绝生成。'
  :'';
 system+=safetyPrompt;user+=safetyPrompt;
 const config=providers.config?.()||{};
 const route=textRoleConfig({...config,textRoles:settings},'copy');
 const promptAudit={compilerVersion,skills:[],stage:stage==='cover'?'cover-title':'publish-metadata'};
 const {promptCompilation,promptExpertReview:initialReview}=compilePromptExpert({
  stage,route:promptAudit.stage,
  model:{name:route?.model||model||config.model||'',protocol:route?.protocol||config.textProtocol||''},
  sourceSnapshot:{sourceKind:promptAudit.stage,sourceHash:hash(source.content)},
  promptCompilerVersion:compilerVersion,
  prompt:{system:system.slice(0,7000),user:user.slice(0,11000)}
 });
 let promptExpertReview=initialReview;
 try{
  const result=await providers.text(system,user,ctx,{
   schema,model,promptAudit,...(settings?.enabled?copyOptions(settings):{})
  });
  if(result.modelExecution?.phase==='returned'&&typeof result.text==='string'&&result.text.trim()){
   const execution=result.modelExecution;
   const receipt={
    model:execution.returnedModel||execution.requestedModel||execution.model,protocol:execution.protocol,
    requestId:execution.requestId||'',requestHash:execution.requestHash||'',
    promptHash:execution.promptSource?.promptHash||'',outputTextHash:hash(result.text)
   };
   if(hasCallReceipt(receipt)){
    promptExpertReview=reviewPromptExpert(initialReview,{modelExecuted:true,outputTextHash:receipt.outputTextHash,manualReview:false});
    promptExpertReview.executionReceipt=receipt;
   }
   ctx.checkpoint?.({promptExpertReview});
  }
  assertCurrent?.();
  const audited=await reviewCopy(providers,{
   result,source,ctx,settings,schema,editableFields:['title','description'],
   promptAudit:{...promptAudit,stage:promptAudit.stage+'-review'}
  });
  const review=audited.copyReview;
  if(review?.status==='reviewed'){
   const receipt={
    status:review.status,model:review.model,protocol:review.protocol,requestId:review.requestId,
    requestHash:review.requestHash,promptHash:review.promptHash,outputTextHash:hash(audited.text),
    ...(hasDigest(review.responseTextHash)?{responseTextHash:review.responseTextHash}:{})
   };
   const reviewVerified=hasCallReceipt(receipt);
   promptExpertReview=reviewPromptExpert(promptExpertReview,{
    modelExecuted:!!promptExpertReview.executionReceipt&&reviewVerified,
    outputTextHash:receipt.outputTextHash,manualReview:false
   });
   if(reviewVerified)promptExpertReview.reviewReceipt=receipt;
   ctx.checkpoint?.({promptExpertReview});
  }
  return {...audited,promptCompilation,promptExpertReview};
 }catch(error){
  error.evidence={...error.evidence,promptCompilation,promptExpertReview};
  throw error;
 }
}

async function generateCoverTitle(providers,draft,data,ctx){
 const {textInput}=await import('./text-input.mjs'),input=textInput(draft,'title',data),content=input.fields.text;
 if(!content?.trim())throw Error('请先填写文案再生成标题');
 const titleLimit=input.template.titleLimit||100,descriptionLimit=input.template.descriptionLimit||500;
 const absentNumerals=[...'0123456789零一二三四五六七八九十百千万'].filter(char=>!content.includes(char));
 const pattern=limit=>'^[^'+absentNumerals.join('')+'\\r\\n]{0,'+limit+'}$';
 const schema={type:'object',additionalProperties:false,properties:{title:{type:'string',minLength:1,maxLength:titleLimit,pattern:pattern(titleLimit)},description:{type:'string',maxLength:descriptionLimit,pattern:pattern(descriptionLimit)}},required:['title','description']};
 const settings=input.generation.textRoles;
 const result=await generatePublicationCopy(providers,ctx,{
  stage:'cover',source:{content,titleLimit,descriptionLimit},schema,settings,model:input.generation.model,
  system:input.template.content.replaceAll('{content}',content),
  user:'只根据以下正文生成标题和描述。概括原文主题与具体动作，使用原文已有的事物和措辞，不增加原文未列出的步骤数量、经历、事实或效果保证。以JSON返回title和description，不要前言或代码块；标题最多'+titleLimit+'字，描述最多'+descriptionLimit+'字。\n正文：\n'+content,
  safetyMode:Boolean(draft?.story)
 });
 if(draft?.story)assertShortDramaSafety(result.text,{stage:'cover',mode:'story'});
 const invalid=message=>{const error=Error(message);error.evidence={rawText:result.text,request:result.request,input,promptCompilation:result.promptCompilation,promptExpertReview:result.promptExpertReview};throw error;};
 let value;try{value=JSON.parse(result.text.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,''));}catch{invalid('标题模型未返回有效JSON，原标题保留');}
 if(typeof value.title!=='string'||!value.title.trim()||value.title.trim().length>titleLimit||/[\r\n]/.test(value.title)||typeof value.description!=='string'||value.description.length>descriptionLimit)invalid('标题或描述不符合模板长度与格式，原标题保留');
 const numbers=(value.title+'\n'+value.description).match(/\d+(?:\.\d+)?|[零一二三四五六七八九十百千万]+(?=步|招|个方法|天|年|倍|元|%)/g)||[];
 const issues=[...new Set(numbers.filter(number=>!content.includes(number)))].map(number=>'标题或描述新增正文没有的数字：'+number);
 return {...result,rawText:result.text,text:value.title.trim(),description:value.description,input,quality:{status:issues.length?'rejected':'needs-review',accepted:false,issues,scope:'数字和格式检查不等同于标题事实与吸引力验收'}};
}
function parsePublicationMetadata(result){
 const invalid=message=>Object.assign(Error(message),{evidence:{
  rawText:result.text,promptCompilation:result.promptCompilation,
  promptExpertReview:result.promptExpertReview,copyReview:result.copyReview
 }});
 let value;
 try{value=JSON.parse(result.text);}catch{throw invalid('发布信息模型返回无效JSON，请重试或手动填写');}
 if(typeof value?.title!=='string'||!value.title.trim()||typeof value.description!=='string'||!value.description.trim()||
    !Array.isArray(value.tags)||value.tags.some(tag=>typeof tag!=='string'||!tag.trim())){
  throw invalid('发布信息模型返回格式不完整');
 }
 return value;
}

module.exports={generateCoverTitle,generatePublicationCopy,parsePublicationMetadata};
