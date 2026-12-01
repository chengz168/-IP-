const crypto = require('node:crypto');

const AUDIO_REFERENCE_COMPILER_VERSION = 1;
const voiceKeys = ['version', 'speakerLabel', 'voiceId', 'sourceSampleId', 'sourceSha256', 'referenceSampleId', 'referenceSha256', 'sourceRange', 'usage'];
const itemKeys = ['roleAssetId', 'speakerLabel', 'speakerId', 'audioIndex', 'subjectIndex', 'voiceId', 'sourceSampleId', 'sourceSha256', 'referenceSampleId', 'referenceSha256', 'sourceRange', 'duration'];

function fail(message) {
  const error = new Error('角色声音参考：' + message);
  error.code = 'AUDIO_REFERENCE_INVALID';
  throw error;
}

function record(value, keys, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) fail(label + '必须是普通对象');
  if (Reflect.ownKeys(value).some(key => typeof key !== 'string' || !keys.includes(key))) fail(label + '含未知字段');
  return value;
}

function identifier(value, label) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]+$/.test(value)) fail(label + '必须是素材或资源ID，不能传入路径');
  return value;
}

function speakerLabel(value) {
  if (typeof value !== 'string' || !value || value.trim() !== value || /[\u0000-\u001f\u007f]/u.test(value)) fail('原角色标签无效');
  return value;
}

function sha256(value, label) {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) fail(label + '必须是小写SHA256字节摘要');
  return value;
}

function sourceRange(value) {
  record(value, ['startMs', 'endMs'], '源区间');
  const { startMs, endMs } = value;
  if (!Number.isSafeInteger(startMs) || !Number.isSafeInteger(endMs) || startMs < 0 || endMs <= startMs) fail('源区间必须是非负且递增的整数毫秒');
  return { startMs, endMs };
}

function duration(value, label) {
  if (!Number.isFinite(value) || value <= 0) fail(label + '缺少真实有效时长');
  return value;
}

function h3Duration(value, label) {
  duration(value, label);
  if (value < 2 || value > 15) fail(label + '必须在2至15秒之间');
  return value;
}

function withinTrimTolerance(actual, expected) {
  // 复用既有裁剪合同的50毫秒容差，只消除浮点计算误差，不放宽H3真实时长边界。
  return Math.abs(actual - expected) * 1000 <= 50 + Number.EPSILON * Math.max(actual, expected) * 1000;
}

// undefined/null代表未配置或明确清除；空对象不是有效配置。返回值只含固定顺序白名单字段。
function projectVoiceReference(value) {
  if (value === undefined || value === null) return undefined;
  record(value, voiceKeys, '声音配置');
  if (value.version !== 1 || value.usage !== 'timbre-reference') fail('声音配置版本或用途无效');
  return {
    version: 1,
    speakerLabel: speakerLabel(value.speakerLabel),
    voiceId: identifier(value.voiceId, '声音资源'),
    sourceSampleId: identifier(value.sourceSampleId, '源样本'),
    sourceSha256: sha256(value.sourceSha256, '源样本'),
    referenceSampleId: identifier(value.referenceSampleId, '执行样本'),
    referenceSha256: sha256(value.referenceSha256, '执行样本'),
    sourceRange: sourceRange(value.sourceRange),
    usage: 'timbre-reference'
  };
}

function uniqueRow(rows, key, value, label) {
  if (!Array.isArray(rows)) fail(label + '清单缺失');
  const matches = rows.filter(row => row && row[key] === value);
  if (matches.length !== 1) fail(label + '不存在或有重复记录');
  return matches[0];
}

function checkedSample(id, expectedHash, assets, sampleFacts) {
  const asset = uniqueRow(assets, 'id', id, '正式样本');
  if (!['audio', 'video'].includes(asset.type)) fail('正式样本不是音频或含音轨视频');
  const fact = uniqueRow(sampleFacts, 'sampleId', id, '真实样本事实');
  if (fact.local !== true || fact.hasAudio !== true || fact.decoded !== true) fail('样本必须是本地、含音轨且已真实解码');
  if (sha256(fact.sha256, '实际样本') !== expectedHash) fail('样本实际字节SHA与配置不符');
  return { asset, duration: duration(fact.duration, '实际样本') };
}

