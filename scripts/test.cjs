const fs=require('node:fs');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const {existingMediaTools}=require('../server/model-paths.cjs');
const {configurePortraitPython}=require('./test-runtime-paths.cjs');

// 真实媒体回归需要本机已核实的 FFmpeg/FFprobe；只注入进程环境，不写入用户设置。
const tools=existingMediaTools();
if(tools){
  process.env.FFMPEG_PATH=process.env.FFMPEG_PATH||tools.ffmpeg;
  process.env.FFPROBE_PATH=process.env.FFPROBE_PATH||tools.ffprobe;
}
// 人物真实处理测试沿用模型目录中的本机Python配置，避免命中已迁移的旧路径。
configurePortraitPython();
const projectRoot=path.resolve(__dirname,'..');
const tests=fs.readdirSync(path.join(projectRoot,'tests'))
  .filter(name=>name.endsWith('.test.cjs'))
  .sort()
  .map(name=>path.join('tests',name));
// 测试参数使用相对路径，避免深目录下重复的绝对路径超过 Windows 命令行限制。
const result=spawnSync(process.execPath,['--test',...tests],{cwd:projectRoot,stdio:'inherit',env:process.env});
if(result.error){
  console.error(result.error.message);
  process.exit(1);
}
process.exit(result.status??1);
