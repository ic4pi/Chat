// An expired per-account token must not block a working shared token; image style defaults are per brand.
import assert from 'node:assert/strict';
import { publishWithTokenFallback } from '../lib/autopost.js';

const expired = 'Error validating access token: Session has expired on Thursday, 10-Dec-26 15:00:00 PST.';
const calls = [];
const publish = async (acct) => { calls.push(acct.pageToken); if (acct.pageToken === 'OLD') throw new Error(expired); return { id: 'p1' }; };

// expired own token + different shared token -> retried with the shared one
let r = await publishWithTokenFallback({ id: 'x', platform: 'facebook', pageToken: 'OLD' }, {}, { metaSharedToken: 'NEW' }, publish);
assert.equal(r.id, 'p1'); assert.deepEqual(calls, ['OLD', 'NEW']);

// no shared token -> original error surfaces
await assert.rejects(publishWithTokenFallback({ id: 'x', platform: 'facebook', pageToken: 'OLD' }, {}, {}, publish), /Session has expired/);

// other errors are never retried
calls.length = 0;
await assert.rejects(publishWithTokenFallback({ id: 'x', platform: 'facebook', pageToken: 'A' }, {}, { metaSharedToken: 'NEW' }, async () => { calls.push(1); throw new Error('Rate limited'); }), /Rate limited/);
assert.equal(calls.length, 1);

// One login covers every Page: own + shared tokens dead -> use the login saved on another account
const capi = { id: 'c', label: 'Capi', platform: 'facebook', pageId: '1', pageToken: 'OLD' };
const find = async (pageId, token) => (pageId === '1' && token === 'LOGIN' ? 'PAGE1' : null);
const others = [capi, { id: 's', label: 'SJ', platform: 'facebook', pageToken: 'SJ-ONLY' }, { id: 'k', label: 'Click', platform: 'facebook', pageToken: 'LOGIN' }];
for (const metaSharedToken of ['', 'OLD']) {
  calls.length = 0;
  r = await publishWithTokenFallback(capi, {}, { metaSharedToken, socialAccounts: others }, publish, find);
  assert.equal(r.id, 'p1'); assert.deepEqual(calls, ['OLD', 'PAGE1']);
}
// shared token exists but is dead too -> still finds the working login
const publish2 = async (a) => { calls.push(a.pageToken); if (['OLD', 'DEAD'].includes(a.pageToken)) throw new Error(expired); return { id: 'p2' }; };
calls.length = 0;
r = await publishWithTokenFallback(capi, {}, { metaSharedToken: 'DEAD', socialAccounts: others }, publish2, find);
assert.deepEqual(calls, ['OLD', 'DEAD', 'PAGE1']);
// a token for a different Page is never used to post, and the error says what was tried without showing tokens
calls.length = 0;
await assert.rejects(publishWithTokenFallback(capi, {}, { socialAccounts: others.slice(0, 2) }, publish, find),
  (e) => /Session has expired/.test(e.message) && /none saved/.test(e.message) && /SJ/.test(e.message) && !/SJ-ONLY|OLD/.test(e.message));
assert.deepEqual(calls, ['OLD']);

console.log('autopost token checks passed');