function checkVoiceReference(value, { voices, assets, sampleFacts, speakerLabels } = {}) {
  const reference = projectVoiceReference(value);
  if (!reference) return undefined;
  if (!Array.isArray(speakerLabels) || !speakerLabels.includes(reference.speakerLabel)) fail('原角色标签未在当前原对白名单中精确定位');
  const voice = uniqueRow(voices, 'id', reference.voiceId, '正式声音资源');
  if (voice.sampleId !== reference.sourceSampleId) fail('源样本不是声音资源当前sampleId');
  const source = checkedSample(reference.sourceSampleId, reference.sourceSha256, assets, sampleFacts);
  const execution = reference.referenceSampleId === reference.sourceSampleId
    ? source
    : checkedSample(reference.referenceSampleId, reference.referenceSha256, assets, sampleFacts);
  const { startMs, endMs } = reference.sourceRange;
  const requested = h3Duration((endMs - startMs) / 1000, '所选区间');
  // probe以秒传入；区间以整数毫秒表示，源边界按最近毫秒统一，最多只有半毫秒的表示差。
  const sourceEndMs = Math.round(source.duration * 1000);
  if (endMs > sourceEndMs) fail('所选区间超出源样本实际时长');
  h3Duration(execution.duration, '执行样本真实时长');
  if (reference.referenceSampleId === reference.sourceSampleId) {
    if (reference.referenceSha256 !== reference.sourceSha256 || startMs !== 0 || endMs !== sourceEndMs) fail('直接引用源样本必须同ID、同SHA且选择全长');
  } else {
    const trim = execution.asset.voiceTrim;
    if (!trim || trim.sourceId !== reference.sourceSampleId || trim.sourceSha256 !== reference.sourceSha256 || trim.start !== startMs / 1000 || trim.end !== endMs / 1000 || trim.outputSha256 !== reference.referenceSha256) fail('裁剪样本voiceTrim来源、SHA或区间与配置不符');
  }
  if (!withinTrimTolerance(execution.duration, requested)) fail('执行样本真实时长与所选区间相差超过50毫秒');
  return { reference, duration: execution.duration };
}

// facts由调用方真实probe/解码/文件SHA提供，本模块不访问文件、Store、服务或网络。
function validateVoiceReference(value, context) {
  return checkVoiceReference(value, context)?.reference;
}

function checkLimits(items, references) {
  if (items.length > 3) fail('独立音频最多3项');
  if (references.length > 9) fail('参考图片最多9项');
  if (items.length + references.length > 12) fail('图片与音频混合参考最多12项');
  const totalDuration = items.reduce((sum, item) => sum + h3Duration(item.duration, '执行样本真实时长'), 0);
  if (totalDuration > 15) fail('参考音频真实总时长不得超过15秒');
  return totalDuration;
}

function buildAudioReferencePlan({ story, nativeDialogue, references, protocol, referenceMode, voices, assets, sampleFacts } = {}) {
  if (story?.narrationMode === 'upstream' || story?.productIntroduction || nativeDialogue?.speechPolicy === 'silent') return undefined;
  const configured = (Array.isArray(story?.assets) ? story.assets : []).filter(role => role?.voiceReference !== undefined && role?.voiceReference !== null);
  // 旧无声音对象及没有角色对白的镜头不增加空声音字段，也不触发新门禁。
  if (!configured.length || !nativeDialogue) return undefined;
  if (!Array.isArray(nativeDialogue.lines)) fail('当前镜头原对白合同缺少台词清单');
  const spoken = new Set(nativeDialogue.lines.map(line => line?.speaker));
  const active = configured.filter(role => spoken.has(role.voiceReference?.speakerLabel));
  if (!active.length) return undefined;
  if (protocol !== 'comfy-h3' || referenceMode !== 'assets' || nativeDialogue.speechPolicy !== 'exact-dialogue') fail('当前路线不支持本镜角色声音参考，未提交生成');
  const speakers = nativeDialogue.speakers;
  if (nativeDialogue.version !== 1 || nativeDialogue.strategy !== 'native-h3' || !Array.isArray(speakers) || speakers.some(label => typeof label !== 'string' || !label) || new Set(speakers).size !== speakers.length || nativeDialogue.lines.some(line => !line || !speakers.includes(line.speaker) || typeof line.text !== 'string' || !line.text)) fail('当前镜头原对白角色或合同无效');
  if (!Array.isArray(references) || references.some(reference => !reference || typeof reference !== 'object' || Array.isArray(reference))) fail('本次真实图片参考清单无效');
  const byLabel = new Map(), roleIds = new Set();
  for (const role of active) {
    if (role.kind !== 'character') fail('只有角色资产可以配置声音参考');
    identifier(role.id, '角色资产');
    const reference = projectVoiceReference(role.voiceReference);
    if (roleIds.has(role.id) || byLabel.has(reference.speakerLabel)) fail('同一原角色标签或角色资产存在多重声音绑定');
    roleIds.add(role.id);
    byLabel.set(reference.speakerLabel, role);
  }
  const items = [], executionIds = new Set(), executionHashes = new Set();
  // S取完整本集角色顺序；Audio仅取本镜实际发声且明确配置的角色，三套编号互相独立。
  for (const [speakerIndex, label] of speakers.entries()) {
    const role = byLabel.get(label);
    if (!role) continue;
    const checked = checkVoiceReference(role.voiceReference, { voices, assets, sampleFacts, speakerLabels: speakers });
    const reference = checked.reference;
    if (executionIds.has(reference.referenceSampleId) || executionHashes.has(reference.referenceSha256)) fail('同一执行样本不能映射多个本镜发声角色');
    executionIds.add(reference.referenceSampleId);
    executionHashes.add(reference.referenceSha256);
    const subjects = references.flatMap((image, index) => image.storyAssetId === role.id ? [index + 1] : []);
    if (subjects.length > 1) fail('同一声音角色在真实图片清单中对应多个Subject');
    items.push({
      roleAssetId: role.id,
      speakerLabel: label,
      speakerId: 'S' + (speakerIndex + 1),
      audioIndex: items.length + 1,
      ...(subjects.length ? { subjectIndex: subjects[0] } : {}),
      voiceId: reference.voiceId,
      sourceSampleId: reference.sourceSampleId,
      sourceSha256: reference.sourceSha256,
      referenceSampleId: reference.referenceSampleId,
      referenceSha256: reference.referenceSha256,
      sourceRange: { ...reference.sourceRange },
      duration: checked.duration
    });
  }
  if (!items.length) return undefined;
  return { version: 1, audioReferenceCompilerVersion: AUDIO_REFERENCE_COMPILER_VERSION, items, totalDuration: checkLimits(items, references) };
}

