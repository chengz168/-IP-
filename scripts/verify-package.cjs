const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const asar=require('@electron/asar');
const hash=data=>crypto.createHash('sha256').update(data).digest('hex');
function hashFile(file){
  const digest=crypto.createHash('sha256'),buffer=Buffer.allocUnsafe(1024*1024),fd=fs.openSync(file,'r');
  try{let size;while((size=fs.readSync(fd,buffer,0,buffer.length,null))>0)digest.update(buffer.subarray(0,size));}
  finally{fs.closeSync(fd);}
  return digest.digest('hex');
}
function applicationVersionReport(source,packaged,productVersion){
  // Builder 将应用版本写入 PE；Windows 数字版本不能表达预发行标签，第四段是构建号。
  const expectedWindows=String(source.shortVersionWindows||source.version).split(/[+-]/)[0].split('.').slice(0,3).join('.');
  const value=String(productVersion||'').trim(),parts=/^(\d+)\.(\d+)\.(\d+)(?:\.(\d+))?$/.exec(value);
  const peMatches=Boolean(parts&&parts.slice(1,4).join('.')===expectedWindows);
  return {expected:source.version,packaged:packaged.version,productVersion:value,peMatches,matches:source.version===packaged.version&&peMatches,verifiedBy:'包内 package.json 应用版本与 PE 应用数字版本分别核对；PE 第四段仅作构建号记录'};
}
function startupReceiptReport(receipt,{artifacts,appVersion,now=Date.now()}){
  const reject=reason=>({verified:false,status:'invalid',reason});
  if(!receipt)return {verified:false,status:'not-provided',reason:'未提供绑定当前 EXE 与 app.asar 的启动凭据；本次只做静态核验'};
  if(receipt.schemaVersion!==1||receipt.status!=='passed'||receipt.packagedExeStarted!==true||receipt.appIsPackaged!==true)return reject('凭据未明确记录打包 EXE 启动成功与 app.isPackaged');
  if(typeof receipt.startedAt!=='string'||typeof receipt.finishedAt!=='string')return reject('启动凭据的开始、结束时间须为日期字符串');
  const started=Date.parse(receipt.startedAt),finished=Date.parse(receipt.finishedAt);
  if(!Number.isFinite(started)||!Number.isFinite(finished)||started>finished||finished>now)return reject('启动凭据的开始、结束时间无效');
  for(const name of ['exe','archive']){
    const actual=artifacts[name],recorded=receipt[name];
    if(!recorded||typeof recorded.path!=='string'||path.resolve(recorded.path)!==path.resolve(actual.path)||recorded.sha256!==actual.sha256)return reject('启动凭据与当前 '+name+' 路径或 SHA-256 不一致');
  }
  if(typeof receipt.loadedAppPath!=='string'||path.resolve(receipt.loadedAppPath)!==path.resolve(artifacts.archive.path))return reject('启动凭据未确认加载当前 app.asar');
  if(receipt.appVersion!==appVersion||typeof receipt.electronVersion!=='string'||!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(receipt.electronVersion))return reject('启动凭据缺少一致的应用版本或真实 Electron 版本');
  return {verified:true,status:'verified',startedAt:receipt.startedAt,finishedAt:receipt.finishedAt,electronVersion:receipt.electronVersion,reason:'启动凭据的 EXE、app.asar 路径及 SHA-256 均与本次产物一致'};
}
function electronRuntimeReport(expected,installed,startup){
  const packaged=startup.verified?startup.electronVersion:null;
  return {expected,installed,installedMatchesExpected:expected===installed,packaged,matches:packaged===null?null:expected===installed&&packaged===installed,verifiedBy:packaged===null?'未取得当前打包产物的运行时凭据，PE 应用版本不作为 Electron 版本':'与当前产物哈希绑定的启动凭据记录的 process.versions.electron'};
}
function readProductVersion(exe){
  return require('node:child_process').execFileSync('powershell.exe',['-NoProfile','-Command',"[Console]::Write((Get-Item -LiteralPath $env:STUDIO_VERIFY_EXE).VersionInfo.ProductVersion)"],{encoding:'utf8',windowsHide:true,env:{...process.env,STUDIO_VERIFY_EXE:exe}}).trim();
}
function verifyPackage({root=path.resolve(__dirname,'..'),releaseDir=path.join(root,'release'),receiptFile=''}={}){
const archive=path.resolve(releaseDir,'win-unpacked/resources/app.asar'),exe=path.resolve(releaseDir,'win-unpacked/超级IP智能体.exe');
const sourcePackage=JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8'));
// 本机参考素材可留在源码工作区，但不允许进入发行归档。
const isLocalMedia=value=>/^server\/(?:avatar-templates|assets)(?:\/|$)/i.test(value.replaceAll('\\','/').replace(/^\/+/,''));
if(asar.listPackage(archive).some(isLocalMedia))throw Error('发行归档包含仅限本机使用的参考素材目录');
const files=[];
function walk(directory){
  for(const entry of fs.readdirSync(path.join(root,directory),{withFileTypes:true})){
    const file=path.join(directory,entry.name);
    if(entry.name==='__pycache__'||/\.py[co]$/.test(entry.name)||isLocalMedia(file))continue;
    // Git 属性文件由打包器默认排除，只用于源码检出。
    if(entry.isFile()&&entry.name==='.gitattributes')continue;
    if(entry.isDirectory())walk(file);
    else files.push(file);
  }
}
for(const dir of ['server','electron','dist','integrations/indextts-local','integrations/local-link-extractor','integrations/musetalk-local','integrations/qwen-voice-design','integrations/portrait-matting'])walk(dir);
// 注音词典在正式生成时才加载，源码一致之外也核对其真实运行入口。
files.push(path.normalize('node_modules/pinyin/lib/cjs/pinyin.js'));
const checked=files.map(file=>{const sourceHash=hash(fs.readFileSync(path.join(root,file)));const packagedHash=hash(asar.extractFile(archive,file));return {file,sha256:sourceHash,matches:sourceHash===packagedHash};});
// Python 按真实磁盘路径启动；仅进入归档但未解包不能视为运行资源齐备。
const pythonRuntimeFiles=['integrations/local-link-extractor/worker.py','server/local-indextts.py','integrations/indextts-local/model-manifest.json','integrations/indextts-local/scripts/tts.py','integrations/indextts-local/scripts/common.py','integrations/indextts-local/scripts/worker.py','integrations/indextts-local/scripts/audio_headroom.py','integrations/indextts-local/scripts/download_models.py','integrations/indextts-local/scripts/download_plan.py',...['worker.py','check.py','model_backend.py','face_selection.py','stream_encoder.py','model-manifest.json'].map(name=>'integrations/musetalk-local/'+name)];
const localRuntime={pythonResources:pythonRuntimeFiles.map(file=>({file,unpacked:asar.statFile(archive,path.normalize(file)).unpacked===true})),modelWeightsBundled:false,inferenceVerifiedByPackage:false};
for(const file of ['integrations/qwen-voice-design/worker.py','integrations/qwen-voice-design/manifest.json'])localRuntime.pythonResources.push({file,unpacked:asar.statFile(archive,path.normalize(file)).unpacked===true});
// 人物处理工作器必须同时进入源码一致性检查与真实磁盘解包检查。
localRuntime.pythonResources.push({file:'integrations/portrait-matting/worker.py',unpacked:asar.statFile(archive,path.normalize('integrations/portrait-matting/worker.py')).unpacked===true});
localRuntime.pythonResources.push({file:'integrations/portrait-matting/skin-mask-worker.py',unpacked:asar.statFile(archive,path.normalize('integrations/portrait-matting/skin-mask-worker.py')).unpacked===true});
const dependencyBytes=asar.extractFile(archive,path.join('node_modules','pinyin','package.json')),dependency=JSON.parse(dependencyBytes.toString()),dependencySourceBytes=fs.readFileSync(path.join(root,'node_modules/pinyin/package.json')),dependencySource=JSON.parse(dependencySourceBytes.toString()),appPackage=JSON.parse(asar.extractFile(archive,'package.json').toString());
// electron-builder实测去掉bugs/scripts/keywords，运行声明和许可证仍须完全相同。
const buildRemovedFields=['bugs','scripts','keywords'],normalizedSource={...dependencySource};for(const key of buildRemovedFields)delete normalizedSource[key];
const normalize=value=>JSON.stringify(Object.fromEntries(Object.keys(value).sort().map(key=>[key,value[key]])));
const metadataVerified=normalize(normalizedSource)===normalize(dependency),pinyinRuntimeVerified=dependency.version==='4.0.0'&&appPackage.dependencies.pinyin==='4.0.0'&&metadataVerified&&checked.filter(item=>item.file.startsWith('node_modules')).every(item=>item.matches);
const report={checkedAt:new Date().toISOString(),archive,files:checked,sourceMatchesPackage:checked.every(item=>item.matches)&&pinyinRuntimeVerified,pinyinRuntime:{version:dependency.version,appDependency:appPackage.dependencies.pinyin,entry:'node_modules/pinyin/lib/cjs/pinyin.js',hashVerified:pinyinRuntimeVerified,metadata:{sourceSha256:hash(dependencySourceBytes),packagedSha256:hash(dependencyBytes),rawBytesEqual:dependencySourceBytes.equals(dependencyBytes),buildRemovedFields,remainingFieldsEqual:metadataVerified}}};
report.localRuntime=localRuntime;
report.applicationVersion=applicationVersionReport(sourcePackage,appPackage,readProductVersion(exe));
report.artifacts={exe:{path:exe,sha256:hashFile(exe)},archive:{path:archive,sha256:hashFile(archive)}};
// 只有显式提供且与本次产物双哈希绑定的凭据才能证明已启动；不自动借用历史验收记录。
try{
  const receipt=receiptFile?JSON.parse(fs.readFileSync(receiptFile,'utf8')):null;
  report.startupEvidence=startupReceiptReport(receipt,{artifacts:report.artifacts,appVersion:appPackage.version});
}catch(error){report.startupEvidence={verified:false,status:'invalid',reason:'启动凭据无法读取或解析：'+error.message};}
report.startupEvidence.receiptFile=receiptFile?path.resolve(receiptFile):null;
report.startupVerified=report.startupEvidence.verified;
report.startupLimitation=report.startupEvidence.reason;
const expectedElectron=sourcePackage.devDependencies.electron,installedElectron=JSON.parse(fs.readFileSync(path.join(root,'node_modules/electron/package.json'),'utf8')).version;
report.electronRuntime=electronRuntimeReport(expectedElectron,installedElectron,report.startupEvidence);
report.sourceMatchesPackage=report.sourceMatchesPackage&&localRuntime.pythonResources.every(file=>file.unpacked)&&report.applicationVersion.matches;
report.verificationPassed=report.sourceMatchesPackage&&report.electronRuntime.installedMatchesExpected&&(!receiptFile||(report.startupVerified&&report.electronRuntime.matches));
return report;
}
module.exports={applicationVersionReport,startupReceiptReport,electronRuntimeReport,readProductVersion,verifyPackage};
if(require.main===module){
  try{
    const args=process.argv.slice(2);
    if(args.length>1||args.some(value=>!value.startsWith('--startup-receipt=')||!value.slice('--startup-receipt='.length)))throw Error('用法：node scripts/verify-package.cjs [--startup-receipt=启动凭据.json]；凭据须记录 schemaVersion=1、status=passed、packagedExeStarted、appIsPackaged、startedAt/finishedAt、exe/archive 的 path/sha256、loadedAppPath、appVersion 和 electronVersion');
    const receiptFile=args[0]?.slice('--startup-receipt='.length)||'',report=verifyPackage({receiptFile});
    const file=path.resolve(__dirname,'../evidence/validation/package-report.json');
    fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.writeFileSync(file,JSON.stringify(report,null,2));
    console.log(JSON.stringify({file,checkedFiles:report.files.length,sourceMatchesPackage:report.sourceMatchesPackage,verificationPassed:report.verificationPassed,startupVerified:report.startupVerified,startupEvidenceStatus:report.startupEvidence.status},null,2));
    if(!report.verificationPassed)process.exitCode=1;
  }catch(error){console.error('安装包核验失败：'+error.message);process.exitCode=1;}
}
