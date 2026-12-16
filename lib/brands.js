/**
 * Brands: the app runs more than one business. Each brand has its own profile, offers, strategy notes,
 * social accounts and — through its `kind` — its own goal, post formats and tone of voice.
 *
 *   semantiq  agency   websites, SEO and marketing for small businesses (the original brand; its data lives
 *                      where it always did, so nothing about it changes)
 *   swearjar  comedy   a stand-up comedy production company, 6-7 performers
 *   capicapi  comedy   one of those performers (parentId: swearjar, so it also reads the company's profile)
 *   ic4pi     dev      software development
 *   hexposed  mystic   HEXPOSED: the Grimoire (free esoteric masterclasses), the Daily Lesson and Esoteric Dispatch
 *                      letters, and live tarot readings in the Apothecary
 *
 * No imports: this file is read by config, autopost and the business profile alike.
 */

export const DEFAULT_BRAND = 'semantiq';

export const BRANDS = [
  { id: 'semantiq', name: 'Clicktator', kind: 'agency' },
  { id: 'swearjar', name: 'Swear Jar', kind: 'comedy' },
  { id: 'capicapi', name: 'Capí Capí', kind: 'comedy', parentId: 'swearjar', uncensored: true },   // the only brand written by an uncensored model
  { id: 'ic4pi', name: 'Ic4pI', kind: 'dev' },
  { id: 'hexposed', name: 'Hexposed', kind: 'mystic' },
];
export const BRAND_IDS = BRANDS.map((b) => b.id);

export function brandById(id) {
  return BRANDS.find((b) => b.id === id) || BRANDS[0];
}
export const isBrandId = (id) => BRAND_IDS.includes(id);
export const normalizeBrandId = (id) => (isBrandId(id) ? id : DEFAULT_BRAND);

/** Added to every autopost of a brand, whatever the account's own focus text says. */
export const GOALS = {
  agency:
    'THE GOAL OF EVERY POST: win customers for this business (websites, SEO and marketing for small businesses). Each post must make a business owner want to take the next step, so end with ONE clear call to action using the contact details and free site check from the business profile. '
    + 'Roughly two out of three posts should name a specific offer from the offers list with its real price and who it is for; the rest build trust with a genuinely useful tip that still ends with the call to action. '
    + 'Be confident and direct, never pushy; no hype or buzzwords; never invent clients, results, statistics, guarantees or prices.',
  comedy:
    'THE GOAL OF EVERY POST: grow the audience and fill seats for the live shows. Post things that make people laugh and want to come: a short original bit or observation in this brand\'s own voice, a show announcement, a performer spotlight, or a behind-the-scenes moment. '
    + 'When the briefing lists upcoming shows (dates, venues, ticket links), roughly one post in three promotes one of them with its real details and a clear way to get tickets. '
    + 'Never end a post with "follow us", "follow for more", "subscribe" or any other ask to follow, like or share; a post ends on its joke or its show details, nothing after. '
    + 'Never invent show dates, venues, ticket prices, lineups, quotes or reviews. Never write a sales pitch for websites, SEO or marketing services. Be funny first: specific and observational, never generic.',
  dev:
    'THE GOAL OF EVERY POST: win software development clients and show the work. Post specific, useful engineering insight or a concrete showcase of what was built, ending with ONE clear call to action using the contact details in the briefing. '
    + 'Never invent clients, results, statistics, guarantees or prices; no hype or buzzwords. Never pitch websites for small businesses or comedy shows.',
  mystic:
    'THE GOAL OF EVERY POST: bring people into the Grimoire and turn them into readers, subscribers and reading clients. Teach one real idea (a symbol, a card, a myth, a piece of history, a strange edge of physics or mind) so well that people want more, then end with ONE clear next step from the briefing: read the masterclass, get the free Daily Lesson by email, or book a live reading. '
    + 'Roughly one post in three invites a live tarot reading, naming one reading from the offers list with its real details; the rest teach and point to the Grimoire or the letters. '
    + 'Speak "in the craft" but never claim supernatural results as fact: no predictions about anyone\'s life, no promises that a reading or spell brings love, money, health or luck. Never invent prices, testimonials, credentials, studies or historical facts. Never pitch websites, SEO or comedy shows.',
};

export const FORMATS = {
  agency: [
    'offer spotlight (one offer from the list, its real price, who it is for, what they get)',
    'problem → fix → call to action', 'invitation to the free site check',
    'objection answer ("I already have Facebook", "websites are expensive", "does SEO really work")',
    'local SEO quick win that ends with the matching offer', 'website insight (what to ask a developer, costs, timelines, mistakes)',
    'myth vs. fact', 'checklist that ends with an offer', 'short lesson from a common mistake',
  ],
  comedy: [
    'a short original bit (setup and punchline) in the brand\'s voice', 'show announcement using only the real show details in the briefing',
    'performer spotlight', 'observational one-liner', 'behind-the-scenes moment', 'callback or running joke',
  ],
  dev: [
    'build log (what was built and the hard part)', 'engineering lesson from a real problem', 'before/after of a refactor or fix',
    'tool or technique worth knowing', 'project showcase with a call to action', 'myth vs. fact in software',
  ],
  mystic: [
    'lesson nugget: one idea from a masterclass, explained simply, with the link to read on',
    'card of the day as a reflection prompt (meaning and a question to sit with, no predictions)',
    'the moon this week and what practitioners traditionally do with it',
    'myth vs. history (what a tradition really says vs. the popular version)',
    'symbol decoded (a sigil, glyph, planet, number or tarot image)',
    'invitation to a live reading, matched to a common question (love, a decision, a crossroads)',
    'new masterclass announcement', 'invitation to the free Daily Lesson or the Sunday Esoteric Dispatch',
  ],
};

