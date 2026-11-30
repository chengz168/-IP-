const {test}=require('node:test');
const assert=require('node:assert/strict');
const {inferProductionPlan,currentPlan}=require('../server/video-production-plan.cjs');
const {detectVideoRoute,effectiveVideoRoute,applyVideoRoute}=require('../server/video-routing.cjs');

const dialogue='场景一：厨房，早晨\n小林：出门前这些东西放哪里？\n阿杰：把常用的小件放进这个分格收纳盒。\n场景二：玄关\n小林：钥匙在这个格子里，我们出发吧。';
const oneScene='场景一：玄关\n小林：钥匙放在哪里？\n阿杰：在这个分格收纳盒里。\n小林：我拿到了，一起出门吧。';
const plainProduct='这款分格收纳盒有多个格子，可以分别放置常用的小件物品。按实际拿取习惯摆放，用完后放回对应位置。';
const product=()=>({title:'分格收纳盒',scriptRunId:'verified-product-script',shots:[{imageId:'verified-product-image'}]});
function draft(text=dialogue,overrides={}){return {finalText:text,confirmed:true,product:product(),video:{mode:'single',routing:{policy:'auto'}},...overrides};}
async function routes(value){
 const before=structuredClone(value),plan=await inferProductionPlan({draft:value}),detected=detectVideoRoute(value,{plan:null});
 assert.deepEqual(value,before,'识别和规划必须只读，不在此阶段修改用户稿件');assert.equal(plan.status,'fallback');assert.equal(plan.qualityAccepted,false);
 return {plan,detected};
}
function semanticProvider(presentation='product-demo',narrationMode='upstream'){
 const calls=[];return {calls,config:()=>({baseUrl:'http://127.0.0.1:11434',model:'isolated-routing-contract',textProtocol:'ollama',textContextTokens:32768}),text:async(system,user,ctx,options)=>{
  calls.push({system,user,options});return {requestId:'isolated-contract-response',text:JSON.stringify({presentation,narrationMode,contentType:'product-promo',confidence:'high',reason:'输入关联商品资料，先作为商品介绍候选，明确制作要求由后端优先核对。',style:'',quotes:[{source:'text',quote:plainProduct.slice(0,18)}]})};
 }};
}

test('已绑定商品的双场景双角色脚本优先进入剧情分镜并保留商品核实要求',async()=>{
 const {plan,detected}=await routes(draft());
 assert.equal(plan.presentation,'drama');assert.equal(plan.mode,'story');assert.equal(plan.kind,'drama');assert.equal(plan.narrationMode,'none');
 assert.equal(detected.mode,'story');assert.equal(detected.kind,'drama');assert.equal(detected.narrationMode,'none');
 assert.match(plan.requirements.join('；'),/商品/);assert.match(plan.requirements.join('；'),/核对|核实|依据/);
 assert(!plan.steps.some(step=>step.includes('人物口型')),'剧情规划不能创建单人出镜口型步骤');
});

test('单场景中两位不同角色的连续对白同样属于剧情而非整段商品旁白',async()=>{
 const {plan,detected}=await routes(draft(oneScene));assert.equal(plan.presentation,'drama');assert.equal(plan.mode,'story');assert.equal(detected.mode,'story');assert.equal(detected.kind,'drama');
 const unbound=await routes(draft(oneScene,{product:{}}));assert.equal(unbound.plan.presentation,'drama');assert.equal(unbound.detected.kind,'drama');
});

test('有绑定商品但没有角色剧情的普通介绍和参数表仍进入商品演示',async()=>{
 for(const text of [plainProduct,'品牌：示例\n材质：待核实\n尺寸：待核实\n颜色：白色\n卖点：分格放置物品\n使用方法：按格摆放']){
  const {plan,detected}=await routes(draft(text));assert.equal(plan.presentation,'product-demo');assert.equal(plan.mode,'product');assert.equal(detected.mode,'product');assert.equal(detected.kind,'product');
 }
});

test('单个说话标签和商品字段不能被误当成双角色对白',async()=>{
 for(const text of ['小林：今天介绍这个分格收纳盒。\n小林：常用物品可以分开放。','产品名称：分格收纳盒\n适用场景：玄关桌面\n产品颜色：白色\n产品规格：待核实']){
  const {plan,detected}=await routes(draft(text));assert.notEqual(plan.presentation,'drama');assert.notEqual(detected.kind,'drama');
 }
});

test('独立制作要求和创作要求可明确选择角色剧情，商品绑定不抢占',async()=>{
 for(const overrides of [{video:{mode:'single',routing:{policy:'auto'},productionInstruction:'请用双角色剧情表现，保持分格收纳盒的已核对外观。'}},{creativePreset:{mode:'auto',instruction:'采用角色剧情，围绕找钥匙的小冲突展开。'}}]){
  const {plan,detected}=await routes(draft(plainProduct,overrides));assert.equal(plan.presentation,'drama');assert.equal(plan.mode,'story');assert.equal(detected.mode,'story');assert.equal(detected.kind,'drama');
 }
});

test('否定剧情要求不触发戏剧路由，也不覆盖逗号后的商品介绍要求',async()=>{
 for(const productionInstruction of ['不要剧情，按商品资料做产品介绍。','不要角色对白，展示收纳盒的已核对外观。','无需短剧，不编造角色故事。']){
  const {plan,detected}=await routes(draft(plainProduct,{video:{mode:'single',routing:{policy:'auto'},productionInstruction}}));assert.equal(plan.presentation,'product-demo');assert.equal(plan.mode,'product');assert.equal(detected.mode,'product');assert.notEqual(detected.kind,'drama');
 }
});

