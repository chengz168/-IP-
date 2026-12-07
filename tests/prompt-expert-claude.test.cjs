const assert=require('node:assert/strict');
const {test}=require('node:test');
const {reviewPromptWithClaude,optimizePromptWithClaude,runClaudeExpertWorkflow,claudeReviewToQualityGate,STAGE_REVIEW_GUIDELINES}=require('../server/prompt-expert-claude.cjs');
const {compilePromptExpert,STAGE_CONTRACTS}=require('../server/prompt-expert.cjs');

// 模拟 providers
function createMockProviders(mockResponse){
 return {
  text:async (system,user,ctx,options)=>{
   return {
    text:JSON.stringify(mockResponse),
    returnedModel:'claude-sonnet-4-20250514',
    requestId:'test-req-'+Date.now(),
    usage:{prompt_tokens:100,completion_tokens:200,total_tokens:300},
    request:{model:'claude-sonnet-4-20250514',protocol:'anthropic'}
   };
  }
 };
}

test('Claude 提示词专家 - 审查文案改写阶段',async ()=>{
 const mockReview={
  issues:[
   {id:'missing-fact-constraint',severity:'blocking',category:'事实保真',description:'缺少"不得新增事实"的明确约束',location:'system'},
   {id:'weak-negative-protection',severity:'high',category:'否定条款',description:'缺少否定条款保护机制',location:'user'}
  ],
  warnings:[
   {id:'length-guidance',description:'字数目标与原文差异较大，建议说明如何展开'}
  ],
  suggestions:[
   {target:'system',description:'在系统提示词中明确添加"不得新增原文没有的事实、参数、功效或体验"',example:'原文中的对象、动作、数字必须完整保留，不得添加原文没有的信息'},
   {target:'user',description:'添加否定条款保护说明'}
  ],
  score:65,
  approved:false,
  summary:'提示词存在事实保真风险，需要加强约束'
 };

 const providers=createMockProviders(mockReview);
 const promptRecord={
  stage:'rewrite',
  route:'story-rewrite',
  model:{name:'qwen3-70b',protocol:'ollama'},
  sourceSnapshot:{sourceHash:'test-hash'},
  systemPreset:{id:'rewrite-system-v1',rules:['保留原文结构'],negative:[]},
  projectOverride:{rules:[],style:''},
  prompt:{
   system:'你是文案改写专家。',
   user:'请将以下原文改写为500字口播稿。',
   negative:''
  }
 };

 const result=await reviewPromptWithClaude(providers,'rewrite',promptRecord);

 assert.equal(result.version,'prompt-expert-claude-v1');
 assert.equal(result.stage,'rewrite');
 assert.equal(result.claudeModel,'claude-sonnet-4-20250514');
 assert.equal(result.review.score,65);
 assert.equal(result.review.approved,false);
 assert.equal(result.review.issues.length,2);
 assert.equal(result.review.issues[0].severity,'blocking');
});

test('Claude审核回执只保存实际请求摘要和历史编译来源',async ()=>{
 const {createHash}=require('node:crypto');
 const review={issues:[],warnings:[],suggestions:[],score:92,approved:true,summary:'规则齐备'};
 const requestHash='a'.repeat(64),sourceSkills=['h3-motion-source','reference-alignment'];
 let submitted;
 const providers={
  text:async(system,user,_ctx,options)=>{
   submitted={system,user,options};
   const promptHash=options.promptAudit
    ?createHash('sha256').update(JSON.stringify({system,user,schema:options.schema})).digest('hex')
    :'';
   return {
    text:JSON.stringify(review),returnedModel:'audit-model',requestId:'audit-request',
    request:{model:'audit-model',protocol:'anthropic'},
    modelExecution:{requestHash,...(promptHash?{promptSource:{
     ...options.promptAudit,promptHash
    }}:{})}
   };
  }
 };
 const promptRecord={
  stage:'video',
  sourceSnapshot:{skillIds:sourceSkills},
  prompt:{
   system:'视频提示词编译器 v7',user:'只审查当前镜头。不要生成内容。',negative:'',
   compiled:'历史实际视频提示词',compilerVersion:'video-prompt-v7'
  }
 };

 const result=await reviewPromptWithClaude(providers,'video',promptRecord);
 const promptHash=createHash('sha256')
  .update(JSON.stringify({system:submitted.system,user:submitted.user,schema:submitted.options.schema}))
  .digest('hex');
 const auditSkills=[];
 assert.deepEqual({
  requestHash:result.requestHash||'',
  promptHash:result.promptHash||'',
  promptCompilerVersion:result.promptCompilerVersion||'',
  skillSources:result.skillSources||[]
 },{
  requestHash,promptHash,promptCompilerVersion:'video-prompt-v7',skillSources:auditSkills
 });
 assert.deepEqual(submitted.options.promptAudit,{
  compilerVersion:'video-prompt-v7',skills:auditSkills,stage:'prompt-expert-review'
 });
 assert(submitted.user.includes(promptRecord.prompt.user));
 assert.equal(JSON.stringify(result).includes(promptRecord.prompt.user),false);
});

