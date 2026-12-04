const crypto=require('node:crypto');

const ARK_HOSTS=new Set(['ark.cn-beijing.volces.com','ark-cn-beijing.volces.com']);
const ROLE_SCOPES=[['copy','textCopy','文案生成'],['review','textReview','审核优化'],['reasoning','textReasoning','结构推理']];

function arkEndpoint(value){
  let url;
  try{url=new URL(String(value||''));}catch{return null;}
  if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash||!ARK_HOSTS.has(url.hostname))return null;
  return url.toString().replace(/\/+$/u,'');
}

function toEntry(item,source){
  const model=String(item?.id||item?.name||'').trim();
  if(!model||model.length>1000)return null;
  const capabilities={text:'unknown',vision:'unknown',tts:'unknown',asr:'unknown'};
  if(item?.capabilities&&typeof item.capabilities==='object'&&!Array.isArray(item.capabilities)){
    for(const key of Object.keys(capabilities))if(typeof item.capabilities[key]==='boolean')capabilities[key]=item.capabilities[key]?'supported':'unsupported';
  }
  const id='ark-'+crypto.createHash('sha256').update(`${source.endpoint}:${model}`).digest('hex').slice(0,24);
  return {id,model,label:model,detail:`方舟实时发现 · ${source.roleName} · ${Object.values(capabilities).some(value=>value!=='unknown')?'服务已声明部分能力':'能力未确认'}`,endpoint:source.endpoint,provider:'火山方舟',source:'ark-live',role:source.role,capabilities,capabilityEvidence:Object.values(capabilities).some(value=>value!=='unknown')?'provider-metadata':'unknown',generationVerified:false};
}

function catalogForStorage(result){
  return {checkedAt:result.checkedAt||new Date().toISOString(),models:(Array.isArray(result.models)?result.models:[]).map(item=>({model:item.model,label:item.label,detail:item.detail,endpoint:item.endpoint,provider:item.provider,source:item.source,role:item.role,capabilities:item.capabilities,capabilityEvidence:item.capabilityEvidence,generationVerified:false})).filter(item=>item.model&&item.endpoint)};
}

async function discoverArkModels({modelDiscovery,provider,capabilityKeys={},timeoutMs=12000}={}){
  const tasks=[];
  for(const [role,scope,roleName] of ROLE_SCOPES){
    const roleConfig=provider?.textRoles?.[role];
    if(arkEndpoint(roleConfig?.baseUrl))tasks.push({role,scope,roleName,baseUrl:roleConfig.baseUrl});
  }
  if(arkEndpoint(provider?.baseUrl))tasks.push({role:'default',scope:'text',roleName:'默认文本模型',baseUrl:provider.baseUrl});
  if(!tasks.length)return {status:'unconfigured',models:[],providers:[],message:'尚未配置火山方舟服务地址',checkedAt:new Date().toISOString()};
  const models=[],providers=[];
  for(const task of tasks){
    const input={requestId:`ark-${task.role}-${crypto.randomUUID()}`,capability:'text',provider,timeoutMs,...(task.role==='default'?{}:{role:task.role})};
    if(typeof capabilityKeys?.[task.scope]==='string')input.capabilityKeys={[task.scope]:capabilityKeys[task.scope]};
    const result=await modelDiscovery.discover(input);
    const rows=(result.models||[]).map(item=>toEntry(item,{role:task.role,roleName:task.roleName,endpoint:task.baseUrl.replace(/\/+$/u,'')})).filter(Boolean);
    for(const item of rows)if(!models.some(existing=>existing.model===item.model&&existing.endpoint===item.endpoint))models.push(item);
    providers.push({role:task.role,scope:task.scope,roleName:task.roleName,endpoint:task.baseUrl,status:result.status,count:rows.length,error:result.error?.message||''});
  }
  const checkedAt=new Date().toISOString();
  return {status:models.length?'ready':providers.some(item=>item.status==='error')?'error':'empty',models,providers,checkedAt,message:models.length?`已读取 ${models.length} 个方舟模型；仅证明模型出现在服务列表，未执行生成验证`:'未读取到可用的方舟模型，请检查独立密钥与服务地址'};
}

module.exports={discoverArkModels,catalogForStorage,arkEndpoint};
