import { Fragment, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { type Block, type DocxComment, type DocxDocument } from '@anypreview/core';
import type { RendererProps } from '../../types';
import { BlockBox, Blocks, DocxContext, TableView, type DocxRenderContext } from './blocks';
import { useBlobUrls } from '../../useObjectUrl';
import { useFitScale, usePageTracking } from '../../fit';
import { domOutline, domThumbnails, pageIndexOf } from '../../outline';
import { useI18n } from '../../messages';
import { cloneForPrint, type PrintJob } from '../../print';
import { useParsed } from '../../parse';
import type { DocxOp, DocxPart, DocxRun } from '@anypreview/core/edit';
import { applyEdits, caretLength, editableEntries, editKey, offsetAt, originalsOf, ParagraphEditor, useDocxEditing, useDocxEdits, type CommitAction, type DocxEditing, type EditKey, type EditableEntry, type Originals } from './editing';
import { columnLayout, contentWidth, paginate, type Measurements, type PageItem, type PageModel } from './paginate';

/** Width of the comment margin beside each page, and its gap. */
const COMMENTS_WIDTH = 248;
const COMMENTS_GAP = 16;

/** Positions between lines of a paragraph where it can be cut, relative to its block box. */
function lineCuts(block: HTMLElement): number[] {
  const p = block.querySelector<HTMLElement>(':scope > p');
  if (!p) return [];
  const top = block.getBoundingClientRect().top;
  const range = document.createRange();
  range.selectNodeContents(p);
  const rects = [...range.getClientRects()].filter((r) => r.height > 0).sort((a, b) => a.top - b.top);
  // Group fragments into lines by vertical overlap.
  const lines: Array<{ top: number; bottom: number }> = [];
  for (const r of rects) {
    const last = lines[lines.length - 1];
    if (last && r.top < last.bottom - 2) last.bottom = Math.max(last.bottom, r.bottom);
    else lines.push({ top: r.top, bottom: r.bottom });
  }
  const cuts: number[] = [];
  for (let i = 0; i + 1 < lines.length; i++) cuts.push((lines[i]!.bottom + lines[i + 1]!.top) / 2 - top);
  return cuts;
}

export default function DocxRenderer({ data, detection, zoom, options, onInfo, registerNavigation, editing }: RendererProps) {
  const { m } = useI18n();
  // Editing (E4): DOCX is read with sources, so editable paragraphs know where they are in the file.
  const sources = !!editing && detection.kind === 'docx';
  const result = useParsed(detection.kind === 'odt' ? 'odt' : 'docx', data, options, (sources ? { sources: true } : undefined) as never);
  const dx = useDocxEditing(data, detection.kind, editing, onInfo);
  const edits = useDocxEdits(dx?.session);
  const parsedDoc = result.status === 'ready' ? (result.model as DocxDocument) : undefined;
  const originals = useMemo(() => (parsedDoc && sources ? originalsOf(parsedDoc) : undefined), [parsedDoc, sources]);
  const shown = useMemo(() => (parsedDoc && originals ? applyEdits(parsedDoc, originals, edits) : parsedDoc), [parsedDoc, originals, edits]);
  if (result.status === 'pending') {
    return (
      <div className="dp-message" role="status">
        <div className="dp-spinner" aria-hidden />
        <span>{m.reading}</span>
      </div>
    );
  }
  const parsed: { doc: DocxDocument } | { error: Error } = result.status === 'ready' ? { doc: result.model as DocxDocument } : { error: result.error };

  if ('error' in parsed) {
    return (
      <div className="dp-message dp-message--error" role="alert">
        <strong>{m.readFailed('document')}</strong>
        <span>{parsed.error.message}</span>
      </div>
    );
  }
  return <DocxView doc={shown ?? parsed.doc} zoom={zoom} onInfo={onInfo} registerNavigation={registerNavigation} edit={dx && editing && originals ? { dx, edits, originals, writable: editing.mode !== 'view' } : undefined} />;
}

/** blob: URLs for embedded images (shared, reference-counted cache). */
function useMediaUrls(doc: DocxDocument): Map<string, string> {
  return useBlobUrls(doc.media, () =>
    [...doc.media].map(([path, m]) => [path, new Blob([m.bytes as BlobPart], { type: m.mime })] as [string, Blob]),
  );
}

interface DocxEditProps {
  dx: DocxEditing;
  edits: ReturnType<typeof useDocxEdits>;
  originals: Originals;
  writable: boolean;
}

/** The paragraph being edited: which, its content, where to draw the editor, where the caret goes. */
interface OpenParagraph {
  key: EditKey;
  runs: DocxRun[];
  box: { top: number; left: number; width: number };
  caret?: number;
}

function DocxView({ doc, zoom, onInfo, registerNavigation, edit }: { doc: DocxDocument; edit?: DocxEditProps } & Pick<RendererProps, 'zoom' | 'onInfo' | 'registerNavigation'>) {
  const media = useMediaUrls(doc);
  const measureRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  // Re-measure whenever web fonts finish loading: they change line breaks.
  const [fontEpoch, setFontEpoch] = useState(0);
  const [layout, setLayout] = useState<{ epoch: number; doc: DocxDocument; pages: PageModel[] }>();

  useEffect(() => {
    const fonts = document.fonts;
    if (!fonts) return;
    let alive = true;
    const bump = () => alive && setFontEpoch((e) => e + 1);
    void fonts.ready.then(bump);
    fonts.addEventListener?.('loadingdone', bump);
    return () => {
      alive = false;
      fonts.removeEventListener?.('loadingdone', bump);
    };
  }, []);

  // Fonts loaded, or the text changed (an edit): measure and lay out again.
  const needsMeasure = layout?.epoch !== fontEpoch || layout?.doc !== doc;
  const [showComments, setShowComments] = useState(doc.comments.length > 0);
  const { m } = useI18n();
  const comments = useMemo(() => new Map(doc.comments.map((c) => [c.id, c])), [doc]);
  const footnotes = useMemo(() => doc.notes.filter((n) => n.kind === 'footnote'), [doc]);
  const endnotes = useMemo(() => doc.notes.filter((n) => n.kind === 'endnote'), [doc]);

  useLayoutEffect(() => {
    if (!needsMeasure || !measureRef.current) return;
    const root = measureRef.current;
    const m: Measurements = { blocks: [], rows: new Map(), cuts: new Map(), notes: new Map(), refs: new Map() };
    root.querySelectorAll<HTMLElement>('[data-measure-block]').forEach((el) => {
      const key = el.dataset.measureBlock!;
      const [si, bi] = key.split(':').map(Number) as [number, number];
      (m.blocks[si] ??= [])[bi] = el.getBoundingClientRect().height;
      const table = el.querySelector(':scope > table');
      if (table) m.rows.set(key, [...table.querySelectorAll(':scope > tbody > tr')].map((tr) => tr.getBoundingClientRect().height));
      else {
        m.cuts.set(key, lineCuts(el));
        const top = el.getBoundingClientRect().top;
        const refs = [...el.querySelectorAll<HTMLElement>('[data-footnote]')].map((r) => ({ label: r.dataset.footnote!, y: r.getBoundingClientRect().top - top }));
        if (refs.length) m.refs.set(key, refs);
      }
    });
    root.querySelectorAll<HTMLElement>('[data-measure-note]').forEach((el) => m.notes.set(el.dataset.measureNote!, el.getBoundingClientRect().height));
    setLayout({ epoch: fontEpoch, doc, pages: paginate(doc, m) });
  }, [needsMeasure, fontEpoch, doc]);

  // Fit modes use the widest page (plus the gutter around pages) and the first page's height.
  const natural = useMemo(() => {
    const first = doc.sections[0]!.page;
    const margin = showComments ? COMMENTS_WIDTH + COMMENTS_GAP : 0;
    return { w: Math.max(...doc.sections.map((s) => s.page.width)) + margin + 32, h: first.height + 40 };
  }, [doc, showComments]);
  // Scale with a transform, not CSS zoom: zoom can re-wrap text differently from the measured
  // layout, while a transform is purely visual. The outer box reserves the scaled size for scrolling.
  const scale = useFitScale(rootRef, zoom, natural, onInfo, { x: 8, y: 0 });
  const hasLayout = !!layout;
  const pagesRef = useRef<HTMLDivElement>(null);
  const [pagesSize, setPagesSize] = useState<{ w: number; h: number }>();
  useLayoutEffect(() => {
    const el = pagesRef.current;
    if (!el) return;
    const update = () => setPagesSize({ w: el.offsetWidth, h: el.offsetHeight });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [hasLayout]);

  // Pages show the document they were laid out for, until the next layout (an edit can add or remove blocks).
  const pages = layout?.pages;
  usePageTracking(rootRef, '.dp-docx__page', pages?.length ?? 0, onInfo, registerNavigation, 'page');

  // Headings make the outline; laid-out pages make the thumbnails. Both follow re-layouts.
  useEffect(() => {
    const root = pagesRef.current;
    if (!root || !pages) return;
    const heads: HTMLElement[] = [];
    for (const el of root.querySelectorAll<HTMLElement>('.dp-docx__page [role="heading"]')) {
      if (el.closest('.dp-docx__header, .dp-docx__footer, .dp-docx__footnotes')) continue;
      // A heading split across pages appears once per slice; keep the first.
      const prev = heads[heads.length - 1];
      if (prev && el.closest('.dp-docx__slice') && prev.closest('.dp-docx__slice') && prev.textContent === el.textContent) continue;
      heads.push(el);
    }
    onInfo?.({
      outline: domOutline(heads, (el) => Number(el.getAttribute('aria-level')) || 1, (el) => pageIndexOf(el, root, '.dp-docx__page')),
      thumbnails: domThumbnails(root, '.dp-docx__page', pages.length),
      print: () => docxPrintJob(root),
    });
  }, [pages, onInfo]);

  const onInternalLink = useCallback((anchor: string) => {
    const root = rootRef.current?.querySelector('.dp-docx__pages');
    const target =
      root?.querySelector<HTMLElement>(`[id="${CSS.escape(anchor)}"]`) ??
      [...(root?.querySelectorAll<HTMLElement>('[data-anchor]') ?? [])].find((el) => el.dataset.anchor!.split(' ').includes(anchor));
    target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, []);

  const baseCtx: DocxRenderContext = {
    media,
    pageNumber: 1,
    pageCount: pages?.length ?? 1,
    tabSize: doc.defaultTabStop,
    onInternalLink,
    layoutEpoch: fontEpoch,
  };
  const noteWidth = contentWidth(doc.sections[0]!);

  // ---- editing: a paragraph opens in an editor over the page ----
  const writable = !!edit?.writable;
  const editable = useMemo(() => (edit ? editableEntries(doc) : new Map<EditKey, EditableEntry>()), [doc, edit]);
  const [open, setOpen] = useState<OpenParagraph>();
  const [pendingOpen, setPendingOpen] = useState<{ key: EditKey; caret?: number }>();
  /** The parts of a paragraph as edited (or as in the file). */
  const partsOf = useCallback(
    (at: number): DocxPart[] => {
      const edited = edit?.edits.get(at);
      if (edited) return edited.map((p) => ({ runs: p.runs.map((r) => ({ ...r, items: [...r.items] })) }));
      const entry = editable.get(editKey(at, 0));
      return entry && edit ? [edit.dx.paragraphPart(entry.paragraph)] : [];
    },
    [edit, editable],
  );
  const openParagraph = useCallback(
    (key: EditKey, caret?: number) => {
      const root = pagesRef.current;
      const entry = editable.get(key);
      const el = root?.querySelector<HTMLElement>(`.dp-docx__page [data-source="${key}"]`);
      if (!edit || !root || !entry || !el) return;
      const base = root.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      const runs = partsOf(entry.at)[entry.part]?.runs ?? [];
      setOpen({ key, runs, caret, box: { top: (r.top - base.top) / scale, left: (r.left - base.left) / scale, width: r.width / scale } });
    },
    [edit, editable, partsOf, scale],
  );
  // After a split or join: the paragraph opens again once the pages have reflowed.
  useLayoutEffect(() => {
    if (pendingOpen === undefined || needsMeasure) return;
    setPendingOpen(undefined);
    openParagraph(pendingOpen.key, pendingOpen.caret);
  }, [pendingOpen, needsMeasure, openParagraph]);
  // Leaving Editing mode keeps what was typed in the open paragraph.
  const flushEditor = useRef<() => void>(undefined);
  useEffect(() => {
    if (writable) return;
    flushEditor.current?.();
    setOpen(undefined);
  }, [writable]);
  // Keyboard: in Editing mode, editable paragraphs are in the tab order; Enter or F2 opens one.
  useEffect(() => {
    const root = pagesRef.current;
    if (!root || !writable || !pages) return;
    const paras = root.querySelectorAll<HTMLElement>('.dp-docx__page [data-source]');
    for (const p of paras) p.tabIndex = 0;
    return () => {
      for (const p of paras) p.removeAttribute('tabindex');
    };
  }, [writable, pages]);
  const onPagesKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!writable || open || (e.key !== 'Enter' && e.key !== 'F2')) return;
    const p = e.target as HTMLElement;
    if (!p.matches('.dp-docx__page [data-source]') || !p.dataset.source) return;
    e.preventDefault();
    openParagraph(p.dataset.source);
  };
  const onPagesClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!writable || open) return;
    const p = (e.target as Element).closest<HTMLElement>('.dp-docx__page [data-source]');
    if (!p?.dataset.source) return;
    openParagraph(p.dataset.source, offsetAt(p, e.clientX, e.clientY));
  };
  const commitParagraph = (runs: DocxRun[], action: CommitAction) => {
    const cur = open;
    setOpen(undefined);
    const entry = cur && editable.get(cur.key);
    if (!cur || !edit || !entry) return;
    const session = edit.dx.session;
    const parts = partsOf(entry.at);
    const set = (at: number, next: DocxPart[]): DocxOp => ({ type: 'docx.setParagraph', at, parts: next });
    if (action.kind === 'split') {
      parts.splice(entry.part, 1, { runs: action.left }, { runs: action.right });
      session.dispatch(set(entry.at, parts));
      setPendingOpen({ key: editKey(entry.at, entry.part + 1), caret: 0 });
      return;
    }
    const join = action.kind === 'joinPrev' ? entry.prev : action.kind === 'joinNext' ? entry.next : undefined;
    const other = join !== undefined ? editable.get(join) : undefined;
    if (other) {
      // The earlier of the two keeps its place; the later one's runs move to its end.
      const [a, b] = action.kind === 'joinPrev' ? [other, entry] : [entry, other];
      const aParts = partsOf(a.at);
      // Parts of one paragraph (b is the part right after a) share one list.
      const bParts = a.at === b.at ? aParts : partsOf(b.at);
      const firstRuns = a === entry ? runs : aParts[a.part]!.runs;
      const secondRuns = b === entry ? runs : bParts[b.part]!.runs;
      aParts[a.part] = { runs: [...firstRuns, ...secondRuns] };
      bParts.splice(b.part, 1);
      session.dispatch(a.at === b.at ? set(a.at, aParts) : [set(a.at, aParts), set(b.at, bParts)]);
      setPendingOpen({ key: a.key, caret: caretLength(firstRuns) });
      return;
    }
    if (JSON.stringify(runs) !== JSON.stringify(cur.runs)) {
      parts[entry.part] = { runs };
      session.dispatch(set(entry.at, parts));
    }
    rootRef.current?.focus({ preventScroll: true });
  };

  return (
    <div ref={rootRef} className="dp-docx">
      {needsMeasure && (
        <DocxContext.Provider value={baseCtx}>
          <div ref={measureRef} className="dp-docx__measure" aria-hidden>
            {doc.sections.map((s, si) => (
              <div key={si} className="dp-docx__flow" style={{ width: columnLayout(s).widths[0] }}>
                {s.blocks.map((b, bi) => (b.type === 'pageBreak' ? null : <BlockBox key={bi} block={b} data-measure-block={`${si}:${bi}`} />))}
              </div>
            ))}
            <div className="dp-docx__flow dp-docx__footnotes" style={{ width: noteWidth }}>
              {footnotes.map((n) => (
                <div key={n.label} data-measure-note={n.label}>
                  <Blocks blocks={n.blocks} />
                </div>
              ))}
            </div>
          </div>
        </DocxContext.Provider>
      )}
      {doc.unsupported.length > 0 && <div className="dp-docx__notice">{m.notShownYet(doc.unsupported)}</div>}
      {doc.comments.length > 0 && (
        <div className="dp-subbar">
          <span>
            {m.commentCount(doc.comments.length)}
          </span>
          <label className="dp-check">
            <input type="checkbox" checked={showComments} onChange={(e) => setShowComments(e.target.checked)} /> {m.showComments}
          </label>
        </div>
      )}
      {pages ? (
        <div className="dp-docx__scaler" style={pagesSize ? { width: pagesSize.w * scale, height: pagesSize.h * scale } : undefined}>
        <div // NOSONAR: delegates clicks and keys of the editable paragraphs, which are focusable themselves
          ref={pagesRef}
          className={`dp-docx__pages${writable ? ' dp-docx__pages--editing' : ''}`}
          style={{ transform: scale !== 1 ? `scale(${scale})` : undefined }}
          onClick={writable ? onPagesClick : undefined}
          onKeyDown={writable ? onPagesKeyDown : undefined}
        >
          {pages.map((page, pi) => (
            <DocxContext.Provider key={pi} value={{ ...baseCtx, pageNumber: pi + 1 }}>
              <Page doc={layout!.doc} page={page} comments={showComments ? comments : undefined} />
            </DocxContext.Provider>
          ))}
          {open && edit && editable.get(open.key) && (
            <ParagraphEditor
              key={open.key}
              paragraph={editable.get(open.key)!.paragraph}
              at={editable.get(open.key)!.at}
              runs={open.runs}
              originals={edit.originals}
              box={open.box}
              caret={open.caret}
              canJoinPrev={editable.get(open.key)!.prev !== undefined}
              canJoinNext={editable.get(open.key)!.next !== undefined}
              labels={{ editor: m.paragraphEditor, formatting: m.textFormatting, bold: m.bold, italic: m.italic, underline: m.underline }}
              flushRef={flushEditor}
              onCommit={commitParagraph}
            />
          )}
          {endnotes.length > 0 && (
            <DocxContext.Provider value={baseCtx}>
              <section className="dp-docx__notes" style={{ width: doc.sections[doc.sections.length - 1]!.page.width }} aria-label={m.endnotes}>
                <h2>{m.endnotes}</h2>
                {endnotes.map((n) => (
                  <div key={n.label} id={`dp-note-endnote-${n.label}`} className="dp-docx__note">
                    <Blocks blocks={n.blocks} />
                  </div>
                ))}
              </section>
            </DocxContext.Provider>
          )}
        </div>
        </div>
      ) : (
        <div className="dp-message" role="status">
          <div className="dp-spinner" aria-hidden />
          <span>{m.layingOut}</span>
        </div>
      )}
    </div>
  );
}

