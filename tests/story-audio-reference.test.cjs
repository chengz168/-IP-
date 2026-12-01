const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { AUDIO_REFERENCE_COMPILER_VERSION, projectVoiceReference, validateVoiceReference, buildAudioReferencePlan, audioReferenceProjection, audioReferenceHash } = require('../server/story-audio-reference.cjs');

// 这里仅提供明确的事实夹具以验证纯合同；不伪装真实媒体probe、模型执行或音色验收。
const digest = value => crypto.createHash('sha256').update(value).digest('hex');
const clone = value => structuredClone(value);

function fixture(count = 2) {
  const labels = ['阿杰', '小林', '店员', '路人'];
  const story = { narrationMode: 'none', assets: [] }, voices = [], assets = [], sampleFacts = [];
  for (let index = 0; index < count; index++) {
    const sourceId = 'source-' + index, referenceId = 'trim-' + index, sourceSha256 = digest(sourceId), referenceSha256 = digest(referenceId);
    voices.push({ id: 'voice-' + index, sampleId: sourceId, name: '仅展示的资源名' });
    assets.push({ id: sourceId, type: 'audio', path: 'D:/正式素材/' + sourceId + '.wav', duration: 99 });
    assets.push({ id: referenceId, type: 'audio', path: 'D:/正式素材/' + referenceId + '.wav', voiceTrim: { sourceId, sourceSha256, start: 1, end: 5, sourceDuration: 20, outputSha256: referenceSha256 } });
    sampleFacts.push({ sampleId: sourceId, sha256: sourceSha256, duration: 20, local: true, hasAudio: true, decoded: true });
    sampleFacts.push({ sampleId: referenceId, sha256: referenceSha256, duration: 4, local: true, hasAudio: true, decoded: true });
    story.assets.push({ id: 'role-' + index, kind: 'character', name: '不用于猜角色的名称', voiceReference: { version: 1, speakerLabel: labels[index], voiceId: 'voice-' + index, sourceSampleId: sourceId, sourceSha256, referenceSampleId: referenceId, referenceSha256, sourceRange: { startMs: 1000, endMs: 5000 }, usage: 'timbre-reference' } });
  }
  return { story, nativeDialogue: { version: 1, strategy: 'native-h3', speechPolicy: 'exact-dialogue', speakers: labels.slice(0, count), lines: labels.slice(0, count).map(speaker => ({ speaker, text: '这句原文不交给声音模块修改。' })) }, references: story.assets.map(role => ({ storyAssetId: role.id, kind: role.kind, assetId: 'image-' + role.id })), protocol: 'comfy-h3', referenceMode: 'assets', voices, assets, sampleFacts };
}

function context(f) {
  return { voices: f.voices, assets: f.assets, sampleFacts: f.sampleFacts, speakerLabels: f.nativeDialogue.speakers };
}

function reference(f, index = 0) { return f.story.assets[index].voiceReference; }
function fact(f, id) { return f.sampleFacts.find(value => value.sampleId === id); }
function material(f, id) { return f.assets.find(value => value.id === id); }
function invalid(action, message) { assert.throws(action, error => error.code === 'AUDIO_REFERENCE_INVALID' && message.test(error.message)); }

function useOriginal(f, index = 0, actual = 4) {
  const value = reference(f, index);
  value.referenceSampleId = value.sourceSampleId;
  value.referenceSha256 = value.sourceSha256;
  value.sourceRange = { startMs: 0, endMs: Math.round(actual * 1000) };
  fact(f, value.sourceSampleId).duration = actual;
}

function setTrimDuration(f, index, actual) {
  const value = reference(f, index);
  value.sourceRange.endMs = value.sourceRange.startMs + Math.round(actual * 1000);
  material(f, value.referenceSampleId).voiceTrim.end = value.sourceRange.endMs / 1000;
  fact(f, value.referenceSampleId).duration = actual;
}

test('未配置、明确清除和旧对象不新增声音字段或触发声音门禁', () => {
  for (const empty of [undefined, null]) {
    assert.equal(projectVoiceReference(empty), undefined);
    assert.equal(validateVoiceReference(empty), undefined);
    assert.equal(audioReferenceProjection(empty), undefined);
    assert.equal(audioReferenceHash(empty), undefined);
  }
  const old = { story: { assets: [{ id: 'legacy', kind: 'character' }] }, protocol: 'legacy' }, before = clone(old);
  assert.equal(buildAudioReferencePlan(old), undefined);
  assert.deepEqual(old, before);
  const f = fixture();
  f.nativeDialogue = null;
  assert.equal(buildAudioReferencePlan(f), undefined);
  invalid(() => projectVoiceReference({}), /版本或用途/);
});

