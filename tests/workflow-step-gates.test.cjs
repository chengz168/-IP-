const {test}=require('node:test'),assert=require('node:assert/strict');
const {stepAdvanceBlocker,forwardStepBlocker}=require('../src/workflow-step-gates.mjs');
const asset=(id,type,size=1)=>({id,type,size});
const base=()=>({sourceText:'原文',confirmed:true,finalText:'确认稿',video:{mode:'single',audioId:'a',assetId:'v'},voice:{audioId:'a'},edit:{sourceId:''}});

test('七步前进门槛按顺序给出最早且可执行的提示',()=>{
 const draft=base(),state={assets:[asset('a','audio')]};
 assert.match(stepAdvanceBlocker(0,{...draft,sourceText:''},state),/填写或提取原文案/);
 assert.match(stepAdvanceBlocker(1,{...draft,confirmed:false},state),/确认最终文案/);
 assert.match(stepAdvanceBlocker(2,{...draft,voice:{audioId:''},video:{...draft.video,audioId:''}},state),/有效的驱动音频/);
 assert.match(stepAdvanceBlocker(3,{...draft,video:{...draft.video,assetId:''}},state),/生成或选择视频/);
});

test('分镜和商品路线不要求先生成旁白即可进入视频制作',()=>{
 const draft=base();draft.video={mode:'story',audioId:'',assetId:''};
 assert.equal(stepAdvanceBlocker(2,draft,{assets:[]}), '');
});

test('跨步导航会阻止跳过未完成的前置步骤并保留任务',async()=>{
 const draft={value:{...base(),step:0}},navigating={value:false},messages=[];
 const result=await require('../src/workflow-navigation.mjs').moveWorkflowStep({
  target:3,draft,navigating,save:async()=>assert.fail('门槛失败不应写盘'),
  notify:(message,type)=>messages.push({message,type}),
  blocker:({current,target,draft})=>forwardStepBlocker({current,target,draft,state:{assets:[]}})
 });
 assert.equal(result,false);
 assert.equal(draft.value.step,0);
 assert.equal(messages.length,1);
 assert.equal(messages[0].type,'error');
 assert.match(messages[0].message,/有效的驱动音频/);
});
