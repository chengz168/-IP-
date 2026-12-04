const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vue=require('vue'),sfc=require('@vue/compiler-sfc');

function fixture({refresh=async()=>{},respond=async()=>{}}={}){
 const filename=path.resolve(__dirname,'../src/components/MaterialLibrary.vue'),{descriptor}=sfc.parse(fs.readFileSync(filename,'utf8'),{filename}),state=vue.ref({assets:Array.from({length:26},(_,index)=>({id:'asset-'+index,name:'素材'+index,type:index%2?'image':'video',category:'测试分类',description:'素材描述',tags:[]})),runs:[],categories:['全部素材','测试分类']}),calls=[];
 const notifications=[],studio={state,draft:vue.ref({id:'draft'}),busy:vue.ref(''),act:async(_,work)=>work(),refresh,notify(message,type){notifications.push({message,type});},showDialog(){}};
 const code=sfc.compileScript(descriptor,{id:'material-ui'}).content.replace(/^import .*;\r?\n/gm,'').replace('export default','return'),names=['computed','inject','onUnmounted','ref','watch','I','Modal','call','mediaUrl','pickFiles','window'],values=[vue.computed,()=>studio,vue.onScopeDispose,vue.ref,vue.watch,{},{},async(action,payload)=>{calls.push({action,payload});return respond(action,payload);},id=>id,async()=>[],{studio:{}}],scope=vue.effectScope(),component=new Function(...names,code)(...values),vm=scope.run(()=>component.setup({}, {expose(){}}));
 return {vm,state,calls,notifications,descriptor,filename,dispose:()=>scope.stop()};
}

test('素材库与资源卡真实模板和局部断词样式可编译',()=>{
 for(const name of ['src/components/MaterialLibrary.vue','src/views/Resources.vue']){
  const filename=path.resolve(__dirname,'..',name),{descriptor,errors}=sfc.parse(fs.readFileSync(filename,'utf8'),{filename});assert.deepEqual(errors,[]);const script=sfc.compileScript(descriptor,{id:'material-compile'});assert.deepEqual(sfc.compileTemplate({id:'material-compile',source:descriptor.template.content,filename,compilerOptions:{bindingMetadata:script.bindings}}).errors,[]);for(const style of descriptor.styles)assert.deepEqual(sfc.compileStyle({source:style.content,filename,id:'material-compile',scoped:style.scoped}).errors,[]);
 }
});

test('素材跨页选择保留总数，当前页全选只改变当前页，隐藏项保持可见计数',()=>{
 const f=fixture();try{
  f.vm.toggle('asset-0');assert.equal(f.vm.selectedOnPage.value,1);assert.equal(f.vm.selectedElsewhere.value,0);assert(f.vm.partiallySelected.value);assert(!f.vm.allOnPage.value);
  f.vm.page.value=2;assert.deepEqual([...f.vm.selected.value],['asset-0']);assert.equal(f.vm.selectedOnPage.value,0);assert.equal(f.vm.selectedElsewhere.value,1);
  f.vm.selectAll();assert.equal(f.vm.selected.value.length,13);assert.equal(f.vm.selectedOnPage.value,12);assert.equal(f.vm.selectedElsewhere.value,1);assert(f.vm.allOnPage.value);
  f.vm.selectAll();assert.deepEqual([...f.vm.selected.value],['asset-0']);assert.equal(f.vm.selectedElsewhere.value,1);assert(!f.vm.allOnPage.value);
  f.vm.page.value=3;f.vm.selectAll();assert.equal(f.vm.selected.value.length,3);assert.equal(f.vm.selectedOnPage.value,2);assert.equal(f.vm.selectedElsewhere.value,1);
  f.vm.selected.value=[];assert.equal(f.vm.selectedElsewhere.value,0);assert.equal(f.vm.selectedOnPage.value,0);assert.equal(f.calls.length,0);
 }finally{f.dispose();}
});

test('筛选仍按既有语义清选，刷新裁剪已删除ID且不丢存在的跨页选择',async()=>{
 const f=fixture();try{
  f.vm.toggle('asset-0');f.vm.toggle('asset-13');f.vm.page.value=2;
  f.state.value.assets=f.state.value.assets.filter(asset=>asset.id!=='asset-13');await vue.nextTick();assert.deepEqual([...f.vm.selected.value],['asset-0']);assert.equal(f.vm.selectedElsewhere.value,1);
  f.vm.search.value='素材2';await vue.nextTick();assert.equal(f.vm.page.value,1);assert.equal(f.vm.selected.value.length,0);
  f.vm.selectAll();assert(f.vm.selected.value.length);f.vm.filter.value='image';await vue.nextTick();assert.equal(f.vm.selected.value.length,0);
 }finally{f.dispose();}
});

