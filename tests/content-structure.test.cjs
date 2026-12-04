const assert = require('node:assert/strict');
const test = require('node:test');
const {contentStructurePlan} = require('../server/content-structure.mjs');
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
