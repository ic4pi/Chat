/**
 * FileTree — three-zone left panel:
 *   1. Repo path input + Open button
 *   2. Collapsible directory tree (click a file = view it; ○/● = pin to LLM context)
 *   3. Active context list (files currently sent to the model)
 */

import { useState, useCallback, useEffect } from 'react';
import type { FileNode } from './types.js';

// Sandbox VMs take 15-30s to boot on first use — with no feedback that reads
// as a hang, not "working". Stage through real status text keyed off elapsed
// time so it's obvious progress is happening even though the backend only
// returns one response at the end (no streaming).
const BOOT_STAGES: [seconds: number, label: string][] = [
  [0,  'Starting…'],
  [3,  'Booting sandbox VM…'],
  [10, 'Installing Python…'],
  [18, 'Almost there…'],
  [30, 'Still going — first boot can take a minute…'],
];

function useStagedLabel(active: boolean, idleLabel: string) {
  const [label, setLabel] = useState(idleLabel);
  useEffect(() => {
    if (!active) {
      setLabel(idleLabel);
      return;
    }
    const start = Date.now();
    setLabel(BOOT_STAGES[0]![1]);
    const id = setInterval(() => {
      const elapsed = (Date.now() - start) / 1000;
      let current = BOOT_STAGES[0]![1];
      for (const [t, msg] of BOOT_STAGES) if (elapsed >= t) current = msg;
      setLabel(current);
    }, 1000);
    return () => clearInterval(id);
  }, [active, idleLabel]);
  return label;
}

const EXT_COLOR: Record<string, string> = {
  '.ts': '#5b8dee', '.tsx': '#5b8dee', '.js': '#FF2E63', '.jsx': '#FF2E63',
  '.py': '#89ddff', '.rb': '#ff6a6a', '.go': '#89ddff', '.rs': '#ff9b9b',
  '.json': '#c792ea', '.yaml': '#c792ea', '.yml': '#c792ea', '.toml': '#c792ea',
  '.md': '#34D399', '.sh': '#34D399', '.bash': '#34D399',
  '.css': '#89ddff', '.html': '#ff9b9b', '.sql': '#c792ea',
};

// ---------------------------------------------------------------------------
// TreeNode
// ---------------------------------------------------------------------------

