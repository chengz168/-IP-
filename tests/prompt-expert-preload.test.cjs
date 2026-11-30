const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');

test('真实桌面预加载仅转发提示词专家决策动作并保留原始参数',async()=>{
 const calls=[];let studio;
 // 执行实际预加载入口，验证桌面动作白名单而非UI替身。
 const electron={
  contextBridge:{exposeInMainWorld:(name,value)=>{if(name==='studio')studio=value;}},
  ipcRenderer:{invoke:(...args)=>{calls.push(args);return Promise.resolve({accepted:true});},send:()=>{}},
  webUtils:{getPathForFile:()=>''}
 };
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../electron/preload.cjs'),'utf8'),{require:name=>{assert.equal(name,'electron');return electron;}},{filename:'preload.cjs'});

 for(const decision of ['accept','reject','regenerate']){
  const payload={id:'draft',runId:'run-1',reviewId:'review-1',decision,note:'保留原始备注',metadata:{source:'prompt-expert'}};
  assert.deepEqual(await studio.invoke('promptExpertDecision',payload),{accepted:true});
  const call=calls.at(-1);
  assert.equal(call[0],'studio:invoke');
  assert.equal(call[1],'promptExpertDecision');
  assert.equal(call[2],payload);
  assert.equal(call[2].decision,decision);
 }

 const forwardedCount=calls.length;
 await assert.rejects(studio.invoke('unregisteredPromptExpertAction',{decision:'accept'}),/不支持的操作/);
 assert.equal(calls.length,forwardedCount);
});
