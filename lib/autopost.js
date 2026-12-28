/**
 * Autopost: a social account with an autopost schedule and a brief writes and
 * publishes a post by itself, no tap. Runs from the hourly cron
 * (api/cron/run-standing-tasks.js). Facebook, Instagram and X. Instagram and
 * Facebook always get an image (the account's image style, or a default one). Every
 * image is graded and only a clearly good one is used (lib/autopost-image.js);
 * if none is, nothing is posted. Email isn't a feed.
 *
 * At-most-once: the run time is recorded BEFORE publishing, so a slow or
 * failed publish never produces a duplicate on the next tick. Every attempt
 * is written to the team log (what was posted, or why not).
 */

import { loadConfig, updateSocialAccounts } from './config.js';
import { kvGet, kvSet, KV_ENABLED } from './kv.js';
import { publishToAccount, findPageToken } from './social.js';
import { makeImage } from './autopost-image.js';
import { getBusiness, businessBlock } from './business-profile.js';
import { db, HUB_ENABLED } from './hub.js';
import { logTeamAction } from './team-log.js';
import { agency, limits } from './agency-control.js';
import { completeSafe, modelAttempts, resolveAttempts, SAFE_MODELS } from './safe-complete.js';
import { DEFAULT_BRAND, brandById, brandGoal, brandRules, brandFormats, brandBrief, POST_LINKS, GOALS, FORMATS as BRAND_FORMATS } from './brands.js';

const STATE_KEY = 'uncensored-chat:autopost-state:v1';
const DAY_MS = 86_400_000;
/** How often an account is due: 'daily' means N posts a day, spaced evenly across 24h. */
export function intervalMs(account) {
  if (account.autopostEvery === 'hourly') return 3_600_000;
  if (account.autopostEvery === 'weekly') return 7 * DAY_MS;
  if (account.autopostEvery === 'daily') return Math.round(DAY_MS / Math.min(6, Math.max(1, Number(account.autopostPerDay) || 1)));
  return 0;
}

/** Sensible starting cadence per platform: enough to stay visible, not enough to be tuned out. */
export const RECOMMENDED_PER_DAY = { facebook: 1, instagram: 1, twitter: 3 };

const DEFAULT_BRIEF = brandBrief(DEFAULT_BRAND);

/** A menu of formats the AI may choose from. It decides what to post; nothing here sets an order. (Agency brand's menu; other brands use their own.) */
export const FORMATS = BRAND_FORMATS.agency;

/** Added to every autopost of the agency brand whatever the account's own focus text says. Other brands have their own goal (lib/brands.js). */
export const SALES_GOAL = GOALS.agency;

/** Posts publish to a business page with no human reading them first: these outrank the persona and master prompt. */
const PLATFORM_RULES = {
  agency: 'PLATFORM RULES (these outrank everything above): this is a public business page. Keep it professional and brand-safe: no profanity, slurs, sexual content, hate, harassment, threats, politics or religion; no medical, legal or financial promises; no misleading claims; follow Facebook, Instagram and X community standards and advertising policies.',
  comedy: 'PLATFORM RULES (these outrank everything above): this is a public page. Clean observational comedy, but nothing that breaks Facebook, Instagram or X community standards: no slurs or hate speech, no harassment of real people, no sexual content, no threats, no jokes that target protected groups.',
};
PLATFORM_RULES.dev = PLATFORM_RULES.agency;
PLATFORM_RULES.mystic = 'PLATFORM RULES (these outrank everything above): this is a public page about esoteric subjects. Tarot, astrology and magic are offered for reflection and entertainment: never present a prediction or a supernatural effect as fact, never promise outcomes (love, money, health, luck, pregnancy, winning), never target someone\'s fears or a hardship, no medical, legal or financial claims. No hate, harassment, sexual content or attacks on any religion. Follow Facebook, Instagram and X community standards and advertising policies.';

/** Every autopost is public and unread by a human first. */
const FAMILY_RULE = 'FAMILY FRIENDLY (this outranks the persona, goal and focus): nothing you would not say in front of children. No profanity (censored spellings included), no sexual jokes or innuendo, no drugs, no graphic violence.';

const KEEP_RECENT = 8;
const MAX_POST_CHARS = 2000;
const PLATFORMS = ['facebook', 'instagram', 'twitter'];
const MAX_RETRY_FAILS = 6;   // image/model failures retried on the next hourly tick, then wait a full interval

