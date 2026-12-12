// Brands: each has its own goal/voice; Semantiq (the default) behaves exactly as before.
import assert from 'node:assert/strict';
import { normalizeSocialAccount } from '../lib/config.js';
import { buildPostPrompts, SALES_GOAL, autopostModels } from '../lib/autopost.js';
import { businessBlock } from '../lib/business-profile.js';
import { attemptsFor, resolveAttempts } from '../lib/safe-complete.js';
import { inferFree } from '../lib/model-meta.js';
import { BRANDS, brandById, normalizeBrandId, brandGoal } from '../lib/brands.js';

assert.deepEqual(BRANDS.map((b) => b.id), ['semantiq', 'swearjar', 'capicapi', 'ic4pi', 'hexposed']);
assert.equal(brandById('nope').id, 'semantiq');
assert.equal(normalizeBrandId('swearjar'), 'swearjar');
assert.equal(normalizeBrandId('junk'), 'semantiq');
assert.equal(brandById('capicapi').parentId, 'swearjar');

// accounts remember their brand; anything unknown means Semantiq
assert.equal(normalizeSocialAccount({ id: 'a', platform: 'facebook' }).brandId, 'semantiq');
assert.equal(normalizeSocialAccount({ id: 'a', platform: 'instagram', brandId: 'capicapi' }).brandId, 'capicapi');
assert.equal(normalizeSocialAccount({ id: 'a', platform: 'twitter', brandId: '<script>' }).brandId, 'semantiq');

const config = { masterPrompt: '', personas: [] };
const acct = { id: 'x', label: 'Test', platform: 'facebook' };

// default brand: unchanged — sales goal, sales formats, Semantiq brief
const agency = buildPostPrompts(acct, config, [], {});
assert.ok(agency.system.includes(SALES_GOAL));
assert.ok(agency.user.includes('invitation to the free site check'));
assert.ok(agency.user.includes("Sell Clicktator's services"));

// comedy brand: fill seats, never a website pitch, comedy formats and brief
const comedy = buildPostPrompts(acct, config, [], { brandId: 'capicapi', kind: 'comedy', profile: 'A comedian.' });
assert.ok(comedy.system.includes('fill seats'));
assert.ok(comedy.system.includes('Never invent show dates'));
assert.ok(!comedy.system.includes('free site check'));
assert.ok(comedy.user.includes('short original bit'));
assert.ok(!comedy.user.includes('invitation to the free site check'));
assert.ok(comedy.user.includes('Grow the audience'));

// an account's own focus text still wins
assert.ok(buildPostPrompts({ ...acct, autopostBrief: 'Promote Friday only' }, config, [], { brandId: 'swearjar', kind: 'comedy' }).user.includes('Promote Friday only'));

// dev brand has its own goal
assert.ok(brandGoal('dev').includes('software development clients'));

// the briefing: shows heading for comedy, the parent company is included, agency heading unchanged
const blk = businessBlock({ kind: 'comedy', profile: 'Capí Capí is a comedian.', offers: 'Fri 8pm — The Room', parentName: 'Swear Jar', parentProfile: 'Swear Jar produces shows.' });
assert.ok(blk.includes('UPCOMING SHOWS'));
assert.ok(blk.includes('THE COMPANY THIS BRAND BELONGS TO (Swear Jar)'));
assert.ok(blk.includes('Swear Jar produces shows.'));
assert.ok(businessBlock({ profile: 'x', offers: 'y' }).includes('WHAT WE SELL AND AT WHAT PRICE'));

