/**
 * Everything an SEO persona is told about the real site, in one place for chat and the group table:
 * the live site audit, the owner's Search Console numbers for that site, and a note when a project has no website yet.
 *
 * Anyone can have a pasted address audited. The project-name shortcut and Search Console are the owner's alone.
 */
import { firstSiteUrl, siteContextFor } from './site-context.js';
import { searchConsoleContextFor } from './gsc-context.js';
import { getBrandSites } from './business-profile.js';
import { siteTargetFor, hostOf } from './brand-sites.js';

export async function seoGroundingFor(text, { req, isOwner, getSites = getBrandSites, audit = siteContextFor, gsc = searchConsoleContextFor } = {}) {
  let target = null;
  if (isOwner) {
    try { target = siteTargetFor(text, await getSites()); } catch { target = null; }
  }
  const blocks = [];
  let seen = text;
  if (target && !target.explicit) {
    if (target.url) seen = `${text}\n${target.url}`;
    else blocks.push(`NO WEBSITE SAVED FOR ${target.name}: you cannot look at its site. Say so, and tell the owner to add the address on the Team page (pick ${target.name}, fill in Website). Never guess what is on the site or how it performs.`);
  }
  blocks.push(await audit(seen, { req }));
  try {
    const host = target?.url ? hostOf(target.url) : hostOf(firstSiteUrl(seen) || '');
    blocks.push(await gsc(seen, { isOwner, host }));
  } catch { /* the chat goes on without it */ }
  return blocks.filter(Boolean).join('\n\n');
}