const parse = (raw) => { try { return typeof raw === 'string' ? JSON.parse(raw) : (raw || {}); } catch { return {}; } };

async function loadState() {
  if (!KV_ENABLED) return {};
  return parse(await kvGet(STATE_KEY));
}
async function saveState(s) {
  if (KV_ENABLED) await kvSet(STATE_KEY, s);
}

/** Per-account autopost state ({ lastAt, lastError, fails, recent }) for the Team page. */
export async function getAutopostState() { return loadState(); }

export function isAutopostDue(account, state, now = Date.now()) {
  const every = intervalMs(account);
  if (!every) return false;
  if (!PLATFORMS.includes(account.platform)) return false;
  const last = Date.parse(state?.[account.id]?.lastAt || '');
  return Number.isNaN(last) || now - last >= every - 60_000;   // cron jitter
}

async function ownerId() {
  if (!HUB_ENABLED) return null;
  const { data } = await db.from('owners').select('id').order('created_at', { ascending: true }).limit(1).single();
  return data?.id || null;
}

/** A comedy brand with nothing in its shows box has no show to promote. */
export const hasNoShows = (business = {}) => business.kind === 'comedy' && !String(business.offers || '').trim();

const NO_SHOWS_RULE = 'NO SHOWS ARE SCHEDULED (this outranks the goal, focus and formats): post a joke or observation only. Do not announce, promote or hint at any show, event, venue, date, showtime, tickets, seats or door.';

const SHOW_TALK = [
  /\btickets?\s+(at the door|on sale|for sale|available|here|link)\b/i,
  /\b(get|grab|buy|reserve|book)\b[^.!?\n]{0,20}\b(tickets?|seats?|spot)\b/i,
  /\bat the door\b|\bdoors (open )?at\b/i,
  /\b(1[0-2]|[1-9])(:[0-5]\d)?\s?p\.?m\b/i,
  /\b(live|comedy|our) show\b[^.!?\n]{0,40}\b(tonight|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday|weekend)\b/i,
  /\b(tonight|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday|weekend)\b[^.!?\n]{0,40}\b(live|comedy|our) show\b/i,
  /\b(come (see|out|watch)|join us)\b/i,
];
export const mentionsShow = (text) => SHOW_TALK.some((re) => re.test(text));

/** The system and user prompts for one post. Pure, so it can be tested without a model. */
export function buildPostPrompts(account, config, recent, business = {}) {
  // Default voice: Nia, the social/content specialist, never a personal persona.
  const persona = (config.personas || []).find((p) => p.id === (account.autopostPersonaId || 'agency-social'));
  const system = [
    config.masterPrompt || '',
    persona?.systemPrompt || '',
    businessBlock(business),
    brandGoal(business.kind),
    brandRules(business.brandId),
    PLATFORM_RULES[business.kind] || PLATFORM_RULES.agency,
    hasNoShows(business) ? NO_SHOWS_RULE : '',
    FAMILY_RULE,
    'You write one social media post for the account below. Output ONLY the post text, ready to publish: no preamble, no quotes around it, no notes, no placeholders.',
    account.platform === 'twitter' ? 'Hard limit: 270 characters.' : account.platform === 'instagram' ? 'An Instagram caption: a strong first line, short paragraphs, under 900 characters, at most 5 relevant hashtags at the end. A separate image is added automatically — never mention or describe it.' : 'Keep it under 1200 characters.',
  ].filter(Boolean).join('\n\n');
  const user = [
    `Account: ${account.label}`,
    `Focus: ${String(account.autopostBrief || '').trim() || brandBrief(business.brandId)}`,
    `You are the strategist as well as the writer: decide what this account should post NEXT. Use what you know about the business from your persona, the master prompt and the business profile. Pick the single most persuasive topic and format for the audience right now — formats you can use (or a better one you choose): ${brandFormats(business.kind).filter((f) => !hasNoShows(business) || !/show|ticket/i.test(f)).join('; ')}. Look at the recent posts and choose a clearly different topic, offer and format from them. Be specific; never generic advice.`,
    recent.length ? `Recent posts (do NOT repeat their wording or angle):\n- ${recent.join('\n- ')}` : '',
    'Write the next post.',
  ].filter(Boolean).join('\n\n');
  return { system, user };
}

