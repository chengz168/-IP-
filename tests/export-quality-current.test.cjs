const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createService}=require('./support/licensed-service.cjs');
const {ProductionReview,reviewItems}=require('../server/production-review.cjs');

function deferred(){let resolve;const promise=new Promise(done=>{resolve=done;});return {promise,resolve};}
function fixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'export-quality-current-'));
 const exitListeners=new Set(process.listeners('exit'));
 t.after(()=>{
  for(const listener of process.listeners('exit'))if(!exitListeners.has(listener))process.removeListener('exit',listener);
  // 只删除本测试创建的独立目录，不接触正式工作区或正式导出目录。
  assert(path.basename(root).startsWith('export-quality-current-'));
  assert.equal(path.dirname(path.resolve(root)).toLowerCase(),path.resolve(os.tmpdir()).toLowerCase());
  fs.rmSync(root,{recursive:true,force:true});
 });
 const service=createService(root),store=service.store,draft=store.draft();
 assert(service.publisher.productionReview instanceof ProductionReview);
 // 媒体是非空假字节；摘要、Store持久化和素材复制真实执行，解码结果明确使用夹具。
 const source=path.join(root,'fixture-video.mp4');fs.writeFileSync(source,'隔离导出媒体夹具，不是可播放视频');
 const video=store.addAsset(source,{type:'video'});
 Object.assign(draft,{confirmed:true,sourceText:'隔离测试原文',finalText:'隔离测试原文'});
 Object.assign(draft.edit,{sourceId:video.id,resultId:video.id,subtitlesEnabled:false});
 Object.assign(draft.publish,{title:'隔离发布标题',description:'隔离发布描述',tags:['隔离标签']});
 service.media.probe=async()=>({streams:[{codec_type:'video',width:1080,height:1920}],format:{duration:5}});
 store.save();
 const outputDir=store.outputDir();assert.equal(outputDir,path.join(root,'outputs'));
 return {service,store,id:draft.id,video,outputDir};
}
async function saveQuality(f,status='approved'){
 const view=await f.service.invoke('getProductionReview',{id:f.id});
 return f.service.invoke('saveProductionReview',{
  id:f.id,fingerprint:view.fingerprint,historyVersion:view.historyVersion,status,
  checked:Object.fromEntries(reviewItems.map(item=>[item.id,true])),
  notes:status==='approved'?'隔离测试通过记录，仅验证凭据契约，不代表实际人工审片':'隔离测试撤回记录，要求修改'
 });
}
function assertNoExportSuccess(f){
 assert.equal(f.store.data.publishRecords.length,0,'失败不能登记导出成功');
 assert(!f.store.draft(f.id).publish.recordId,'失败不能回填成功记录ID');
 const disk=JSON.parse(fs.readFileSync(f.store.file,'utf8'));
 assert.equal(disk.publishRecords.length,0,'落盘状态不能宣称导出成功');
 assert(!disk.drafts.find(d=>d.id===f.id).publish.recordId);
}

test('当前凭据未变化时真实导出可登记成功，夹具字节被真实复制',async t=>{
 const f=fixture(t);await saveQuality(f);
 const result=await f.service.invoke('exportPackage',{id:f.id});
 assert.equal(result.status,'exported');assert.equal(path.dirname(result.directory),f.outputDir);
 assert.deepEqual(fs.readFileSync(path.join(result.directory,'video.mp4')),fs.readFileSync(f.video.path));
 const metadata=JSON.parse(fs.readFileSync(path.join(result.directory,'发布信息.json'),'utf8'));
 assert.equal(metadata.status,'exported');assert.equal(metadata.title,'隔离发布标题');
 assert.equal(f.store.data.publishRecords.length,1);assert.equal(f.store.draft(f.id).publish.recordId,result.id);
});

for(const field of ['finalText','title']){
 test('异步人工门禁返回前替换草稿的'+field+'不能沿用旧凭据导出', {timeout:10000},async t=>{
  const f=fixture(t);await saveQuality(f);
  const entered=deferred(),release=deferred(),original=f.service.publisher.assertQualityApproved.bind(f.service.publisher);
  t.after(()=>release.resolve());
  // 先完成真实ProductionReview与当前凭据校验，再在返回调用方前暂停；不伪造门禁通过。
  t.mock.method(f.service.publisher,'assertQualityApproved',async id=>{
   const approval=await original(id);entered.resolve(approval);await release.promise;return approval;
  });
  const old=f.store.draft(f.id),beforeFiles=fs.readdirSync(f.outputDir);
  const outcome=f.service.invoke('exportPackage',{id:f.id}).then(value=>({value}),error=>({error}));
  await Promise.race([entered.promise,outcome.then(result=>{throw result.error||Error('导出未经过预期异步检查点');})]);
  const next=structuredClone(old);
  if(field==='finalText')next.finalText='并发修改后的文案';else next.publish.title='并发修改后的发布标题';
  f.store.updateDraft(next);
  assert.notEqual(f.store.draft(f.id),old,'必须模拟替换对象，不能只修改旧对象');
  assert.equal(old.finalText,'隔离测试原文');assert.equal(old.publish.title,'隔离发布标题');
  release.resolve();const result=await outcome;
  assert(result.error,'内容变化后必须拒绝，不得返回导出成功');
  assert.match(result.error.message,/成片质量复核已变化或失效/);assert.equal(result.value,undefined);
  assert.deepEqual(fs.readdirSync(f.outputDir),beforeFiles,'复制前拦截不得创建发布包');
  assertNoExportSuccess(f);
 });
}

for(const status of ['needs-changes','approved']){
 test('复制后'+(status==='needs-changes'?'复核撤回':'通过凭据换版')+'必须拒绝且不登记导出成功',async t=>{
  const f=fixture(t);await saveQuality(f);
  const originalHistory=structuredClone(f.store.draft(f.id).artifacts.productionReviews);
  // 两份历史都由真实ProductionReview.save生成；只在隔离Store回放并发提交快照。
  await saveQuality(f,status);
  const changedHistory=structuredClone(f.store.draft(f.id).artifacts.productionReviews);
  assert.notEqual(changedHistory[0].id,originalHistory[0].id);
  f.store.draft(f.id).artifacts.productionReviews=structuredClone(originalHistory);f.store.save();
  const originalCopy=fs.copyFileSync,copied=[];
  t.mock.method(fs,'copyFileSync',(source,destination,...options)=>{
   const result=originalCopy(source,destination,...options);
   if(source===f.video.path&&path.dirname(path.dirname(destination))===f.outputDir){
    copied.push(destination);
    // 同步复制不让出事件循环；此检查点模拟复制后已提交的并发复核变更。
    f.store.draft(f.id).artifacts.productionReviews=structuredClone(changedHistory);f.store.save();
   }
   return result;
  });
  await assert.rejects(f.service.invoke('exportPackage',{id:f.id}),/成片质量复核已变化或失效/);
  assert.equal(copied.length,1,'必须真实到达复制后的校验边界');
  assert.deepEqual(fs.readFileSync(copied[0]),fs.readFileSync(f.video.path));
  assert(!fs.existsSync(path.join(path.dirname(copied[0]),'发布信息.json')),'拒绝后不能写成功元数据');
  assert.equal(f.store.draft(f.id).artifacts.productionReviews[0].status,status);
  assert.equal(f.store.draft(f.id).artifacts.productionReviews[0].id,changedHistory[0].id);
  assertNoExportSuccess(f);
 });
}
