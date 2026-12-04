/**
 * Gives the owner's SEO personas real Search Console numbers (queries, clicks, impressions, position) in chat and at
 * the group table, for the site being discussed. One Google key reads every site it was added to as a user, so each
 * project's own site gets its own numbers and the numbers are never mixed between sites.
 *
 * Owner only: the properties belong to the owner, so no other visitor's chat ever receives them. Fetched only when
 * the conversation is about search performance, cached ten minutes, and the block names its property. When the key
 * is missing, cannot read that site, or Google fails, the prompt says so and the persona tells the owner instead
 * of guessing.
 */
import { gscKeyPresent, listProperties, findProperty, getSearchSnapshot } from './tools-search-console.js';

const INTENT = /\b(seo|rank(?:ing)?s?|search console|gsc|quer(?:y|ies)|keywords?|impressions?|clicks?|ctr|positions?|traffic|search (?:performance|analytics|data|terms?)|organic)\b/i;
const OK_TTL = 10 * 60_000;
const FAIL_TTL = 2 * 60_000;
const cache = new Map();   // key -> { at, ttl, value }
export function resetGscContextCache() { cache.clear(); }

export const wantsSearchData = (text) => INTENT.test(String(text || ''));

export function formatSnapshot(s) {
  const rows = (s.queries || []).map((q) => {
    const ctr = q.impressions ? `${((q.clicks / q.impressions) * 100).toFixed(1)}% CTR` : 'no impressions';
    return `- "${q.query}": ${q.clicks} clicks, ${q.impressions} impressions, ${ctr}, avg position ${q.position}`;
  });
  return [
    `LIVE SEARCH CONSOLE DATA — property ${s.site}, ${s.range}, top queries by clicks. Real data from Google for THAT property only:`,
    'cite it, never contradict it, and do not apply it to any other site. If it is not enough to answer, say what is missing.',
    rows.length ? rows.join('\n') : '(Search Console returned no queries for this period.)',
  ].join('\n');
}

const unavailable = (why) => `SEARCH CONSOLE DATA UNAVAILABLE: ${String(why).replace(/\s+/g, ' ').slice(0, 220)} Tell the user plainly you could not read Search Console; do not guess numbers.`;

async function cached(key, now, load) {
  const hit = cache.get(key);
  if (hit && now() - hit.at < hit.ttl) return hit.value;
  let value;
  let ttl = OK_TTL;
  try { value = await load(); } catch (err) { value = { error: String(err.message || err) }; ttl = FAIL_TTL; }
  cache.set(key, { at: now(), ttl, value });
  return value;
}

/**
 * The prompt block for this conversation, or '' (not the owner, or not about search performance). Never throws.
 * `host` is the site being discussed ('' = none named: the single property GSC_SITE_URL names, or the only one the key can read).
 */
export async function searchConsoleContextFor(text, {
  isOwner, host = '', connected = gscKeyPresent, snapshot = getSearchSnapshot, listProps = listProperties, now = Date.now,
  defaultSite = () => (process.env.GSC_SITE_URL || '').trim(),
} = {}) {
  if (!isOwner || !wantsSearchData(text)) return '';
  if (!connected()) {
    return 'SEARCH CONSOLE IS NOT CONNECTED: there is no real query, click or ranking data available. If asked for it, say plainly that it is not connected and that the owner can connect it with GSC_SERVICE_ACCOUNT_JSON; never invent numbers.';
  }

  const props = await cached('props', now, () => listProps());
  let property = null;
  if (host) {
    if (props.error) return unavailable(props.error);
    property = findProperty(host, props);
    if (!property) {
      return `NO SEARCH CONSOLE ACCESS FOR ${host}: the key cannot read that site. It may not be published or verified yet, or the key's email has not been added as a user on that site in Search Console. Say so plainly; never use another site's numbers for it.`;
    }
  } else if (defaultSite()) {
    property = defaultSite();
  } else if (!props.error && props.length === 1) {
    property = props[0].siteUrl;
  } else if (!props.error && props.length > 1) {
    return `SEVERAL SITES ARE CONNECTED TO SEARCH CONSOLE (${props.map((p) => p.siteUrl).join(', ')}) and the user did not say which one. Ask which site they mean; never mix their numbers.`;
  } else {
    return props.error ? unavailable(props.error) : 'SEARCH CONSOLE HAS NO SITES YET: the key is set but has not been added as a user on any site. Say so; never invent numbers.';
  }

  const snap = await cached(`snap:${property}`, now, () => snapshot({ rowLimit: 25, site: property }));
  return snap.error ? unavailable(snap.error) : formatSnapshot(snap);
}
