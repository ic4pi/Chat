/**
 * Pure group-chat coordination rules. Network, model calls, and SSE stay in
 * api/group-chat.js; these functions are deliberately cheap to regression-test.
 */

export const MAX_FOCUSED_SPECIALISTS = 3;
const RECENT_WINDOW = 10;

export function normalizeMode(raw) {
  const m = String(raw || '').toLowerCase().trim();
  if (m === 'boardroom' || m === 'board') return 'boardroom';
  if (m === 'brainstorm' || m === 'brainstorming') return 'brainstorm';
  if (m === 'freechat' || m === 'free' || m === 'free-chat') return 'freechat';
  if (m === 'orchestrated' || m === 'orchestrate' || m === 'lead') return 'orchestrated';
  return 'brainstorm';
}

/** Compact lines from the last N chat messages for context. */
export function formatRecent(messages, limit = RECENT_WINDOW) {
  const slice = (Array.isArray(messages) ? messages : []).slice(-limit);
  return slice
    .map((m) => {
      const who = m.role === 'user' ? 'User' : m.personaName || m.personaId || 'Assistant';
      const text = String(m.content || '').replace(/\s+/g, ' ').trim().slice(0, 500);
      return `${who}: ${text}`;
    })
    .filter((line) => line.length > 8)
    .join('\n');
}

// ---------------------------------------------------------------------------
// Focused-team memory. Personas only ever see this one string, so it has to
// hold real history without a model call every round. Format (one line each):
//
//   Topic: <standing topic>
//   Earlier: <short note on rounds that no longer fit>
//   Round 4: Ask: <user message> | <Name>: <reply gist> | <Name>: <reply gist>
//
// Rounds are appended whole and dropped whole (oldest first); nothing is ever
// re-embedded inside itself, and the topic never sits in the truncated part.
// ---------------------------------------------------------------------------

export const FOCUSED_SUMMARY_MAX = 2600;
const FOCUSED_KEEP_ROUNDS = 6;
const EARLIER_MAX = 700;
const TOPIC_MAX = 300;
const ASK_MAX = 200;

