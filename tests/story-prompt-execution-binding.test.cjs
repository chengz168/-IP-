const test=require('node:test');
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {videoGraph,h3Prompt,referenceVideoGraph,referenceVideoPrompt}=require('../server/story-generator.cjs');

function sha(value){return crypto.createHash('sha256').update(value).digest('hex');}
function binding(prompt){
 return {promptCompilation:{executionBinding:{compiledPrompt:prompt,compiledPromptHash:sha(prompt)}},promptExpertReview:{executionBinding:{compiledPrompt:prompt,compiledPromptHash:sha(prompt)}}};
}
function input(overrides={}){
 return {prompt:'主体沿着窗边缓慢走动',aspect:'9:16',duration:4,...overrides};
}

test('H3图提示词与提示词专家执行绑定一致时才进入图',()=>{
 const base=input(),prompt=h3Prompt(base),graph=videoGraph({input:{...base,...binding(prompt)},image:'first.png',prompt});
 assert.equal(graph['6'].inputs.prompt,prompt);
});

test('H3图提示词发生漂移时在提交前阻断',()=>{
 const base=input(),bound=h3Prompt(base);
 assert.throws(()=>videoGraph({input:{...base,...binding(bound)},image:'first.png',prompt:bound+'\\n漂移'}),/执行绑定不一致/);
});

test('H3参考图把实际参考提示词和执行绑定保持一致',()=>{
 const refs=[{assetId:'character',kind:'character',name:'人物',description:'人物',prompt:'人物'}];
 const base=input({references:refs,referenceMode:'assets'}),prompt=referenceVideoPrompt(base,refs);
 const graph=referenceVideoGraph({input:{...base,...binding(prompt)},images:['character.png'],references:refs,prompt});
 assert.equal(graph['6'].inputs.prompt,prompt);
});

test('H3参考图的提示词漂移时在提交前阻断',()=>{
 const refs=[{assetId:'scene',kind:'scene',name:'场景',description:'场景',prompt:'场景'}];
 const base=input({references:refs,referenceMode:'assets'}),bound=referenceVideoPrompt(base,refs);
 assert.throws(()=>referenceVideoGraph({input:{...base,...binding(bound)},images:['scene.png'],references:refs,prompt:bound+'\\n漂移'}),/执行绑定不一致/);
});