export { SAFE_MODELS as SAFE_AUTOPOST_MODELS };
/** AUTOPOST_PROVIDER / AUTOPOST_MODEL (if set) go first, then the standard-model list (lib/safe-complete.js). */
export const autopostModels = (env = process.env) => modelAttempts(env, ['AUTOPOST']);

/** `deps.attempts` replaces the model list (tests). */
export async function writePost(account, config, recent, business = {}, deps = {}) {
  const { system, user } = buildPostPrompts(account, config, recent, business);
  const list = deps.attempts || await resolveAttempts(business, process.env, ['AUTOPOST']);
  let text = '';
  for (let tries = 0; tries < 3; tries++) {
    text = await completeSafe({ system, user, temperature: 0.8, maxTokens: 700, attempts: list });
    text = text.replace(/^["“]|["”]$/g, '').trim();
    if (!hasNoShows(business) || !mentionsShow(text)) break;
    if (tries === 2) throw new Error('The model kept announcing a show, but none is listed. Not posted.');
  }
  const limit = account.platform === 'twitter' ? 280 : MAX_POST_CHARS;
  if (!text) throw new Error('The model returned an empty post.');
  if (text.length > limit) throw new Error(`The model wrote ${text.length} characters; the limit is ${limit}. Not posted.`);
  return text;
}

const TOKEN_EXPIRED = /session has expired|error validating access token|access token.*(expired|invalid)/i;

/**
 * An account's own saved token wins over the shared one, so a dead old token on an account blocks posting even after a
 * new shared token is saved. If the account's token is expired and a different shared token exists, publish with the
 * shared one and drop the dead account token so the account follows the shared token from now on.
 *
 * One Facebook login covers every Page, but its token may only be saved on another account. So when the shared token
 * is missing or dead too, look through the other accounts' tokens for one that manages THIS Page, post with the Page's
 * own token it gives, and save that on the account.
 */
export async function publishWithTokenFallback(account, payload, config, publish = publishToAccount, find = findPageToken) {
  try {
    return await publish(account, payload);
  } catch (err) {
    const isMeta = (a) => a.platform === 'facebook' || a.platform === 'instagram';
    if (!isMeta(account) || !TOKEN_EXPIRED.test(String(err?.message || ''))) throw err;
    const saveToken = (pageToken) => updateSocialAccounts((list) => list.map((a) => (a.id === account.id ? { ...a, pageToken } : a))).catch(() => {});

    const shared = String(config?.metaSharedToken || '').trim();
    if (shared && shared !== account.pageToken) {
      try {
        const result = await publish({ ...account, pageToken: shared }, payload);
        await saveToken('');
        return result;
      } catch (sharedErr) {
        if (!TOKEN_EXPIRED.test(String(sharedErr?.message || ''))) throw sharedErr;
      }
    }

    const tried = new Set([account.pageToken, shared]);
    const checked = [];
    for (const other of (config?.socialAccounts || []).filter(isMeta)) {
      const token = String(other.pageToken || '').trim();
      if (!token || tried.has(token)) continue;
      tried.add(token);
      checked.push(other.label);
      const pageToken = await find(account.pageId, token);
      if (!pageToken) continue;
      const result = await publish({ ...account, pageToken }, payload);
      await saveToken(pageToken);
      console.log(`[autopost] ${account.label}: own token expired, now using the login saved on ${other.label}`);
      return result;
    }
    throw new Error(`${err.message} Shared token: ${!shared ? 'none saved' : shared === account.pageToken ? 'the same expired token' : 'also expired'}. Tokens on other accounts that do not cover this page: ${checked.join(', ') || 'none'}.`);
  }
}

