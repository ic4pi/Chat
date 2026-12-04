// A project's website is saved per project and read back, against a fake KV server.
import http from 'node:http';
const store = new Map();
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const key = decodeURIComponent(u.pathname.split('/').slice(2).join('/'));
  let body = '';
  req.on('data', (d) => { body += d; });
  req.on('end', () => {
    res.setHeader('content-type', 'application/json');
    if (u.pathname.startsWith('/get/')) return res.end(JSON.stringify({ result: store.has(key) ? store.get(key) : null }));
    if (u.pathname.startsWith('/set/')) { store.set(key, body); return res.end(JSON.stringify({ result: 'OK' })); }
    res.statusCode = 404; res.end('{}');
  });
}).listen(0);
await new Promise((r) => server.once('listening', r));
process.env.KV_REST_API_URL = `http://localhost:${server.address().port}`;
process.env.KV_REST_API_TOKEN = 't';

const assert = (await import('node:assert/strict')).default;
const { getBusiness, saveProfile, getBrandSites, DEFAULT_SITE_URL } = await import('../lib/business-profile.js');

// Semantiq starts with its own site; the comedy projects start with none.
let sites = Object.fromEntries((await getBrandSites()).map((s) => [s.id, s.siteUrl]));
assert.equal(sites.semantiq, DEFAULT_SITE_URL);
assert.equal(sites.swearjar, '');
assert.equal(sites.capicapi, '');

// Each project keeps its own site; saving one never touches another.
await saveProfile(undefined, undefined, 'swearjar', undefined, 'https://swearjar.show');
await saveProfile(undefined, undefined, 'capicapi', undefined, 'https://capicapi.com');
sites = Object.fromEntries((await getBrandSites()).map((s) => [s.id, s.siteUrl]));
assert.equal(sites.swearjar, 'https://swearjar.show');
assert.equal(sites.capicapi, 'https://capicapi.com');
assert.equal(sites.semantiq, DEFAULT_SITE_URL, 'Semantiq is untouched');
assert.equal((await getBusiness('swearjar')).siteUrl, 'https://swearjar.show');
assert.equal((await getBusiness('capicapi')).siteUrl, 'https://capicapi.com');

// Saving other fields keeps the site; an empty string clears it; Semantiq can be changed and cleared too.
await saveProfile('About swear jar', undefined, 'swearjar');
assert.equal((await getBusiness('swearjar')).siteUrl, 'https://swearjar.show', 'editing the profile keeps the site');
await saveProfile(undefined, undefined, 'swearjar', undefined, '');
assert.equal((await getBusiness('swearjar')).siteUrl, '', 'empty clears it');
await saveProfile(undefined, undefined, 'semantiq', undefined, '');
assert.equal((await getBusiness('semantiq')).siteUrl, '', 'a saved empty Semantiq site wins over the default');
await saveProfile(undefined, undefined, 'semantiq', undefined, 'https://thesemantiq.com');
assert.equal((await getBusiness('semantiq')).siteUrl, 'https://thesemantiq.com');
assert.equal((await getBusiness('capicapi')).siteUrl, 'https://capicapi.com', 'the other projects never changed');

console.log('brand site storage checks passed');
server.close();
