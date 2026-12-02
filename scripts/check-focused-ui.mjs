// Focused team + Agency control room, with real browser layout and stub APIs.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pw = createRequire(path.join(ROOT, 'sandbox-terminal') + '/')('playwright');
const personaList = [
  { id: 'nexus', name: 'Nexus', description: 'Lead' },
  { id: 'juno', name: 'Juno', description: 'Writer' },
  { id: 'rook', name: 'Rook', description: 'Security' },
];
const leadList = [
  { id: 'approval', name: 'Pending Person', email: 'pending@example.com', company: 'Waiting Co', message: 'Please reply.', status: 'drafted', draft: { subject: 'Re: inquiry', body: 'A draft awaiting approval.' }, createdAt: '2026-01-01T00:00:00Z' },
  { id: 'sent', name: 'Open Opportunity', email: 'open@example.com', company: 'Open Co', message: 'Sent and still open.', status: 'sent', value: 4000, createdAt: '2026-01-02T00:00:00Z' },
  { id: 'won', name: 'Won Customer', email: 'won@example.com', company: 'Acme', message: 'Won work.', status: 'won', value: 9000, createdAt: '2026-01-03T00:00:00Z' },
  { id: 'lost', name: 'Lost Prospect', email: 'lost@example.com', company: 'Other Co', message: 'Not this time.', status: 'lost', createdAt: '2026-01-04T00:00:00Z' },
];
const overview = {
  kv: true, tools: {}, brands: [], brand: 'semantiq',
  business: { profile: '', offers: '', notes: '', kind: 'agency' },
  leads: leadList,
  summary: { new: 0, drafted: 1, sent: 1, won: 1, lost: 1, wonValue: 9000 },
  control: { paused: false }, usage: { posts: 0 }, limits: { postsPerDay: 5 },
  activity: [], automation: {}, emailReady: true, notifyReady: true,
};
const TEAM_PAGE = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><link rel="stylesheet" href="/styles.css"><link rel="stylesheet" href="/admin.css"><link rel="stylesheet" href="/team.css"></head><body class="admin-body team-body"><main class="admin-main" id="teamRoot"></main><script type="module" src="/team.js"></script></body></html>`;
let groupRequest = null;
const json = (res, body) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(body)); };
const server = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (d) => { raw += d; });
  req.on('end', () => {
    const u = new URL(req.url, 'http://localhost');
    if (u.pathname === '/team') { res.setHeader('content-type', 'text/html'); return res.end(TEAM_PAGE); }
    if (u.pathname === '/api/public-config') return json(res, { personas: personaList, socialAccounts: [] });
    if (u.pathname === '/api/models') return json(res, u.searchParams.get('op') === 'defaults'
      ? { defaults: { venice: { chat: 'free' } } }
      : { models: [{ id: 'free', name: 'Free model', free: true }] });
    if (u.pathname === '/api/teams') return json(res, { teams: [], starters: [], personas: personaList });
    if (u.pathname === '/api/group-chat') {
      groupRequest = JSON.parse(raw || '{}');
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(`data: ${JSON.stringify({ type: 'done', summary: '', turns: 0, expectedTurns: null, orchestrated: true, lead: { id: 'juno', name: 'Juno' }, participants: [{ id: 'juno', name: 'Juno' }] })}\n\n`);
      return res.end();
    }
    if (u.pathname === '/api/agency') return json(res, overview);
    if (u.pathname === '/api/admin-standing-tasks') return json(res, { tasks: [] });
    if (u.pathname === '/api/admin-config') return json(res, { personas: personaList });
    if (u.pathname.startsWith('/api/')) return json(res, {});
    let file = path.join(ROOT, 'public', u.pathname.endsWith('/') ? `${u.pathname}index.html` : u.pathname);
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
    if (!fs.existsSync(file)) { res.statusCode = 404; return res.end(); }
    res.setHeader('content-type', { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml' }[path.extname(file)] || 'application/octet-stream');
    return res.end(fs.readFileSync(file));
  });
});
await new Promise((resolve) => server.listen(0, resolve));
const origin = `http://localhost:${server.address().port}`;
let failed = 0;
const check = (name, condition) => { console.log(`${condition ? 'ok  ' : 'FAIL'} ${name}`); if (!condition) failed++; };
const browser = await pw.chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));

await page.goto(`${origin}/team`);
await page.locator('.lead-history').waitFor();
check('open pipeline uses values from sent, still-open leads', (await page.locator('.tiles').innerText()).includes('$4,000'));
await page.getByLabel('Search handled leads').fill('Acme');
check('lead search narrows the handled list', (await page.locator('.lead-history-count').innerText()) === '1 of 3 handled leads' && await page.locator('.lead-history-list .lead').count() === 1);
await page.getByLabel('Filter handled leads by status').selectOption('sent');
check('search and status combine instead of hiding valid empty results', (await page.locator('.lead-history-empty').count()) === 1);
await page.getByLabel('Search handled leads').fill('');
check('clearing search reveals the selected status', await page.locator('.lead-history-list .lead').count() === 1);
await page.setViewportSize({ width: 390, height: 844 });
check('Agency phone filters retain 44px touch targets', await page.getByLabel('Search handled leads').evaluate((el) => el.getBoundingClientRect().height >= 44));
check('Agency phone layout has no horizontal page overflow', await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));

await page.setViewportSize({ width: 1280, height: 900 });
await page.goto(origin);
await page.waitForTimeout(2500);
await page.locator('#groupBtn').evaluate((el) => el.click());
check('lead picker is hidden for open-table modes', !(await page.locator('#groupLeadField').isVisible()));
await page.locator('input[name=groupMode][value=orchestrated]').check();
check('Focused team reveals the lead picker', await page.locator('#groupLeadField').isVisible());
await page.locator('#groupLeadSelect').selectOption('juno');
await page.locator('#cancelGroupBtn').click();
await page.locator('#groupBtn').evaluate((el) => el.click());
check('closing and reopening preserves the deliberate lead choice', await page.locator('#groupLeadSelect').inputValue() === 'juno');
await page.locator('#groupTopicInput').fill('Review our launch plan.');
await page.locator('#startGroupBtn').click();
await page.waitForTimeout(1200);
check('the focused request carries the pinned lead', groupRequest?.forcedLeadId === 'juno');
check('a quiet focused roster produces no missing-speaker warning', !(await page.locator('body').innerText()).includes('personas spoke this round'));
await page.locator('#groupBtn').evaluate((el) => el.click());
await page.locator('input[name=groupMode][value=orchestrated]').check();
await page.setViewportSize({ width: 390, height: 844 });
check('focused lead picker retains a 44px phone target', await page.locator('#groupLeadSelect').evaluate((el) => el.getBoundingClientRect().height >= 44));
check('focused team phone modal has no horizontal page overflow', await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
check('no browser runtime errors', errors.length === 0);
if (errors.length) console.log(errors);

console.log(failed ? `${failed} focused UI check(s) failed` : 'all focused UI checks passed');
await browser.close();
server.close();
if (failed) process.exit(1);