/** The website a Facebook post of this brand links to, or ''. */
export function postLink(account, business = {}) {
  const fallback = POST_LINKS[business.brandId];
  if (account.platform !== 'facebook' || !fallback) return '';
  const saved = String(business.siteUrl || '').trim();
  return saved ? (/^https?:\/\//i.test(saved) ? saved : `https://${saved}`) : fallback;
}

/** The post with its website link in it: a bare address becomes a full link, otherwise the link goes on its own last line. */
export function withLink(text, link) {
  if (!link) return text;
  const host = link.replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
  const esc = host.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (new RegExp(`https?://(www\\.)?${esc}(?![\\w-])`, 'i').test(text)) return text;
  const bare = new RegExp(`(?<![\\w@./-])${esc}(?![\\w-])`, 'i');
  return bare.test(text) ? text.replace(bare, () => link) : `${text}\n\n${link}`;
}

/** Run every due autopost account. `only` forces one account id now (admin test). */
export async function runAutopost({ only, baseUrl } = {}) {
  const config = await loadConfig();
  const state = await loadState();
  const businessCache = {};
  const businessFor = async (brandId) => { const id = brandId || DEFAULT_BRAND; return (businessCache[id] ||= await getBusiness(id).catch(() => ({ brandId: id, kind: brandById(id).kind }))); };
  const base = (baseUrl || process.env.SITE_URL || '').replace(/\/$/, '');
  const out = [];
  if (!only) {
    const control = await agency.getControl().catch(() => ({ paused: false }));
    if (control.paused) return out;   // kill switch: nothing posts on its own while paused
  }
  // Which pages exist and how often each posts, so a page that never posts can be told apart from one that fails.
  if (!only) console.log('[autopost] accounts:', (config.socialAccounts || []).map((a) => `${a.label} (${a.platform}, page ${a.pageId || 'none'}, ${a.autopostEvery}, brand ${a.brandId})`).join('; ') || 'none');
  for (const account of config.socialAccounts || []) {
    if (only ? account.id !== only : !isAutopostDue(account, state)) continue;
    if (only && !PLATFORMS.includes(account.platform)) {
      out.push({ id: account.id, label: account.label, ok: false, error: 'Autopost supports Facebook, Instagram and X only.' });
      continue;
    }
    if (!only && !(await agency.consume('posts', limits().postsPerDay))) {
      out.push({ id: account.id, label: account.label, ok: false, error: `Daily limit of ${limits().postsPerDay} post attempts reached; it resumes tomorrow.` });
      continue;
    }
    const prev = state[account.id] || {};
    // Instagram needs an image; Facebook gets one too (the account's image style, or a clean default when none is set).
    const wantsImage = account.platform === 'instagram' || account.platform === 'facebook';
    state[account.id] = { ...prev, lastAt: new Date().toISOString() };   // record first: at-most-once
    await saveState(state);
    let entry;
    let publishing = false;
    try {
      const business = await businessFor(account.brandId);
      const text = await writePost(account, config, prev.recent || [], business);
      const link = postLink(account, business);
      let imageUrl;
      let score;
      let imageSkipped = null;
      if (wantsImage) {
        try {
          if (!base) throw new Error('Cannot generate images: set SITE_URL in the environment.');
          ({ url: imageUrl, score } = await makeImage({ post: text, account, base, platform: account.platform }));
        } catch (imgErr) {
          // Instagram can't post without an image; Facebook posts the text on its own.
          if (account.platform === 'instagram') throw imgErr;
          imageSkipped = imgErr.message || String(imgErr);
          console.warn('[autopost] posting without an image:', account.label, imageSkipped);
        }
      }
      publishing = true;
      const result = await publishWithTokenFallback(account, { message: withLink(text, link), imageUrl, link: imageUrl ? undefined : link }, config);   // no picture: the site's preview card takes its place
      state[account.id].recent = [text, ...(prev.recent || [])].slice(0, KEEP_RECENT).map((t) => t.slice(0, 160));
      state[account.id].lastError = null;
      state[account.id].lastImageNote = imageSkipped ? `${link ? 'Posted with the website link instead of a picture' : 'Posted without an image'}: ${imageSkipped}`.slice(0, 300) : null;
      state[account.id].fails = 0;
      entry = { id: account.id, label: account.label, ok: true, postId: result?.id || null, text, imageUrl, imageScore: score, imageSkipped };
    } catch (err) {
      state[account.id].lastError = err.message || String(err);
      if (!publishing) {
        // Failed before anything went out (writing, image, grading): retry on the next tick, a few times.
        const fails = (prev.fails || 0) + 1;
        state[account.id].fails = fails;
        if (fails < MAX_RETRY_FAILS) state[account.id].lastAt = prev.lastAt;
        else state[account.id].fails = 0;
      }
      entry = { id: account.id, label: account.label, ok: false, error: state[account.id].lastError };
    }
    await saveState(state);
    out.push(entry);
    try {
      const oid = await ownerId();
      if (oid) {
        await logTeamAction(oid, {
          personaName: 'Autopost',
          platform: account.platform,
          verb: entry.ok ? 'posted' : 'failed to post',
          summary: entry.ok ? String(entry.text).slice(0, 140) : String(entry.error).slice(0, 140),
        });
      }
    } catch { /* logging must never break the run */ }
  }
  return out;
}