function flat(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

/** Keep the start of the text, cut at a word boundary. */
function clipHead(text, max) {
  const t = flat(text);
  if (t.length <= max) return t;
  const cut = t.slice(0, Math.max(1, max - 1));
  const sp = cut.lastIndexOf(' ');
  return `${(sp > max * 0.6 ? cut.slice(0, sp) : cut).trimEnd()}…`;
}

/** Keep the end of the text (the most recent part), cut at a word boundary. */
function clipTail(text, max) {
  const t = flat(text);
  if (t.length <= max) return t;
  const cut = t.slice(-Math.max(1, max - 1));
  const sp = cut.indexOf(' ');
  return `…${sp >= 0 && sp < max * 0.4 ? cut.slice(sp + 1) : cut}`;
}

function parseDigest(summary) {
  const digest = { topic: '', earlier: '', rounds: [] };
  const other = [];
  for (const raw of String(summary || '').split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const round = /^Round (\d+): (.*)$/.exec(line);
    if (line.startsWith('Topic: ')) digest.topic = line.slice(7);
    else if (line.startsWith('Earlier: ')) digest.earlier = line.slice(9);
    else if (round) digest.rounds.push({ n: Number(round[1]), text: round[2] });
    // Anything else is a summary from another mode or an older format:
    // keep it as background rather than discarding the table's history.
    else other.push(line);
  }
  if (other.length) {
    digest.earlier = clipTail([digest.earlier, ...other].filter(Boolean).join(' '), EARLIER_MAX);
  }
  return digest;
}

function renderDigest({ topic, earlier, rounds }) {
  return [
    topic ? `Topic: ${topic}` : '',
    earlier ? `Earlier: ${earlier}` : '',
    ...rounds.map((r) => `Round ${r.n}: ${r.text}`),
  ].filter(Boolean).join('\n');
}

/**
 * Start-of-round context: the stored digest, with the topic restored. A table
 * with no digest yet (new chat, or switched in from another mode) is seeded
 * from the recent messages so the first focused round is not blind.
 */
export function normalizeFocusedDigest({ topic = '', priorSummary = '', recentBlock = '' } = {}) {
  const digest = parseDigest(priorSummary);
  if (topic) digest.topic = clipHead(topic, TOPIC_MAX);
  if (!digest.earlier && !digest.rounds.length && recentBlock) {
    digest.earlier = clipTail(recentBlock, EARLIER_MAX);
  }
  return renderDigest(digest);
}

/**
 * Fold one finished round into the digest, with no model call.
 * Returns { summary, overflow, previousEarlier }. `overflow` is the text of
 * rounds that were dropped to stay in budget ('' most rounds). The summary
 * already carries a plain fallback note for them; a caller that wants better
 * can compress `previousEarlier + overflow` and apply it with withEarlier().
 */
export function appendFocusedRound(priorSummary, {
  topic = '',
  ask = '',
  turns = [],
  maxChars = FOCUSED_SUMMARY_MAX,
  keepRounds = FOCUSED_KEEP_ROUNDS,
} = {}) {
  const digest = parseDigest(priorSummary);
  if (topic) digest.topic = clipHead(topic, TOPIC_MAX);
  const previousEarlier = digest.earlier;

  const spoken = (Array.isArray(turns) ? turns : []).filter((t) => flat(t?.content));
  const perTurn = Math.min(260, Math.max(120, Math.floor(900 / Math.max(1, spoken.length))));
  const parts = [`Ask: ${clipHead(ask, ASK_MAX) || '(none)'}`];
  for (const t of spoken) parts.push(`${flat(t.name) || 'Assistant'}: ${clipHead(t.content, perTurn)}`);
  const next = Math.max(0, ...digest.rounds.map((r) => r.n)) + 1;
  digest.rounds.push({ n: next, text: parts.join(' | ') });

  // Drop whole old rounds. Size is measured with the fallback note for dropped
  // rounds already folded in, so the budget holds. Once over budget, drop down
  // to ~60% so any compression runs every couple of rounds, not every round.
  const dropped = [];
  const build = () => ({
    ...digest,
    earlier: dropped.length
      ? clipTail([previousEarlier, ...dropped.map((r) => `R${r.n} ${clipHead(r.text, 120)}`)].filter(Boolean).join(' '), EARLIER_MAX)
      : previousEarlier,
  });
  if (digest.rounds.length > keepRounds) {
    const keepAfter = Math.max(1, keepRounds - 2);
    while (digest.rounds.length > keepAfter) dropped.push(digest.rounds.shift());
  }
  if (renderDigest(build()).length > maxChars) {
    const target = Math.floor(maxChars * 0.6);
    while (digest.rounds.length > 1 && renderDigest(build()).length > target) dropped.push(digest.rounds.shift());
  }
  return {
    summary: renderDigest(build()),
    overflow: dropped.map((r) => `Round ${r.n}: ${r.text}`).join('\n'),
    previousEarlier,
  };
}

/** Replace the "Earlier" note (e.g. with a model-compressed one). */
export function withEarlier(summary, earlier) {
  const digest = parseDigest(summary);
  digest.earlier = clipHead(earlier, EARLIER_MAX);
  return renderDigest(digest);
}

/** Put a pinned lead first without changing the remaining deterministic order. */
export function orderWithLead(personas, forcedLeadId, rankedPersonas = personas) {
  const source = Array.isArray(rankedPersonas) && rankedPersonas.length ? rankedPersonas : personas;
  const byId = new Map(source.map((p) => [p.id, p]));
  const lead = byId.get(forcedLeadId);
  if (!lead) return [...source];
  return [lead, ...source.filter((p) => p.id !== forcedLeadId)];
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function handoffPatterns(name) {
  const n = escapeRegExp(name);
  return [
    // The unambiguous form requested by the focused-mode prompt.
    new RegExp(`@${n}(?!\\w)`, 'i'),
    // Natural direct questions/delegation, not a passing mention of a name.
    new RegExp(`(?:^|[\\n.!?]\\s*)${n}\\s*[,:-]\\s*(?:please\\s+)?(?:can|could|would|will|check|review|research|draft|explain|investigate|assess|compare|outline|help|take)\\b`, 'i'),
    new RegExp(`\\b(?:can|could|would|will)\\s+you\\s*,?\\s*${n}\\s*,`, 'i'),
    new RegExp(`\\b(?:I|we)\\s+(?:need|want)\\s+${n}\\s+to\\b`, 'i'),
  ];
}

/**
 * Return a specialist only for an explicit handoff. Merely saying "Rook would
 * agree" must not spend another model turn or pull the conversation off course.
 */
export function detectHandoff(replyText, currentPersona, remainingQueue) {
  if (!replyText || !Array.isArray(remainingQueue) || !remainingQueue.length) return null;
  let best = null;
  let bestIndex = Infinity;
  for (const persona of remainingQueue) {
    if (!persona || persona.id === currentPersona?.id) continue;
    const fullName = String(persona.name || '').trim();
    if (!fullName) continue;
    const firstName = fullName.split(/\s+/)[0];
    const names = firstName.length >= 3 && firstName.toLowerCase() !== fullName.toLowerCase()
      ? [fullName, firstName]
      : [fullName];
    for (const name of names) {
      for (const pattern of handoffPatterns(name)) {
        const match = pattern.exec(replyText);
        if (match && match.index < bestIndex) {
          bestIndex = match.index;
          best = persona.id;
        }
      }
    }
  }
  return best;
}

/** A focused reply has no full-roster turn quota; other modes still do. */
export function expectedTurnsFor(mode, rosterSize) {
  return normalizeMode(mode) === 'orchestrated' ? null : rosterSize;
}
