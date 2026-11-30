const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { Media, runProcess } = require('../server/media.cjs');
const { hash, createStory, shotInput } = require('../server/story-contract.cjs');
const { nativeShotDialogue, assertDialogueProtocol } = require('../server/story-dialogue.cjs');
const { commerceProductInput, previewCommerceBinding, buildCommerceBinding, validateCommerceBinding, assertCommerceBindingCurrent, assertCommerceBindingUnchanged, commerceFingerprint, commercePrompt } = require('../server/story-commerce.cjs');

const stamp = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
// 所有素材由真实FFmpeg在隔离目录生成，FFprobe和严格解码均真实执行；不建Store或服务。
async function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'story-commerce-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const data = { settings: {}, drafts: [], assets: [], runs: [] };
  const store = { data, draft(id) { const d = data.drafts.find(row => row.id === id); if (!d) throw Error('任务不存在'); return d; }, asset(id) { const a = data.assets.find(row => row.id === id); if (!a) throw Error('素材不存在'); return a; } };
  const media = new Media(store), file = path.join(dir, '商品.png');
  await runProcess(media.binaries().ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=skyblue:s=128x128', '-frames:v', '1', '-threads', '1', '-update', '1', file]);
  data.assets.push({ id: 'image-1', type: 'image', path: file, name: '不能凭名称推断手持或来源' });
  const draft = { id: 'draft-1', confirmed: true, finalText: '小林：这是逗猫棒。\n阿杰：原来如此。', product: { title: '羽毛逗猫棒', description: '用户提供的资料，不作功效证明', brand: '', sku: 'A1', price: 0, currency: 'CNY', specifications: [{ name: '材质', value: 'PP' }], url: 'https://example.invalid/product', sourceRunId: '', assetIds: ['image-1'], selectedIndices: [], imageRoles: { 'image-1': 'product' }, duration: 30, aspect: '9:16', scriptRunId: '', shots: [], narration: false }, voice: { audioId: '' }, video: { productionInstruction: '双角色剧情，无整段旁白' } };
  draft.story = createStory(draft);
  draft.story.revision = 2;
  draft.story.assets.push({ id: 'product-prop', kind: 'prop', name: '单根商品', description: '商品本体，瓶另作布景', prompt: '保留商品外观', selectedImageId: 'image-1', images: [{ id: 'image-1', status: 'ready' }] });
  data.drafts.push(draft);
  const request = { id: draft.id, sourceChoice: { kind: 'local-import', note: '用户提供本地参考图，父图加工关系未知' }, productAssetId: 'product-prop', imageIds: ['image-1'], factRefs: ['title', 'specifications.0'] };
  const context = { store, media };
  return { dir, file, data, store, media, draft, request, context };
}
async function bind(f, extra = {}) {
  const preview = await previewCommerceBinding(f.context, f.request);
  return buildCommerceBinding(f.context, { ...f.request, revision: f.draft.story.revision, expectedReviewHash: preview.reviewHash, reviewNote: '仅核对资料与图片关联，未验收作品', ...extra });
}
function attach(f, binding) { f.draft.story.commerceBinding = structuredClone(binding); }
function collected(f, remote = false) {
  const p = f.draft.product;
  p.sourceRunId = 'collect-1';
  const product = { title: p.title, description: p.description, brand: p.brand, sku: p.sku, price: p.price, currency: p.currency, specifications: structuredClone(p.specifications), fetchedAt: '2026-11-22T04:57:41.043Z', images: [{ url: 'https://example.invalid/image.png', kind: 'detail' }] };
  f.data.runs.push({ id: 'collect-1', draftId: f.draft.id, type: 'product-collect', status: 'succeeded', output: { stale: false, sourceUrl: p.url, product } });
  f.request.sourceChoice = { kind: 'product-collect' };
  if (remote) {
    p.assetIds = []; p.selectedIndices = [0]; p.imageRoles = { 'remote:0': 'detail' };
    f.data.assets[0].productSource = { sourceRunId: 'collect-1', url: product.images[0].url, sha256: stamp(f.file) };
  }
}