const BRIEFS = {
  agency:
    'Sell Clicktator\'s services to small business owners: websites, SEO and marketing. Lead with a pain they feel (no website, not showing up on Google, a site that gets no calls), show how our offer fixes it, and ask for the next step. Useful tips are welcome when they lead to an offer.',
  comedy:
    'Grow the audience for these live comedy shows: post funny original material and show promotion in the brand\'s voice from the briefing.',
  dev:
    'Win software development clients: concise engineering insight and project showcases that end with a call to action.',
  mystic:
    'Grow the Grimoire: teach one esoteric idea well, then send people to read a masterclass, sign up for the free letters, or book a live tarot reading.',
};

/** Extra rules for one brand, added to its autopost prompt after the goal. */
export const BRAND_RULES = {
  swearjar:
    'NEVER name or mention Capí or Capí Capí (or any single performer) in a Swear Jar post unless the Focus line explicitly asks for a personalized post about that performer. Write about the production company and its shows as a whole.',
  capicapi:
    'Always call him by his first name, "Capí". Never write "Capí Capí" in a post. Refer to him as "Capí" or write in his first-person voice.',
};
export const brandRules = (brandId) => BRAND_RULES[brandId] || '';

/**
 * House image style per brand, used when an account has no style of its own (Team page). Comedy needs a character
 * and a visual gag, not a clean stock photo: photoreal SDXL objects score as "generic AI stock" and get rejected.
 * Bold illustration is also what the model draws reliably (no warped faces or hands).
 */
const COMEDY_STYLE =
  'Bold editorial cartoon illustration, thick black ink outlines, flat saturated colors with halftone print texture, ' +
  'one expressive deadpan character or object as the clear subject acting out ONE visual gag, plain solid-color background, ' +
  'strong silhouette, high contrast, funny at a glance. No text, letters, logos or watermarks anywhere.';
export const IMAGE_STYLES = {
  swearjar: COMEDY_STYLE + ' Stage-show energy: a spotlight, a microphone, a brick wall or a glass tip jar may appear as props.',
  capicapi: COMEDY_STYLE + ' Deadpan meta absurdity: take the joke\'s wording literally and draw that literal image with a perfectly straight face.',
};
export const brandImageStyle = (brandId) => IMAGE_STYLES[brandId] || (brandById(brandId).kind === 'comedy' ? COMEDY_STYLE : '');

export const brandGoal = (kind) => GOALS[kind] || GOALS.agency;
export const brandFormats = (kind) => FORMATS[kind] || FORMATS.agency;
export const brandBrief = (brandId) => BRIEFS[brandById(brandId).kind] || BRIEFS.agency;

/** What the brand's "offers" box means. Stored in the same field; only its heading and the Team page label differ. */
export const OFFERS_LABEL = {
  agency: 'WHAT WE SELL AND AT WHAT PRICE (authoritative — quote only these, never invent a price or a package):',
  comedy: 'UPCOMING SHOWS: DATES, VENUES AND TICKET LINKS (authoritative — mention only these, never invent a date, venue, price or lineup):',
  dev: 'WHAT WE BUILD AND AT WHAT PRICE (authoritative — quote only these, never invent a price or a package):',
  mystic: 'READINGS, LETTERS AND LINKS (authoritative — quote only these, never invent a reading, price or link):',
};
export const offersLabel = (kind) => OFFERS_LABEL[kind] || OFFERS_LABEL.agency;

/** Starting text for the non-default brands, using only what is known. Edit it on the Team page; a saved value (even empty) wins. */
export const BRAND_DEFAULTS = {
  swearjar: {
    profile: 'Swear Jar is a stand-up comedy production company. It puts together live comedy shows, and six or seven comedians perform under it.',
    offers: '',
  },
  capicapi: {
    profile: 'Capí is a stand-up comedian and one of the performers under the Swear Jar production company.',
    offers: '',
  },
  ic4pi: {
    profile: 'Ic4pI is a software development brand.',
    offers: '',
  },
  hexposed: {
    profile: 'HEXPOSED (by New Earth Frequency) is a witch\'s mystery school online. Its heart is the Grimoire: a free library of long-form, interactive masterclasses on the occult, the esoteric, mythology, astrology, tarot and the strange edges of physics and mind. Each runs in the browser; nothing a reader writes leaves their device. New masterclasses are added every day. Morwenna, a dry, sharp-tongued witch, is the house voice: clever, warm underneath, never cheesy. There is also Broomstick Run, a free broom-racing game.',
    offers: [
      'The Grimoire (free): https://www.hexposed.com/masterclasses/',
      'The Daily Lesson (free email, one teaching each morning) and The Esoteric Dispatch (free Sunday letter): sign up at https://www.hexposed.com/',
      'Live tarot readings over Zoom, booked at https://www.hexposed.com/apothecary :',
      '- Past · Present · Path: three-card spread, 30 minutes',
      '- Celtic Cross Reading: full ten-card spread, 60 minutes',
      '- Two Steps Between: two readers, tarot and tea leaves together, 90 minutes',
      '(Add each reading\'s price here once it is set; until then never state a price.)',
    ].join('\n'),
    siteUrl: 'https://www.hexposed.com',
  },
};
