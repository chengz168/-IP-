// 七步工作台的前进门槛集中在这里，避免页签和底部“下一步”各自维护一套规则。
function hasText(value){return typeof value==='string'&&value.trim().length>0;}
function hasAudio(draft,state){
 const id=draft?.video?.audioId||draft?.voice?.audioId;
 return Boolean(id&&state?.assets?.some(asset=>asset.id===id&&asset.type==='audio'&&asset.size>0));
}
function hasVideo(draft,state){
 const id=draft?.edit?.sourceId||draft?.video?.assetId;
 return Boolean(id&&state?.assets?.some(asset=>asset.id===id&&asset.type==='video'&&asset.size>0));
}

// 返回当前步骤继续向前时最先需要处理的一项；空字符串表示可以继续。
export function stepAdvanceBlocker(step,draft,state){
 if(!draft)return '当前任务尚未加载，请稍后再试。';
 const hasSource=hasText(draft.sourceText)||hasText(draft.sourceUrl)||hasText(draft.product?.url)||hasText(draft.product?.finalText);
 if(step===0&&!hasSource){
  return '请先填写或提取原文案，再进入改写文案。';
 }
 if(step===1&&(!draft.confirmed||!hasText(draft.finalText))){
  return '请先确认最终文案，再进入声音生成。';
 }
 // 分镜和商品路线允许无旁白进入第四步，旁白在各自的分镜/合成设置中决定。
 if(step===2&&!['story','product'].includes(draft.video?.mode)&&!hasAudio(draft,state)){
  return '请先生成或选择有效的驱动音频，再进入视频生成。';
 }
 if(step===3&&!['story','product'].includes(draft.video?.mode)&&!hasVideo(draft,state)){
  return '请先生成或选择视频，再进入网感剪辑。';
 }
 return '';
}

// 只检查真正跨过的步骤；返回上一步或回看已完成步骤不受影响。
export function forwardStepBlocker({current,target,draft,state}={}){
 if(!Number.isInteger(current)||!Number.isInteger(target)||target<=current)return '';
 for(let step=current;step<target;step++){
  const reason=stepAdvanceBlocker(step,draft,state);
  if(reason)return reason;
 }
 return '';
}
