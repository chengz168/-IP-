const {imageArchitecture,imageReferenceSettings,Z_IMAGE_DEFAULTS,DEFAULT_REFERENCE_H3}=require('./story-generator.cjs');
const {WAN_DEFAULTS}=require('./story-wan.cjs');

const sources=[
 {protocol:'storyImageProtocol',base:'storyImageBaseUrl',model:'storyImageModel',local:['comfy'],cloud:'compatible'},
 {protocol:'storyVideoProtocol',base:'storyVideoBaseUrl',model:'storyVideoModel',local:['comfy-h3','comfy-wan22'],cloud:'bridge'}
];
const weightDefaults={storyReferenceVideoModel:DEFAULT_REFERENCE_H3,...Z_IMAGE_DEFAULTS,...WAN_DEFAULTS};
const imageOptions=['storyImageReferenceFit','storyImageDenoise','storyImagePromptLanguage'];
const STORY_MODEL_FIELDS=[
 ...sources.flatMap(({protocol,base,model})=>[protocol,base,model]),
 ...Object.keys(weightDefaults),'storyImageArchitecture',...imageOptions
];

function settingText(value,allowEmpty=false){
 if(typeof value!=='string'||value.length>1000||(!allowEmpty&&!value.trim())){
  throw Error('请完整填写非口播模型与服务地址');
 }
 return value.trim();
}

// 通用设置可只更新其中一路。视频页的专用保存要求两个槽位均已填写。
function storyModelSettingsPatch(input,previous,{complete=false}={}){
 const next={};
 for(const {protocol,base,model,local,cloud} of sources){
  const changesSource=Object.hasOwn(input,protocol)||Object.hasOwn(input,base);
  if(complete||Object.hasOwn(input,protocol)){
   if(![...local,cloud].includes(input[protocol]))throw Error('请选择有效的图片和视频服务');
   next[protocol]=input[protocol];
  }
  for(const key of [base,model]){
   if(complete||Object.hasOwn(input,key))next[key]=settingText(input[key],!complete);
  }
  const endpoint=next[base]??previous[base];
  if((complete||changesSource)&&endpoint){
   let url;
   try{url=new URL(endpoint);}catch{throw Error('服务地址需要完整HTTP或HTTPS网址');}
   if(!['http:','https:'].includes(url.protocol)||url.username||url.password)throw Error('服务地址需为HTTP或HTTPS，密钥请在模型设置中填写');
   const selected=next[protocol]||previous[protocol]||local[0];
   if(local.includes(selected)&&(url.protocol!=='http:'||!['localhost','127.0.0.1','[::1]'].includes(url.hostname))){
    throw Error('本地ComfyUI需填写本机HTTP服务地址');
   }
  }
 }
 for(const [key,fallback] of Object.entries(weightDefaults)){
  if(complete||Object.hasOwn(input,key))next[key]=settingText(input[key]??previous[key]??fallback,!complete);
 }
 if(complete||Object.hasOwn(input,'storyImageArchitecture')){
  next.storyImageArchitecture=imageArchitecture({...previous,...input});
 }
 if(complete||imageOptions.some(key=>Object.hasOwn(input,key))){
  const {fit,denoise,language}=imageReferenceSettings({...previous,...input});
  Object.assign(next,{storyImageReferenceFit:fit,storyImageDenoise:denoise,storyImagePromptLanguage:language});
 }
 return next;
}

module.exports={STORY_MODEL_FIELDS,storyModelSettingsPatch};
