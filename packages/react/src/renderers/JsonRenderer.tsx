import { useMemo, useState } from 'react';
import { decodeText } from '@doc-preview/core';
import type { RendererProps } from '../types';
import { onTabListKeyDown } from '../a11y';
import { useI18n } from '../messages';

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/** Children shown per node before a "show more" button. */
const PAGE = 200;

export default function JsonRenderer({ data, detection }: RendererProps) {
  const text = useMemo(() => decodeText(data, detection.encoding).text, [data, detection.encoding]);
  const parsed = useMemo((): { ok: true; value: Json } | { ok: false; error: string } => {
    try {
      return { ok: true, value: JSON.parse(text) as Json };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }, [text]);
  const [view, setView] = useState<'tree' | 'raw'>('tree');
  const { m } = useI18n();
  const [expandDepth, setExpandDepth] = useState(2);
  const [generation, setGeneration] = useState(0);

  if (!parsed.ok) {
    return (
      <div className="dp-json">
        <div className="dp-message dp-message--error dp-message--inline" role="alert">
          <strong>{m.invalidJson}</strong>
          <span>{parsed.error}</span>
        </div>
        <pre className="dp-markdown-source">{text}</pre>
      </div>
    );
  }

  const setAll = (depth: number) => {
    setExpandDepth(depth);
    setGeneration((g) => g + 1); // remount nodes so they pick up the new default
  };

  return (
    <div className="dp-json">
      <div className="dp-subbar">
        <div className="dp-segmented" role="tablist" onKeyDown={onTabListKeyDown} aria-label={m.view}>
          {(['tree', 'raw'] as const).map((v) => (
            <button key={v} type="button" role="tab" aria-selected={view === v} tabIndex={view === v ? 0 : -1} className="dp-segmented__item" onClick={() => setView(v)}>
              {v === 'tree' ? m.tree : m.raw}
            </button>
          ))}
        </div>
        {view === 'tree' && (
          <span className="dp-row">
            <button type="button" className="dp-btn dp-btn--text" onClick={() => setAll(Infinity)}>
              {m.expandAll}
            </button>
            <button type="button" className="dp-btn dp-btn--text" onClick={() => setAll(1)}>
              {m.collapseAll}
            </button>
          </span>
        )}
      </div>
      {view === 'tree' ? (
        <div className="dp-json__tree" role="tree" key={generation}>
          <JsonNode value={parsed.value} depth={0} expandDepth={expandDepth} isLast />
        </div>
      ) : (
        <pre className="dp-markdown-source">{JSON.stringify(parsed.value, null, 2)}</pre>
      )}
    </div>
  );
}

function Primitive({ value }: { value: Json }) {
  if (value === null) return <span className="dp-json__null">null</span>;
  if (typeof value === 'string') return <span className="dp-json__string">{JSON.stringify(value)}</span>;
  if (typeof value === 'number') return <span className="dp-json__number">{String(value)}</span>;
  return <span className="dp-json__bool">{String(value)}</span>;
}

function JsonNode({ name, value, depth, expandDepth, isLast }: { name?: string; value: Json; depth: number; expandDepth: number; isLast: boolean }) {
  const { m } = useI18n();
  const isContainer = value !== null && typeof value === 'object';
  const [open, setOpen] = useState(depth < expandDepth);
  const [limit, setLimit] = useState(PAGE);
  const comma = isLast ? '' : ',';
  const label = name !== undefined && <span className="dp-json__key">{JSON.stringify(name)}: </span>;

  if (!isContainer) {
    return (
      <div className="dp-json__line" role="treeitem">
        {label}
        <Primitive value={value} />
        {comma}
      </div>
    );
  }

  const isArray = Array.isArray(value);
  const entries: Array<[string | undefined, Json]> = isArray
    ? value.map((v) => [undefined, v])
    : Object.entries(value);
  const [openBr, closeBr] = isArray ? ['[', ']'] : ['{', '}'];

  if (!entries.length) {
    return (
      <div className="dp-json__line" role="treeitem">
        {label}
        {openBr}
        {closeBr}
        {comma}
      </div>
    );
  }

  return (
    <div role="treeitem" aria-expanded={open}>
      <div className="dp-json__line">
        <button type="button" className="dp-json__toggle" onClick={() => setOpen(!open)} aria-label={open ? m.collapse : m.expand}>
          {open ? '▾' : '▸'}
        </button>
        {label}
        {openBr}
        {!open && (
          <>
            <button type="button" className="dp-json__summary" onClick={() => setOpen(true)}>
              {isArray ? `${entries.length} items` : `${entries.length} keys`}
            </button>
            {closeBr}
            {comma}
          </>
        )}
      </div>
      {open && (
        <>
          <div className="dp-json__children" role="group">
            {entries.slice(0, limit).map(([k, v], i) => (
              <JsonNode key={k ?? i} name={k} value={v} depth={depth + 1} expandDepth={expandDepth} isLast={i === entries.length - 1} />
            ))}
            {entries.length > limit && (
              <button type="button" className="dp-btn dp-btn--text" onClick={() => setLimit((l) => l + PAGE)}>
                Show {Math.min(PAGE, entries.length - limit)} more of {entries.length - limit}
              </button>
            )}
          </div>
          <div className="dp-json__line">
            {closeBr}
            {comma}
          </div>
        </>
      )}
    </div>
  );
}
