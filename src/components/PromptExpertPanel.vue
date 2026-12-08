<script setup>
import {computed,ref} from 'vue';
import {promptExpertQualityLabel,promptExpertStageNames,promptExpertStatusLabel} from '../prompt-expert-ui.mjs';

const props=defineProps({records:{type:Array,default:()=>[]},stage:{type:Number,default:null},decisionBusy:{type:String,default:''},preflight:{type:Object,default:null}});
const emit=defineEmits(['decision']);
const expanded=ref(false);
const active=ref('');
const stageLabel=computed(()=>props.stage===null||props.stage===undefined?'全流程':promptExpertStageNames[props.records[0]?.stage]||'本步骤');
const visible=computed(()=>expanded.value?props.records:props.records.slice(0,1));
function toggle(id){active.value=active.value===id?'':id;}
function decide(record,action){emit('decision',{action,record});}
const protocolLabels={ollama:'本地 Ollama',comfy:'本地 ComfyUI',comfyui:'本地 ComfyUI','comfy-h3':'本地 ComfyUI · H3','comfy-wan22':'本地 ComfyUI · Wan 2.2',h3:'本地 H3','h3-local':'本地 H3','indextts-local':'本地 IndexTTS',h3local:'本地 H3',http:'HTTP 服务',https:'HTTPS 服务','voice-studio-local':'本机 VoiceStudio','voicestudio-local':'本机 VoiceStudio','qwen-voice-design':'Qwen 音色设计','index-tts':'IndexTTS',indextts:'IndexTTS',system:'系统语音',windows:'Windows 系统语音',browser:'浏览器语音',local:'本地处理',workflow:'工作流阶段调度',compatible:'OpenAI 兼容接口','openai-compatible':'OpenAI 兼容接口','openai-responses':'OpenAI Responses（Codex）',anthropic:'Claude 原生接口',text:'文本模型请求'};
function protocolLabel(value){if(!value)return '协议未记录';if(value==='ffmpeg')return '本地剪辑';return protocolLabels[String(value).toLowerCase()]||'兼容服务';}
function modelLabel(record){const model=record?.model||{};return [model.name||'模型未记录',protocolLabel(model.protocol),model.revision&&`版本 ${model.revision}`].filter(Boolean).join(' · ');}
function sourceItems(record){const source=record?.source||{};const items=[source.sourceHash&&`来源哈希 ${source.sourceHash.slice(0,12)}…`,source.referenceVideoHash&&`参考视频 ${source.referenceVideoHash.slice(0,12)}…`,source.productHash&&`商品资料 ${source.productHash.slice(0,12)}…`,source.assetIds?.length&&`参考素材 ${source.assetIds.length} 项`,source.creativePresetId&&`创作预设 ${source.creativePresetId}`,source.contentType&&`内容类型 ${source.contentType}`,source.sourceIds?.length&&`来源技能 ${source.sourceIds.length} 项`,source.skillIds?.length&&`阶段技能 ${source.skillIds.length} 项`];return items.filter(Boolean);}
function voiceStatusLabel(value){return ({'not-configured':'未配置',configured:'已配置',submitted:'已提交','needs-review':'待人工试听',pending:'待试听',verified:'已验证',stale:'已失效',invalidated:'已失效','未配置':'未配置','已配置':'已配置','已失效':'已失效','待试听复核':'待试听复核','已人工试听验证':'已人工试听验证','已提交，待试听':'已提交，待试听'}[value]||'待试听');}
function voiceSourceLabel(value){return ({local:'本机音色','local-sample':'本机授权音频样本',system:'系统音色','windows-system-voice':'本机系统音色',cloud:'云端音色',remote:'云端音色','remote-voice-id':'已配置服务音色',voiceDesign:'文字设计音色','voice-description':'文字描述设计音色'}[value]||value||'音色来源未记录');}
function voicePauseLabel(plan){const segments=plan?.segments||[];const pauses=segments.map(item=>Number(item.pauseMs)||0).filter(value=>value>0);return pauses.length?`共 ${pauses.length} 处停顿，最长 ${Math.max(...pauses)} 毫秒`:'暂无停顿计划';}
function audioPhaseLabel(value){return ({compiled:'编译时声音计划',parameters:'生成前冻结计划',remote:'提交时声音计划',artifact:'产物保存的声音计划'}[value]||'声音计划记录');}
function audioSeconds(value){return Number.isFinite(value)?Number(value.toFixed(3))+' 秒':'未记录';}
function audioRangeLabel(item){return audioSeconds(item.sourceRange.startMs/1000)+' → '+audioSeconds(item.sourceRange.endMs/1000);}
function audioHashLabel(value){return value?value.slice(0,16)+'…':'未记录';}
function receiptHashLabel(value){return value?value.slice(0,16)+'…':'未记录';}
const titleReceiptStatus={
 verified:'调用字段与返回正文摘要已核对。',
 partial:'调用字段已核对，缺少可核对的返回正文摘要。',
 conflict:'回执与本次调用记录冲突，无法作为有效证据。',
 unverifiable:'缺少可唯一对应的本次调用记录，无法核对回执。'
};
function createdLabel(value){if(!value)return '时间未记录';const date=new Date(value);return Number.isNaN(date.getTime())?'时间未记录':date.toLocaleString('zh-CN');}
function recommendationActionLabel(action){return {approve:'批准通过','review-optimization':'查看优化建议','manual-fix':'需要人工修复',apply:'自动应用优化'}[action]||'待处理';}
</script>

