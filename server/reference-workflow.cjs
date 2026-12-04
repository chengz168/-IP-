const {shareLink}=require('./share-link.mjs');
const {factBasis,hasFactBasis}=require('./reference-script-quality.cjs');
const {productionReference}=require('./reference-production.cjs');

function stage(key,name){
 return {key,name,action:'generate',status:'pending',reason:'',runId:'',assetId:'',error:''};
}

function prepareReferenceWorkflow(service,draft,request){
 const sourceUrl=draft.sourceUrl;
 const url=shareLink(sourceUrl);
 if(!['product','general'].includes(request.kind))throw Error('请选择通用创作或商品宣传');
 const brief=typeof request.brief==='string'?request.brief.trim():'';
 if(brief.length>10000||request.kind==='general'&&!brief)throw Error('请输入创作要求，最多10000字');
 assertReferenceAvailable(service,draft,url);
 const stages=[stage('referenceAnalysis','解析对标视频')];
 if(request.kind==='product')stages.push(stage('referenceProduct','核对商品图与资料'));
 stages.push(stage('referenceScript',request.kind==='product'?'生成商品脚本':'生成对标创作稿'));
 return {stages,reference:{kind:request.kind,brief,sourceUrl,analysisRunId:'',scriptRunId:''}};
}

function assertReferenceAvailable(service,draft,url){
 if(service.references.drafts.has(draft.id))throw Error('当前参考操作尚未结束，请稍候');
 const batch=service.batchExtraction;
 if(batch.batches().some(item=>item.draftId===draft.id&&['queued','running','stopping','unknown'].includes(item.status)))throw Error('该任务的批量提取仍在处理或待确认');
 batch.assertSourcesAvailable([url]);
}

function assertResumeReference(service,job,draft){
 if(draft.sourceUrl!==job.reference.sourceUrl)throw Error('对标链接已变化，请从当前链接启动新的流程');
 assertReferenceAvailable(service,draft,shareLink(draft.sourceUrl));
 if(job.reference.kind==='product'&&job.stages.find(stage=>stage.key==='referenceProduct')?.status==='succeeded')assertProductInput(service,job,draft);
 if(job.status==='awaiting_reference_facts'){
  const {references}=service,report=references.report(draft.id,job.reference.analysisRunId,'reference-analysis');
  if(!hasFactBasis(factBasis(report.output,references.visualFactsReview(report))))throw Error('请先在视频拆解中保存可核对的画面事实');
 }
}

function assertProductInput(service,job,draft){
 const report=service.references.report(draft.id,job.reference.analysisRunId,'reference-analysis');
 const selection={kind:'product',sourceRunId:report.id,sourceSha256:report.output.source.sha256,sourceUrl:job.reference.sourceUrl};
 productionReference({...draft,referenceSelection:selection},service.store.data,{verifyFile:true,strict:true});
 const product=draft.product||{};
 const images=(product.assetIds||[]).map(id=>{
  try{return service.store.asset(id);}catch{return null;}
 });
 if(!images.some(asset=>asset?.type==='image'&&product.imageRoles?.[asset.id]!=='icon')
 ||images.some(asset=>asset?.type!=='image'||asset?.origin==='frame')){
  throw Error('请先上传并选用要宣传的商品图片，图标和原片截帧不能替代商品图');
 }
 if(!product.title?.trim())throw Error('请填写要宣传的商品名称并核对资料');
}

// 原任务的成功回执可以恢复选用，失败或未确认的回执不能当成成品。
const successful=(service,job,stage)=>service.store.data.runs.find(run=>
 run.draftId===job.draftId&&run.parameters?.workflowJobId===job.id&&run.parameters.stage===stage.key
 &&run.status==='succeeded'&&run.output&&!run.output.stale);

function referenceHandoffCurrent(job,draft){
 const input=job?.reference;
 const selection=draft.referenceSelection;
 return !!input?.scriptRunId&&draft.sourceUrl===input.sourceUrl&&selection?.sourceRunId===input.analysisRunId
  &&(input.kind==='product'?selection.kind==='product'&&draft.product?.scriptRunId===input.scriptRunId:selection.kind==='created'&&selection.runId===input.scriptRunId);
}