test('资源保存等待使用固定快照，旧请求返回不关闭新编辑会话',async()=>{
 const filename=path.resolve(__dirname,'../src/views/Resources.vue'),{descriptor}=sfc.parse(fs.readFileSync(filename,'utf8'),{filename});
 let release;const gate=new Promise(resolve=>release=resolve),calls=[],studio={state:vue.ref({voices:[],assets:[]}),busy:vue.ref(''),act:async(_,work)=>{await gate;return work();},notify(){},importAssets(){},showDialog(){},refresh(){}};
 const names=['inject','ref','computed','watch','I','Modal','AssetPicker','MediaPreview','ResourceStudio','MaterialLibrary','AccountLibrary','call','mediaUrl'];
 const values=[()=>studio,vue.ref,vue.computed,vue.watch,{},{},{},{},{},{},{},async(action,payload)=>{calls.push({action,payload});return true;},id=>id];
 const code=sfc.compileScript(descriptor,{id:'resource-session'}).content.replace(/^import .*;\r?\n/gm,'').replace('export default','return'),scope=vue.effectScope(),component=new Function(...names,code)(...values),vm=scope.run(()=>component.setup({page:'voices'},{expose(){}}));
 try{vm.editing.value={id:'a',name:'声音A',description:'原描述'};const saving=vm.save();vm.editing.value={id:'b',name:'声音B',description:'新会话'};release();await saving;assert.deepEqual(calls,[{action:'saveResource',payload:{type:'voice',item:{id:'a',name:'声音A',description:'原描述'}}}]);assert.equal(vm.editing.value.id,'b');}finally{scope.stop();}
});

test('素材详情保存使用固定快照，关闭详情后不读取空对象', async () => {
 let release;
 const gate = new Promise(resolve => { release = resolve; });
 const f = fixture({refresh: () => gate});
 const original = {id: 'asset-0', name: '素材0', type: 'image', description: '旧描述', size: 1, category: '测试分类'};
 try {
  f.vm.detail.value = original;
  f.vm.description.value = '新描述';
  f.vm.editing.value = true;
  const pending = f.vm.saveDescription();
  f.vm.detail.value = null;
  release();
  await pending;
  assert.deepEqual(f.calls, [{action: 'updateAsset', payload: {id: 'asset-0', description: '新描述'}}]);
  assert.deepEqual(f.notifications, [{message: '素材描述已保存', type: 'success'}]);
  assert.equal(f.vm.detail.value, null);
  assert.equal(f.vm.saving.value, false);
 } finally {
  release();
  f.dispose();
 }
});

test('素材详情乱序回包只显示最新选择，关闭和卸载后丢弃旧结果', async () => {
 const pending = [];
 const f = fixture({respond: (_, payload) => new Promise((resolve, reject) => pending.push({payload, resolve, reject}))});
 try {
  const [a,b] = f.state.value.assets;
  const first = f.vm.openDetail(a);
  const second = f.vm.openDetail(b);
  pending[1].resolve({...b,description:'B 的已保存描述'});
  await second;
  f.vm.editing.value = true;
  f.vm.description.value = 'B 的未保存文字';
  pending[0].resolve(a);
  await first;
  assert.equal(f.vm.detail.value.id, b.id);
  assert.equal(f.vm.description.value, 'B 的未保存文字');
  assert.equal(f.vm.editing.value, true);

  const beforeClose = f.vm.openDetail(a);
  f.vm.closeDetail();
  pending[2].resolve(a);
  await beforeClose;
  assert.equal(f.vm.detail.value, null);

  const beforeUnmount = f.vm.openDetail(a);
  f.dispose();
  pending[3].reject(Error('旧请求失败'));
  await beforeUnmount;
  assert.deepEqual(f.notifications, []);
 } finally {
  f.dispose();
 }
});

test('视觉标记的详情刷新保留新一轮选择和刷新期间的手工编辑', async () => {
 let release, started;
 const f = fixture({respond: async (action, {assetId}) => {
  if(action==='analyzeMaterial') return {runId:'mark',description:'模型描述'};
  if(action==='materialDetail' && assetId==='asset-0'){
   return new Promise(resolve => {
    release=resolve;
    started();
   });
  }
  if(action==='materialDetail') return {id:assetId,description:'第二项描述'};
 }});
 try {
  const [a,b] = f.state.value.assets;
  for(const switchAsset of [true,false]){
   f.vm.detail.value=a;
   f.vm.description.value=a.description;
   f.vm.editing.value=false;
   const refreshing=new Promise(resolve=>{started=resolve;});
   const marking=f.vm.analyze(a);
   await refreshing;
   if(switchAsset) await f.vm.openDetail(b);
   f.vm.editing.value=true;
   f.vm.description.value='还没保存的新文字';
   release({...a,description:'模型描述'});
   await marking;
   assert.equal(f.vm.detail.value.id,switchAsset?b.id:a.id);
   assert.equal(f.vm.description.value,'还没保存的新文字');
   assert.equal(f.vm.editing.value,true);
   if(!switchAsset)assert.equal(f.vm.detail.value.description,'模型描述');
  }
 } finally {
  f.dispose();
 }
});
