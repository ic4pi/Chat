// A retired model or an empty reply must hand the job to the next model, never end it.
import assert from 'node:assert/strict';
import { completeSafe, cleanReply } from '../lib/safe-complete.js';

process.env.GROQ_API_KEY ||= 'test-key';
process.env.OPENROUTER_API_KEY ||= 'test-key';
const realFetch = globalThis.fetch;
const seen = [];
const reply = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
globalThis.fetch = async (url, init) => {
  const body = JSON.parse(init.body);
  seen.push(body);
  if (body.model === 'retired') return reply(404, { error: { message: 'The model `retired` does not exist', code: 'model_not_found' } });
  if (body.model === 'blank') return reply(200, { choices: [{ message: { content: '   ' } }] });
  if (body.model === 'thinker') return reply(200, { choices: [{ message: { content: '<think>plan</think>\nThe post.' } }] });
  return reply(200, { choices: [{ message: { content: 'Fallback post.' } }] });
};

try {
  const text = await completeSafe({ system: 's', user: 'u', attempts: [
    { provider: 'groq', model: 'retired' }, { provider: 'groq', model: 'blank' }, { provider: 'openrouter', model: 'ok' },
  ] });
  assert.equal(text, 'Fallback post.', 'a 404 and then an empty reply both fall through to the next model');
  assert.equal(seen.length, 3);

  assert.equal(await completeSafe({ system: 's', user: 'u', attempts: [{ provider: 'groq', model: 'thinker' }] }), 'The post.');

  seen.length = 0;
  await completeSafe({ system: 's', user: 'u', maxTokens: 700, attempts: [{ provider: 'groq', model: 'openai/gpt-oss-120b' }] });
  assert.equal(seen[0].reasoning_effort, 'low');
  assert.ok(seen[0].max_tokens >= 4000, 'thinking models get room to finish the post');

  await assert.rejects(completeSafe({ system: 's', user: 'u', attempts: [{ provider: 'groq', model: 'blank' }] }), /empty reply/);
  assert.equal(cleanReply('</think>Hi'), 'Hi');
} finally {
  globalThis.fetch = realFetch;
}
console.log('safe-complete fallback checks passed');
