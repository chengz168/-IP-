const callsByContext=new WeakMap();
// 只记录模型身份与阶段，不记录地址、请求正文、图片或密钥。
function beginModelCall(ctx,{capability,model,protocol,role}){
 if(!ctx||typeof ctx.checkpoint!=='function')return ()=>{};
 ctx.signal?.throwIfAborted();
 const calls=callsByContext.get(ctx)||[],entry={capability,model,protocol,...(role?{role}:{}),phase:'requesting',startedAt:new Date().toISOString()};
 calls.push(entry);if(calls.length>100)calls.shift();callsByContext.set(ctx,calls);
 const save=()=>ctx.checkpoint({modelCalls:structuredClone(calls)});save();
 return (phase,returnedModel)=>{entry.phase=phase;entry.endedAt=new Date().toISOString();if(typeof returnedModel==='string'&&returnedModel.trim())entry.returnedModel=returnedModel;save();};
}
module.exports={beginModelCall};
