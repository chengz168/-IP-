// 拆分任务的输入快照已经保留当时的分集、镜头和素材关联。
export function storySplitHistory(runs,draftId,{productMode=false}={}){
  const history=[];
  for(const run of runs||[]){
    if(run.draftId!==draftId||run.status!=='succeeded'||run.output?.stale)continue;
    if(!['story-split-episodes','story-split-shots'].includes(run.type))continue;
    const before=run.snapshot?.story,after=run.output?.story;
    if(!Array.isArray(before?.episodes)||!Array.isArray(after?.episodes)||!!before.productIntroduction!==productMode)continue;
    const episodeId=run.parameters?.input?.episodeId;
    const currentEpisodes=new Map(after.episodes.map(episode=>[episode.id,episode]));
    const episodes=before.episodes.flatMap((episode,index)=>{
      const current=currentEpisodes.get(episode.id);
      if(run.type==='story-split-episodes'){
        return current?[]:[{...episode,number:index+1}];
      }
      if(episode.id!==episodeId||!current)return [];
      const currentShots=new Set((current.shots||[]).map(shot=>shot.id));
      if(!episode.shots?.some(shot=>!currentShots.has(shot.id)))return [];
      return [{...episode,number:index+1}];
    });
    if(!episodes.length)continue;
    history.push({
      id:run.id,
      label:run.type==='story-split-episodes'?'重新拆集':`第 ${episodes[0].number} 集重新拆镜`,
      at:run.endedAt||run.createdAt,
      episodes,
    });
  }
  return history;
}