test('声音配置只接受白名单，固定键序且不修改输入或保留路径', () => {
  const f = fixture(), value = reference(f), before = clone(value);
  const shuffled = Object.fromEntries(Object.entries(value).reverse());
  const result = projectVoiceReference(shuffled);
  assert.deepEqual(Object.keys(result), ['version', 'speakerLabel', 'voiceId', 'sourceSampleId', 'sourceSha256', 'referenceSampleId', 'referenceSha256', 'sourceRange', 'usage']);
  assert.deepEqual(result, value);
  result.sourceRange.startMs = 0;
  assert.deepEqual(value, before);
  for (const extra of [{ path: 'D:/音频.wav' }, { arbitrary: true }, { [Symbol('hidden')]: true }]) invalid(() => projectVoiceReference({ ...value, ...extra }), /未知字段/);
  invalid(() => projectVoiceReference({ ...value, sourceRange: { ...value.sourceRange, file: 'hidden.wav' } }), /未知字段/);
  for (const id of ['D:/音频.wav', '..\\audio.wav', '/tmp/a.wav', 'https://host/a.wav']) invalid(() => projectVoiceReference({ ...value, referenceSampleId: id }), /不能传入路径/);
  for (const patch of [{ version: 2 }, { usage: 'audio-reuse' }, { speakerLabel: ' 小林' }, { sourceSha256: 'not-a-sha' }]) assert.throws(() => projectVoiceReference({ ...value, ...patch }));
});

test('源区间必须是安全整数毫秒，非负且严格递增', () => {
  const f = fixture();
  for (const sourceRange of [{ startMs: -1, endMs: 3000 }, { startMs: 1.5, endMs: 3000 }, { startMs: 2000, endMs: 2000 }, { startMs: 3000, endMs: 2000 }, { startMs: 0, endMs: Number.MAX_SAFE_INTEGER + 1 }, { startMs: 0, endMs: NaN }]) invalid(() => projectVoiceReference({ ...reference(f), sourceRange }), /整数毫秒/);
});

test('来源校验使用正式voice当前sample及实际facts，不信任素材元数据时长', () => {
  const f = fixture(), before = clone(f);
  assert.deepEqual(validateVoiceReference(reference(f), context(f)), reference(f));
  assert.deepEqual(f, before);
  f.voices[0].sampleId = 'another-source';
  invalid(() => validateVoiceReference(reference(f), context(f)), /当前sampleId/);
  f.voices[0].sampleId = reference(f).sourceSampleId;
  invalid(() => validateVoiceReference(reference(f), { ...context(f), speakerLabels: ['小林'] }), /精确定位/);
  invalid(() => validateVoiceReference(reference(f), { ...context(f), voices: [] }), /声音资源不存在/);
  invalid(() => validateVoiceReference(reference(f), { ...context(f), assets: [] }), /正式样本不存在/);
});

test('源和执行样本必须有唯一的真实本地、音轨、解码、SHA及有效时长事实', () => {
  for (const sampleField of ['sourceSampleId', 'referenceSampleId']) {
    for (const patch of [{ local: false }, { hasAudio: false }, { decoded: false }, { sha256: digest('changed') }, { duration: NaN }, { duration: Infinity }, { duration: 0 }]) {
      const f = fixture();
      Object.assign(fact(f, reference(f)[sampleField]), patch);
      assert.throws(() => validateVoiceReference(reference(f), context(f)), sampleField + JSON.stringify(patch));
    }
    const f = fixture(), id = reference(f)[sampleField];
    f.sampleFacts.push(clone(fact(f, id)));
    invalid(() => validateVoiceReference(reference(f), context(f)), /重复记录/);
  }
  const f = fixture();
  material(f, reference(f).referenceSampleId).type = 'image';
  invalid(() => validateVoiceReference(reference(f), context(f)), /不是音频/);
});

test('裁剪样本须与既有voiceTrim的源、SHA、秒区间和输出SHA逐项一致', () => {
  for (const patch of [{ sourceId: 'other' }, { sourceSha256: digest('other') }, { start: 1.001 }, { end: 5.001 }, { outputSha256: digest('other') }]) {
    const f = fixture();
    Object.assign(material(f, reference(f).referenceSampleId).voiceTrim, patch);
    invalid(() => validateVoiceReference(reference(f), context(f)), /voiceTrim/);
  }
  const f = fixture();
  delete material(f, reference(f).referenceSampleId).voiceTrim;
  invalid(() => validateVoiceReference(reference(f), context(f)), /voiceTrim/);
});