<template>
 <section class="prompt-expert-panel" aria-label="提示词专家质量审查">
  <header class="prompt-expert-heading">
   <div><h4>提示词专家</h4><p>根据本次真实运行记录审查提示词、模型与质量门禁；没有记录时不补造历史。</p></div>
   <span class="prompt-expert-badge">{{stageLabel}}</span>
  </header>
  <section v-if="props.preflight" class="prompt-expert-preflight" aria-label="生成前提示词专家检查">
   <div class="prompt-expert-preflight-heading"><div><h5>生成前检查</h5><p>提示词专家会先检查结构、模型与输入来源；这里的“可提交”不代表真实成片质量已通过。</p></div><span class="prompt-expert-preflight-state" :data-state="props.preflight.blocking.length?'blocked':'ready'">{{props.preflight.blocking.length?'已阻断':'可提交结构预检'}}</span></div>
   <dl class="prompt-expert-preflight-facts">
    <div><dt>当前阶段</dt><dd>{{props.preflight.stageLabel}}</dd></div>
    <div><dt>已配置模型 / 协议</dt><dd>{{props.preflight.models}}</dd></div>
    <div><dt>输入来源</dt><dd>{{props.preflight.source}}</dd></div>
    <div><dt>来源状态</dt><dd>{{props.preflight.sourceReady?'已检测到输入来源':'未准备好'}}</dd></div>
   </dl>
   <div class="prompt-expert-preflight-columns">
    <div><strong>本阶段要求</strong><ul><li v-for="item in props.preflight.requirements" :key="item">{{item}}</li></ul></div>
    <div><strong>负面约束</strong><ul><li v-for="item in props.preflight.negative" :key="item">{{item}}</li></ul></div>
   </div>
   <p v-if="props.preflight.blocking.length" class="prompt-expert-preflight-blocked" role="alert"><strong>阻断项：</strong>{{props.preflight.blocking.join('；')}}</p>
   <p v-if="props.preflight.pending.length" class="prompt-expert-preflight-pending" role="status"><strong>提交后仍需：</strong>{{props.preflight.pending.join('；')}}</p>
  </section>
  <p v-if="!records.length" class="prompt-expert-empty">本步骤暂无提示词专家审计记录。生成后会显示实际使用的模型、提示词版本和质量检查结果。</p>
  <template v-else>
   <article v-for="record in visible" :key="record.id" class="prompt-expert-record" :class="{active:active===record.id}">
    <div class="prompt-expert-record-head">
     <div>
      <strong v-if="record.batchIndex">第 {{record.batchIndex}} 张{{record.batchName?' · '+record.batchName:''}}</strong>
      <strong v-else>{{record.route||'当前内容路线待确认'}}</strong>
      <span>{{promptExpertStatusLabel(record.status)}} · {{createdLabel(record.createdAt)}}</span>
     </div>
     <span class="prompt-expert-quality" :data-passed="record.qualityGate.passed===true?'yes':record.qualityGate.needs.length&&!record.qualityGate.issues.length?'pending':record.qualityGate.passed===false?'no':'pending'">{{promptExpertQualityLabel(record.qualityGate.passed,record.qualityGate)}}</span>
    </div>
    <dl class="prompt-expert-facts">
     <div><dt>{{record.model.protocol==='ffmpeg'?'剪辑工具':record.stage==='voice'?'模型':'计划模型'}}</dt><dd>{{modelLabel(record)}}</dd></div>
     <div><dt>提示词版本</dt><dd>{{record.executionReceipt?(record.executionReceipt.promptCompilerVersion||'版本未记录'):(record.prompt.version||'版本未记录')}}</dd></div>
     <div><dt>运行记录</dt><dd>{{record.runId||'未记录'}}<small v-if="record.runStatus"> · {{record.runStatus}}</small></dd></div>
    </dl>
    <section v-if="record.modelEvidence" class="prompt-expert-model-evidence" aria-label="本次运行模型证据">
     <h5>本次运行模型证据</h5>
     <div v-if="record.modelEvidence.showSubmission" class="prompt-expert-model-submission">
      <strong>{{record.stage==='image'?'图片提交':'视频提交'}}</strong>
      <template v-if="record.modelEvidence.submission">
       <span>请求模型：{{record.modelEvidence.submission.model}}</span>
       <span>记录状态：{{record.modelEvidence.submission.stateLabel}}</span>
       <span>服务返回模型：{{record.modelEvidence.submission.returnedModel}}</span>
      </template>
      <span v-else>未记录图片/视频提交凭据。</span>
     </div>
     <div class="prompt-expert-model-calls">
      <strong>辅助模型调用</strong>
      <ul v-if="record.modelEvidence.modelCalls.length">
       <li v-for="(call,index) in record.modelEvidence.modelCalls" :key="index">
        <span>{{call.capabilityLabel}}</span>
        <span>请求模型：{{call.model}}{{call.fallback?'（未配置角色，回退默认模型）':''}}</span>
        <span>调用阶段：{{call.phaseLabel}}</span>
        <span>返回模型：{{call.returnedModel}}</span>
       </li>
      </ul>
      <span v-else>未记录辅助模型调用。</span>
     </div>
     <p>服务状态和返回的模型名称来自本次运行记录，不代表已核验服务端实际使用的物理权重。</p>
    </section>
    <section v-for="receipt in record.titleReceipts" :key="receipt.kind" class="prompt-expert-execution-receipt" :aria-label="receipt.kind==='generation'?'标题生成回执':'标题审核回执'">
     <h5>{{receipt.kind==='generation'?'标题生成回执':'标题审核回执'}}</h5>
     <p class="prompt-expert-receipt-binding" :data-status="receipt.bindingStatus">{{titleReceiptStatus[receipt.bindingStatus]}}</p>
     <dl>
      <template v-if="receipt.bindingStatus==='verified'||receipt.bindingStatus==='partial'">
       <div><dt>请求模型</dt><dd>{{receipt.requestedModel||'未记录'}}</dd></div>
       <div><dt>服务返回模型</dt><dd>{{receipt.returnedModel||'服务端未报告'}}</dd></div>
      </template>
      <div v-else><dt>回执记载模型</dt><dd>{{receipt.model||'未记录'}}</dd></div>
      <div><dt>协议</dt><dd>{{receipt.protocol?protocolLabel(receipt.protocol):'未记录'}}</dd></div>
      <div><dt>请求 ID</dt><dd>{{receipt.requestId||'未记录'}}</dd></div>
      <div><dt>请求摘要</dt><dd :title="receipt.requestHash">{{receiptHashLabel(receipt.requestHash)}}</dd></div>
      <div><dt>提示词摘要</dt><dd :title="receipt.promptHash">{{receiptHashLabel(receipt.promptHash)}}</dd></div>
      <div><dt>返回正文摘要</dt><dd :title="receipt.responseTextHash">{{receiptHashLabel(receipt.responseTextHash)}}</dd></div>
      <div v-if="receipt.kind==='review'"><dt>保存的审核后文案摘要</dt><dd :title="receipt.outputTextHash">{{receiptHashLabel(receipt.outputTextHash)}}</dd></div>
     </dl>
    </section>
    <section v-if="record.executionReceipt" class="prompt-expert-execution-receipt" aria-label="图片或视频执行回执">
     <h5>{{record.executionReceipt.bindingStatus==='verified'?'本次生成执行回执':'保存的生成回执'}}</h5>
     <p class="prompt-expert-receipt-binding" :data-status="record.executionReceipt.bindingStatus">
      <template v-if="record.executionReceipt.bindingStatus==='verified'">回执字段已与本次运行记录核对一致。</template>
      <template v-else-if="record.executionReceipt.bindingStatus==='conflict'">回执与本次运行记录存在冲突，不能作为本次有效证据。</template>
      <template v-else>无法核对：{{record.executionReceipt.bindingNote}}</template>
      <small v-if="record.executionReceipt.bindingConflicts.length">冲突字段：{{record.executionReceipt.bindingConflicts.join('、')}}</small>
      <small v-if="record.executionReceipt.bindingStatus==='unverifiable'&&record.executionReceipt.unverifiableFields.length">无法核对字段：{{record.executionReceipt.unverifiableFields.join('、')}}</small>
      <small v-if="record.executionReceipt.invalidFields?.length">无效字段：{{record.executionReceipt.invalidFields.join('、')}}</small>
     </p>
     <dl>
      <div><dt>{{record.executionReceipt.bindingStatus==='verified'?'实际模型':'回执记载模型'}}</dt><dd>{{record.executionReceipt.model||'未记录'}}</dd></div>
      <div><dt>{{record.executionReceipt.bindingStatus==='verified'?'实际协议':'回执记载协议'}}</dt><dd>{{record.executionReceipt.protocol?record.executionReceipt.protocol+'（'+protocolLabel(record.executionReceipt.protocol)+'）':'未记录'}}</dd></div>
      <div><dt>{{record.executionReceipt.bindingStatus==='verified'?'任务 ID':'回执任务 ID'}}</dt><dd>{{record.executionReceipt.requestId||'未记录'}}</dd></div>
      <div><dt>{{record.executionReceipt.bindingStatus==='verified'?'请求摘要':'回执请求摘要'}}</dt><dd>{{receiptHashLabel(record.executionReceipt.requestHash)}}</dd></div>
      <div><dt>{{record.executionReceipt.bindingStatus==='verified'?'提示词摘要':'回执提示词摘要'}}</dt><dd>{{receiptHashLabel(record.executionReceipt.promptHash)}}</dd></div>
      <div><dt>{{record.executionReceipt.bindingStatus==='verified'?'产物摘要':'回执产物摘要'}}</dt><dd>{{receiptHashLabel(record.executionReceipt.outputHash)}}</dd></div>
      <div><dt>{{record.executionReceipt.bindingStatus==='verified'?'提示词编译版本':'回执编译版本'}}</dt><dd>{{record.executionReceipt.promptCompilerVersion||'未记录'}}</dd></div>
     </dl>
     <div class="prompt-expert-execution-skills">
      <strong>{{record.executionReceipt.bindingStatus==='verified'?'执行时技能来源':'回执技能来源'}}</strong>
      <ul v-if="record.executionReceipt.skillSources.length">
       <li v-for="skill in record.executionReceipt.skillSources" :key="skill.id+'-'+skill.version">{{skill.id}}<template v-if="skill.version"> · {{skill.version}}</template></li>
      </ul>
      <span v-else>未记录</span>
     </div>
    </section>
    <section v-if="record.claudeReview" class="prompt-expert-claude-review" aria-label="提示词专家模型审查">
     <div class="prompt-expert-claude-heading">
      <div><h5>提示词专家模型审查</h5><p>{{record.claudeReview.model}} · {{createdLabel(record.claudeReview.reviewedAt)}}</p></div>
      <span class="prompt-expert-claude-score" :data-approved="record.claudeReview.approved">评分 {{record.claudeReview.score}}/100</span>
     </div>
     <p class="prompt-expert-claude-summary">{{record.claudeReview.summary}}</p>
     <div v-if="record.claudeReview.requestHash||record.claudeReview.promptHash||record.claudeReview.promptCompilerVersion||record.claudeReview.skillSources.length" class="prompt-expert-claude-evidence">
      <strong>本次审查调用摘要</strong>
      <span v-if="record.claudeReview.requestHash">请求摘要 {{receiptHashLabel(record.claudeReview.requestHash)}}</span>
      <span v-if="record.claudeReview.promptHash">审查提示词摘要 {{receiptHashLabel(record.claudeReview.promptHash)}}</span>
      <span v-if="record.claudeReview.promptCompilerVersion">提示词编译版本 {{record.claudeReview.promptCompilerVersion}}</span>
      <div v-if="record.claudeReview.skillSources.length"><strong>技能来源</strong><ul><li v-for="skill in record.claudeReview.skillSources" :key="skill.id+'-'+skill.version">{{skill.id}}<template v-if="skill.version"> · {{skill.version}}</template></li></ul></div>
     </div>
     <div v-if="record.claudeReview.issues.length" class="prompt-expert-claude-issues">
      <strong>识别的问题（{{record.claudeReview.issues.length}}）</strong>
      <ul>
       <li v-for="issue in record.claudeReview.issues" :key="issue.id" :data-severity="issue.severity">
        <span class="issue-severity">{{issue.severity==='blocking'?'阻断':issue.severity==='high'?'高':'中'}}</span>
        <span class="issue-category">{{issue.category}}</span>
        <span class="issue-description">{{issue.description}}</span>
        <small v-if="issue.location">位置: {{issue.location}}</small>
       </li>
      </ul>
     </div>
     <div v-if="record.claudeReview.warnings.length" class="prompt-expert-claude-warnings">
      <strong>警告（{{record.claudeReview.warnings.length}}）</strong>
      <ul><li v-for="warn in record.claudeReview.warnings" :key="warn.id">{{warn.description}}</li></ul>
     </div>
     <details v-if="record.claudeReview.suggestions.length" class="prompt-expert-claude-suggestions">
      <summary><strong>优化建议（{{record.claudeReview.suggestions.length}}）</strong></summary>
      <ul>
       <li v-for="(suggestion,index) in record.claudeReview.suggestions" :key="index">
        <strong>[{{suggestion.target}}]</strong> {{suggestion.description}}
        <pre v-if="suggestion.example">示例：{{suggestion.example}}</pre>
       </li>
      </ul>
     </details>
    </section>
    <section v-if="record.claudeOptimization" class="prompt-expert-claude-optimization" aria-label="模型优化建议">
     <div class="prompt-expert-claude-heading"><h5>模型优化建议</h5></div>
     <p class="prompt-expert-claude-summary">{{record.claudeOptimization.summary}}</p>
     <details class="prompt-expert-claude-changes">
      <summary><strong>变更清单（{{record.claudeOptimization.changes.length}}）</strong></summary>
      <ul>
       <li v-for="(change,index) in record.claudeOptimization.changes" :key="index">
        <strong>[{{change.target}}]</strong> {{change.change}}
        <small>原因：{{change.reason}}</small>
       </li>
      </ul>
     </details>
     <details class="prompt-expert-optimized-prompt">
      <summary><strong>优化后的提示词</strong></summary>
      <div><strong>系统提示词</strong><pre>{{record.claudeOptimization.system}}</pre></div>
      <div><strong>用户请求</strong><pre>{{record.claudeOptimization.user}}</pre></div>
      <div><strong>负面约束</strong><pre>{{record.claudeOptimization.negative}}</pre></div>
     </details>
    </section>
    <section v-if="record.claudeRecommendation" class="prompt-expert-claude-recommendation" aria-label="模型操作建议">
     <div class="prompt-expert-recommendation-action" :data-action="record.claudeRecommendation.action">
      <strong>{{recommendationActionLabel(record.claudeRecommendation.action)}}</strong>
      <p>{{record.claudeRecommendation.reason}}</p>
      <ul v-if="record.claudeRecommendation.blockingIssues.length">
       <li v-for="(issue,index) in record.claudeRecommendation.blockingIssues" :key="index">{{issue}}</li>
      </ul>
     </div>
    </section>
    <section v-if="record.audioReferenceEvidence" class="prompt-expert-audio" aria-label="角色声音参考来源">
     <div class="prompt-expert-audio-heading"><h5>角色声音参考来源</h5><span class="prompt-expert-audio-pending">{{record.audioReferenceEvidence.qualityLabel}}</span></div>
     <p v-if="record.audioReferenceEvidence.conflicts.length" class="prompt-expert-audio-conflict" role="alert">{{record.audioReferenceEvidence.conflicts.join('；')}}</p>
     <dl class="prompt-expert-audio-summary">
      <div><dt>声音上传</dt><dd>{{record.audioReferenceEvidence.uploads.length?'已记录 '+record.audioReferenceEvidence.uploads.length+' 项':'未记录实际上传'}}</dd></div>
      <div><dt>视频提交</dt><dd>{{record.audioReferenceEvidence.submission.stateLabel}}</dd></div>
      <div><dt>原图摘要</dt><dd :title="record.audioReferenceEvidence.submission.graphSha256">{{audioHashLabel(record.audioReferenceEvidence.submission.graphSha256)}}</dd></div>
      <div v-if="record.audioReferenceEvidence.submission.promptId"><dt>本次任务ID</dt><dd>{{record.audioReferenceEvidence.submission.promptId}}</dd></div>
     </dl>
     <details v-for="(snapshot,index) in record.audioReferenceEvidence.plans" :key="snapshot.phase+'-'+snapshot.hash+'-'+index" class="prompt-expert-audio-plan" :open="index===0||record.audioReferenceEvidence.conflicts.length>0">
      <summary>{{audioPhaseLabel(snapshot.phase)}} · {{snapshot.plan.items.length}} 个角色 · {{audioSeconds(snapshot.plan.totalDuration)}}</summary>
      <p class="prompt-expert-audio-meta">记录来源：{{snapshot.sources.join('、')}}；编译版本 {{snapshot.plan.audioReferenceCompilerVersion}}；计划摘要 <span :title="snapshot.hash">{{audioHashLabel(snapshot.hash)}}</span></p>
      <ol class="prompt-expert-audio-roles">
       <li v-for="item in snapshot.plan.items" :key="item.roleAssetId+'-'+item.audioIndex">
        <strong>{{item.speakerLabel}} · {{item.speakerId}} · Audio {{item.audioIndex}} · {{item.subjectIndex===undefined?'未绑定图片Subject':'Subject '+item.subjectIndex}}</strong>
        <dl>
         <div><dt>角色资产</dt><dd>{{item.roleAssetId}}</dd></div><div><dt>声音资源</dt><dd>{{item.voiceId}}</dd></div>
         <div><dt>源样本</dt><dd>{{item.sourceSampleId}}<small :title="item.sourceSha256">SHA256 {{audioHashLabel(item.sourceSha256)}}</small></dd></div>
         <div><dt>执行样本</dt><dd>{{item.referenceSampleId}}<small :title="item.referenceSha256">SHA256 {{audioHashLabel(item.referenceSha256)}}</small></dd></div>
         <div><dt>源音频区间</dt><dd>{{audioRangeLabel(item)}}</dd></div><div><dt>记录的实际时长</dt><dd>{{audioSeconds(item.duration)}}</dd></div>
        </dl>
       </li>
      </ol>
     </details>
     <details v-if="record.audioReferenceEvidence.uploads.length" class="prompt-expert-audio-plan">
      <summary>查看原提交的音频上传记录</summary>
      <ul class="prompt-expert-audio-evidence"><li v-for="(item,index) in record.audioReferenceEvidence.uploads" :key="item.audioIndex+'-'+item.referenceSampleId+'-'+index"><strong>{{item.speakerId}} · Audio {{item.audioIndex}} · {{item.referenceSampleId}}</strong><span :title="item.uploadSha256">上传摘要 {{audioHashLabel(item.uploadSha256)}}</span><span>{{item.matchesPlan?'上传元数据与原提交计划一致':'上传元数据与原提交计划存在冲突'}}</span></li></ul>
     </details>
     <details v-if="record.audioReferenceEvidence.imageReferences.length" class="prompt-expert-audio-plan">
      <summary>查看原提交的图片来源</summary>
      <ul class="prompt-expert-audio-evidence"><li v-for="item in record.audioReferenceEvidence.imageReferences" :key="item.subjectIndex"><strong>Subject {{item.subjectIndex}} · {{item.assetId}}</strong><span v-if="item.roleAssetId">角色资产 {{item.roleAssetId}}</span><span :title="item.sha256">图片摘要 {{audioHashLabel(item.sha256)}}</span></li></ul>
     </details>
     <ul v-if="record.audioReferenceEvidence.notes.length" class="prompt-expert-audio-notes"><li v-for="note in record.audioReferenceEvidence.notes" :key="note">{{note}}</li></ul>
     <p class="prompt-expert-audio-meta">这些信息来自本次运行保存的记录，展示时未重新读取样本文件或核验任务图。音色相似度、自然度和口型仍需检查实际成片并试听。</p>
    </section>
    <p v-if="record.prompt.summary" class="prompt-expert-summary"><strong>提示词摘要：</strong>{{record.prompt.summary}}</p>
    <p v-else class="prompt-expert-summary"><strong>提示词摘要：</strong>本次只记录了编译结果元数据，未提供可展示摘要。</p>
    <p v-if="record.qualityGate.blocking" class="prompt-expert-blocked" role="alert"><strong>阻断性问题：</strong>{{record.qualityGate.blockingIssues.join('；')}}</p>
    <p v-else-if="record.qualityGate.needs.length" class="prompt-expert-pending" role="status"><strong>待复核：</strong>{{record.qualityGate.needs.join('；')}}</p>
    <section v-if="record.stage==='voice'&&record.voicePromptExpert" class="prompt-expert-voice" aria-label="声音提示词专家计划">
     <div class="prompt-expert-voice-head"><strong>声音提示词计划</strong><span class="prompt-expert-voice-status" :data-status="record.voicePromptExpert.status">{{voiceStatusLabel(record.voicePromptExpert.status)}}</span></div>
     <div class="prompt-expert-voice-grid">
      <div><span>分句</span><strong>{{record.voicePromptExpert.segments.length}} 句</strong></div>
      <div><span>停顿</span><strong>{{voicePauseLabel(record.voicePromptExpert)}}</strong></div>
      <div><span>情绪</span><strong>{{record.voicePromptExpert.emotion||'正常'}}</strong></div>
      <div><span>音色来源</span><strong>{{voiceSourceLabel(record.voicePromptExpert.voiceSource)}}</strong></div>
      <div><span>声音引擎</span><strong>{{record.voicePromptExpert.model?.engine||record.voicePromptExpert.engine||'引擎未记录'}}</strong></div>
      <div><span>声音模型</span><strong>{{record.voicePromptExpert.model?.name||record.voicePromptExpert.modelName||'模型未记录'}}</strong></div>
      <div><span>调用协议</span><strong>{{protocolLabel(record.voicePromptExpert.model?.protocol||record.voicePromptExpert.protocol)}}</strong></div>
      <div><span>模型版本</span><strong>{{record.voicePromptExpert.model?.version||record.voicePromptExpert.model?.revision||record.voicePromptExpert.version||'版本未记录'}}</strong></div>
      <div><span>应用方式</span><strong>{{record.voicePromptExpert.applicationMode||'方式未记录'}}</strong></div>
     </div>
     <p v-if="record.voicePromptExpert.emphasisTerms.length" class="prompt-expert-voice-line"><b>语义重音：</b>{{record.voicePromptExpert.emphasisTerms.join('、')}}</p>
     <p class="prompt-expert-voice-line"><b>停顿策略：</b>{{voicePauseLabel(record.voicePromptExpert)}}；按中文标点和语义边界组织，不使用等间隔停顿。</p>
     <p v-if="record.voicePromptExpert.qualityAccepted!==true&&record.voicePromptExpert.needs?.length" class="prompt-expert-voice-needs"><b>还需完成：</b>{{record.voicePromptExpert.needs.join('、')}}</p>
     <p v-else-if="record.voicePromptExpert.qualityAccepted===true" class="prompt-expert-voice-ok">已记录真实音频和人工试听复核。</p>
    </section>
    <div v-if="sourceItems(record).length" class="prompt-expert-sources"><span v-for="item in sourceItems(record)" :key="item">{{item}}</span></div>
    <div class="prompt-expert-actions">
     <button type="button" class="text-button" :aria-expanded="active===record.id" @click="toggle(record.id)">{{active===record.id?'收起审计详情':'查看审计详情'}}</button>
     <template v-if="record.canRecordDecision">
      <button type="button" :disabled="props.decisionBusy===record.id||record.status==='accepted'" @click="decide(record,'accept')">{{props.decisionBusy===record.id?'提交中…':'采用建议'}}</button>
      <button type="button" :disabled="props.decisionBusy===record.id||record.status==='rejected'" @click="decide(record,'reject')">拒绝建议</button>
     </template>
    </div>
    <p v-if="record.canRecordDecision" class="prompt-expert-note">此处保存审查意见。需要按建议修改或重新生成时，请在本步骤调整后提交。</p>
    <p v-else-if="record.status==='stale'" class="prompt-expert-note">此审查已失效。请重新提交本步骤以获取当前结果。</p>
    <div v-if="active===record.id" class="prompt-expert-detail">
     <section><h5>质量规则</h5><ul v-if="record.qualityGate.required.length"><li v-for="item in record.qualityGate.required" :key="item">{{item}}</li></ul><p v-else>暂无质量规则记录。</p></section>
     <section><h5>风险与失败原因</h5><ul v-if="record.risks.length"><li v-for="item in record.risks" :key="item">{{item}}</li></ul><p v-else>暂无已记录风险；仍需人工检查真实媒体。</p></section>
     <section><h5>审计证据</h5><ul v-if="record.qualityGate.evidence.length"><li v-for="item in record.qualityGate.evidence" :key="typeof item==='string'?item:JSON.stringify(item)">{{typeof item==='string'?item:(item.label||item.kind||JSON.stringify(item))}}</li></ul><p v-else>暂无证据记录。</p></section>
     <details v-if="record.stage!=='voice'&&(record.prompt.compiled||record.prompt.negative)"><summary>查看提示词内容摘要</summary><p v-if="record.prompt.compiled" class="prompt-expert-code">{{record.prompt.compiled.slice(0,1200)}}<span v-if="record.prompt.compiled.length>1200">…</span></p><p v-if="record.prompt.negative"><strong>负面约束：</strong>{{record.prompt.negative}}</p></details>
     <p v-if="record.rollbackOf" class="prompt-expert-note">本记录回滚自：{{record.rollbackOf}}</p>
     <p class="prompt-expert-note">发布和导出前请复核当前作品。</p>
    </div>
   </article>
   <button v-if="records.length>1" type="button" class="prompt-expert-more" @click="expanded=!expanded">{{expanded?'收起历史记录':'查看 '+records.length+' 条历史记录'}}</button>
  </template>
 </section>