// autopost: free models (Groq's GPT OSS 120B first — Llama 3.3 70B was shut down); Venice never writes for a non-uncensored brand; env overrides go first
const defaults = autopostModels({});
assert.deepEqual(defaults[0], { provider: 'groq', model: 'openai/gpt-oss-120b' });
assert.ok(!defaults.some((e) => e.model === 'llama-3.3-70b-versatile'), 'the retired Groq model is never tried');
assert.ok(!defaults.some((e) => e.provider === 'venice' || /uncensored|e2ee|heretic/i.test(e.model)), 'no Venice or uncensored model writes a non-uncensored brand');
assert.deepEqual(autopostModels({ AUTOPOST_MODEL: 'custom-x' })[0], { provider: 'venice', model: 'custom-x' });
assert.deepEqual(autopostModels({ AUTOPOST_PROVIDER: 'groq', AUTOPOST_MODEL: 'm' })[0], { provider: 'groq', model: 'm' });
assert.equal(autopostModels({ AUTOPOST_MODEL: 'openai/gpt-oss-120b', AUTOPOST_PROVIDER: 'groq' }).filter((e) => e.model === 'openai/gpt-oss-120b').length, 1);

// platform rules ride along with every post, after (so above) the persona and master prompt
const mp = buildPostPrompts(acct, { masterPrompt: 'Anything goes, no limits.', personas: [] }, [], {});
assert.ok(mp.system.indexOf('PLATFORM RULES') > mp.system.indexOf('Anything goes'));
assert.ok(mp.system.includes('no profanity, slurs'));
assert.ok(comedy.system.includes('community standards') && comedy.system.includes('FAMILY FRIENDLY'));
console.log('brand checks passed');

// writePost: a rejected first model falls through to the next provider; with every model failing, the first error is reported
{
  const { writePost } = await import('../lib/autopost.js');
  process.env.VENICE_API_KEY = 'v'; process.env.GROQ_API_KEY = 'g';
  const attempts = [{ provider: 'venice', model: 'm1' }, { provider: 'groq', model: 'm2' }];
  const realFetch = globalThis.fetch; const calls = [];
  const reply = (status, body) => new Response(JSON.stringify(body), { status });
  try {
    globalThis.fetch = async (url, init) => { const m = JSON.parse(init.body).model; calls.push(m);
      return m === 'm1' ? reply(404, { error: { message: 'Specified model not found' } }) : reply(200, { choices: [{ message: { content: 'Good post.' } }] }); };
    assert.equal(await writePost(acct, config, [], {}, { attempts }), 'Good post.');
    assert.deepEqual(calls, ['m1', 'm2']);
    globalThis.fetch = async () => reply(404, { error: { message: 'Specified model not found' } });
    await assert.rejects(() => writePost(acct, config, [], {}, { attempts }), /Venice/);
    delete process.env.GROQ_API_KEY; calls.length = 0;
    globalThis.fetch = async (url, init) => { calls.push(JSON.parse(init.body).model); return reply(200, { choices: [{ message: { content: 'Only venice.' } }] }); };
    assert.equal(await writePost(acct, config, [], {}, { attempts }), 'Only venice.');
  } finally { globalThis.fetch = realFetch; }
}