test('真实本地图建立深冻结合同，记录人工资料且不写Store或素材', async t => {
  const f = await fixture(t), before = JSON.stringify(f.data), bytes = stamp(f.file), binding = await bind(f);
  assert.equal(binding.source.kind, 'local-import');
  assert.equal(binding.images[0].provenance.kind, 'imported');
  assert.equal(binding.images[0].provenance.lineage, 'unverified');
  assert.equal(binding.images[0].sha256, bytes);
  assert.equal(binding.facts[0].kind, 'user-statement');
  assert.equal(binding.qualityAccepted, false);
  assert.ok(Object.isFrozen(binding) && Object.isFrozen(binding.facts[0].value) && Object.isFrozen(binding.images[0].provenance));
  assert.deepEqual(validateCommerceBinding(binding), binding);
  assert.equal(JSON.stringify(f.data), before);
  assert.equal(stamp(f.file), bytes);
  attach(f, binding);
  assert.equal((await assertCommerceBindingCurrent(f.context, { id: f.draft.id, story: f.draft.story })).bindingHash, binding.bindingHash);
});

test('同稿有效采集仅冻结商家声明及真实页面图片来源', async t => {
  const f = await fixture(t); collected(f, true);
  const binding = await bind(f);
  assert.equal(binding.source.runId, 'collect-1');
  assert.equal(binding.facts[0].kind, 'merchant-claim');
  assert.equal(binding.images[0].role, 'detail');
  assert.deepEqual(binding.images[0].provenance, { kind: 'product-collect', runId: 'collect-1', url: 'https://example.invalid/image.png' });
  attach(f, binding);
  await assertCommerceBindingCurrent(f.context, { id: f.draft.id });
});

test('采集资料搭配显式本地选图仍标imported，不升级为商家原图', async t => {
  const f = await fixture(t); collected(f);
  const binding = await bind(f);
  assert.equal(binding.source.kind, 'product-collect');
  assert.deepEqual(binding.images[0].provenance, { kind: 'imported', lineage: 'unverified' });
});

test('跨稿、未成功、失效、错类型采集及链接变化均拒绝', async t => {
  const f = await fixture(t); collected(f);
  const run = f.data.runs[0], original = structuredClone(run);
  for (const mutate of [r => r.draftId = 'other', r => r.status = 'unknown', r => r.output.stale = true, r => r.type = 'reference-analysis', r => r.output.sourceUrl = 'https://example.invalid/other']) {
    Object.assign(run, structuredClone(original)); mutate(run);
    await assert.rejects(previewCommerceBinding(f.context, f.request), /不存在|失效|不一致/);
  }
});

test('手动路线必须明确说明且不能夹带采集run或页面选择', async t => {
  const f = await fixture(t);
  for (const sourceChoice of [undefined, { kind: 'unknown' }, { kind: 'local-import', note: '' }, { kind: 'local-import', note: '来源', sourceRunId: 'fake' }]) await assert.rejects(previewCommerceBinding(f.context, { ...f.request, sourceChoice }), /来源|格式|字段/);
  f.draft.product.sourceRunId = 'collect-1';
  await assert.rejects(previewCommerceBinding(f.context, f.request), /不能冒用/);
  f.draft.product.sourceRunId = ''; f.draft.product.selectedIndices = [0];
  await assert.rejects(previewCommerceBinding(f.context, f.request), /不能冒用/);
});

test('事实只引用当前白名单，拒任意数据与把编辑稿冒认采集事实', async t => {
  const f = await fixture(t);
  for (const factRefs of [['__proto__'], ['voice.audioId'], ['specifications.99'], ['title', 'title'], [{ ref: 'title', value: '伪造' }]]) await assert.rejects(previewCommerceBinding(f.context, { ...f.request, factRefs }), /白名单|重复|缺失/);
  await assert.rejects(previewCommerceBinding(f.context, { ...f.request, facts: [{ value: '实测耐咬' }] }), /未授权字段/);
  collected(f); f.draft.product.title = '改写后的功效标题';
  await assert.rejects(previewCommerceBinding(f.context, f.request), /采集事实与当前/);
});

