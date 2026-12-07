const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { patchClient, replaceChecked } = require('../scripts/configure-voicestudio-commercial.cjs');

test('实际API包装器保留原始请求及POST，模型发现响应进入筛选器', async () => {
  const source = 'async function raw(e,t){return {json:async()=>({route:e,method:t?.method})}}' +
    'async function api(e,t){return await(await raw(e,t)).json()}export {api};';
  const patched = patchClient(source);
  const calls = [];
  const filter = `const __vsCreateFilter=read=>async(e,v,t)=>{globalThis.__vsPatchCalls.push({e,v,t});return v};`;
  const runnable = patched.replace(/^import[^\n]*\n/, filter);
  globalThis.__vsPatchCalls = calls;
  try {
    const module = await import(`data:text/javascript,${encodeURIComponent(runnable)}`);
    assert.deepEqual(await module.api('/models'), { route: '/models', method: undefined });
    const body = JSON.stringify({ engine_id: 'kittentts' });
    assert.deepEqual(await module.api('/engines/select', { method: 'POST', body }),
      { route: '/engines/select', method: 'POST' });
    assert.equal(calls[1].t.body, body);
  } finally { delete globalThis.__vsPatchCalls; }
  assert.throws(() => patchClient(patched), /重复修改/);
  assert.throws(() => patchClient('unknown'), /结构不匹配/);
  assert.throws(() => patchClient(source + source), /结构不匹配/);
});

test('部署前核对原文件，拒绝覆盖并发变化，重复部署不再写入', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vs-commercial-'));
  const target = path.join(root, 'client.js'), staged = path.join(root, 'staged.js');
  const sha = text => crypto.createHash('sha256').update(text).digest('hex');
  try {
    fs.writeFileSync(target, 'original');
    fs.writeFileSync(staged, 'patched');
    assert.throws(() => replaceChecked(target, staged, sha('other')), /已变化/);
    assert.equal(fs.readFileSync(target, 'utf8'), 'original');
    assert.equal(replaceChecked(target, staged, sha('original')), 'applied');
    assert.equal(replaceChecked(target, staged, sha('original')), 'already-applied');
    assert.equal(fs.readFileSync(target, 'utf8'), 'patched');
  } finally {
    // 测试仅清理本次创建、且路径已经限定的临时目录。
    for (const file of [target, staged]) fs.unlinkSync(file);
    fs.rmdirSync(root);
  }
});
