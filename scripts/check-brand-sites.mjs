import assert from 'node:assert/strict';
import { brandMentioned, siteTargetFor, hostOf } from '../lib/brand-sites.js';
import { seoGroundingFor } from '../lib/seo-grounding.js';

const brands = [
  { id: 'semantiq', name: 'Semantiq', siteUrl: 'https://thesemantiq.com' },
  { id: 'swearjar', name: 'Swear Jar', siteUrl: 'https://swearjar.show' },
  { id: 'capicapi', name: 'Capí Capí', siteUrl: '' },
  { id: 'ic4pi', name: 'Ic4pI', siteUrl: 'https://ic4pi.dev' },
];

// names, with or without accents / spacing / case
assert.equal(brandMentioned('how is Capí Capí doing in search?', brands)?.id, 'capicapi');
assert.equal(brandMentioned('capi capi seo', brands)?.id, 'capicapi');
assert.equal(brandMentioned('CAPICAPI', brands)?.id, 'capicapi');
assert.equal(brandMentioned('audit swear jar', brands)?.id, 'swearjar');
assert.equal(brandMentioned('audit swearjar', brands)?.id, 'swearjar');
assert.equal(brandMentioned('Semantiq rankings', brands)?.id, 'semantiq');
assert.equal(brandMentioned('what should we post today?', brands), null);
assert.equal(brandMentioned('swear jar and capi capi', brands)?.id, 'swearjar', 'earliest mention wins');
assert.equal(brandMentioned('the jar of swear words', brands), null, 'a loose match is not a mention');

// an address in the message always wins
assert.deepEqual(siteTargetFor('audit https://client.com for swear jar', brands), { url: 'https://client.com', explicit: true });
assert.deepEqual(siteTargetFor('audit client.com', brands), { url: 'client.com', explicit: true });
// a project name resolves to its saved site; no saved site comes back empty so the persona can say so
assert.deepEqual(siteTargetFor('seo for swear jar', brands), { url: 'https://swearjar.show', name: 'Swear Jar', explicit: false });
assert.deepEqual(siteTargetFor('seo for capi capi', brands), { url: '', name: 'Capí Capí', explicit: false });
assert.equal(siteTargetFor('seo for my bakery', brands), null);
assert.equal(hostOf('https://www.Swearjar.show/x'), 'www.swearjar.show');
assert.equal(hostOf('capicapi.com'), 'capicapi.com');

// grounding: what the persona is actually handed
const calls = { audit: [], gsc: [] };
const audit = async (t) => { calls.audit.push(t); return 'AUDIT'; };
const gsc = async (t, o) => { calls.gsc.push(o); return o.isOwner ? 'GSC' : ''; };
const run = (text, o = {}) => seoGroundingFor(text, { req: {}, isOwner: true, getSites: async () => brands, audit, gsc, ...o });

let out = await run('how is swear jar doing in search?');
assert.equal(out, 'AUDIT\n\nGSC');
assert.match(calls.audit.at(-1), /https:\/\/swearjar\.show/, 'the saved site is what gets audited');
assert.equal(calls.gsc.at(-1).host, 'swearjar.show', 'Search Console is matched to that site');

out = await run('seo for capi capi');
assert.match(out, /NO WEBSITE SAVED FOR Capí Capí/);
assert.match(out, /Team page/);
assert.ok(!/https:\/\//.test(calls.audit.at(-1)), 'nothing is audited when no site is saved');

out = await run('check client.com rankings');
assert.equal(calls.gsc.at(-1).host, 'client.com', 'a pasted address is matched to its own property');
assert.ok(!/NO WEBSITE/.test(out));

// a visitor naming a project gets nothing special: the shortcut and Search Console are the owner's alone
out = await run('how is swear jar doing in search?', { isOwner: false });
assert.ok(!/swearjar\.show/.test(calls.audit.at(-1)));
assert.ok(!/NO WEBSITE SAVED/.test(out));
assert.equal(calls.gsc.at(-1).isOwner, false);

// storage failure never breaks the chat
out = await run('seo for swear jar', { getSites: async () => { throw new Error('kv down'); } });
assert.equal(out, 'AUDIT\n\nGSC');

console.log('brand site checks passed');