test('图标、未选图片、缺文件、错误类型和页面来源伪装均拒绝', async t => {
  const f = await fixture(t);
  f.draft.product.imageRoles['image-1'] = 'icon';
  await assert.rejects(previewCommerceBinding(f.context, f.request), /图标/);
  f.draft.product.imageRoles['image-1'] = 'product'; f.draft.product.assetIds = [];
  await assert.rejects(previewCommerceBinding(f.context, f.request), /未被当前/);
  f.draft.product.assetIds = ['image-1']; f.data.assets[0].type = 'video';
  await assert.rejects(previewCommerceBinding(f.context, f.request), /正式资产不一致/);
  f.data.assets[0].type = 'image'; f.data.assets[0].path = path.join(f.dir, 'missing.png');
  await assert.rejects(previewCommerceBinding(f.context, f.request), /无法核对/);
  f.data.assets[0].path = f.file; collected(f, true);
  f.data.assets[0].productSource.sourceRunId = 'other';
  await assert.rejects(previewCommerceBinding(f.context, f.request), /可核验来源/);
  f.data.assets[0].productSource.sourceRunId = 'collect-1'; f.data.assets[0].productSource.sha256 = '0'.repeat(64);
  await assert.rejects(previewCommerceBinding(f.context, f.request), /字节已变化/);
});

test('真实媒体校验拒绝非图；即使元数据替身声称合格，真实严格解码仍拒绝', async t => {
  const f = await fixture(t); fs.writeFileSync(f.file, '这不是图片');
  await assert.rejects(previewCommerceBinding(f.context, f.request), /媒体处理失败|商品图片无法读取/);
  // 此处故意伪造探测元数据，只验证独立的真实解码门禁，不能当图片探测实测通过。
  f.media.probe = async () => ({ streams: [{ codec_type: 'video', codec_name: 'png', width: 128, height: 128 }], format: { format_name: 'png_pipe' } });
  await assert.rejects(previewCommerceBinding(f.context, f.request), /媒体处理失败/);
});

test('商品prop必须存在、类型正确、当前选图在清单中且候选有效', async t => {
  const f = await fixture(t), prop = f.draft.story.assets[0], original = structuredClone(prop);
  for (const mutate of [p => p.kind = 'character', p => p.kind = 'scene', p => p.role = 'icon', p => p.selectedImageId = 'unrelated', p => p.images = [], p => p.images[0].status = 'stale']) {
    f.draft.story.assets[0] = structuredClone(original); mutate(f.draft.story.assets[0]);
    await assert.rejects(previewCommerceBinding(f.context, f.request), /真实prop/);
  }
  f.draft.story.assets = [];
  await assert.rejects(previewCommerceBinding(f.context, f.request), /真实prop/);
});

test('旧产品介绍不能冒用新合同；旧无合同投影和原hash完全不变', async t => {
  const f = await fixture(t), old = createStory(f.draft), shot = { text: '商品', assetIds: [] };
  assert.deepEqual(commerceFingerprint(old), {}); assert.equal(commercePrompt(old), '');
  assert.equal(hash(shotInput(old, shot)), hash({ ...shotInput(old, shot), ...commerceFingerprint(old) }));
  assert.equal(await assertCommerceBindingCurrent(f.context, { id: f.draft.id }), null);
  await assert.rejects(assertCommerceBindingCurrent(f.context, { id: f.draft.id, required: true }), /尚未建立/);
  f.draft.story.productIntroduction = { productSnapshot: {} };
  await assert.rejects(previewCommerceBinding(f.context, f.request), /不能复用产品介绍/);
  assert.deepEqual(commerceFingerprint(f.draft.story), {});
});

test('构建拒客户端快照、approved、hash与时间字段，过期预览和revision不冻结', async t => {
  const f = await fixture(t), preview = await previewCommerceBinding(f.context, f.request), input = { ...f.request, revision: 2, expectedReviewHash: preview.reviewHash };
  for (const extra of [{ productSnapshot: {} }, { approved: true }, { bindingHash: preview.reviewHash }, { confirmedAt: new Date().toISOString() }]) await assert.rejects(buildCommerceBinding(f.context, { ...input, ...extra }), /未授权字段/);
  await assert.rejects(buildCommerceBinding(f.context, { ...input, expectedReviewHash: '0'.repeat(64) }), /核对摘要已变化/);
  f.draft.story.revision++;
  await assert.rejects(buildCommerceBinding(f.context, input), /故事版本已变化/);
});

