// Stand-in for @vercel/sandbox: runs everything inside this container.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const ROOT = '/vercel/sandbox';
const ID_FILE = `${ROOT}/.session`;
const PORTS = (process.env.PREVIEW_PORTS || '3000').split(',').map(Number);

function start({ cmd, args = [], cwd, env, detached }) {
  const child = spawn(cmd, args, {
    cwd: cwd || ROOT,
    env: { ...process.env, ...env },
    detached: true, // own process group, so kill() also stops its children
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const chunks = [];
  let wake = () => {};
  let exitCode = null;
  const push = (stream) => (data) => { chunks.push({ stream, data: String(data) }); wake(); };
  child.stdout.on('data', push('stdout'));
  child.stderr.on('data', push('stderr'));
  const done = new Promise((resolve) => {
    const finish = (code) => { if (exitCode === null) { exitCode = code; wake(); resolve(); } };
    child.on('error', (e) => { push('stderr')(e.message); finish(127); });
    // 'exit' plus a short grace: a backgrounded server can hold the pipes open forever.
    child.on('exit', (c) => { const t = setTimeout(() => finish(c ?? 1), 500); child.on('close', () => { clearTimeout(t); finish(c ?? 1); }); });
  });
  const text = (s) => chunks.filter((c) => c.stream === s).map((c) => c.data).join('');
  const result = {
    get exitCode() { return exitCode; },
    stdout: async () => { if (!detached) return text('stdout'); await done; return text('stdout'); },
    stderr: async () => { if (!detached) return text('stderr'); await done; return text('stderr'); },
    wait: async () => { await done; return result; },
    kill: async (signal = 'SIGTERM') => { try { process.kill(-child.pid, signal); } catch { /* already gone */ } },
    async *logs({ signal } = {}) {
      let i = 0;
      const onAbort = () => wake();
      signal?.addEventListener('abort', onAbort);
      try {
        for (;;) {
          if (signal?.aborted) throw signal.reason;
          if (i < chunks.length) { yield chunks[i++]; continue; }
          if (exitCode !== null) return;
          await new Promise((r) => { wake = r; });
        }
      } finally { signal?.removeEventListener('abort', onAbort); }
    },
  };
  return detached ? result : done.then(() => result);
}

function make(name) {
  return {
    name,
    routes: PORTS.map((port) => ({ port })),
    runCommand: async (opts) => start(opts),
    writeFiles: async (files) => {
      for (const f of files) {
        const p = path.resolve(ROOT, f.path);
        await fs.mkdir(path.dirname(p), { recursive: true });
        await fs.writeFile(p, f.content);
      }
    },
    // 127.0.0.1, not localhost: keeps previewed apps away from the Deviant login cookie.
    domain: (port) => `http://127.0.0.1:${port}`,
    update: async () => {},
    extendTimeout: async () => {},
  };
}

export const Sandbox = {
  async create() {
    await fs.mkdir(ROOT, { recursive: true });
    // A new project never deletes the last one: move it aside.
    const repo = `${ROOT}/repo`;
    if (await fs.stat(repo).catch(() => null)) {
      await fs.mkdir(`${ROOT}/old`, { recursive: true });
      await fs.rename(repo, `${ROOT}/old/${Date.now()}`);
    }
    const name = `local-${randomUUID().slice(0, 8)}`;
    await fs.writeFile(ID_FILE, name);
    return make(name);
  },
  async get({ name }) {
    const current = (await fs.readFile(ID_FILE, 'utf8').catch(() => '')).trim();
    if (name !== current) throw new Error('no such local session');
    return make(name);
  },
};
