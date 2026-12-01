/**
 * Who is asking, and which personas they may use.
 *
 *  - The OWNER sees every persona, brand and posting account. That is: the owner's login (lib/accounts.js), or the
 *    original owner's own device (its cookie points at the oldest owner row, the one the agency files its work
 *    under), or a call carrying the admin secret (how the app's scheduled jobs call /api/group-chat).
 *  - Everyone else sees the built-in personas (NEXUS, the neutral assistant, Juno) plus every persona that is in a
 *    catalog team (lib/catalog.js). Their teams are their own (lib/teams.js).
 *  - With no database configured at all the app keeps its old open behaviour.
 *
 * The server enforces this on every chat call, not only in the list the browser is shown, so a persona id typed
 * by hand does not open the owner's other personas.
 */
import { timingSafeEqual } from 'node:crypto';
import { isOwnerSession } from './accounts.js';
import { peekOwner, db, HUB_ENABLED } from './hub.js';
import { getCatalog, catalogPersonaIds } from './catalog.js';

export const BUILTIN_PERSONA_IDS = ['nexus', 'plain', 'juno'];

function adminSecrets() {
  const pass = String(process.env.ADMIN_PASSWORD || '').trim();
  const user = String(process.env.ADMIN_USERNAME || '').trim();
  if (!pass) return [];
  return user ? [pass, `${user}:${pass}`] : [pass];
}
function safeEq(a, b) {
  const x = Buffer.from(String(a)); const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}
/** True when `submitted` is the admin password (or username:password). */
export function isAdminSecret(submitted) {
  const raw = String(submitted || '').trim();
  return !!raw && adminSecrets().some((s) => safeEq(raw, s));
}

let primary = { id: null, at: 0 };
/** The oldest owner row: the original owner's device identity (the agency's own work is filed under it too). */
export async function primaryOwnerId() {
  if (primary.id && Date.now() - primary.at < 60_000) return primary.id;
  const { data } = await db.from('owners').select('id').order('created_at', { ascending: true }).limit(1).maybeSingle();
  primary = { id: data?.id || null, at: Date.now() };
  return primary.id;
}

/** Builds requestContext around its lookups (the tests pass fakes). */
export function makeRequestContext({ isOwnerLogin, deviceOwner, primaryOwner, catalog, hubEnabled = true }) {
  return async function requestContext(req) {
    let isOwner = isAdminSecret(req.headers?.['x-paid-password']);
    if (!isOwner) {
      if (!hubEnabled) isOwner = true;   // no database: nothing to separate
      else {
        try {
          isOwner = await isOwnerLogin(req);
          if (!isOwner) {
            const mine = await deviceOwner(req);
            if (mine) isOwner = mine === await primaryOwner();
          }
        } catch { isOwner = false; }
      }
    }
    let catalogIds = new Set();
    try { catalogIds = catalogPersonaIds(await catalog()); } catch { /* built-ins only */ }
    return { isOwner, catalogIds };
  };
}

export const requestContext = makeRequestContext({
  isOwnerLogin: isOwnerSession,
  deviceOwner: peekOwner,
  primaryOwner: primaryOwnerId,
  catalog: getCatalog,
  hubEnabled: HUB_ENABLED,
});

/** The personas this caller may use. */
export function visiblePersonas(config, ctx) {
  const all = config?.personas || [];
  if (ctx?.isOwner) return all;
  const ok = new Set([...BUILTIN_PERSONA_IDS, ...(ctx?.catalogIds || [])]);
  return all.filter((p) => ok.has(p.id));
}
