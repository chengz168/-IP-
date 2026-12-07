// 复用 VoiceStudio 的权重许可声明；这不是对声音、输入和全部依赖的法律审计。
const PERMISSIVE = new Set([
  'mit', 'apache-2.0', 'bsd-2-clause', 'bsd-3-clause', 'isc',
  'cc0-1.0', 'cc-by-3.0', 'cc-by-4.0', 'unlicense',
]);
const INVENTORIES = new Set([
  '/models', '/engines', '/engines/tts', '/engines/asr', '/engines/llm',
  '/engines/translation', '/engines/diarisation', '/dictation/models',
  '/setup/recommendations', '/api/settings/llm-providers',
]);
const ALIASES = {
  nllb: ['facebook/nllb-200-distilled-600M'],
  pyannote: ['pyannote/speaker-diarization-3.1'],
  'audiocpp-sortformer': ['audio-cpp/audio.cpp-gguf'],
};

function paid(value) {
  return ['paid', 'requires_payment', 'commercial_fee_required'].some(key => value?.[key] === true);
}

function permits(info) {
  if (!info || info.license_category !== 'commercial' || paid(info)) return false;
  if (['restricted', 'separate_permission_required', 'noncommercial'].includes(info.commercial_inference)) return false;
  // 自定义条款、非商用变体及未知许可不通过；不把“免费额度”当作权重许可。
  const tokens = String(info.license || '').replace(/\([^)]*\)/g, '').trim()
    .toLowerCase().split(/\s+(?:and|or|with)\s+|[;,+]/).map(token => token.trim()).filter(Boolean);
  if (!tokens.length || !tokens.every(token => PERMISSIVE.has(token))) return false;
  return (info.variants ?? []).every(variant =>
    !paid(variant) && variant.license_category === 'commercial' &&
    (!variant.license || permits({ ...variant, variants: [] })));
}

export function commercialModel(model) {
  if (!model || paid(model) || !permits(model.license_info)) return false;
  if (!/^[a-f0-9]{40}$/i.test(model.license_info.evidence_revision ?? '')) return false;
  return (model.license_dependencies ?? []).every(dependency =>
    permits(dependency.license_info ?? dependency));
}

export function filterCatalogue(value) {
  return { ...value, models: (value?.models ?? []).filter(commercialModel) };
}

export function filterInventory(route, value, catalogue) {
  if (route === '/models') return filterCatalogue(value);
  if (!INVENTORIES.has(route) || !value || typeof value !== 'object') return value;
  const models = filterCatalogue(catalogue).models;
  const allowed = new Set(models.map(model => model.repo_id));
  const byRepo = new Map(models.map(model => [model.repo_id, model]));
  const linked = engine => models.filter(model =>
    model.engines?.includes(engine.id) || ALIASES[engine.id]?.includes(model.repo_id) ||
    engine.curated_models?.some(choice => choice.repo_id === model.repo_id));
  const family = state => {
    if (!state || !Array.isArray(state.backends)) return state;
    const backends = state.backends.filter(engine =>
      !paid(engine) && (engine.id === 'off' || linked(engine).length > 0))
      .map(engine => ({
        ...engine,
        ...(Array.isArray(engine.curated_models)
          ? { curated_models: engine.curated_models.filter(choice => allowed.has(choice.repo_id)) } : {}),
      }));
    const active = backends.some(engine => engine.id === state.active) &&
      (!state.active_model || allowed.has(state.active_model));
    return { ...state, backends, active: active ? state.active : null,
      active_model: active ? state.active_model : null };
  };
  if (route === '/engines') {
    return Object.fromEntries(Object.entries(value).map(([key, state]) => [key, family(state)]));
  }
  if (['/engines/tts', '/engines/asr', '/engines/llm'].includes(route)) return family(value);
  if (route === '/engines/diarisation') {
    const options = (value.options ?? []).filter(option => !paid(option) && allowed.has(option.model));
    return { ...value, options, active: options.some(row => row.id === value.active) ? value.active : null };
  }
  if (route === '/engines/translation') {
    const engines = (value.engines ?? []).filter(engine =>
      !paid(engine) && engine.category === 'offline' && !engine.needs_key && linked(engine).length > 0);
    return { ...value, engines, active: engines.some(row => row.id === value.active) ? value.active : null };
  }
  if (route === '/api/settings/llm-providers') {
    const providers = (value.providers ?? []).filter(provider =>
      !paid(provider) && provider.local === true && allowed.has(provider.model));
    return { ...value, providers,
      active: providers.some(row => row.id === value.active) ? value.active : null };
  }
  if (route === '/dictation/models') {
    return { ...value, models: (value.models ?? []).filter(row => allowed.has(row.repo_id)) };
  }
  if (route === '/setup/recommendations') {
    const rows = (value.models ?? []).filter(row => allowed.has(row.repo_id));
    const size = row => Number(byRepo.get(row.repo_id)?.size_gb) || 0;
    return { ...value, models: rows, total_gb: rows.reduce((sum, row) => sum + size(row), 0),
      download_gb_remaining: rows.filter(row => !byRepo.get(row.repo_id).installed)
        .reduce((sum, row) => sum + size(row), 0),
      all_installed: rows.length > 0 && rows.every(row => byRepo.get(row.repo_id).installed === true) };
  }
  return value;
}

export function createCommercialResponseFilter(readCatalogue) {
  let cached = null;
  let checkedAt = 0;
  let pending = null;
  return async function filterResponse(route, value, options) {
    const pathname = String(route).split('?')[0];
    if ((options?.method ?? 'GET').toUpperCase() !== 'GET' || !INVENTORIES.has(pathname)) return value;
    if (pathname === '/models') {
      cached = value;
      checkedAt = Date.now();
      return filterCatalogue(value);
    }
    if (!cached || Date.now() - checkedAt > 30_000) {
      // 合并同时发起的目录查询；失败时继续抛错，不偷偷放行。
      pending ??= Promise.resolve().then(readCatalogue).then(data => {
        cached = data;
        checkedAt = Date.now();
        return data;
      }).finally(() => { pending = null; });
      await pending;
    }
    return filterInventory(pathname, value, cached);
  };
}
