// Deviant with the Code Space running on this computer.
// Code Space files and commands are handled here; everything else goes to the live site.
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import sandbox from '../api/sandbox/[op].js';

const PORT = Number(process.env.PORT || 4455);
const UPSTREAM = process.env.DEVIANT_URL || 'https://deviant-tau.vercel.app';
const PUBLIC = path.resolve(import.meta.dirname, '../public');
const HOSTS = [`localhost:${PORT}`];
const OPS = new Set(['run', 'run-code', 'init-repo', 'init-blank', 'files', 'file', 'write-files', 'search',
  'detect-test-command', 'git-push', 'preview-start', 'keepalive', 'deps-check']);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' };
const SKIP = new Set(['host', 'connection', 'content-length', 'accept-encoding', 'origin', 'referer', 'transfer-encoding', 'keep-alive', 'upgrade', 'expect']);

// Only this app's own page may use the server: these routes run commands.
function allowed(req) {
  if (!HOSTS.includes(req.headers.host)) return false;
  const { origin } = req.headers;
  if (origin && origin !== `http://${req.headers.host}`) return false;
  const site = req.headers['sec-fetch-site'];
  const navigation = req.method === 'GET' && req.headers['sec-fetch-mode'] === 'navigate';
  return navigation || !site || site === 'same-origin' || site === 'none';
}

async function readBody(req) {
  const parts = [];
  for await (const p of req) parts.push(p);
  return Buffer.concat(parts);
}

async function handle(req, res) {
  if (!allowed(req)) { res.writeHead(403).end('Forbidden'); return; }
  const url = new URL(req.url, `http://${req.headers.host}`);
  const op = /^\/api\/(?:sandbox\/)?([a-z-]+)$/.exec(url.pathname)?.[1];

  if (op && OPS.has(op)) {
    const raw = await readBody(req);
    req.query = { ...Object.fromEntries(url.searchParams), op };
    try { req.body = raw.length ? JSON.parse(raw) : {}; } catch { res.writeHead(400).end('Bad JSON'); return; }
    res.status = (code) => { res.statusCode = code; return res; };
    res.json = (data) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(data)); };
    await sandbox(req, res);
    return;
  }

  if (url.pathname === '/agent' || url.pathname.startsWith('/agent/')) {
    const rel = url.pathname.replace(/\/$/, '') === '/agent' ? 'agent/index.html' : url.pathname.slice(1);
    const file = path.resolve(PUBLIC, rel);
    const data = file.startsWith(PUBLIC + path.sep) ? await fs.readFile(file).catch(() => null) : null;
    if (data) {
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(data);
      return;
    }
  }

  const headers = Object.fromEntries(Object.entries(req.headers).filter(([k]) => !SKIP.has(k) && !k.startsWith('sec-')));
  const body = ['GET', 'HEAD'].includes(req.method) ? undefined : await readBody(req);
  const up = await fetch(UPSTREAM + url.pathname + url.search, { method: req.method, headers, body, redirect: 'manual' });
  const out = Object.fromEntries([...up.headers].filter(([k]) => !['content-encoding', 'content-length', 'transfer-encoding', 'connection', 'set-cookie', 'strict-transport-security'].includes(k)));
  const cookies = up.headers.getSetCookie();
  if (cookies.length) out['set-cookie'] = cookies;
  if (out.location?.startsWith(UPSTREAM)) out.location = out.location.slice(UPSTREAM.length) || '/';
  res.writeHead(up.status, out);
  if (up.body) for await (const chunk of up.body) res.write(chunk);
  res.end();
}

http.createServer((req, res) => {
  handle(req, res).catch((err) => {
    console.error(req.method, req.url.split('?')[0], err.message);
    if (!res.headersSent) res.writeHead(502);
    res.end(err.message);
  });
}).listen(PORT, '0.0.0.0', () => console.log(`Deviant local: http://localhost:${PORT}`));
