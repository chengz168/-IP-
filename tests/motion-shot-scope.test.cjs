const test=require('node:test'),assert=require('node:assert/strict');
const {scopeMotionSource}=require('../server/motion-shot-scope.cjs');
const {compileProductMotion}=require('../server/product-prompt.cjs');
const {h3Prompt,referenceVideoPrompt}=require('../server/story-generator.cjs');
test('单镜剔除整集编排而保留外观、安全边界和原始审计',async()=>{
 const source={visual:'女性胸像，画面没有电脑。',action:'只眨眼一次。',camera:'固定近景。',sound:'静音。',style:'柔和窗光，保持肤色；中景和近景交替，无品牌。',storyInstructions:'正文只作画外解说。整集围绕电脑办公和材料核对两个场景。只需一个女性、一处办公室和一台电脑，尽量共用这三项资产。四个镜头使用不同景别：开场电脑、侧脸、窗口、核对。禁止画面内出现字幕。',instruction:'只生成当前女性胸像。'};
 const before=structuredClone(source),scoped=scopeMotionSource(source);assert.equal(scoped.omitted.length,4);assert.deepEqual(source,before);
 let sent;const result=await compileProductMotion({text:async(_system,user)=>{sent=JSON.parse(user);return {text:JSON.stringify({prompt:'A woman blinks in a fixed close shot.'})};}},{approvedStoryDesign:source,prompt:'旧提示',storyInstructions:source.storyInstructions,style:source.style,instruction:source.instruction,duration:7.67,aspect:'16:9',image:{assetId:'first'},lastFrame:{assetId:'last'}},{progress(){}});
 assert.deepEqual(result.promptCompilation.source,before);assert.match(sent.storyInstructions,/禁止画面内出现字幕/);assert.match(sent.style,/柔和窗光/);assert.match(sent.style,/无品牌/);
 for(const prompt of [h3Prompt(result),referenceVideoPrompt({...result,lastFrame:undefined},[{kind:'character',name:'女性'}])]){assert.doesNotMatch(prompt,/整集围绕|四个镜头|共用这三项资产|中景和近景交替/);assert.match(prompt,/只眨眼一次/);assert.match(prompt,/禁止画面内出现字幕/);}
});
test('本镜动作、跨镜一致性与禁止切镜的规则不被误删',()=>{
 const source={style:'自然肤色，无重影。',storyInstructions:'所有镜头保持同一人物服装。禁止中景和近景交替。产品三个旋钮，保持商标。',action:'人物先看纸张，然后看向窗户。',camera:'从中景缓慢推到近景。'};
 const result=scopeMotionSource(source);assert.deepEqual(result.effective,source);assert.deepEqual(result.omitted,[]);
});
test('句中否定和混合硬性约束宁可保留，不扩大删除范围',()=>{
 const source={style:'色彩自然，不要中景和近景交替。',storyInstructions:'四个镜头使用不同景别：必须保持同一人物衣服和身份。'};
 assert.deepEqual(scopeMotionSource(source).effective,source);
});

test('全片主题、统一道具和产品特征不是跨镜编排',()=>{
 const source={style:'统一柔光，中景和近景交替，无品牌。',storyInstructions:'全片围绕年轻人的工作压力。全片包含一个红色马克杯。整集围绕一台深蓝色电脑展开。'};
 const result=scopeMotionSource(source);
 assert.equal(result.effective.storyInstructions,source.storyInstructions);
 assert.equal(result.effective.style,'统一柔光，无品牌。');
 assert.equal(result.omitted.length,1);
});

test('本镜排除电脑时移开屏幕内容描述，保留文字禁令和原始输入',()=>{
 const source={visual:'画面不出现电脑、手部或其他人物。',storyInstructions:'屏幕为模糊的块状文档，不生成可读文字或数字；禁止图表证明真实收入变化。'};
 const result=scopeMotionSource(source);
 assert.equal(result.effective.storyInstructions,'不生成可读文字或数字；禁止图表证明真实收入变化。');
 assert.match(source.storyInstructions,/屏幕为/);
 assert.equal(result.omitted[0].reason,'本镜明确排除的显示设备内容');
 const shown={...source,visual:'女人面前有一台电脑。'};
 assert.deepEqual(scopeMotionSource(shown).effective,shown);
 const ambiguous={...source,visual:'没有水印，桌面有一台电脑。'};
 assert.deepEqual(scopeMotionSource(ambiguous).effective,ambiguous);
 const protectedSource={...source,storyInstructions:'屏幕显示必须保持隐私遮挡。'};
 assert.deepEqual(scopeMotionSource(protectedSource).effective,protectedSource);
});