/** Each laid-out page at its section's paper size; endnotes follow on a page of their own. */
function docxPrintJob(root: HTMLElement): PrintJob {
  const pages: NonNullable<PrintJob['pages']> = [];
  let last = { w: 816, h: 1056 };
  for (const el of root.querySelectorAll<HTMLElement>('.dp-docx__page')) {
    const w = Number.parseFloat(el.style.width) || el.offsetWidth;
    const h = Number.parseFloat(el.style.minHeight) || el.offsetHeight;
    last = { w, h };
    const copy = cloneForPrint(el);
    // Review highlights are for the screen; the printout shows the document.
    copy.querySelectorAll('.dp-docx__commented').forEach((s) => s.classList.remove('dp-docx__commented', 'dp-docx__commented--active'));
    copy.style.boxShadow = 'none';
    copy.style.margin = '0';
    pages.push({ node: copy, width: w, height: h });
  }
  const notes = root.querySelector<HTMLElement>('.dp-docx__notes');
  if (notes) {
    const copy = cloneForPrint(notes);
    copy.style.padding = '72px';
    copy.style.width = `${last.w}px`;
    copy.style.boxSizing = 'border-box';
    pages.push({ node: copy, width: last.w, height: last.h });
  }
  return { pages };
}

function Page({ doc, page, comments }: { doc: DocxDocument; page: PageModel; comments?: Map<string, DocxComment> }) {
  const pageRef = useRef<HTMLDivElement>(null);
  const { pageNumber, pageCount } = useContext(DocxContext);
  const { m } = useI18n();
  const section = doc.sections[page.section]!;
  const { page: setup } = section;
  const useFirst = section.titlePage && page.indexInSection === 0;
  const header = useFirst ? section.headers.first : section.headers.default;
  const footer = useFirst ? section.footers.first : section.footers.default;
  const style: CSSProperties = {
    width: setup.width,
    minHeight: setup.height,
    padding: `${setup.marginTop}px ${setup.marginRight}px ${setup.marginBottom}px ${setup.marginLeft}px`,
    backgroundColor: doc.background,
  };
  const notes = page.footnotes.map((l) => doc.notes.find((n) => n.kind === 'footnote' && n.label === l)).filter((n) => !!n);
  return (
    // Off-screen pages skip layout and paint (they stay in the DOM for search, copy and print).
    <div className="dp-docx__pagerow" style={{ contentVisibility: 'auto', containIntrinsicSize: `auto ${setup.width}px auto ${setup.height}px` }}>
    <div ref={pageRef} className="dp-docx__page" style={style} role="region" aria-label={m.pageLabel(pageNumber, pageCount)}>
      {header && (
        <div className="dp-docx__header" style={{ top: setup.headerDistance, left: setup.marginLeft, right: setup.marginRight }}>
          <Blocks blocks={header} />
        </div>
      )}
      {page.regions.map((region, ri) => {
        const { widths, gaps } = columnLayout(doc.sections[region.section]!);
        if (widths.length === 1) return <Fragment key={ri}>{region.columns.flat().map((item, i) => <PageItemView key={i} doc={doc} item={item} />)}</Fragment>;
        const sep = doc.sections[region.section]!.page.columnSeparator;
        return (
          <div key={ri} className="dp-docx__columns">
            {widths.map((w, ci) => (
              <Fragment key={ci}>
                {ci > 0 && <div className="dp-docx__colgap" data-sep={sep || undefined} style={{ width: gaps[ci - 1] }} />}
                <div className="dp-docx__column" style={{ width: w }}>
                  {(region.columns[ci] ?? []).map((item, i) => (
                    <PageItemView key={i} doc={doc} item={item} />
                  ))}
                </div>
              </Fragment>
            ))}
          </div>
        );
      })}
      {notes.length > 0 && (
        <div className="dp-docx__footnotes dp-docx__footnotes--page" style={{ left: setup.marginLeft, right: setup.marginRight, bottom: setup.marginBottom }}>
          {notes.map((n) => (
            <div key={n.label} id={`dp-note-footnote-${n.label}`}>
              <Blocks blocks={n.blocks} />
            </div>
          ))}
        </div>
      )}
      {footer && (
        <div className="dp-docx__footer" style={{ bottom: setup.footerDistance, left: setup.marginLeft, right: setup.marginRight }}>
          <Blocks blocks={footer} />
        </div>
      )}
    </div>
    {comments && <CommentsMargin pageRef={pageRef} comments={comments} />}
    </div>
  );
}