test('长源可以使用合格裁剪段，选区不得越源或超出2至15秒', () => {
  const f = fixture();
  fact(f, reference(f).sourceSampleId).duration = 60;
  assert(validateVoiceReference(reference(f), context(f)));
  fact(f, reference(f).sourceSampleId).duration = 4.999;
  invalid(() => validateVoiceReference(reference(f), context(f)), /超出源/);
  for (const actual of [1.999, 15.001]) {
    const bad = fixture();
    setTrimDuration(bad, 0, actual);
    invalid(() => validateVoiceReference(reference(bad), context(bad)), /所选区间必须在2至15/);
  }
});

test('原样本直接使用只允许同源同SHA全长，probe按整数毫秒统一边界', () => {
  for (const actual of [2, 4, 15, 4.0004]) {
    const f = fixture();
    useOriginal(f, 0, actual);
    assert(validateVoiceReference(reference(f), context(f)));
  }
  for (const patch of [{ referenceSha256: digest('different') }, { sourceRange: { startMs: 1000, endMs: 4000 } }, { sourceRange: { startMs: 0, endMs: 3000 } }]) {
    const f = fixture();
    useOriginal(f);
    Object.assign(reference(f), patch);
    invalid(() => validateVoiceReference(reference(f), context(f)), /同ID、同SHA且选择全长/);
  }
  const f = fixture();
  useOriginal(f, 0, 20);
  assert.throws(() => validateVoiceReference(reference(f), context(f)));
});

test('50毫秒裁剪误差不放宽真实H3单段2至15秒边界', () => {
  for (const actual of [3.95, 4.05]) {
    const f = fixture();
    fact(f, reference(f).referenceSampleId).duration = actual;
    assert(validateVoiceReference(reference(f), context(f)));
  }
  const mismatch = fixture();
  fact(mismatch, reference(mismatch).referenceSampleId).duration = 4.051;
  invalid(() => validateVoiceReference(reference(mismatch), context(mismatch)), /超过50毫秒/);
  for (const [requested, actual] of [[2, 1.999], [15, 15.001]]) {
    const f = fixture();
    setTrimDuration(f, 0, requested);
    fact(f, reference(f).referenceSampleId).duration = actual;
    invalid(() => validateVoiceReference(reference(f), context(f)), /真实时长必须在2至15/);
  }
});

test('全集S、本镜完整图片Subject与本镜Audio三者独立，画外角色允许没有Subject', () => {
  const f = fixture();
  f.nativeDialogue.lines = [f.nativeDialogue.lines[1]];
  f.references = [{ storyAssetId: 'scene', kind: 'scene' }, { storyAssetId: 'prop', kind: 'prop' }, f.references[1]];
  const before = clone(f), plan = buildAudioReferencePlan(f), item = plan.items[0];
  assert.equal(AUDIO_REFERENCE_COMPILER_VERSION, 1);
  assert.equal(item.speakerLabel, '小林');
  assert.equal(item.speakerId, 'S2');
  assert.equal(item.subjectIndex, 3);
  assert.equal(item.audioIndex, 1);
  assert.equal(plan.totalDuration, 4);
  assert.deepEqual(f, before);
  f.references = [f.references[2]];
  assert.equal(buildAudioReferencePlan(f).items[0].subjectIndex, 1);
  f.references = [];
  assert.equal(Object.hasOwn(buildAudioReferencePlan(f).items[0], 'subjectIndex'), false);
});

test('Audio严格沿全集speakers顺序，反转UI、素材、facts或台词出现顺序不改变计划', () => {
  const f = fixture(), baseline = buildAudioReferencePlan(f);
  f.story.assets.reverse(); f.voices.reverse(); f.assets.reverse(); f.sampleFacts.reverse(); f.nativeDialogue.lines.reverse();
  const plan = buildAudioReferencePlan(f);
  assert.deepEqual(plan, baseline);
  assert.deepEqual(plan.items.map(item => [item.speakerLabel, item.speakerId, item.audioIndex]), [['阿杰', 'S1', 1], ['小林', 'S2', 2]]);
  assert.equal(audioReferenceHash(plan), audioReferenceHash(baseline));
});

