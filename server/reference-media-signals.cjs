const MAX_SECONDS=180;
const MAX_EVENTS=180;
const METHOD='ffmpeg-reference-signals-v1';
const LIMITATION='画面突变可能来自切镜、闪光或快速运动；低音量区间也不代表说话停顿。';

async function referenceMediaSignals({file,duration,hasVideo,hasAudio,ffmpeg,runProcess,signal}){
 const scanSeconds=Math.min(duration,MAX_SECONDS);
 const cuts=[],lowAudio=[];
 let buffer='',lowStart=null,truncated=false;
 const clamp=time=>Math.max(0,Math.min(scanSeconds,time));
 function add(list,value){
  if(list.length<MAX_EVENTS)list.push(value);
  else truncated=true;
 }
 function line(value){
  const cut=/lavfi\.scd\.score:\s*(\d+(?:\.\d+)?)\s*,\s*lavfi\.scd\.time:\s*(-?\d+(?:\.\d+)?)/.exec(value);
  if(cut){const time=Number(cut[2]);if(time>0&&time<scanSeconds)add(cuts,{time,score:Number(cut[1])});}
  for(const match of value.matchAll(/silence_(start|end):\s*(-?\d+(?:\.\d+)?)/g)){
   const time=clamp(Number(match[2]));
   if(match[1]==='start')lowStart=time;
   else if(lowStart!==null){if(time>lowStart)add(lowAudio,{start:lowStart,end:time});lowStart=null;}
  }
 }
 const args=['-hide_banner','-nostats','-nostdin','-i',file,'-t',String(scanSeconds),'-filter_threads','1'];
 if(hasVideo)args.push('-map','0:v:0','-vf','scale=320:-2,scdet=t=10');
 if(hasAudio)args.push('-map','0:a:0','-af','silencedetect=n=-35dB:d=0.35');
 args.push('-f','null','-');
 try{
  const timeout=AbortSignal.timeout(45000);
  await runProcess(ffmpeg,args,{signal:signal?AbortSignal.any([signal,timeout]):timeout,onStderr(chunk){
   const lines=(buffer+chunk).split(/\r?\n/);buffer=(lines.pop()||'').slice(-2000);
   for(const entry of lines)line(entry);
  }});
  signal?.throwIfAborted();
  line(buffer);
  if(lowStart!==null&&scanSeconds>lowStart)add(lowAudio,{start:lowStart,end:scanSeconds});
  return {status:'measured',method:METHOD,scanSeconds,fullDuration:scanSeconds===duration,
   pictureScanned:hasVideo,audioScanned:hasAudio,sceneThreshold:10,lowAudioThresholdDb:-35,
   minLowAudioSeconds:.35,cuts,lowAudio,truncated,limitation:LIMITATION};
 }catch(error){
  signal?.throwIfAborted();
  return {status:'unavailable',method:METHOD,limitation:'本地媒体信号扫描未完成，画面突变与低音量区间未知。'};
 }
}
module.exports={referenceMediaSignals};
