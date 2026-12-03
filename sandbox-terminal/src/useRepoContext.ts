/**
 * useRepoContext — manages which files from the repo are loaded into LLM context.
 *
 * Owns:
 *   - repoRoot: the absolute path the user entered
 *   - fileTree: the tree returned from GET /files
 *   - contextFiles: Map<relativePath, content> — files the model will see
 *   - pendingChanges: files the LLM wants to write back to disk
 */

import { useState, useCallback } from 'react';
import type { FileNode } from './types.js';
import { isJunkContextPath, MAX_FILE_CHARS, truncateForContext } from './contextBudget.js';
import type { FileEdit } from './agentParse.js';

const API_URL =
  (import.meta.env['VITE_API_URL'] as string | undefined) ?? 'http://localhost:3001';

/**
 * The GitHub PAT the push panel already keeps in this browser, if there is one.
 * Sent to /api/init-repo so a private repo can be cloned — the same token the
 * push path sends, to the same origin, and never persisted server-side.
 */
/** "github.com/owner/repo" and "owner/repo" mean the GitHub URL, not a local path. */
export function normalizeRepoInput(input: string): string {
  const t = input.trim();
  if (/^https?:\/\/|^git@/.test(t)) return t;
  if (/^(?:www\.)?github\.com\//i.test(t)) return `https://${t.replace(/^www\./i, '')}`;
  if (/^[\w.-]+\/[\w.-]+$/.test(t) && !t.startsWith('.') && !t.startsWith('/')) return `https://github.com/${t}`;
  return t;
}

function savedGitHubToken(): string | undefined {
  try {
    const saved =
      localStorage.getItem('gh_push_token') || sessionStorage.getItem('gh_push_token');
    return saved?.trim() || undefined;
  } catch {
    return undefined; // private mode / storage blocked
  }
}

export interface PendingChange {
  path:    string;
  content: string;
  /** content currently on disk (undefined = new file) */
  original?: string;
  /** Unapplied Edit: block metadata — present only for entries not yet resolved to full content. */
  edit?: FileEdit;
  /** Set when applying an Edit: block failed (e.g. SEARCH text not found). Never written when set. */
  applyError?: string;
}

export interface RepoContextState {
  root:           string;
  sandboxId:      string | null;   // Vercel Sandbox session name (null when local)
  isRemote:       boolean;         // true = GitHub URL opened via /api/init-repo
  /** Original GitHub/git URL the user opened (for push). */
  repoUrl:        string | null;
  tree:           FileNode[];
  totalFiles:     number;
  contextFiles:   Map<string, string>;   // relPath → content
  pendingChanges: PendingChange[];
  loading:        boolean;
  error:          string | null;
  pythonReady:    boolean | null;
  pythonDetail:   string | null;
  rustReady:      boolean | null;
  rustDetail:     string | null;
  goReady:        boolean | null;
  goDetail:       string | null;
  /** Every file the agent wrote this session, path → content. Saved with the
   *  session so the work survives the sandbox VM expiring. */
  snapshot:       Record<string, string>;
}

/** Keep the saved copy small enough for browser storage. */
const SNAPSHOT_MAX_FILE = 300_000;
const SNAPSHOT_MAX_TOTAL = 1_000_000;

export type RestoreOutcome =
  | { kind: 'reconnected' }
  | { kind: 'rebuilt'; restored: number; failed: string[] }
  | { kind: 'failed'; error: string };

export interface RepoContextActions {
  /** Resolves to the sandbox id it opened, or null when it failed. */
  openRepo:        (rootPathOrUrl: string) => Promise<string | null>;
  /** Start an empty sandbox project — no GitHub clone required. */
  startBlankProject: (name?: string) => Promise<string | null>;
  /** Reopen a saved project: reconnect if its sandbox is alive, else rebuild
   *  it (clone or blank) and rewrite the saved files. */
  restoreProject:  (saved: { sandboxId: string | null; repoUrl: string | null; files?: Record<string, string> }) => Promise<RestoreOutcome>;

  addToContext:    (relPath: string, opts?: { force?: boolean })  => Promise<void>;
  /** Read one file's full text from the project, for viewing (not sent to the model). */
  readFile:        (relPath: string) => Promise<string>;
  /** Inject an uploaded / pasted file into model context (not from the repo tree). */
  injectContextFile: (relPath: string, content: string) => void;
  removeFromContext: (relPath: string) => void;
  clearContext:    () => void;
  setPendingChanges: (changes: PendingChange[]) => void;
  /** Write pending (or explicitly provided) changes to disk/sandbox. */
  applyChanges:    (files?: PendingChange[]) => Promise<{ path: string; ok: boolean; error?: string }[]>;
  clearChanges:    () => void;
  /** Drop the open project entirely (tree, sandbox, context) — for starting a new code space. */
  resetProject:    () => void;
}

export function useRepoContext(): RepoContextState & RepoContextActions {
  const [root,           setRoot]           = useState('');
  const [sandboxId,      setSandboxId]      = useState<string | null>(null);
  const [isRemote,       setIsRemote]       = useState(false);
  const [repoUrl,        setRepoUrl]        = useState<string | null>(null);
  const [tree,           setTree]           = useState<FileNode[]>([]);
  const [totalFiles,     setTotalFiles]     = useState(0);
  const [contextFiles,   setContextFiles]   = useState<Map<string, string>>(new Map());
  const [pendingChanges, setPendingChanges] = useState<PendingChange[]>([]);
  const [loading,        setLoading]        = useState(false);
  const [error,          setError]          = useState<string | null>(null);
  const [pythonReady,    setPythonReady]    = useState<boolean | null>(null);
  const [pythonDetail,   setPythonDetail]   = useState<string | null>(null);
  const [rustReady,      setRustReady]      = useState<boolean | null>(null);
  const [rustDetail,     setRustDetail]     = useState<string | null>(null);
  const [goReady,        setGoReady]        = useState<boolean | null>(null);
  const [goDetail,       setGoDetail]       = useState<string | null>(null);
  const [snapshot,       setSnapshot]       = useState<Record<string, string>>({});

  /** Build fetch headers — adds X-Sandbox-Session when we have a remote session */
  const sessionHeaders = useCallback((extra?: Record<string, string>): Record<string, string> => {
    const h: Record<string, string> = { 'Content-Type': 'application/json', ...(extra ?? {}) };
    if (sandboxId) h['X-Sandbox-Session'] = sandboxId;
    return h;
  }, [sandboxId]);

  /** Apply toolchain readiness from init-repo / init-blank JSON. */
  const applyStackStatus = useCallback((data: {
    python?: { ready?: boolean; already?: boolean; detail?: string; error?: string };
    rust?: { ready?: boolean; already?: boolean; detail?: string; error?: string };
    go?: { ready?: boolean; already?: boolean; detail?: string; error?: string };
  }) => {
    if (data.python) {
      setPythonReady(!!data.python.ready);
      setPythonDetail(
        data.python.ready
          ? (data.python.detail || (data.python.already ? 'Python already installed' : 'Python + pip ready'))
          : (data.python.error || 'Python install failed'),
      );
    } else {
      setPythonReady(null);
      setPythonDetail(null);
    }
    if (data.rust) {
      setRustReady(!!data.rust.ready);
      setRustDetail(
        data.rust.ready
          ? (data.rust.detail || (data.rust.already ? 'Rust already installed' : 'rustc + cargo ready'))
          : (data.rust.error || 'Rust install failed'),
      );
    } else {
      setRustReady(null);
      setRustDetail(null);
    }
    if (data.go) {
      setGoReady(!!data.go.ready);
      setGoDetail(
        data.go.ready
          ? (data.go.detail || (data.go.already ? 'Go already installed' : 'go toolchain ready'))
          : (data.go.error || 'Go install failed'),
      );
    } else {
      setGoReady(null);
      setGoDetail(null);
    }
  }, []);

  const openRepo = useCallback(async (rawInput: string) => {
    const rootPathOrUrl = normalizeRepoInput(rawInput);
    setLoading(true);
    setError(null);
    setTree([]);
    setContextFiles(new Map());
    setPendingChanges([]);

    const isGitUrl = /^https?:\/\/|^git@/.test(rootPathOrUrl);

    try {
      if (isGitUrl) {
        // Remote mode: clone into Vercel Sandbox via /api/init-repo
        const res = await fetch(`${API_URL}/init-repo`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json',
            ...(sandboxId ? { 'X-Sandbox-Session': sandboxId } : {}) },
          // Private repos cannot be cloned anonymously, and a sandbox has no
          // terminal to be asked for a password at — so reuse the saved token.
          body: JSON.stringify({ url: rootPathOrUrl, sandboxId, token: savedGitHubToken() }),
        });
        const data = await res.json() as {
          sandboxId?: string; repoDir?: string;
          tree?: FileNode[]; totalFiles?: number; error?: string;
          python?: { ready?: boolean; already?: boolean; detail?: string; error?: string };
          rust?: { ready?: boolean; already?: boolean; detail?: string; error?: string };
          go?: { ready?: boolean; already?: boolean; detail?: string; error?: string };
        };
        if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
        setSandboxId(data.sandboxId ?? null);
        setIsRemote(true);
        setRepoUrl(rootPathOrUrl);
        setRoot(data.repoDir ?? rootPathOrUrl);
        setTree(data.tree ?? []);
        setTotalFiles(data.totalFiles ?? 0);
        applyStackStatus(data);
        return data.sandboxId ?? null;
      } else {
        // Local mode: direct /files endpoint on sandbox-runner
        setSandboxId(null);
        setIsRemote(false);
        setRepoUrl(null);
        const res = await fetch(`${API_URL}/files?root=${encodeURIComponent(rootPathOrUrl)}`);
        const data = await res.json() as { tree?: FileNode[]; totalFiles?: number; error?: string };
        if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
        setRoot(rootPathOrUrl);
        setTree(data.tree ?? []);
        setTotalFiles(data.totalFiles ?? 0);
        return null;
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
      return null;
    } finally {
      setLoading(false);
    }
  }, [sandboxId, applyStackStatus]);

  const startBlankProject = useCallback(async (name?: string) => {
    setLoading(true);
    setError(null);
    setTree([]);
    setContextFiles(new Map());
    setPendingChanges([]);

    try {
      const res = await fetch(`${API_URL}/init-blank`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(sandboxId ? { 'X-Sandbox-Session': sandboxId } : {}),
        },
        body: JSON.stringify({ sandboxId, name: name || 'untitled-project' }),
      });
      const data = await res.json() as {
        sandboxId?: string; repoDir?: string;
        tree?: FileNode[]; totalFiles?: number; error?: string;
        python?: { ready?: boolean; already?: boolean; detail?: string; error?: string };
        rust?: { ready?: boolean; already?: boolean; detail?: string; error?: string };
        go?: { ready?: boolean; already?: boolean; detail?: string; error?: string };
      };
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      setSandboxId(data.sandboxId ?? null);
      setIsRemote(true);
      setRepoUrl(null); // blank — no remote until they add one / push elsewhere
      setRoot(data.repoDir ?? 'blank');
      setTree(data.tree ?? []);
      setTotalFiles(data.totalFiles ?? 0);
      applyStackStatus(data);
      return data.sandboxId ?? null;
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
      return null;
    } finally {
      setLoading(false);
    }
  }, [sandboxId, applyStackStatus]);

  const refreshTree = useCallback(async (sid: string) => {
    const res = await fetch(`${API_URL}/files`, { headers: { 'X-Sandbox-Session': sid } });
    const data = await res.json().catch(() => ({})) as { root?: string; tree?: FileNode[]; totalFiles?: number; error?: string };
    if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
    setRoot(data.root ?? '/vercel/sandbox/repo');
    setTree(data.tree ?? []);
    setTotalFiles(data.totalFiles ?? 0);
  }, []);

  const restoreProject = useCallback(async (saved: {
    sandboxId: string | null; repoUrl: string | null; files?: Record<string, string>;
  }): Promise<RestoreOutcome> => {
    const files = saved.files ?? {};
    setSnapshot(files);
    // Still alive? Then nothing was lost — just reconnect.
    if (saved.sandboxId) {
      try {
        await refreshTree(saved.sandboxId);
        setSandboxId(saved.sandboxId);
        setIsRemote(true);
        setRepoUrl(saved.repoUrl);
        return { kind: 'reconnected' };
      } catch { /* expired — rebuild below */ }
    }
    if (!saved.repoUrl && !Object.keys(files).length) return { kind: 'failed', error: 'nothing saved to restore' };

    const sid = saved.repoUrl ? await openRepo(saved.repoUrl) : await startBlankProject('restored-project');
    if (!sid) return { kind: 'failed', error: 'could not start a new sandbox' };
    const paths = Object.keys(files);
    if (!paths.length) return { kind: 'rebuilt', restored: 0, failed: [] };
    try {
      const res = await fetch(`${API_URL}/write-files`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Sandbox-Session': sid },
        body: JSON.stringify({ files: paths.map(path => ({ path, content: files[path] })) }),
      });
      const data = await res.json().catch(() => ({})) as { results?: Array<{ path: string; written: boolean }> };
      const ok = new Set((data.results ?? []).filter(r => r.written).map(r => r.path));
      await refreshTree(sid).catch(() => {});
      return { kind: 'rebuilt', restored: ok.size, failed: paths.filter(p => !ok.has(p)) };
    } catch (err: unknown) {
      return { kind: 'failed', error: err instanceof Error ? err.message : String(err) };
    }
  }, [openRepo, startBlankProject, refreshTree]);

  const addToContext = useCallback(async (relPath: string, opts?: { force?: boolean }) => {
    // force=true reloads from disk after a write — otherwise the model keeps
    // seeing the pre-edit version while tests already run against the new file.
    if (!opts?.force && contextFiles.has(relPath)) return;
    // Never load hashed bundles / dist into the model prompt.
    if (isJunkContextPath(relPath)) {
      console.warn('addToContext skipped junk path:', relPath);
      return;
    }
    try {
      const headers = sandboxId ? { 'X-Sandbox-Session': sandboxId } : undefined;
      const url = sandboxId
        ? `${API_URL}/file?path=${encodeURIComponent(relPath)}`
        : `${API_URL}/file?root=${encodeURIComponent(root)}&path=${encodeURIComponent(relPath)}`;
      const res = await fetch(url, { headers });
      const data = await res.json() as { content?: string; error?: string };
      if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
      const raw = data.content ?? '';
      // Refuse absurd payloads entirely (minified 400KB+ bundles).
      if (raw.length > MAX_FILE_CHARS * 3) {
        console.warn('addToContext skipped oversized file:', relPath, raw.length);
        return;
      }
      setContextFiles(m => new Map(m).set(relPath, truncateForContext(raw)));
    } catch (err: unknown) {
      console.error('addToContext failed:', err);
    }
  }, [root, sandboxId, contextFiles]);

  const readFile = useCallback(async (relPath: string): Promise<string> => {
    const headers = sandboxId ? { 'X-Sandbox-Session': sandboxId } : undefined;
    const url = sandboxId
      ? `${API_URL}/file?path=${encodeURIComponent(relPath)}`
      : `${API_URL}/file?root=${encodeURIComponent(root)}&path=${encodeURIComponent(relPath)}`;
    const res = await fetch(url, { headers });
    const data = await res.json() as { content?: string; error?: string };
    if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
    return data.content ?? '';
  }, [root, sandboxId]);

  const injectContextFile = useCallback((relPath: string, content: string) => {
    const path = relPath.startsWith('uploads/') ? relPath : `uploads/${relPath}`;
    setContextFiles(m => new Map(m).set(path, truncateForContext(content)));
  }, []);

  const removeFromContext = useCallback((relPath: string) => {
    setContextFiles(m => { const n = new Map(m); n.delete(relPath); return n; });
  }, []);

  const clearContext = useCallback(() => setContextFiles(new Map()), []);

  const applyChanges = useCallback(async (files?: PendingChange[]) => {
    // Prefer an explicit list — callers that just received model output must
    // not wait on React state (pendingChanges) or they race and write nothing.
    const all = files ?? pendingChanges;
    if (!all.length) return [];

    // Entries where an Edit: block failed to apply (e.g. SEARCH text not
    // found) never get written — surface them as failures alongside the
    // real write results instead of silently dropping or writing stale content.
    const preFailed = all.filter(c => c.applyError);
    const toWrite = all.filter(c => !c.applyError);
    const preFailedResults = preFailed.map(c => ({ path: c.path, ok: false, error: c.applyError }));

    if (!toWrite.length) return preFailedResults;

    const body = sandboxId
      ? { files: toWrite.map(c => ({ path: c.path, content: c.content })) }
      : { root, files: toWrite.map(c => ({ path: c.path, content: c.content })) };

    const res = await fetch(`${API_URL}/write-files`, {
      method: 'POST',
      headers: sessionHeaders(),
      body: JSON.stringify(body),
    });
    const data = await res.json() as { results: Array<{ path: string; written: boolean; error?: string }> };
    const results = (data.results ?? []).map(r => ({ path: r.path, ok: r.written, error: r.error }));
    const written = new Set(results.filter(r => r.ok).map(r => r.path));
    if (written.size > 0) {
      setSnapshot(prev => {
        const next = { ...prev };
        for (const c of toWrite) {
          if (!written.has(c.path)) continue;
          delete next[c.path]; // re-insert so the newest write is kept last
          if (c.content.length <= SNAPSHOT_MAX_FILE) next[c.path] = c.content;
        }
        // Over budget: drop the files written longest ago.
        let total = Object.values(next).reduce((n, v) => n + v.length, 0);
        for (const k of Object.keys(next)) {
          if (total <= SNAPSHOT_MAX_TOTAL) break;
          total -= next[k].length;
          delete next[k];
        }
        return next;
      });
    }
    // Immediately refresh open-context entries with the bytes we just wrote.
    // Re-fetch alone used to no-op when the path was already in the Map.
    if (written.size > 0) {
      setContextFiles(m => {
        let changed = false;
        const n = new Map(m);
        for (const c of toWrite) {
          if (!written.has(c.path) || !n.has(c.path)) continue;
          n.set(c.path, truncateForContext(c.content));
          changed = true;
        }
        return changed ? n : m;
      });
      for (const p of written) {
        if (contextFiles.has(p)) await addToContext(p, { force: true });
      }
    }
    return [...results, ...preFailedResults];
  }, [root, sandboxId, pendingChanges, contextFiles, sessionHeaders, addToContext]);

  const clearChanges = useCallback(() => setPendingChanges([]), []);

  const resetProject = useCallback(() => {
    setRoot('');
    setSandboxId(null);
    setIsRemote(false);
    setRepoUrl(null);
    setTree([]);
    setTotalFiles(0);
    setContextFiles(new Map());
    setPendingChanges([]);
    setError(null);
    setLoading(false);
    setPythonReady(null); setPythonDetail(null);
    setRustReady(null); setRustDetail(null);
    setGoReady(null); setGoDetail(null);
    setSnapshot({});
  }, []);

  return {
    root, sandboxId, isRemote, repoUrl, tree, totalFiles,
    contextFiles, pendingChanges, loading, error,
    pythonReady, pythonDetail,
    rustReady, rustDetail,
    goReady, goDetail, snapshot,
    openRepo, startBlankProject, restoreProject,
    addToContext, readFile, injectContextFile, removeFromContext, clearContext,
    setPendingChanges, applyChanges, clearChanges, resetProject,
  };
}
