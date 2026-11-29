import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { decodeText, jsonKey, jsonText, jsonTreeToText, type JsonTree } from '@anypreview/core';
import type { RendererProps } from '../types';
import { onTabListKeyDown } from '../a11y';
import { useI18n } from '../messages';
import { useParsed } from '../parse';
import { useBlockHeights, useNearBlocks } from '../virtual';

/** Rows per block; trees with more rows than VIRTUAL_MIN_ROWS mount only the blocks near the view. */
const BLOCK_ROWS = 200;
const VIRTUAL_MIN_ROWS = 2000;
/** 13px × line-height 1.65 (see .dp-json__tree). */
const ROW_PX = 21.45;
/** Raw view: lines per block, and when it starts windowing. */
const RAW_BLOCK = 500;
const RAW_VIRTUAL_MIN = 3000;

const ARRAY = 4;
const OBJECT = 5;
const CLASS = ['dp-json__null', 'dp-json__bool', 'dp-json__number', 'dp-json__string'];

/**
 * The visible rows of the tree: node `i` opening (as `i`), and the closing bracket of each open
 * container with children (as `~i`, i.e. -i - 1).
 */
function visibleRows(tree: JsonTree, open: Uint8Array): Int32Array {
  const rows: number[] = [];
  const closers: number[] = [];
  let i = 0;
  while (i < tree.count) {
    rows.push(i);
    const container = tree.kind[i] === ARRAY || tree.kind[i] === OBJECT;
    if (container && open[i] && tree.size[i]) {
      closers.push(i);
      i++;
    } else i = tree.end[i]!;
    while (closers.length && tree.end[closers[closers.length - 1]!] === i) rows.push(~closers.pop()!);
  }
  return Int32Array.from(rows);
}

/** Containers shallower than `depth` start open. */
function openTo(tree: JsonTree, depth: number): Uint8Array {
  const open = new Uint8Array(tree.count);
  for (let i = 0; i < tree.count; i++) if (tree.depth[i]! < depth) open[i] = 1;
  return open;
}

const summary = (tree: JsonTree, i: number) => `${tree.size[i]} ${tree.kind[i] === ARRAY ? 'items' : 'keys'}`;
const keyText = (tree: JsonTree, i: number) => {
  const k = jsonKey(tree, i);
  return k !== undefined ? `${JSON.stringify(k)}: ` : '';
};

/** A row's text as drawn (for the search index). */
function rowText(tree: JsonTree, open: Uint8Array, row: number): string {
  if (row < 0) {
    const i = ~row;
    return `${tree.kind[i] === ARRAY ? ']' : '}'}${tree.last[i] ? '' : ','}`;
  }
  const i = row;
  const comma = tree.last[i] ? '' : ',';
  const kind = tree.kind[i]!;
  if (kind !== ARRAY && kind !== OBJECT) return `${keyText(tree, i)}${jsonText(tree, i)}${comma}`;
  const [o, c] = kind === ARRAY ? ['[', ']'] : ['{', '}'];
  if (!tree.size[i]) return `${keyText(tree, i)}${o}${c}${comma}`;
  return open[i] ? `${keyText(tree, i)}${o}` : `${keyText(tree, i)}${o}${summary(tree, i)}${c}${comma}`;
}

export default function JsonRenderer({ data, detection, options, onInfo }: RendererProps) {
  // Large files are parsed into the flat tree in the worker.
  const result = useParsed('json', data, options, { encoding: detection.encoding });
  const { m } = useI18n();
  const [view, setView] = useState<'tree' | 'raw'>('tree');

  if (result.status === 'pending') {
    return (
      <div className="dp-message" role="status">
        <div className="dp-spinner" aria-hidden />
        <span>{m.reading}</span>
      </div>
    );
  }
  if (result.status === 'error') {
    return (
      <div className="dp-json">
        <div className="dp-message dp-message--error dp-message--inline" role="alert">
          <strong>{m.invalidJson}</strong>
          <span>{result.error.message}</span>
        </div>
        <pre className="dp-markdown-source">{decodeText(data, detection.encoding).text}</pre>
      </div>
    );
  }
  return <JsonView tree={result.model} view={view} setView={setView} onInfo={onInfo} />;
}