function TreeNode({ node, depth, contextPaths, onViewFile, onTogglePin }: {
  node: FileNode;
  depth: number;
  contextPaths: Set<string>;
  onViewFile: (n: FileNode) => void;
  onTogglePin: (n: FileNode) => void;
}) {
  const [open, setOpen] = useState(depth < 2);

  if (node.type === 'dir') {
    return (
      <div>
        <div
          onClick={() => setOpen(o => !o)}
          style={{ display: 'flex', alignItems: 'center', gap: 4,
            padding: '2px 0 2px 4px', cursor: 'pointer', fontSize: 16,
            color: '#A39AA8', paddingLeft: 8 + depth * 14,
            userSelect: 'none', borderRadius: 3 }}
          onMouseEnter={e => (e.currentTarget.style.background = '#18151D')}
          onMouseLeave={e => (e.currentTarget.style.background = '')}
        >
          <span style={{ fontSize: 14, opacity: .6 }}>{open ? '▾' : '▸'}</span>
          <span>{node.name}</span>
        </div>
        {open && node.children?.map(c => (
          <TreeNode key={c.path} node={c} depth={depth + 1}
            contextPaths={contextPaths} onViewFile={onViewFile} onTogglePin={onTogglePin} />
        ))}
      </div>
    );
  }

  const inCtx = contextPaths.has(node.path);
  const color  = EXT_COLOR[node.ext ?? ''] ?? '#A39AA8';

  return (
    <div
      onClick={() => onViewFile(node)}
      data-testid="tree-file"
      title={`View ${node.path}`}
      style={{
        display: 'flex', alignItems: 'center', gap: 5,
        padding: '2px 4px 2px 0', paddingLeft: 8 + depth * 14,
        cursor: 'pointer', fontSize: 16, borderRadius: 3,
        background: inCtx ? 'rgba(212,255,63,.08)' : 'transparent',
        borderLeft: inCtx ? '2px solid #FF2E63' : '2px solid transparent',
      }}
      onMouseEnter={e => (e.currentTarget.style.background = inCtx ? 'rgba(212,255,63,.12)' : '#18151D')}
      onMouseLeave={e => (e.currentTarget.style.background = inCtx ? 'rgba(212,255,63,.08)' : '')}
    >
      <span style={{ color, fontSize: 14, fontWeight: 700, minWidth: 26,
        textAlign: 'right', opacity: .7 }}>
        {node.ext?.slice(1) ?? ''}
      </span>
      <span style={{ color: inCtx ? '#F2ECEF' : '#F2ECEF', flex: 1,
        overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {node.name}
      </span>
      <button type="button" data-testid="tree-pin"
        onClick={e => { e.stopPropagation(); onTogglePin(node); }}
        aria-label={inCtx ? `Unpin ${node.name} from context` : `Pin ${node.name} to context`}
        aria-pressed={inCtx}
        title={inCtx ? 'Pinned to the model — click to unpin' : 'Optional: pin to the model'}
        style={{ background: 'transparent', border: 'none', cursor: 'pointer', padding: '0 6px',
          minWidth: 24, minHeight: 24, fontFamily: 'inherit', fontSize: 14, lineHeight: 1,
          color: inCtx ? '#FF2E63' : '#756B7B', opacity: inCtx ? 1 : .7 }}>
        {inCtx ? '●' : '○'}
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// FileTree panel
// ---------------------------------------------------------------------------

interface Props {
  repoRoot:       string;
  /** The repo this project came from — shown in the address box so a restored project never looks empty. */
  repoUrl?:       string | null;
  tree:           FileNode[];
  totalFiles:     number;
  contextFiles:   Map<string, string>;
  loading:        boolean;
  error:          string | null;
  pythonReady?:   boolean | null;
  pythonDetail?:  string | null;
  rustReady?:     boolean | null;
  rustDetail?:    string | null;
  goReady?:       boolean | null;
  goDetail?:      string | null;
  onOpenRepo:     (path: string) => void;
  onStartBlank?:  () => void;
  /** Open a file in the viewer. */
  onViewFile:     (relPath: string) => void;
  onAddToContext: (relPath: string) => void;
  onRemoveFromContext: (relPath: string) => void;
  onClearContext: () => void;
}

export function FileTree({
  repoRoot, repoUrl, tree, totalFiles, contextFiles, loading, error,
  pythonReady, pythonDetail, rustReady, rustDetail, goReady, goDetail,
  onOpenRepo, onStartBlank, onViewFile, onAddToContext, onRemoveFromContext, onClearContext,
}: Props) {
  const [inputPath, setInputPath] = useState(repoUrl || repoRoot || '');
  // A project that comes back after a break (reconnected or rebuilt) puts its repo in the box.
  useEffect(() => { if (repoUrl) setInputPath(repoUrl); }, [repoUrl]);
  // Both buttons share one `loading` flag from the hook — track which one was
  // actually pressed so the staged status text doesn't animate on the other.
  const [pendingAction, setPendingAction] = useState<'open' | 'blank' | null>(null);
  useEffect(() => {
    if (!loading) setPendingAction(null);
  }, [loading]);
  // With a project open the clone box and "Start blank project" are put away: they made a connected
  // repo look unconnected. "Change" brings them back.
  const [changing, setChanging] = useState(false);
  useEffect(() => { setChanging(false); }, [repoRoot, repoUrl]);
  const connected = !!repoRoot && !loading && !error;
  const showOpenForm = !connected || changing;
  const connectedName = repoUrl
    ? repoUrl.replace(/^https?:\/\/(www\.)?github\.com\//i, '').replace(/\.git$/i, '')
    : 'Blank project (not on GitHub yet)';

  const handleOpen = useCallback(() => {
    const p = inputPath.trim();
    if (p) {
      setPendingAction('open');
      onOpenRepo(p);
    }
  }, [inputPath, onOpenRepo]);

  const handlePin = useCallback((node: FileNode) => {
    if (contextFiles.has(node.path)) onRemoveFromContext(node.path);
    else onAddToContext(node.path);
  }, [contextFiles, onAddToContext, onRemoveFromContext]);
  const handleView = useCallback((node: FileNode) => onViewFile(node.path), [onViewFile]);

  const contextPaths = new Set(contextFiles.keys());
  const blankLabel = useStagedLabel(loading && pendingAction === 'blank', 'Start blank project (no clone)');

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%',
      background: '#09080C', fontFamily: '"JetBrains Mono",ui-monospace,monospace' }}>

      {/* ── repo path input ── */}
      <div style={{ padding: '8px 10px', borderBottom: '1px solid #18151D', flexShrink: 0 }}>
        <div style={{ fontSize: 14, color: '#756B7B', letterSpacing: '0.1em',
          textTransform: 'uppercase', marginBottom: 6 }}>// project</div>
        {connected && !changing && (
          <div data-testid="project-connected" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ color: '#34D399', fontSize: 14 }}>●</span>
            <span style={{ flex: 1, minWidth: 0, fontSize: 15, color: '#F2ECEF', overflow: 'hidden',
              textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={repoUrl || connectedName}>{connectedName}</span>
            <button type="button" onClick={() => setChanging(true)} data-testid="project-change"
              style={{ background: 'transparent', color: '#A39AA8', border: '1px solid #2A2030', borderRadius: 4,
                padding: '2px 8px', cursor: 'pointer', fontFamily: 'inherit', fontSize: 14 }}>Change</button>
          </div>
        )}
        {showOpenForm && (<>
        <div style={{ display: 'flex', gap: 6 }}>
          <input
            value={inputPath}
            onChange={e => setInputPath(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && handleOpen()}
            placeholder="https://github.com/you/private-repo"
            title="Private repos use the GitHub token from Push (saved in this browser). Paste one there once, then Open works."
            style={{ flex: 1, minWidth: 0, background: '#100E14', color: '#F2ECEF',
              border: '1px solid #2A2030', borderRadius: 4, padding: '4px 8px',
              fontFamily: 'inherit', fontSize: 15, outline: 'none' }} />
          <button onClick={handleOpen} disabled={loading || !inputPath.trim()}
            style={{ background: inputPath.trim() ? '#FF2E63' : '#18151D',
              color: inputPath.trim() ? '#09080C' : '#3E3048',
              border: 'none', borderRadius: 4, padding: '4px 10px',
              cursor: inputPath.trim() ? 'pointer' : 'default',
              fontFamily: 'inherit', fontSize: 15, fontWeight: 700 }}>
            {loading ? '…' : 'Open'}
          </button>
        </div>
        {onStartBlank && (
          <button
            type="button"
            onClick={() => { setPendingAction('blank'); onStartBlank(); }}
            disabled={loading}
            style={{
              marginTop: 8, width: '100%',
              background: '#18151D', color: '#FF2E63',
              border: '1px solid rgba(52,211,153,.16)', borderRadius: 4,
              padding: '6px 10px', cursor: loading ? 'default' : 'pointer',
              fontFamily: 'inherit', fontSize: 15, fontWeight: 700,
            }}
          >
            {blankLabel}
          </button>
        )}
        </>)}
        {error && (
          <div style={{ marginTop: 5, fontSize: 15, color: '#ff6a6a' }}>✗ {error}</div>
        )}
        {pythonReady === false && (
          <div style={{
            marginTop: 5, fontSize: 14, lineHeight: 1.4,
            color: pythonReady ? '#34D399' : '#ff6a6a',
          }}>
            {pythonReady ? '●' : '✗'} Python {pythonReady ? 'ready' : 'missing'}
            {pythonDetail ? ` — ${pythonDetail.slice(0, 80)}` : ''}
          </div>
        )}
        {rustReady === false && (
          <div style={{
            marginTop: 3, fontSize: 14, lineHeight: 1.4,
            color: rustReady ? '#34D399' : '#ff6a6a',
          }}>
            {rustReady ? '●' : '✗'} Rust {rustReady ? 'ready' : 'missing'}
            {rustDetail ? ` — ${rustDetail.slice(0, 80)}` : ''}
          </div>
        )}
        {goReady === false && (
          <div style={{
            marginTop: 3, fontSize: 14, lineHeight: 1.4,
            color: goReady ? '#34D399' : '#ff6a6a',
          }}>
            {goReady ? '●' : '✗'} Go {goReady ? 'ready' : 'missing'}
            {goDetail ? ` — ${goDetail.slice(0, 80)}` : ''}
          </div>
        )}
        {repoRoot && !loading && (
          <div style={{ marginTop: 4, fontSize: 14, color: '#756B7B' }}>
            {totalFiles} files
          </div>
        )}
      </div>

      {/* ── file tree ── */}
      <div style={{ flex: 1, overflowY: 'auto', padding: '4px 0' }}>
        {tree.map(node => (
          <TreeNode key={node.path} node={node} depth={0}
            contextPaths={contextPaths} onViewFile={handleView} onTogglePin={handlePin} />
        ))}
      </div>

      {/* ── optional pinned files (advanced; auto-pick does the real work) ── */}
      {contextFiles.size > 0 && (
        <div style={{ borderTop: '1px solid #18151D', padding: '8px 10px', flexShrink: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center',
            justifyContent: 'space-between', marginBottom: 5 }}>
            <span style={{ fontSize: 14, color: '#FF2E63', letterSpacing: '0.08em',
              textTransform: 'uppercase' }}>
              Pinned ({contextFiles.size})
            </span>
            <button onClick={onClearContext}
              style={{ background: 'transparent', color: '#756B7B', border: 'none',
                fontSize: 14, cursor: 'pointer', padding: 0 }}>
              clear
            </button>
          </div>
          {[...contextFiles.keys()].map(p => (
            <div key={p} style={{ display: 'flex', alignItems: 'center',
              justifyContent: 'space-between', padding: '2px 0', gap: 6 }}>
              <span style={{ fontSize: 14, color: '#A39AA8', flex: 1,
                overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                title={p}>{p.split('/').pop()}</span>
              <button onClick={() => onRemoveFromContext(p)}
                style={{ background: 'transparent', color: '#756B7B', border: 'none',
                  fontSize: 15, cursor: 'pointer', padding: 0, lineHeight: 1 }}>×</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
