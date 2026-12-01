const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {runProcess} = require('./media.cjs');
const {projectVoiceReference, audioReferenceProjection} = require('./story-audio-reference.cjs');

function sourceError(message) {
  return Object.assign(Error('角色声音来源：' + message), {code:'AUDIO_REFERENCE_SOURCE', audioSourceChanged:true, localProcessing:true});
}

// IO均由现有正式Store读取；注入接口只供隔离测试，不建立额外Store或服务。
class StoryAudioReferenceRuntime {
  constructor({store, media, hashFile, probe, decode, stat} = {}) {
    this.store=store; this.media=media;
    this.hashFile=hashFile || (file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'));
    this.stat=stat || (file=>fs.statSync(file));
    this.probe=probe || ((file,ctx)=>runProcess(media.binaries().ffprobe,['-v','error','-show_streams','-show_format','-of','json',file],{signal:ctx.signal}).then(JSON.parse));
    this.decode=decode || ((file,ctx)=>runProcess(media.binaries().ffmpeg,['-v','error','-xerror','-err_detect','explode','-protocol_whitelist','file,pipe','-i',file,'-map','0:a:0','-vn','-f','null','-'],{signal:ctx.signal}));
  }
  references(story,dialogue,{all=false}={}) {
    if(!all&&(story?.productIntroduction||story?.narrationMode==='upstream'||!dialogue||dialogue.speechPolicy==='silent'))return [];
    const labels=new Set((dialogue?.lines||[]).map(row=>row.speaker));
    return (story?.assets||[]).filter(role=>role.voiceReference!=null&&(all||labels.has(role.voiceReference.speakerLabel))).map(role=>projectVoiceReference(role.voiceReference));
  }
  material(id) {
    const asset=this.store.asset(id);
    if(!asset||!['audio','video'].includes(asset.type)||typeof asset.path!=='string'||!path.isAbsolute(asset.path)||/^(?:[a-z]+:\/\/|\\\\|\/\/)/i.test(asset.path)||!this.stat(asset.path).isFile())throw sourceError('正式本地音频素材不存在或类型无效');
    return asset;
  }
  assertReferences(references) {
    for(const ref of references)for(const [id,sha] of [[ref.sourceSampleId,ref.sourceSha256],[ref.referenceSampleId,ref.referenceSha256]]) {
      const asset=this.material(id);
      if(this.hashFile(asset.path)!==sha)throw sourceError('源或执行样本实际字节已变化');
    }
  }
  context(references,facts) {
    this.assertReferences(references);
    return {voices:this.store.data.voices||[], assets:this.store.data.assets||[], sampleFacts:facts?.sampleFacts||[]};
  }
  async collect(references,ctx={}) {
    if(!references.length)return {sampleFacts:[]};
    const samples=new Map();
    for(const ref of references)for(const [id,sha]of [[ref.sourceSampleId,ref.sourceSha256],[ref.referenceSampleId,ref.referenceSha256]]) {
      if(samples.has(id)&&samples.get(id)!==sha)throw sourceError('同一素材ID存在冲突的冻结SHA');
      samples.set(id,sha);
    }
    const sampleFacts=[],guard=()=>{ctx.signal?.throwIfAborted();this.assertReferences(references);ctx.guard?.();};
    for(const [sampleId,sha256]of samples) {
      guard();
      const asset=this.material(sampleId),info=await this.probe(asset.path,ctx);
      guard();
      const stream=info.streams?.find(row=>row.codec_type==='audio');
      // 视频容器时长不能冒充音轨时长；音频文件在流未给时长时才使用其容器时长。
      const duration=Number(stream?.duration ?? (asset.type==='audio'?info.format?.duration:NaN));
      if(!stream||!Number.isFinite(duration)||duration<=0)throw sourceError('缺少真实音轨或可靠音轨时长');
      await this.decode(asset.path,ctx);
      guard();
      sampleFacts.push({sampleId,sha256,duration,local:true,hasAudio:true,decoded:true});
    }
    return {sampleFacts};
  }
  assertFrozen(plan) {
    const frozen=audioReferenceProjection(plan);
    if(!frozen)return;
    this.assertReferences(frozen.items);
    for(const item of frozen.items)if(item.referenceSampleId!==item.sourceSampleId) {
      const trim=this.material(item.referenceSampleId).voiceTrim;
      if(!trim||trim.sourceId!==item.sourceSampleId||trim.sourceSha256!==item.sourceSha256||trim.outputSha256!==item.referenceSha256||trim.start!==item.sourceRange.startMs/1000||trim.end!==item.sourceRange.endMs/1000)throw sourceError('冻结裁剪来源已变化');
    }
  }
  async verifyFrozen(plan,ctx={}) {
    const frozen=audioReferenceProjection(plan);
    if(!frozen)return {sampleFacts:[]};
    this.assertFrozen(frozen);
    const facts=await this.collect(frozen.items,ctx);
    for(const item of frozen.items) {
      const source=facts.sampleFacts.find(fact=>fact.sampleId===item.sourceSampleId),execution=facts.sampleFacts.find(fact=>fact.sampleId===item.referenceSampleId);
      if(item.sourceRange.endMs>Math.round(source.duration*1000)||execution.duration<2||execution.duration>15||Math.abs(execution.duration-item.duration)>0.000001)throw sourceError('原冻结音频事实与实际文件不符');
      if(item.referenceSampleId===item.sourceSampleId&&(item.sourceRange.startMs!==0||item.sourceRange.endMs!==Math.round(source.duration*1000)))throw sourceError('原冻结全长样本区间不符');
    }
    this.assertFrozen(frozen);
    return facts;
  }
}

module.exports={StoryAudioReferenceRuntime,sourceError};