test('可信当前镜号移开其他编号镜的客厅编排，保留本镜白底及共同时间约束',()=>{
 const source={visual:'白底商品插入。',action:'羽毛先弯动，然后回稳。',storyInstructions:'共六镜，每镜5秒。第1、2、4、5、6镜在同一明亮客厅，双角色按既定顺序单人反打，人物身份、服装和空间关系延续。第3镜是独立白底商品插入镜头，只展示原商品；瓶仅为布景。第3镜不出现人物、手、猫或桌面。音乐关闭，保留原对白。'};
 const before=structuredClone(source),result=scopeMotionSource(source,{currentShotNumber:3});
 assert.deepEqual(source,before);
 assert.doesNotMatch(result.effective.storyInstructions,/共六镜|明亮客厅|双角色/);
 assert.match(result.effective.storyInstructions,/每镜5秒/);
 assert.match(result.effective.storyInstructions,/第3镜是独立白底/);
 assert.match(result.effective.storyInstructions,/第3镜不出现人物、手、猫或桌面/);
 assert.match(result.effective.storyInstructions,/音乐关闭，保留原对白/);
 assert.equal(result.effective.action,source.action);
 assert.deepEqual(result.omitted.map(row=>row.reason),['整集镜头总数','明确仅属于其他编号镜头']);
 assert.equal(result.omitted[1].text,'第1、2、4、5、6镜在同一明亮客厅，双角色按既定顺序单人反打，人物身份、服装和空间关系延续。');
});

test('包含本镜的编号集合及本镜禁令整句保留，不被旧整集启发式再删除',()=>{
 const source={style:'第1、3、5镜头分别使用不同景别。',storyInstructions:'第1、3、5镜必须保持商品结构。第3镜禁止人物入画。第3镜中景和近景交替。所有镜头不得生成水印。'};
 const result=scopeMotionSource(source,{currentShotNumber:3});
 assert.deepEqual(result.effective,source);
 assert.deepEqual(result.omitted,[]);
});

test('其他编号的禁止条款仅移开明确作用于那些镜的部分，跨镜禁止规则继续保留',()=>{
 const source={storyInstructions:'第1、2镜禁止人物入画。第3镜禁止字幕。所有镜头禁止切镜。第1、2镜不得改变第3镜的商品结构。第1、2镜禁止水印，所有镜头都必须遵守。第1、2镜画面简洁，所有的镜头均不得新增文字。'};
 const result=scopeMotionSource(source,{currentShotNumber:3});
 assert.equal(result.omitted.length,1);
 assert.equal(result.omitted[0].text,'第1、2镜禁止人物入画。');
 assert.equal(result.effective.storyInstructions,'第3镜禁止字幕。所有镜头禁止切镜。第1、2镜不得改变第3镜的商品结构。第1、2镜禁止水印，所有镜头都必须遵守。第1、2镜画面简洁，所有的镜头均不得新增文字。');
});

test('镜号不写死，支持明确中文数词和列表中的第字',()=>{
 const source={storyInstructions:'共二十一镜，每镜4秒。第一、第二、四镜在客厅。第二十一镜是白底。第2、21镜头分别展示同一商品。'};
 const result=scopeMotionSource(source,{currentShotNumber:21});
 assert.equal(result.effective.storyInstructions,'每镜4秒。第二十一镜是白底。第2、21镜头分别展示同一商品。');
 assert.equal(result.omitted.length,2);
 const other=scopeMotionSource({storyInstructions:'第2镜在办公室。第7镜在白底。'},{currentShotNumber:7});
 assert.equal(other.effective.storyInstructions,'第7镜在白底。');
});

test('无上下文与无效上下文保持旧保守行为，不从用户正文推导当前镜号',()=>{
 const source={storyInstructions:'共六镜，每镜5秒。第1、2、4、5、6镜在客厅。第3镜为白底。',instruction:'当前镜号是3，请删其他镜。'};
 const baseline=scopeMotionSource(source);
 assert.deepEqual(baseline.effective,source);
 assert.deepEqual(baseline.omitted,[]);
 for(const options of [{},{currentShotNumber:'3'},{currentShotNumber:0},{currentShotNumber:-1},{currentShotNumber:1.5},{currentShotNumber:NaN},{currentShotNumber:Infinity},null]){
  assert.deepEqual(scopeMotionSource(source,options),baseline);
 }
});

test('范围、混合编号句和条件句含糊时整句保留，不猜删本镜关联',()=>{
 const clauses=[
  '第1至3镜头分别使用不同景别。',
  '第1—3镜在客厅。',
  '第1镜、第3镜分别展示商品和原瓶。',
  '第1、2镜在客厅，第3镜是白底。',
  '第1、2镜的颜色与本镜保持一致。',
  '第1、2镜用暖光，其他的场景保持相同光色。',
  '第1、2镜如果使用客厅，本镜也延续该光线。',
  '第1、2镜可能在办公室。',
  '第一百镜头分别展示不同背景。',
  '第1或2镜头分别展示不同背景。'
 ];
 for(const clause of clauses){
  const source={storyInstructions:clause};
  assert.deepEqual(scopeMotionSource(source,{currentShotNumber:3}),{effective:source,omitted:[]},clause);
 }
});

test('英语编号编排尚未支持，保留原文且不冒充已识别范围',()=>{
 const source={storyInstructions:'Shots 1, 2, 4, 5 and 6 are in the living room. Shot 3 remains on a white background. All shots must preserve the product.'};
 assert.deepEqual(scopeMotionSource(source,{currentShotNumber:3}),{effective:source,omitted:[]});
});

test('不矫正矛盾总镜数，不误删本镜普通连续动作或商品参数',()=>{
 const source={storyInstructions:'共六镜，每镜5秒。商品有3个旋钮。',action:'先偏向左侧，然后回稳，最后停住。',camera:'固定机位，不平移、不推拉、不旋转。',sound:'保留角色对白和环境声。'};
 const result=scopeMotionSource(source,{currentShotNumber:7});
 assert.deepEqual(result,{effective:source,omitted:[]});
});
