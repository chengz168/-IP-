const test=require('node:test');
const assert=require('node:assert/strict');
const {compilePromptExpert}=require('../server/prompt-expert.cjs');

function record(){
  return compilePromptExpert({
    stage:'rewrite',
    route:'general',
    model:{name:'doubao-unit',protocol:'compatible',revision:'v1'},
    sourceSnapshot:{sourceHash:'source-1'},
    prompt:{
      system:'保留事实，不新增事实。',
      user:'请改写原文。',
      negative:'不得改变数字和否定条款。'
    }
  }).promptExpertReview;
}

function providers(response){
  const calls=[];
  return {
    calls,
    text:async(system,user,ctx,options)=>{
      calls.push({system,user,ctx,options});
      return {
        text:JSON.stringify(response),
        returnedModel:'gemini-unit',
        requestId:'review-1',
        usage:{prompt_tokens:10,completion_tokens:20},
        request:{model:'gemini-unit',protocol:'compatible'}
      };
    }
  };
}

const approved={
  issues:[],warnings:[],suggestions:[],score:92,approved:true,summary:'提示词结构完整'
};

test('连接实测只使用已配置审核角色，分别验证普通和结构化回包', async t=>{
  const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'text-role-probe-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const service=require('./support/licensed-service.cjs').createService(root);
  const config=service.providers.config();
  config.textRoles={enabled:true,review:{protocol:'compatible',model:'gemini-probe',baseUrl:'https://review.invalid/v1'}};
  const calls=[];
  service.providers.text=async(_system,user,_ctx,options)=>{
    calls.push(options);
    assert.doesNotMatch(user,/草稿|音色/);
    return {text:options.schema?'{"ok":true}':'OK',request:{model:'gemini-probe',protocol:'compatible',fallback:false},returnedModel:'gemini-probe-resolved',requestId:'probe-id'};
  };
  for(const format of ['plain','structured']){
    const result=await service.invoke('testConnection',{role:'review',format});
    assert.equal(result.connected,true);
    assert.equal(result.requestedModel,'gemini-probe');
    assert.equal(result.returnedModel,'gemini-probe-resolved');
  }
  assert.equal(calls[0].schema,undefined);
  assert.equal(calls[1].schema.required[0],'ok');
  assert(calls.every(call=>call.role==='review'));
  await assert.rejects(service.invoke('testConnection',{role:'copy',format:'plain'}),/未配置/);
  assert.equal(calls.length,2);

  service.providers.text=async()=>{throw Error('模型服务返回HTTP 404');};
  assert.deepEqual(await service.invoke('testConnection',{role:'review',format:'plain'}),{
    role:'review',format:'plain',requestedModel:'gemini-probe',protocol:'compatible',connected:false,httpStatus:404
  });
  service.providers.text=async()=>({text:'{"ok":true,"extra":"不符合约定"}',request:{fallback:false}});
  const invalid=await service.invoke('testConnection',{role:'review',format:'structured'});
  assert.equal(invalid.connected,false);
  assert.equal(Object.hasOwn(invalid,'text'),false);
});

test('生成前提示词门禁调用审核角色并保存真实模型回执',async()=>{
  const {preflightPromptExpert}=require('../server/prompt-expert-runtime.cjs');
  const p=providers(approved),original=record();
  const result=await preflightPromptExpert({
    providers:p,
    stage:'rewrite',
    promptExpertReview:original,
    settings:{enabled:true,review:{protocol:'compatible',model:'gemini-unit'}},
    ctx:{textRolesSnapshot:{enabled:true,review:{protocol:'compatible',model:'gemini-unit'}}}
  });
  assert.equal(p.calls.length,1);
  assert.equal(p.calls[0].options.role,'review');
  assert.equal(result.promptExpertReview.claudeReview.model,'gemini-unit');
  assert.equal(result.promptExpertReview.qualityGate.claudeScore,92);
  assert.equal(result.promptExpertReview.qualityGate.passed,false,'模型审核不能替代真实输出验收');
  assert.equal(result.audit.recommendation.action,'approve');
});

test('生成前提示词门禁拒绝阻断问题并保留审查证据',async()=>{
  const {preflightPromptExpert}=require('../server/prompt-expert-runtime.cjs');
  const p=providers({
    issues:[{id:'fact',severity:'blocking',description:'缺少事实边界'}],
    warnings:[],suggestions:[],score:40,approved:false,summary:'存在阻断问题'
  });
  await assert.rejects(
    preflightPromptExpert({
      providers:p,
      stage:'rewrite',
      promptExpertReview:record(),
      settings:{enabled:true,review:{protocol:'compatible',model:'gemini-unit'}},
      ctx:{textRolesSnapshot:{enabled:true,review:{protocol:'compatible',model:'gemini-unit'}}}
    }),
    error=>{
      assert.match(error.message,/提示词专家审查未通过/);
      assert.equal(error.evidence.promptExpertReview.claudeReview.model,'gemini-unit');
      return true;
    }
  );
});

test('正文预审保留已批准的中等建议，明确拒绝或重大事实问题仍拦截',async()=>{
  const {preflightPromptExpert}=require('../server/prompt-expert-runtime.cjs');
  const issue={id:'style',severity:'medium',category:'表达',description:'开头可以更简洁'};
  const input={stage:'rewrite',promptExpertReview:record(),settings:{enabled:true,review:{model:'gemini-unit'}}};
  const result=await preflightPromptExpert({...input,providers:providers({...approved,issues:[issue]})});
  assert.equal(result.audit.recommendation.action,'approve');
  assert.equal(result.promptExpertReview.qualityGate.blocking,false);
  assert.equal(result.promptExpertReview.qualityGate.passed,false);
  assert.equal(result.promptExpertReview.claudeReview.review.issues[0].description,issue.description);
  assert.equal(result.promptExpertReview.qualityGate.checks.find(check=>check.id==='claude-issue-style').passed,true);
  for(const response of [
    {...approved,approved:false,issues:[issue]},
    {...approved,issues:[{...issue,severity:'high',description:'允许新增未核实的商品结论'}]},
    {...approved,issues:[{...issue,severity:'blocking',description:'要求反转否定条款'}]}
  ]){
    await assert.rejects(preflightPromptExpert({...input,providers:providers(response)}),/提示词专家审查未通过/);
  }
});

test('提示词审核角色关闭或未配置时不调用模型并保留原记录',async()=>{
  const {preflightPromptExpert}=require('../server/prompt-expert-runtime.cjs');
  const p=providers(approved),original=record();
  const result=await preflightPromptExpert({
    providers:p,
    stage:'rewrite',
    promptExpertReview:original,
    settings:{enabled:false,review:{protocol:'compatible',model:'gemini-unit'}},
    ctx:{}
  });
  assert.equal(p.calls.length,0);
  assert.strictEqual(result.promptExpertReview,original);
  assert.equal(result.audit,null);
});
