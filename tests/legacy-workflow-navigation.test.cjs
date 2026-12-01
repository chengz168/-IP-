const {test}=require('node:test');
const assert=require('node:assert/strict');

async function load(){return import('../src/legacy-workflow-navigation.mjs');}
function draft(mode='story',episode){
 return {value:{id:'draft-1',step:0,video:{mode},story:{activeEpisodeId:episode?.id||'',episodes:episode?[episode]:[]}}};
}

test('旧工作流非口播入口：未拆集或未合成时回到分镜，不提交交接',async()=>{
 const {legacyEditingIntent,openLegacyWorkflowStep}=await load();
 for(const current of [undefined,{id:'episode-1',resultId:'',resultInputHash:''}]){
  const d=draft('story',current),calls=[],routes=[],messages=[];
  const intent=legacyEditingIntent(d.value,4);
  assert.equal(intent.action,'review');
  assert.equal(intent.targetStep,3);
  const moved=await openLegacyWorkflowStep({step:4,draft:d,act:()=>assert.fail('未合成不应调用交接'),call:()=>assert.fail('未合成不应调用IPC'),navigate:async route=>{routes.push(route);return true;},notify:message=>messages.push(message)});
  assert.equal(moved,true);
  assert.equal(d.value.step,3);
  assert.deepEqual(routes,['new']);
  assert.equal(calls.length,0);
  assert.match(messages[0],/分镜并合成|所有镜头并合成/);
 }
});

test('旧工作流非口播入口：合成输入未核验时回到分镜',async()=>{
 const {legacyEditingIntent,openLegacyWorkflowStep}=await load();
 const d=draft('product',{id:'episode-1',resultId:'episode-video',resultInputHash:''}),routes=[];
 assert.equal(legacyEditingIntent(d.value,4).action,'review');
 await openLegacyWorkflowStep({step:4,draft:d,act:()=>assert.fail('输入未核验不应交接'),call:()=>assert.fail('输入未核验不应调用IPC'),navigate:async route=>{routes.push(route);return true;},notify:()=>{}});
 assert.equal(d.value.step,3);
 assert.deepEqual(routes,['new']);
});

test('旧工作流非口播入口：合成输入已变化时调用统一交接并回到分镜',async()=>{
 const {legacyEditingIntent,openLegacyWorkflowStep}=await load();
 const d=draft('story',{id:'episode-1',resultId:'episode-video',resultInputHash:'stale-hash'}),calls=[],routes=[];
 assert.equal(legacyEditingIntent(d.value,4).action,'handoff');
 const moved=await openLegacyWorkflowStep({step:4,draft:d,act:async(label,work)=>{calls.push(label);await work();return undefined;},call:async(action,payload)=>{calls.push({action,payload});throw Error('当前集还没有匹配镜头的合成视频');},navigate:async route=>{routes.push(route);return true;},notify:()=>{}});
 assert.equal(moved,true);
 assert.equal(d.value.step,3);
 assert.deepEqual(routes,['new']);
 assert.equal(calls[0],'将当前集交接后续剪辑');
 assert.deepEqual(calls[1],{action:'useStoryEpisode',payload:{id:'draft-1',episodeId:'episode-1'}});
});

test('旧工作流非口播入口：有效合成通过统一交接后进入网感剪辑',async()=>{
 const {openLegacyWorkflowStep}=await load();
 const d=draft('product',{id:'episode-1',resultId:'episode-video',resultInputHash:'valid-hash'}),calls=[],routes=[];
 const moved=await openLegacyWorkflowStep({step:4,draft:d,act:async(label,work)=>{calls.push(label);await work();d.value.step=4;return {assetId:'episode-video'};},call:async(action,payload)=>{calls.push({action,payload});return {assetId:'episode-video'};},navigate:async route=>{routes.push(route);return true;},notify:()=>{}});
 assert.equal(moved,true);
 assert.equal(d.value.step,4);
 assert.deepEqual(routes,['new']);
 assert.equal(calls[0],'将当前集交接后续剪辑');
 assert.deepEqual(calls[1],{action:'useStoryEpisode',payload:{id:'draft-1',episodeId:'episode-1'}});
});

test('旧工作流口播入口保持直接打开网感剪辑',async()=>{
 const {legacyEditingIntent,openLegacyWorkflowStep}=await load();
 const d=draft('single'),calls=[],routes=[];
 assert.deepEqual(legacyEditingIntent(d.value,4),{action:'direct',targetStep:4});
 const moved=await openLegacyWorkflowStep({step:4,draft:d,act:()=>assert.fail('口播不应调用分镜交接'),call:()=>assert.fail('口播不应调用分镜IPC'),navigate:async route=>{routes.push(route);return true;},notify:()=>{}});
 assert.equal(moved,true);
 assert.equal(d.value.step,4);
 assert.deepEqual(routes,['new']);
 assert.equal(calls.length,0);
});
