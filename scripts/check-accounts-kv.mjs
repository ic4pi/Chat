// Accounts when the Supabase "accounts" table does not exist yet: sign-up, login and the owner check work from KV.
// Supabase and Upstash are both faked at the network edge, so the real modules run unchanged.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

process.env.KV_REST_API_URL = 'https://kv.test';
process.env.KV_REST_API_TOKEN = 'kv-token';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'eyJhbGciOiJIUzI1NiJ9.eyJyZWYiOiJwcGJrdG9ydnhtY3Vic3l1Zm5odyJ9.sig';
process.env.OWNER_EMAIL = 'capi@sfsp.us';

const sha = (s) => createHash('sha256').update(s).digest('hex');
const kv = new Map();
const owners = [{ id: 'owner-1', token_hash: sha('secret-1') }, { id: 'owner-2', token_hash: sha('secret-2') }];
const devices = [];

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(typeof input === 'string' ? input : input.url);
  if (url.host === 'kv.test') {
    const [, op, key] = url.pathname.split('/').map(decodeURIComponent);
    if (op === 'get') return json({ result: kv.has(key) ? kv.get(key) : null });
    if (op === 'set') { kv.set(key, String(init.body)); return json({ result: 'OK' }); }
    if (op === 'incr') { kv.set(key, String(Number(kv.get(key) || 0) + 1)); return json({ result: Number(kv.get(key)) }); }
    return json({ result: 1 });
  }
  const table = url.pathname.split('/').pop();
  const accept = String(new Headers(init.headers).get('accept') || '');
  const rows = (list, col) => {
    const f = url.searchParams.get(col) || '';
    const v = f.replace(/^eq\./, '');
    return list.filter((r) => r[col] === v);
  };
  if (table === 'accounts') return json({ code: 'PGRST205', message: "Could not find the table 'public.accounts' in the schema cache" }, 404);
  const pick = (list) => {
    if (!accept.includes('object')) return json(list);
    return list.length === 1 ? json(list[0]) : json({ code: 'PGRST116', message: 'no rows', details: '' }, 406);
  };
  if (table === 'owners') return pick(rows(owners, 'token_hash'));
  if (table === 'owner_devices') {
    if ((init.method || 'GET') === 'POST') { devices.push(JSON.parse(init.body)); return new Response(null, { status: 201 }); }
    return pick(rows(devices, 'token_hash'));
  }
  return json([]);
};

const { handleRegister, handleLogin, sessionAccount, isOwnerSession } = await import('../lib/accounts.js');

const req = (secret, body = {}) => ({ headers: { cookie: secret ? `chat_owner=${secret}` : '', 'x-forwarded-for': '9.9.9.9' }, body, query: {}, socket: {} });
const res = () => {
  const r = { code: 200, body: null, headers: {} };
  r.status = (c) => { r.code = c; return r; };
  r.json = (b) => { r.body = b; return r; };
  r.setHeader = (k, v) => { r.headers[k] = v; };
  r.getHeader = (k) => r.headers[k];
  return r;
};

// no account yet: logged out, not the owner
assert.equal(await sessionAccount(req('secret-1')), null);
assert.equal(await isOwnerSession(req('secret-1')), false);

// register: works although the table is missing, and the owner email is recognised
let r = res();
await handleRegister(req('secret-1', { email: 'Capi@SFSP.us', password: 'longenough1' }), r, 'owner-1');
assert.equal(r.code, 200, JSON.stringify(r.body));
assert.deepEqual([r.body.ok, r.body.email, r.body.isOwner], [true, 'capi@sfsp.us', true]);
assert.equal((await sessionAccount(req('secret-1'))).email, 'capi@sfsp.us');
assert.equal(await isOwnerSession(req('secret-1')), true);
assert.equal(await isOwnerSession(req('secret-2')), false, 'another browser is not the owner');

// the same email cannot register twice
r = res();
await handleRegister(req('secret-2', { email: 'capi@sfsp.us', password: 'another-pass1' }), r, 'owner-2');
assert.equal(r.code, 409);
// short passwords are refused
r = res();
await handleRegister(req('secret-2', { email: 'x@y.co', password: 'short' }), r, 'owner-2');
assert.equal(r.code, 400);

// login from another browser links it to the account's owner
r = res();
await handleLogin(req(null, { email: 'capi@sfsp.us', password: 'wrong-password' }), r);
assert.equal(r.code, 401);
r = res();
await handleLogin(req(null, { email: 'nobody@sfsp.us', password: 'longenough1' }), r);
assert.equal(r.code, 401);
r = res();
await handleLogin(req(null, { email: 'CAPI@sfsp.us', password: 'longenough1' }), r);
assert.equal(r.code, 200, JSON.stringify(r.body));
assert.equal(devices.length, 1);
assert.equal(devices[0].owner_id, 'owner-1');
const cookie = String(r.headers['Set-Cookie']).match(/chat_owner=([^;]+)/)[1];
assert.equal(sha(cookie), devices[0].token_hash);
assert.equal((await sessionAccount(req(cookie))).email, 'capi@sfsp.us', 'the new browser is signed in');
assert.equal(await isOwnerSession(req(cookie)), true);

console.log('accounts-in-KV checks passed');
