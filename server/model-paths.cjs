const path=require('node:path');
const os=require('node:os');

// 统一管理本机模型、缓存和运行时目录；Windows 默认使用 E 盘，避免新安装继续落到 D 盘。
const defaultRoot=process.platform==='win32'?'E:\\AI-Runtimes\\super-ip':path.join(os.homedir(),'.cache','super-ip');
const modelRoot=path.resolve(String(process.env.SUPER_IP_MODEL_ROOT||defaultRoot).trim());
const voiceStudioRoot=process.platform==='win32'?'E:\\AI-Runtimes\\VoiceStudio':path.join(modelRoot,'voicestudio');
const paths=Object.freeze({
  modelRoot,
  voiceStudioRoot,
  voiceStudioData:path.join(voiceStudioRoot,'data'),
  voiceStudioCache:path.join(voiceStudioRoot,'models-cache'),
  voiceStudioEngines:path.join(voiceStudioRoot,'engines'),
  indexttsHome:path.join(modelRoot,'indextts-2.5'),
  musetalkHome:path.join(modelRoot,'musetalk-1.5'),
  voiceDesignHome:path.join(modelRoot,'qwen3-tts-voice-design'),
  portraitHome:path.join(modelRoot,'portrait-matting'),
  portraitModel:path.join(modelRoot,'portrait-matting','rvm_mobilenetv3_fp32.onnx'),
  whisperHome:path.join(modelRoot,'whisper','small'),
  extractHome:path.join(modelRoot,'link-extractor'),
  extractPackagePath:path.join(modelRoot,'link-extractor','2026.10.26','package'),
  asrPythonPath:path.join(modelRoot,'whisper','.venv','Scripts','python.exe')
});

const legacyRoots=[
  ['D:/AI-Runtimes/super-ip',modelRoot.replaceAll('\\','/')],
  ['D:\\AI-Runtimes\\super-ip',modelRoot],
  ['D:/我的智能体/超级IP智能体/.research-venv',path.join(modelRoot,'whisper','.venv').replaceAll('\\','/')],
  ['D:\\我的智能体\\超级IP智能体\\.research-venv',path.join(modelRoot,'whisper','.venv')],
  ['C:/Users/DELL/.cache/whisper/small',paths.whisperHome.replaceAll('\\','/')],
  ['C:\\Users\\DELL\\.cache\\whisper\\small',paths.whisperHome]
];

function remapModelPath(value){
  if(typeof value!=='string'||!value.trim())return value;
  const raw=value.trim();
  for(const [from,to] of legacyRoots){
    if(raw===from)return to;
    if(raw.startsWith(from+path.sep)||raw.startsWith(from+'/')||raw.startsWith(from+'\\'))return path.join(to,raw.slice(from.length).replace(/^[/\\]+/,''));
  }
  return raw;
}

function remapProviderPaths(provider={}){
  const next={...provider};
  for(const key of ['indexttsHome','musetalkHome','voiceDesignHome','portraitPython','portraitModel','asrPythonPath','asrModelPath','extractPackagePath'])if(typeof next[key]==='string')next[key]=remapModelPath(next[key]);
  return next;
}

function defaultProviderPaths(){return {indexttsHome:paths.indexttsHome,musetalkHome:paths.musetalkHome,voiceDesignHome:paths.voiceDesignHome,portraitPython:path.join(paths.voiceDesignHome,'.venv','Scripts','python.exe'),portraitModel:paths.portraitModel,asrModelPath:paths.whisperHome,asrPythonPath:paths.asrPythonPath,extractPackagePath:paths.extractPackagePath};}

module.exports={paths,modelRoot,defaultProviderPaths,remapModelPath,remapProviderPaths};
