/**
 * Is the app the Code Space just wrote COMPLETE? Pure analysis (no network, no filesystem) of a map of
 * { path: contents } for the problems that make an AI-built app fail to start:
 *
 *   - a file imports another file (or an HTML page links a script/stylesheet/image) that was never written;
 *   - a package is imported but not declared in package.json / requirements.txt, or there is no manifest at all.
 *
 * `analyzeProject` finds them; `planFixes` turns the undeclared packages into the exact manifest the app needs
 * (it never invents version numbers: versions come from the registry, via the caller, or the manifest says "latest").
 * The host (lib/sandbox-api/deps-check.js) runs this after every write and sends missing FILES back to the coder.
 */

const IGNORED = /(^|\/)(node_modules|\.git|dist|build|\.next|\.vercel|\.nuxt|\.svelte-kit|coverage|venv|\.venv|env|__pycache__|\.cache|target|vendor|\.turbo)\//;
const JS_FILE = /\.(?:[mc]?[jt]sx?)$/i;
const HTML_FILE = /\.html?$/i;
const PY_FILE = /\.py$/i;
const RESOLVE_EXTS = ['.js', '.jsx', '.mjs', '.cjs', '.ts', '.tsx', '.mts', '.cts', '.json', '.css', '.scss', '.vue', '.svelte'];

export const NODE_BUILTINS = new Set(['assert', 'async_hooks', 'buffer', 'child_process', 'cluster', 'console', 'constants', 'crypto', 'dgram', 'diagnostics_channel', 'dns', 'domain', 'events', 'fs', 'http', 'http2', 'https', 'inspector', 'module', 'net', 'os', 'path', 'perf_hooks', 'process', 'punycode', 'querystring', 'readline', 'repl', 'stream', 'string_decoder', 'sys', 'test', 'timers', 'tls', 'trace_events', 'tty', 'url', 'util', 'v8', 'vm', 'wasi', 'worker_threads', 'zlib']);

// Python 3.12 standard library top-level modules (a module here is never a pip package).
export const PY_STDLIB = new Set('__future__ _thread abc aifc antigravity argparse array ast asynchat asyncio asyncore atexit audioop base64 bdb binascii bisect builtins bz2 cProfile calendar cgi cgitb chunk cmath cmd code codecs codeop collections colorsys compileall concurrent configparser contextlib contextvars copy copyreg crypt csv ctypes curses dataclasses datetime dbm decimal difflib dis distutils doctest email encodings ensurepip enum errno faulthandler fcntl filecmp fileinput fnmatch fractions ftplib functools gc genericpath getopt getpass gettext glob graphlib grp gzip hashlib heapq hmac html http idlelib imaplib imghdr imp importlib inspect io ipaddress itertools json keyword lib2to3 linecache locale logging lzma mailbox mailcap marshal math mimetypes mmap modulefinder msilib msvcrt multiprocessing netrc nis nntplib nt ntpath nturl2path numbers opcode operator optparse os ossaudiodev pathlib pdb pickle pickletools pipes pkgutil platform plistlib poplib posix posixpath pprint profile pstats pty pwd py_compile pyclbr pydoc pydoc_data pyexpat queue quopri random re readline reprlib resource rlcompleter runpy sched secrets select selectors shelve shlex shutil signal site smtpd smtplib sndhdr socket socketserver spwd sqlite3 sre_compile sre_constants sre_parse ssl stat statistics string stringprep struct subprocess sunau symtable sys sysconfig syslog tabnanny tarfile telnetlib tempfile termios textwrap this threading time timeit tkinter token tokenize tomllib trace traceback tracemalloc tty turtle turtledemo types typing unicodedata unittest urllib uu uuid venv warnings wave weakref webbrowser winreg winsound wsgiref xdrlib xml xmlrpc zipapp zipfile zipimport zlib zoneinfo'.split(' '));

