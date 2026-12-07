<script setup>
import {computed,inject,ref,watch} from 'vue';
import I from './Icon.vue';
import Modal from './Modal.vue';
import AssetPicker from './AssetPicker.vue';
import WordLimit from './WordLimit.vue';
import BrainTranscriptReview from './BrainTranscriptReview.vue';
import BrainGenerationProgress from './BrainGenerationProgress.vue';
import {brainGenerationProgress} from '../brain-generation-progress.mjs';
import {call,pickFiles} from '../api';
import {profileShareLink,brainCollectionUnavailable} from '../../server/share-link.mjs';
const {state,draft:d,busy,act,notify,refresh,save,navigate}=inject('studio');
const externalCollection=computed(()=>!!String(state.value.settings?.provider?.brainUrl||'').trim());
const localCollection=computed(()=>state.value.brainCollection?.local===true);
const collectionConfigured=computed(()=>externalCollection.value||localCollection.value);
const fullCollectionAvailable=computed(()=>localCollection.value&&!externalCollection.value);
const sampleLimit=computed(()=>state.value.brainCollection?.sampleLimits?.[d.value.brain.mode]||(d.value.brain.mode==='deep'?6:3));
const profileLink=computed(()=>{if(!d.value.brain.url.trim())return {url:'',error:''};try{return {url:profileShareLink(d.value.brain.url),error:''};}catch(e){return {url:'',error:e.message};}});
function normalizedProfile(value){try{return value?profileShareLink(value):'';}catch{return '';}}
const collectionRun=computed(()=>{const current=profileLink.value.url;if(!current)return;return state.value.runs?.find(run=>{
 if(run.type!=='brain-study'||run.draftId!==d.value.id)return false;
 const collection=run.output?.evidence?.profileCollection||run.failureOutput?.profileCollection||run.checkpoint?.profileCollection,snapshot=run.snapshot?.brain||{};
 if(!collection&&!(run.status==='running'&&!snapshot.sampleText?.trim()&&!snapshot.sampleAssetId&&snapshot.url))return false;
 return [snapshot.url,collection?.profile?.url].some(url=>normalizedProfile(url)===current)&&(collection?.basis||run.parameters?.profileSource||snapshot.profileSource||'audio')===(d.value.brain.profileSource||'audio')&&(collection?.scope||run.parameters?.profileScope||snapshot.profileScope||'sample')===(d.value.brain.profileScope||'sample');
});});
const collectionProgress=computed(()=>{const run=collectionRun.value;return run?.output?.evidence?.profileCollection||run?.failureOutput?.profileCollection||run?.checkpoint?.profileCollection;});
const collectionPhase=computed(()=>({discovering:'读取账号作品列表',extracting:'提取作品文案',analyzing:'分批分析文案',complete:'本次处理结束'}[collectionProgress.value?.phase||collectionRun.value?.checkpoint?.phase]||''));
const collectionLocked=computed(()=>!!busy.value||['running','unknown'].includes(collectionRun.value?.status));
const canContinueCollection=computed(()=>{const run=collectionRun.value,collection=collectionProgress.value;return !!run&&!!collection&&(['failed','cancelled','interrupted'].includes(run.status)||(run.status==='succeeded'&&collection.scope==='all'&&!collectionFinished(collection)));});
const collectionStage=computed(()=>{const run=collectionRun.value;if(!run)return '';if(run.status==='interrupted')return '上次运行因程序退出中断，可继续采集';if(run.status==='cancelled')return '已停止，可继续采集';if(run.status==='failed')return '本次未完成，可继续采集';if(run.status==='unknown')return '任务状态待确认，请先在执行记录中核对';if(run.status==='succeeded')return collectionSummary(collectionProgress.value);return run.logs?.at(-1)?.message||'正在准备账号采集';});
function collectionFinished(collection){return collection?.complete===true&&(collection.scope!=='all'||collection.analysisComplete===true);}
function collectionCount(collection){return collection?.successCount??collection?.samples?.length??0;}
function collectionSummary(collection){if(!collection)return '';if(collection.scope==='all')return collectionFinished(collection)?'已完成本次公开作品解析':'仅完成部分解析';return collection.complete?'已完成本次采样':'仅完成部分采样';}
function discoverySummary(collection){const discovery=collection?.discovery;if(!discovery)return `本次主页可读 ${collection?.profile?.visibleCount||0} 条作品`;const count=discovery.discoveredCount??0,reported=discovery.reportedCount;return `已发现 ${count} 条公开作品${Number.isFinite(reported)?'，主页标示 '+reported+' 条':''}${discovery.pages?'，读取 '+discovery.pages+' 次列表':''}`;}
const sampleKind=ref('text'),sampleAssetId=ref(''),videoPicker=ref(false);
const reviewId=ref('');
const sampleAsset=computed(()=>state.value.assets.find(asset=>asset.id===sampleAssetId.value));
const sampleDialog=ref(false),sampleName=ref(''),sampleText=ref(''),sampleTarget=ref(''),sampleMode=ref('shallow'),detailId=ref(''),topicId=ref(''),copiesId=ref(''),selected=ref(0),requirement=ref(''),deleting=ref(''),error=ref('');
const find=id=>state.value.brains.find(b=>b.id===id),detail=computed(()=>find(detailId.value)),topic=computed(()=>find(topicId.value)),copies=computed(()=>find(copiesId.value));
const generationPending=ref(null);
const generationProgress=computed(()=>brainGenerationProgress({runs:state.value.runs,draftId:d.value.id,brainId:topicId.value,pending:generationPending.value}));
async function generating(type,brainId,work){
 if(busy.value)return;
 const request={type,brainId,draftId:d.value.id,startedAt:Date.now()};generationPending.value=request;
 try{return await work();}finally{if(generationPending.value===request||generationPending.value?.startedAt===request.startedAt)generationPending.value=null;}
}
const sourceVisible=ref(20),detailProfileSources=computed(()=>detail.value?.sources?.filter(source=>['profile-video','profile-caption'].includes(source.kind))||[]);
const batchVisible=ref(20),batchOpen=ref({}),detailBatches=computed(()=>detail.value?.analysisBatches||[]);
watch(detailId,()=>{sourceVisible.value=20;batchVisible.value=20;batchOpen.value={};});
function batchSources(batch){return [...new Set((batch.segments||[]).map(segment=>segment.sourceIndex).filter(Number.isInteger))].map(index=>index+1).join('、');}
function samples(target){sampleTarget.value=target?.id||'';sampleName.value=target?.name||'';sampleText.value=target?.sampleText||d.value.brain.sampleText||'';sampleMode.value=target?.mode||d.value.brain.mode;sampleAssetId.value=target?(target.sources?.find(source=>source.kind==='local-video')?.assetId||''):(d.value.brain.sampleAssetId||'');sampleKind.value=sampleAssetId.value?'video':'text';error.value='';sampleDialog.value=true;detailId.value='';}
async function importSamples(){try{const assets=await pickFiles('text'),texts=[];for(const a of assets)texts.push(await call('assetText',{id:a.id}));if(texts.length){sampleText.value=[sampleText.value,...texts].filter(Boolean).join('\n\n');await refresh();}}catch(e){error.value=e.message;}}
async function study(local=false,brainId){
 error.value='';if(local){if(!sampleName.value.trim())return error.value='请填写档案名称';if(sampleKind.value==='video'){if(!sampleAsset.value||sampleAsset.value.type!=='video')return error.value='请选择学习视频';d.value.brain.sampleAssetId=sampleAssetId.value;d.value.brain.sampleText='';}else{if(sampleText.value.trim().length<80)return error.value='请提供至少80字的真实样本文案';if(sampleText.value.length>30000)return error.value='样本文案最多30000字';delete d.value.brain.sampleAssetId;d.value.brain.sampleText=sampleText.value;}d.value.brain.mode=sampleMode.value;}
 else {if(!d.value.brain.url.trim())return notify('请粘贴账号主页分享文字或链接，或导入本地学习样本');if(profileLink.value.error)return notify(profileLink.value.error,'error');if(!collectionConfigured.value)return notify(brainCollectionUnavailable,'warning');if(d.value.brain.profileScope==='all'&&!fullCollectionAvailable.value)return notify('全部公开作品解析需要使用本地账号采集，请先在设置中停用外部账号采集接口','warning');delete d.value.brain.sampleAssetId;d.value.brain.sampleText='';}
 const id=d.value.id,result=await act('学习IP风格',()=>call('brainStudy',{id,brainId:brainId||(local?sampleTarget.value:undefined),name:local?sampleName.value:undefined}));
 if(result?.stale)return notify('样本或任务已变化，结果保留在执行记录中，未覆盖当前档案');
 if(result){await refresh(d.value.id===id);sampleDialog.value=false;const c=result.brain?.collection;notify(c?`${collectionSummary(c)}：取得 ${collectionCount(c)} 条${c.basis==='caption'?'发布文案':'口播文案'}${c.failed?.length?'，'+c.failed.length+'条未提取成功':''}，请查看分析中的覆盖范围`:'已生成风格分析，请核对样本依据后使用',c&&!collectionFinished(c)?'warning':'success');}
}
async function select(b){const r=await act('选用IP档案',()=>call('selectBrain',{id:d.value.id,brainId:b.id}));if(r)await refresh(true);}
async function clear(){delete d.value.brain.activeId;delete d.value.brain.analysis;delete d.value.brain.analysisRevision;delete d.value.brain.selection;await save();}
async function topics(b){topicId.value=b.id;copiesId.value='';requirement.value=b.topics?.requirement||'';if(!b.topics)await generateTopics();}
async function generateTopics(){const id=topicId.value,r=await generating('brain-topics',id,()=>act('生成IP选题',()=>call('brainTopics',{id:d.value.id,brainId:id,requirement:requirement.value})));if(r?.stale)notify('档案或输入已变化，本次选题未覆盖当前内容');}
async function generateCopies(index){const b=topic.value,r=await generating('brain-copies',b.id,()=>act('生成3条口播方案',()=>call('brainCopies',{id:d.value.id,brainId:b.id,topicId:b.topics.id,index})));if(r?.stale)return notify('选题或输入已变化，本次文案未覆盖当前内容');if(r){copiesId.value=b.id;topicId.value='';selected.value=0;}}
async function useCopy(){const b=copies.value,r=await act('使用口播文案',()=>call('useBrainCopy',{id:d.value.id,brainId:b.id,candidateId:b.candidates.id,index:selected.value}));if(r){await refresh(true);copiesId.value='';notify('已将所选方案放入第二步原文案，可继续改写或确认使用','success');}}
function backToTopics(){const b=copies.value;copiesId.value='';if(b)topics(b);}
function reopenCopies(){const b=topic.value;if(!b?.candidates||b.candidates.topicId!==b.topics?.id)return;copiesId.value=b.id;topicId.value='';selected.value=0;}
async function remove(){const r=await act('删除学习档案',()=>call('deleteBrain',{brainId:deleting.value}));if(r)deleting.value='';}
// 账号档案重新读取主页，避免把上次保存的文案误当成新的账号采集结果。
function reStudy(b){if(!b.collection)return samples(b);d.value.brain.url=b.url;d.value.brain.profileScope=b.collection.scope||'sample';d.value.brain.profileSource=b.collection.basis||'audio';d.value.brain.mode=b.mode;detailId.value='';return study(false,b.id);}
function continueCollection(){const run=collectionRun.value,collection=collectionProgress.value;if(!run||!collection||!canContinueCollection.value)return;d.value.brain.url=run.snapshot?.brain?.url||collection.profile?.url||d.value.brain.url;d.value.brain.profileScope=collection.scope||'sample';d.value.brain.profileSource=collection.basis||'audio';d.value.brain.mode=run.parameters?.mode||run.snapshot?.brain?.mode||d.value.brain.mode;return study(false,run.output?.brain?.id||run.parameters?.brainId||undefined);}
</script>
<template>
 <div class="two-columns brain-columns brain-studio">
  <article class="card brain-form">
   <div class="brain-fields">
    <div class="brain-form-heading"><h3>添加对标账号</h3><button class="text-button brain-local-entry" :disabled="collectionLocked" @click="samples()">导入本地学习样本</button></div>
    <p class="hint">粘贴账号主页分享文字或链接，采集作品文案后分析选题与写作风格。</p>
    <label>对标账号主页<input v-model="d.brain.url" aria-label="对标账号主页" aria-describedby="brain-link-feedback" :aria-invalid="!!profileLink.error" :disabled="collectionLocked" maxlength="10000" placeholder="粘贴账号主页分享文字或链接"/></label>
    <p id="brain-link-feedback" class="brain-link-feedback" :class="{'brain-error':!!profileLink.error}" aria-live="polite">{{profileLink.error||(profileLink.url?'已识别链接：'+profileLink.url:'支持整段抖音分享文字；仅有抖音号无法采集。')}}</p>
    <div v-if="!collectionConfigured" class="brain-collection-notice" role="status"><strong>账号主页采集尚未配置</strong><p>可先导入本地文案或视频样本，也可在模型设置中配置“账号主页文案采集接口”。</p><button :disabled="collectionLocked" @click="navigate('settings')">打开设置</button></div>
    <template v-if="fullCollectionAvailable">
     <label class="brain-content-source">采集范围<select :value="d.brain.profileScope||'sample'" aria-label="账号采集范围" :disabled="collectionLocked" @change="d.brain.profileScope=$event.target.value"><option value="sample">抽样学习（{{sampleLimit}} 条作品）</option><option value="all">全部公开作品（自动翻页采集）</option></select></label>
     <label class="brain-content-source">学习内容<select :value="d.brain.profileSource||'audio'" aria-label="账号学习内容" :disabled="collectionLocked" @change="d.brain.profileSource=$event.target.value"><option value="audio">口播文案（识别视频音轨）</option><option value="caption">发布文案（标题与配文）</option></select></label>
     <div class="brain-collection-notice" role="status"><strong>{{d.brain.profileScope==='all'?'全部公开可访问作品':'本地静默采集已启用'}}</strong><p>{{d.brain.profileScope==='all'?'自动读取主页作品列表并分批分析，作品较多时会耗时较长。遇到登录限制、加载中断或提取失败，会明确显示未完成的范围。':'最多学习 '+sampleLimit+' 条公开作品文案。'}}{{d.brain.profileSource==='caption'?'仅分析标题与配文，不含口播、字幕或画面。':'从音轨识别口播，不分析视频画面；无有效语音的作品会记录原因。'}}</p></div>
    </template>
    <p v-else-if="d.brain.profileScope==='all'" class="brain-collection-notice">全部公开作品解析需使用本地账号采集。<button :disabled="collectionLocked" @click="d.brain.profileScope='sample'">改为抽样学习</button></p>
    <span class="study-mode-label">分析深度</span>
    <div class="study-modes"><button v-for="[mode,title,description] in [['shallow','浅度学习','选题与基础写作风格'],['deep','深度学习','文案结构与表达习惯']]" :key="mode" :class="{active:d.brain.mode===mode}" :aria-pressed="d.brain.mode===mode" :disabled="collectionLocked" @click="d.brain.mode=mode"><strong>{{title}}</strong><small>{{description}}</small></button></div>
    <section v-if="collectionRun" class="brain-collection-progress" :class="{'is-partial':collectionRun.status!=='running'&&!collectionFinished(collectionProgress)}" aria-label="账号解析进度" aria-live="polite">
     <strong>{{collectionStage}}</strong><p v-if="collectionRun.status==='running'&&collectionPhase" class="hint">当前阶段：{{collectionPhase}}</p>
     <p v-if="collectionProgress?.profile?.name" class="hint">{{collectionProgress.profile.name}} · {{collectionProgress.scope==='all'?'全部公开作品':'抽样学习'}} · {{collectionProgress.basis==='caption'?'发布文案':'口播文案'}}</p>
     <div class="brain-progress-counts"><span>已发现 <b>{{collectionProgress?.discovery?.discoveredCount??collectionProgress?.profile?.visibleCount??0}}</b></span><span>已处理 <b>{{collectionProgress?.attemptedCount||0}}</b></span><span>已提取 <b>{{collectionCount(collectionProgress)}}</b></span><span>未成功 <b>{{collectionProgress?.failed?.length||0}}</b></span></div>
     <div v-if="collectionProgress?.currentPost" class="brain-current-post" role="status">
      <strong>当前作品：{{collectionProgress.currentPost.title}}</strong>
      <span>第 {{collectionProgress.currentPost.index}} / {{collectionProgress.currentPost.total}} 条 · {{collectionProgress.currentPost.status==='processing'?'正在处理':collectionProgress.currentPost.status==='succeeded'?'已完成':collectionProgress.currentPost.status==='failed'?'提取失败':collectionProgress.currentPost.status==='cancelled'?'已停止':'待处理'}}</span>
      <small v-if="collectionProgress.currentPost.url">{{collectionProgress.currentPost.url}}</small>
      <small v-if="collectionProgress.currentPost.error" class="brain-error">{{collectionProgress.currentPost.error}}</small>
     </div>
     <p v-if="collectionRun.status==='running'" class="hint">可使用页面下方的“停止”结束本次任务，已成功提取的内容会保留以供继续。</p>
     <p v-else-if="collectionProgress?.limitation" class="hint">{{collectionProgress.limitation}}</p>
     <button v-if="canContinueCollection" :disabled="collectionLocked" @click="continueCollection">继续采集与分析</button>
    </section>
   </div>
   <button class="primary full" :disabled="collectionLocked||!collectionConfigured" :title="collectionConfigured?'':'请先配置账号主页采集，或使用上方的本地学习样本入口'" @click="study()"><I name="Plus"/>{{collectionConfigured?(d.brain.profileScope==='all'?'开始账号解析':'添加并学习'):'配置采集服务后学习'}}</button>
  </article>
  <article class="card brain-library"><div class="card-heading"><h3>已添加档案</h3><small>{{state.brains.length}} 个</small></div>
   <div v-if="state.brains.length" class="brain-profile-list"><article v-for="b in state.brains" :key="b.id" class="brain-profile" :class="{selected:d.brain.activeId===b.id}"><header><span class="brain-profile-icon"><I name="Database" :size="22"/></span><div><h4>{{b.name}}</h4><p>{{b.mode==='deep'?'深度学习':'浅度学习'}} · {{b.collection?.scope==='all'&&!collectionFinished(b.collection)?'部分解析':b.status==='learned'?'已学习':'待学习'}}</p></div><button class="icon-button" :aria-label="'删除档案'+b.name" :disabled="!!busy" @click="deleting=b.id"><I name="Trash2" :size="16"/></button></header><p v-if="b.collection" class="hint brain-coverage-state" :class="{'is-partial':!collectionFinished(b.collection)}">{{b.collection.basis==='caption'?'发布文案':'口播文案'}} {{collectionCount(b.collection)}} 条 · {{collectionSummary(b.collection)}}</p><p v-if="b.analysis" class="brain-profile-summary">{{b.analysis.summary}}</p><div class="brain-profile-actions"><button v-if="!b.analysis" :disabled="!!busy" @click="samples(b)">导入样本并学习</button><button :disabled="!b.analysis||!!busy" @click="detailId=b.id">查看分析</button><button :disabled="!b.analysis||!!busy" @click="topics(b)">选题创作</button><button :disabled="!b.analysis||!!busy" :class="{primary:d.brain.activeId===b.id}" @click="select(b)">{{d.brain.activeId===b.id?'已选用':'选用'}}</button></div></article></div>
   <div v-else class="empty-state"><span class="brain-empty-icon"><I name="Lightbulb" :size="36"/></span><h3>暂无 IP 大脑档案</h3><p>左侧添加后会显示在这里。</p></div>
   <button v-if="d.brain.activeId" class="text-button brain-clear" :disabled="!!busy" @click="clear">解除当前档案选用</button>
  </article>
 </div>
 <Modal v-if="sampleDialog" title="导入学习样本" variant="brain-samples" wide @close="sampleDialog=false">
  <p class="hint">选择明确提供的文案或视频进行学习。视频深度学习结合音轨转写与三处画面采样，未覆盖全片镜头。</p>
  <div class="brain-source-tabs" role="group" aria-label="学习样本类型"><button v-for="[kind,title] in [['text','文案样本'],['video','视频样本']]" :key="kind" :aria-pressed="sampleKind===kind" :class="{active:sampleKind===kind}" :disabled="!!busy" @click="sampleKind=kind">{{title}}</button></div>
  <label>档案名称<input v-model="sampleName" aria-label="学习档案名称" :disabled="!!busy" maxlength="60" placeholder="为这组学习样本命名"/></label>
  <template v-if="sampleKind==='text'"><div class="brain-sample-heading"><label for="brain-sample-text">学习样本文案</label><button :disabled="!!busy" @click="importSamples"><I name="Upload" :size="16"/>导入文本</button></div><textarea id="brain-sample-text" v-model="sampleText" :disabled="!!busy" aria-label="学习样本文案" maxlength="30000" placeholder="粘贴至少80字的真实文案；可合并多篇同风格文案"/><small>{{sampleText.length}} / 30000 字</small></template>
  <template v-else><div class="brain-sample-heading"><strong>学习视频</strong><button :disabled="!!busy" @click="videoPicker=true"><I name="Video" :size="16"/>选择视频</button></div><div class="brain-video-selection"><I name="Video" :size="22"/><div><strong>{{sampleAsset?.name||'尚未选择视频'}}</strong><small>{{sampleAsset?(find(sampleTarget)?.sources?.some(source=>source.assetId===sampleAssetId&&source.media?.reviewedTranscription)?'沿用同一视频的校对文字，重新分析写法与所选画面范围。':'会重新识别该视频音轨，不沿用素材描述作为学习结果。'):'从素材库选择或导入本地口播视频。'}}</small></div><button v-if="sampleAsset" class="text-button" :disabled="!!busy" @click="sampleAssetId=''">移除</button></div></template>
  <label>学习模式<select v-model="sampleMode" aria-label="样本学习模式" :disabled="!!busy"><option value="shallow">浅度学习</option><option value="deep">深度学习</option></select></label><p class="hint brain-video-hint">{{sampleKind==='video'?(sampleMode==='deep'?'识别音轨，并观察视频15%、50%、85%位置的三处画面；分析中可查看采样范围。':'识别音轨，分析转写文案的选题与表达方式；不分析画面。'):'仅根据文案分析写作风格，不把文字分析当成视频画面学习。'}}</p>
  <p v-if="error" class="brain-error" role="alert">{{error}}</p><template #footer><button @click="sampleDialog=false">取消</button><button class="primary" :disabled="!!busy" @click="study(true)">开始学习</button></template>
 </Modal>
 <AssetPicker v-if="videoPicker" kind="video" title="选择IP学习视频" @close="videoPicker=false" @select="asset=>{sampleAssetId=asset.id;videoPicker=false;}"/>
 <BrainTranscriptReview v-if="reviewId&&find(reviewId)" :profile="find(reviewId)" @close="reviewId=''" @saved="reviewId=''"/>
 <Modal v-if="detail" title="IP风格分析" variant="brain-detail" wide @close="detailId=''"><div class="brain-analysis-heading"><strong>{{detail.name}}</strong><span>{{detail.sampleText?.length||detail.sampleLength||0}} 字样本 · {{detail.sources?.[0]?.kind==='local-video'?'本地视频':detail.sources?.[0]?.url?'采集文案':'本地文案'}}</span></div><p class="brain-review-note" role="status">以下为模型分析，尚未经人工确认。请核对转写错字、采样范围和推断；样本中的商品表述不代表已验证的事实。</p><section v-if="detail.collection" class="brain-analysis-section brain-profile-evidence"><h4>{{detail.collection.scope==='all'?'账号解析覆盖范围':'账号采样范围'}}</h4><p class="brain-coverage-state" :class="{'is-partial':!collectionFinished(detail.collection)}"><strong>{{collectionSummary(detail.collection)}}</strong> · 已提取 {{collectionCount(detail.collection)}} 条{{detail.collection.basis==='caption'?'发布文案':'口播文案'}}</p><p>{{discoverySummary(detail.collection)}}</p><p v-if="detail.collection.scope==='all'" class="hint">{{detail.collection.analysisBatchCount||0}} 个分析批次 · {{detail.collection.analysisComplete?'已分析本次提取的有效文案':'分析尚未完整覆盖本次采集内容'}}</p><p class="hint">{{detail.collection.limitation}}</p><p v-if="detail.collection.discovery?.reason" class="hint">本次列表读取结果：{{detail.collection.discovery.reason}}</p><p v-if="detail.collection.profile?.loginLimited" class="hint">平台提示登录后可查看更多作品，本次仅采集已公开显示的列表。</p><details v-if="detail.collection.failed?.length"><summary>查看未成功提取的 {{detail.collection.failed.length}} 条作品</summary><p v-for="row in detail.collection.failed" :key="row.url">{{row.title}}：{{row.error}}</p></details></section><section v-if="detailBatches.length" class="brain-analysis-section brain-batch-section" aria-label="全部分批分析">
  <h4>全部分批分析 · {{detailBatches.length}} 批</h4>
  <p class="hint">每批均保留独立分析和原文依据。汇总概览仅展示部分摘要与要点，可在这里查看全部批次。</p>
  <details v-for="(batch,index) in detailBatches.slice(0,batchVisible)" :key="index" class="brain-batch-detail" @toggle="batchOpen[index]=$event.target.open">
   <summary><strong>第 {{index+1}} 批</strong><span>覆盖作品 {{batchSources(batch)||'来源待核对'}}</span></summary>
   <div v-if="batchOpen[index]" class="brain-batch-content">
    <p class="brain-source-text">{{batch.analysis?.summary}}</p>
    <details class="brain-batch-sources"><summary>查看覆盖作品与来源</summary><div v-for="(segment,segmentIndex) in batch.segments" :key="segmentIndex" class="brain-batch-source"><strong>作品 {{Number.isInteger(segment.sourceIndex)?segment.sourceIndex+1:'—'}} · {{detail.sources?.[segment.sourceIndex]?.title||'作品文案'}}</strong><p v-if="segment.url">{{segment.url}}</p><small>原文位置 {{segment.start+1}}–{{segment.end}}</small></div></details>
    <section v-for="[key,title] in [['tone','表达语气'],['structure','内容结构'],['strengths','表达特点'],['avoid','应避免的写法'],['topicAngles','选题方向']]" :key="key" class="brain-analysis-section"><h4>{{title}}</h4><ul><li v-for="item in batch.analysis?.[key]" :key="item">{{item}}</li></ul></section>
    <section class="brain-analysis-section"><h4>本批原文依据</h4><blockquote v-for="item in batch.analysis?.evidence" :key="item.quote"><p>{{item.quote}}</p><small>{{item.point}}</small></blockquote></section>
   </div>
  </details>
  <button v-if="detailBatches.length>batchVisible" class="brain-more-sources" @click="batchVisible+=20">再显示 {{Math.min(20,detailBatches.length-batchVisible)}} 个批次（共 {{detailBatches.length}} 批）</button>
 </section><section v-for="source in detailProfileSources.slice(0,sourceVisible)" :key="source.url" class="brain-analysis-section brain-profile-evidence"><h4>{{source.title}}</h4><p class="hint">{{source.url}} · {{source.kind==='profile-caption'?'作者发布文案':Number(source.media.duration).toFixed(1)+'秒 · 音轨转写'}}</p><details><summary>查看该作品学习文案</summary><p class="brain-source-text">{{source.text}}</p></details></section><button v-if="detailProfileSources.length>sourceVisible" class="brain-more-sources" @click="sourceVisible+=20">再显示 {{Math.min(20,detailProfileSources.length-sourceVisible)}} 条作品来源（共 {{detailProfileSources.length}} 条）</button><section v-for="source in detail.sources?.filter(source=>source.kind==='local-video')" :key="source.assetId" class="brain-analysis-section brain-video-evidence"><h4>视频学习依据</h4><p>{{source.title}} · {{Number(source.media.duration).toFixed(2)}} 秒</p><p v-if="source.media.visual" class="hint">采样位置：{{source.media.visual.sampledAt.map(time=>time+'秒').join('、')}}；仅覆盖这三处画面。</p><p v-else class="hint">本次浅度学习仅使用音轨转写，未分析画面。</p><div v-if="source.media.visual" class="brain-analysis-summary"><h3>采样画面观察</h3><p>{{source.media.visual.description}}</p><small>{{source.media.visual.limitation}}</small></div><details v-if="source.media.reviewedTranscription"><summary>查看校对后转写</summary><p v-for="(segment,index) in source.media.reviewedTranscription.segments" :key="index"><small>{{segment.start.toFixed(2)}}–{{segment.end.toFixed(2)}} 秒</small> {{segment.text}}</p></details><details><summary>查看原始转写时间轴</summary><p v-for="(segment,index) in source.media.transcription.segments" :key="index"><small>{{segment.start.toFixed(2)}}–{{segment.end.toFixed(2)}} 秒</small> {{segment.text}}</p></details></section><section class="brain-analysis-summary"><h3>风格分析</h3><p>{{detail.analysis?.summary}}</p></section><section v-for="[key,title] in [['tone','表达语气'],['structure','内容结构'],['strengths','表达特点'],['avoid','应避免的写法'],['topicAngles','选题方向']]" :key="key" class="brain-analysis-section"><h4>{{title}}</h4><ul><li v-for="item in detail.analysis?.[key]" :key="item">{{item}}</li></ul></section><section class="brain-analysis-section"><h4>样本依据</h4><blockquote v-for="item in detail.analysis?.evidence" :key="item.quote"><p>{{item.quote}}</p><small>{{item.point}}</small></blockquote></section><template #footer><button :disabled="!!busy" @click="reStudy(detail)">{{detail.collection?(collectionFinished(detail.collection)?'更新账号分析':'继续采集与分析'):'重新学习'}}</button><button v-if="detail.collection" :disabled="!!busy" @click="samples(detail)">编辑学习样本</button><button v-if="detail.sources?.some(source=>source.kind==='local-video'&&source.media?.transcription?.segments?.length)" :disabled="!!busy" @click="reviewId=detail.id">校对转写</button><button class="primary" :disabled="!!busy" @click="topics(detail);detailId=''">生成选题</button></template></Modal>
 <Modal v-if="topic" title="IP选题分析" variant="brain-topics" wide @close="topicId=''"><section class="brain-analysis-summary"><h3><I name="Lightbulb" :size="16"/>风格分析</h3><p>{{topic.analysis?.summary}}</p></section><label>创作要求<input v-model="requirement" aria-label="IP创作要求" maxlength="1500" placeholder="可填写你的行业、受众或本次主题"/></label><div class="brain-topic-heading"><h4>推荐选题</h4><button class="text-button" :disabled="!!busy" @click="generateTopics"><I name="RefreshCw" :size="15"/>换一批</button></div><BrainGenerationProgress v-if="generationProgress" :status="generationProgress"/><div class="brain-topic-list" :aria-busy="!!generationProgress"><button v-for="(item,index) in topic.topics?.items" :key="index" :disabled="!!busy" @click="generateCopies(index)"><span>{{index+1}}</span><div><strong>{{item.title}}</strong><small>{{item.angle}}</small></div><em>去创作</em></button><p v-if="!topic.topics&&!generationProgress" class="hint">暂无选题，请点击换一批。</p></div><template #footer><WordLimit v-model="d.wordLimit"/><button v-if="topic.candidates?.topicId===topic.topics?.id" :disabled="!!busy" @click="reopenCopies">查看已生成文案</button><button @click="topicId=''">关闭</button></template></Modal>
 <Modal v-if="copies" title="IP口播文案" variant="brain-copies" wide @close="copiesId=''"><div class="brain-copy-grid" role="group" aria-label="IP口播方案"><button v-for="(item,index) in copies.candidates?.items" :key="index" class="brain-copy-card" :class="{selected:selected===index}" :aria-pressed="selected===index" @click="selected=index"><header><strong>方案 {{index+1}}</strong><span>已生成</span></header><h4>{{item.title}}</h4><p>{{item.text}}</p><small>{{item.text.length}} 字</small></button></div><template #footer><button @click="backToTopics">返回选题</button><button class="primary" :disabled="!!busy" @click="useCopy">使用此文案</button></template></Modal>
 <Modal v-if="deleting" title="删除学习档案" @close="deleting=''"><p>删除“{{find(deleting)?.name}}”？已选用的档案需要先解除选用。</p><template #footer><button @click="deleting=''">取消</button><button class="danger-button" :disabled="!!busy" @click="remove">删除</button></template></Modal>
</template>
