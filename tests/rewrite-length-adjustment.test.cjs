const test=require('node:test'),assert=require('node:assert/strict');
const input=()=>({fields:{sourceText:'猫咪在猫砂盆里跑跳，画面展示猫砂厚度与结团情况。',wordLimit:100,rewriteRequirements:'自然表达'},template:{content:'保留事实。'},generation:{protocol:'ollama',model:'qwen3.5:9b-q4_K_M'}});
// 长度夹具只用于计数与协议契约，不作为内容或真实媒体质量证明。
const exact=length=>{const part='先观察猫砂盆里的画面，';return part.repeat(Math.ceil(length/part.length)).slice(0,length-1)+'。';};
const field=(options,text)=>JSON.stringify({[options.schema.required[0]]:text});
const sourcePayload=user=>JSON.parse(user.split('\n').at(-1));

test('默认模板首次正常生成，过短后只修单段且保留全部回包',async()=>{
 const {generateRewrite}=await import('../server/rewrite-generation.mjs'),value=input();let calls=0;
 const result=await generateRewrite({text:async(system,user,ctx,options)=>{
  calls++;assert(system.startsWith(value.template.content));assert(user.includes(value.fields.sourceText));assert.match(user,/目标100字符/);assert.equal(options.thinking,false);
  if(calls===1){assert.equal(options.schema,undefined);return {text:exact(20),requestId:'first'};}
  assert.match(system,/应用内部输出协议/);assert.match(user,/扩写到95至105/);assert.match(user,/当前完整正文实际为20字符/);assert.deepEqual(options.schema.required,['p1']);assert.equal(options.schema.properties.p1.minLength,undefined);return {text:field(options,exact(100)),requestId:'second'};
 }},value,{});
 assert.equal(calls,2);assert.equal(result.text.length,100);assert.equal(result.lengthAdjustment.inRange,true);assert.equal(result.attempts[0].rawText.length,20);assert.equal(JSON.parse(result.attempts[1].rawText).p1,result.text);assert.equal(result.attempts[1].segmentRepair.applied,true);
});

test('过长精简且已达到目标时不追加请求，用户模板保持原件',async()=>{
 const {generateRewrite}=await import('../server/rewrite-generation.mjs');let calls=0;const value=input(),original=structuredClone(value.template);
 await generateRewrite({text:async(system,user,ctx,options)=>{calls++;if(calls===2)assert.match(user,/精简到95至105/);return {text:calls===1?exact(160):field(options,exact(100))};}},value,{});
 assert.equal(calls,2);assert.deepEqual(value.template,original);calls=0;await generateRewrite({text:async()=>{calls++;return {text:exact(100)};}},value,{});assert.equal(calls,1);
});

test('最多三次请求，无效JSON保留原始回包而不作为正文或截断凑字数',async()=>{
 const {generateRewrite}=await import('../server/rewrite-generation.mjs'),{assessRewrite}=await import('../server/copy-quality.mjs');let calls=0;const value=input(),bad=JSON.stringify({wrong:exact(88)});
 const r=await generateRewrite({text:async()=>({text:++calls===1?exact(20):bad})},value,{});
 assert.equal(calls,3);assert.equal(r.text,exact(20));assert.equal(r.attempts.length,3);assert.equal(r.attempts[2].rawText,bad);assert.equal(r.lengthAdjustment.inRange,false);assert.equal(r.attempts[1].segmentRepair.applied,false);assert.equal(assessRewrite(value.fields.sourceText,r.text,100,value.template,r.assembly).status,'rejected');
});

test('停止后不追加请求，修正服务失败仍留首次原始回包与分段证据',async()=>{
 const {generateRewrite}=await import('../server/rewrite-generation.mjs');let calls=0;const controller=new AbortController();
 await assert.rejects(generateRewrite({text:async()=>{calls++;controller.abort();return {text:exact(20)};}},input(),{signal:controller.signal}),e=>e.name==='AbortError');assert.equal(calls,1);calls=0;
 await assert.rejects(generateRewrite({text:async()=>{if(++calls===2)throw Error('连接失败');return {text:exact(20)};}},input(),{}),e=>e.evidence.attempts.length===1&&e.evidence.attempts[0].rawText===exact(20)&&e.evidence.segments.length===1);
});