// import name -> pip package name, where they differ.
export const PY_IMPORT_TO_PIP = {
  cv2: 'opencv-python', PIL: 'Pillow', yaml: 'PyYAML', sklearn: 'scikit-learn', bs4: 'beautifulsoup4', dotenv: 'python-dotenv',
  jwt: 'PyJWT', dateutil: 'python-dateutil', serial: 'pyserial', skimage: 'scikit-image', OpenSSL: 'pyOpenSSL', Crypto: 'pycryptodome',
  magic: 'python-magic', docx: 'python-docx', pptx: 'python-pptx', attr: 'attrs', google: 'google-api-python-client', telegram: 'python-telegram-bot',
  discord: 'discord.py', flask_cors: 'flask-cors', flask_sqlalchemy: 'flask-sqlalchemy', jose: 'python-jose', multipart: 'python-multipart',
  psycopg2: 'psycopg2-binary', MySQLdb: 'mysqlclient', socketio: 'python-socketio', slugify: 'python-slugify', markdown: 'Markdown',
};

const norm = (s) => String(s || '').toLowerCase().replace(/[-_.]+/g, '-');
const dirOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');
const join = (base, rel) => {
  const out = base ? base.split('/') : [];
  for (const part of rel.split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') out.pop(); else out.push(part);
  }
  return out.join('/');
};

function stripJsComments(code) {
  return code.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[\s;{}(),])\/\/.*$/gm, '$1 ');
}

/** Every module specifier a JS/TS file loads. */
export function importSpecifiers(code) {
  const src = stripJsComments(String(code || ''));
  const found = new Set();
  const add = (m) => { if (m[1]) found.add(m[1]); };
  for (const m of src.matchAll(/\bimport\s+(?:[\w*${}\s,]+?\s+from\s+)?["']([^"'\n]+)["']/g)) add(m);
  for (const m of src.matchAll(/\bexport\s+(?:\*|\{[^}]*\})(?:\s+as\s+\w+)?\s*from\s*["']([^"'\n]+)["']/g)) add(m);
  for (const m of src.matchAll(/\brequire\s*\(\s*["']([^"'\n]+)["']\s*\)/g)) add(m);
  for (const m of src.matchAll(/\bimport\s*\(\s*["']([^"'\n]+)["']\s*\)/g)) add(m);
  return [...found];
}

/** 'lodash/fp' -> 'lodash', '@scope/pkg/sub' -> '@scope/pkg'. */
export function packageNameOf(spec) {
  const parts = String(spec).split('/');
  return spec.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
}

const isRelative = (s) => s.startsWith('./') || s.startsWith('../') || s === '.' || s === '..';
const isSkippable = (s) => /^(?:node:|https?:|data:|file:|bun:|virtual:|npm:|jsr:)/.test(s) || s.startsWith('@/') || s.startsWith('~/') || s.startsWith('#') || s.startsWith('/') || s.startsWith('$') || s.includes('${') || /^\w+!/.test(s) || /^[\w.-]+:/.test(s);

function exists(set, path) { return set.has(path); }
function dirExists(set, dir) { const d = dir.replace(/\/$/, '') + '/'; for (const p of set) if (p.startsWith(d)) return true; return false; }

