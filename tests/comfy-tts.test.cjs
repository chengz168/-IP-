const test=require('node:test');
const assert=require('node:assert/strict');
const {workflowValue,nodeMap,localBase}=require('../server/comfy-tts.cjs');

test('ComfyUI TTS 地址仅允许本机 HTTP',()=>{
 assert.equal(localBase('http://127.0.0.1:8188/'),'http://127.0.0.1:8188');
 assert.throws(()=>localBase('https://example.com'),/仅支持本机 HTTP/);
 assert.throws(()=>localBase('http://127.0.0.1:8188/?token=x'),/仅支持本机 HTTP/);
});

test('ComfyUI TTS 节点映射必须包含文本节点',()=>{
 assert.deepEqual(nodeMap({text:{nodeId:'3',input:'text'}}),{text:{nodeId:'3',input:'text'}});
 assert.throws(()=>nodeMap({voice:'4'}),/缺少文本节点映射/);
 assert.throws(()=>nodeMap({text:{nodeId:''}}),/text 节点映射无效/);
});

test('ComfyUI TTS 内联工作流可复制，数组和无效 JSON 被拒绝',()=>{
 const graph={'1':{class_type:'BreezeTextToSpeech',inputs:{text:''}}};
 assert.deepEqual(workflowValue(graph),graph);
 assert.throws(()=>workflowValue([]),/工作流 JSON 路径/);
 assert.throws(()=>workflowValue(''),/工作流 JSON 路径/);
});
