const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {Store}=require('../server/store.cjs');

function fixture(t,provider){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'super-ip-text-default-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const file=path.join(root,'studio.json');
  const base={settings:{provider},drafts:[]};
  fs.writeFileSync(file,JSON.stringify(base));
  return {root,file};
}

test('启用并完整配置文案角色时同步默认文本模型',t=>{
  const f=fixture(t,{
    textProtocol:'ollama',
    baseUrl:'http://127.0.0.1:11434/v1',
    model:'本地旧模型',
    textRoles:{
      enabled:true,
      copy:{protocol:'compatible',baseUrl:'https://ark.cn-beijing.volces.com/api/v3',model:'doubao-seed-2-1-pro-260915'},
      review:{protocol:'compatible',baseUrl:'https://api.ylai.xyz/v1',model:'gemini-3.8-flash'},
      reasoning:{protocol:'anthropic',baseUrl:'https://api.anthropic.com/v1',model:''}
    }
  });
  const store=new Store(f.root);
  const provider=store.data.settings.provider;
  assert.equal(provider.textProtocol,'compatible');
  assert.equal(provider.baseUrl,'https://ark.cn-beijing.volces.com/api/v3');
  assert.equal(provider.model,'doubao-seed-2-1-pro-260915');
  const saved=JSON.parse(fs.readFileSync(f.file,'utf8')).settings.provider;
  assert.equal(saved.model,'doubao-seed-2-1-pro-260915');
});

test('文案角色未完整配置或未启用时保留默认本地文本模型',t=>{
  const original={
    textProtocol:'ollama',
    baseUrl:'http://127.0.0.1:11434/v1',
    model:'本地模型',
    textRoles:{
      enabled:false,
      copy:{protocol:'compatible',baseUrl:'https://ark.cn-beijing.volces.com/api/v3',model:'doubao-seed-2-1-pro-260915'}
    }
  };
  const f=fixture(t,original);
  const store=new Store(f.root);
  assert.equal(store.data.settings.provider.textProtocol,'ollama');
  assert.equal(store.data.settings.provider.model,'本地模型');
  original.textRoles.enabled=true;
  original.textRoles.copy.model='';
  const f2=fixture(t,original);
  const store2=new Store(f2.root);
  assert.equal(store2.data.settings.provider.textProtocol,'ollama');
  assert.equal(store2.data.settings.provider.model,'本地模型');
});
