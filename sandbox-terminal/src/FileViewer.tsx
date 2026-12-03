/**
 * FileViewer — read-only full-screen sheet for one project file.
 * Opened by clicking a file in the tree. Pinning to the model is a separate,
 * optional button; viewing never changes what the model sees.
 */
import { useEffect, useMemo, useState, useCallback } from 'react';
import { downloadTextFile } from './downloadFile.js';

const MAX_LINES = 5000;

interface Props {
  path: string;
  pinned: boolean;
  readFile: (relPath: string) => Promise<string>;
  onTogglePin: (relPath: string) => void;
  onClose: () => void;
}

export function FileViewer({ path, pinned, readFile, onTogglePin, onClose }: Props) {
  const [content, setContent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setContent(null);
    setError(null);
    readFile(path)
      .then(text => { if (!cancelled) setContent(text); })
      .catch((err: unknown) => { if (!cancelled) setError(err instanceof Error ? err.message : 'Could not read this file.'); });
    return () => { cancelled = true; };
  }, [path, readFile]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const { lines, hidden } = useMemo(() => {
    if (content === null) return { lines: [] as string[], hidden: 0 };
    const all = content.split('\n');
    return { lines: all.slice(0, MAX_LINES), hidden: Math.max(0, all.length - MAX_LINES) };
  }, [content]);

  const copy = useCallback(() => {
    if (content === null) return;
    void navigator.clipboard?.writeText(content).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    }).catch(() => { /* clipboard blocked: nothing to do */ });
  }, [content]);

  const btn = {
    background: '#18151D', color: '#F2ECEF', border: '1px solid #2A2030', borderRadius: 4,
    padding: '6px 12px', minHeight: 44, cursor: 'pointer', fontFamily: 'inherit', fontSize: 15,
  } as const;
  const gutterWidth = `${String(lines.length || 1).length + 1}ch`;

  return (
    <div role="dialog" aria-modal="true" aria-label={`File ${path}`} data-testid="file-viewer"
      style={{ position: 'fixed', inset: 0, zIndex: 50, background: '#09080C', display: 'flex',
        flexDirection: 'column', fontFamily: '"JetBrains Mono",ui-monospace,monospace' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', flexShrink: 0,
        padding: '8px max(12px, env(safe-area-inset-right)) 8px max(12px, env(safe-area-inset-left))',
        borderBottom: '1px solid #18151D' }}>
        <span data-testid="file-viewer-path" title={path} style={{ flex: '1 1 160px', minWidth: 0, color: '#F2ECEF',
          fontSize: 16, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{path}</span>
        <button type="button" onClick={copy} disabled={content === null} style={btn}>{copied ? 'Copied' : 'Copy'}</button>
        <button type="button" onClick={() => content !== null && downloadTextFile(path, content)}
          disabled={content === null} style={btn}>Download</button>
        <button type="button" data-testid="file-viewer-pin" onClick={() => onTogglePin(path)} aria-pressed={pinned}
          title="Pinned files are always sent to the model with your messages"
          style={{ ...btn, color: pinned ? '#FF2E63' : '#F2ECEF', borderColor: pinned ? '#D81E4E' : '#2A2030' }}>
          {pinned ? '● Pinned' : '○ Pin to model'}
        </button>
        <button type="button" data-testid="file-viewer-close" onClick={onClose} aria-label="Close file viewer"
          style={{ ...btn, minWidth: 44 }}>×</button>
      </div>

      <div style={{ flex: 1, overflow: 'auto', WebkitOverflowScrolling: 'touch' }}>
        {content === null && !error && <div style={{ padding: 16, color: '#756B7B', fontSize: 15 }}>Loading…</div>}
        {error && <div data-testid="file-viewer-error" style={{ padding: 16, color: '#ff6a6a', fontSize: 15 }}>✗ {error}</div>}
        {content !== null && content === '' && <div style={{ padding: 16, color: '#756B7B', fontSize: 15 }}>This file is empty.</div>}
        {content !== null && content !== '' && (
          <pre data-testid="file-viewer-body" style={{ margin: 0, padding: '8px 0', fontSize: 14, lineHeight: 1.5,
            color: '#D9D2DD', tabSize: 2, width: 'max-content', minWidth: '100%' }}>
            {lines.map((line, i) => (
              <div key={i} style={{ display: 'flex' }}>
                <span aria-hidden="true" style={{ flex: `0 0 ${gutterWidth}`, textAlign: 'right', paddingRight: 12,
                  paddingLeft: 8, color: '#4A3F52', userSelect: 'none', position: 'sticky', left: 0, background: '#09080C' }}>{i + 1}</span>
                <span style={{ whiteSpace: 'pre', paddingRight: 16 }}>{line || ' '}</span>
              </div>
            ))}
            {hidden > 0 && (
              <div style={{ padding: '8px 16px', color: '#756B7B' }}>… {hidden.toLocaleString()} more lines not shown. Use Download for the whole file.</div>
            )}
          </pre>
        )}
      </div>
    </div>
  );
}