test('提示词预审向 Claude 发送受支持的 JSON 契约，并在本地拦截越界分数',async ()=>{
 const promptRecord={prompt:{system:'保留全部事实。',user:'写一段中文科普。',negative:''}};
 const review={issues:[],warnings:[],suggestions:[],score:92,approved:true,summary:'规则齐备'};
 const providers={
  text:async (_system,_user,_ctx,{schema})=>{
   assert.equal(schema.additionalProperties,false);
   for(const key of ['issues','warnings','suggestions']){
    assert.equal(schema.properties[key].items.additionalProperties,false);
   }
   assert.deepEqual(schema.properties.score,{type:'integer',description:'质量评分，取 0 到 100 的整数'});
   return {text:JSON.stringify(review),finishReason:'end_turn'};
  }
 };
 assert.equal((await reviewPromptWithClaude(providers,'rewrite',promptRecord)).review.score,92);
 review.score=101;
 await assert.rejects(reviewPromptWithClaude(providers,'rewrite',promptRecord),/审查结果格式不完整/);
});

test('Claude 提示词专家 - 审查分镜设计阶段',async ()=>{
 const mockReview={
  issues:[
   {id:'missing-required-sections',severity:'blocking',category:'结构完整性',description:'缺少"主体、起始状态、主要动作、结束状态"四要素',location:'system'}
  ],
  warnings:[],
  suggestions:[
   {target:'system',description:'明确要求每个镜头必须包含：主体、起始状态、主要动作、结束状态'}
  ],
  score:55,
  approved:false,
  summary:'缺少阶段必需章节，不符合分镜设计契约'
 };

 const providers=createMockProviders(mockReview);
 const promptRecord={
  stage:'shots',
  route:'story-shots',
  model:{name:'qwen3-70b'},
  sourceSnapshot:{sourceHash:'test-hash'},
  systemPreset:{id:'shots-system-v1',rules:[],negative:[]},
  projectOverride:{rules:[],style:''},
  prompt:{
   system:'你是分镜设计专家。',
   user:'请为以下脚本设计分镜。',
   negative:''
  }
 };

 const result=await reviewPromptWithClaude(providers,'shots',promptRecord);

 assert.equal(result.stage,'shots');
 assert.equal(result.review.issues.length,1);
 assert.equal(result.review.issues[0].severity,'blocking');
 assert.ok(result.review.issues[0].description.includes('主体'));
});

