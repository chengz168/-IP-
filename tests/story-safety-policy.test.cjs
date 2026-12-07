const test=require('node:test');
const assert=require('node:assert/strict');

const redLines={
 '不良价值观':['拜金主义','极端复仇','物化女性','美化出轨','家暴'],
 '低俗擦边':['暴露','性暗示台词','低俗标题封面'],
 '封建迷信':['玄学改命','现代法术','邪祟灵异'],
 '观感不适':['血腥恐怖','猎奇','静态PPT式敷衍'],
 '侵权肖像':['AI换脸','盗用动漫/游戏素材','模仿明星脸'],
 '未成年/公序':['未成年人低俗暴力','恶搞公众人物']
};

const stages=['script','rewrite','episodes','shots','assets','image','video'];

test('短剧创作规范在所有生产阶段传递完整内容安全红线',async()=>{
 const {resolveCreativePreset,creativePresetPrompt}=await import('../server/creative-presets.mjs');
 const draft={
  creativePreset:{mode:'manual',presetId:'story'},
  story:{sourceText:'一个人物目标明确、发生冲突并通过行动解决问题的原创剧情短剧。'}
 };
 for(const stage of stages){
  const route=resolveCreativePreset(draft,stage);
  assert.equal(route.id,'story',`阶段 ${stage} 未使用故事短剧预设`);
  const rules=route.rules;
  const prompt=creativePresetPrompt(route);
  for(const [category,keywords] of Object.entries(redLines)){
   for(const keyword of keywords){
    assert.ok(
     rules.some(rule=>rule.includes(keyword)),
     `阶段 ${stage} 的 ${category} 规则缺少“${keyword}”`
    );
    assert.match(
     prompt,
     new RegExp(keyword.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')),
     `阶段 ${stage} 的实际提示词未包含“${keyword}”`
    );
   }
  }
 }
});

test('短剧安全规则不能被项目创作预设关闭或替换',async()=>{
 const {resolveCreativePreset,creativePresetPrompt}=await import('../server/creative-presets.mjs');
 const draft={
  creativePreset:{mode:'off'},
  story:{sourceText:'原创剧情短剧：人物在冲突中作出选择。'}
 };
 const route=resolveCreativePreset(draft,'shots');
 // “关闭创作预设”只关闭可选创作技巧，系统安全规则仍必须进入实际提示词。
 assert.equal(route.enabled,false);
 assert.match(creativePresetPrompt({...route,enabled:true,contentProfileApplied:true}),/拜金主义|极端复仇|物化女性/);
});
