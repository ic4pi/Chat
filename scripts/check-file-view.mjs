// Code Space file tree: clicking a file VIEWS it (pinning is a separate button).
// Headless Chromium + stub API. Run: node scripts/check-file-view.mjs
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pw = createRequire(path.join(ROOT, 'sandbox-terminal') + '/')('playwright');
const root = path.join(ROOT, 'public');
const FILES = {
  'index.html': '<!doctype html>\n<h1>Hello</h1>\n',
  'src/app.js': Array.from({ length: 6200 }, (_, i) => `line ${i + 1}`).join('\n'),
  'empty.txt': '',
};
const tree = [
  { name: 'empty.txt', path: 'empty.txt', type: 'file', ext: '.txt' },
  { name: 'gone.txt', path: 'gone.txt', type: 'file', ext: '.txt' },
  { name: 'index.html', path: 'index.html', type: 'file', ext: '.html' },
  { name: 'src', path: 'src', type: 'dir', children: [{ name: 'app.js', path: 'src/app.js', type: 'file', ext: '.js' }] },
];
const json = (res, body, code = 200) => { res.statusCode = code; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(body)); };
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://localhost');
  if (u.pathname.startsWith('/api/')) {
    req.on('data', () => {}); req.on('end', () => {
      if (u.pathname.endsWith('/file')) {
        const p = u.searchParams.get('path');
        return p in FILES ? json(res, { content: FILES[p] }) : json(res, { error: 'No such file' }, 404);
      }
      if (u.pathname.endsWith('/init-blank')) return json(res, { sandboxId: 'sb1', sessionId: 'sb1', ok: true, root: '/work', tree, totalFiles: 3 });
      if (u.pathname.includes('public-config')) return json(res, { personas: [{ id: 'nexus', name: 'Nexus' }] });
      return json(res, { ok: true, files: [], tree: [], results: [] });
    });
    return;
  }
  let f = path.join(root, u.pathname.endsWith('/') ? `${u.pathname}index.html` : u.pathname);
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  if (!fs.existsSync(f)) { res.statusCode = 404; return res.end(); }
  res.setHeader('content-type', { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png' }[path.extname(f)] || 'application/octet-stream');
  res.end(fs.readFileSync(f));
}).listen(0);
const PORT = server.address().port;
let fails = 0; const check = (n, ok) => { console.log((ok ? 'ok  ' : 'FAIL') + ' ' + n); if (!ok) fails++; };
const b = await pw.chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/opt/pw-browsers/chromium', args: ['--no-sandbox'] });
const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: `http://localhost:${PORT}` }).catch(() => {});
const pg = await ctx.newPage(); const errs = []; pg.on('pageerror', (e) => errs.push(e.message));
await pg.goto(`http://localhost:${PORT}/agent/`); await pg.waitForTimeout(3000);
await pg.locator('button:has-text("Start blank project"):visible').first().click(); await pg.waitForTimeout(2500);

const row = (name) => pg.locator('[data-testid=tree-file]:visible', { hasText: name }).first();
check('files appear in the tree', await row('index.html').count() === 1);

await row('index.html').click();
const viewer = pg.locator('[data-testid=file-viewer]');
await viewer.waitFor({ timeout: 5000 });
check('clicking a file opens the viewer', await viewer.isVisible());
check('viewer shows the file path', (await pg.locator('[data-testid=file-viewer-path]').innerText()) === 'index.html');
const body = await pg.locator('[data-testid=file-viewer-body]').innerText();
check('viewer shows the file content', body.includes('<h1>Hello</h1>'));
check('viewing does not pin the file to the model', await pg.locator('[data-testid=file-viewer-pin]').innerText().then((t) => t.includes('Pin to model')));

await pg.locator('[data-testid=file-viewer-pin]').click(); await pg.waitForTimeout(800);
check('Pin in the viewer pins it', (await pg.locator('[data-testid=file-viewer-pin]').innerText()).includes('Pinned'));
await pg.keyboard.press('Escape');
check('Escape closes the viewer', await viewer.count() === 0);
check('tree shows the file as pinned', await row('index.html').locator('[data-testid=tree-pin]').getAttribute('aria-pressed') === 'true');

await row('index.html').locator('[data-testid=tree-pin]').click(); await pg.waitForTimeout(300);
check('the tree pin button unpins without opening the viewer', await viewer.count() === 0
  && await row('index.html').locator('[data-testid=tree-pin]').getAttribute('aria-pressed') === 'false');

await row('app.js').click(); await viewer.waitFor();
check('files inside folders open', (await pg.locator('[data-testid=file-viewer-path]').innerText()) === 'src/app.js');
check('very long files are capped with a notice', (await pg.locator('[data-testid=file-viewer-body]').innerText()).includes('1,200 more lines not shown'));
await pg.locator('[data-testid=file-viewer-close]').click();

await row('empty.txt').click(); await viewer.waitFor(); await pg.waitForTimeout(500);
check('an empty file says so', (await viewer.innerText()).includes('This file is empty'));
await pg.locator('[data-testid=file-viewer-close]').click();

await row('gone.txt').click(); await pg.locator('[data-testid=file-viewer-error]').waitFor({ timeout: 5000 });
check('a file that cannot be read shows the error, not a blank sheet', (await pg.locator('[data-testid=file-viewer-error]').innerText()).includes('No such file'));
await pg.locator('[data-testid=file-viewer-close]').click();

await pg.setViewportSize({ width: 390, height: 844 }); await pg.waitForTimeout(400);
const filesTab = pg.locator('.mobile-tabs button:has-text("Files")');
if (await filesTab.count()) await filesTab.click();
await pg.waitForTimeout(300);
await row('index.html').click(); await viewer.waitFor();
check('phone: viewer buttons keep 44px touch targets', await pg.locator('[data-testid=file-viewer-close]').evaluate((el) => el.getBoundingClientRect().height >= 44));
check('phone: viewer has no horizontal page overflow', await pg.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
await pg.locator('[data-testid=file-viewer-close]').click();

check('no page errors', errs.length === 0); if (errs.length) console.log(errs);
console.log(fails ? `${fails} FAILED` : 'all file view checks passed');
await b.close(); server.close(); if (fails) process.exit(1);
