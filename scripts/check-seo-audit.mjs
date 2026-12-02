// SEO audit: page analysis, the multi-page audit, the text a model reads, and handing the real site to SEO personas.
// Everything runs on fake pages: no network.
import assert from 'node:assert/strict';
import { analyzePage, auditSite, auditText, MAX_PAGES } from '../lib/seo-audit.js';
import { firstSiteUrl, isSeoPersona, siteContextFor, resetSiteContextCache } from '../lib/site-context.js';

const HOME = `<!doctype html><html lang="en"><head>
<title>Sweet Co. | Wedding Bakery in Austin</title>
<meta name="description" content="Custom wedding cakes and pastries in Austin, baked fresh daily. Book a tasting today.">
<link rel="canonical" href="/">
<link rel="alternate" hreflang="es" href="/es/"><link rel="alternate" hreflang="en" href="/">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta property="og:title" content="Sweet Co."><meta property="og:image" content="/og.png"><meta name="twitter:card" content="summary">
<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Bakery","name":"Sweet Co."},{"@type":["LocalBusiness","FoodEstablishment"]}]}</script>
</head><body>
<h1>Wedding cakes in Austin</h1><h2>Our cakes</h2><h3>Tiered</h3><h2>Book a tasting</h2>
<p>${'We bake wedding cakes by hand with local ingredients. '.repeat(40)}</p>
<img src="a.jpg" alt="A three tier cake"><img src="b.jpg"><img src="c.jpg" alt="">
<a href="/about">About us</a> <a href="/services/">Services</a> <a href="/services">Services again</a> <a href="/missing">Old page</a>
<a href="/menu.pdf">Menu</a> <a href="https://example.com/contact?x=1">Contact</a> <a href="https://other.com/" rel="nofollow noopener">Partner</a>
<a href="mailto:hi@sweetco.com">Email</a> <a href="tel:5125550100">Call</a> <a href="#top">Top</a>
</body></html>`;

// --- one page
const a = analyzePage(HOME, { url: 'https://example.com/', headers: {} });
assert.equal(a.title, 'Sweet Co. | Wedding Bakery in Austin');
assert.equal(a.titleLength, a.title.length);
assert.ok(a.descriptionLength > 70 && a.descriptionLength < 170);
assert.equal(a.canonical, 'https://example.com/', 'a relative canonical is resolved');
assert.equal(a.canonicalMatches, true);
assert.equal(a.h1Count, 1);
assert.deepEqual(a.headings.map((h) => `${h.level}:${h.text}`), ['1:Wedding cakes in Austin', '2:Our cakes', '3:Tiered', '2:Book a tasting']);
assert.deepEqual(a.hreflang, ['es', 'en']);
assert.deepEqual(a.og, { title: true, description: false, image: true });
assert.equal(a.twitterCard, 'summary');
assert.ok(['Bakery', 'LocalBusiness', 'FoodEstablishment'].every((t) => a.structuredData.includes(t)), 'JSON-LD types, including inside @graph and type arrays');
assert.equal(a.images, 3); assert.equal(a.imagesNoAlt, 2, 'missing and empty alt both count');
assert.equal(a.links.nofollow, 1);
assert.equal(a.links.external, 1);
assert.equal(a.links.internal, 6, 'mailto, tel and # links are not counted');
assert.ok(a.links.sample.some((l) => l.path === '/about' && l.anchor === 'About us'));
assert.equal(a.lang, 'en'); assert.equal(a.viewport, true); assert.equal(a.indexable, true);
assert.ok(a.words > 200);

assert.equal(analyzePage('<meta name="robots" content="noindex, follow"><title>x</title>', { url: 'https://example.com/' }).indexable, false);
assert.equal(analyzePage('<title>x</title>', { url: 'https://example.com/', headers: { 'x-robots-tag': 'noindex' } }).indexable, false, 'the header counts too');
assert.equal(analyzePage('<link rel="canonical" href="https://example.com/other"><title>x</title>', { url: 'https://example.com/page' }).canonicalMatches, false);
const empty = analyzePage('', { url: 'https://example.com/' });
assert.equal(empty.title, ''); assert.equal(empty.description, null); assert.equal(empty.h1Count, 0);
assert.doesNotThrow(() => analyzePage('<a href="http://[bad">x</a><script type="application/ld+json">{not json</script>', { url: 'https://example.com/' }));