test('未在本镜发声的角色改声及其无效文件事实不改变当前声音计划和hash', () => {
  const f = fixture();
  f.nativeDialogue.lines = [f.nativeDialogue.lines[1]];
  const expected = audioReferenceHash(buildAudioReferencePlan(f));
  reference(f).referenceSha256 = digest('unused-new-reference');
  f.sampleFacts = f.sampleFacts.filter(row => ![reference(f).sourceSampleId, reference(f).referenceSampleId].includes(row.sampleId));
  f.voices[0].sampleId = 'unused-replaced';
  assert.equal(audioReferenceHash(buildAudioReferencePlan(f)), expected);
  f.nativeDialogue.lines = [{ speaker: '店员', text: '此角色没有绑定。' }];
  f.nativeDialogue.speakers.push('店员');
  f.protocol = 'legacy';
  assert.equal(buildAudioReferencePlan(f), undefined);
});

test('静默、上游旁白、商品介绍分支不产计划，不读取声音事实', () => {
  for (const branch of ['silent', 'upstream', 'productIntroduction']) {
    const f = fixture();
    if (branch === 'silent') f.nativeDialogue.speechPolicy = 'silent';
    if (branch === 'upstream') f.story.narrationMode = 'upstream';
    if (branch === 'productIntroduction') f.story.productIntroduction = { version: 1 };
    const before = clone(f.story.assets);
    f.sampleFacts = null; f.voices = null; f.assets = null; f.protocol = 'legacy';
    assert.equal(buildAudioReferencePlan(f), undefined);
    assert.deepEqual(f.story.assets, before);
  }
});

test('有本镜绑定时不支持协议、参考模式或对白政策必须阻断', () => {
  for (const patch of [{ protocol: 'comfy-wan22' }, { referenceMode: 'first-frame' }, { referenceMode: undefined }]) invalid(() => buildAudioReferencePlan({ ...fixture(), ...patch }), /当前路线不支持/);
  const f = fixture();
  f.nativeDialogue.speechPolicy = 'unknown';
  invalid(() => buildAudioReferencePlan(f), /当前路线不支持/);
});

test('精确角色标签、多重绑定、非角色资产和重复执行样本拒绝歧义', () => {
  const duplicateLabel = fixture();
  duplicateLabel.story.assets.push({ ...clone(duplicateLabel.story.assets[0]), id: 'other-role' });
  invalid(() => buildAudioReferencePlan(duplicateLabel), /多重声音绑定/);
  const duplicateRole = fixture();
  duplicateRole.story.assets[1].id = duplicateRole.story.assets[0].id;
  invalid(() => buildAudioReferencePlan(duplicateRole), /多重声音绑定/);
  const nonCharacter = fixture();
  nonCharacter.story.assets[0].kind = 'scene';
  invalid(() => buildAudioReferencePlan(nonCharacter), /只有角色资产/);
  const shared = fixture();
  shared.story.assets[1].voiceReference = { ...clone(reference(shared)), speakerLabel: '小林' };
  invalid(() => buildAudioReferencePlan(shared), /不能映射多个/);
  const sameBytes = fixture();
  reference(sameBytes, 1).referenceSha256 = reference(sameBytes).referenceSha256;
  fact(sameBytes, reference(sameBytes, 1).referenceSampleId).sha256 = reference(sameBytes).referenceSha256;
  material(sameBytes, reference(sameBytes, 1).referenceSampleId).voiceTrim.outputSha256 = reference(sameBytes).referenceSha256;
  invalid(() => buildAudioReferencePlan(sameBytes), /不能映射多个/);
  const differentName = fixture();
  differentName.story.assets[0].name = '小林';
  assert.equal(buildAudioReferencePlan(differentName).items[0].speakerLabel, '阿杰');
  const wrongLabel = fixture();
  wrongLabel.nativeDialogue.speakers = ['小林'];
  invalid(() => buildAudioReferencePlan(wrongLabel), /角色或合同无效/);
});

test('重复素材、声音资源和重复Subject不会靠数组查找偶然选择', () => {
  for (const field of ['voices', 'assets']) {
    const f = fixture();
    f[field].push(clone(f[field][0]));
    invalid(() => buildAudioReferencePlan(f), /重复记录/);
  }
  const f = fixture();
  f.references.push(clone(f.references[0]));
  invalid(() => buildAudioReferencePlan(f), /多个Subject/);
});