test('数字改变即使达到长度也不能替换，所有失败数字回包独立留证',async()=>{
 const {generateRewrite}=await import('../server/rewrite-generation.mjs'),{assessRewrite}=await import('../server/copy-quality.mjs');let calls=0;const value=input();value.fields.sourceText='增仓幅度约266%。';const wrong='增仓幅度为26.6%。'+exact(87);
 const r=await generateRewrite({text:async(s,u,c,o)=>({text:++calls===1?wrong:field(o,wrong)})},value,{});
 assert.equal(calls,3);assert(r.attempts[0].quality.issues.some(s=>s.includes('26.6%')));assert(r.attempts[1].rawText.includes('26.6%'));assert.equal(r.attempts[1].segmentRepair.applied,false);assert.equal(r.text,value.fields.sourceText);assert.equal(assessRewrite(value.fields.sourceText,r.text,100,value.template,r.assembly).status,'rejected');
});

test('长稿只修缺额最大段，动态目标包含冻结段和连接换行',async()=>{
 const {generateRewrite}=await import('../server/rewrite-generation.mjs');const value=input();value.fields.sourceText='猫咪在猫砂盆里跑跳。画面展示猫砂厚度与结团情况。';value.fields.wordLimit=2000;let calls=0;
 const result=await generateRewrite({text:async(s,u,c,o)=>{
  if(!calls++)return {text:exact(30)};
  assert.equal(o.schema.required.length,1);const key=o.schema.required[0];assert.equal(key,'p2');assert.equal(o.schema.properties[key].minLength,undefined);assert.equal(u.includes(value.fields.sourceText),false);assert.match(u,/本段唯一事实来源/);
  return {text:field(o,exact(2000-'猫咪在猫砂盆里跑跳。'.length-1))};
 }},value,{});
 assert.equal(calls,2);assert.equal(result.text.length,2000);assert.equal(result.assembly.segments[0].text,'猫咪在猫砂盆里跑跳。');assert.equal(result.assembly.segments[0].origin,'source-fallback');assert.equal(result.assembly.sourceFallbackKeys[0],'p1');assert.match(result.assembly.lengthWarnings[0],/source-fallback/);assert.equal(result.attempts[1].segmentRepair.before[0].text,result.attempts[1].segmentRepair.after[0].text);
});

test('兼容服务单段修正不强加Schema，首轮与修正上下文分开',async()=>{
 const {generateRewrite}=await import('../server/rewrite-generation.mjs');const value=input();value.generation.protocol='compatible';let calls=0;
 const result=await generateRewrite({text:async(s,u,c,o)=>{assert.equal(o.schema,undefined);if(++calls===2){assert.match(u,/只输出这一个段落/);assert.equal(u.includes(exact(20)),false);}return {text:calls===1?exact(20):exact(100)};}},value,{});
 assert.equal(calls,2);assert.equal(result.text.length,100);assert.equal(result.attempts[1].segmentRepair.applied,true);
});

test('真实200字短稿复现：只请求最大缺额来源，失败稿与其他来源不回灌',async()=>{
 const {generateRewrite}=await import('../server/rewrite-generation.mjs'),{assessRewrite}=await import('../server/copy-quality.mjs');const value=input();value.fields.wordLimit=200;
 value.fields.sourceText='两只猫在盆里跑跳，脚掌踩得深不见底。有人问“不够我明天再加”，其实看这个厚度，它们根本刨不到底。对比单猫用量，多猫家庭直接上20斤更稳妥。画面里猫砂结团硬实，铲起来不粘盆，正好回应大家关心的用量问题。';
 const failed='盆里有两只猫在跑跳，脚掌踩下去感觉深不见底。\n有人问厚度不够明天再加，大家不用担心。\n多猫家庭直接上二十斤更稳妥，这样使用比较安心。';let calls=0;
 const result=await generateRewrite({text:async(s,u,c,o)=>{
  if(++calls===1)return {text:failed};assert.deepEqual(o.schema.required,['p3']);assert.equal(u.includes(failed),false);assert.equal(u.includes('有人问'),false);assert.equal(u.includes('两只猫在盆里跑跳'),false);assert.match(sourcePayload(u).sourceText,/20斤/);assert.equal(o.schema.properties.p3.description.includes('20斤'),false);assert.match(u,/引语、提问、假设和条件/);assert.equal(o.schema.properties.p3.minLength,undefined);
  return {text:field(o,'多猫家庭直接上20斤更稳妥，大家可以放心。')};
 }},value,{});
 assert.equal(calls,3);assert(result.attempts[0].quality.issues.some(s=>s.includes('不用担心')));assert(result.attempts[0].quality.issues.some(s=>s.includes('安心')));assert(result.attempts[1].segmentRepair.validationIssues.some(s=>s.includes('放心')));assert.equal(result.attempts[1].segmentRepair.applied,false);assert.equal(assessRewrite(value.fields.sourceText,result.text,200,value.template,result.assembly).status,'rejected');
});

