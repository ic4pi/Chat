// Each brand's pictures need a subject with something going on, never people, hands or empty scenery.
import assert from 'node:assert/strict';
import { IMAGE_SUBJECTS, imagePromptRules } from '../lib/autopost-image.js';
import { BRAND_IDS } from '../lib/brands.js';

for (const id of Object.keys(IMAGE_SUBJECTS)) {
  assert.ok(BRAND_IDS.includes(id), `${id} is a real brand`);
  const r = imagePromptRules(id);
  for (const must of [/family friendly/, /Never an empty room/, /No people/, /Never show hands/, /change nothing about the look/]) assert.match(r, must);
  assert.doesNotMatch(r, /plain background/);
}
assert.notEqual(imagePromptRules('capicapi'), imagePromptRules('swearjar'));
assert.match(imagePromptRules('hexposed'), /plain background/);   // other brands unchanged
console.log('autopost image subject checks passed');
