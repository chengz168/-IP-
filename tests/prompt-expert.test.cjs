const test=require('node:test');
const assert=require('node:assert/strict');
const {
 PROMPT_EXPERT_VERSION,PROMPT_COMPILATION_VERSION,STAGES,STAGE_CONTRACTS,
 compilePromptExpert,reviewPromptExpert,rebindPromptExpertPrompt,qualityGate,markPromptExpertStale,rollbackPromptExpert,
 promptFingerprint
}=require('../server/prompt-expert.cjs');

function input(overrides={}){
 return {
  stage:'video',route:'story',
  model:{protocol:'comfy-h3',name:'minimax_h3_ref2va_pruned_int8_convrot.safetensors',revision:'local-test'},
  sourceSnapshot:{sourceHash:'a'.repeat(64),assetIds:['asset-character','asset-scene']},
  systemPreset:{id:'story-video-system',version:'2026-11-30',rules:['保持角色、场景和道具连续'],negative:['字幕、水印、重影、主体漂移']},
  projectOverride:{rules:['只制作当前镜头，不重演前后剧情'],negative:['额外人物、分屏']},
  prompt:{
   system:'你是视频提示词专家。',
   user:'integrated_multimodal_description：单一连续镜头，主体从起始状态完成一个主要动作并到达结束状态。\noverall_soundscape：保留自然环境声。\nnon_diegetic_music：N/A',
   negative:'字幕、水印、重影、主体漂移',
   compiled:'integrated_multimodal_description：单一连续镜头，主体从起始状态完成一个主要动作并到达结束状态。\noverall_soundscape：保留自然环境声。\nnon_diegetic_music：N/A'
  },
  promptCompilerVersion:8,
  ...overrides
 };
}

test('阶段契约覆盖全部生产阶段并保留现有编译器版本',()=>{
 assert.deepEqual(STAGES,['parse','rewrite','episodes','shots','assets','image','video','voice','edit','cover','metadata']);
 assert.equal(PROMPT_EXPERT_VERSION,'prompt-expert-v1');
 assert.equal(PROMPT_COMPILATION_VERSION,'prompt-compilation-v1');
 for(const stage of STAGES){assert.ok(STAGE_CONTRACTS[stage]);assert.ok(STAGE_CONTRACTS[stage].requiredInputs.length);}
});

test('编译同时输出可追溯的 promptCompilation 与完整 promptExpertReview',()=>{
 const out=compilePromptExpert(input());
 assert.equal(out.promptCompilation.version,PROMPT_COMPILATION_VERSION);
 assert.equal(out.promptCompilation.promptExpertVersion,PROMPT_EXPERT_VERSION);
 assert.equal(out.promptCompilation.stage,'video');
 assert.equal(out.promptCompilation.model.name,input().model.name);
 assert.equal(out.promptCompilation.sourceSnapshot.sourceHash,'a'.repeat(64));
 assert.equal(out.promptExpertReview.version,'prompt-expert-review-v1');
 assert.equal(out.promptExpertReview.systemPreset.authoritative,true);
 assert.equal(out.promptExpertReview.projectOverride.mode,'additive-only');
 assert.equal(out.promptExpertReview.qualityGate.qualityAccepted,false);
 assert.match(out.promptCompilation.prompt.compiled,/系统提示词专家规则/);
 assert.match(out.promptCompilation.prompt.compiled,/本项目追加要求/);
});

test('项目覆盖只能追加，不能覆盖系统预设或注入敏感字段',()=>{
 const out=compilePromptExpert(input({systemPreset:{id:'authoritative',rules:['系统规则'],negative:['系统负面']},projectOverride:{rules:['项目规则'],systemPreset:'evil',endpoint:'http://secret',apiKey:'secret'}}));
 assert.equal(out.promptExpertReview.systemPreset.authoritative,true);
 assert.deepEqual(out.promptExpertReview.systemPreset.rules,['系统规则']);
 assert.deepEqual(out.promptExpertReview.projectOverride.rules,['项目规则']);
 assert.deepEqual(out.promptExpertReview.projectOverride.ignoredKeys,['apiKey','endpoint','systemPreset']);
 assert.doesNotMatch(JSON.stringify(out),/http:\/\/secret|"secret"/);
});

test('媒体阶段缺来源、缺模型或缺负面约束时不能标记为质量通过',()=>{
 const missingSource=compilePromptExpert(input({sourceSnapshot:{}}));
 assert.equal(missingSource.promptExpertReview.qualityGate.status,'rejected');
 assert.match(missingSource.promptExpertReview.qualityGate.issues.join(' '),/来源哈希|资产ID/);
 const missingModel=compilePromptExpert(input({model:{}}));
 assert.match(missingModel.promptExpertReview.qualityGate.issues.join(' '),/模型名称/);
 const missingNegative=compilePromptExpert(input({prompt:{...input().prompt,negative:''},systemPreset:{id:'s',rules:['系统规则'],negative:[]},projectOverride:{}}));
 assert.match(missingNegative.promptExpertReview.qualityGate.issues.join(' '),/负面约束/);
});

