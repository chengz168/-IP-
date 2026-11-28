const test=require('node:test'),assert=require('node:assert/strict');
test('拦截真实实测中非相邻重复凑字数和半句结尾',async()=>{
 const {rewriteIntegrityIssues}=await import('../server/rewrite-integrity.mjs');
 const text='两只猫在盆里跑跳，脚掌踩得深不见底。有人问厚度够不够，其实看这厚度，它们根本刨不到底。对比单猫用量，多猫家庭直接上二十斤更稳妥。画面里猫砂结团硬实，铲起来不粘盆，正好回应大家关心的用量问题。这厚度确实足够，多猫家庭直接上二十斤更稳妥。画面里猫砂结团硬实，铲起来不粘盆，正好回应大家关心的用量问题。两只猫在盆里跑跳，脚掌踩得深不见底，有人问厚度够不够，其实看这厚度，它们根本刨不到底。对比单猫用量，多猫家庭直接上二十斤更稳';
 const issues=rewriteIntegrityIssues(text);assert(issues.some(s=>s.includes('重复句')));assert(issues.some(s=>s.includes('半句话')));
});
test('完整但不同的说明不因为共有商品名、数字或短排比被拒绝',async()=>{
 const {rewriteIntegrityIssues}=await import('../server/rewrite-integrity.mjs');
 assert.deepEqual(rewriteIntegrityIssues('先看猫砂盆中的厚度。再看猫砂铲里的结团状态。最后核对用量与适用条件。'),[]);
 assert.deepEqual(rewriteIntegrityIssues('“先看厚度，再看结团。”'),[]);
 assert(rewriteIntegrityIssues('尚未完成',{finishReason:'length'}).some(s=>s.includes('长度限制')));
});
test('重复和截断问题进入最终拒绝信号，不自动裁切重复句伪造完整输出',async()=>{
 const {generateRewrite}=await import('../server/rewrite-generation.mjs'),{assessRewrite}=await import('../server/copy-quality.mjs');
 const repeated='画面里猫砂结团硬实，铲起来不粘盆，正好回应大家关心的用量问题。'.repeat(3);
 const input={fields:{sourceText:'画面里猫砂结团硬实，铲起来不粘盆。',wordLimit:repeated.length},template:{content:'保留事实'},generation:{protocol:'ollama',model:'fixture'}};
 let calls=0;const result=await generateRewrite({text:async()=>({text:++calls===1?repeated:JSON.stringify({p1:repeated})})},input,{});
 assert.equal(calls,3);assert.equal(result.attempts[0].text,repeated);assert.equal(result.attempts[1].rawText,JSON.stringify({p1:repeated}));assert.equal(result.attempts[1].segmentRepair.applied,false);assert.equal(result.text,input.fields.sourceText);assert.equal(assessRewrite(input.fields.sourceText,result.text,repeated.length,input.template,result.assembly).status,'rejected');
});
test('正文分段协议逐段检查，不将完整末段当作此前半句已经完成',async()=>{
 const {rewriteIntegrityIssues}=await import('../server/rewrite-integrity.mjs');
 const issues=rewriteIntegrityIssues('先看盆里厚度，而后\n再看铲起的结团。',{paragraphs:['先看盆里厚度，而后','再看铲起的结团。']});assert(issues.some(s=>s.includes('第1段')));
 assert.deepEqual(rewriteIntegrityIssues('先看盆里厚度。\n再看铲起的结团。',{paragraphs:['先看盆里厚度。','再看铲起的结团。']}),[]);
});

test('有限安抚词拒绝新增，来源已有同词不被误拒',async()=>{
 const {rewriteIntegrityIssues}=await import('../server/rewrite-integrity.mjs');
 for(const phrase of ['放心','不用担心','安心'])assert(rewriteIntegrityIssues('大家'+phrase+'。',{sourceText:'先看猫砂厚度。'}).some(s=>s.includes(phrase)));
 assert.deepEqual(rewriteIntegrityIssues('他说放心，再看结果。',{sourceText:'他说放心。'}),[]);
 assert.deepEqual(rewriteIntegrityIssues('这个地方不用担心。',{sourceText:'这个地方不用担心。'}),[]);
 assert.deepEqual(rewriteIntegrityIssues('使用时安心。',{sourceText:'使用时安心。'}),[]);
});

test('数字与引语身份有限核对，改成新建议或二十斤不能通过',async()=>{
 const {rewriteIntegrityIssues}=await import('../server/rewrite-integrity.mjs');const source='有人问“不够我明天再加”，多猫用量20斤。';
 assert.deepEqual(rewriteIntegrityIssues('多猫用量20斤。有人问“不够我明天再加”。',{sourceText:source}),[]);
 const issues=rewriteIntegrityIssues('不够明天再加，多猫用量二十斤。',{sourceText:source});assert(issues.some(s=>s.includes('引语')));assert(issues.some(s=>s.includes('20斤')));
 assert(rewriteIntegrityIssues('多猫用量30斤。',{sourceText:'多猫用量20斤。'}).some(s=>s.includes('新增')&&s.includes('30斤')));
});