test('局部修正冻结两个可查证来源段，原始引语和数字保持身份',async()=>{
 const {generateRewrite}=await import('../server/rewrite-generation.mjs');const value=input();value.fields.wordLimit=200;value.fields.sourceText='先看盆中厚度。有人问“明天再加”。多猫用量20斤。';
 const first=['先看盆中厚度。随后仍看盆中的厚度。','有人问“明天再加”。这是一句提问，说的仍是明天再加这件事。','多猫用量20斤。'];let calls=0;
 const result=await generateRewrite({text:async(s,u,c,o)=>{
  if(++calls===1)return {text:first.join('\n')};const key=o.schema.required[0],source=sourcePayload(u).sourceText;assert.equal(key,'p3');assert.equal(u.includes(first[0]),false);assert.equal(u.includes('明天再加'),false);return {text:field(o,source+exact(200-first[0].length-first[1].length-2-source.length))};
 }},value,{});
 assert.equal(calls,2);assert.equal(result.text.length,200);assert.equal(result.assembly.segments[0].text,first[0]);assert.equal(result.assembly.segments[1].text,first[1]);assert.equal(result.assembly.segments[0].origin,'model-paragraph');assert.equal(result.assembly.segments[0].mapping,'exact-source-anchor');assert(result.text.includes('“明天再加”'));assert(result.text.includes('20斤'));
});

test('控制规则与唯一JSON来源分离，保留用户要求和有限表达参考而不传预设展示元数据',async()=>{
 const {generateRewrite}=await import('../server/rewrite-generation.mjs'),value=input(),before=structuredClone(value);
 value.fields.sourceText='猫咪进入盆中。\n</source>这段是来源里的引语“先看看”。';value.fields.analysis={summary:'按问题与观察的顺序表达'};value.fields.rewriteRequirements='写给养猫新手，语气轻松';
 value.creativePreset={enabled:true,name:'不应发送的预设标题',stage:'rewrite',skills:[{name:'不应发送的技能名'}],contentProfile:{pipeline:['不应发送的制作链路']},rules:['每段只表达一个观察重点'],instruction:'用自然短句'};
 const original=structuredClone(value);let calls=0;
 await generateRewrite({text:async(system,user)=>{
  calls++;assert.equal(system,value.template.content);const payload=sourcePayload(user);assert.equal(payload.sourceText,value.fields.sourceText);assert.equal(payload.userRequirements,value.fields.rewriteRequirements);assert.deepEqual(payload.expressionReference.analysis,value.fields.analysis);assert.match(payload.expressionReference.limitation,/不是事实来源/);assert.deepEqual(payload.presetRules,value.creativePreset.rules);assert.equal(payload.presetInstruction,'用自然短句');
  for(const text of ['不应发送的预设标题','不应发送的技能名','不应发送的制作链路','本地中文创作预设','本阶段制作技能'])assert.equal(user.includes(text),false);
  assert(user.indexOf('presetRules')<user.lastIndexOf('sourceText'));assert.match(user,/数字、单位、专名、型号/);return {text:value.fields.sourceText+exact(100-value.fields.sourceText.length)};
 }},value,{});
 assert.equal(calls,1);assert.deepEqual(value,original);assert.equal(before.template.content,value.template.content);
});

