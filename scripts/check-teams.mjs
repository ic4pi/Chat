// Shared personas + per-account teams: the catalog, who sees which personas, and that one account's teams
// never reach another. Runs the real store and route on an in-memory fake database.
import assert from 'node:assert/strict';
import { makeFakeDb } from './lib/fake-db.mjs';
import { sanitizeCatalog, DEFAULT_CATALOG, STARTER_TEAMS, catalogPersonaIds, MAX_CATALOG_TEAMS } from '../lib/catalog.js';
import { makeRequestContext, visiblePersonas, BUILTIN_PERSONA_IDS, isAdminSecret } from '../lib/access.js';
import { makeTeams, MAX_TEAMS } from '../lib/teams.js';
import { makeTeamsRoute } from '../lib/teams-route.js';
import { loadConfig, SEEDED_PERSONAS } from '../lib/config.js';

process.env.ADMIN_USERNAME = 'owner';
process.env.ADMIN_PASSWORD = 'adminpw';

// --- the catalog
const ids = (t) => t.personaIds;
assert.ok(STARTER_TEAMS.some((t) => t.id === 'marketing' && ids(t).includes('agency-closer')));
assert.ok(STARTER_TEAMS.some((t) => t.id === 'security' && ids(t).includes('sec-recon')));
assert.ok(![...catalogPersonaIds({ teams: STARTER_TEAMS })].some((id) => /swear|capi/i.test(id)), 'the Swear Jar team is not offered');

// the SEO team: six personas that exist in code, are offered in the catalog, and are visible to a stranger
const seo = STARTER_TEAMS.find((t) => t.id === 'seo');
assert.ok(seo && seo.personaIds.length === 6, 'an SEO team of six is offered');
const seeded = new Map(SEEDED_PERSONAS.map((p) => [p.id, p]));
assert.equal(seeded.size, SEEDED_PERSONAS.length, 'seeded persona ids are unique');
assert.equal(new Set(SEEDED_PERSONAS.map((p) => p.name)).size, SEEDED_PERSONAS.length, 'seeded persona names are unique');
for (const id of seo.personaIds) {
  const p = seeded.get(id);
  assert.ok(p, `${id} exists as a persona`);
  assert.ok(p.name && p.description && p.systemPrompt.length > 400, `${id} has a name, a description and a real prompt`);
  assert.ok(/never promise rankings/i.test(p.systemPrompt), `${id} carries the white-hat rule`);
  assert.ok(!/uncensored|no limits|anything goes/i.test(p.systemPrompt), `${id} is a professional persona`);
}
{
  const cfg = await loadConfig();   // no KV in the tests: the code defaults
  for (const id of seo.personaIds) assert.ok(cfg.personas.some((p) => p.id === id && p.builtin === false), `${id} is in the loaded config`);
  assert.deepEqual(cfg.personas.slice(0, 3).map((p) => p.id), ['nexus', 'plain', 'juno'], 'built-ins stay first');
  const stranger = visiblePersonas(cfg, { isOwner: false, catalogIds: catalogPersonaIds({ teams: STARTER_TEAMS }) }).map((p) => p.id);
  for (const id of seo.personaIds) assert.ok(stranger.includes(id), `${id} is usable once the owner offers the team`);
  const byDefault = visiblePersonas(cfg, { isOwner: false, catalogIds: catalogPersonaIds(DEFAULT_CATALOG) }).map((p) => p.id);
  assert.deepEqual(byDefault, ['nexus', 'plain', 'juno'], 'by default another account sees only the built-ins, none of the owner\'s personas');
}

const messy = sanitizeCatalog({ teams: [
  { name: '  Comedy  room ', description: 'x'.repeat(500), personaIds: ['a', 'a', 'b', 'bad id!', '<script>', 'c'] },
  { name: 'Comedy  room', personaIds: ['a'] },        // same name → its own unique id
  { name: '', personaIds: ['a'] },                      // nameless → dropped
  { id: 'x', name: 'Big', personaIds: Array.from({ length: 40 }, (_, i) => `p${i}`) },
] });
assert.equal(messy.teams.length, 3);
assert.equal(new Set(messy.teams.map((t) => t.id)).size, 3, 'team ids are unique');
assert.deepEqual(messy.teams[0].personaIds, ['a', 'b', 'c'], 'duplicates and junk ids are dropped');
assert.equal(messy.teams[0].description.length, 200);
assert.equal(messy.teams[2].personaIds.length, 12, 'a team seats at most 12');
assert.equal(sanitizeCatalog({ teams: Array.from({ length: 50 }, (_, i) => ({ name: `T${i}`, personaIds: ['a'] })) }).teams.length, MAX_CATALOG_TEAMS);
assert.deepEqual(sanitizeCatalog(null), { teams: [] });

