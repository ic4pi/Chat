/**
 * Gives the owner's SEO personas real Search Console numbers (queries, clicks, impressions, position) in chat
 * and at the group table, the same data standing-task jobs already use (lib/tools-search-console.js).
 *
 * Owner only: the property belongs to the owner, so no other visitor's chat ever receives it. It is fetched only
 * when the conversation is about search performance, cached ten minutes, and the block says which property it is
 * for so a persona never applies it to some other site. When Search Console is not set up, or the call fails,
 * the prompt says so (for the owner) and the persona tells them instead of guessing.
 */
import { gscConnected, getSearchSnapshot } from './tools-search-console.js';

const INTENT = /\b(seo|rank(?:ing)?s?|search console|gsc|quer(?:y|ies)|keywords?|impressions?|clicks?|ctr|positions?|traffic|search (?:performance|analytics|data|terms?)|organic)\b/i;
const OK_TTL = 10 * 60_000;
const FAIL_TTL = 2 * 60_000;
let cache = null;   // { at, ttl, block }
export function resetGscContextCache() { cache = null; }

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

/** The prompt block for this conversation, or '' (not the owner, not connected, or not about search performance). Never throws. */
export async function searchConsoleContextFor(text, { isOwner, connected = gscConnected, snapshot = getSearchSnapshot, now = Date.now } = {}) {
  if (!isOwner || !wantsSearchData(text)) return '';
  if (!connected()) {
    return 'SEARCH CONSOLE IS NOT CONNECTED: there is no real query, click or ranking data available. If asked for it, say plainly that it is not connected and that the owner can connect it with GSC_SERVICE_ACCOUNT_JSON and GSC_SITE_URL; never invent numbers.';
  }
  if (cache && now() - cache.at < cache.ttl) return cache.block;
  let block;
  let ttl = OK_TTL;
  try {
    block = formatSnapshot(await snapshot({ rowLimit: 25 }));
  } catch (err) {
    ttl = FAIL_TTL;
    block = `SEARCH CONSOLE DATA UNAVAILABLE: ${String(err.message || err).replace(/\s+/g, ' ').slice(0, 200)} Tell the user plainly you could not read Search Console; do not guess numbers.`;
  }
  cache = { at: now(), ttl, block };
  return block;
}
