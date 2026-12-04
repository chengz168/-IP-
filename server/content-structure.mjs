import {contentTypeV2} from './content-types.mjs';

const dimensions = {
 hook: '开场是否直接提出观点、冲突、问题或痛点',
 beatDensity: '应有节拍是否齐全、顺序合理且各自有具体内容',
 ending: '收尾是否兑现开头承诺并符合题材',
 compliance: '是否遵守事实、资产与类型禁区',
};

export function contentStructurePlan(route, durationSeconds) {
 if (!route?.enabled || route.contentProfile?.confidence !== 'high') return null;
 const {type, presetId} = route.contentProfile;
 if (route.mode === 'manual' && route.id !== presetId) return null;
 const typeRules = contentTypeV2(type);
 if (!typeRules?.beats.length || !['candidate', 'ready'].includes(typeRules.status)) return null;
 const hasDuration = Number.isFinite(durationSeconds) && durationSeconds > 0;
 const duration = hasDuration ? durationSeconds : null;
 const clipLength = duration === 60 ? 60 : duration !== null && duration <= 15 ? 15 : duration !== null && duration <= 30 ? 30 : null;
 const selectedBeats = typeRules.clipBeats?.[clipLength];
 const referenceDuration = typeRules.durationRange[1];
 const scale = duration === null ? 1 : duration / referenceDuration;
 const beats = typeRules.beats.filter(beat => !selectedBeats || selectedBeats.includes(beat.name)).map(({name, atSec}, index, rows) => {
  // 短切中间节拍按片长缩放，最后一个入选节拍要覆盖收尾附近。
  const range = selectedBeats && duration < 60 && index === rows.length - 1
   ? [duration * .8, duration * .96]
   : atSec.map(second => second * scale);
  return {name, atSec: range.map(second => Math.round(second * 10) / 10)};
 });
 return {type, duration, referenceDuration, beats, weights: typeRules.scoreWeights, forbidden: typeRules.forbidden};
}

export function contentStructurePrompt(plan) {
 if (!plan) return '';
 const basis = plan.duration === null ? `参考 ${plan.referenceDuration} 秒，实际时长未定` : `目标 ${plan.duration} 秒`;
 const beats = plan.beats.map(({name, atSec}) => `${name}（${atSec.join('–')} 秒）`).join('、');
 return `\n内容结构计划（${basis}）：${beats}。只在现有输出字段内安排节奏，正文不写时间码。证据或素材不足时，跳过相应节拍，尤其不得猜测价格、事实或新增事件。\n题材禁区：${plan.forbidden.join('、')}。`;
}

export function contentStructureReviewPrompt(plan) {
 if (!plan) return '';
 const rubric = Object.entries(dimensions).map(([key, label]) => `${key}（权重 ${plan.weights[key]}）：${label}`).join('；');
 return `${contentStructurePrompt(plan)}\n增加 structureAssessment 对象，对审定后的正文分别评估四项：${rubric}。每项包含 score（0 至 4 整数）和 evidence（优先选同一段中的简短原文，逐字保留标点、空格和换行，缺少内容时填写空串）。前 3 项 0 表示缺失，4 表示扎实。compliance 仅用 0 或 4，0 时摘录违规原句，4 时填写空串。仅按脚本文字评估，不推断成片秒点。`;
}

const paragraphBreak = /(?<=[。！？!?])(?:[ \t\u3000]*\r?\n)+[ \t\u3000]*/gu;

function findOriginalExcerpt(output, excerpt) {
 if (output.includes(excerpt)) return excerpt;
 const compactExcerpt = excerpt.replace(paragraphBreak, '');
 const start = output.replace(paragraphBreak, '').indexOf(compactExcerpt);
 if (start === -1) return null;
 const end = start + compactExcerpt.length;
 let removed = 0;
 let originalStart = start;
 let originalEnd = end;
 // 只忽略句末的排版换行，返回正文原样供复核。
 for (const match of output.matchAll(paragraphBreak)) {
  const position = match.index - removed;
  if (position >= end) break;
  removed += match[0].length;
  originalEnd += match[0].length;
  if (position <= start) originalStart += match[0].length;
 }
 return output.slice(originalStart, originalEnd);
}

export function recordContentStructureAssessment(plan, assessment, output) {
 if (!plan) return null;
 const record = {plan, status: 'unavailable', scope: '脚本文字审核，成片秒点待验证'};
 if (!assessment || typeof assessment !== 'object' || Array.isArray(assessment)) return record;
 const entries = Object.entries(plan.weights);
 if (Object.keys(assessment).length !== entries.length) return record;
 const scores = {};
 for (const [key] of entries) {
  const {score, evidence} = assessment[key] || {};
  const max = key === 'compliance' ? [0, 4].includes(score) : Number.isInteger(score) && score >= 0 && score <= 4;
  if (!max || typeof evidence !== 'string' || evidence.length > 300) return record;
  const excerpt = evidence.trim();
  const needsExcerpt = key === 'compliance' ? score === 0 : score > 0;
  if (needsExcerpt && !excerpt) return record;
  const originalExcerpt = excerpt ? findOriginalExcerpt(output, excerpt) : '';
  if (originalExcerpt === null) return record;
  scores[key] = {score, evidence: originalExcerpt};
 }
 const weightedScore = entries.reduce((sum, [key, weight]) => sum + scores[key].score * weight * 25, 0);
 return {...record, status: 'recorded', scores, weightedScore: Math.round(weightedScore * 10) / 10};
}