// --- who sees which personas
const config = { personas: ['nexus', 'plain', 'juno', 'agency-closer', 'sec-recon', 'swearjar-writer', 'private-1'].map((id) => ({ id, name: id, description: `about ${id}`, systemPrompt: `prompt of ${id}` })) };
const catalog = { teams: [{ id: 'm', name: 'Marketing', description: '', personaIds: ['agency-closer'] }, { id: 's', name: 'Security', description: '', personaIds: ['sec-recon'] }] };
const lookups = (over = {}) => ({
  isOwnerLogin: async () => false, deviceOwner: async () => null, primaryOwner: async () => 'primary-row',
  catalog: async () => catalog, hubEnabled: true, ...over,
});
const names = (ctx) => visiblePersonas(config, ctx).map((p) => p.id);

let ctx = await makeRequestContext(lookups())({ headers: {} });
assert.deepEqual(names(ctx), [...BUILTIN_PERSONA_IDS, 'agency-closer', 'sec-recon'], 'a stranger gets the built-ins plus the personas in shared teams');
assert.ok(!names(ctx).includes('swearjar-writer') && !names(ctx).includes('private-1'), 'the owner\'s other personas stay private');
assert.equal(visiblePersonas(config, { isOwner: false, catalogIds: new Set() }).some((p) => p.id === 'agency-closer'), false, 'nothing shared → built-ins only');

assert.equal((await makeRequestContext(lookups({ isOwnerLogin: async () => true }))({ headers: {} })).isOwner, true, 'the owner\'s login');
assert.equal(names(await makeRequestContext(lookups({ isOwnerLogin: async () => true }))({ headers: {} })).length, config.personas.length, 'the owner sees everyone');
assert.equal((await makeRequestContext(lookups({ deviceOwner: async () => 'primary-row' }))({ headers: {} })).isOwner, true, 'the original owner\'s own device, even before logging in');
assert.equal((await makeRequestContext(lookups({ deviceOwner: async () => 'someone-elses-row' }))({ headers: {} })).isOwner, false, 'any other device is not the owner');
assert.equal((await makeRequestContext(lookups())({ headers: { 'x-paid-password': 'adminpw' } })).isOwner, true, 'the app\'s own scheduled jobs (admin secret)');
assert.equal((await makeRequestContext(lookups())({ headers: { 'x-paid-password': 'owner:adminpw' } })).isOwner, true);
assert.equal((await makeRequestContext(lookups())({ headers: { 'x-paid-password': 'some-other-password' } })).isOwner, false, 'a shared paid-models password is not owner access');
assert.equal(isAdminSecret(''), false);
assert.equal((await makeRequestContext(lookups({ isOwnerLogin: async () => { throw new Error('db down'); } }))({ headers: {} })).isOwner, false, 'a database error means "not the owner", never "owner"');
assert.equal((await makeRequestContext(lookups({ hubEnabled: false }))({ headers: {} })).isOwner, true, 'no database at all: the old open behaviour');
ctx = await makeRequestContext(lookups({ catalog: async () => { throw new Error('kv down'); } }))({ headers: {} });
assert.deepEqual(names(ctx), BUILTIN_PERSONA_IDS, 'if the catalog cannot be read, built-ins only');

// --- teams: each account has its own
const fake = makeFakeDb();
const teams = makeTeams({ db: fake });
const allowed = ['nexus', 'plain', 'juno', 'agency-closer', 'sec-recon'];

await assert.rejects(() => teams.create('A', { name: '', personaIds: ['nexus'] }, allowed), /name/i);
await assert.rejects(() => teams.create('A', { name: 'x'.repeat(61), personaIds: ['nexus'] }, allowed), /60/);
await assert.rejects(() => teams.create('A', { name: 'Empty', personaIds: [] }, allowed), /at least one/i);
await assert.rejects(() => teams.create('A', { name: 'Big', personaIds: Array.from({ length: 13 }, (_, i) => `p${i}`) }, Array.from({ length: 13 }, (_, i) => `p${i}`)), /12/);
await assert.rejects(() => teams.create('A', { name: 'Sneaky', personaIds: ['nexus', 'private-1'] }, allowed), (e) => e.status === 403, 'cannot seat a persona this account may not use');

const a1 = await teams.create('A', { name: '  My   crew ', personaIds: ['nexus', 'juno', 'nexus'] }, allowed);
assert.equal(a1.name, 'My crew'); assert.deepEqual(a1.personaIds, ['nexus', 'juno']);
const b1 = await teams.create('B', { name: 'B crew', personaIds: ['plain'] }, allowed);

assert.deepEqual((await teams.list('A')).map((t) => t.name), ['My crew']);
assert.deepEqual((await teams.list('B')).map((t) => t.name), ['B crew'], 'one account never sees another account\'s teams');
await assert.rejects(() => teams.update('B', a1.id, { name: 'hijack' }, allowed), (e) => e.status === 404, 'cannot edit another account\'s team');
await assert.rejects(() => teams.remove('B', a1.id), (e) => e.status === 404, 'cannot delete another account\'s team');
assert.equal((await teams.list('A'))[0].name, 'My crew');

const edited = await teams.update('A', a1.id, { name: 'Renamed', personaIds: ['plain', 'agency-closer'] }, allowed);
assert.equal(edited.name, 'Renamed'); assert.deepEqual(edited.personaIds, ['plain', 'agency-closer']);
await teams.remove('A', a1.id);
assert.equal((await teams.list('A')).length, 0);
assert.equal((await teams.list('B')).length, 1, 'deleting A\'s team leaves B\'s alone');

