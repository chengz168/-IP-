const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm');
const {createService}=require('./support/licensed-service.cjs');

test('商品解除动作通过真实预加载与服务映射原样转发，保留拒绝原因且不开放其他动作',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'commerce-clear-ipc-')),listeners=new Set(process.listeners('exit'));
 t.after(()=>{
  for(const listener of process.listeners('exit'))if(!listeners.has(listener))process.removeListener('exit',listener);
  assert.equal(path.dirname(path.resolve(root)).toLowerCase(),path.resolve(os.tmpdir()).toLowerCase());
  assert(path.basename(root).startsWith('commerce-clear-ipc-'));fs.rmSync(root,{recursive:true,force:true});
 });
 const service=createService(root),ipcCalls=[],methodCalls=[];let studio;
 // 只验证桌面接线；业务CAS、解除历史、失效和回滚由独立真实Store用例验证。
 const response={story:{revision:7},cleared:true,historyEntry:{id:'isolated-history'}};
 service.stories.clearProductBinding=async payload=>{methodCalls.push(payload);return response;};
 const electron={contextBridge:{exposeInMainWorld:(name,value)=>{assert.equal(name,'studio');studio=value;}},ipcRenderer:{invoke:(channel,action,payload)=>{ipcCalls.push({channel,action,payload});return service.invoke(action,payload);},send:()=>{}},webUtils:{getPathForFile:()=>''}};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../electron/preload.cjs'),'utf8'),{require:name=>{assert.equal(name,'electron');return electron;}});
 const payload={id:service.store.draft().id,revision:6,expectedBindingHash:'a'.repeat(64),reason:'修改画幅后重新核对'};
 assert.equal(await studio.invoke('clearStoryProductBinding',payload),response);
 assert.equal(methodCalls.length,1);assert.equal(methodCalls[0],payload);assert.equal(ipcCalls[0].channel,'studio:invoke');assert.equal(ipcCalls[0].action,'clearStoryProductBinding');assert.equal(ipcCalls[0].payload,payload);
 service.stories.clearProductBinding=async()=>{throw Error('商品绑定版本已变化，请重新核对');};
 await assert.rejects(studio.invoke('clearStoryProductBinding',payload),/商品绑定版本已变化/);
 const before=ipcCalls.length;await assert.rejects(studio.invoke('overwriteCommerceBinding',payload),/不支持/);assert.equal(ipcCalls.length,before);
});
