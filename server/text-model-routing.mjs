export const textRoleNames=Object.freeze(['copy','review','reasoning']);
const roleLabels={copy:'文案创作',review:'文案审核',reasoning:'推理规划'};
const object=value=>value&&typeof value==='object'&&!Array.isArray(value);

function endpoint(value,label,protocol='compatible'){
 if(value==='')return '';
 let url;try{url=new URL(value);}catch{throw Error(label+'服务地址无效，请填写完整HTTPS地址');}
 if(url.username||url.password||value.includes('?')||value.includes('#')||/[\u0000-\u0020]/u.test(value))throw Error(label+'服务地址不能包含登录凭据、查询参数或片段');
 if(protocol==='ollama'){
  if(url.protocol!=='http:'||!['localhost','127.0.0.1','[::1]'].includes(url.hostname))throw Error(label+'本地 Ollama 地址必须使用回环 HTTP 地址');
 }else if(url.protocol!=='https:')throw Error(label+'服务地址必须使用HTTPS');
 return url.toString().replace(/\/+$/u,'');
}

// 角色链可以逐步配置；只有地址和模型都存在的角色才会接管请求。
export function textRoleConfigured(value){
 return object(value)&&typeof value.baseUrl==='string'&&typeof value.model==='string'&&Boolean(value.baseUrl.trim())&&Boolean(value.model.trim());
}

export function normalizeTextRoles(value){
 if(value===undefined)value={};
 if(!object(value)||Object.keys(value).some(key=>!['enabled',...textRoleNames].includes(key)))throw Error('文本模型分工配置格式无效');
 if(value.enabled!==undefined&&typeof value.enabled!=='boolean')throw Error('文本模型分工开关必须为布尔值');
 const normalized={enabled:value.enabled===true};
 for(const role of textRoleNames){
  const entry=value[role]===undefined?{}:value[role],label=roleLabels[role];
  if(!object(entry)||Object.keys(entry).some(key=>!['baseUrl','model','maxTokens','protocol'].includes(key)))throw Error(label+'配置格式无效');
  const protocol=entry.protocol===undefined?'compatible':entry.protocol;
  if(protocol!=='compatible'&&protocol!=='openai-responses'&&protocol!=='ollama'&&protocol!=='anthropic')throw Error(label+'接入方式无效，请选择 OpenAI 兼容接口、OpenAI Responses（Codex）接口、Claude 原生接口或本地 Ollama');
  const row={};
  if(entry.protocol!==undefined)row.protocol=protocol;
  for(const key of ['baseUrl','model']){
   if(entry[key]!==undefined&&(typeof entry[key]!=='string'||entry[key].length>(key==='baseUrl'?4096:1000)||/[\r\n]/u.test(entry[key])))throw Error(label+'服务地址或模型名称格式无效');
   row[key]=(entry[key]||'').trim();
  }
  if(Boolean(row.baseUrl)!==Boolean(row.model))throw Error(label+'服务地址和模型名称需同时配置，或同时留空');
  row.baseUrl=endpoint(row.baseUrl,label,protocol);
  const maximum=entry.maxTokens===undefined?'':entry.maxTokens;
  if(typeof maximum!=='number'&&typeof maximum!=='string'||typeof maximum==='string'&&/[\r\n]/u.test(maximum))throw Error(label+'输出上限需为空或64至32768的整数');
  const trimmed=typeof maximum==='string'?maximum.trim():maximum;
  if(trimmed==='')row.maxTokens='';
  else{
   const limit=typeof trimmed==='number'?trimmed:/^\d+$/u.test(trimmed)?Number(trimmed):NaN;
   if(!Number.isInteger(limit)||limit<64||limit>32768)throw Error(label+'输出上限需为空或64至32768的整数');
   row.maxTokens=String(limit);
  }
  normalized[role]=row;
 }
 return normalized;
}

export function textRoleConfig(provider,role){
 if(!textRoleNames.includes(role))throw Error('未知文本模型角色');
 const roles=normalizeTextRoles(provider?.textRoles);
 return roles.enabled&&textRoleConfigured(roles[role])?{...roles[role],protocol:roles[role].protocol||'compatible'}:null;
}
