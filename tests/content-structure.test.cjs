const assert = require('node:assert/strict');
const test = require('node:test');
const {contentStructurePlan, recordContentStructureAssessment} = require('../server/content-structure.mjs');
const {creativePresetPrompt, resolveCreativePreset} = require('../server/creative-presets.mjs');
const {reviewCopy} = require('../server/text-role-review.cjs');

test('商品脚本由实际预设带入目标时长，缺资料不能补写价格', () => {
 const route = resolveCreativePreset({product: {duration: 30}}, 'script', {kind: 'product'});
 const prompt = creativePresetPrompt(route, {duration: 30});
 assert.match(prompt, /目标 30 秒/);
 assert.match(prompt, /产品出场/);
 assert.match(prompt, /不得猜测价格/);
});

test('剧情短切保留实际档位要求的节拍，低置信度不套用结构', () => {
 const route = {enabled: true, contentProfile: {type: 'story-drama', confidence: 'high'}};
 const short = contentStructurePlan(route, 15);
 assert.deepEqual(short.beats, [
  {name: '冲突建立', atSec: [.5, 1.3]},
  {name: '下集钩子', atSec: [12, 14.4]},
 ]);
 assert.deepEqual(contentStructurePlan(route, 30).beats.map(beat => beat.name), ['冲突建立', '升级']);
 assert.equal(contentStructurePlan({...route, contentProfile: {...route.contentProfile, confidence: 'low'}}, 30), null);
});

test('Claude 审核收到科普结构，准确摘录才进入加权评分', async () => {
 const text = '先看原因。再看例子。回到开头。';
 const creativePreset = {enabled: true, contentProfile: {type: 'knowledge', confidence: 'high'}};
 const settings = {enabled: true, review: {model: 'claude-test'}};
 const structureAssessment = {
  hook: {score: 4, evidence: '先看原因'},
  beatDensity: {score: 3, evidence: '再看例子'},
  ending: {score: 2, evidence: '回到开头'},
  compliance: {score: 4, evidence: ''},
 };
 const call = assessment => reviewCopy({
  async text(system, _, __, options) {
   assert.match(system, /抛问题\/反常识/);
   assert.match(system, /不推断成片秒点/);
   assert.equal(options.role, 'review');
   assert.ok(options.schema.required.includes('structureAssessment'));
   return {text: JSON.stringify({optimizedText: text, issues: [], changes: [], structureAssessment: assessment})};
  },
 }, {result: {text}, settings, creativePreset});
 const {copyReview} = await call(structureAssessment);
 assert.equal(copyReview.structureAssessment.weightedScore, 85);
 const mismatched = await call({...structureAssessment, hook: {score: 4, evidence: '文案没有的摘录'}});
 assert.equal(mismatched.copyReview.structureAssessment.status, 'unavailable');
 assert.equal(mismatched.copyReview.structureAssessment.weightedScore, undefined);
});

test('科普审核摘录可跨段省略空行，数字和实际措辞仍须与正文一致', () => {
 const plan = contentStructurePlan({enabled: true, contentProfile: {type: 'knowledge', confidence: 'high'}});
 const text = '窗边为什么会起水雾?水汽遇冷凝结成小水滴。\n\n从冰箱取出的水杯也会变湿。';
 const scores = {
  hook: {score: 3, evidence: '窗边为什么会起水雾?'},
  beatDensity: {score: 4, evidence: '水汽遇冷凝结成小水滴。从冰箱取出的水杯也会变湿。'},
  ending: {score: 4, evidence: '从冰箱取出的水杯也会变湿。'},
  compliance: {score: 4, evidence: ''},
 };
 const result = recordContentStructureAssessment(plan, scores, text);
 assert.equal(result.status, 'recorded');
 assert.equal(result.weightedScore, 92.5);
 assert.equal(recordContentStructureAssessment(plan, {...scores,
  beatDensity: {score: 4, evidence: '水汽遇冷凝结成小水滴。从冰箱取出的水杯也会结冰。'},
 }, text).status, 'unavailable');
 assert.equal(recordContentStructureAssessment(plan, {...scores,
  beatDensity: {score: 4, evidence: '温度为 100 度'},
 }, `${text}温度为 1\n00 度`).status, 'unavailable');
});

test('跨段摘录补回原文换行，改写标点或删除句中空格仍不计分', () => {
 const {recordContentStructureAssessment} = require('../server/content-structure.mjs');
 const plan = contentStructurePlan({enabled: true, contentProfile: {type: 'knowledge', confidence: 'high'}});
 const first = '为什么会起水雾？暖空气碰到冷玻璃会降温。';
 const second = '例如冰水杯。室内 CO2 浓度另说。';
 const output = `引子。${first}\r\n\r\n　${second}结束。`;
 const assess = evidence => recordContentStructureAssessment(plan, {
  hook: {score: 3, evidence: '为什么会起水雾？'},
  beatDensity: {score: 4, evidence},
  ending: {score: 4, evidence: '结束。'},
  compliance: {score: 4, evidence: ''},
 }, output);
 const result = assess(first + second);
 assert.equal(result.status, 'recorded');
 assert.equal(result.weightedScore, 92.5);
 assert.equal(result.scores.beatDensity.evidence, `${first}\r\n\r\n　${second}`);
 assert.equal(assess(first + second.replace('。', '！')).status, 'unavailable');
 assert.equal(assess(first + second.replace(' CO2', 'CO2')).status, 'unavailable');
 assert.equal(assess(first + '低温。' + second).status, 'unavailable');
});
