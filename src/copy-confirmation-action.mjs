import {copyCandidate,confirmationInput,confirmationMatches} from '../server/copy-confirmation.mjs';

const pending=new WeakSet();
const core=draft=>JSON.stringify({...draft,updatedAt:undefined});

// 服务端完成原子保存后才应用确认结果；中途改字、换任务或保存失败均不启动后续流程。
export async function confirmCopyAction({draft,save,act,call,notify,startWorkflow,keepCurrentStep=false}){
 if(pending.has(draft))return false;
 pending.add(draft);
 try{
  const id=draft.value.id,original=confirmationInput(draft.value),mode=draft.value.mode;
  if(!copyCandidate(draft.value).trim()){notify('请先输入文案');return false;}
  try{await save();}catch(error){notify('保存文案失败：'+error.message,'error');return false;}
  const current=confirmationInput(draft.value);
  // 保存可能撤销旧确认；正文、目标稿与任务必须仍是点击时的版本。
  if(current.id!==id||['sourceText','rewrite','finalText'].some(key=>current[key]!==original[key])){
   notify('确认期间文案或任务已变化，请核对当前内容后重新确认');return false;
  }
  const snapshot=core(draft.value),input=confirmationInput(draft.value),initialStep=draft.value.step||0;
  const result=await act('确认文案',async()=>{try{return await call('confirmCopy',{id,input});}catch(error){throw Error(String(error.message).replace(/^Error invoking remote method '[^']+': (?:Error: )?/u,''));}});
  if(!result)return false;
  if(draft.value.id===id&&core(draft.value)===snapshot)draft.value=result;
  if(result.id!==id||!confirmationMatches(confirmationInput(result),draft.value)||!draft.value.confirmed||draft.value.mode!==mode){
   notify('文案确认已保存，但当前编辑或任务已变化，未启动后续处理，请重新核对');return false;
  }
  if(keepCurrentStep&&!['auto','background'].includes(mode)){
   // 手动下一步由界面顺序导航；自动和后台继续经过制作守卫后启动原工作流。
   draft.value.step=initialStep;
   try{await save();}catch(error){notify('文案已确认，步骤保存失败：'+error.message,'error');return false;}
   if(draft.value.id!==id)return false;
   notify('已确认为最终文案','success');
  }
  else if(['auto','background'].includes(mode)&&result.video?.routing?.policy==='auto'){
   await startWorkflow(mode,id);
  }
  else if(['story','product'].includes(result.video?.mode)&&!result.video.assetId&&!result.edit?.sourceId){
   // 手动选定制作路线时，打开工作台让用户准备镜头。
   draft.value.step=3;
   try{await save();}catch(error){notify('文案已确认，制作步骤保存失败：'+error.message,'error');return false;}
   if(draft.value.id!==id)return false;
   notify(result.video.mode==='story'?'文案已确认，已进入分镜创作。请拆分镜头、确认资产并生成镜头视频。':'文案已确认，已进入商品宣传。请核对镜头并生成产品视频。','success');
  }
  else if(['auto','background'].includes(mode))await startWorkflow(mode,id);
  else notify('已确认为最终文案','success');
  return true;
 }finally{pending.delete(draft);}
}