</template>

<style scoped>
.prompt-expert-panel{border-top:1px solid var(--border,#354055);margin-top:12px;padding-top:14px;min-width:0}.prompt-expert-heading,.prompt-expert-record-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap}.prompt-expert-heading>div,.prompt-expert-record-head>div{min-width:0;flex:1}.prompt-expert-heading h4{font-size:14px;margin:0}.prompt-expert-heading p,.prompt-expert-empty,.prompt-expert-summary,.prompt-expert-note{margin:5px 0 0;font-size:12px;line-height:1.65;color:var(--muted,#b9c6df);overflow-wrap:anywhere}.prompt-expert-badge,.prompt-expert-quality{display:inline-flex;align-items:center;min-height:26px;padding:3px 8px;border:1px solid var(--border,#354055);border-radius:6px;font-size:12px;line-height:1.4;max-width:100%;overflow-wrap:anywhere}.prompt-expert-quality[data-passed=yes]{color:var(--success,#a8efc0)}.prompt-expert-quality[data-passed=no],.prompt-expert-blocked{color:var(--danger,#ffc2b8)}.prompt-expert-quality[data-passed=pending],.prompt-expert-pending{color:var(--warning,#e7c886)}.prompt-expert-empty{padding:10px 0}.prompt-expert-record{padding:12px;margin-top:10px;border:1px solid var(--border,#354055);border-radius:8px;min-width:0}.prompt-expert-record-head strong{font-size:13px;line-height:1.6;overflow-wrap:anywhere}.prompt-expert-record-head>div>span{display:block;font-size:12px;line-height:1.6;color:var(--muted,#b9c6df)}.prompt-expert-facts{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px 14px;margin:10px 0}.prompt-expert-facts>div{min-width:0}.prompt-expert-facts dt{font-size:12px;color:var(--muted,#b9c6df);margin-bottom:3px}.prompt-expert-facts dd{margin:0;font-size:12px;line-height:1.6;overflow-wrap:anywhere}.prompt-expert-blocked,.prompt-expert-pending{font-size:12px;line-height:1.65;margin:8px 0;overflow-wrap:anywhere}.prompt-expert-sources{display:flex;flex-wrap:wrap;gap:6px 10px;margin:10px 0}.prompt-expert-sources span{font-size:12px;line-height:1.5;color:var(--muted,#b9c6df);max-width:100%;overflow-wrap:anywhere}.prompt-expert-actions{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:12px}.prompt-expert-actions button,.prompt-expert-more{min-height:36px;padding:7px 10px;font-size:12px}.prompt-expert-actions button:focus-visible,.prompt-expert-more:focus-visible{outline:2px solid var(--primary,#8aaeff);outline-offset:2px}.prompt-expert-detail{border-top:1px solid var(--border,#354055);margin-top:12px;padding-top:4px}.prompt-expert-detail section{margin-top:10px}.prompt-expert-detail h5{margin:0 0 5px;font-size:12px}.prompt-expert-detail ul{margin:0;padding-left:20px;font-size:12px;line-height:1.7;overflow-wrap:anywhere}.prompt-expert-detail p,.prompt-expert-detail summary{font-size:12px;line-height:1.65}.prompt-expert-detail details{margin-top:12px}.prompt-expert-detail summary{cursor:pointer;padding:4px 0}.prompt-expert-code{white-space:pre-wrap;overflow-wrap:anywhere;max-height:220px;overflow:auto;padding:10px;background:var(--panel-alt,#171d2a);border-radius:6px}.prompt-expert-more{margin-top:10px}.prompt-expert-voice{border-top:1px solid var(--border,#354055);padding-top:10px;margin-top:10px}.prompt-expert-voice-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:12px}.prompt-expert-voice-grid strong{font-size:12px!important}.prompt-expert-voice-grid span{font-size:12px!important}.prompt-expert-voice-line,.prompt-expert-voice-needs,.prompt-expert-voice-ok{font-size:12px!important}@media(max-width:1000px){.prompt-expert-facts{grid-template-columns:1fr}.prompt-expert-record-head>div{flex-basis:100%}}@media(max-width:600px){.prompt-expert-actions button{flex:1 1 calc(50% - 8px)}.prompt-expert-record{padding:10px}}
.prompt-expert-preflight{display:grid;gap:9px;margin-top:12px;padding:11px;border:1px solid var(--border,#354055);border-radius:8px;background:color-mix(in srgb,var(--panel-alt,#171d2a) 55%,transparent)}.prompt-expert-preflight-heading{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;flex-wrap:wrap}.prompt-expert-preflight-heading h5{margin:0;font-size:12px}.prompt-expert-preflight-heading p{margin:4px 0 0;font-size:11px;line-height:1.55;color:var(--muted,#b9c6df)}.prompt-expert-preflight-state{padding:3px 8px;border-radius:6px;border:1px solid var(--border,#354055);font-size:11px;color:var(--warning,#e7c886);white-space:nowrap}.prompt-expert-preflight-state[data-state=blocked]{color:var(--danger,#ffc2b8);border-color:color-mix(in srgb,var(--danger,#ffc2b8) 45%,var(--border,#354055))}.prompt-expert-preflight-facts{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px 12px;margin:0}.prompt-expert-preflight-facts>div{min-width:0}.prompt-expert-preflight-facts dt{font-size:11px;color:var(--muted,#b9c6df)}.prompt-expert-preflight-facts dd{margin:2px 0 0;font-size:12px;line-height:1.5;overflow-wrap:anywhere}.prompt-expert-preflight-columns{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.prompt-expert-preflight-columns>div{min-width:0}.prompt-expert-preflight-columns strong{font-size:11px}.prompt-expert-preflight-columns ul{margin:4px 0 0;padding-left:17px;font-size:11px;line-height:1.55;color:var(--muted,#b9c6df)}.prompt-expert-preflight-blocked,.prompt-expert-preflight-pending{margin:0;font-size:11px;line-height:1.6;overflow-wrap:anywhere}.prompt-expert-preflight-blocked{color:var(--danger,#ffc2b8)}.prompt-expert-preflight-pending{color:var(--warning,#e7c886)}@media(max-width:900px){.prompt-expert-preflight-facts{grid-template-columns:repeat(2,minmax(0,1fr))}}@media(max-width:600px){.prompt-expert-preflight-facts,.prompt-expert-preflight-columns{grid-template-columns:1fr}}
.prompt-expert-voice-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:7px;margin:8px 0}.prompt-expert-voice-grid>div{min-width:0;padding:7px;border:1px solid var(--border,#354055);border-radius:6px}.prompt-expert-voice-grid span{display:block;color:var(--muted,#b9c6df);font-size:10px}.prompt-expert-voice-grid strong{display:block;margin-top:3px;font-size:11px;line-height:1.45;overflow-wrap:anywhere}.prompt-expert-voice-status{padding:3px 7px;border-radius:999px;background:rgba(138,174,255,.18)}.prompt-expert-voice-status[data-status=verified]{color:#a8efc0;background:rgba(45,170,93,.18)}.prompt-expert-voice-status[data-status=stale],.prompt-expert-voice-status[data-status=invalidated]{color:#ffc2b8;background:rgba(200,68,57,.18)}.prompt-expert-voice-line,.prompt-expert-voice-needs,.prompt-expert-voice-ok{margin:3px 0!important;font-size:11px!important;line-height:1.6!important}.prompt-expert-voice-needs{color:#e7c886!important}.prompt-expert-voice-ok{color:#a8efc0!important}@media(max-width:900px){.prompt-expert-voice-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
.prompt-expert-model-evidence{display:grid;gap:8px;margin-top:10px;padding:10px;border:1px solid var(--border,#354055);border-radius:8px;min-width:0}.prompt-expert-model-evidence h5{margin:0;font-size:12px}.prompt-expert-model-submission,.prompt-expert-model-calls{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,180px),1fr));gap:6px 12px;min-width:0}.prompt-expert-model-submission strong,.prompt-expert-model-calls>strong{grid-column:1/-1;font-size:12px}.prompt-expert-model-evidence span,.prompt-expert-model-evidence li{min-width:0;font-size:12px;line-height:1.6;color:var(--muted,#b9c6df);overflow-wrap:anywhere}.prompt-expert-model-calls ul{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr));gap:8px;margin:0;padding:0;list-style:none}.prompt-expert-model-calls li{display:grid;gap:3px;min-width:0;padding:8px;border:1px solid var(--border,#354055);border-radius:6px}.prompt-expert-model-evidence p{margin:0;font-size:11px;line-height:1.55;color:var(--muted,#b9c6df);overflow-wrap:anywhere}
.prompt-expert-execution-receipt{display:grid;gap:8px;min-width:0;margin-top:10px;padding:10px;border:1px solid var(--border,#354055);border-radius:8px}.prompt-expert-execution-receipt h5{margin:0;font-size:12px}.prompt-expert-execution-receipt dl{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,180px),1fr));gap:6px 12px;margin:0}.prompt-expert-execution-receipt dl>div{min-width:0}.prompt-expert-execution-receipt dt,.prompt-expert-execution-receipt dd,.prompt-expert-execution-skills{font-size:12px;line-height:1.6;overflow-wrap:anywhere}.prompt-expert-execution-receipt dt{color:var(--muted,#b9c6df)}.prompt-expert-execution-receipt dd{margin:0}.prompt-expert-execution-skills ul{margin:3px 0 0;padding-left:18px}.prompt-expert-execution-skills span{color:var(--muted,#b9c6df)}
.prompt-expert-receipt-binding{display:grid;gap:3px;margin:0;font-size:11px;line-height:1.55;color:var(--muted,#b9c6df)}.prompt-expert-receipt-binding[data-status=conflict]{color:var(--danger,#ffc2b8)}.prompt-expert-receipt-binding[data-status=unverifiable]{color:var(--warning,#e7c886)}.prompt-expert-receipt-binding small{font-size:11px}
.prompt-expert-claude-evidence{display:grid;gap:5px;min-width:0;padding:8px;border:1px solid var(--border,#354055);border-radius:6px;font-size:11px;line-height:1.55;overflow-wrap:anywhere}.prompt-expert-claude-evidence ul{margin:2px 0 0;padding-left:18px}.prompt-expert-claude-evidence div{min-width:0}
.prompt-expert-audio{display:grid;gap:10px;min-width:0;margin-top:10px;padding:12px;border:1px solid var(--border,#354055);border-radius:8px;font-size:12px;line-height:1.65}.prompt-expert-audio-heading{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}.prompt-expert-audio-heading h5{margin:0;font-size:13px}.prompt-expert-audio-pending{padding:3px 8px;border-radius:6px;color:var(--warning,#e7c886);background:rgba(200,160,50,.12)}.prompt-expert-audio-summary,.prompt-expert-audio-roles dl{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,200px),1fr));gap:8px 14px;margin:0}.prompt-expert-audio-summary>div,.prompt-expert-audio-roles dl>div{min-width:0}.prompt-expert-audio dt{color:var(--muted,#b9c6df)}.prompt-expert-audio dd{margin:2px 0 0;overflow-wrap:anywhere}.prompt-expert-audio small{display:block;color:var(--muted,#b9c6df);overflow-wrap:anywhere}.prompt-expert-audio-plan{min-width:0;padding-top:9px;border-top:1px solid var(--border,#354055)}.prompt-expert-audio-plan summary{cursor:pointer;overflow-wrap:anywhere}.prompt-expert-audio-plan summary:focus-visible{outline:2px solid var(--primary,#8aaeff);outline-offset:3px}.prompt-expert-audio-meta{margin:6px 0 0;color:var(--muted,#b9c6df);overflow-wrap:anywhere}.prompt-expert-audio-roles{display:grid;gap:8px;list-style:none;padding:0;margin:8px 0 0}.prompt-expert-audio-roles>li{min-width:0;padding:10px;border:1px solid var(--border,#354055);border-radius:6px}.prompt-expert-audio-roles strong{display:block;margin-bottom:7px;overflow-wrap:anywhere}.prompt-expert-audio-evidence{display:grid;gap:8px;list-style:none;margin:8px 0 0;padding:0}.prompt-expert-audio-evidence li{display:grid;gap:2px;overflow-wrap:anywhere}.prompt-expert-audio-evidence span{color:var(--muted,#b9c6df)}.prompt-expert-audio-conflict{margin:0;color:var(--danger,#ffc2b8);overflow-wrap:anywhere}.prompt-expert-audio-notes{margin:0;padding-left:18px;color:var(--warning,#e7c886);overflow-wrap:anywhere}@media(max-width:600px){.prompt-expert-audio{padding:10px}.prompt-expert-audio-summary,.prompt-expert-audio-roles dl{grid-template-columns:1fr}}
.prompt-expert-claude-review,.prompt-expert-claude-optimization,.prompt-expert-claude-recommendation{display:grid;gap:10px;min-width:0;margin-top:10px;padding:12px;border:1px solid var(--border,#354055);border-radius:8px}.prompt-expert-claude-heading{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;flex-wrap:wrap}.prompt-expert-claude-heading h5{margin:0;font-size:13px}.prompt-expert-claude-heading p{margin:3px 0 0;font-size:11px;color:var(--muted,#b9c6df)}.prompt-expert-claude-score{padding:4px 10px;border-radius:6px;font-size:12px;font-weight:600;background:rgba(255,194,184,.12);color:var(--danger,#ffc2b8)}.prompt-expert-claude-score[data-approved=true]{background:rgba(168,239,192,.12);color:var(--success,#a8efc0)}.prompt-expert-claude-summary{margin:0;font-size:12px;line-height:1.65;color:var(--text,#e3ebfa);overflow-wrap:anywhere}.prompt-expert-claude-issues,.prompt-expert-claude-warnings{min-width:0}.prompt-expert-claude-issues strong,.prompt-expert-claude-warnings strong{font-size:12px}.prompt-expert-claude-issues ul,.prompt-expert-claude-warnings ul{display:grid;gap:8px;margin:6px 0 0;padding:0;list-style:none}.prompt-expert-claude-issues li{display:grid;gap:4px;padding:10px;border-left:3px solid var(--border,#354055);background:rgba(255,194,184,.06);border-radius:0 6px 6px 0;min-width:0}.prompt-expert-claude-issues li[data-severity=blocking]{border-left-color:var(--danger,#ffc2b8);background:rgba(255,194,184,.1)}.prompt-expert-claude-issues li[data-severity=high]{border-left-color:var(--warning,#e7c886)}.prompt-expert-claude-issues .issue-severity{display:inline-block;padding:2px 6px;border-radius:4px;font-size:10px;font-weight:600;background:rgba(255,194,184,.18);color:var(--danger,#ffc2b8)}.prompt-expert-claude-issues li[data-severity=high] .issue-severity{background:rgba(231,200,134,.18);color:var(--warning,#e7c886)}.prompt-expert-claude-issues .issue-category{font-size:11px;font-weight:600;color:var(--muted,#b9c6df)}.prompt-expert-claude-issues .issue-description{font-size:12px;line-height:1.6;overflow-wrap:anywhere}.prompt-expert-claude-issues small{font-size:11px;color:var(--muted,#b9c6df)}.prompt-expert-claude-warnings li{padding:8px;background:rgba(231,200,134,.06);border-radius:6px;font-size:12px;line-height:1.6;overflow-wrap:anywhere}.prompt-expert-claude-suggestions,.prompt-expert-claude-changes,.prompt-expert-optimized-prompt{margin-top:8px}.prompt-expert-claude-suggestions summary,.prompt-expert-claude-changes summary,.prompt-expert-optimized-prompt summary{cursor:pointer;font-size:12px;padding:4px 0;overflow-wrap:anywhere}.prompt-expert-claude-suggestions ul,.prompt-expert-claude-changes ul{display:grid;gap:8px;margin:8px 0 0;padding:0;list-style:none}.prompt-expert-claude-suggestions li,.prompt-expert-claude-changes li{display:grid;gap:4px;padding:10px;background:rgba(138,174,255,.06);border-radius:6px;min-width:0}.prompt-expert-claude-suggestions strong,.prompt-expert-claude-changes strong{font-size:11px;color:var(--primary,#8aaeff)}.prompt-expert-claude-suggestions li{font-size:12px;line-height:1.6;overflow-wrap:anywhere}.prompt-expert-claude-changes li{font-size:12px;line-height:1.6}.prompt-expert-claude-changes small{color:var(--muted,#b9c6df)}.prompt-expert-claude-suggestions pre{margin:6px 0 0;padding:8px;background:var(--panel-alt,#171d2a);border-radius:6px;font-size:11px;line-height:1.5;overflow:auto}.prompt-expert-optimized-prompt>div{margin-top:10px}.prompt-expert-optimized-prompt strong{display:block;margin-bottom:6px;font-size:12px}.prompt-expert-optimized-prompt pre{margin:0;padding:10px;background:var(--panel-alt,#171d2a);border-radius:6px;font-size:11px;line-height:1.6;white-space:pre-wrap;overflow-wrap:anywhere;max-height:300px;overflow:auto}.prompt-expert-recommendation-action{padding:12px;border-radius:6px;background:rgba(138,174,255,.08)}.prompt-expert-recommendation-action[data-action=manual-fix]{background:rgba(255,194,184,.08)}.prompt-expert-recommendation-action strong{display:block;font-size:13px;margin-bottom:6px}.prompt-expert-recommendation-action p{margin:0;font-size:12px;line-height:1.65;overflow-wrap:anywhere}.prompt-expert-recommendation-action ul{margin:8px 0 0;padding-left:18px;font-size:12px;line-height:1.6;color:var(--muted,#b9c6df)}
</style>
