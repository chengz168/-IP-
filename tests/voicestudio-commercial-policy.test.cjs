const test = require('node:test');
const assert = require('node:assert/strict');
const policy = import('../integrations/voicestudio-commercial/policy.mjs');

function model(repo_id, category = 'commercial', extra = {}) {
  return {
    repo_id, role: 'TTS', engines: [repo_id.split('/')[1]], size_gb: 1,
    license_info: {
      license_category: category,
      license: category === 'commercial' ? 'apache-2.0' : 'CC-BY-NC-4.0',
      source_url: `https://huggingface.co/${repo_id}`,
      evidence_revision: 'a'.repeat(40),
    },
    ...extra,
  };
}

test('模型目录仅保留明确的免费商用许可，未知和单独付费授权均排除', async () => {
  const { filterCatalogue } = await policy;
  const good = model('a/kitten');
  const original = { target: 'local', models: [
    good, model('a/omni', 'noncommercial'), model('a/unknown', 'unknown'),
    model('a/missing', 'commercial', { license_info: undefined }),
    model('a/paid', 'commercial', { paid: true }),
    model('a/conditional', 'commercial', {
      license_info: { ...good.license_info, commercial_inference: 'separate_permission_required' },
    }),
  ] };
  assert.deepEqual(filterCatalogue(original).models, [good]);
  assert.equal(original.models.length, 6);
});

test('不能凭可商用标签放行自定义条款、混合非商用变体或非商用依赖', async () => {
  const { commercialModel } = await policy;
  const good = model('a/kitten');
  assert.equal(commercialModel(good), true);
  for (const license of ['NOASSERTION', 'fish-audio-community-license-v1.0', 'MIT AND CC-BY-NC-4.0']) {
    assert.equal(commercialModel({ ...good, license_info: { ...good.license_info, license } }), false);
  }
  assert.equal(commercialModel({
    ...good, license_info: { ...good.license_info, variants: [{ license_category: 'noncommercial' }] },
  }), false);
  assert.equal(commercialModel({
    ...good, license_dependencies: [{ license_info: { license_category: 'noncommercial' } }],
  }), false);
});

test('引擎目录不再显示非商用、未知权重和付费远程引擎，不更改真实配置', async () => {
  const { filterInventory } = await policy;
  const catalogue = { models: [model('a/kitten'), model('a/omni', 'noncommercial')] };
  const original = { tts: { active: 'omni', active_model: 'a/omni', backends: [
    { id: 'omni' }, { id: 'kitten' }, { id: 'unknown' },
  ] }, llm: { active: 'off', backends: [{ id: 'off' }, { id: 'openai-compat' }] } };
  const result = filterInventory('/engines', original, catalogue);
  assert.deepEqual(result.tts.backends.map(x => x.id), ['kitten']);
  assert.equal(result.tts.active, null);
  assert.equal(result.tts.active_model, null);
  assert.deepEqual(result.llm.backends.map(x => x.id), ['off']);
  assert.equal(original.tts.active, 'omni');
});

test('多模型引擎裁剪具体权重，当前选中的不合格权重不会伪装为合格', async () => {
  const { filterInventory } = await policy;
  const good = model('a/kitten', 'commercial', { engines: ['shared'] });
  const bad = model('a/omni', 'noncommercial', { engines: ['shared'] });
  const original = { active: 'shared', active_model: bad.repo_id, backends: [
    { id: 'shared', curated_models: [{ repo_id: good.repo_id }, { repo_id: bad.repo_id }] },
  ] };
  const result = filterInventory('/engines/tts', original, { models: [good, bad] });
  assert.deepEqual(result.backends[0].curated_models, [{ repo_id: good.repo_id }]);
  assert.equal(result.active, null);
});

test('语音输入、说话人分离和推荐列表共用同一权重策略', async () => {
  const { filterInventory } = await policy;
  const good = model('pyannote/speaker-diarization-3.1');
  const bad = model('audio-cpp/audio.cpp-gguf', 'noncommercial');
  const catalogue = { models: [good, bad] };
  const rows = [{ id: 'yes', repo_id: good.repo_id }, { id: 'no', repo_id: bad.repo_id }];
  assert.deepEqual(filterInventory('/dictation/models', { models: rows }, catalogue).models, [rows[0]]);
  assert.deepEqual(filterInventory('/engines/diarisation', {
    active: 'audiocpp-sortformer', options: [
      { id: 'pyannote', model: good.repo_id }, { id: 'audiocpp-sortformer', model: bad.repo_id },
    ],
  }, catalogue).options.map(x => x.id), ['pyannote']);
  const result = filterInventory('/setup/recommendations', {
    models: rows, total_gb: 99, download_gb_remaining: 99, all_installed: true,
  }, catalogue);
  assert.deepEqual(result.models, [rows[0]]);
  assert.equal(result.total_gb, 1);
  assert.equal(result.all_installed, false);
});

test('翻译和LLM不能把本地引擎或免费云额度当成可商用模型许可', async () => {
  const { filterInventory } = await policy;
  assert.deepEqual(filterInventory('/engines/translation', {
    active: 'nllb', engines: [{ id: 'nllb' }, { id: 'google' }, { id: 'deepl', needs_key: true }],
  }, { models: [] }).engines, []);
  assert.deepEqual(filterInventory('/api/settings/llm-providers', {
    active: 'openai', providers: [
      { id: 'openai', local: false }, { id: 'ollama', local: true, model: 'unknown' },
    ],
  }, { models: [] }).providers, []);
});

test('仅改模型发现响应，下载任务、音色、生成请求与用户设置保持原样', async () => {
  const { createCommercialResponseFilter } = await policy;
  let reads = 0;
  const filter = createCommercialResponseFilter(async () => {
    reads++;
    return { models: [model('a/kitten')] };
  });
  const jobs = { jobs: [{ repo_id: 'a/omni', state: 'downloading' }] };
  assert.strictEqual(await filter('/models/install/status', jobs), jobs);
  assert.strictEqual(await filter('/engines/select', jobs, { method: 'POST' }), jobs);
  const result = await filter('/engines', {
    tts: { active: 'kitten', backends: [{ id: 'kitten' }, { id: 'omni' }] },
  });
  assert.equal(reads, 1);
  assert.deepEqual(result.tts.backends.map(x => x.id), ['kitten']);
});

test('模型目录读取失败时停止放行，不用旧的商用结果掩盖失败', async () => {
  const { createCommercialResponseFilter } = await policy;
  const filter = createCommercialResponseFilter(async () => { throw Error('目录不可读'); });
  await assert.rejects(filter('/engines', { tts: { backends: [{ id: 'omni' }] } }), /目录不可读/);
});
