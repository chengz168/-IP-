const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {referenceMediaSignals}=require('../server/reference-media-signals.cjs');
const {existingMediaTools}=require('../server/model-paths.cjs');
const {runProcess}=require('../server/media.cjs');

const ffmpeg=existingMediaTools()?.ffmpeg;
test('用真实媒体测量画面突变和低音量，不生成字幕或镜头语义',{skip:!ffmpeg},async t=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'reference-signals-'));
 t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
 const file=path.join(directory,'signals.mp4');
 await runProcess(ffmpeg,['-v','error','-f','lavfi','-i','color=black:s=160x288:r=12:d=1','-f','lavfi','-i','color=white:s=160x288:r=12:d=1','-f','lavfi','-i','anullsrc=r=16000:cl=mono','-filter_complex','[0:v][1:v]concat=n=2:v=1:a=0[v]','-map','[v]','-map','2:a:0','-t','2','-c:v','libx264','-c:a','aac',file]);
 const result=await referenceMediaSignals({file,duration:2,hasAudio:true,hasVideo:true,ffmpeg,runProcess});
 assert.equal(result.status,'measured');
 assert.equal(result.fullDuration,true);
 assert.ok(result.cuts.some(row=>Math.abs(row.time-1)<.1),JSON.stringify(result));
 assert.ok(result.lowAudio.some(row=>row.start===0&&row.end>1.9));
});