test('Claude 提示词专家 - 优化提示词',async ()=>{
 const mockOptimization={
  optimized:{
   system:'你是文案改写专家。任务是将用户提供的原文改写为自然、准确的口播稿件。\n\n事实保留：\n1、原文中的对象、动作、数字、型号必须完整保留\n2、不得新增原文没有的事实、参数、功效或体验',
   user:'请将下列原文改写为约500字口播文案。\n\n原文中的否定、条件、范围必须完整保留，不得反转。\n\n原文：...',
   negative:'不能添加标题、不能添加创作说明'
  },
  changes:[
   {target:'system',change:'添加"不得新增事实"约束',reason:'修复阻断性问题：缺少事实保真约束'},
   {target:'user',change:'添加否定条款保护说明',reason:'防止否定条款被反转'}
  ],
  summary:'已修复2个阻断性问题，强化了事实保真和否定条款保护'
 };

 const mockProviders=createMockProviders(mockOptimization);
 const providers={
  text:async (system,user,ctx,options)=>{
   assert.equal(options.role,'review');
   const {schema}=options;
   for(const objectSchema of [schema,schema.properties.optimized,schema.properties.changes.items]){
    assert.equal(objectSchema.additionalProperties,false,'Claude 严格输出要求每个对象明确禁止额外字段');
   }
   return mockProviders.text(system,user,ctx,options);
  }
 };
 const promptRecord={
  stage:'rewrite',
  prompt:{system:'你是文案改写专家。',user:'请改写。',negative:''}
 };
 const claudeReview={
  requestId:'test-review-123',
  review:{
   issues:[{id:'test',severity:'blocking',description:'缺少约束'}],
   suggestions:[{target:'system',description:'添加约束'}]
  }
 };

 const result=await optimizePromptWithClaude(providers,'rewrite',promptRecord,claudeReview);

 assert.equal(result.version,'prompt-expert-claude-v1');
 assert.equal(result.stage,'rewrite');
 assert.ok(result.optimization.optimized.system.includes('不得新增'));
 assert.equal(result.optimization.changes.length,2);
});

test('Claude 提示词专家 - 完整工作流（需要优化）',async ()=>{
 const mockReview={
  issues:[{id:'test',severity:'blocking',category:'事实保真',description:'缺少约束',location:'system'}],
  warnings:[],
  suggestions:[{target:'system',description:'添加约束'}],
  score:60,
  approved:false,
  summary:'需要优化'
 };
 const mockOptimization={
  optimized:{system:'优化后的系统提示词',user:'优化后的用户请求',negative:'优化后的负面约束'},
  changes:[{target:'system',change:'添加约束',reason:'修复问题'}],
  summary:'已优化'
 };

 let callCount=0;
 const providers={
  text:async ()=>{
   callCount++;
   const response=callCount===1?mockReview:mockOptimization;
   return {
    text:JSON.stringify(response),
    returnedModel:'claude-sonnet-4-20250514',
    requestId:'test-'+callCount,
    usage:{prompt_tokens:100,completion_tokens:200},
    request:{model:'claude-sonnet-4-20250514',protocol:'anthropic'}
   };
  }
 };

 const promptRecord={
  stage:'rewrite',
  prompt:{system:'原系统提示词',user:'原用户请求',negative:''}
 };

 const result=await runClaudeExpertWorkflow(providers,'rewrite',promptRecord,{},{autoOptimize:true,autoApply:false});

 assert.equal(result.stage,'rewrite');
 assert.ok(result.review);
 assert.ok(result.optimization);
 assert.equal(result.recommendation.action,'review-optimization');
 assert.equal(callCount,2); // 审查 + 优化
});

test('Claude 提示词专家 - 完整工作流（无需优化）',async ()=>{
 const mockReview={
  issues:[],
  warnings:[],
  suggestions:[],
  score:85,
  approved:true,
  summary:'提示词质量良好'
 };

 const providers=createMockProviders(mockReview);
 const promptRecord={
  stage:'rewrite',
  prompt:{system:'高质量系统提示词',user:'高质量用户请求',negative:'完整负面约束'}
 };

 const result=await runClaudeExpertWorkflow(providers,'rewrite',promptRecord,{},{autoOptimize:true});

 assert.equal(result.recommendation.action,'approve');
 assert.equal(result.recommendation.score,85);
 assert.equal(result.optimization,null); // 无需优化
});

test('Claude 审查结果转换为质量门禁格式',()=>{
 const claudeReview={
  version:'prompt-expert-claude-v1',
  stage:'rewrite',
  claudeModel:'claude-sonnet-4-20250514',
  requestId:'test-123',
  reviewedAt:'2026-12-02T12:00:00.000Z',
  usage:{prompt_tokens:100,completion_tokens:200},
  review:{
   issues:[
    {id:'issue-1',severity:'blocking',category:'事实保真',description:'缺少约束',location:'system'},
    {id:'issue-2',severity:'high',category:'结构',description:'结构不清晰'}
   ],
   warnings:[
    {id:'warn-1',description:'建议优化表达'}
   ],
   suggestions:[],
   score:65,
   approved:false,
   summary:'需要优化'
  }
 };

 const gate=claudeReviewToQualityGate(claudeReview);

 assert.equal(gate.version,'claude-quality-gate-v1');
 assert.equal(gate.status,'rejected');
 assert.equal(gate.passed,false);
 assert.equal(gate.blocking,true);
 assert.equal(gate.checks.length,4); // 1个总体检查 + 2个issue + 1个warning
 assert.equal(gate.blockingIssues.length,1);
 assert.equal(gate.blockingIssues[0],'缺少约束');
 assert.equal(gate.score,65);
 assert.equal(gate.claudeReview.model,'claude-sonnet-4-20250514');
});