/** Does a relative/local specifier point at a file that exists? Tries extensions, index files, and the TS ".js means .ts" convention. */
export function resolvesLocally(set, fromPath, spec) {
  const base = join(dirOf(fromPath), spec.split(/[?#]/)[0]);
  if (exists(set, base)) return true;
  const stem = base.replace(/\.(?:[mc]?js|jsx)$/i, '');
  for (const b of new Set([base, stem])) {
    for (const e of RESOLVE_EXTS) { if (exists(set, b + e)) return true; }
    for (const e of RESOLVE_EXTS) { if (exists(set, `${b}/index${e}`)) return true; }
  }
  return dirExists(set, base);
}

const DEV_FILE = /(?:^|\/)(?:vite|vitest|webpack|rollup|eslint|jest|tailwind|postcss|babel|playwright|cypress|prettier|tsup|esbuild)\.config\.[mc]?[jt]s$|\.(?:test|spec)\.[mc]?[jt]sx?$|(?:^|\/)__tests__\/|(?:^|\/)tests?\//i;
const BUILD_TOOLS = ['vite', 'webpack', 'next', 'parcel', 'react-scripts', 'esbuild', 'rollup', 'svelte', 'astro', 'nuxt', 'tsup'];

function parseJson(text) { try { return JSON.parse(text); } catch { return null; } }

function pyDeclared(files) {
  const declared = new Set();
  const req = files['requirements.txt'];
  if (req != null) {
    for (const line of req.split('\n')) {
      const l = line.replace(/#.*/, '').trim();
      if (!l || l.startsWith('-')) continue;
      const m = /^([A-Za-z0-9][A-Za-z0-9._-]*)/.exec(l);
      if (m) declared.add(norm(m[1]));
    }
  }
  const py = files['pyproject.toml'];
  if (py != null) {
    const block = /dependencies\s*=\s*\[([\s\S]*?)\]/.exec(py)?.[1] || '';
    for (const m of block.matchAll(/["']\s*([A-Za-z0-9][A-Za-z0-9._-]*)/g)) declared.add(norm(m[1]));
    for (const m of py.matchAll(/^\s*([A-Za-z0-9][A-Za-z0-9._-]*)\s*=\s*["{]/gm)) declared.add(norm(m[1]));   // poetry style
  }
  return declared;
}

/**
 * Analyze the project. `files`: { 'relative/path': 'contents' } for every file (contents may be omitted — null —
 * for files that only need to EXIST, such as images). Paths use forward slashes, no leading './'.
 */
export function analyzeProject(files) {
  const all = Object.keys(files).filter((p) => !IGNORED.test(`/${p}`));
  const set = new Set(all);
  const text = (p) => (typeof files[p] === 'string' ? files[p] : '');

  const jsFiles = all.filter((p) => JS_FILE.test(p));
  const htmlFiles = all.filter((p) => HTML_FILE.test(p));
  const pyFiles = all.filter((p) => PY_FILE.test(p));

  const report = {
    stack: { node: jsFiles.length > 0 || set.has('package.json'), python: pyFiles.length > 0, static: htmlFiles.length > 0 && jsFiles.length === 0 && pyFiles.length === 0 },
    node: { manifest: set.has('package.json'), name: '', missing: [] },
    python: { manifest: set.has('requirements.txt') ? 'requirements.txt' : set.has('pyproject.toml') ? 'pyproject.toml' : null, missing: [] },
    missingFiles: [],
    warnings: [],
    ok: true,
  };

  // ── Node: undeclared packages and missing local files ───────────────────────────────────────────
  const pkg = set.has('package.json') ? parseJson(text('package.json')) : null;
  if (set.has('package.json') && !pkg) report.warnings.push('package.json is not valid JSON.');
  report.node.name = pkg?.name || '';
  const declared = new Set(['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'].flatMap((k) => Object.keys(pkg?.[k] || {})));
  const used = new Map();   // package -> { files: Set, dev: boolean }
  const missingFiles = new Map();

  const noteMissing = (from, ref, kind) => { const key = `${from}→${ref}`; if (!missingFiles.has(key) && missingFiles.size < 60) missingFiles.set(key, { from, ref, kind }); };

  for (const p of jsFiles) {
    for (const spec of importSpecifiers(text(p))) {
      if (isRelative(spec)) { if (!resolvesLocally(set, p, spec)) noteMissing(p, spec, 'import'); continue; }
      if (isSkippable(spec)) continue;
      const name = packageNameOf(spec);
      if (NODE_BUILTINS.has(name) || NODE_BUILTINS.has(spec.split('/')[0])) continue;
      if (name === pkg?.name) continue;
      // A bare import that resolves under the project root or src/ is a local alias (tsconfig baseUrl), not a package.
      if (resolvesLocally(set, 'x', spec) || resolvesLocally(set, 'src/x', spec)) continue;
      const entry = used.get(name) || { files: new Set(), dev: true };
      entry.files.add(p);
      if (!DEV_FILE.test(p)) entry.dev = false;
      used.set(name, entry);
    }
  }

  // HTML: scripts, stylesheets, icons and images that point at files that do not exist.
  for (const p of htmlFiles) {
    const html = text(p);
    const refs = [
      ...[...html.matchAll(/<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi)].map((m) => m[1]),
      ...[...html.matchAll(/<link\b[^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*>/gi)].filter((m) => /rel\s*=\s*["'](?:stylesheet|icon|shortcut icon|apple-touch-icon|manifest)/i.test(m[0])).map((m) => m[1]),
      ...[...html.matchAll(/<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi)].map((m) => m[1]),
    ];
    for (const raw of refs) {
      const ref = raw.split(/[?#]/)[0];
      if (!ref || /^(?:https?:|\/\/|data:|mailto:|tel:|#|blob:)/i.test(ref) || ref.includes('{{') || ref.includes('${')) continue;
      const ok = ref.startsWith('/')
        ? (exists(set, ref.slice(1)) || exists(set, `public${ref}`) || exists(set, `static${ref}`) || exists(set, join(dirOf(p), ref.slice(1))))
        : resolvesLocally(set, p, ref);
      if (!ok) noteMissing(p, raw, 'asset');
    }
  }

  // Packages a page maps itself in a browser import map (<script type="importmap">) need no manifest entry.
  const mapped = new Set();
  for (const p of htmlFiles) {
    for (const m of text(p).matchAll(/<script\b[^>]*type\s*=\s*["']importmap["'][^>]*>([\s\S]*?)<\/script>/gi)) {
      for (const k of Object.keys(parseJson(m[1])?.imports || {})) mapped.add(packageNameOf(k));
    }
  }

  report.missingFiles = [...missingFiles.values()];
  report.node.missing = [...used.entries()].filter(([name]) => !declared.has(name) && !mapped.has(name)).map(([name, e]) => ({ name, usedIn: [...e.files].slice(0, 4), dev: e.dev }));

  // A Node app that uses ESM syntax in .js files needs "type": "module" (or a build tool) or Node refuses to run it.
  if (pkg && pkg.type !== 'module') {
    const hasBuildTool = BUILD_TOOLS.some((t) => declared.has(t));
    const esm = jsFiles.filter((p) => /\.js$/.test(p) && /^\s*(?:import\s.+from\s|export\s)/m.test(text(p)));
    const cjs = jsFiles.some((p) => /\brequire\s*\(|module\.exports\b/.test(text(p)));
    if (esm.length && !cjs && !hasBuildTool) report.warnings.push(`${esm[0]} uses import/export but package.json has no "type": "module", so Node will refuse to run it.`);
  }

  // ── Python ──────────────────────────────────────────────────────────────────────────────────────
  if (pyFiles.length) {
    const pyDecl = pyDeclared(files);
    const localTop = new Set();
    for (const p of pyFiles) { const top = p.split('/')[0]; localTop.add(top.replace(/\.py$/, '')); }
    const seen = new Map();
    for (const p of pyFiles) {
      const code = text(p).replace(/^\s*#.*$/gm, '');
      const tops = [];
      for (const m of code.matchAll(/^\s*import\s+([A-Za-z_][\w.]*(?:\s+as\s+\w+)?(?:\s*,\s*[A-Za-z_][\w.]*(?:\s+as\s+\w+)?)*)/gm)) {
        for (const part of m[1].split(',')) tops.push(part.trim().split(/\s+/)[0].split('.')[0]);
      }
      for (const m of code.matchAll(/^\s*from\s+([A-Za-z_][\w.]*)\s+import\b/gm)) tops.push(m[1].split('.')[0]);
      for (const top of tops) {
        if (!top || PY_STDLIB.has(top) || localTop.has(top) || set.has(`${top}.py`) || dirExists(set, top)) continue;
        const pip = PY_IMPORT_TO_PIP[top] || top;
        if (pyDecl.has(norm(pip)) || pyDecl.has(norm(top))) continue;
        const e = seen.get(pip) || { import: top, pip, usedIn: new Set() };
        e.usedIn.add(p);
        seen.set(pip, e);
      }
    }
    report.python.missing = [...seen.values()].map((e) => ({ import: e.import, pip: e.pip, usedIn: [...e.usedIn].slice(0, 4) }));
  }

  report.ok = !report.missingFiles.length && !report.node.missing.length && !report.python.missing.length && !report.warnings.length;
  return report;
}

const slug = (s) => String(s || 'app').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'app';

/**
 * The manifest changes that make the dependency list complete.
 * `versions`: { 'pkg': '1.2.3' } resolved from the registry by the caller (never guessed here).
 * Returns { files: [{ path, content }], summary: string[] }.
 */
export function planFixes(files, report, { versions = {}, projectName = 'app' } = {}) {
  const out = []; const summary = [];
  const pick = (name, prefix = '^') => (versions[name] ? `${prefix}${versions[name]}` : 'latest');

  if (report.node.missing.length) {
    const existing = typeof files['package.json'] === 'string' ? parseJson(files['package.json']) : null;
    if (files['package.json'] != null && !existing) {
      summary.push('package.json is not valid JSON, so it was left alone; fix it first.');
    } else {
      const pkg = existing ? { ...existing } : { name: slug(projectName), version: '1.0.0', private: true };
      pkg.dependencies = { ...(pkg.dependencies || {}) };
      pkg.devDependencies = { ...(pkg.devDependencies || {}) };
      const added = [];
      for (const m of report.node.missing) {
        const bucket = m.dev ? pkg.devDependencies : pkg.dependencies;
        bucket[m.name] = pick(m.name);
        added.push(`${m.name}@${bucket[m.name]}`);
      }
      if (!Object.keys(pkg.devDependencies).length) delete pkg.devDependencies;
      if (!Object.keys(pkg.dependencies).length) delete pkg.dependencies;
      if (!existing) {
        const scripts = inferScripts(files, report);
        if (Object.keys(scripts).length) pkg.scripts = scripts;
      }
      pkg.dependencies && (pkg.dependencies = sortKeys(pkg.dependencies));
      pkg.devDependencies && (pkg.devDependencies = sortKeys(pkg.devDependencies));
      out.push({ path: 'package.json', content: `${JSON.stringify(pkg, null, 2)}\n` });
      summary.push(existing ? `Added ${added.length} missing package${added.length === 1 ? '' : 's'} to package.json: ${added.join(', ')}` : `Created package.json with ${added.length} dependenc${added.length === 1 ? 'y' : 'ies'}: ${added.join(', ') || 'none needed'}`);
    }
  }

  if (report.python.missing.length && report.python.manifest !== 'pyproject.toml') {
    const lines = (typeof files['requirements.txt'] === 'string' ? files['requirements.txt'].replace(/\s+$/, '').split('\n') : []).filter((l, i, a) => !(l === '' && i === a.length - 1));
    const added = [];
    for (const m of report.python.missing) {
      const v = versions[`py:${m.pip}`];
      lines.push(v ? `${m.pip}==${v}` : m.pip);
      added.push(v ? `${m.pip}==${v}` : m.pip);
    }
    out.push({ path: 'requirements.txt', content: `${lines.join('\n')}\n` });
    summary.push(`${report.python.manifest ? 'Added to' : 'Created'} requirements.txt: ${added.join(', ')}`);
  } else if (report.python.missing.length) {
    summary.push(`pyproject.toml is missing ${report.python.missing.map((m) => m.pip).join(', ')}; add them to its dependencies.`);
  }
  return { files: out, summary };
}

function sortKeys(o) { return Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b))); }

/** Start scripts for a brand-new package.json, only when the right answer is unambiguous. */
function inferScripts(files, report) {
  const names = Object.keys(files);
  const missing = new Set(report.node.missing.map((m) => m.name));
  if (missing.has('vite') || names.some((p) => /^vite\.config\.[mc]?[jt]s$/.test(p))) return { dev: 'vite', build: 'vite build', preview: 'vite preview' };
  const entries = ['server.js', 'app.js', 'index.js', 'main.js'].filter((e) => names.includes(e));
  if (entries.length === 1) return { start: `node ${entries[0]}` };
  return {};
}

/** The message sent back to the coder for files that are referenced but were never written. */
export function missingFilesMessage(report) {
  const lines = report.missingFiles.slice(0, 20).map((m) => `- ${m.from} ${m.kind === 'asset' ? 'links to' : 'imports'} "${m.ref}", which does not exist`);
  return [
    'The app is INCOMPLETE: these files are referenced but were never written, so it cannot run:',
    ...lines,
    '',
    'Write every one of them now, as complete File: blocks with real working content (no stubs, no placeholders).',
    'Do not ask the user for them. Do not explain at length. Just deliver the missing files so the app runs.',
  ].join('\n');
}
