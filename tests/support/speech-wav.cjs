// 生成可被 FFmpeg 完整解码的短 PCM 音轨，用于模拟语音服务响应。
function speechWav(){
 const sampleRate=16000,samples=4000,bytes=Buffer.alloc(44+samples*2);
 bytes.write('RIFF');
 bytes.writeUInt32LE(bytes.length-8,4);
 bytes.write('WAVEfmt ',8);
 bytes.writeUInt32LE(16,16);
 bytes.writeUInt16LE(1,20);
 bytes.writeUInt16LE(1,22);
 bytes.writeUInt32LE(sampleRate,24);
 bytes.writeUInt32LE(sampleRate*2,28);
 bytes.writeUInt16LE(2,32);
 bytes.writeUInt16LE(16,34);
 bytes.write('data',36);
 bytes.writeUInt32LE(samples*2,40);
 return bytes;
}
module.exports={speechWav};