test('阶段审查指南完整性',()=>{
 const supportedStages=['rewrite','shots','image','video','voice'];
 for(const stage of supportedStages){
  assert.ok(STAGE_REVIEW_GUIDELINES[stage],'阶段 '+stage+' 缺少审查指南');
  assert.ok(Array.isArray(STAGE_REVIEW_GUIDELINES[stage].focus),'focus 必须是数组');
  assert.ok(Array.isArray(STAGE_REVIEW_GUIDELINES[stage].commonIssues),'commonIssues 必须是数组');
 }
});

test('Claude 批准提示词后仍保留原门禁待办，不冒充质量通过',()=>{
 const {mergeClaudeReviewIntoQualityGate}=require('../server/prompt-expert.cjs');
 const {promptExpertReview}=compilePromptExpert({stage:'rewrite',route:'general',model:{name:'test-model'},prompt:{system:'事实保留\n输出格式',user:'请改写以下原文'}});
 const claudeResult={
  review:{version:'prompt-expert-claude-v1',stage:'rewrite',claudeModel:'test-reviewer',requestId:'req-1',usage:null,reviewedAt:'2026-12-02T12:00:00.000Z',review:{issues:[],warnings:[],suggestions:[],score:92,approved:true,summary:'提示词结构完整'}},
  optimization:null,
  recommendation:{action:'approve',reason:'ok',score:92}
 };
 const merged=mergeClaudeReviewIntoQualityGate(promptExpertReview,claudeResult);
 assert.ok(promptExpertReview.qualityGate.needs.length>0,'原门禁应存在待办');
 assert.notEqual(merged.qualityGate.status,'accepted');
 assert.equal(merged.qualityGate.passed,false);
 assert.equal(merged.qualityGate.qualityAccepted,false);
 assert.deepEqual(merged.qualityGate.needs,promptExpertReview.qualityGate.needs);
 assert.equal(merged.qualityGate.claudeScore,92);
});

test('Claude 评分偏低但没有问题和建议时，工作流不因优化结果为空而崩溃',async ()=>{
 const providers=createMockProviders({issues:[],warnings:[],suggestions:[],score:60,approved:false,summary:'评分偏低但未给出具体问题'});
 const result=await runClaudeExpertWorkflow(providers,'rewrite',{stage:'rewrite',prompt:{system:'系统提示词',user:'用户请求',negative:''}},{},{autoOptimize:true,autoApply:false});
 assert.equal(result.optimization,null);
 assert.equal(result.recommendation.action,'review-optimization');
 assert.equal(result.recommendation.optimizedPrompt,null);
});

test('审核明确拒绝时，即使分数较高也不能推荐通过', async ()=>{
 const providers=createMockProviders({issues:[],warnings:[],suggestions:[],score:90,approved:false,summary:'须人工确认'});
 const result=await runClaudeExpertWorkflow(providers,'rewrite',{prompt:{user:'核对原稿'}});
 assert.equal(result.recommendation.action,'manual-fix');
});

test('审核拒绝已截断的响应以及缺字段的 JSON', async ()=>{
 const review={issues:[],warnings:[],suggestions:[],score:90,approved:true,summary:'规则齐备'};
 const prompt={prompt:{user:'检查提示词'}};
 const providers=createMockProviders(review),original=providers.text;
 providers.text=async (...args)=>({...await original(...args),finishReason:'length'});
 await assert.rejects(reviewPromptWithClaude(providers,'shots',prompt),/截断/);
 const {issues,...incomplete}=review;
 await assert.rejects(reviewPromptWithClaude(createMockProviders(incomplete),'shots',prompt),/格式/);
});
