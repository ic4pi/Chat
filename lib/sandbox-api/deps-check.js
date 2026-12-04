/**
 * POST /api/deps-check
 * Body: { fix?: boolean, projectName?: string }
 *
 * Reads the project the Code Space just wrote, finds what it needs but never got — files it imports or links
 * to that do not exist, and packages it uses that no manifest declares — and, with `fix`, writes the
 * package.json / requirements.txt that was missing (versions looked up from npm / PyPI, "latest" when the
 * lookup fails). The analysis itself is lib/code-completeness.js; this file only gathers the files and writes
 * the manifest.
 *
 * Returns { report, written: [paths], summary: [lines], message } where `message` is the text to send back to
 * the coder when files are missing ('' when the app is complete).
 */

import { requireSession, REPO_DIR } from '../sandbox-session.js';
import { analyzeProject, planFixes, missingFilesMessage } from '../code-completeness.js';

const TEXT_EXT = 'js|mjs|cjs|jsx|ts|tsx|html|htm|css|py|txt|toml|json';
const MAX_FILES = 600;
const SKIP_DIRS = ['node_modules', '.git', 'dist', 'build', '.next', '.nuxt', '.svelte-kit', 'venv', '.venv', '__pycache__', 'coverage', '.cache', 'out', 'target'];
const SPLIT = '\n@@@FILE ';

/** One shell command: every project file path; text files followed by their contents. */
function gatherScript() {
  const prune = SKIP_DIRS.map((d) => `-name ${d}`).join(' -o ');
  return [
    `cd ${REPO_DIR} || exit 0`,
    `find . \\( ${prune} \\) -prune -o -type f -size -400k -print 2>/dev/null | head -${MAX_FILES} | while IFS= read -r f; do`,
    `  case "$f" in`,
    `    ./package-lock.json|./yarn.lock|./pnpm-lock.yaml) printf '${SPLIT.replace(/\n/g, '\\n')}%s\\n' "\${f#./}";;`,
    `    *.@(${TEXT_EXT})) printf '${SPLIT.replace(/\n/g, '\\n')}%s\\n' "\${f#./}"; cat "$f";;`,
    `    *) printf '${SPLIT.replace(/\n/g, '\\n')}%s\\n' "\${f#./}";;`,
    `  esac`,
    `done`,
  ].join('\n');
}

export function parseGathered(out) {
  const files = {};
  for (const chunk of String(out || '').split(SPLIT).slice(1)) {
    const nl = chunk.indexOf('\n');
    const path = nl === -1 ? chunk.trim() : chunk.slice(0, nl).trim();
    if (!path) continue;
    files[path] = nl === -1 ? '' : chunk.slice(nl + 1);
  }
  return files;
}

const SAFE_NPM = /^(?:@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/i;
const SAFE_PIP = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** Latest published versions, looked up in one shell command. Anything that fails is simply left out. */
async function lookupVersions(sandbox, report) {
  const npm = report.node.missing.map((m) => m.name).filter((n) => SAFE_NPM.test(n)).slice(0, 40);
  const pip = report.python.missing.map((m) => m.pip).filter((n) => SAFE_PIP.test(n)).slice(0, 40);
  if (!npm.length && !pip.length) return {};
  const lines = [];
  for (const n of npm) lines.push(`v=$(timeout 12 npm view "${n}" version 2>/dev/null | tail -1); [ -n "$v" ] && echo "npm ${n} $v"`);
  for (const n of pip) {
    lines.push(`v=$(timeout 10 curl -fsS "https://pypi.org/pypi/${n}/json" 2>/dev/null | grep -o '"version": *"[^"]*"' | head -1 | sed 's/.*"\\([^"]*\\)"$/\\1/'); [ -n "$v" ] && echo "pip ${n} $v"`);
  }
  const versions = {};
  try {
    const r = await sandbox.runCommand({ cmd: 'bash', args: ['-lc', `(${lines.join('; ')}; true)`] });
    for (const line of String(await r.stdout()).split('\n')) {
      const m = line.match(/^(npm|pip) (\S+) (\S+)$/);
      if (!m) continue;
      versions[m[1] === 'pip' ? `py:${m[2]}` : m[2]] = m[3];
    }
  } catch { /* offline or no npm: manifests fall back to "latest" */ }
  return versions;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  res.setHeader('Access-Control-Allow-Origin', '*');

  const { fix, projectName } = req.body || {};
  try {
    const sandbox = await requireSession(req);
    const gathered = await sandbox.runCommand({ cmd: 'bash', args: ['-O', 'extglob', '-c', gatherScript()] });
    const files = parseGathered(await gathered.stdout());
    const report = analyzeProject(files);
    const message = report.missingFiles.length ? missingFilesMessage(report) : '';

    let written = [];
    let summary = [];
    if (fix && (report.node.missing.length || report.python.missing.length)) {
      const versions = await lookupVersions(sandbox, report);
      const plan = planFixes(files, report, { versions, projectName: typeof projectName === 'string' ? projectName : undefined });
      for (const f of plan.files) {
        await sandbox.writeFiles([{ path: `${REPO_DIR}/${f.path}`, content: Buffer.from(f.content, 'utf8') }]);
        written.push(f.path);
      }
      summary = plan.summary;
    }
    return res.status(200).json({ report, written, summary, message });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}
