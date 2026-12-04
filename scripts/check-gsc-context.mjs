import assert from 'node:assert/strict';
import { searchConsoleContextFor, formatSnapshot, wantsSearchData, resetGscContextCache } from '../lib/gsc-context.js';
import { findProperty } from '../lib/tools-search-console.js';

const props = [
  { siteUrl: 'sc-domain:capicapi.com', permissionLevel: 'siteRestrictedUser' },
  { siteUrl: 'https://swearjar.show/', permissionLevel: 'siteOwner' },
  { siteUrl: 'sc-domain:unverified.com', permissionLevel: 'siteUnverifiedUser' },
];
const snaps = {
  'sc-domain:capicapi.com': { site: 'sc-domain:capicapi.com', range: 'r', queries: [{ query: 'capi capi comedy', clicks: 40, impressions: 800, position: 6.2 }, { query: 'quiet', clicks: 0, impressions: 0, position: 12 }] },
  'https://swearjar.show/': { site: 'https://swearjar.show/', range: 'r', queries: [{ query: 'swear jar austin', clicks: 9, impressions: 90, position: 3 }] },
};
let snapCalls = 0; let listCalls = 0;
const base = {
  isOwner: true, connected: () => true, now: () => 0, defaultSite: () => '',
  snapshot: async ({ site }) => { snapCalls++; return snaps[site]; },
  listProps: async () => { listCalls++; return props; },
};
const run = (text, o = {}) => searchConsoleContextFor(text, { ...base, ...o });

// property matching
assert.equal(findProperty('capicapi.com', props), 'sc-domain:capicapi.com');
assert.equal(findProperty('www.capicapi.com', props), 'sc-domain:capicapi.com', 'www is the same site');
assert.equal(findProperty('shows.capicapi.com', props), 'sc-domain:capicapi.com', 'a domain property covers subdomains');
assert.equal(findProperty('swearjar.show', props), 'https://swearjar.show/');
assert.equal(findProperty('unverified.com', props), null, 'unverified properties are not used');
assert.equal(findProperty('other.com', props), null);
assert.equal(findProperty('', props), null);
assert.equal(findProperty('example.com', [{ siteUrl: 'https://example.com/' }, { siteUrl: 'sc-domain:example.com' }]), 'sc-domain:example.com', 'domain property preferred');

assert.ok(wantsSearchData('Why are impressions up but clicks flat?'));
assert.ok(!wantsSearchData('write a welcome email for new customers'));

// Owner only, and only about search performance
resetGscContextCache();
assert.equal(await run('how are our rankings', { isOwner: false, host: 'capicapi.com' }), '');
assert.equal(await run('draft a launch email', { host: 'capicapi.com' }), '');
assert.equal(snapCalls + listCalls, 0, 'no Google call for a non-owner or an unrelated message');

// Each site gets its own numbers, never another site's
const capi = await run('which queries bring clicks', { host: 'capicapi.com' });
assert.match(capi, /property sc-domain:capicapi\.com/);
assert.match(capi, /"capi capi comedy": 40 clicks, 800 impressions, 5\.0% CTR, avg position 6\.2/);
assert.match(capi, /no impressions/);
assert.ok(!/swear jar austin/.test(capi));
const jar = await run('which queries bring clicks', { host: 'swearjar.show' });
assert.match(jar, /property https:\/\/swearjar\.show\//);
assert.match(jar, /swear jar austin/);
assert.ok(!/capi capi comedy/.test(jar));

// Cached
const before = snapCalls;
await run('seo clicks again', { host: 'capicapi.com' });
assert.equal(snapCalls, before, 'repeat ask reuses the data');
assert.equal(listCalls, 1, 'the site list is fetched once');

// A site the key cannot read
const nope = await run('how is traffic', { host: 'unpublished-site.com' });
assert.match(nope, /NO SEARCH CONSOLE ACCESS FOR unpublished-site\.com/);
assert.match(nope, /never use another site's numbers/);

// No site named
resetGscContextCache();
assert.match(await run('seo clicks'), /SEVERAL SITES ARE CONNECTED/);
assert.match(await run('seo clicks', { defaultSite: () => 'https://swearjar.show/' }), /property https:\/\/swearjar\.show\//);
resetGscContextCache();
assert.match(await run('seo clicks', { listProps: async () => [props[0]] }), /property sc-domain:capicapi\.com/, 'a single connected site is used');
resetGscContextCache();
assert.match(await run('seo clicks', { listProps: async () => [] }), /NO SITES YET/);

// Not connected / failures
resetGscContextCache();
assert.match(await run('rankings', { connected: () => false }), /NOT CONNECTED/);
resetGscContextCache();
const failed = await run('seo clicks', { host: 'capicapi.com', snapshot: async () => { throw new Error('Search Console query failed: HTTP 403'); } });
assert.match(failed, /UNAVAILABLE: Search Console query failed: HTTP 403/);
resetGscContextCache();
assert.match(await run('seo clicks', { host: 'capicapi.com', listProps: async () => { throw new Error('Google token exchange failed: HTTP 400'); } }), /UNAVAILABLE: Google token exchange failed/);

assert.match(formatSnapshot({ site: 's', range: 'r', queries: [] }), /returned no queries/);
console.log('gsc context checks passed');
