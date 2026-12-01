const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');

const root=path.resolve(__dirname,'..');
const read=file=>fs.readFileSync(path.join(root,file),'utf8');

test('正式故事创作运行入口启用提示词专家严格门禁',()=>{
 const source=read('server/story-studio.cjs');
 // 这些入口分别覆盖文本结构、单图、批量图、视频和最终合成。
 assert.match(source,/runtime\.run\(type,id,\{input,promptCompilation:records\.promptCompilation,promptExpertReview:records\.promptExpertReview,promptExpertPolicy:'strict'\}/);
 assert.match(source,/runtime\.run\('story-image',id,\{input,promptExpertPolicy:'strict'\}/);
 assert.match(source,/batchItems,itemIndex:-1,promptCompilation:plans\[0\]\.promptCompilation,promptExpertReview:plans\[0\]\.promptExpertReview,promptExpertPolicy:'strict'\}/);
 assert.match(source,/assertPromptExpertTransition\(item\.input\?\.promptExpertReview,\{phase:'generation'\}\)/);
 assert.match(source,/runtime\.run\('story-video',id,\{input,promptExpertPolicy:'strict'\}/);
 assert.match(source,/promptExpertReview:records\.promptExpertReview,promptExpertPolicy:'strict'\}/);
});

test('商品创作运行包装器默认启用提示词专家严格门禁',()=>{
 const source=read('server/product-studio.cjs');
 assert.match(source,/promptExpertPolicy:parameters\?\.promptExpertPolicy\|\|'strict'/);
});