// ready-made teams are copied, never shared
const starter = catalog.teams[0];
const copyA = await teams.addStarter('A', starter, allowed);
assert.equal(copyA.source, 'm'); assert.deepEqual(copyA.personaIds, ['agency-closer']);
assert.equal((await teams.addStarter('A', starter, allowed)).id, copyA.id, 'adding the same ready-made team twice gives the same copy');
await teams.update('A', copyA.id, { name: 'My version', personaIds: ['nexus'] }, allowed);
assert.deepEqual(starter.personaIds, ['agency-closer'], 'editing a copy never changes the ready-made team');
const copyB = await teams.addStarter('B', starter, allowed);
assert.deepEqual(copyB.personaIds, ['agency-closer'], 'another account still gets the original');
assert.notEqual(copyB.id, copyA.id);
await assert.rejects(() => teams.addStarter('A', null, allowed), (e) => e.status === 404);

for (let i = 0; i < MAX_TEAMS; i++) await teams.create('C', { name: `T${i}`, personaIds: ['nexus'] }, allowed).catch(() => {});
await assert.rejects(() => teams.create('C', { name: 'one too many', personaIds: ['nexus'] }, allowed), /up to 30/);

// --- the route: what a stranger can and cannot do
const fake2 = makeFakeDb();
const teams2 = makeTeams({ db: fake2 });
const owners = { 'cookie=A': 'A', 'cookie=B': 'B', 'cookie=OWNER': 'primary-row' };
const rctx = (over) => makeRequestContext(lookups({ deviceOwner: async (req) => owners[req.headers.cookie] || null, ...over }));
const route = (over) => makeTeamsRoute({
  teams: teams2, requestContext: rctx(over), loadConfig: async () => config, getCatalog: async () => catalog,
  peekOwner: async (req) => owners[req.headers.cookie] || null,
  resolveOwner: async (req) => owners[req.headers.cookie] || 'fresh-row',
});
const mkRes = () => { const r = { h: {}, code: 200, body: null }; r.setHeader = (k, v) => { r.h[k] = v; }; r.status = (c) => { r.code = c; return r; }; r.json = (b) => { r.body = b; return r; }; return r; };
const call = async (op, { method = 'POST', body = {}, cookie = '', over } = {}) => { const res = mkRes(); await route(over)({ method, query: { op }, body, headers: cookie ? { cookie } : {} }, res); return res; };

let r = await call('list', { method: 'GET', cookie: 'cookie=A' });
assert.equal(r.code, 200);
assert.deepEqual(r.body.personas.map((p) => p.id), [...BUILTIN_PERSONA_IDS, 'agency-closer', 'sec-recon'], 'the persona list a stranger is offered');
assert.ok(!JSON.stringify(r.body).includes('prompt of'), 'system prompts never leave the server');
assert.deepEqual(r.body.starters.map((s) => s.id), ['m', 's'], 'ready-made teams on offer');
assert.match(r.h['Cache-Control'], /no-store/);

r = await call('add-starter', { cookie: 'cookie=A', body: { id: 'm' } });
assert.equal(r.code, 200); assert.equal(r.body.team.name, 'Marketing');
r = await call('list', { method: 'GET', cookie: 'cookie=A' });
assert.deepEqual(r.body.teams.map((t) => t.name), ['Marketing']);
assert.deepEqual(r.body.starters.map((s) => s.id), ['s'], 'an added ready-made team is no longer offered');
r = await call('list', { method: 'GET', cookie: 'cookie=B' });
assert.deepEqual(r.body.teams, [], 'account B has none of A\'s teams');
assert.equal((await call('list', { method: 'GET' })).body.teams.length, 0, 'a visitor with no identity yet has no teams and nothing is created');

r = await call('create', { cookie: 'cookie=B', body: { name: 'Mine', personaIds: ['juno', 'agency-closer'] } });
assert.equal(r.code, 200);
assert.equal((await call('create', { cookie: 'cookie=B', body: { name: 'Nope', personaIds: ['private-1'] } })).code, 403, 'a stranger cannot seat the owner\'s private persona');
assert.equal((await call('update', { cookie: 'cookie=A', body: { id: r.body.team.id, name: 'hijack' } })).code, 404, 'A cannot edit B\'s team through the API');
assert.equal((await call('delete', { cookie: 'cookie=A', body: { id: r.body.team.id } })).code, 404);
assert.equal((await call('delete', { cookie: 'cookie=B', body: { id: r.body.team.id } })).code, 200);
assert.equal((await call('list', { method: 'PUT' })).code, 405);
assert.equal((await call('nonsense', { cookie: 'cookie=A' })).code, 404);

// the owner is offered everyone, so can build a team of anyone
r = await call('create', { cookie: 'cookie=OWNER', body: { name: 'Swear Jar crew', personaIds: ['swearjar-writer', 'private-1'] } });
assert.equal(r.code, 200, 'the owner may seat any persona');
assert.equal((await call('list', { method: 'GET', cookie: 'cookie=OWNER' })).body.personas.length, config.personas.length);

console.log('teams checks passed');
