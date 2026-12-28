// Clicktator and Swear Jar Facebook posts always link to their site; with no picture, the link's preview card takes its place.
import assert from 'node:assert/strict';
import { postLink, withLink } from '../lib/autopost.js';
import { publishToAccount } from '../lib/social.js';

const fb = { platform: 'facebook' };
assert.equal(postLink(fb, { brandId: 'swearjar', siteUrl: '' }), 'https://swearjarproductions.com');
assert.equal(postLink(fb, { brandId: 'semantiq', siteUrl: 'https://obeythe.click' }), 'https://obeythe.click');
assert.equal(postLink(fb, { brandId: 'swearjar', siteUrl: 'other.com' }), 'https://other.com');
assert.equal(postLink(fb, { brandId: 'capicapi', siteUrl: 'https://x.com' }), '');   // not asked for
assert.equal(postLink({ platform: 'instagram' }, { brandId: 'swearjar' }), '');

const L = 'https://obeythe.click';
assert.equal(withLink('Joke.', L), `Joke.\n\n${L}`);
assert.equal(withLink('Free check at obeythe.click.', L), `Free check at ${L}.`);
assert.equal(withLink(`Go to ${L} now`, L), `Go to ${L} now`);
assert.equal(withLink('Email hello@obeytheclick.com', L), `Email hello@obeytheclick.com\n\n${L}`);
assert.equal(withLink('Joke.', ''), 'Joke.');

// what Facebook is actually sent
const sent = [];
globalThis.fetch = async (url, o) => {
  const u = new URL(url);
  if (o?.method === 'POST') sent.push(u);
  return new Response(JSON.stringify(o?.method === 'POST' ? { id: '1' } : { access_token: 'PAGE' }));
};
const acct = { platform: 'facebook', pageId: '9', pageToken: 'T' };
await publishToAccount(acct, { message: 'm', link: L });
assert.match(sent[0].pathname, /\/9\/feed$/); assert.equal(sent[0].searchParams.get('link'), L);
await publishToAccount(acct, { message: 'm', imageUrl: 'https://img' });
assert.match(sent[1].pathname, /\/9\/photos$/); assert.equal(sent[1].searchParams.get('caption'), 'm');
await publishToAccount(acct, { message: 'm' });
assert.equal(sent[2].searchParams.has('link'), false);
console.log('autopost link checks passed');