test('生成前的结构建议进入模型审核，阻断项和失败媒体检查仍拒绝',()=>{
 const {assertPromptExpertTransition}=require('../server/prompt-expert-bridge.cjs');
 const compiled=compilePromptExpert(input({
  stage:'rewrite',
  prompt:{system:'使用自然口语。',user:'请编辑这段文案。'}
 }));
 const review={...compiled.promptExpertReview,promptCompilation:compiled.promptCompilation};
 assert.equal(review.qualityGate.blocking,false);
 assert(review.qualityGate.issues.some(issue=>issue.includes('输出格式')));
 assert.doesNotThrow(()=>assertPromptExpertTransition(review,{phase:'generation'}));
 assert.throws(()=>assertPromptExpertTransition(review,{phase:'acceptance'}),/质量门禁/);
 const video=compilePromptExpert(input()).promptExpertReview;
 const failed=reviewPromptExpert(video,{modelExecuted:true,outputSha256:'b'.repeat(64),mediaChecks:[{label:'主体连续',passed:false}],manualReview:true});
 assert.equal(failed.status,'rejected');
 assert.equal(failed.qualityGate.passed,false);
});

test('真实模型、输出哈希、媒体检查和人工复核全部完成后才能通过质量门禁',()=>{
 const base=compilePromptExpert(input()).promptExpertReview;
 const reviewed=reviewPromptExpert(base,{modelExecuted:true,outputSha256:'b'.repeat(64),mediaChecks:[{label:'主体连续',passed:true},{label:'时长',passed:true}],manualReview:true});
 assert.equal(reviewed.status,'accepted');
 assert.equal(reviewed.qualityGate.passed,true);
 assert.equal(reviewed.qualityGate.qualityAccepted,true);
});

test('输入来源、模型、提示词或项目覆盖变化会标记 stale，不能复用旧审计',()=>{
 const base=compilePromptExpert(input()).promptExpertReview;
 const changed=markPromptExpertStale(base,input({model:{protocol:'comfy-h3',name:'another-model'}}));
 assert.equal(changed.stale,true);
 assert.equal(changed.status,'stale');
 assert.match(changed.staleReason,/变化/);
 const same=markPromptExpertStale(base,input());
 assert.equal(same.stale,false);
});

test('回滚保留旧记录ID并生成新的编译记录，不覆盖旧审计',()=>{
 const base=compilePromptExpert(input()).promptExpertReview;
 const rolled=rollbackPromptExpert(base,input({projectOverride:{rules:['修复后的规则']}}));
 assert.notEqual(rolled.promptExpertReview.id,base.id);
 assert.equal(rolled.promptExpertReview.rollbackOf,base.id);
 assert.equal(rolled.promptExpertReview.projectOverride.rules[0],'修复后的规则');
});

test('提示词指纹对对象键顺序稳定，敏感服务地址不进入指纹',()=>{
 const a=input({model:{name:'m',protocol:'ollama'},projectOverride:{rules:['a','b']}});
 const b=input({model:{protocol:'ollama',name:'m'},projectOverride:{rules:['a','b'],endpoint:'x'}});
 assert.equal(promptFingerprint(a),promptFingerprint(b));
});

test('仅结构编译不会冒充真实模型执行或人工内容质量通过',()=>{
 const gate=qualityGate({stage:'video',route:'story',model:{name:'m'},source:{sourceHash:'a'},requirements:STAGE_CONTRACTS.video,systemPreset:{rules:[],negative:['重影']},projectOverride:{negative:[]}}, {system:'',user:'integrated_multimodal_description overall_soundscape non_diegetic_music',negative:'重影',compiled:'integrated_multimodal_description overall_soundscape non_diegetic_music'},{});
 assert.equal(gate.passed,false);
 assert.equal(gate.qualityAccepted,false);
 assert.match(gate.needs.join(' '),/真实输出哈希|模型真实执行|人工质量复核/);
});

test('最终执行提示词重绑定后审核记录与实际模型文本保持一致',()=>{
 const base=compilePromptExpert(input());
 const final='For the target video, at 0.00 seconds, establish the referenced subject.\n\nintegrated_multimodal_description: one continuous shot with one visible action.\n\noverall_soundscape: natural ambience only.\n\nnon_diegetic_music: N/A';
 const rebound=rebindPromptExpertPrompt(base.promptExpertReview,final);
 assert.equal(rebound.promptCompilation.executionBinding.compiledPrompt,final);
 assert.equal(rebound.promptExpertReview.executionBinding.compiledPrompt,final);
 assert.match(rebound.promptExpertReview.prompt.compiled,/integrated_multimodal_description/);
 assert.equal(rebound.promptCompilation.executionBinding.compiledPromptHash.length,64);
 assert.equal(rebound.promptExpertReview.promptCompilation.executionBinding.compiledPromptHash.length,64);
 assert.equal(rebound.promptExpertReview.status,'proposed');
});
