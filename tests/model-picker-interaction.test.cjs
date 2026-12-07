const {test}=require('node:test');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const vue=require('vue'),sfc=require('@vue/compiler-sfc'),{compile}=require('@vue/compiler-dom'),{renderToString}=require('@vue/server-renderer');

async function pickerFixture(overrides={}){
 const filename=path.resolve(__dirname,'../src/components/ModelPicker.vue');
 const {descriptor,errors}=sfc.parse(fs.readFileSync(filename,'utf8'),{filename});assert.deepEqual(errors,[]);
 const script=sfc.compileScript(descriptor,{id:'picker-interaction'}),code=script.content.replace(/^import .*;\r?\n/gm,'').replace('export default','return');
 const component=new Function('computed','useId',code)(vue.computed,vue.useId);
 const render=new Function('Vue',compile(descriptor.template.content,{mode:'function',prefixIdentifiers:true}).code)(vue);
 const events=[],props={modelValue:'saved-model',label:'受控模型',models:[],phase:'idle',message:'',allowManual:true,disabled:false,fixed:false,...overrides};
 let tree;
 const html=await renderToString(vue.createSSRApp({...component,setup(input){return {...vue.toRefs(input),...component.setup(input,{expose(){},emit:(...args)=>events.push(args)})};},render(...args){tree=render.call(this,...args);return tree;}},props));
 return {tree,html,events};
}
function findNode(tree,predicate){
 if(!tree||typeof tree!=='object')return;
 if(predicate(tree))return tree;
 for(const child of Array.isArray(tree.children)?tree.children:[]){const found=findNode(child,predicate);if(found)return found;}
}
test('真实选择器自定义输入携带手填来源，列表选择保持原有事件参数',async()=>{
 const f=await pickerFixture({models:[{id:'candidate'}]});
 findNode(f.tree,node=>node.type==='input').props.onInput({target:{value:'custom-model'}});
 findNode(f.tree,node=>node.type==='select').props.onChange({target:{value:'candidate'}});
 assert.deepEqual(f.events,[['update:modelValue','custom-model',{manual:true}],['update:modelValue','candidate']]);
});
test('真实选择器加载、空态、错误、超时与取消都保留现有模型及明确提示',async()=>{
 for(const phase of ['loading','empty','error','timeout','cancelled']){
  const f=await pickerFixture({phase,allowManual:false});
  assert.match(f.html,/saved-model（当前配置/);assert.match(f.html,/当前配置已保留|正在读取模型列表/);
  assert.equal(findNode(f.tree,node=>node.type==='select').props.disabled,true);
  assert.equal(Boolean(findNode(f.tree,node=>node.props?.['aria-label']==='取消读取受控模型列表')),phase==='loading');
 }
});
test('禁用时锁定模型与刷新，加载中保留可用取消入口',async()=>{
 const f=await pickerFixture({disabled:true,phase:'loading'});
 assert.equal(findNode(f.tree,node=>node.type==='input').props.disabled,true);
 assert.equal(findNode(f.tree,node=>node.props?.['aria-label']==='刷新受控模型列表').props.disabled,true);
 const cancel=findNode(f.tree,node=>node.props?.['aria-label']==='取消读取受控模型列表');cancel.props.onClick();
 assert.deepEqual(f.events,[['cancel']]);
});
