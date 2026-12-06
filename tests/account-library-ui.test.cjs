const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {parse,compileScript,compileTemplate}=require('@vue/compiler-sfc');

test('非抖音账号的连接检查禁用时显示明确原因并关联到按钮',()=>{
 const filename=path.resolve(__dirname,'../src/components/AccountLibrary.vue');
 const {descriptor,errors}=parse(fs.readFileSync(filename,'utf8'),{filename});
 assert.deepEqual(errors,[]);
 const script=compileScript(descriptor,{id:'account-library-ui'});
 assert.deepEqual(compileTemplate({
  id:'account-library-ui',
  source:descriptor.template.content,
  filename,
  compilerOptions:{bindingMetadata:script.bindings}
 }).errors,[]);
 assert.match(descriptor.template.content,/account\.platform==='抖音'\?\(account\.connection\?\.message\|\|'请登录并检查平台连接'\):'当前平台暂不支持连接检查。'/);
 assert.match(descriptor.template.content,/:aria-describedby="'account-connection-note-'\+account\.id"/u);
 assert.match(descriptor.template.content,/:title="account\.platform==='抖音'\?undefined:'当前平台暂不支持连接检查'"/u);
});
