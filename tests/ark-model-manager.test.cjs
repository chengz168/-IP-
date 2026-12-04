const {test}=require('node:test');
const assert=require('node:assert/strict');
const {discoverArkModels,catalogForStorage,arkEndpoint}=require('../server/ark-model-manager.cjs');

test('方舟管理器合并三个文本角色的实时模型并去重',async()=>{
  const calls=[];
  const modelDiscovery={discover:async input=>{
    calls.push(input);
    return {status:'ready',models:[{id:'doubao-seed-2-1-pro-260915',name:'Seed Pro'},{id:'shared-model'}],error:null};
  }};
  const provider={textRoles:{
    copy:{baseUrl:'https://ark.cn-beijing.volces.com/api/v3',model:'doubao-seed-2-1-pro-260915'},
    review:{baseUrl:'https://ark.cn-beijing.volces.com/api/v3',model:'gemini'},
    reasoning:{baseUrl:'https://ark.cn-beijing.volces.com/api/v3',model:'claude'}
  }};
  const result=await discoverArkModels({modelDiscovery,provider});
  assert.equal(result.status,'ready');
  assert.equal(result.models.length,2);
  assert.equal(calls.length,3);
  assert.deepEqual(calls.map(item=>item.role),['copy','review','reasoning']);
  assert.equal(calls[0].capability,'text');
  assert.equal(result.models[0].provider,'火山方舟');
  assert.equal(result.models[0].generationVerified,false);
});

test('只识别方舟官方地址，不把其它兼容服务误当方舟',()=>{
  assert.equal(arkEndpoint('https://ark.cn-beijing.volces.com/api/v3'),'https://ark.cn-beijing.volces.com/api/v3');
  assert.equal(arkEndpoint('https://api.example.com/v1'),null);
  assert.equal(arkEndpoint('https://ark.cn-beijing.volces.com/api/v3?key=bad'),null);
});

test('持久化清单只保留模型元数据，不含任何密钥或请求内容',()=>{
  const stored=catalogForStorage({checkedAt:'2026-12-01T00:00:00.000Z',models:[{model:'model-a',label:'model-a',detail:'能力未确认',endpoint:'https://ark.cn-beijing.volces.com/api/v3',provider:'火山方舟',source:'ark-live',role:'copy',capabilities:{text:'unknown'},capabilityEvidence:'unknown',generationVerified:true,secret:'should-not-persist'}]});
  assert.equal(stored.models[0].model,'model-a');
  assert.equal(stored.models[0].generationVerified,false);
  assert.equal(Object.hasOwn(stored.models[0],'secret'),false);
  assert.equal(JSON.stringify(stored).includes('should-not-persist'),false);
});
