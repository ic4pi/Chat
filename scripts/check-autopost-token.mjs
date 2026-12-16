// An expired per-account token must not block a working shared token; image style defaults are per brand.
import assert from 'node:assert/strict';
import { publishWithTokenFallback } from '../lib/autopost.js';
import { brandImageStyle } from '../lib/brands.js';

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

// only Swear Jar gets the character-driven style; every other brand keeps the default
assert.equal(brandImageStyle('capicapi'), '');
assert.match(brandImageStyle('swearjar'), /cartoon/i);
assert.equal(brandImageStyle('semantiq'), '');
console.log('autopost token + image style checks passed');
