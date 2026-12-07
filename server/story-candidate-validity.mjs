// 候选重选遵循生成时的完整预设；已确认图片作参考时沿用现有输入契约。
// 此函数只判断已有凭据，不改历史状态、不补写版本，也不代替媒体与文件校验。
function presetIdentity(value){
 if(!value||typeof value!=='object')return value;
 return {
  id:value.id||'',
  mode:value.mode||'',
  stage:value.stage||'',
  sourceKind:value.sourceKind||'',
  instruction:value.instruction||'',
  enabled:value.enabled!==false,
  contentProfile:value.contentProfile||null,
  productionPlan:value.productionPlan||null
 };
}
export function storyCandidateIssue(candidate,{inputHash,preset,purpose='selection',requireReady=false}={}){
 if(!candidate)return 'missing';
 if(candidate.status==='stale'||requireReady&&candidate.status!=='ready')return 'stale';
 if(inputHash!==undefined&&candidate.inputHash!==inputHash)return 'input';
 if(purpose!=='reference'&&candidate.creativePreset&&preset&&JSON.stringify(candidate.creativePreset)!==JSON.stringify(preset)){
  // 随机技能只改变方法快照；保留题材、阶段、来源和用户选择的一致性校验。
  const randomSnapshot=candidate.creativePreset.skillSelection==='random'||preset.skillSelection==='random';
  if(!randomSnapshot||JSON.stringify(presetIdentity(candidate.creativePreset))!==JSON.stringify(presetIdentity(preset)))return 'preset';
 }
 return '';
}