function JsonView({ tree, view, setView, onInfo }: { tree: JsonTree; view: 'tree' | 'raw'; setView: (v: 'tree' | 'raw') => void; onInfo: RendererProps['onInfo'] }) {
  const { m } = useI18n();
  const [open, setOpen] = useState(() => openTo(tree, 2));
  const rows = useMemo(() => visibleRows(tree, open), [tree, open]);
  const toggle = useCallback((i: number) => {
    setOpen((cur) => {
      const next = cur.slice();
      next[i] = cur[i] ? 0 : 1;
      return next;
    });
  }, []);

  // Windowing: blocks of rows, mounted near the view.
  const virtual = view === 'tree' && rows.length > VIRTUAL_MIN_ROWS;
  const blockCount = virtual ? Math.ceil(rows.length / BLOCK_ROWS) : 0;
  const bodyRef = useRef<HTMLDivElement>(null);
  const near = useNearBlocks(bodyRef, blockCount);
  const rowsIn = useCallback((b: number) => Math.min(BLOCK_ROWS, rows.length - b * BLOCK_ROWS), [rows]);
  const { height, measure, reset } = useBlockHeights(useCallback((b: number) => rowsIn(b) * ROW_PX, [rowsIn]));
  // Blocks hold different rows once the tree is expanded or collapsed.
  useEffect(() => reset(), [rows, reset]);

  useEffect(() => {
    // The raw view keeps its own index.
    if (view !== 'tree') return;
    if (!virtual) {
      onInfo?.({ searchIndex: undefined });
      return;
    }
    const element = (b: number) => bodyRef.current?.querySelector(`[data-block="${b}"]`) ?? null;
    onInfo?.({
      searchIndex: {
        units: blockCount,
        text: (b) => {
          let out = '';
          for (let k = b * BLOCK_ROWS; k < Math.min(rows.length, (b + 1) * BLOCK_ROWS); k++) out += `${rowText(tree, open, rows[k]!)}\n`;
          return out;
        },
        element,
        reveal: (b) => element(b)?.scrollIntoView({ block: 'start' }),
      },
    });
    return () => onInfo?.({ searchIndex: undefined });
  }, [view, virtual, blockCount, rows, tree, open, onInfo]);

  const row = (r: number) => <JsonRow key={r} tree={tree} row={r} open={open} onToggle={toggle} />;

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
            <button type="button" className="dp-btn dp-btn--text" onClick={() => setOpen(new Uint8Array(tree.count).fill(1))}>
              {m.expandAll}
            </button>
            <button type="button" className="dp-btn dp-btn--text" onClick={() => setOpen(openTo(tree, 1))}>
              {m.collapseAll}
            </button>
          </span>
        )}
      </div>
      {view === 'tree' ? (
        <div ref={bodyRef} className="dp-json__tree" role="tree">
          {virtual
            ? Array.from({ length: blockCount }, (_, b) =>
                near.has(b) ? (
                  <div key={b} data-block={b} ref={measure(b)} role="none">
                    {Array.from(rows.subarray(b * BLOCK_ROWS, b * BLOCK_ROWS + rowsIn(b)), row)}
                  </div>
                ) : (
                  <div key={b} data-block={b} style={{ height: height(b) }} aria-hidden />
                ),
              )
            : Array.from(rows, row)}
        </div>
      ) : (
        <RawView tree={tree} onInfo={onInfo} />
      )}
    </div>
  );
}

