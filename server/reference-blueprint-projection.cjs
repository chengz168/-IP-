const types=['spoken','music-visual','mixed','uncertain','visual'];
const basis=['transcript','visual','none'];
const methodRules=[
 [/提问|问题|疑问/u,'用问题引入'],[/对比|比较/u,'用对比组织表达'],
 [/整体|全景|全貌/u,'先展示整体'],[/特写|局部|细节/u,'再展示局部细节'],
 [/步骤|分步|操作/u,'按步骤推进'],[/状态|前后|变化/u,'呈现可见状态变化'],
 [/总结|收束|结尾|承接/u,'结尾承接正文']
];
const methodNames=methodRules.map(([,label])=>label);
const guide={
 keep:['开场与结尾的组织方式','有依据的段落顺序与信息节奏'],
 replace:['使用当前创作的人物、场景、商品和证据','根据当前素材重新设计动作、字幕与声音']
};
const number=(value,max)=>typeof value==='number'&&Number.isFinite(value)&&value>=0&&value<=max?value:null;
const count=(value,max)=>Number.isSafeInteger(value)&&value>=0&&value<=max?value:0;
const rows=value=>Array.isArray(value)?value:[];
const record=value=>value&&typeof value==='object'&&!Array.isArray(value)?value:{};
const choice=(value,allowed,fallback)=>allowed.includes(value)?value:fallback;
const tags=value=>methodRules.filter(([pattern])=>pattern.test(String(value||''))).map(([,label])=>label);

// 报告、创作稿和制作计划共用固定字段投影，原始描述及候选技巧留在报告中。
function normalizeBlueprint(value,sourceSha256){
 if(!value||typeof value!=='object'||Array.isArray(value)||value.version!==1)throw Error('参考视频蓝图版本或格式无效');
 const source=String(sourceSha256||'').toLowerCase(),stored=String(value.sourceSha256||'').toLowerCase();
 if(!/^[a-f0-9]{64}$/.test(source)||stored!==source)throw Error('参考视频蓝图来源哈希无效');
 const [media,rhythm,audio,visualStyle,cta,shots,structure]=['media','rhythm','audio','visualStyle','cta','shots','structure'].map(key=>record(value[key]));
 const timed=rhythm.timingBasis==='validated-evidence';
 return {
  version:1,sourceSha256:source,contentType:choice(value.contentType,types,'uncertain'),
  media:{durationSec:number(media.durationSec,86400),width:count(media.width,32768)||null,height:count(media.height,32768)||null,fps:number(media.fps,1000),aspectRatio:number(media.aspectRatio,100),hasVideo:typeof media.hasVideo==='boolean'?media.hasVideo:null,hasAudio:typeof media.hasAudio==='boolean'?media.hasAudio:null,verified:media.verified===true},
  rhythm:{beatCount:count(rhythm.beatCount,100),averageBeatDuration:timed?number(rhythm.averageBeatDuration,86400):null,beatDensity:timed?number(rhythm.beatDensity,1000):null,timingBasis:timed?'validated-evidence':'unavailable'},
  shots:{sampleCount:count(shots.sampleCount,100),estimatedCutCount:shots.status==='estimated-cuts'?count(shots.estimatedCutCount,1000):null,status:choice(shots.status,['sampling','estimated-cuts'],'unavailable')},
  audio:{hasAudio:typeof audio.hasAudio==='boolean'?audio.hasAudio:null,timingAvailable:audio.timingAvailable===true,segmentCount:count(audio.segmentCount,100000)},
  visualStyle:{status:choice(visualStyle.status,['sampled'],'unavailable'),sampleCount:count(visualStyle.sampleCount,100)},
  captions:{status:'unconfirmed'},
  cta:{detected:cta.detected===true&&cta.basis==='transcript',basis:cta.detected===true&&cta.basis==='transcript'?'transcript':'none'},
  structure:{beats:rows(structure.beats).slice(0,20).map(row=>{
   const observedBasis=choice(row?.basis,basis,'none');
   return {basis:observedBasis,methods:observedBasis==='none'?[]:methodNames.filter(method=>rows(row?.methods).includes(method))};
  })},
  generationGuide:structuredClone(guide),learning:{status:'candidate',qualityAccepted:false}
 };
}

function projectBlueprint(report,portable){
 const {blueprint,source}=report;
 if(!blueprint||!source?.sha256||blueprint.version!==1)return undefined;
 const sha256=String(source.sha256).toLowerCase();
 if(!/^[a-f0-9]{64}$/.test(sha256)||blueprint.evidence?.sourceSha256&&String(blueprint.evidence.sourceSha256).toLowerCase()!==sha256)throw Error('参考视频蓝图与报告来源不一致');
 const shots=rows(blueprint.shots);
 const sampleCount=shots.filter(shot=>shot?.boundary==='sample-observation').length;
 const signals=blueprint.mediaSignals;
 const scanned=signals?.status==='measured'&&signals.pictureScanned===true&&signals.fullDuration===true&&signals.truncated===false;
 return normalizeBlueprint({
  version:blueprint.version,sourceSha256:sha256,contentType:portable.contentType,
  media:blueprint.media||{},rhythm:blueprint.rhythm||{},audio:blueprint.audio||{},
  visualStyle:blueprint.visualStyle||{},cta:blueprint.cta||{},
  shots:{sampleCount,estimatedCutCount:scanned?rows(signals.cuts).length:null,status:scanned?'estimated-cuts':sampleCount?'sampling':'unavailable'},
  structure:{beats:[portable.hook,...portable.sections,portable.ending].filter(row=>row.basis!=='none')}
 },sha256);
}

function storyBlueprint(plan){
 const reference=plan?.reference,blueprint=reference?.blueprint;
 if(!blueprint||!reference.evidenceSha256)return undefined;
 return {...blueprint,evidenceSha256:reference.evidenceSha256};
}

function storyBlueprintInput(story){
 const blueprint=story.sourceMode==='upstream'?story.referenceBlueprint:undefined;
 return blueprint?{referenceBlueprint:blueprint}:{};
}

module.exports={normalizeBlueprint,projectBlueprint,storyBlueprint,storyBlueprintInput,tags};
