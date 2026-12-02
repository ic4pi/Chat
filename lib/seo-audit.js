/**
 * SEO audit: the data an SEO team needs to work from a real site instead of guessing.
 *
 * Built on the hardened fetcher in lib/site-check.js (public addresses only, checked at connect time; redirects
 * re-validated; size and time capped). It audits the page you give it, plus robots.txt, sitemap.xml and a few of
 * the site's own pages, and returns plain facts: titles, descriptions, canonicals, headings, links, structured data,
 * indexability, speed, and what is duplicated or missing. `analyzePage` is pure (no network) so it is tested on
 * fixtures; `auditSite` takes its fetcher as an argument for the same reason.
 *
 * It is read-only and never crawls beyond MAX_PAGES pages of one site.
 */
import { safeFetch, normalizeUrl, extractFacts, scoreSite } from './site-check.js';

export const MAX_PAGES = 5;
const SAMPLE_LINKS = 20;
const SKIP_EXT = /\.(?:pdf|jpe?g|png|gif|webp|svg|ico|css|js|json|xml|zip|mp4|mp3|woff2?|ttf|docx?|xlsx?)$/i;

const decode = (s) => String(s || '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
const strip = (html) => html.replace(/<(script|style|noscript|svg)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ').replace(/<[^>]+>/g, ' ');
const attr = (tag, name) => decode(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(tag)?.slice(1).find((v) => v !== undefined) || '');

function metaContent(html, key) {
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    const name = attr(m[0], 'name') || attr(m[0], 'property');
    if (name && name.toLowerCase() === key) return attr(m[0], 'content');
  }
  return null;
}

function jsonLdTypes(html) {
  const types = new Set();
  const visit = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(visit); return; }
    const t = node['@type'];
    if (typeof t === 'string') types.add(t);
    else if (Array.isArray(t)) t.forEach((x) => typeof x === 'string' && types.add(x));
    if (node['@graph']) visit(node['@graph']);
  };
  for (const m of html.matchAll(/<script\b[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try { visit(JSON.parse(m[1])); } catch { types.add('(unreadable JSON-LD)'); }
  }
  return [...types].slice(0, 12);
}

/** Everything the audit reports about ONE page, from its HTML and response headers. Pure. */
export function analyzePage(html, { url, headers = {} } = {}) {
  html = String(html || '');
  const base = url || 'http://localhost/';
  const title = decode(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] || '');
  const description = metaContent(html, 'description');
  const canonicalTag = [...html.matchAll(/<link\b[^>]*>/gi)].map((m) => m[0]).find((t) => /\brel\s*=\s*["']?canonical/i.test(t));
  let canonical = canonicalTag ? attr(canonicalTag, 'href') : '';
  try { if (canonical) canonical = new URL(canonical, base).toString(); } catch { /* keep as written */ }
  const robotsMeta = (metaContent(html, 'robots') || '').toLowerCase();
  const xRobots = String(headers['x-robots-tag'] || '').toLowerCase();
  const headings = [];
  for (const m of html.matchAll(/<h([1-3])\b[^>]*>([\s\S]*?)<\/h\1>/gi)) {
    const text = decode(strip(m[2]));
    if (text) headings.push({ level: Number(m[1]), text: text.slice(0, 120) });
  }
  const imgs = [...html.matchAll(/<img\b[^>]*>/gi)].map((m) => m[0]);
  const imgsNoAlt = imgs.filter((t) => !attr(t, 'alt')).length;

  let origin = '';
  try { origin = new URL(base).origin; } catch { /* no base */ }
  const links = { internal: 0, external: 0, nofollow: 0, sample: [] };
  const internalPaths = [];
  const seenPaths = new Set();
  for (const m of html.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/gi)) {
    const href = attr(m[0].slice(0, m[0].indexOf('>') + 1), 'href');
    if (!href || /^(?:#|mailto:|tel:|javascript:|sms:)/i.test(href)) continue;
    let u;
    try { u = new URL(href, base); } catch { continue; }
    if (!/^https?:$/.test(u.protocol)) continue;
    if (/\bnofollow\b/i.test(attr(m[0].slice(0, m[0].indexOf('>') + 1), 'rel'))) links.nofollow += 1;
    if (u.origin === origin) {
      links.internal += 1;
      const path = u.pathname;
      if (!seenPaths.has(path)) {
        seenPaths.add(path);
        const anchor = decode(strip(m[1])).slice(0, 60);
        if (links.sample.length < SAMPLE_LINKS) links.sample.push({ path, anchor });
        internalPaths.push(path);
      }
    } else links.external += 1;
  }

  const hreflang = [...html.matchAll(/<link\b[^>]*>/gi)].map((m) => m[0]).filter((t) => /\brel\s*=\s*["']?alternate/i.test(t) && attr(t, 'hreflang')).map((t) => attr(t, 'hreflang')).slice(0, 12);
  const text = decode(strip(html));
  return {
    title, titleLength: title.length,
    description, descriptionLength: (description || '').length,
    canonical, canonicalMatches: canonical ? safeSame(canonical, base) : null,
    robotsMeta, xRobots,
    indexable: !/\bnoindex\b/.test(`${robotsMeta} ${xRobots}`),
    followable: !/\bnofollow\b/.test(`${robotsMeta} ${xRobots}`),
    lang: attr(/<html\b[^>]*>/i.exec(html)?.[0] || '', 'lang'),
    viewport: metaContent(html, 'viewport') !== null,
    hreflang,
    og: { title: !!metaContent(html, 'og:title'), description: !!metaContent(html, 'og:description'), image: !!metaContent(html, 'og:image') },
    twitterCard: metaContent(html, 'twitter:card') || '',
    structuredData: jsonLdTypes(html),
    headings: headings.slice(0, 40),
    h1Count: headings.filter((h) => h.level === 1).length,
    words: text ? text.split(' ').length : 0,
    images: imgs.length, imagesNoAlt: imgsNoAlt,
    links,
    internalPaths,
  };
}

function safeSame(a, b) {
  try {
    const x = new URL(a); const y = new URL(b);
    const norm = (u) => `${u.origin}${u.pathname.replace(/\/+$/, '') || '/'}`;
    return norm(x) === norm(y);
  } catch { return false; }
}

/** Short per-page record for the pages sampled after the first. */
function summarize(path, res, a) {
  return {
    path, status: res.status,
    title: a ? a.title : '', titleLength: a ? a.titleLength : 0,
    descriptionLength: a ? a.descriptionLength : 0,
    h1: a ? (a.headings.find((h) => h.level === 1)?.text || '') : '',
    h1Count: a ? a.h1Count : 0, words: a ? a.words : 0,
    indexable: a ? a.indexable : null, canonical: a ? a.canonical : '',
  };
}

const compressionOf = (h) => String(h['content-encoding'] || '').toLowerCase() || 'none';

/**
 * Audits `input` (a URL or bare domain). Throws a readable error when the site cannot be reached.
 * `fetch` is injectable for tests. Never throws for the extra pages: a page that fails is recorded as such.
 */
export async function auditSite(input, { fetch = safeFetch, maxPages = MAX_PAGES } = {}) {
  const url = normalizeUrl(input);
  let page;
  try { page = await fetch(url); }
  catch (err) {
    if (err.certError) return { url, finalUrl: url, blocked: 'The site has a security certificate problem, so browsers warn visitors and Google may not index it.', pages: [] };
    throw err;
  }
  if (page.status >= 400) throw new Error(`The site returned an error (${page.status}).`);
  const type = String(page.headers['content-type'] || '').toLowerCase();
  if (type && !type.includes('html')) throw new Error('That address is not a web page.');

  const finalUrl = page.finalUrl || url;
  const origin = new URL(finalUrl).origin;
  const home = analyzePage(page.body, { url: finalUrl, headers: page.headers });

  const probe = async (p, maxBytes = 120_000) => {
    try {
      const r = await fetch(`${origin}${p}`, { accept: '*/*', maxBytes });
      return r.status === 200 && r.body.trim().length ? r.body : null;
    } catch { return null; }
  };
  const robotsBody = await probe('/robots.txt');
  const robotsSitemaps = robotsBody ? [...robotsBody.matchAll(/^\s*sitemap:\s*(\S+)/gim)].map((m) => m[1]).slice(0, 3) : [];
  let sitemapPath = '/sitemap.xml';
  for (const s of robotsSitemaps) { try { const u = new URL(s); if (u.origin === origin) { sitemapPath = u.pathname; break; } } catch { /* ignore */ } }
  const sitemapBody = await probe(sitemapPath, 300_000);
  const sitemapUrls = sitemapBody ? [...sitemapBody.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => decode(m[1])) : [];

  // A few of the site's own pages, in the order the home page links them.
  const pick = home.internalPaths.filter((p) => p && p !== '/' && p !== new URL(finalUrl).pathname && !SKIP_EXT.test(p)).slice(0, Math.max(0, maxPages - 1));
  const sampled = await Promise.all(pick.map(async (p) => {
    try {
      const r = await fetch(`${origin}${p}`, { maxBytes: 600_000 });
      const ctype = String(r.headers['content-type'] || '').toLowerCase();
      if (r.status >= 400 || (ctype && !ctype.includes('html'))) return summarize(p, r, null);
      return summarize(p, r, analyzePage(r.body, { url: r.finalUrl || `${origin}${p}`, headers: r.headers }));
    } catch (err) {
      return { path: p, status: 0, error: err.message || 'could not be fetched', title: '', titleLength: 0, descriptionLength: 0, h1: '', h1Count: 0, words: 0, indexable: null, canonical: '' };
    }
  }));

  const all = [{ path: new URL(finalUrl).pathname || '/', title: home.title, descriptionLength: home.descriptionLength, status: page.status }, ...sampled.filter((s) => s.status && s.status < 400)];
  const problems = [];
  const byTitle = new Map();
  for (const p of all) { if (p.title) byTitle.set(p.title, [...(byTitle.get(p.title) || []), p.path]); }
  for (const [t, paths] of byTitle) if (paths.length > 1) problems.push(`Duplicate title "${t.slice(0, 60)}" on ${paths.join(', ')}`);
  for (const p of all) {
    if (!p.title) problems.push(`No title on ${p.path}`);
    if (!p.descriptionLength) problems.push(`No meta description on ${p.path}`);
  }
  for (const s of sampled) if (s.status >= 400 || s.status === 0) problems.push(`${s.path} returned ${s.status || 'an error'} (it is linked from the home page)`);
  for (const s of sampled) if (s.indexable === false) problems.push(`${s.path} is set to noindex`);

  const scored = scoreSite(extractFacts(page.body), {
    https: finalUrl.startsWith('https:'), ttfbMs: page.ttfb, totalMs: page.ms, htmlBytes: page.bytes,
    truncated: !!page.truncated, robotsTxt: !!robotsBody, sitemap: !!sitemapBody,
  });

  return {
    url, finalUrl, status: page.status, redirects: page.hops || 0, https: finalUrl.startsWith('https:'),
    ttfbMs: page.ttfb, totalMs: page.ms, htmlKb: Math.round(page.bytes / 1024), truncated: !!page.truncated,
    compression: compressionOf(page.headers), cacheControl: String(page.headers['cache-control'] || ''),
    home,
    robots: { present: !!robotsBody, text: robotsBody ? robotsBody.slice(0, 800) : '', sitemaps: robotsSitemaps },
    sitemap: { present: !!sitemapBody, path: sitemapPath, urlCount: sitemapUrls.length, sample: sitemapUrls.slice(0, 5), isIndex: /<sitemapindex/i.test(sitemapBody || '') },
    pages: sampled,
    problems,
    score: scored.score, grade: scored.grade, checks: scored.checks, topFixes: scored.topFixes,
  };
}

const q = (s, n = 140) => `"${String(s || '').replace(/\s+/g, ' ').slice(0, n)}"`;

/** The audit as compact text for a model to read (and for the report). Capped so it never swamps a prompt. */
export function auditText(a, { maxChars = 7000 } = {}) {
  if (a.blocked) return `Site: ${a.finalUrl}\nProblem: ${a.blocked}`;
  const h = a.home;
  const lines = [
    `Site: ${a.finalUrl} (HTTP ${a.status}${a.redirects ? `, ${a.redirects} redirect${a.redirects === 1 ? '' : 's'} from the address given` : ''}; ${a.https ? 'HTTPS' : 'NOT HTTPS'})`,
    `Speed: server answered in ${a.ttfbMs} ms, page arrived in ${(a.totalMs / 1000).toFixed(1)} s, HTML ${a.htmlKb} KB${a.truncated ? '+' : ''}, compression ${a.compression}${a.cacheControl ? `, cache-control: ${a.cacheControl.slice(0, 60)}` : ''}`,
    `Title (${h.titleLength} chars): ${q(h.title)}`,
    `Meta description (${h.descriptionLength} chars): ${h.description ? q(h.description, 200) : 'MISSING'}`,
    `Canonical: ${h.canonical ? `${h.canonical}${h.canonicalMatches === false ? ' (points to a DIFFERENT URL than this page)' : ''}` : 'none'}`,
    `Indexable: ${h.indexable ? 'yes' : 'NO'}${h.robotsMeta ? ` (robots meta: ${h.robotsMeta})` : ''}${h.xRobots ? ` (X-Robots-Tag: ${h.xRobots})` : ''}`,
    `Language: ${h.lang || 'not declared'}; mobile viewport tag: ${h.viewport ? 'yes' : 'NO'}${h.hreflang.length ? `; hreflang: ${h.hreflang.join(', ')}` : ''}`,
    `Social tags: og:title ${h.og.title ? 'yes' : 'no'}, og:description ${h.og.description ? 'yes' : 'no'}, og:image ${h.og.image ? 'yes' : 'no'}, twitter:card ${h.twitterCard || 'no'}`,
    `Structured data (JSON-LD types): ${h.structuredData.length ? h.structuredData.join(', ') : 'none found'}`,
    `Headings: ${h.h1Count} H1. Outline: ${h.headings.slice(0, 24).map((x) => `H${x.level} ${q(x.text, 70)}`).join(' | ') || 'none'}`,
    `Content: about ${h.words} words; ${h.images} images (${h.imagesNoAlt} without alt text)`,
    `Links on this page: ${h.links.internal} internal, ${h.links.external} external, ${h.links.nofollow} nofollow. Internal links: ${h.links.sample.map((l) => `${l.path}${l.anchor ? ` (${q(l.anchor, 40)})` : ''}`).join('; ') || 'none'}`,
    `robots.txt: ${a.robots.present ? `present${a.robots.sitemaps.length ? `, lists sitemap ${a.robots.sitemaps.join(', ')}` : ', no Sitemap line'}. Start of file: ${q(a.robots.text.replace(/\n/g, ' / '), 300)}` : 'NOT FOUND'}`,
    `Sitemap (${a.sitemap.path}): ${a.sitemap.present ? `found, ${a.sitemap.urlCount} URLs${a.sitemap.isIndex ? ' (a sitemap index)' : ''}${a.sitemap.sample.length ? `, e.g. ${a.sitemap.sample.slice(0, 3).join(', ')}` : ''}` : 'NOT FOUND'}`,
  ];
  if (a.pages.length) {
    lines.push(`Other pages sampled from the home page links (${a.pages.length}):`);
    for (const p of a.pages) {
      lines.push(p.status && p.status < 400
        ? `- ${p.path}: HTTP ${p.status}; title ${p.titleLength} chars ${q(p.title, 80)}; description ${p.descriptionLength} chars; H1 ${p.h1Count ? q(p.h1, 70) : 'MISSING'}; ~${p.words} words${p.indexable === false ? '; NOINDEX' : ''}`
        : `- ${p.path}: ${p.error || `HTTP ${p.status}`}`);
    }
  }
  if (a.problems.length) lines.push(`Problems found across these pages: ${a.problems.slice(0, 12).join('; ')}`);
  lines.push(`Automatic first-page score: ${a.score}/100 (grade ${a.grade}).${a.topFixes?.length ? ` Biggest gaps: ${a.topFixes.map((c) => c.label).join(', ')}.` : ''}`);
  const text = lines.join('\n');
  return text.length > maxChars ? `${text.slice(0, maxChars - 20)}\n[trimmed]` : text;
}
