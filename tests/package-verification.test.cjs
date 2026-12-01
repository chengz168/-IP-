const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const {applicationVersionReport,startupReceiptReport,electronRuntimeReport}=require('../scripts/verify-package.cjs');

const artifacts={
  exe:{path:path.resolve('release/win-unpacked/超级IP智能体.exe'),sha256:'a'.repeat(64)},
  archive:{path:path.resolve('release/win-unpacked/resources/app.asar'),sha256:'b'.repeat(64)},
};
const now=Date.parse('2026-12-01T05:00:00Z');
const options={artifacts,appVersion:'0.1.1',now};
const receipt=()=>({
  schemaVersion:1,status:'passed',packagedExeStarted:true,appIsPackaged:true,
  startedAt:'2026-12-01T04:00:00Z',finishedAt:'2026-12-01T04:01:00Z',
  exe:{...artifacts.exe},archive:{...artifacts.archive},loadedAppPath:artifacts.archive.path,
  appVersion:'0.1.1',electronVersion:'40.10.6',
});

test('应用 ProductVersion 使用应用版本核对，不与 Electron 版本混比',()=>{
  const application=applicationVersionReport({version:'0.1.1'},{version:'0.1.1'},'0.1.1.0');
  assert.equal(application.matches,true);
  const runtime=electronRuntimeReport('40.10.6','40.10.6',startupReceiptReport(null,options));
  assert.equal(runtime.installedMatchesExpected,true);
  assert.equal(runtime.packaged,null);
  assert.equal(runtime.matches,null);
});

test('包内应用版本或 PE 版本不一致均拒绝，PE 第四段允许独立构建号',()=>{
  assert.equal(applicationVersionReport({version:'0.1.1'},{version:'0.1.0'},'0.1.1.0').matches,false);
  assert.equal(applicationVersionReport({version:'0.1.1'},{version:'0.1.1'},'40.10.6.0').matches,false);
  assert.equal(applicationVersionReport({version:'0.1.1'},{version:'0.1.1'},'0.1.1.28').matches,true);
  assert.equal(applicationVersionReport({version:'0.1.1-beta.1'},{version:'0.1.1-beta.1'},'0.1.1.0').matches,true);
  assert.equal(applicationVersionReport({version:'0.1.1',shortVersionWindows:'1.2.3.4'},{version:'0.1.1'},'1.2.3.4').matches,true);
  for(const value of ['',null,'0.1.1.x','0.1.1.0 extra','0.1.1.0.0'])assert.equal(applicationVersionReport({version:'0.1.1'},{version:'0.1.1'},value).matches,false);
});

test('没有凭据或只有历史桌面步骤，不能声称当前产物已启动',()=>{
  assert.equal(startupReceiptReport(null,options).status,'not-provided');
  const historical={startedAt:'2026-11-25T16:18:51Z',finishedAt:'2026-11-25T16:19:03Z',steps:[{name:'隔离桌面检查结束',pageErrors:[]}]};
  const report=startupReceiptReport(historical,options);
  assert.equal(report.verified,false);
  assert.equal(report.status,'invalid');
});

test('明确成功且路径、双哈希、应用与运行时版本齐备才认可本次启动',()=>{
  const report=startupReceiptReport(receipt(),options);
  assert.equal(report.verified,true);
  assert.equal(report.status,'verified');
  const runtime=electronRuntimeReport('40.10.6','40.10.6',report);
  assert.equal(runtime.packaged,'40.10.6');
  assert.equal(runtime.matches,true);
});

for(const name of ['exe','archive']){
  test('重打包后 '+name+' 哈希变化，旧凭据失效',()=>{
    const value=receipt();value[name].sha256='c'.repeat(64);
    assert.equal(startupReceiptReport(value,options).verified,false);
  });
  test('同内容不同 '+name+' 路径不能借用另一产物的启动凭据',()=>{
    const value=receipt();value[name].path=path.resolve('other',name);
    assert.equal(startupReceiptReport(value,options).verified,false);
  });
}

for(const field of ['schemaVersion','status','packagedExeStarted','appIsPackaged','startedAt','finishedAt','exe','archive','loadedAppPath','appVersion','electronVersion']){
  test('启动凭据缺少 '+field+' 时保守拒绝',()=>{
    const value=receipt();delete value[field];
    assert.equal(startupReceiptReport(value,options).verified,false);
  });
}

test('时间倒置、未来、错误 asar 加载路径及版本不符均拒绝',()=>{
  for(const patch of [
    {startedAt:'2026-12-01T04:02:00Z'},
    {finishedAt:'2026-12-01T06:00:00Z'},
    {startedAt:'无效日期'},
    {startedAt:1},
    {finishedAt:1},
    {loadedAppPath:path.resolve('electron/main.cjs')},
    {appVersion:'0.1.0'},
    {electronVersion:'0.1.1.0'},
  ])assert.equal(startupReceiptReport({...receipt(),...patch},options).verified,false);
});

test('启动成功不能掩盖真实 Electron 版本与项目要求不符',()=>{
  const startup=startupReceiptReport({...receipt(),electronVersion:'39.0.0'},options);
  assert.equal(startup.verified,true);
  assert.equal(electronRuntimeReport('40.10.6','40.10.6',startup).matches,false);
  assert.equal(electronRuntimeReport('40.10.6','39.0.0',startup).installedMatchesExpected,false);
});