test('最多3音频、9图片和15秒音频总时长，正好9图加3音频可以通过', () => {
  const valid = fixture(3);
  valid.references.push(...Array.from({ length: 6 }, (_, index) => ({ storyAssetId: 'scene-' + index, kind: 'scene' })));
  for (let index = 0; index < 3; index++) setTrimDuration(valid, index, 5);
  const plan = buildAudioReferencePlan(valid);
  assert.equal(plan.items.length + valid.references.length, 12);
  assert.equal(plan.totalDuration, 15);
  const audioOverflow = fixture(4);
  invalid(() => buildAudioReferencePlan(audioOverflow), /最多3项/);
  valid.references.push({ storyAssetId: 'scene-extra', kind: 'scene' });
  invalid(() => buildAudioReferencePlan(valid), /图片最多9项/);
  const totalOverflow = fixture(2);
  setTrimDuration(totalOverflow, 0, 8);
  setTrimDuration(totalOverflow, 1, 8);
  invalid(() => buildAudioReferencePlan(totalOverflow), /真实总时长不得超过15/);
});

test('计划投影按白名单规范键序，hash沿项目JSON约定且输入不可变', () => {
  const plan = buildAudioReferencePlan(fixture()), before = clone(plan);
  const scrambled = Object.fromEntries(Object.entries(plan).reverse());
  scrambled.items = plan.items.map(item => Object.fromEntries(Object.entries(item).reverse()));
  assert.deepEqual(audioReferenceProjection(scrambled), plan);
  assert.equal(audioReferenceHash(scrambled), crypto.createHash('sha256').update(JSON.stringify(plan)).digest('hex'));
  const projected = audioReferenceProjection(plan);
  projected.items[0].sourceRange.startMs = 9;
  assert.deepEqual(plan, before);
  assert(!JSON.stringify(plan).includes('正式素材'));
  assert(!JSON.stringify(plan).includes('原文'));
  assert(!JSON.stringify(plan).includes('仅展示'));
  invalid(() => audioReferenceProjection({ ...plan, path: 'D:/secret' }), /未知字段/);
  const extra = clone(plan);
  extra.items[0].uploadPath = 'untrusted';
  invalid(() => audioReferenceHash(extra), /未知字段/);
});

test('有效源SHA、执行SHA、选区、角色和Subject顺序变化都改变hash', () => {
  const baseline = audioReferenceHash(buildAudioReferencePlan(fixture()));
  const mutators = [
    f => { const value = reference(f); value.sourceSha256 = digest('new-source'); fact(f, value.sourceSampleId).sha256 = value.sourceSha256; material(f, value.referenceSampleId).voiceTrim.sourceSha256 = value.sourceSha256; },
    f => { const value = reference(f); value.referenceSha256 = digest('new-execution'); fact(f, value.referenceSampleId).sha256 = value.referenceSha256; material(f, value.referenceSampleId).voiceTrim.outputSha256 = value.referenceSha256; },
    f => { const value = reference(f); value.sourceRange = { startMs: 2000, endMs: 6000 }; material(f, value.referenceSampleId).voiceTrim.start = 2; material(f, value.referenceSampleId).voiceTrim.end = 6; },
    f => { f.story.assets[0].id = 'role-rebound'; f.references[0].storyAssetId = 'role-rebound'; },
    f => { f.references.reverse(); },
    f => { f.nativeDialogue.speakers.reverse(); }
  ];
  for (const mutate of mutators) {
    const f = fixture(); mutate(f);
    assert.notEqual(audioReferenceHash(buildAudioReferencePlan(f)), baseline);
  }
});

test('外部冻结计划仍校验版本、编号、重复项、区间和总时长', () => {
  const base = buildAudioReferencePlan(fixture());
  for (const mutate of [
    p => { p.audioReferenceCompilerVersion = 2; },
    p => { p.items[0].audioIndex = 2; },
    p => { p.items[0].speakerId = 'S0'; },
    p => { p.items[1].speakerId = p.items[0].speakerId; },
    p => { p.items[0].subjectIndex = 10; },
    p => { p.items[1].subjectIndex = p.items[0].subjectIndex; },
    p => { p.items[1].roleAssetId = p.items[0].roleAssetId; },
    p => { p.items[1].referenceSampleId = p.items[0].referenceSampleId; },
    p => { p.items[0].duration = 1.99; },
    p => { p.items[0].sourceRange.endMs += 1000; },
    p => { p.totalDuration = 9; }
  ]) {
    const plan = clone(base); mutate(plan);
    assert.throws(() => audioReferenceProjection(plan));
  }
  assert.equal(audioReferenceProjection({ version: 1, audioReferenceCompilerVersion: 1, items: [], totalDuration: 0 }), undefined);
});
