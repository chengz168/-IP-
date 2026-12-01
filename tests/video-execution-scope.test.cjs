const test=require('node:test');
const assert=require('node:assert/strict');
const {textSha256,projectVideoExecutionScope}=require('../server/motion-shot-scope.cjs');
const {videoInput,shotInput,hash}=require('../server/story-contract.cjs');
const {compileProductMotion}=require('../server/product-prompt.cjs');

function clause(source,text,appliesToShotIds,reason='已逐字核对镜头归属'){
 const start=source.indexOf(text);assert.notEqual(start,-1,'测试条款必须存在于原文');
 const end=start+text.length;
 return {start,end,text,textSha256:textSha256(text),appliesToShotIds,reason};
}

test('视频作用域按显式镜头归属投影，完整原文保留且图片合同不变',()=>{
 const source='共三镜，保持同一人物身份。第3镜独立白底商品插入，瓶仅为布景；人物相关风格仅适用于第1、2镜。';
 const product='第3镜独立白底商品插入，瓶仅为布景';
 const character='人物相关风格仅适用于第1、2镜';
 const clauses=[clause(source,product,['shot-3']),clause(source,character,['shot-1','shot-2'])];
 const shot1=projectVideoExecutionScope({version:1,sourceInstructionsSha256:textSha256(source),shotId:'shot-1',clauses},{sourceInstructions:source,shotId:'shot-1',shotIds:['shot-1','shot-2','shot-3']});
 assert.equal(shot1.sourceInstructions,source);
 assert.ok(shot1.effectiveInstructions.includes(character));
 assert.ok(!shot1.effectiveInstructions.includes(product));
 assert.equal(shot1.omitted.length,1);
 assert.equal(shot1.omitted[0].text,product);

 const story={version:1,revision:1,sourceText:'',sourceHash:'',episodeCount:1,episodeDuration:5,aspect:'9:16',style:'',instructions:source,assets:[{id:'asset-1',kind:'scene',name:'场景',description:'',prompt:'',images:[],selectedImageId:'image-1'}],episodes:[{id:'episode-1',title:'',text:'',shots:[]} ]};
 const shot={id:'shot-1',text:'',visual:'',action:'',camera:'',sound:'',duration:5,imagePrompt:'',videoPrompt:'',assetIds:['asset-1'],selectedImageId:'image-1',referenceMode:'first-frame',videoExecutionScope:{version:1,sourceInstructionsSha256:textSha256(source),shotId:'shot-1',clauses}};
 story.episodes[0].shots.push(shot);
 const imageContract=shotInput(story,shot);
 const videoWithoutScope=videoInput(story,{...shot,videoExecutionScope:undefined});
 const videoWithScope=videoInput(story,shot);
 assert.deepEqual(shotInput(story,shot),imageContract);
 assert.notEqual(hash(videoWithScope),hash(videoWithoutScope));
 assert.equal(videoWithScope.shot.instructions,source);
 assert.deepEqual(videoWithScope.videoExecutionScope.clauses,clauses.map(({start,end,text,textSha256,appliesToShotIds,reason})=>({start,end,text,textSha256,appliesToShotIds,reason})));
});

test('视频作用域摘要、范围或归属不一致时拒绝提交',()=>{
 const source='第1镜保留人物，第2镜使用白底商品。';
 const item=clause(source,'第2镜使用白底商品',['shot-2']);
 assert.throws(()=>projectVideoExecutionScope({version:1,sourceInstructionsSha256:'0'.repeat(64),shotId:'shot-1',clauses:[item]},{sourceInstructions:source,shotId:'shot-1'}),/摘要不一致/);
 assert.throws(()=>projectVideoExecutionScope({version:1,sourceInstructionsSha256:textSha256(source),shotId:'shot-1',clauses:[{...item,start:item.start+1}]},{sourceInstructions:source,shotId:'shot-1'}),/原句与范围不一致/);
 assert.throws(()=>projectVideoExecutionScope({version:1,sourceInstructionsSha256:textSha256(source),shotId:'shot-2',clauses:[item]},{sourceInstructions:source,shotId:'shot-1',shotIds:['shot-1','shot-2']}),/镜头ID不一致/);
});

test('产品视频编译使用有效投影并保留原文审计',async()=>{
 const source='共三镜。第3镜只展示商品，瓶仅为布景。人物风格只适用于第1、2镜。';
 const product='第3镜只展示商品，瓶仅为布景。';
 const effective='共三镜。人物风格只适用于第1、2镜。';
 const scope={version:1,sourceInstructions:source,sourceInstructionsSha256:textSha256(source),effectiveInstructions:effective,shotId:'shot-1',clauses:[clause(source,product,['shot-3'])]};
 const providers={text:async()=>({text:JSON.stringify({prompt:'A stable locked camera shot with the approved subject and no motion.'})})};
 const result=await compileProductMotion(providers,{approvedStoryDesign:{visual:'室内场景',action:'人物保持自然',camera:'固定机位',sound:'轻微环境声',style:'自然写实',supplementaryPrompt:'',storyInstructions:effective},storyInstructions:effective,sourceStoryInstructions:source,videoExecutionScope:scope,currentShotNumber:1,instruction:'',creativePreset:undefined},{progress(){},signal:{throwIfAborted(){}}});
 assert.equal(result.storyInstructions,effective);
 assert.equal(result.promptCompilation.source.storyInstructions,source);
 assert.equal(result.promptCompilation.effectiveSource.storyInstructions,effective);
 assert.equal(result.promptCompilation.shotScope.videoExecutionScope.shotId,'shot-1');
 assert.ok(result.prompt.includes('Approved source requirements'));
 assert.ok(!result.promptCompilation.effectiveSource.storyInstructions.includes(product));
});