// --- the audit
const page = (body, over = {}) => ({ status: 200, body, ttfb: 180, ms: 640, bytes: body.length, hops: 0, ...over, headers: { 'content-type': 'text/html', 'content-encoding': 'gzip', ...(over.headers || {}) } });
const site = {
  '/': HOME,
  '/about': '<title>About Sweet Co.</title><meta name="description" content="Who we are and how we bake. A family bakery serving Austin since 2011, with every cake made by hand."><h1>About us</h1><p>Family bakery.</p>',
  '/services/': '<title>Sweet Co. | Wedding Bakery in Austin</title><h1>Services</h1><p>Cakes.</p>',
  '/services': '<title>Services</title><h1>Services</h1>',
  '/robots.txt': 'User-agent: *\nDisallow: /cart\nSitemap: https://example.com/sitemap_index.xml\n',
  '/sitemap_index.xml': '<sitemapindex><sitemap><loc>https://example.com/sm1.xml</loc></sitemap><sitemap><loc>https://example.com/sm2.xml</loc></sitemap></sitemapindex>',
};
const calls = [];
const fakeFetch = async (url) => {
  const u = new URL(url); calls.push(u.pathname);
  if (u.pathname === '/missing') return page('Not found', { status: 404 });
  if (u.pathname === '/boom') throw new Error('timed out');
  const body = site[u.pathname];
  if (body === undefined) return page('Not found', { status: 404 });
  return { ...page(body, { headers: u.pathname.endsWith('.xml') || u.pathname === '/robots.txt' ? { 'content-type': 'text/plain' } : {} }), finalUrl: u.toString() };
};
const audit = await auditSite('https://example.com', { fetch: (u, o) => fakeFetch(u, o).then((r) => ({ ...r, finalUrl: r.finalUrl || u })) });

assert.equal(audit.finalUrl, 'https://example.com/');
assert.equal(audit.https, true); assert.equal(audit.compression, 'gzip');
assert.equal(audit.robots.present, true);
assert.deepEqual(audit.robots.sitemaps, ['https://example.com/sitemap_index.xml']);
assert.equal(audit.sitemap.path, '/sitemap_index.xml', 'the sitemap named in robots.txt is the one fetched');
assert.equal(audit.sitemap.urlCount, 2); assert.equal(audit.sitemap.isIndex, true);
assert.ok(audit.pages.length <= MAX_PAGES - 1, 'at most 4 extra pages');
assert.ok(!calls.includes('/menu.pdf'), 'files are not crawled');
assert.ok(audit.pages.some((p) => p.path === '/about' && p.status === 200 && p.h1 === 'About us'));
assert.ok(audit.problems.some((p) => /Duplicate title/.test(p) && /Sweet Co\./.test(p)), 'duplicate titles are found');
assert.ok(audit.problems.some((p) => /\/missing returned 404/.test(p)), 'a broken internal link is found');
assert.ok(audit.problems.some((p) => /No meta description on \/services/.test(p)));
assert.ok(typeof audit.score === 'number' && audit.grade);
assert.ok(calls.every((p) => !p.startsWith('//')));

// the audit never throws because an extra page failed
const flaky = await auditSite('https://example.com', { fetch: async (u) => { const p = new URL(u).pathname; if (p === '/about') throw new Error('timed out'); return { ...(await fakeFetch(u)), finalUrl: u }; } });
assert.ok(flaky.pages.some((p) => p.path === '/about' && p.status === 0 && /timed out/.test(p.error)));

