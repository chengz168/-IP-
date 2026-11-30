const test=require('node:test'),assert=require('node:assert/strict');
const {scopeMotionSource}=require('../server/motion-shot-scope.cjs');

// 本组只验证编译副本的语义边界，不执行模型或写入正式工作区。
test('非紧邻否定完整保留景别交替禁令及其对象',()=>{
 const prohibitions=[
  '本镜禁止出现中景与近景交替。',
  '不得采用远景与特写切换。',
  '本镜不允许使用中景和近景镜头切换。',
  '禁止在本镜使用近景、特写交替。',
  '避免为了视觉变化而反复使用中景与近景交替。',
  '不要在当前镜头中进行中景与近景切换。'
 ];
 for(const field of ['style','storyInstructions']){
  for(const prohibition of prohibitions){
   const source={[field]:prohibition},before=structuredClone(source),result=scopeMotionSource(source);
   assert.deepEqual(result.effective,source,field+': '+prohibition);
   assert.deepEqual(result.omitted,[],prohibition);
   assert.deepEqual(source,before,prohibition);
  }
 }
});

test('正向跨镜景别切换继续移开，保留同句光线与标识边界',()=>{
 const source={style:'柔和侧光，中景与近景交替，无品牌。'};
 const result=scopeMotionSource(source);
 assert.equal(result.effective.style,'柔和侧光，无品牌。');
 assert.deepEqual(result.omitted,[{field:'style',text:'中景与近景交替',reason:'跨镜头景别切换'}]);
 assert.equal(source.style,'柔和侧光，中景与近景交替，无品牌。');
});

test('逗号前独立的主体禁令不保护后续正向景别切换',()=>{
 for(const separator of ['，',',']){
  const source={storyInstructions:'不要改变主体'+separator+'中景与近景交替'+separator+'无品牌。'};
  const result=scopeMotionSource(source);
  assert.equal(result.effective.storyInstructions,'不要改变主体'+separator+'无品牌。');
  assert.equal(result.omitted.length,1);
  assert.equal(result.omitted[0].text,'中景与近景交替');
 }
});

test('可信本镜禁令、连续动作和已审声音保留，原始来源不变',()=>{
 const source={
  style:'第3镜禁止在本镜使用中景与近景交替。第1镜使用暖色客厅。',
  action:'人物先抬头，然后看向商品。',
  sound:'保留已审角色对白和低环境声。',
  nativeDialogue:{policy:'保留已审原文',lines:[{speaker:'角色甲',text:'就是这一款。'}]}
 };
 const before=structuredClone(source),result=scopeMotionSource(source,{currentShotNumber:3});
 assert.equal(result.effective.style,'第3镜禁止在本镜使用中景与近景交替。');
 assert.equal(result.effective.action,source.action);
 assert.equal(result.effective.sound,source.sound);
 assert.deepEqual(result.effective.nativeDialogue,source.nativeDialogue);
 assert.deepEqual(result.omitted,[{field:'style',text:'第1镜使用暖色客厅。',reason:'明确仅属于其他编号镜头'}]);
 assert.deepEqual(source,before);
});