test('改动未选事实也撤销旧预览，不仅校验提示中选中的少数字段', async t => {
  const f = await fixture(t), preview = await previewCommerceBinding(f.context, f.request);
  f.draft.product.description = '核对后又改了资料';
  await assert.rejects(buildCommerceBinding(f.context, { ...f.request, revision: 2, expectedReviewHash: preview.reviewHash }), /核对摘要已变化/);
});

test('真实探测期间商品、故事版本或图片变化均拒绝，不返回半套合同', async t => {
  for (const kind of ['product', 'revision', 'image']) {
    const f = await fixture(t), original = f.media.probe.bind(f.media);
    f.media.probe = async file => { const result = await original(file); if (kind === 'product') f.draft.product.title += '已变'; if (kind === 'revision') f.draft.story.revision++; if (kind === 'image') fs.appendFileSync(f.file, 'changed'); return result; };
    await assert.rejects(previewCommerceBinding(f.context, f.request), /核对期间已变化/);
    assert.equal(f.draft.story.commerceBinding, undefined);
  }
});

test('多图核对期间替换已核对的第一张图，返回前仍会拦截', async t => {
  const f = await fixture(t), second = path.join(f.dir, 'second.png'), probe = f.media.probe.bind(f.media);
  fs.copyFileSync(f.file, second);
  f.data.assets.push({ id: 'image-2', type: 'image', path: second });
  f.draft.product.assetIds.push('image-2'); f.request.imageIds.push('image-2');
  f.media.probe = async file => { const info = await probe(file); if (file === second) fs.appendFileSync(f.file, 'changed-after-first'); return info; };
  await assert.rejects(previewCommerceBinding(f.context, f.request), /核对期间已变化/);
});

