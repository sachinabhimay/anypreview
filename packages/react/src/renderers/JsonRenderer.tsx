import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { JsonTree } from '@anypreview/core';
import { jsonKey, jsonText, jsonTreeToText } from '@anypreview/core/internal/json/tree';
import { decodeText } from '@anypreview/core/internal/text/decode';
import type { RendererProps } from '../types';
import { onTabKeyDown } from '../a11y';
import { useI18n } from '../messages';
import { useParsed } from '../parse';
import { useBlockHeights, useNearBlocks } from '../virtual';
import { ARRAY, keyText, OBJECT, openTo, rowText, summarizer, visibleRows } from './jsonRows';
import { jsonCitationText, jsonLines, nodesToOpen, type LineElement } from './jsonCitations';
import { domText } from '../citations/text';

/** Rows per block; trees with more rows than VIRTUAL_MIN_ROWS mount only the blocks near the view. */
const BLOCK_ROWS = 200;
const VIRTUAL_MIN_ROWS = 2000;
/** 13px × line-height 1.65 (see .dp-json__tree). */
const ROW_PX = 21.45;
/** Raw view: lines per block, and when it starts windowing. */
const RAW_BLOCK = 500;
const RAW_VIRTUAL_MIN = 3000;

const CLASS = ['dp-json__null', 'dp-json__bool', 'dp-json__number', 'dp-json__string'];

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
    return <InvalidJson message={result.error.message} text={decodeText(data, detection.encoding).text} onInfo={onInfo} />;
  }
  return <JsonView tree={result.model} view={view} setView={setView} onInfo={onInfo} />;
}

/** Not JSON: the text as it is. Citations match it as drawn (the viewer waits for JSON's own citation text). */
function InvalidJson({ message, text, onInfo }: { message: string; text: string; onInfo: RendererProps['onInfo'] }) {
  const { m } = useI18n();
  const ref = useRef<HTMLPreElement>(null);
  useEffect(() => {
    if (!ref.current) return;
    onInfo?.({ citationText: domText(ref.current) });
    return () => onInfo?.({ citationText: undefined });
  }, [text, onInfo]);
  return (
    <div className="dp-json">
      <div className="dp-message dp-message--error dp-message--inline" role="alert">
        <strong>{m.invalidJson}</strong>
        <span>{message}</span>
      </div>
      <pre ref={ref} className="dp-markdown-source">
        {text}
      </pre>
    </div>
  );
}

