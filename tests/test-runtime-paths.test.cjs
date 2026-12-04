const {test}=require('node:test');
const assert=require('node:assert/strict');
const {configurePortraitPython}=require('../scripts/test-runtime-paths.cjs');

test('测试运行器从本机模型目录注入已存在的人物Python',()=>{
  const env={};
  configurePortraitPython(env,{existsSync:file=>file==='E:/runtime/python.exe',providerPaths:{portraitPython:'E:/runtime/python.exe'}});
  assert.equal(env.PORTRAIT_PYTHON,'E:/runtime/python.exe');
});

test('测试运行器保留显式覆盖的人物Python路径',()=>{
  const env={PORTRAIT_PYTHON:'C:/custom/python.exe'};
  configurePortraitPython(env,{existsSync:()=>true,providerPaths:{portraitPython:'E:/runtime/python.exe'}});
  assert.equal(env.PORTRAIT_PYTHON,'C:/custom/python.exe');
});
