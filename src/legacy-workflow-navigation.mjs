// 旧工作流的入口只负责路由，非口播与商品流程必须通过当前集交接校验。
const STORY_MODES=new Set(['story','product']);

export function legacyEditingIntent(draft,step){
 const mode=draft?.video?.mode;
 if(step!==4||!STORY_MODES.has(mode))return {action:'direct',targetStep:step};
 const story=draft?.story||{},episodes=Array.isArray(story.episodes)?story.episodes:[];
 const episode=episodes.find(item=>item?.id&&item.id===story.activeEpisodeId)||episodes[0];
 if(!episode?.id)return {action:'review',targetStep:3,reason:'请先完成当前集分镜并合成当前集，再进入网感剪辑。'};
 if(!episode.resultId)return {action:'review',targetStep:3,reason:'请先完成当前集所有镜头并合成当前集，再进入网感剪辑。'};
 if(!episode.resultInputHash)return {action:'review',targetStep:3,reason:'当前集合成输入未核验，请回到分镜重新检查并合成当前集。'};
 return {action:'handoff',targetStep:4,episodeId:episode.id};
}

// 交接由正式 IPC 的 useStoryEpisode 完成，失败时回到分镜页保留原编辑状态。
export async function openLegacyWorkflowStep({step,draft,act,call,navigate,notify}){
 const intent=legacyEditingIntent(draft.value,step);
 if(intent.action==='review'){
  draft.value.step=intent.targetStep;
  notify?.(intent.reason);
  return !!await navigate('new');
 }
 if(intent.action==='handoff'){
  const id=draft.value.id;
  let result;
  try{result=await act('将当前集交接后续剪辑',()=>call('useStoryEpisode',{id,episodeId:intent.episodeId}));}
  catch(error){notify?.(error.message,'error');}
  if(result&&draft.value?.id===id)return !!await navigate('new');
  if(draft.value?.id!==id)return false;
  draft.value.step=intent.targetStep-1;
  return !!await navigate('new');
 }
 draft.value.step=intent.targetStep;
 return !!await navigate('new');
}