function JsonView({ tree, view, setView, onInfo }: { tree: JsonTree; view: 'tree' | 'raw'; setView: (v: 'tree' | 'raw') => void; onInfo: RendererProps['onInfo'] }) {
  const { m } = useI18n();
  const summary = useMemo(() => summarizer(m), [m]);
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
          for (let k = b * BLOCK_ROWS; k < Math.min(rows.length, (b + 1) * BLOCK_ROWS); k++) out += `${rowText(tree, open, rows[k]!, summary)}\n`;
          return out;
        },
        element,
        reveal: (b) => element(b)?.scrollIntoView({ block: 'start' }),
      },
    });
    return () => onInfo?.({ searchIndex: undefined });
  }, [view, virtual, blockCount, rows, tree, open, summary, onInfo]);

  // Citations (C6): the tree fully expanded, whatever is open; going to one opens the nodes around it.
  const lines = useMemo(() => jsonLines(tree), [tree]);
  const raw = useMemo(() => (view === 'raw' ? rawLines(tree) : undefined), [view, tree]);
  const rawBox = useRef<HTMLDivElement>(null);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const openRef = useRef(open);
  openRef.current = open;
  /** The expanded line to scroll to once the nodes around it are open. */
  const showing = useRef<number>(undefined);
  const scrollToLine = useCallback(
    (l: number) => {
      const body = bodyRef.current;
      const k = rowsRef.current.indexOf(lines.rows[l]!);
      if (!body || k < 0) return false;
      const target = virtual ? body.querySelector(`[data-block="${Math.floor(k / BLOCK_ROWS)}"]`) : body.querySelector(`[data-row="${lines.rows[l]}"]`);
      target?.scrollIntoView({ block: virtual ? 'start' : 'center' });
      return !!target;
    },
    [lines, virtual],
  );
  useEffect(() => {
    if (showing.current !== undefined && scrollToLine(showing.current)) showing.current = undefined;
  }, [rows, scrollToLine]);
  useEffect(() => {
    const treeLine: LineElement = (l) => {
      const el = bodyRef.current?.querySelector(`[data-row="${lines.rows[l]}"]`);
      return el ? { el, before: 0 } : undefined;
    };
    const rawLine: LineElement = (l) => {
      const pre = rawBox.current?.querySelector('pre');
      if (!pre || !raw) return undefined;
      const blocks = pre.querySelector('[data-block]');
      const first = blocks ? Math.floor(l / RAW_BLOCK) * RAW_BLOCK : 0;
      const el = blocks ? pre.querySelector(`[data-block="${first / RAW_BLOCK}"]:not([aria-hidden])`) : pre;
      return el ? { el, before: raw.starts[l]! - raw.starts[first]! + raw.indent[l]! } : undefined;
    };
    const show = (l: number) => {
      if (view === 'raw') {
        rawBox.current?.querySelector(`[data-block="${Math.floor(l / RAW_BLOCK)}"]`)?.scrollIntoView({ block: 'start' });
        return;
      }
      const closed = nodesToOpen(tree, lines, l).filter((i) => !openRef.current[i]);
      if (!closed.length) {
        scrollToLine(l);
        return;
      }
      showing.current = l;
      setOpen((cur) => {
        const next = cur.slice();
        for (const i of closed) next[i] = 1;
        return next;
      });
    };
    onInfo?.({ citationText: jsonCitationText(tree, lines, view === 'raw' ? rawLine : treeLine, show) });
    return () => onInfo?.({ citationText: undefined });
  }, [view, tree, lines, raw, scrollToLine, onInfo]);

  const row = (r: number) => <JsonRow key={r} tree={tree} row={r} open={open} onToggle={toggle} />;

  return (
    <div className="dp-json">
      <div className="dp-subbar">
        <div className="dp-segmented" role="tablist" aria-label={m.view}>
          {(['tree', 'raw'] as const).map((v) => (
            <button key={v} type="button" role="tab" onKeyDown={onTabKeyDown} aria-selected={view === v} tabIndex={view === v ? 0 : -1} className="dp-segmented__item" onClick={() => setView(v)}>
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
        <div ref={rawBox} role="none">
          <RawView text={raw!.text} onInfo={onInfo} />
        </div>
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
      <div className="dp-json__line" style={style} role="none" data-row={row}>
        {c}
        {comma}
      </div>
    );
  }
  const label = jsonKey(tree, i) !== undefined && <span className="dp-json__key">{keyText(tree, i)}</span>;
  if (kind !== ARRAY && kind !== OBJECT) {
    return (
      <div className="dp-json__line" style={style} role="treeitem" aria-level={depth + 1} data-row={row}>
        {label}
        <span className={CLASS[kind]}>{jsonText(tree, i)}</span>
        {comma}
      </div>
    );
  }
  if (!tree.size[i]) {
    return (
      <div className="dp-json__line" style={style} role="treeitem" aria-level={depth + 1} data-row={row}>
        {label}
        {o}
        {c}
        {comma}
      </div>
    );
  }
  const isOpen = !!open[i];
  return (
    <div className="dp-json__line" style={style} role="treeitem" aria-level={depth + 1} aria-expanded={isOpen} data-row={row}>
      <button type="button" className="dp-json__toggle" data-search-skip onClick={() => onToggle(i)} aria-label={isOpen ? m.collapse : m.expand}>
        {isOpen ? '▾' : '▸'}
      </button>
      {label}
      {o}
      {!isOpen && (
        <>
          <button type="button" className="dp-json__summary" onClick={() => onToggle(i)}>
            {summarizer(m)(tree, i)}
          </button>
          {c}
          {comma}
        </>
      )}
    </div>
  );
}

/** The raw view's text (indented by 2), where each line starts, and each line's indentation. */
function rawLines(tree: JsonTree) {
  const text = jsonTreeToText(tree);
  const starts: number[] = [];
  const indent: number[] = [];
  let at = 0;
  while (at <= text.length) {
    starts.push(at);
    let n = at;
    while (text[n] === ' ') n++;
    indent.push(n - at);
    const nl = text.indexOf('\n', at);
    if (nl < 0) break;
    at = nl + 1;
  }
  return { text, starts: Uint32Array.from(starts), indent: Uint32Array.from(indent) };
}

/** The document pretty-printed; long ones are windowed by blocks of lines. */
function RawView({ text, onInfo }: { text: string; onInfo: RendererProps['onInfo'] }) {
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
