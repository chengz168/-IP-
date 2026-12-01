const {hash}=require('./story-contract.cjs');

function assetContinuity(assets=[]){
 return assets.map(({id,kind,type,name,description,prompt,imagePrompt,selectedImageId})=>({id,kind:type||kind||'',name,description:description||'',prompt:prompt||'',imagePrompt:imagePrompt||'',selectedImageId:selectedImageId||''}));
}

function continuityContext({source,ranges,index,shots,assets,confirmedVisualFacts}){
 const range=ranges[index],previous=ranges[index-1]||null,next=ranges[index+1]||null;
 const startUnit=index===0?1:ranges[index-1].endUnit+1;
 const knownAssets=assetContinuity(assets);
 return {
  version:1,
  source:{text:source,sha256:hash(source)},
  currentRange:{startUnit,endUnit:range.endUnit,text:range.text},
  previousRange:previous?{startUnit:index===1?1:ranges[index-2].endUnit+1,endUnit:previous.endUnit,text:previous.text}:null,
  nextRange:next?{startUnit:range.endUnit+1,endUnit:next.endUnit,text:next.text}:null,
  previousDesign:shots.length?{...shots.at(-1),qualityAccepted:false,origin:'model-proposal'}:null,
  knownAssets,
  confirmedVisualFacts:confirmedVisualFacts||null
 };
}

function assertTextBudget(providers,system,user,ctx,maxTokens){
 const config=typeof providers?.config==='function'?providers.config():null;
 if(!config||ctx?.textRolesSnapshot?.enabled||config.textProtocol!=='ollama'||!config.textContextTokens)return;
 const context=Number(config.textContextTokens);
 if(!Number.isSafeInteger(context)||context<512)throw Error('本地上下文长度需为至少512的整数');
 const configuredLimit=config.textMaxTokens?Number(config.textMaxTokens):undefined;
 const limit=Math.min(maxTokens,configuredLimit??maxTokens);
 const finalUser=user+require('./creative-learning.mjs').learningPrompt(ctx?.creativeLearning)+require('./reference-techniques.cjs').techniquesPrompt(ctx?.techniqueLearning);
 const budget=Buffer.byteLength(system+finalUser,'utf8')+(limit||2048)+512;
 if(budget>context)throw Error('文案超过本地上下文的保守预算，请缩短文案或增大上下文长度；旧镜头和资产保留');
}

module.exports={assetContinuity,continuityContext,assertTextBudget};
