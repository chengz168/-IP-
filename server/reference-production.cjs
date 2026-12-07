const fs=require('node:fs'),crypto=require('node:crypto');
const {productionInput,currentPlan}=require('./video-production-plan.cjs');
const {portableStructure}=require('./reference-script-quality.cjs');
const {projectBlueprint}=require('./reference-blueprint-projection.cjs');
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');

// 只从同一草稿的成功报告取制作依据，客户端画像不能代替来源凭据。
function productionReference(draft,data,{verifyFile=true,strict=false}={}){
 const selection=draft.referenceSelection;if(!selection)return null;
 const reject=()=>{if(strict)throw Error('参考视频关联已失效，请返回视频拆解核对或解除参考后再识别制作方式');return null;};
 const run=data.runs?.find(r=>r.id===selection.sourceRunId&&r.draftId===draft.id&&r.type==='reference-analysis'&&r.status==='succeeded');
 const output=run?.output,source=output?.source;
 const asset=data.assets?.find(a=>a.id===source?.assetId);
 // 新报告必须带已核验媒体规格；旧版真实视频报告缺少这些字段时，以资产类型 video 兼容读取。
 const legacyVideo=!source?.media&&(
  source?.basis==='video' ||
  (!source?.basis&&(
   asset?.type==='video' ||
   /\.mp4$/i.test(String(asset?.path||''))
  ))
 );
 // 只有明确标记为旧版真实视频报告时才兼容缺少 basis/media 的历史记录。
 // 新报告必须同时声明视频来源和经过媒体规格核验，避免文字桥接或不完整回执进入生产链。
 const mediaInvalid=!legacyVideo&&(
  !source?.media||
  source.media?.verified!==true||
  output?.blueprint&&output.blueprint.media?.verified!==true
 );
 if(!output||output.stale||(!legacyVideo&&source?.basis!=='video')||source?.hasVideo===false||mediaInvalid||!asset||!source?.sha256||selection.sourceSha256!==source.sha256||(selection.sourceUrl??run.snapshot?.sourceUrl)!==draft.sourceUrl)return reject();
 if(!asset.path||!fs.existsSync(asset.path))return reject();
 if(verifyFile){try{if(hash(fs.readFileSync(asset.path))!==source.sha256)return reject();}catch{return reject();}}
 const analysis=output.analysis||{},visual=output.visual?.status==='succeeded'?output.visual.observations||[]:[];
 try{
  const structure=portableStructure(analysis);
  const blueprint=projectBlueprint(output,structure);
  const methods=[...new Set([structure.hook,...structure.sections,structure.ending].flatMap(row=>row.methods))];
  // 原始报告留作审计，执行载荷只传固定方法标签；指纹保留报告修订后的失效保护。
  const evidenceSha256=hash(JSON.stringify({analysis,visual,blueprint:output.blueprint}));
  return productionInput(draft,{reference:{sourceRunId:run.id,sourceSha256:source.sha256,evidenceSha256,contentType:analysis.contentType||'uncertain',
   summary:'参考仅提供内容组织方法；未核对观察不作为当前任务的实体、参数或性能事实。',
   reusableStructure:methods,
   sections:structure.sections.map((row,index)=>({label:row.stage,purpose:row.methods.join('；')||'按已确认正文组织本段内容',basis:row.basis,visualSamples:analysis.sections[index].visualSamples||[]})),
   visualObservations:visual.map((_,sample)=>({sample,description:'采样编号仅用于定位原报告，未核对观察不作为当前任务事实。'})),
   ...(blueprint?{blueprint}:{})
  }}).reference;
 }catch{return reject();}
}
function trustedPlan(draft,data,options={}){
 const plan=currentPlan(draft);if(!plan)return null;
 const reference=productionReference(draft,data,options);
 if(draft.referenceSelection&&!reference||JSON.stringify(reference)!==JSON.stringify(plan.reference||null))return null;
 return plan;
}
module.exports={productionReference,trustedPlan};