function positiveIndex(value, label) {
  if (!Number.isSafeInteger(value) || value < 1) fail(label + '必须是从1开始的整数');
  return value;
}

// 冻结计划的hash只消费此白名单，不把素材路径、UI名称、probe附加字段带入视频指纹。
function audioReferenceProjection(plan) {
  if (plan === undefined || plan === null) return undefined;
  record(plan, ['version', 'audioReferenceCompilerVersion', 'items', 'totalDuration'], '声音计划');
  if (plan.version !== 1 || plan.audioReferenceCompilerVersion !== AUDIO_REFERENCE_COMPILER_VERSION || !Array.isArray(plan.items)) fail('声音计划版本或条目清单无效');
  if (!plan.items.length) return undefined;
  const roleIds = new Set(), labels = new Set(), speakerIds = new Set(), subjectIndices = new Set(), executionIds = new Set(), executionHashes = new Set();
  const items = plan.items.map((item, index) => {
    record(item, itemKeys, '声音计划条目');
    const reference = projectVoiceReference({ version: 1, speakerLabel: item.speakerLabel, voiceId: item.voiceId, sourceSampleId: item.sourceSampleId, sourceSha256: item.sourceSha256, referenceSampleId: item.referenceSampleId, referenceSha256: item.referenceSha256, sourceRange: item.sourceRange, usage: 'timbre-reference' });
    const roleAssetId = identifier(item.roleAssetId, '角色资产');
    if (typeof item.speakerId !== 'string' || !/^S[1-9][0-9]*$/.test(item.speakerId) || !Number.isSafeInteger(Number(item.speakerId.slice(1))) || item.audioIndex !== index + 1) fail('声音计划S或Audio编号无效');
    if (roleIds.has(roleAssetId) || labels.has(reference.speakerLabel) || speakerIds.has(item.speakerId) || executionIds.has(reference.referenceSampleId) || executionHashes.has(reference.referenceSha256) || item.subjectIndex !== undefined && subjectIndices.has(item.subjectIndex)) fail('声音计划存在重复角色、编号或执行样本');
    roleIds.add(roleAssetId); labels.add(reference.speakerLabel); speakerIds.add(item.speakerId); executionIds.add(reference.referenceSampleId); executionHashes.add(reference.referenceSha256);
    if (item.subjectIndex !== undefined) subjectIndices.add(item.subjectIndex);
    const expected = h3Duration((reference.sourceRange.endMs - reference.sourceRange.startMs) / 1000, '所选区间');
    h3Duration(item.duration, '执行样本真实时长');
    if (!withinTrimTolerance(item.duration, expected)) fail('声音计划真实时长与所选区间不符');
    return {
      roleAssetId,
      speakerLabel: reference.speakerLabel,
      speakerId: item.speakerId,
      audioIndex: item.audioIndex,
      ...(item.subjectIndex !== undefined ? { subjectIndex: positiveIndex(item.subjectIndex, 'Subject编号') } : {}),
      voiceId: reference.voiceId,
      sourceSampleId: reference.sourceSampleId,
      sourceSha256: reference.sourceSha256,
      referenceSampleId: reference.referenceSampleId,
      referenceSha256: reference.referenceSha256,
      sourceRange: { ...reference.sourceRange },
      duration: item.duration
    };
  });
  if (items.some(item => item.subjectIndex > 9)) fail('Subject编号超出最多9张参考图');
  const totalDuration = checkLimits(items, []);
  if (plan.totalDuration !== totalDuration) fail('声音计划总时长与条目不符');
  return { version: 1, audioReferenceCompilerVersion: AUDIO_REFERENCE_COMPILER_VERSION, items, totalDuration };
}

function audioReferenceHash(plan) {
  const projection = audioReferenceProjection(plan);
  // 与story-contract的hash约定一致，保持可选分支独立版本，避免循环require。
  return projection === undefined ? undefined : crypto.createHash('sha256').update(JSON.stringify(projection) ?? 'null').digest('hex');
}

module.exports = { AUDIO_REFERENCE_COMPILER_VERSION, projectVoiceReference, validateVoiceReference, buildAudioReferencePlan, audioReferenceProjection, audioReferenceHash };
