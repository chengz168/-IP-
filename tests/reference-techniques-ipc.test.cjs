const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
test('真实 preload 桥允许技巧库四个专用操作，同时拒绝未声明操作',async()=>{
 let studio;const calls=[];
 const electron={contextBridge:{exposeInMainWorld:(name,value)=>{if(name==='studio')studio=value;}},ipcRenderer:{invoke:async(...args)=>{calls.push(args);return {ok:true};},send:()=>{}},webUtils:{getPathForFile:()=>''}};
 vm.runInNewContext(fs.readFileSync(path.resolve(__dirname,'../electron/preload.cjs'),'utf8'),{require:name=>{assert.equal(name,'electron');return electron;}});
 for(const action of ['referenceTechniquesState','learnReferenceTechniques','updateReferenceTechniques','reviewReferenceTechniques']){assert.deepEqual(await studio.invoke(action,{id:'draft'}),{ok:true});assert.equal(calls.at(-1)[0],'studio:invoke');assert.equal(calls.at(-1)[1],action);}
 await assert.rejects(studio.invoke('arbitrary-code',{}),/不支持的操作/);assert.equal(calls.length,4);
});