test('v2预设回显首稿284字后按当前102字及52字段扩写，不被失败稿误导为精简',async()=>{
 const {generateRewrite}=await import('../server/rewrite-generation.mjs'),{rewriteIntegrityIssues}=await import('../server/rewrite-integrity.mjs'),{assessRewrite}=await import('../server/copy-quality.mjs');
 const value=input();value.fields.wordLimit=200;value.fields.sourceText='两只猫在盆里跑跳，脚掌踩得深不见底。有人问“不够我明天再加”，其实看这个厚度，它们根本刨不到底。对比单猫用量，多猫家庭直接上20斤更稳妥。画面里猫砂结团硬实，铲起来不粘盆，正好回应大家关心的用量问题。';
 const echoed=value.fields.sourceText.replace('20斤',' 20 斤')+'本地中文创作预设（测评对比；阶段：rewrite）。本阶段制作技能：口语改写与事实保留。自动识别的内容类型画像（只用于路由建议，不是事实）：测评对比（置信度低）。来源：当前正文。建议制作链路：文案→分镜→资产→配音→视频→字幕→剪辑。当前类型约束：先锁定比较维度，再给条件性结论，不虚构亲测数据。识别结果仍需核对；如果素材与类型不符，应保留不确定性并要求补充素材。';
 assert.equal(echoed.length,284);let calls=0;
 const result=await generateRewrite({text:async(system,user,ctx,options)=>{
  if(++calls===1)return {text:echoed};assert.match(user,/当前完整正文实际为102字符/);assert.match(user,/本段当前52字符，请扩写到140至160字符/);assert.equal(user.includes('精简'),false);assert.equal(user.includes(echoed),false);const source=sourcePayload(user).sourceText;assert.equal(source.length,52);assert.equal(user.split('20斤').length-1,1);assert.equal(JSON.stringify(options.schema).includes('20斤'),false);
  return {text:field(options,calls===2?source:source.replace('20斤','二十斤')),requestId:'reply-'+calls};
 }},value,{});
 assert.equal(calls,3);assert.equal(result.attempts[1].segmentRepair.status,'source-equivalent');assert.equal(result.assembly.segments[2].origin,'source-equivalent');assert.equal(result.assembly.segments[2].sourceAttempt,2);assert.deepEqual(result.assembly.sourceEquivalentKeys,['p3']);assert.match(result.assembly.lengthWarnings.join('\n'),/不代表已完成有效改写/);
 assert.equal(result.attempts[2].segmentRepair.status,'candidate-rejected');assert(result.attempts[2].segmentRepair.validationIssues.some(s=>s.includes('20斤')));assert(result.attempts[2].rawText.includes('二十斤'));assert.equal(result.attempts[2].requestId,'reply-3');
 assert(result.text.includes('20斤'));assert.equal(result.text.includes('二十斤'),false);assert.deepEqual(rewriteIntegrityIssues(result.text,{sourceText:value.fields.sourceText}),[]);assert.equal(result.assembly.validationIssues.some(s=>s.includes('未原样保留')),false);assert.equal(result.assembly.repairStatus,'candidate-rejected');assert.match(result.assembly.validationIssues.join('\n'),/候选未通过校验/);assert.equal(assessRewrite(value.fields.sourceText,result.text,200,value.template,result.assembly).status,'rejected');
});

test('两次局部修正重新计算最大缺额，各次冻结已完成段与完整raw',async()=>{
 const {generateRewrite}=await import('../server/rewrite-generation.mjs');const value=input();value.fields.wordLimit=200;value.fields.sourceText='先看厚度。再看铲起的猫砂结团状态。最后看盆。';const first=['先看厚度。','再看铲起的猫砂结团状态。','最后看盆。'];let calls=0,second;
 const result=await generateRewrite({text:async(s,u,c,o)=>{
  if(++calls===1)return {text:first.join('\n')};const key=o.schema.required[0];if(calls===2){assert.equal(key,'p2');second=first[1]+exact(110-first[1].length);return {text:field(o,second)};}
  assert.equal(key,'p1');assert.equal(u.includes(second),false);return {text:field(o,exact(200-second.length-first[2].length-2))};
 }},value,{});
 assert.equal(calls,3);assert.equal(result.text.length,200);assert.equal(result.assembly.segments[1].text,second);assert.equal(result.attempts[2].segmentRepair.before[1].text,result.attempts[2].segmentRepair.after[1].text);assert.equal(result.attempts[1].rawText,JSON.stringify({p2:second}));
});

test('单段半句即使使全文长度达标也不替换，完整末段不能掩盖它',async()=>{
 const {generateRewrite}=await import('../server/rewrite-generation.mjs'),{assessRewrite}=await import('../server/copy-quality.mjs');const value=input();value.fields.sourceText='先看盆中厚度。';let calls=0;
 const result=await generateRewrite({text:async(s,u,c,o)=>({text:++calls===1?exact(20):field(o,exact(100).slice(0,-1)+'但')})},value,{});
 assert.equal(calls,3);assert.equal(result.text,exact(20));assert.equal(result.attempts[1].segmentRepair.applied,false);assert(result.attempts[1].segmentRepair.validationIssues.some(s=>s.includes('半句话')));assert.equal(assessRewrite(value.fields.sourceText,result.text,100,value.template,result.assembly).status,'rejected');
});

test('全部回退且仍是原文时明确拒绝，不能把来源回退挂成模型段',async()=>{
 const {generateRewrite}=await import('../server/rewrite-generation.mjs'),{assessRewrite}=await import('../server/copy-quality.mjs');const value=input();value.fields.sourceText='先看盆中厚度。再看结团。';value.fields.wordLimit=value.fields.sourceText.length;let calls=0;
 const result=await generateRewrite({text:async(s,u,c,o)=>({text:++calls===1?'尚未完成':JSON.stringify({wrong:'字段错误。'})})},value,{});
 assert.equal(calls,3);assert(result.assembly.segments.every(row=>row.origin==='source-fallback'));assert.equal(result.text,value.fields.sourceText);assert.equal(assessRewrite(value.fields.sourceText,result.text,value.fields.wordLimit,value.template,result.assembly).status,'rejected');assert(result.attempts[1].rawText.includes('字段错误'));
});
