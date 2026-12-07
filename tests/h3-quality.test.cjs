const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {existingMediaTools}=require('../server/model-paths.cjs');
const {runProcess}=require('../server/media.cjs');
const {parseH3QualityLog,inspectH3VisualQuality}=require('../server/h3-quality.cjs');

test('H3 画面预审解析黑边和模糊风险，并保留人工门禁',()=>{
  const result=parseH3QualityLog(
    '[Parsed_cropdetect_0] crop=540:900:18:62\n[Parsed_blurdetect_1] blur mean: 20.4',
    {width:576,height:1024}
  );
  assert.equal(result.version,'h3-visual-quality-v1');
  assert.deepEqual(result.crop,{width:540,height:900,x:18,y:62});
  assert.equal(result.analyzedFrames,1);
  assert.equal(result.blurRisk,'high');
  assert.equal(result.qualityAccepted,false);
  assert.equal(result.manualReviewRequired,true);
  assert.match(result.warnings.join('；'),/黑边/);
  assert.match(result.warnings.join('；'),/模糊/);
});

test('无可疑边缘时不伪造质量通过，仍要求人工复核',()=>{
  const result=parseH3QualityLog('crop=576:1024:0:0\nblur mean: 5.2',{width:576,height:1024});
  assert.deepEqual(result.warnings,[]);
  assert.equal(result.blurRisk,'low');
  assert.equal(result.qualityAccepted,false);
  assert.equal(result.manualReviewRequired,true);
});

test('片头裁边不会被后续全幅画面掩盖，末尾样本有界',()=>{
  const result=parseH3QualityLog(
    ['crop=576:900:0:62',...Array(24).fill('crop=576:1024:0:0'),'blur mean: 5.2'].join('\n'),
    {width:576,height:1024}
  );
  assert.equal(result.analyzedFrames,25);
  assert.deepEqual(result.crop,{width:576,height:900,x:0,y:62});
  assert.equal(result.cropSamples.length,12);
  assert.match(result.warnings.join('；'),/黑边/);
});

test('实际 FFmpeg 能发现仅出现在前两帧或片中四帧的黑边',async t=>{
  const tools=existingMediaTools();
  if(!tools)return t.skip('本机未配置 FFmpeg');
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'h3-edge-fixture-'));
  const file=path.join(dir,'sample.mkv');
  t.after(()=>{fs.rmSync(file,{force:true});fs.rmdirSync(dir);});
  for(const [first,last] of [[0,1],[12,15]]){
    await runProcess(tools.ffmpeg,[
      '-v','error','-y','-f','lavfi','-i','color=white:size=160x96:rate=24:duration=1',
      '-vf',`drawbox=x=0:y=0:w=iw:h=8:color=black:t=fill:enable='between(n,${first},${last})'`,
      '-c:v','ffv1',file
    ]);
    const result=await inspectH3VisualQuality({binaries:()=>tools},file,{width:160,height:96});
    assert.equal(result.analyzedFrames,24);
    assert.match(result.warnings.join(' '),/疑似黑边/,`未检出第 ${first} 至 ${last} 帧黑边`);
    assert.equal(result.qualityAccepted,false);
  }
});
