import { useMemo, useState } from 'react';
import { readZip, readZipEntry, type ZipArchive, type ZipEntry } from '@doc-preview/core';
import type { RendererProps } from '../types';
import { DocViewer } from '../DocViewer';
import { useI18n } from '../messages';

interface Node {
  name: string;
  path: string;
  entry?: ZipEntry;
  children: Map<string, Node>;
}

/** macOS and Windows clutter that archivers add. */
const HIDDEN = /(^|\/)(__MACOSX\/|\.DS_Store$|Thumbs\.db$)/;

function buildTree(entries: ZipEntry[]): Node {
  const root: Node = { name: '', path: '', children: new Map() };
  for (const e of entries) {
    if (HIDDEN.test(e.path)) continue;
    const parts = e.path.split('/').filter(Boolean);
    let node = root;
    parts.forEach((part, i) => {
      const path = parts.slice(0, i + 1).join('/');
      let child = node.children.get(part);
      if (!child) {
        child = { name: part, path, children: new Map() };
        node.children.set(part, child);
      }
      if (i === parts.length - 1 && !e.isDirectory) child.entry = e;
      node = child;
    });
  }
  return root;
}

const sortNodes = (n: Node) =>
  [...n.children.values()].sort((a, b) => Number(!!a.entry) - Number(!!b.entry) || a.name.localeCompare(b.name, undefined, { numeric: true }));

function FolderIcon({ open }: { open: boolean }) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden>
      <path d={open ? 'M1.5 4.5h4l1.5 1.5h7.5v7.5h-13z' : 'M1.5 3.5h4.5l1.5 1.5h7v8.5h-13z'} fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
    </svg>
  );
}

function FileGlyph({ locked }: { locked?: boolean }) {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden>
      <path d="M3.5 1.5h6l3 3v10h-9z M9.5 1.5v3h3" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />
      {locked && <rect x="6" y="8" width="4" height="3.5" rx="0.5" fill="currentColor" />}
    </svg>
  );
}

function Tree({ node, depth, open, toggle, selected, onSelect }: { node: Node; depth: number; open: Set<string>; toggle: (p: string) => void; selected?: string; onSelect: (e: ZipEntry) => void }) {
  const { m, bytes } = useI18n();
  return (
    <ul className="dp-zip__list" role={depth ? 'group' : 'tree'} aria-label={depth ? undefined : m.archiveContents}>
      {sortNodes(node).map((n) => {
        const isOpen = open.has(n.path);
        if (!n.entry) {
          return (
            <li key={n.path} role="treeitem" aria-expanded={isOpen}>
              <button type="button" className="dp-zip__item" style={{ paddingInlineStart: 8 + depth * 14 }} onClick={() => toggle(n.path)}>
                <FolderIcon open={isOpen} />
                <span className="dp-zip__name">{n.name}</span>
              </button>
              {isOpen && <Tree node={n} depth={depth + 1} open={open} toggle={toggle} selected={selected} onSelect={onSelect} />}
            </li>
          );
        }
        const e = n.entry;
        return (
          <li key={n.path} role="treeitem" aria-selected={selected === e.path}>
            <button type="button" className="dp-zip__item" style={{ paddingInlineStart: 8 + depth * 14 }} onClick={() => onSelect(e)} title={e.path}>
              <FileGlyph locked={e.encrypted} />
              <span className="dp-zip__name">{n.name}</span>
              <span className="dp-zip__size">{bytes(e.size)}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

export default function ZipRenderer({ data, theme, options }: RendererProps) {
  const parsed = useMemo((): { zip: ZipArchive } | { error: Error } => {
    try {
      return { zip: readZip(data) };
    } catch (err) {
      return { error: err instanceof Error ? err : new Error(String(err)) };
    }
  }, [data]);
  const { m, bytes } = useI18n();
  const files = useMemo(() => ('zip' in parsed ? parsed.zip.entries.filter((e) => !e.isDirectory && !HIDDEN.test(e.path)) : []), [parsed]);
  const tree = useMemo(() => buildTree('zip' in parsed ? parsed.zip.entries : []), [parsed]);
  // Small archives open fully; large ones show the top level.
  const [open, setOpen] = useState<Set<string>>(() => {
    const dirs = new Set<string>();
    if (files.length <= 200) for (const f of files) f.path.split('/').slice(0, -1).forEach((_, i, a) => dirs.add(a.slice(0, i + 1).join('/')));
    return dirs;
  });
  // Start on a README if there is one.
  const [selected, setSelected] = useState<ZipEntry | undefined>(() => files.find((f) => /(^|\/)readme(\.\w+)?$/i.test(f.path) && !f.path.includes('/')) ?? undefined);

  const content = useMemo((): { bytes: Uint8Array } | { error: string } | undefined => {
    if (!selected) return undefined;
    try {
      return { bytes: readZipEntry(data, selected) };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  }, [data, selected]);

  if ('error' in parsed) {
    return (
      <div className="dp-message dp-message--error" role="alert">
        <strong>{m.readFailed('archive')}</strong>
        <span>{parsed.error.message}</span>
      </div>
    );
  }
  const total = files.reduce((n, f) => n + f.size, 0);
  const name = selected?.path.split('/').pop();
  const download = () => {
    if (!content || !('bytes' in content) || !name) return;
    const url = URL.createObjectURL(new Blob([content.bytes as BlobPart]));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="dp-zip">
      <div className="dp-subbar">
        <span>
          {m.archiveInfo(files.length, bytes(total))}
        </span>
        {parsed.zip.comment && <span title={parsed.zip.comment}>{parsed.zip.comment.slice(0, 80)}</span>}
      </div>
      <div className="dp-zip__main">
        <nav className="dp-zip__tree" data-search-skip>
          <Tree
            node={tree}
            depth={0}
            open={open}
            toggle={(p) => setOpen((s) => {
              const next = new Set(s);
              if (next.has(p)) next.delete(p);
              else next.add(p);
              return next;
            })}
            selected={selected?.path}
            onSelect={setSelected}
          />
        </nav>
        <section className="dp-zip__preview" aria-label={m.preview}>
          {!selected && <div className="dp-message">{m.selectFile}</div>}
          {selected && content && 'error' in content && (
            <div className="dp-message dp-message--error" role="alert">
              <strong>{name}</strong>
              <span>{content.error}</span>
            </div>
          )}
          {selected && content && 'bytes' in content && (
            <>
              <div className="dp-zip__head">
                <span className="dp-zip__path" title={selected.path}>
                  {selected.path}
                </span>
                <span className="dp-muted">
                  {bytes(selected.size)}
                  {selected.modified ? ` · ${selected.modified.replace('T', ' ').slice(0, 16)}` : ''}
                </span>
                <button type="button" className="dp-btn dp-btn--text" onClick={download}>
                  {m.download}
                </button>
              </div>
              {/* The file inside opens in a full viewer of its own (archives inside archives work too). */}
              <DocViewer key={selected.path} source={content.bytes} fileName={name} theme={theme} pdf={options.pdf} html={options.html} className="dp-zip__viewer" />
            </>
          )}
        </section>
      </div>
    </div>
  );
}