test('明确本人出镜仍优先于商品绑定和角色剧本',async()=>{
 const value=draft(dialogue,{video:{mode:'story',routing:{policy:'auto'},productionInstruction:'请让我出镜讲解这个分格收纳盒，保持自然。'}}),{plan,detected}=await routes(value);
 assert.equal(plan.presentation,'talking-head');assert.equal(plan.mode,'single');assert.equal(plan.narrationMode,'upstream');assert.equal(detected.mode,'single');assert.equal(detected.kind,'spoken');
});

test('明确无旁白画面要求保持无旁白，不因商品图关联走整段旁白商品介绍',async()=>{
 const {plan,detected}=await routes(draft(plainProduct,{video:{mode:'single',routing:{policy:'auto'},productionInstruction:'不要旁白，用纯画面叙事展示收纳动作。'}}));
 assert.equal(plan.presentation,'visual-story');assert.equal(plan.mode,'story');assert.equal(plan.narrationMode,'none');assert.equal(detected.mode,'story');assert.equal(detected.kind,'visual');assert.equal(detected.narrationMode,'none');
});

test('手动视频方式不被自动剧情推荐覆盖；恢复自动后只同步推荐模式',async()=>{
 const value=draft(dialogue,{video:{mode:'multi',routing:{policy:'manual'}}}),productBefore=structuredClone(value.product);
 const {plan}=await routes(value);assert.equal(plan.presentation,'drama');applyVideoRoute(value,{plan:null});
 const selected=effectiveVideoRoute(value);assert.equal(value.video.mode,'multi');assert.equal(selected.mode,'multi');assert.equal(selected.recommendedMode,'story');assert.equal(selected.manualOverride,true);
 value.video.routing.policy='auto';applyVideoRoute(value,{plan:null});assert.equal(value.video.mode,'story');assert.equal(value.video.routing.kind,'drama');assert.deepEqual(value.product,productBefore);
});

test('旧商品演示规则缓存不能继续覆盖已绑定商品的角色剧情',async()=>{
 const value=draft(),fresh=await inferProductionPlan({draft:value}),saved={...value,video:{...value.video,productionPlan:fresh}};
 assert.deepEqual(currentPlan(saved),fresh);
 const old={...fresh,presentation:'product-demo',mode:'product',kind:'product',narrationMode:'upstream',reason:'历史规则仅依据已绑定商品选择商品介绍。'},before=structuredClone(old);
 saved.video.productionPlan=old;assert.equal(currentPlan(saved),null);const detected=detectVideoRoute(saved);assert.equal(detected.mode,'story');assert.equal(detected.kind,'drama');assert.deepEqual(old,before);
 const plain=draft(plainProduct),ordinary=await inferProductionPlan({draft:plain});assert.deepEqual(currentPlan({...plain,video:{...plain.video,productionPlan:ordinary}}),ordinary);
});

test('本地语义候选返回商品介绍时，显式角色剧情要求仍优先并保留真实调用证据',async()=>{
 const value=draft(plainProduct,{video:{mode:'single',routing:{policy:'auto'},productionInstruction:'请采用角色剧情，让两人围绕物品归位展开对话。'}}),providers=semanticProvider(),plan=await inferProductionPlan({draft:value,providers});
 assert.equal(plan.status,'inferred');assert.equal(plan.presentation,'drama');assert.equal(plan.mode,'story');assert.equal(plan.narrationMode,'none');assert.equal(providers.calls.length,1);assert.equal(plan.modelEvidence.requestId,'isolated-contract-response');
 assert(plan.cues.every(quote=>value.video.productionInstruction.includes(quote)));assert.match(plan.requirements.join('；'),/商品/);assert.equal(plan.qualityAccepted,false);
});

test('高优先级明确无旁白要求覆盖低优先级剧情建议和语义商品介绍候选',async()=>{
 const value=draft(plainProduct,{video:{mode:'single',routing:{policy:'auto'},productionInstruction:'不要旁白，采用纯画面叙事。'},creativePreset:{mode:'auto',instruction:'采用角色剧情。'}}),providers=semanticProvider(),plan=await inferProductionPlan({draft:value,providers});
 assert.equal(plan.status,'inferred');assert.equal(plan.presentation,'visual-story');assert.equal(plan.narrationMode,'none');assert.equal(providers.calls.length,1);
 const direct=detectVideoRoute(value,{plan:null});assert.equal(direct.kind,'visual');assert.equal(direct.narrationMode,'none');
});

test('语义也选择剧情时，明确无旁白仍不能被模型的整段旁白建议覆盖',async()=>{
 const value=draft(plainProduct,{video:{mode:'single',routing:{policy:'auto'},productionInstruction:'采用角色剧情，无旁白。'}}),providers=semanticProvider('drama','upstream'),plan=await inferProductionPlan({draft:value,providers});
 assert.equal(plan.status,'inferred');assert.equal(plan.presentation,'drama');assert.equal(plan.narrationMode,'none');assert.equal(providers.calls.length,1);assert.equal(plan.qualityAccepted,false);
});

test('明确不要剧情时，旧双角色正文不从规则回退反向触发剧情',async()=>{
 const value=draft(dialogue,{video:{mode:'single',routing:{policy:'auto'},productionInstruction:'不要剧情，按核对的商品资料介绍。'}}),{plan,detected}=await routes(value);
 assert.equal(plan.presentation,'product-demo');assert.equal(plan.mode,'product');assert.equal(detected.mode,'product');assert.notEqual(detected.kind,'drama');
});

test('编号商品展示镜头不是剧情场景或角色对白',async()=>{
 const text='镜头一：收纳盒正面展示。\n镜头二：收纳盒侧边展示。\n镜头三：展示分格结构。',{plan,detected}=await routes(draft(text));
 assert.equal(plan.presentation,'product-demo');assert.equal(detected.mode,'product');assert.notEqual(detected.kind,'drama');
});