test('视频改名图片仍拒绝，取消请求不进入探测或解码', async t => {
  const f = await fixture(t), video = path.join(f.dir, 'disguised.mp4');
  await runProcess(f.media.binaries().ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=128x128', '-t', '0.1', '-c:v', 'mpeg4', video]);
  fs.copyFileSync(video, f.file);
  await assert.rejects(previewCommerceBinding(f.context, f.request), /不能将视频改名/);
  const controller = new AbortController(); controller.abort(); let probed = false;
  f.media.probe = async () => { probed = true; throw Error('不应探测'); };
  await assert.rejects(previewCommerceBinding({ ...f.context, signal: controller.signal }, f.request), /abort/i);
  assert.equal(probed, false);
});

test('核对后同ID图片替换使旧预览与已存合同失效', async t => {
  const f = await fixture(t), binding = await bind(f); attach(f, binding);
  fs.appendFileSync(f.file, 'same-id-different-bytes');
  await assert.rejects(assertCommerceBindingCurrent(f.context, { id: f.draft.id }), /已变化/);
  await assert.rejects(buildCommerceBinding(f.context, { ...f.request, revision: 2, expectedReviewHash: binding.review.reviewHash }), /核对摘要已变化/);
});

test('已存合同检查商品/选择/角色关联变化，正常story版本增加不无故失效', async t => {
  const f = await fixture(t), binding = await bind(f); attach(f, binding);
  f.draft.story.revision++;
  await assertCommerceBindingCurrent(f.context, { id: f.draft.id });
  for (const kind of ['product', 'selection', 'prop']) {
    const before = structuredClone(f.draft);
    if (kind === 'product') f.draft.product.specifications[0].value = '未知';
    if (kind === 'selection') f.draft.product.imageRoles['image-1'] = 'detail';
    if (kind === 'prop') f.draft.story.assets[0].description = '换成了陈列瓶';
    await assert.rejects(assertCommerceBindingCurrent(f.context, { id: f.draft.id }), /已变化/);
    Object.assign(f.draft, before);
  }
});

test('scriptRun/镜头/配音/时长/模型配置不进入商品身份指纹', async t => {
  const f = await fixture(t), binding = await bind(f), before = commerceProductInput(f.draft).productInputHash; attach(f, binding);
  Object.assign(f.draft.product, { scriptRunId: 'new-script', shots: [{ text: '新分镜' }], narration: true, duration: 60, aspect: '16:9', brief: '新剧情要求' });
  f.draft.voice.audioId = 'new-audio'; f.data.settings.storyVideoModel = 'other';
  assert.equal(commerceProductInput(f.draft).productInputHash, before);
  await assertCommerceBindingCurrent(f.context, { id: f.draft.id });
});

test('合同摘要损坏、字段注入、事实提权及跨稿使用均拒绝', async t => {
  const f = await fixture(t), binding = await bind(f);
  for (const mutate of [b => b.facts[0].value.value = '实测材质', b => b.approved = true, b => b.facts[0].kind = 'measured', b => b.images[0].provenance.lineage = 'merchant-verified', b => b.images[0].role = 'icon', b => b.review.confirmedAt = 'invalid']) {
    const copy = structuredClone(binding); mutate(copy); assert.throws(() => validateCommerceBinding(copy), /摘要|未授权|升级|未经验证|图标|时间/);
  }
  attach(f, binding); f.draft.id = 'other-draft';
  await assert.rejects(assertCommerceBindingCurrent(f.context, { id: f.draft.id }), /不属于当前/);
});

test('普通保存保护拒注入/替换/删除，不修改传入故事或误签旧任务', async t => {
  const f = await fixture(t), binding = await bind(f), before = {}, next = { commerceBinding: binding };
  assert.throws(() => assertCommerceBindingUnchanged(before, next), /服务端维护/);
  assert.throws(() => assertCommerceBindingUnchanged(next, before), /服务端维护/);
  assert.throws(() => assertCommerceBindingUnchanged(next, { commerceBinding: { ...binding, qualityAccepted: true } }), /服务端维护/);
  assert.doesNotThrow(() => assertCommerceBindingUnchanged(next, structuredClone(next)));
  assert.doesNotThrow(() => assertCommerceBindingUnchanged({}, {}));
  assert.deepEqual(before, {}); assert.equal(f.data.runs.length, 0);
});

test('当前故事解除或重绑后，旧故事不能冒认当前绑定；传旧无合同故事也拒绝', async t => {
  const f = await fixture(t), binding = await bind(f); attach(f, binding);
  const oldStory = structuredClone(f.draft.story);
  await assert.rejects(assertCommerceBindingCurrent(f.context, { id: f.draft.id, story: {} }), /绑定已变化/);
  delete f.draft.story.commerceBinding;
  await assert.rejects(assertCommerceBindingCurrent(f.context, { id: f.draft.id, story: oldStory }), /绑定已变化/);
  assert.equal(await assertCommerceBindingCurrent(f.context, { id: f.draft.id }), null);
});

test('安全投影仅含选择事实与图片摘要，不泄漏路径/来源备注/设置或改写对白', async t => {
  const f = await fixture(t); f.request.sourceChoice.note = 'PRIVATE_SOURCE_NOTE';
  const binding = await bind(f, { reviewNote: 'PRIVATE_REVIEW_NOTE' }), story = { ...f.draft.story, commerceBinding: binding };
  const prompt = commercePrompt(story);
  assert.ok(prompt.includes('merchant') === false && prompt.includes('user-statement'));
  for (const hidden of [f.dir, f.file, 'PRIVATE_SOURCE_NOTE', 'PRIVATE_REVIEW_NOTE', 'https://example.invalid', 'ffmpegPath']) assert.ok(!prompt.includes(hidden), hidden);
  assert.deepEqual(commerceFingerprint(story), { commerceBindingHash: binding.bindingHash });
  const episode = { text: f.draft.finalText }, shot = { text: '小林：这是逗猫棒。', sound: '保留人物对白，背景音乐静音', videoPrompt: '' };
  const dialogue = nativeShotDialogue({ draft: f.draft, story, episode, shot });
  assert.equal(dialogue.speechPolicy, 'exact-dialogue'); assert.equal(dialogue.lines[0].text, '这是逗猫棒。');
  assert.equal(dialogue.voiceIdentity, 'model-native-unverified'); assert.equal(dialogue.qualityAccepted, false);
  assert.throws(() => assertDialogueProtocol(dialogue, 'comfy-wan22'), /仅接入本地H3/);
  assert.equal(nativeShotDialogue({ draft: f.draft, story, episode, shot: { ...shot, sound: '全片静音' } }).speechPolicy, 'silent');
});