/** Is `el` actually visible on its page (not in the clipped-away part of a paragraph slice)? */
function shownOnPage(el: HTMLElement): boolean {
  const slice = el.closest('.dp-docx__slice');
  if (!slice) return true;
  const r = el.getBoundingClientRect();
  const s = slice.getBoundingClientRect();
  const y = (r.top + r.bottom) / 2;
  return y >= s.top && y <= s.bottom;
}

/**
 * Comment cards beside a page, each lined up with its comment mark in the text and pushed down
 * so they never overlap. Replies are shown inside their parent's card.
 */
function CommentsMargin({ pageRef, comments }: { pageRef: React.RefObject<HTMLDivElement | null>; comments: Map<string, DocxComment> }) {
  const [anchors, setAnchors] = useState<Array<{ id: string; y: number }>>([]);
  const { m, locale } = useI18n();
  const [tops, setTops] = useState<number[]>([]);
  const cardRefs = useRef<Array<HTMLDivElement | null>>([]);

  // Find comment marks on the page after every render (layout and fonts can move them). It sets
  // state only when the marks moved, so it settles after one extra render.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const page = pageRef.current;
    if (!page) return;
    const box = page.getBoundingClientRect();
    const scale = page.offsetHeight ? box.height / page.offsetHeight : 1;
    const seen = new Set<string>();
    const found: Array<{ id: string; y: number }> = [];
    for (const el of page.querySelectorAll<HTMLElement>('[data-comment-ref]')) {
      const id = el.dataset.commentRef!;
      if (seen.has(id) || !shownOnPage(el)) continue;
      seen.add(id);
      found.push({ id, y: (el.getBoundingClientRect().top - box.top) / scale });
    }
    // Replies go inside their parent's card when the parent is on this page.
    const roots = found.filter((a) => {
      const parent = comments.get(a.id)?.parentId;
      return !(parent && seen.has(parent));
    });
    roots.sort((a, b) => a.y - b.y);
    setAnchors((prev) => (JSON.stringify(prev) === JSON.stringify(roots) ? prev : roots));
  });

  useLayoutEffect(() => {
    let next = 0;
    const out = anchors.map((a, i) => {
      const top = Math.max(a.y - 4, next);
      next = top + (cardRefs.current[i]?.offsetHeight ?? 60) + 8;
      return top;
    });
    setTops((prev) => (prev.length === out.length && prev.every((v, i) => Math.abs(v - out[i]!) < 0.5) ? prev : out));
  }, [anchors]);

  const highlight = (id: string, on: boolean) => {
    pageRef.current?.querySelectorAll(`[data-comments~="${CSS.escape(id)}"]`).forEach((el) => el.classList.toggle('dp-docx__commented--active', on));
  };
  const date = (iso?: string) => {
    if (!iso) return '';
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });
  };
  const entry = (c: DocxComment) => (
    <div className="dp-docx__comment-entry" data-done={c.done || undefined}>
      <div className="dp-docx__comment-head">
        <strong>{c.author ?? m.unknownAuthor}</strong>
        {c.date && <span>{date(c.date)}</span>}
        {c.done && <span className="dp-badge">{m.resolved}</span>}
      </div>
      <Blocks blocks={c.blocks} />
    </div>
  );

  return (
    <aside className="dp-docx__comments" style={{ width: COMMENTS_WIDTH, marginLeft: COMMENTS_GAP }} aria-label={m.comments}>
      {anchors.map((a, i) => {
        const c = comments.get(a.id);
        if (!c) return null;
        const replies = [...comments.values()].filter((r) => r.parentId === c.id);
        return (
          <div
            key={a.id}
            ref={(el) => {
              cardRefs.current[i] = el;
            }}
            className="dp-docx__comment"
            style={{ top: tops[i] ?? a.y }}
            onMouseEnter={() => highlight(c.id, true)}
            onMouseLeave={() => highlight(c.id, false)}
          >
            {entry(c)}
            {replies.map((r) => (
              <Fragment key={r.id}>{entry(r)}</Fragment>
            ))}
          </div>
        );
      })}
    </aside>
  );
}

/** One placed piece: a block, some table rows, or a slice of a paragraph that continues elsewhere. */
function PageItemView({ doc, item }: { doc: DocxDocument; item: PageItem }) {
  const block = doc.sections[item.section]!.blocks[item.block] as Block;
  if (item.rows && block.type === 'table') {
    return (
      <BlockBox block={block}>
        <TableView table={block} rowStart={item.rows[0]} rowEnd={item.rows[1]} repeatHeader={item.repeatHeader} />
      </BlockBox>
    );
  }
  if (item.clip) {
    return (
      <div className="dp-docx__slice" style={{ height: item.clip[1] - item.clip[0] }}>
        <div style={{ marginTop: -item.clip[0] }}>
          <BlockBox block={block} />
        </div>
      </div>
    );
  }
  return <BlockBox block={block} />;
}
