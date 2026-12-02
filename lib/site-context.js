/**
 * Gives the SEO team the real site. When a message to an SEO persona contains a web address, the site is audited
 * (lib/seo-audit.js) and the findings are added to that persona's prompt, so it works from facts and cites them
 * instead of guessing. If the site cannot be read, the prompt says so, so the persona tells the user rather than
 * inventing what is on the page.
 *
 * Only messages to SEO personas trigger a fetch, one audit per message (cached ten minutes), limited per sender
 * and per day like the public site checker.
 */
import { auditSite, auditText } from './seo-audit.js';
import { agency } from './agency-control.js';
import { withinRate } from './leads.js';

export const isSeoPersona = (id) => /^seo-/.test(String(id || ''));

const TLDS = 'com|net|org|io|co|us|uk|ca|au|biz|info|app|dev|shop|store|online|site|me|ly|ai|tv|xyz|agency|studio|design|marketing|services|health|law|nyc|la|tx|ink|pro|club|tech|cloud';
const URL_RE = new RegExp(`\\bhttps?:\\/\\/[^\\s<>"')\\]]+|\\b(?:[a-z0-9-]+\\.)+(?:${TLDS})\\b(?:\\/[^\\s<>"')\\]]*)?`, 'gi');

/** The first web address in a message (a full URL or a bare domain), or null. Email addresses do not count. */
export function firstSiteUrl(text) {
  const s = String(text || '');
  for (const m of s.matchAll(URL_RE)) {
    if (s[m.index - 1] === '@') continue;
    const url = m[0].replace(/[.,;:!?)\]]+$/, '');
    if (url.length > 3) return url;
  }
  return null;
}

const clientIp = (req) => String(req?.headers?.['x-forwarded-for'] || req?.socket?.remoteAddress || 'unknown').split(',')[0].trim() || 'unknown';

const cache = new Map();   // normalized url -> { at, block }
const OK_TTL = 10 * 60_000;
const FAIL_TTL = 2 * 60_000;
export function resetSiteContextCache() { cache.clear(); }

const HEADER = (u) => `LIVE SITE AUDIT — fetched just now from ${u}. This is real data from the site: cite it, never contradict it, and do not invent anything about the site beyond it. If something you need is not here, say exactly what to check or export.`;

/** The prompt block for the first web address in `text`, or '' when there is none. Never throws. */
export async function siteContextFor(text, { req, capPerDay = 500, perHour = 20, audit = auditSite, rate = withinRate, consume = (cap) => agency.consume('siteChecks', cap), now = Date.now } = {}) {
  const url = firstSiteUrl(text);
  if (!url) return '';
  const key = url.toLowerCase().replace(/^https?:\/\//, '').replace(/\/+$/, '');
  const hit = cache.get(key);
  if (hit && now() - hit.at < hit.ttl) return hit.block;
  const unavailable = (why) => `SITE AUDIT UNAVAILABLE for ${url}: ${why} Tell the user plainly that you could not look at the site and why; do not guess what is on it.`;
  try {
    if (!(await rate('seo-ground', clientIp(req), perHour))) return unavailable('This sender has asked for a lot of site audits this hour.');
    if (!(await consume(capPerDay))) return unavailable('The audit limit for today has been reached.');
    const result = await audit(url);
    const block = `${HEADER(result.finalUrl || url)}\n${auditText(result)}`;
    cache.set(key, { at: now(), ttl: OK_TTL, block });
    return block;
  } catch (err) {
    const block = unavailable(`${String(err.message || err).replace(/\s+/g, ' ').slice(0, 160)}`);
    cache.set(key, { at: now(), ttl: FAIL_TTL, block });
    return block;
  }
}
