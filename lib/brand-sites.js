/**
 * Which of the owner's projects a message is about, so the SEO team can use that project's own website without a
 * pasted link. Pure: lib/seo-grounding.js reads the saved sites and calls this.
 *
 *   "how is Capí Capí doing in search?"  →  the Capí Capí site
 *   "audit swear jar"                    →  the Swear Jar site
 *
 * An address in the message always wins over a project name. A project named with no website saved yet comes back
 * with url '' so the persona can say so instead of guessing.
 */
import { firstSiteUrl } from './site-context.js';

const strip = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

function nameRegex(name) {
  const words = strip(name).replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean);
  if (!words.length) return null;
  return new RegExp(`\\b${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\s-]*')}\\b`);
}

/** The project the message names (earliest mention wins), or null. */
export function brandMentioned(text, brands) {
  const t = strip(text);
  let best = null;
  let bestAt = Infinity;
  for (const b of brands || []) {
    const re = nameRegex(b.name);
    const m = re && re.exec(t);
    if (m && m.index < bestAt) { best = b; bestAt = m.index; }
  }
  return best;
}

/**
 * What the SEO team should look at: { url, name?, explicit } — or null when the message points at nothing.
 * `explicit` is true when the address came from the message itself.
 */
export function siteTargetFor(text, brands) {
  const url = firstSiteUrl(text);
  if (url) return { url, explicit: true };
  const brand = brandMentioned(text, brands);
  if (!brand) return null;
  return { url: String(brand.siteUrl || ''), name: brand.name, explicit: false };
}

export function hostOf(url) {
  try { return new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`).hostname.toLowerCase(); } catch { return ''; }
}
