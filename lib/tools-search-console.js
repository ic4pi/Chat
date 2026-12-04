/**
 * Google Search Console tool (read-only) — real queries, clicks and
 * positions for SEO jobs, instead of audits based on guesswork.
 *
 * This one needs a one-time setup only the owner can do in Google Cloud
 * (create a service account, download its JSON key, add the service-account
 * email as a user on the Search Console property). Until then,
 * gscConnected() is false and jobs report it as a missing tool.
 *
 * Env:
 *   GSC_SERVICE_ACCOUNT_JSON — the full JSON key, pasted as one line
 *   GSC_SITE_URL             — e.g. "sc-domain:example.com" or "https://example.com/"
 */

import { createSign } from 'node:crypto';

/** The key is present (enough for per-site use: each site is found by asking Google which ones the key can read). */
export function gscKeyPresent() {
  return !!(process.env.GSC_SERVICE_ACCOUNT_JSON || '').trim();
}

export function gscConnected() {
  return !!(process.env.GSC_SERVICE_ACCOUNT_JSON || '').trim() && !!(process.env.GSC_SITE_URL || '').trim();
}

function serviceAccount() {
  try {
    const sa = JSON.parse(process.env.GSC_SERVICE_ACCOUNT_JSON);
    if (!sa.client_email || !sa.private_key) throw new Error('missing fields');
    return sa;
  } catch {
    throw new Error('GSC_SERVICE_ACCOUNT_JSON is not valid service-account JSON.');
  }
}

/** Mint an OAuth access token from the service account (JWT bearer flow, no deps). */
let tokenCache = null;   // { token, exp }
async function accessToken(sa) {
  const now = Math.floor(Date.now() / 1000);
  if (tokenCache && tokenCache.exp - 120 > now) return tokenCache.token;
  const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/webmasters.readonly',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  })}`;
  const sig = createSign('RSA-SHA256').update(unsigned).sign(sa.private_key, 'base64url');
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${unsigned}.${sig}`,
    signal: AbortSignal.timeout(15_000),
  });
  const data = await res.json();
  if (!res.ok || !data.access_token) throw new Error(`Google token exchange failed: HTTP ${res.status}`);
  tokenCache = { token: data.access_token, exp: now + 3300 };
  return data.access_token;
}

/** Every Search Console property this key can read: [{ siteUrl, permissionLevel }]. */
export async function listProperties() {
  const token = await accessToken(serviceAccount());
  const res = await fetch('https://www.googleapis.com/webmasters/v3/sites', {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(15_000),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`Search Console site list failed: HTTP ${res.status}`);
  return (data.siteEntry || []).map((e) => ({ siteUrl: String(e.siteUrl || ''), permissionLevel: String(e.permissionLevel || '') }));
}

const bareHost = (h) => String(h || '').toLowerCase().replace(/^www\./, '');

/**
 * The property that covers `host`, from the list Google returned: a domain property (sc-domain:example.com, which
 * also covers its subdomains) is preferred over a URL-prefix one. Unverified properties are skipped. null if none.
 */
export function findProperty(host, props) {
  const h = bareHost(host);
  if (!h) return null;
  const usable = (props || []).filter((p) => p.siteUrl && p.permissionLevel !== 'siteUnverifiedUser');
  const domain = usable.find((p) => {
    if (!p.siteUrl.startsWith('sc-domain:')) return false;
    const d = bareHost(p.siteUrl.slice('sc-domain:'.length));
    return h === d || h.endsWith(`.${d}`);
  });
  if (domain) return domain.siteUrl;
  const prefix = usable.find((p) => {
    try { return bareHost(new URL(p.siteUrl).hostname) === h; } catch { return false; }
  });
  return prefix ? prefix.siteUrl : null;
}

/** Top search queries over the last 28 days, for `site` (a property from listProperties) or GSC_SITE_URL. */
export async function getSearchSnapshot({ rowLimit = 15, site: siteArg } = {}) {
  const sa = serviceAccount();
  const token = await accessToken(sa);
  const site = String(siteArg || process.env.GSC_SITE_URL || '').trim();
  if (!site) throw new Error('No Search Console property chosen (set GSC_SITE_URL or name a site).');
  const end = new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10);   // GSC lags ~3 days
  const start = new Date(Date.now() - 31 * 86_400_000).toISOString().slice(0, 10);
  const res = await fetch(`https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(site)}/searchAnalytics/query`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ startDate: start, endDate: end, dimensions: ['query'], rowLimit }),
    signal: AbortSignal.timeout(15_000),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`Search Console query failed: HTTP ${res.status} — is the service account added to the property?`);
  return {
    range: `${start} → ${end}`,
    site,
    queries: (data.rows || []).map((r) => ({
      query: r.keys[0],
      clicks: r.clicks,
      impressions: r.impressions,
      position: Math.round(r.position * 10) / 10,
    })),
  };
}
