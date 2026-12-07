const {test}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const vue=require('vue'),sfc=require('@vue/compiler-sfc');

function fixture(){
 const props=vue.reactive({page:'settings',view:'new',open:false}),busy=vue.ref(''),workflowLocked=vue.ref(false);
 const actions=[],listeners=new Map(),doc={activeElement:null,addEventListener:(name,fn)=>listeners.set(name,fn),removeEventListener:(name,fn)=>{assert.equal(listeners.get(name),fn);listeners.delete(name);}};
 let mount,unmount,focused=0;
 const context={...vue,useId:()=> 'test-menu',inject:()=>({busy,workflowLocked,navigate:id=>actions.push(id),newTask:()=>actions.push('create')}),onMounted:fn=>mount=fn,onBeforeUnmount:fn=>unmount=fn,I:{}};
 const filename=path.resolve(__dirname,'../src/components/WorkspaceNavigation.vue'),{descriptor}=sfc.parse(fs.readFileSync(filename,'utf8'));
 const script=sfc.compileScript(descriptor,{id:'workspace-menu'}).content.replace(/^import .*;\r?\n/gm,'').replace('export default','return');
 const component=new Function(...Object.keys(context),script)(...Object.values(context)),scope=vue.effectScope();
 const vm=scope.run(()=>component.setup(props,{expose(){},emit:(name,value)=>{assert.equal(name,'update:open');props.open=value;}}));
 // 原生 DOM 不会被 Vue 深度代理，夹具也保持相同的对象身份。
 const root=vue.markRaw({ownerDocument:doc,contains:target=>target==='inside'});
 vm.root.value=root;vm.trigger.value={focus:()=>focused++};
 const buttons=Array.from({length:3},(_,index)=>({focus:()=>{doc.activeElement=buttons[index];}}));
 vm.panel.value={querySelectorAll:()=>buttons};mount();
 return {vm,props,busy,workflowLocked,actions,listeners,doc,buttons,focused:()=>focused,cleanup(){unmount();scope.stop();}};
}

test('选择页面与新建创作关闭菜单并转交原有业务方法，在途任务禁止新建',()=>{
 const f=fixture();try{
  f.props.open=true;f.vm.selectPage('voices');assert.equal(f.props.open,false);assert.deepEqual(f.actions,['voices']);assert.equal(f.focused(),1);
  f.props.open=true;f.busy.value='保存中';f.vm.createTask();assert.equal(f.props.open,true);assert.deepEqual(f.actions,['voices']);
  f.busy.value='';f.workflowLocked.value=true;f.vm.createTask();assert.deepEqual(f.actions,['voices']);
  f.workflowLocked.value=false;f.vm.createTask();assert.equal(f.props.open,false);assert.deepEqual(f.actions,['voices','create']);
 }finally{f.cleanup();}
});

test('方向键、首尾键循环移动焦点，上箭头可从最后一个菜单项打开',async()=>{
 const f=fixture();try{
  f.vm.openMenu(true);await vue.nextTick();await vue.nextTick();assert.equal(f.doc.activeElement,f.buttons[2]);
  let prevented=0;const key=key=>f.vm.moveFocus({key,preventDefault:()=>prevented++});
  key('ArrowDown');assert.equal(f.doc.activeElement,f.buttons[0]);
  key('ArrowUp');assert.equal(f.doc.activeElement,f.buttons[2]);
  key('Home');assert.equal(f.doc.activeElement,f.buttons[0]);
  key('End');assert.equal(f.doc.activeElement,f.buttons[2]);
  key('Tab');assert.equal(prevented,4);
 }finally{f.cleanup();}
});

test('外部点击或焦点移出关闭菜单且不抢焦点，卸载移除监听',()=>{
 const f=fixture();f.props.open=true;
 f.listeners.get('pointerdown')({target:'inside'});assert.equal(f.props.open,true);
 f.listeners.get('focusin')({target:'outside'});assert.equal(f.props.open,false);assert.equal(f.focused(),0);
 f.props.open=true;f.listeners.get('pointerdown')({target:'outside'});assert.equal(f.props.open,false);
 f.cleanup();assert.equal(f.listeners.size,0);
});

test('新旧创作入口分别高亮，资源与设置按当前页面高亮',()=>{
 const f=fixture();try{
  assert(f.vm.selected('settings'));assert(!f.vm.selected('new'));
  f.props.page='workflow';assert(f.vm.selected('new'));assert(!f.vm.selected('old'));
  f.props.view='old';assert(f.vm.selected('old'));assert(!f.vm.selected('new'));assert(!f.vm.selected('settings'));
 }finally{f.cleanup();}
});