function JsonRow({ tree, row, open, onToggle }: { tree: JsonTree; row: number; open: Uint8Array; onToggle: (i: number) => void }) {
  const { m } = useI18n();
  const i = row < 0 ? ~row : row;
  const depth = tree.depth[i]!;
  const style = { '--d': depth } as CSSProperties;
  const comma = tree.last[i] ? '' : ',';
  const kind = tree.kind[i]!;
  const [o, c] = kind === ARRAY ? ['[', ']'] : ['{', '}'];
  if (row < 0) {
    return (
      <div className="dp-json__line" style={style} role="none">
        {c}
        {comma}
      </div>
    );
  }
  const label = jsonKey(tree, i) !== undefined && <span className="dp-json__key">{keyText(tree, i)}</span>;
  if (kind !== ARRAY && kind !== OBJECT) {
    return (
      <div className="dp-json__line" style={style} role="treeitem" aria-level={depth + 1}>
        {label}
        <span className={CLASS[kind]}>{jsonText(tree, i)}</span>
        {comma}
      </div>
    );
  }
  if (!tree.size[i]) {
    return (
      <div className="dp-json__line" style={style} role="treeitem" aria-level={depth + 1}>
        {label}
        {o}
        {c}
        {comma}
      </div>
    );
  }
  const isOpen = !!open[i];
  return (
    <div className="dp-json__line" style={style} role="treeitem" aria-level={depth + 1} aria-expanded={isOpen}>
      <button type="button" className="dp-json__toggle" onClick={() => onToggle(i)} aria-label={isOpen ? m.collapse : m.expand}>
        {isOpen ? '▾' : '▸'}
      </button>
      {label}
      {o}
      {!isOpen && (
        <>
          <button type="button" className="dp-json__summary" onClick={() => onToggle(i)}>
            {summary(tree, i)}
          </button>
          {c}
          {comma}
        </>
      )}
    </div>
  );
}

/** The document pretty-printed; long ones are windowed by blocks of lines. */
function RawView({ tree, onInfo }: { tree: JsonTree; onInfo: RendererProps['onInfo'] }) {
  const text = useMemo(() => jsonTreeToText(tree), [tree]);
  const lines = useMemo(() => text.split('\n'), [text]);
  const virtual = lines.length > RAW_VIRTUAL_MIN;
  const blockCount = virtual ? Math.ceil(lines.length / RAW_BLOCK) : 0;
  const ref = useRef<HTMLPreElement>(null);
  const near = useNearBlocks(ref, blockCount);
  const linesIn = useCallback((b: number) => Math.min(RAW_BLOCK, lines.length - b * RAW_BLOCK), [lines]);
  const { height, measure } = useBlockHeights(useCallback((b: number) => linesIn(b) * ROW_PX, [linesIn]));
  useEffect(() => {
    if (!virtual) return;
    const element = (b: number) => ref.current?.querySelector(`[data-block="${b}"]`) ?? null;
    onInfo?.({
      searchIndex: {
        units: blockCount,
        text: (b) => `${lines.slice(b * RAW_BLOCK, (b + 1) * RAW_BLOCK).join('\n')}\n`,
        element,
        reveal: (b) => element(b)?.scrollIntoView({ block: 'start' }),
      },
    });
    return () => onInfo?.({ searchIndex: undefined });
  }, [virtual, blockCount, lines, onInfo]);
  if (!virtual) return <pre className="dp-markdown-source">{text}</pre>;
  return (
    <pre ref={ref} className="dp-markdown-source">
      {Array.from({ length: blockCount }, (_, b) =>
        near.has(b) ? (
          <span key={b} data-block={b} ref={measure(b)} className="dp-json__rawblock">
            {lines.slice(b * RAW_BLOCK, b * RAW_BLOCK + linesIn(b)).join('\n')}
            {'\n'}
          </span>
        ) : (
          <span key={b} data-block={b} className="dp-json__rawblock" style={{ height: height(b) }} aria-hidden />
        ),
      )}
    </pre>
  );
}