// errors the caller must see
await assert.rejects(() => auditSite('https://example.com', { fetch: async () => page('Nope', { status: 500 }) }), /error \(500\)/);
await assert.rejects(() => auditSite('https://example.com', { fetch: async () => page('{}', { headers: { 'content-type': 'application/json' } }) }), /not a web page/);
const cert = await auditSite('https://example.com', { fetch: async () => { throw Object.assign(new Error('x'), { certError: true }); } });
assert.match(cert.blocked, /certificate/);
await assert.rejects(() => auditSite('https://example.com', { fetch: async () => { throw new Error('We could not find that website. Check the spelling.'); } }), /could not find/);

// --- what a model reads
const text = auditText(audit);
for (const needle of ['Site: https://example.com/', 'Title (', 'Canonical:', 'Indexable: yes', 'Headings: 1 H1', 'Structured data (JSON-LD types): Bakery', 'robots.txt: present', 'Sitemap (/sitemap_index.xml): found, 2 URLs', 'Other pages sampled', 'Problems found', 'Automatic first-page score']) {
  assert.ok(text.includes(needle), `the audit text says: ${needle}`);
}
assert.ok(auditText(audit, { maxChars: 500 }).length <= 500, 'the text is capped');
assert.match(auditText(cert), /certificate/);

// --- finding the address in a message
assert.equal(firstSiteUrl('please audit https://sweetco.com/menu, thanks'), 'https://sweetco.com/menu');
assert.equal(firstSiteUrl('Can you check sweetco.com.'), 'sweetco.com');
assert.equal(firstSiteUrl('look at www.example.co/page?x=1 now'), 'www.example.co/page?x=1');
assert.equal(firstSiteUrl('email me at me@gmail.com'), null, 'an email address is not a site');
assert.equal(firstSiteUrl('use node.js or e.g. this'), null);
assert.equal(firstSiteUrl(''), null); assert.equal(firstSiteUrl(null), null);
assert.equal(firstSiteUrl('first me@x.com then https://real.com'), 'https://real.com');
assert.equal(isSeoPersona('seo-local'), true); assert.equal(isSeoPersona('nexus'), false); assert.equal(isSeoPersona(undefined), false);

// --- handing the site to an SEO persona
resetSiteContextCache();
let audits = 0; let t = 0;
const deps = (over = {}) => ({ req: { headers: { 'x-forwarded-for': '1.2.3.4' } }, audit: async (u) => { audits += 1; return { ...audit, finalUrl: `https://${u.replace(/^https?:\/\//, '')}/` }; }, rate: async () => true, consume: async () => true, now: () => t, ...over });

assert.equal(await siteContextFor('how do I rank higher?', deps()), '', 'no address, no fetch');
assert.equal(audits, 0);
let block = await siteContextFor('audit sweetco.com please', deps());
assert.match(block, /^LIVE SITE AUDIT/); assert.match(block, /never contradict it/); assert.match(block, /Title \(/);
await siteContextFor('and again sweetco.com', deps());
assert.equal(audits, 1, 'the same site is audited once, then cached');
t += 11 * 60_000;
await siteContextFor('sweetco.com once more', deps());
assert.equal(audits, 2, 'the cache expires after ten minutes');

resetSiteContextCache();
block = await siteContextFor('audit https://other.com', deps({ rate: async () => false }));
assert.match(block, /SITE AUDIT UNAVAILABLE/); assert.match(block, /do not guess/); assert.match(block, /lot of site audits/);
block = await siteContextFor('audit https://third.com', deps({ consume: async () => false }));
assert.match(block, /limit for today/);
block = await siteContextFor('audit https://down.com', deps({ audit: async () => { throw new Error('We could not find that website. Check the spelling.'); } }));
assert.match(block, /UNAVAILABLE/); assert.match(block, /could not find that website/);
const before = audits;
await siteContextFor('audit https://down.com', deps({ audit: async () => { audits += 1; throw new Error('x'); } }));
assert.equal(audits, before, 'a failure is remembered briefly so a site that is down is not hammered');

console.log('seo audit checks passed');
