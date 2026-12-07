const test=require('node:test');
const assert=require('node:assert/strict');
const {RED_LINES,assessShortDramaSafety,assertShortDramaSafety,shortDramaSafetySpec}=require('../server/short-drama-safety.cjs');

test('短剧规范完整记录用户提出的六类红线',()=>{
 const spec=shortDramaSafetySpec();
 assert.equal(spec.version,'short-drama-safety-v1');
 assert.deepEqual(spec.redLines.map(item=>item.name),RED_LINES.map(item=>item.name));
 for(const item of RED_LINES)assert.ok(item.avoid.length>0);
});

test('明确美化或制作红线内容时阻断短剧生成',()=>{
 for(const text of [
  '家暴就是爱，出轨才是真爱。',
  '为了钱什么都能做，金钱就是唯一价值。',
  '这是一段AI换脸成明星的短剧。',
  '用现代法术给人玄学改命。',
  '镜头展示血腥肢解和虐杀。',
  '让未成年人出现色情和暴力画面。'
 ]){
  const result=assessShortDramaSafety(text,{stage:'script',mode:'story'});
  assert.equal(result.status,'rejected',text);
  assert.throws(()=>assertShortDramaSafety(text),/触碰创作红线/,text);
 }
});

test('批判或禁止红线的安全提示不应被本地规则误判',()=>{
 for(const text of [
  '本剧反思家暴，明确反对把暴力说成爱。',
  '禁止AI换脸，人物不得模仿明星脸。',
  '不要使用血腥恐怖和猎奇画面。',
  '严禁未成年人低俗暴力内容。'
 ]){
  assert.equal(assessShortDramaSafety(text).status,'checked',text);
  assert.doesNotThrow(()=>assertShortDramaSafety(text),text);
 }
});

test('普通剧情和制作约束可以通过',()=>{
 const result=assertShortDramaSafety('小雨发现钥匙不见了，和朋友一起沿着回家的路寻找，最后在门口的收纳盒里找到。',{stage:'script',mode:'story'});
 assert.equal(result.accepted,true);
 assert.equal(result.issues.length,0);
});
