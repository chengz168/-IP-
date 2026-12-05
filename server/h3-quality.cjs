const {runProcess}=require('./media.cjs');

/**
 * 按行统计 FFmpeg 日志，保留整段中最明显的裁边候选。
 * 只保留最近的少量样本，避免长片日志占满内存。
 */
function createH3QualityCollector({width,height}={}){
  const hasDimensions=Number.isFinite(width)&&width>0&&Number.isFinite(height)&&height>0;
  const cropSamples=[];
  let crop=null,largestLoss=0,cropCount=0,blurSum=0,blurCount=0,remainder='';

  function readLine(line){
    for(const match of line.matchAll(/crop=(\d+):(\d+):(\d+):(\d+)/g)){
      const [,w,h,x,y]=match.map(Number);
      if(w<=0||h<=0||(hasDimensions&&(x+w>width||y+h>height)))continue;
      const sample={width:w,height:h,x,y};
      const loss=hasDimensions?Math.max((width-w)/width,(height-h)/height):0;
      cropCount++;
      cropSamples.push(sample);
      if(cropSamples.length>12)cropSamples.shift();
      if(loss>=largestLoss){
        crop=sample;
        largestLoss=loss;
      }
    }
    for(const match of line.matchAll(/blur mean:\s*([-\d.]+)/g)){
      const value=Number(match[1]);
      if(!Number.isFinite(value))continue;
      blurSum+=value;
      blurCount++;
    }
  }

  return {
    append(chunk){
      const lines=(remainder+String(chunk||'')).split(/[\r\n]+/);
      remainder=lines.pop();
      lines.forEach(readLine);
    },
    finish(){
      readLine(remainder);
      remainder='';
      const warnings=[];
      if(largestLoss>=.02)warnings.push('检测到画面边缘近黑或疑似黑边，请逐帧确认');
      const blurMean=blurCount?blurSum/blurCount:null;
      // 模糊指标受画面内容影响，分级只用于提示人工抽帧。
      const blurRisk=blurMean===null?'unknown':blurMean>=18?'high':blurMean>=7?'medium':'low';
      if(blurRisk==='medium')warnings.push('检测到中度模糊风险，请抽帧复核主体和商品细节');
      if(blurRisk==='high')warnings.push('检测到较高的模糊风险，请抽帧复核主体和商品细节');
      return {
        version:'h3-visual-quality-v1',
        analyzedFrames:Math.max(cropCount,blurCount),
        crop,cropSamples,blurMean,blurRisk,warnings,
        manualReviewRequired:true,
        qualityAccepted:false
      };
    }
  };
}

function parseH3QualityLog(text,dimensions){
  const collector=createH3QualityCollector(dimensions);
  collector.append(text);
  return collector.finish();
}

async function inspectH3VisualQuality(media,file,{width,height,signal}={}){
  const output=process.platform==='win32'?'NUL':'/dev/null';
  const collector=createH3QualityCollector({width,height});
  try{
    const {ffmpeg}=media.binaries();
    await runProcess(ffmpeg,[
      '-nostats','-v','info','-i',file,
      // 逐帧重置，避免前两帧被跳过或短暂黑边被同一检测窗口里的全幅画面盖过。
      '-vf','cropdetect=limit=0.08:round=2:skip=0:reset=1,blurdetect=high=0.1:low=0.1',
      '-an','-f','null',output
    ],{signal,onStderr:collector.append});
    return collector.finish();
  }catch(error){
    signal?.throwIfAborted();
    return {
      version:'h3-visual-quality-v1',
      analyzedFrames:0,
      crop:null,
      cropSamples:[],
      blurMean:null,
      blurRisk:'unknown',
      warnings:['画面技术预审未完成：'+error.message],
      manualReviewRequired:true,
      qualityAccepted:false
    };
  }
}

module.exports={parseH3QualityLog,inspectH3VisualQuality};
