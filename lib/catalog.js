/**
 * The shared catalog: the ready-made teams the owner offers to every account.
 *
 * A catalog team is a named list of persona ids. Every persona that appears in any catalog team can be used by
 * every account (its prompt stays on the server); personas that are in no catalog team stay the owner's alone.
 * An account never edits a catalog team: it adds a COPY to its own teams (lib/teams.js) and edits that.
 *
 * Stored in KV like the rest of the owner's configuration. A saved catalog (even an empty one) always wins over
 * the starting one below.
 */
import { kvGet, kvSet, KV_ENABLED } from './kv.js';
import { TEAM_IDS } from './business-profile.js';

const KEY = 'uncensored-chat:catalog:v1';
export const MAX_CATALOG_TEAMS = 20;
export const MAX_TEAM_MEMBERS = 12;   // the group table seats at most 12 (api/group-chat.js)

export const SECURITY_TEAM_IDS = ['sec-recon', 'sec-webapp', 'sec-network', 'sec-malware', 'sec-defender'];
export const SEO_TEAM_IDS = ['seo-strategist', 'seo-technical', 'seo-content', 'seo-local', 'seo-links', 'seo-analyst'];

/**
 * Ready-made teams the owner COULD offer. Nothing is offered by default: the personas are the owner's own, so
 * every account sees only the built-ins until the owner puts a team in the catalog (Team page → catalog).
 */
export const STARTER_TEAMS = [
  { id: 'marketing', name: 'Marketing team', description: 'Strategy, copy, social, growth, closing and outreach for a business.', personaIds: TEAM_IDS },
  { id: 'security', name: 'Security team', description: 'Recon, web apps, network, malware and the defender who argues back.', personaIds: SECURITY_TEAM_IDS },
  { id: 'seo', name: 'SEO team', description: 'Strategy, technical SEO, content, local, links and analytics, all white-hat.', personaIds: SEO_TEAM_IDS },
];
export const DEFAULT_CATALOG = { teams: [] };

const ID_RE = /^[\w.-]{1,64}$/;
const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);

/** Whatever was saved or submitted, cleaned to the exact shape the rest of the app relies on. */
export function sanitizeCatalog(input) {
  const teams = [];
  const seen = new Set();
  for (const t of Array.isArray(input?.teams) ? input.teams : []) {
    if (teams.length >= MAX_CATALOG_TEAMS) break;
    const name = String(t?.name || '').trim().slice(0, 60);
    if (!name) continue;
    let id = slug(t.id) || slug(name) || `team-${teams.length + 1}`;
    while (seen.has(id)) id = `${id}-2`.slice(0, 40);
    seen.add(id);
    const personaIds = [...new Set((Array.isArray(t.personaIds) ? t.personaIds : []).map(String).filter((p) => ID_RE.test(p)))].slice(0, MAX_TEAM_MEMBERS);
    teams.push({ id, name, description: String(t.description || '').trim().slice(0, 200), personaIds });
  }
  return { teams };
}

let cache = { at: 0, value: null };
const TTL_MS = 30_000;

export async function getCatalog() {
  if (cache.value && Date.now() - cache.at < TTL_MS) return cache.value;
  let value = DEFAULT_CATALOG;
  if (KV_ENABLED) {
    try {
      const raw = await kvGet(KEY);
      const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if (parsed && Array.isArray(parsed.teams)) value = sanitizeCatalog(parsed);
    } catch { /* an unreadable value means the starting catalog */ }
  }
  cache = { at: Date.now(), value };
  return value;
}

export async function saveCatalog(input) {
  if (!KV_ENABLED) throw new Error('KV is not configured');
  const clean = sanitizeCatalog(input);
  await kvSet(KEY, clean);
  cache = { at: Date.now(), value: clean };
  return clean;
}

/** Every persona id that appears in any catalog team. */
export const catalogPersonaIds = (catalog) => new Set((catalog?.teams || []).flatMap((t) => t.personaIds));

export function resetCatalogCache() { cache = { at: 0, value: null }; }
