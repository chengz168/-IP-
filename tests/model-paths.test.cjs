const test=require('node:test');
const assert=require('node:assert/strict');
const {paths,defaultProviderPaths,remapModelPath,remapProviderPaths}=require('../server/model-paths.cjs');

test('Windows 默认模型根目录统一为 E 盘',()=>{
  if(process.platform!=='win32')return;
  assert.equal(paths.modelRoot,'E:\\AI-Runtimes\\super-ip');
  assert.equal(defaultProviderPaths().indexttsHome,'E:\\AI-Runtimes\\super-ip\\indextts-2.5');
  assert.equal(defaultProviderPaths().musetalkHome,'E:\\AI-Runtimes\\super-ip\\musetalk-1.5');
});

test('旧 D 盘和用户 Whisper 缓存路径只迁移配置指向，不改写历史字段',()=>{
  assert.equal(remapModelPath('D:/AI-Runtimes/super-ip/musetalk-1.5').replaceAll('\\','/'),'E:/AI-Runtimes/super-ip/musetalk-1.5');
  assert.equal(remapModelPath('D:\\AI-Runtimes\\super-ip\\portrait-matting\\rvm.onnx'),'E:\\AI-Runtimes\\super-ip\\portrait-matting\\rvm.onnx');
  assert.equal(remapModelPath('C:/Users/DELL/.cache/whisper/small'),'E:/AI-Runtimes/super-ip/whisper/small');
  assert.equal(remapModelPath('D:/我的智能体/超级IP智能体/.research-venv').replaceAll('\\','/'),'E:/AI-Runtimes/super-ip/whisper/.venv');
  const provider=remapProviderPaths({musetalkHome:'D:/AI-Runtimes/super-ip/musetalk-1.5',unrelated:'D:/draft'});
  assert.equal(provider.musetalkHome.replaceAll('\\','/'),'E:/AI-Runtimes/super-ip/musetalk-1.5');
  assert.equal(provider.unrelated,'D:/draft');
});
