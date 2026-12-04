const fs=require('node:fs');
const {defaultProviderPaths}=require('../server/model-paths.cjs');

function configurePortraitPython(env=process.env,{existsSync=fs.existsSync,providerPaths=defaultProviderPaths()}={}){
  if(!env.PORTRAIT_PYTHON&&existsSync(providerPaths.portraitPython))env.PORTRAIT_PYTHON=providerPaths.portraitPython;
  return env;
}

module.exports={configurePortraitPython};
