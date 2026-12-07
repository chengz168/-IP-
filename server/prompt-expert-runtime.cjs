const {
  reviewWithClaudeExpert,
  mergeClaudeReviewIntoQualityGate
}=require('./prompt-expert.cjs');

/**
 * 生成前调用提示词专家。
 *
 * 这里的 review 角色由设置页决定，默认可配置为 Gemini；函数名沿用
 * Claude 提示词专家模块的历史接口，避免破坏已有运行记录和兼容协议。
 */
async function preflightPromptExpert({providers,stage,promptExpertReview,settings,ctx={}}={}){
  if(!promptExpertReview||typeof promptExpertReview!=='object'){
    throw Error('缺少提示词专家编译记录，已停止提交');
  }
  const reviewSettings=settings?.review;
  if(settings?.enabled!==true||!reviewSettings?.model){
    return {promptExpertReview,audit:null};
  }

  const audit=await reviewWithClaudeExpert(
    providers,
    {...promptExpertReview,stage:stage||promptExpertReview.stage},
    {...ctx,textRolesSnapshot:settings},
    {autoOptimize:false,autoApply:false}
  );
  const merged=mergeClaudeReviewIntoQualityGate(promptExpertReview,audit);
  const recommendation=audit.recommendation?.action;
  if(recommendation!=='approve'||merged.qualityGate?.blocking===true){
    const blocking=merged.qualityGate?.blockingIssues||[];
    const reason=blocking.length?blocking.join('；'):audit.review?.review?.summary||'提示词需要人工复核';
    const error=Error('提示词专家审查未通过：'+reason);
    error.evidence={promptExpertReview:merged,claudeAudit:audit};
    throw error;
  }
  return {promptExpertReview:merged,audit};
}

module.exports={preflightPromptExpert};
