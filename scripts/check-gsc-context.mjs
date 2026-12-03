import assert from 'node:assert/strict';
import { searchConsoleContextFor, formatSnapshot, wantsSearchData, resetGscContextCache } from '../lib/gsc-context.js';

const snap = { site: 'sc-domain:example.com', range: '2026-11-01 → 2026-11-28', queries: [
  { query: 'plumber austin', clicks: 40, impressions: 800, position: 6.2 },
  { query: 'water heater repair', clicks: 0, impressions: 0, position: 12 },
] };
let calls = 0;
const snapshot = async () => { calls++; return snap; };
const on = () => true;
const t = 0;
const run = (text, o = {}) => searchConsoleContextFor(text, { isOwner: true, connected: on, snapshot, now: () => t, ...o });

assert.ok(wantsSearchData('Why are impressions up but clicks flat?'));
assert.ok(wantsSearchData('how is our SEO doing'));
assert.ok(!wantsSearchData('write a welcome email for new customers'));

// Never for anyone but the owner, and never fetched for them.
resetGscContextCache();
assert.equal(await run('how are our rankings', { isOwner: false }), '');
assert.equal(calls, 0, 'a non-owner never causes a Search Console call');

// Only when the conversation is about search performance.
assert.equal(await run('draft a launch email'), '');
assert.equal(calls, 0, 'no call for an unrelated message');

// Real data, formatted, with the property named.
const block = await run('which queries get impressions but no clicks?');
assert.match(block, /LIVE SEARCH CONSOLE DATA — property sc-domain:example\.com/);
assert.match(block, /"plumber austin": 40 clicks, 800 impressions, 5\.0% CTR, avg position 6\.2/);
assert.match(block, /"water heater repair": 0 clicks, 0 impressions, no impressions/);
assert.match(block, /THAT property only/);

// Cached for ten minutes, then refreshed.
await run('seo rankings again');
assert.equal(calls, 1, 'second ask within ten minutes reuses the data');
resetGscContextCache();
await searchConsoleContextFor('seo', { isOwner: true, connected: on, snapshot, now: () => 11 * 60_000 });
assert.equal(calls, 2);

// Not connected: the owner is told so, and nothing is fetched.
resetGscContextCache();
const before = calls;
const notConnected = await run('how are our rankings', { connected: () => false });
assert.match(notConnected, /NOT CONNECTED/);
assert.match(notConnected, /never invent numbers/);
assert.equal(calls, before);

// A failing API is reported, not hidden, and does not throw.
resetGscContextCache();
const failed = await run('seo clicks', { snapshot: async () => { throw new Error('Search Console query failed: HTTP 403'); } });
assert.match(failed, /UNAVAILABLE: Search Console query failed: HTTP 403/);
assert.match(failed, /do not guess numbers/);

assert.match(formatSnapshot({ site: 's', range: 'r', queries: [] }), /returned no queries/);
console.log('gsc context checks passed');