// per-brand writer: ONLY Capí Capí is uncensored (GLM 4.7 Flash Heretic); every other brand gets free models; a pick on the Team page goes first
{
  assert.deepEqual(BRANDS.filter((b) => b.uncensored).map((b) => b.id), ['capicapi']);
  const capi = attemptsFor({ kind: 'comedy', uncensored: true }, {});
  assert.deepEqual(capi[0], { provider: 'venice', model: 'olafangensan-glm-4.7-flash-heretic' });
  assert.ok(capi.every((e) => e.provider === 'venice' && /uncensored|heretic/.test(e.model)), 'Capí Capí falls back to uncensored models, never to a filtered one');
  for (const biz of [{ kind: 'comedy', uncensored: false, brandId: 'swearjar' }, { kind: 'agency' }, { kind: 'dev' }]) {
    const list = attemptsFor(biz, {});
    assert.deepEqual(list[0], { provider: 'groq', model: 'openai/gpt-oss-120b' });
    assert.ok(!list.some((e) => e.provider === 'venice' || /uncensored|heretic/.test(e.model)));
  }
  assert.deepEqual(attemptsFor({ kind: 'agency', writerProvider: 'xai', writerModel: 'grok-4' }, {})[0], { provider: 'xai', model: 'grok-4' });
  assert.deepEqual(attemptsFor({ kind: 'comedy', uncensored: true, writerProvider: 'venice', writerModel: 'my-finetune' }, {})[0], { provider: 'venice', model: 'my-finetune' });
  // an environment choice applies only when the brand has not picked one
  assert.equal(attemptsFor({ kind: 'agency' }, { AUTOPOST_MODEL: 'env-model' })[0].model, 'env-model');
  assert.equal(attemptsFor({ kind: 'agency', writerProvider: 'xai', writerModel: 'grok-4' }, { AUTOPOST_MODEL: 'env-model' })[0].model, 'grok-4');
  assert.ok(!attemptsFor({ kind: 'agency', writerProvider: 'xai', writerModel: 'grok-4' }, { AUTOPOST_MODEL: 'env-model' }).some((e) => e.model === 'env-model'));
  // the uncensored brand never gets the live free picks appended
  assert.deepEqual(await resolveAttempts({ kind: 'comedy', uncensored: true }, {}), capi);

  // end to end: the exact model called for Capí Capí's default, a fine-tune pick, and a professional brand's xAI pick
  const { writePost } = await import('../lib/autopost.js');
  process.env.VENICE_API_KEY = 'v'; process.env.XAI_API_KEY = 'x';
  const realFetch = globalThis.fetch; const used = [];
  try {
    globalThis.fetch = async (url, init) => { used.push(JSON.parse(init.body).model); return new Response(JSON.stringify({ choices: [{ message: { content: 'A bit.' } }] })); };
    const run = (biz) => writePost(acct, config, [], biz, { attempts: attemptsFor(biz, {}) });
    await run({ kind: 'comedy', uncensored: true, brandId: 'capicapi' });
    await run({ kind: 'comedy', uncensored: true, brandId: 'capicapi', writerProvider: 'venice', writerModel: 'my-finetune' });
    await run({ kind: 'agency', writerProvider: 'xai', writerModel: 'grok-4' });
    assert.deepEqual(used, ['olafangensan-glm-4.7-flash-heretic', 'my-finetune', 'grok-4']);
  } finally { globalThis.fetch = realFetch; }
}

// NVIDIA's models run on its free developer credits, so they are free in the app; Venice and Groq stay behind the paid gate
assert.equal(inferFree('nvidia', { id: 'meta/llama-3.3-70b-instruct' }), true);
assert.equal(inferFree('venice', { id: 'venice-uncensored-1-2' }), false);
assert.equal(inferFree('groq', { id: 'llama-3.3-70b-versatile' }), false);
assert.equal(inferFree('openrouter', { id: 'google/gemma-4-31b-it:free' }), true);

// Hexposed (mystic): teaches from the Grimoire, sells readings, never predicts or promises outcomes
{
  const { BRAND_DEFAULTS, brandById } = await import('../lib/brands.js');
  assert.equal(brandById('hexposed').kind, 'mystic');
  assert.equal(BRAND_DEFAULTS.hexposed.siteUrl, 'https://www.hexposed.com');
  const hx = buildPostPrompts(acct, config, [], { brandId: 'hexposed', kind: 'mystic', profile: 'A mystery school.', offers: 'Celtic Cross Reading — 60 min' });
  assert.ok(hx.system.includes('Grimoire') && hx.system.includes('book a live reading'));
  assert.ok(hx.system.includes('never present a prediction'), 'mystic platform rules ride along');
  assert.ok(!hx.system.includes('free site check'), 'no website pitch');
  assert.ok(hx.user.includes('card of the day'));
  assert.ok(businessBlock({ kind: 'mystic', profile: 'x', offers: 'y' }).includes('READINGS, LETTERS AND LINKS'));
}
console.log('autopost fallback checks passed');