async function runReferenceStage(service,job,stage,workflow){
 const id=job.draftId,{references,products}=service,input=job.reference;
 const current=()=>service.store.draft(id);
 if(current().sourceUrl!==input.sourceUrl)throw Error('对标链接已变化，请从当前链接启动新的流程');
 if(stage.key==='referenceAnalysis'){
  const saved=successful(service,job,stage);
  const output=saved?.output||await service.analyzeReference({id,includeVisual:true},workflow);
  workflow.assertCurrent();
  const runId=saved?.id||output.runId;
  if(!runId||output.stale)throw Error('对标视频解析未取得当前来源的有效报告');
  input.analysisRunId=runId;
  stage.runId=runId;
  if(output.visual?.status!=='succeeded')stage.reason=output.visual?.limitation||'未获得有效画面观察，报告仅使用实际已取得的依据。';
  return null;
 }
 if(stage.key==='referenceProduct'){
  // 此时仅打开资料表，用户确认替换前不撤销现有商品或成片引用。
  workflow.commit(draft=>{draft.tab='product';draft.step=0;draft.mode=workflow.mode;});
  return {status:'awaiting_product_input',message:'请上传并选用自己的商品图，核对商品名称与详情后，点击“确认商品资料，生成脚本”。'};
 }
 let runId;
 if(input.kind==='product'){
  const draft=current();
  assertProductInput(service,job,draft);
  let productWorkflow=workflow;
  if(draft.referenceSelection?.sourceRunId!==input.analysisRunId||draft.referenceSelection?.kind!=='product'){
   const report=references.report(id,input.analysisRunId,'reference-analysis').output;
   if(!await references.current(id,report))throw Error('来源或文案输入已经变化，请重新解析');
   workflow.assertCurrent();
   const selection={
    runId:input.analysisRunId,sourceRunId:input.analysisRunId,kind:'product',
    sourceUrl:input.sourceUrl,sourceSha256:report.source.sha256,selectedAt:new Date().toISOString(),
   };
   // 在内存中准备本次商品输入，等新稿校验通过后才一起保存参考、脚本与分镜。
   productWorkflow={...workflow,productDraft:draft=>{
    const next=structuredClone(draft);
    next.referenceSelection=selection;
    next.video.routing={...next.video.routing,policy:'auto'};
    delete next.video.productionPlan;
    next.product={...next.product,selectedIndices:[],scriptRunId:'',shots:[],narration:true,renderMode:'introduction'};
    return next;
   }};
  }
  const prepared=productWorkflow.productDraft?.(current())||current();
  const candidate=successful(service,job,stage);
  const saved=candidate&&products.scriptCurrent(prepared,candidate.output)?candidate:null;
  const output=saved?.output||await products.create({id},productWorkflow);
  workflow.assertCurrent();
  runId=saved?.id||output.runId;
  if(!runId||output.stale)throw Error('商品脚本已失效，请核对商品资料与图片');
  if(productWorkflow.productDraft||current().product.scriptRunId!==runId)await products.useScript({id,runId,shots:output.shots},productWorkflow);
 }else{
  const report=references.report(id,input.analysisRunId,'reference-analysis');
  if(!hasFactBasis(factBasis(report.output,references.visualFactsReview(report)))){
   return {status:'awaiting_reference_facts',message:'请在拆解报告中核对并保存画面实体，再继续生成脚本。'};
  }
  const candidate=successful(service,job,stage);
  const draft=current();
  const alreadySelected=candidate&&draft.referenceSelection?.runId===candidate.id;
  if(alreadySelected){
   // 选用会改写草稿签名，恢复时直接核对已选稿对应的原片及事实依据。
   productionReference(draft,service.store.data,{verifyFile:true,strict:true});
   if(!references.scriptBasisCurrent(id,report,candidate.output))throw Error('创作预设或已核对事实已变化，请重新创作');
  }
  const saved=candidate&&(alreadySelected||await references.scriptCurrent(id,report,candidate.output))?candidate:null;
  const output=saved?.output||await references.create({id,runId:report.id,brief:input.brief},workflow);
  workflow.assertCurrent();
  runId=saved?.id||output.runId||successful(service,job,stage)?.id;
  if(!runId||output.stale)throw Error('参考创作稿已失效，请核对当前输入');
  if(current().referenceSelection?.runId!==runId)await references.use({id,runId,kind:'created'},workflow);
 }
 input.scriptRunId=runId;
 stage.runId=runId;
 return {status:'awaiting_copy_review',message:'创作稿已填入第二步，请核对并确认文案，自动流程将继续。'};
}

module.exports={prepareReferenceWorkflow,assertResumeReference,runReferenceStage,referenceHandoffCurrent};
