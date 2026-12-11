import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { Fragment, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { Block, DocxComment, DocxDocument, DocxRevision, DocxTextMap, MarkupMode } from '@anypreview/core';
import { revisionAuthors, revisionView } from '@anypreview/core/internal/docx/revisions';
import { docxTextMap } from '@anypreview/core/internal/extract/docx';
import type { RendererProps, ThumbnailProvider } from '../../types';
import { BlockBox, Blocks, DocxContext, TableView, type DocxRenderContext } from './blocks';
import { useBlobUrls } from '../../useObjectUrl';
import { useFitScale, usePageTracking } from '../../fit';
import { domOutline, domThumbnails, pageIndexOf } from '../../outline';
import { I18nContext, useI18n, type I18n } from '../../messages';
import { useNearBlocks } from '../../virtual';
import { collectText } from '../../search';
import { cloneForPrint, type PrintJob } from '../../print';
import { useParsed } from '../../parse';
import type { DocxOp, DocxPart, DocxRun } from '@anypreview/core/edit';
import { applyEdits, caretLength, editableEntries, editKey, offsetAt, originalsOf, ParagraphEditor, useDocxDecisions, useDocxEditing, useDocxEdits, type CommitAction, type DocxEditing, type EditKey, type EditableEntry, type Originals } from './editing';
import { columnLayout, contentWidth, type PageItem, type PageModel } from './paginate';
import { MeasureCopy, useDocxLayout } from './measure';
import { docxCitationText, domEdges, pageFlows, type EdgeOffset } from './flow';

/** Width of the comment margin beside each page, and its gap. */
const COMMENTS_WIDTH = 248;
const COMMENTS_GAP = 16;

export default function DocxRenderer({ data, detection, zoom, options, onInfo, registerNavigation, editing }: RendererProps) {
  const { m } = useI18n();
  // Editing (E4): DOCX is read with sources, so editable paragraphs know where they are in the file.
  const sources = !!editing && detection.kind === 'docx';
  const result = useParsed(detection.kind === 'odt' ? 'odt' : detection.kind === 'doc' ? 'doc' : 'docx', data, options, (sources ? { sources: true } : undefined) as never);
  const dx = useDocxEditing(data, detection.kind, editing, onInfo);
  const edits = useDocxEdits(dx?.session);
  const decisions = useDocxDecisions(dx?.session);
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
  return <DocxView doc={shown ?? parsed.doc} decisions={decisions} zoom={zoom} onInfo={onInfo} registerNavigation={registerNavigation} edit={dx && editing && originals ? { dx, edits, originals, writable: editing.mode !== 'view' } : undefined} />;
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

/** The tracked change open in its card, and where the card goes (unscaled page coordinates). */
interface SelectedChange {
  rev: number;
  box: { top: number; left: number };
}

function DocxView({ doc: source, decisions, zoom, onInfo, registerNavigation, edit }: { doc: DocxDocument; decisions?: ReadonlyMap<number, 'accept' | 'reject'>; edit?: DocxEditProps } & Pick<RendererProps, 'zoom' | 'onInfo' | 'registerNavigation'>) {
  // Tracked changes: the document as the chosen markup mode shows it (Word opens in Simple Markup).
  // Everything below, layout included, works on that, so pages follow the mode.
  const revisions = source.revisions;
  const hasRevisions = !!revisions?.length;
  const [markup, setMarkup] = useState<MarkupMode>('simple');
  const decide = useMemo(() => (decisions?.size ? (r: DocxRevision) => (r.at === undefined ? undefined : decisions.get(r.at)) : undefined), [decisions]);
  const doc = useMemo(() => revisionView(source, markup, decide), [source, markup, decide]);
  const authors = useMemo(() => revisionAuthors(source), [source]);
  /** Changes still to accept or reject (those of the body; others cannot be decided here). */
  const pendingChanges = useMemo(() => (revisions ?? []).filter((r) => r.at !== undefined && !decisions?.has(r.at)), [revisions, decisions]);
  const media = useMediaUrls(doc);
  const rootRef = useRef<HTMLDivElement>(null);
  const [fontEpoch, setFontEpoch] = useState(0);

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

  // Re-measure whenever web fonts finish loading: they change line breaks. Measured in slices (long documents never freeze the page); the previous layout stays until the new one is ready.
  const { layout, slice, measureRef } = useDocxLayout(doc, fontEpoch);
  // Fonts loaded, or the text changed (an edit): a new layout is on its way.
  const needsMeasure = layout?.epoch !== fontEpoch || layout?.doc !== doc;
  const [showComments, setShowComments] = useState(doc.comments.length > 0);
  const { m } = useI18n();
  const comments = useMemo(() => new Map(doc.comments.map((c) => [c.id, c])), [doc]);
  const endnotes = useMemo(() => doc.notes.filter((n) => n.kind === 'endnote'), [doc]);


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

  // Long documents: only pages within two screens of the view are drawn; the others keep their frame.
  const long = layout?.long;
  const longRef = useRef(long);
  longRef.current = long;
  const near = useNearBlocks(pagesRef, long ? (pages?.length ?? 0) : 0, '200%', 2);
  const i18n = useI18n();

  // The text extractText gives, and where each block lies in it: citations map it to the pages.
  const flowMap = useMemo(() => (layout ? docxTextMap(layout.doc) : undefined), [layout]);

  // Headings make the outline; laid-out pages make the thumbnails. Both follow re-layouts. Long
  // documents take them, and a search index, from what was read at layout time instead.
  useEffect(() => {
    const root = pagesRef.current;
    if (!root || !pages) return;
    // Where text sits on pages not drawn, from the layout (C5C), loaded when citations ask.
    const citationText = (map: DocxTextMap, edge: EdgeOffset) => {
      const l = layout && { doc: layout.doc, pages, m: layout.m, map, edge };
      const top = l ? (page: number, offset: number) => import('./tops').then((t) => t.pageTop(l, page, offset)) : undefined;
      return docxCitationText(map, pageFlows(map, pages, edge), root, top);
    };
    if (long && layout) {
      // Off-screen pages (thumbnails, printing) use the current context when they are drawn.
      const ctx = () => ({ ...ctxRef.current!, pageCount: pages.length });
      const notes = () => root.querySelector<HTMLElement>('.dp-docx__notes');
      onInfo?.({
        outline: long.outline,
        thumbnails: modelThumbnails(layout.doc, pages, ctx, i18n),
        print: () => renderedPrintJob(layout.doc, pages, ctx, i18n, notes()),
        searchIndex: {
          // Every page, then the endnotes (always drawn) as one more unit.
          units: pages.length + (notes() ? 1 : 0),
          text: (u) => (u < pages.length ? long.texts[u] : collectText(notes()!).text),
          element: (u) => (u < pages.length ? root.querySelector(`[data-block="${u}"] > .dp-docx__page[data-drawn]`) : notes()),
          reveal: (u) => (u < pages.length ? root.querySelector(`[data-block="${u}"]`) : notes())?.scrollIntoView({ block: 'start' }),
        },
        citationText: flowMap && citationText(flowMap, (key, y) => long.offsets.get(`${key}@${y}`)),
      });
      return () => onInfo?.({ searchIndex: undefined, citationText: undefined });
    }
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
      citationText: flowMap && citationText(flowMap, domEdges(root)),
    });
    return () => onInfo?.({ citationText: undefined });
  }, [pages, onInfo, long, layout, i18n, flowMap]);

  // Region citations: each laid-out page, in points (the layout is in CSS px).
  useEffect(() => {
    const root = pagesRef.current;
    if (!root || !pages || !layout) return;
    const row = (u: number) => root.querySelectorAll<HTMLElement>(':scope > .dp-docx__pagerow')[u];
    onInfo?.({
      regionPages: {
        count: pages.length,
        geometry: (u) => {
          const page = pages[u];
          if (!page) return undefined;
          const { width, height } = pageSize(layout.doc, page);
          return { width: width * 0.75, height: height * 0.75, unit: 'pt' };
        },
        element: (u) => row(u)?.querySelector<HTMLElement>(':scope > .dp-docx__page') ?? null,
        // The set page size: a page that grew past it (content that could not break) keeps its own coordinates.
        area: (u) => {
          const page = pages[u];
          return page ? pageSize(layout.doc, page) : undefined;
        },
        reveal: (u) => row(u)?.scrollIntoView({ block: 'start' }),
      },
    });
    return () => onInfo?.({ regionPages: undefined });
  }, [pages, layout, onInfo]);

  const onInternalLink = useCallback((anchor: string) => {
    const root = rootRef.current?.querySelector('.dp-docx__pages');
    const find = () =>
      root?.querySelector<HTMLElement>(`[id="${CSS.escape(anchor)}"]`) ??
      [...(root?.querySelectorAll<HTMLElement>('[data-anchor]') ?? [])].find((el) => el.dataset.anchor!.split(' ').includes(anchor));
    const target = find();
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    // Long documents: the target's page may not be drawn. Go to the page, then to the target once it draws.
    const page = longRef.current?.anchors.get(anchor);
    if (page === undefined || !root) return;
    root.querySelector(`[data-block="${page}"]`)?.scrollIntoView({ block: 'start' });
    let tries = 0;
    const settle = () => {
      const el = find();
      if (el) el.scrollIntoView({ block: 'start' });
      else if (++tries < 30) requestAnimationFrame(settle);
    };
    requestAnimationFrame(settle);
  }, []);

  const baseCtx: DocxRenderContext = {
    media,
    pageNumber: 1,
    pageCount: pages?.length ?? 1,
    tabSize: doc.defaultTabStop,
    onInternalLink,
    layoutEpoch: fontEpoch,
    revisions,
    authors,
  };
  const ctxRef = useRef<DocxRenderContext>(undefined);
  ctxRef.current = baseCtx;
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
  // A new layout (web fonts loaded, an edit) only adds paragraphs to the tab order: taking the
  // attribute off and on again would drop the focus of a paragraph the reader is on. If the layout
  // replaced the focused paragraph's element, the focus moves to its replacement.
  const focusedPara = useRef<{ el: HTMLElement; key: string }>(undefined);
  useLayoutEffect(() => {
    const root = pagesRef.current;
    if (!root || !writable || !pages) return;
    for (const p of root.querySelectorAll<HTMLElement>('.dp-docx__page [data-source]')) p.tabIndex = 0;
    const was = focusedPara.current;
    if (was && !was.el.isConnected && (!document.activeElement || document.activeElement === document.body)) {
      root.querySelector<HTMLElement>(`.dp-docx__page [data-source="${CSS.escape(was.key)}"]`)?.focus({ preventScroll: true });
    }
    // `near`: long documents draw pages as they scroll into view, and those join the tab order too.
  }, [writable, pages, near]);
  useEffect(() => {
    const root = pagesRef.current;
    if (!root || !writable) return;
    const onFocusIn = (e: FocusEvent) => {
      const p = e.target as HTMLElement;
      focusedPara.current = p.matches('.dp-docx__page [data-source]') && p.dataset.source ? { el: p, key: p.dataset.source } : undefined;
    };
    root.addEventListener('focusin', onFocusIn);
    return () => {
      root.removeEventListener('focusin', onFocusIn);
      focusedPara.current = undefined;
      for (const p of root.querySelectorAll<HTMLElement>('.dp-docx__page [data-source][tabindex]')) p.removeAttribute('tabindex');
    };
  }, [writable, hasLayout]);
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

  // ---- tracked changes: open a change's card, accept or reject it ----
  const [selected, setSelected] = useState<SelectedChange>();
  useEffect(() => setSelected(undefined), [doc]);
  const selectChange = (el: HTMLElement) => {
    const root = pagesRef.current;
    if (!root) return;
    const base = root.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    setSelected({ rev: Number(el.dataset.rev), box: { top: (r.bottom - base.top) / scale + 4, left: (r.left - base.left) / scale } });
  };
  // The selected change is highlighted wherever its pieces are.
  useLayoutEffect(() => {
    const root = pagesRef.current;
    if (!root || !selected) return;
    const els = root.querySelectorAll<HTMLElement>(`.dp-docx__page [data-rev="${selected.rev}"]`);
    for (const el of els) el.dataset.selected = '';
    return () => els.forEach((el) => delete el.dataset.selected);
  }, [selected, pages]);
  // All Markup: changes are in the tab order; Enter or Space opens one's card.
  useLayoutEffect(() => {
    const root = pagesRef.current;
    if (!root || markup !== 'all' || !hasRevisions) return;
    const els = [...root.querySelectorAll<HTMLElement>('.dp-docx__page [data-rev]')];
    for (const el of els) el.tabIndex = 0;
    return () => els.forEach((el) => el.removeAttribute('tabindex'));
  }, [markup, hasRevisions, pages, near]);
  /** Accept or reject changes as one undo step (a move's two halves together). */
  const resolve = (revs: DocxRevision[], decision: 'accept' | 'reject') => {
    if (!edit) return;
    const moves = new Set(revs.flatMap((r) => (r.move ? [r.move] : [])));
    const all = moves.size ? (revisions ?? []).filter((r) => revs.includes(r) || (r.move && moves.has(r.move) && (r.kind === 'moveFrom' || r.kind === 'moveTo'))) : revs;
    const ops = all.filter((r) => r.at !== undefined && !decisions?.has(r.at)).map((r): DocxOp => ({ type: 'docx.resolveRevision', at: r.at!, decision }));
    setSelected(undefined);
    if (ops.length) edit.dx.session.dispatch(ops);
    rootRef.current?.focus({ preventScroll: true });
  };
  /** Clicks on changes: a change bar in Simple Markup shows All Markup; a change in All Markup opens its card. */
  const onReviewClick = (e: React.MouseEvent<HTMLDivElement>): boolean => {
    if (!hasRevisions) return false;
    const target = e.target as Element;
    const block = target.closest<HTMLElement>('.dp-docx__page .dp-docx__block[data-changed]');
    if (markup === 'simple' && block && e.clientX < block.getBoundingClientRect().left) {
      setMarkup('all');
      return true;
    }
    const change = target.closest<HTMLElement>('.dp-docx__page [data-rev]');
    if (markup === 'all' && change) {
      selectChange(change);
      return true;
    }
    return false;
  };
  const onReviewKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): boolean => {
    if (e.key === 'Escape' && selected) {
      setSelected(undefined);
      return true;
    }
    const change = e.target as HTMLElement;
    if (markup !== 'all' || (e.key !== 'Enter' && e.key !== ' ') || !change.matches('.dp-docx__page [data-rev]')) return false;
    e.preventDefault();
    selectChange(change);
    return true;
  };
  const selectedRev = selected && revisions?.[selected.rev];

  return (
    <div ref={rootRef} className="dp-docx">
      <MeasureCopy slice={slice} ctx={baseCtx} measureRef={measureRef} noteWidth={noteWidth} />
      {doc.unsupported.length > 0 && <div className="dp-docx__notice">{m.notShownYet(doc.unsupported)}</div>}
      {(doc.comments.length > 0 || hasRevisions) && (
        <div className="dp-subbar">
          {doc.comments.length > 0 && (
            <span className="dp-docx__review">
              <span>{m.commentCount(doc.comments.length)}</span>
              <label className="dp-check">
                <input type="checkbox" checked={showComments} onChange={(e) => setShowComments(e.target.checked)} /> {m.showComments}
              </label>
            </span>
          )}
          {hasRevisions && (
            <span className="dp-docx__review">
              <span>{m.changeCount(edit ? pendingChanges.length : revisions!.length)}</span>
              <label className="dp-check">
                {m.markup}
                <select className="dp-select" value={markup} onChange={(e) => setMarkup(e.target.value as MarkupMode)}>
                  {(['all', 'simple', 'final', 'original'] as const).map((mode) => (
                    <option key={mode} value={mode}>
                      {m.markupMode(mode)}
                    </option>
                  ))}
                </select>
              </label>
              {writable && pendingChanges.length > 0 && (
                <>
                  <button type="button" className="dp-btn" onClick={() => resolve(pendingChanges, 'accept')}>
                    {m.acceptAll}
                  </button>
                  <button type="button" className="dp-btn" onClick={() => resolve(pendingChanges, 'reject')}>
                    {m.rejectAll}
                  </button>
                </>
              )}
            </span>
          )}
        </div>
      )}
      {pages ? (
        <div className="dp-docx__scaler" style={pagesSize ? { width: pagesSize.w * scale, height: pagesSize.h * scale } : undefined}>
        <div // NOSONAR: delegates clicks and keys of the editable paragraphs, which are focusable themselves
          ref={pagesRef}
          className={`dp-docx__pages${writable ? ' dp-docx__pages--editing' : ''}${hasRevisions && markup === 'simple' ? ' dp-docx__pages--simple' : ''}`}
          style={{ transform: scale !== 1 ? `scale(${scale})` : undefined }}
          onClick={(e) => {
            if (!onReviewClick(e) && writable) onPagesClick(e);
          }}
          onKeyDown={(e) => {
            if (!onReviewKeyDown(e) && writable) onPagesKeyDown(e);
          }}
        >
          {pages.map((page, pi) => (
            <DocxContext.Provider key={pi} value={{ ...baseCtx, pageNumber: pi + 1 }}>
              <Page doc={layout!.doc} page={page} comments={showComments ? comments : undefined} block={long ? pi : undefined} drawn={!long || near.has(pi)} />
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
          {selected && selectedRev && (
            <ChangeCard
              rev={selectedRev}
              box={selected.box}
              canDecide={writable && selectedRev.at !== undefined && !decisions?.has(selectedRev.at)}
              onDecide={(d) => resolve([selectedRev], d)}
              onClose={() => setSelected(undefined)}
            />
          )}
          {endnotes.length > 0 && (
            <DocxContext.Provider value={baseCtx}>
              <section className="dp-docx__notes" style={{ width: doc.sections[doc.sections.length - 1]!.page.width }} aria-label={m.endnotes}>
                <h2 data-search-skip>{m.endnotes}</h2>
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

/** A tracked change's card: what it did, who and when, and (when editing) Accept and Reject. */
function ChangeCard({ rev, box, canDecide, onDecide, onClose }: { rev: DocxRevision; box: { top: number; left: number }; canDecide: boolean; onDecide: (d: 'accept' | 'reject') => void; onClose: () => void }) {
  const { m, locale } = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
  }, [rev]);
  const date = rev.date && !Number.isNaN(new Date(rev.date).getTime()) ? new Date(rev.date).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' }) : undefined;
  return (
    <div
      ref={ref}
      className="dp-docx__change"
      role="dialog"
      aria-label={m.trackedChange}
      style={{ top: box.top, left: box.left }}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') onClose();
      }}
    >
      <div className="dp-docx__comment-head">
        <strong>{m.changeKind(rev.kind, rev.target)}</strong>
      </div>
      <div>
        {rev.author ?? m.unknownAuthor}
        {date && <span> · {date}</span>}
      </div>
      <div className="dp-docx__change-actions">
        {canDecide && (
          <>
            <button type="button" className="dp-btn dp-btn--primary" onClick={() => onDecide('accept')}>
              {m.accept}
            </button>
            <button type="button" className="dp-btn" onClick={() => onDecide('reject')}>
              {m.reject}
            </button>
          </>
        )}
        <button type="button" className="dp-btn dp-btn--text" onClick={onClose}>
          {m.close}
        </button>
      </div>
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

/**
 * One page at its paper size. In long documents (`block` set) a page far from the view is not drawn
 * (`drawn` false): its frame keeps the page's size and label, and its comment margin's width.
 */
/** Pages drawn outside the page list (thumbnails, printing), with the viewer's contexts. */
function OffscreenPages({ doc, pages, indexes, ctx, i18n }: { doc: DocxDocument; pages: PageModel[]; indexes: number[]; ctx: DocxRenderContext; i18n: I18n }) {
  return (
    <I18nContext.Provider value={i18n}>
      {indexes.map((i) => (
        <DocxContext.Provider key={i} value={{ ...ctx, pageNumber: i + 1 }}>
          <Page doc={doc} page={pages[i]!} />
        </DocxContext.Provider>
      ))}
    </I18nContext.Provider>
  );
}

const pageSize = (doc: DocxDocument, page: PageModel) => doc.sections[page.section]!.page;

/** Thumbnails drawn from the layout, so pages that are not drawn in the list get one too. */
function modelThumbnails(doc: DocxDocument, pages: PageModel[], ctx: () => DocxRenderContext, i18n: I18n): ThumbnailProvider {
  return {
    count: pages.length,
    aspect: (i) => {
      const p = pages[i] && pageSize(doc, pages[i]);
      return p ? p.height / p.width : 1.294;
    },
    render: (i, container, width) => {
      const page = pages[i];
      if (!page) return;
      const { width: w, height: h } = pageSize(doc, page);
      const s = width / w;
      const host = document.createElement('div');
      host.setAttribute('aria-hidden', 'true');
      host.style.cssText = `width:${w * s}px;height:${h * s}px;overflow:hidden`;
      const inner = document.createElement('div');
      inner.className = 'dp-docx__pages';
      inner.style.cssText = `transform:scale(${s});transform-origin:top left;padding:0;gap:0`;
      host.appendChild(inner);
      container.appendChild(host);
      const root = createRoot(inner);
      root.render(<OffscreenPages doc={doc} pages={pages} indexes={[i]} ctx={ctx()} i18n={i18n} />);
      return () => {
        host.remove();
        // The sidebar may drop a thumbnail while React is rendering; unmount once that is done.
        setTimeout(() => root.unmount(), 0);
      };
    },
  };
}

/** Every page drawn off screen for printing (long documents do not have them all drawn). */
function renderedPrintJob(doc: DocxDocument, pages: PageModel[], ctx: () => DocxRenderContext, i18n: I18n, notes: HTMLElement | null): PrintJob {
  const host = document.createElement('div');
  const root = createRoot(host);
  flushSync(() => root.render(<OffscreenPages doc={doc} pages={pages} indexes={pages.map((_, i) => i)} ctx={ctx()} i18n={i18n} />));
  // The endnotes are always drawn in the list; print them after the pages, as for short documents.
  if (notes) host.appendChild(notes.cloneNode(true));
  const job = docxPrintJob(host);
  root.unmount();
  return job;
}

function Page({ doc, page, comments, block, drawn = true }: { doc: DocxDocument; page: PageModel; comments?: Map<string, DocxComment>; block?: number; drawn?: boolean }) {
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
  const rowStyle: CSSProperties = { contentVisibility: 'auto', containIntrinsicSize: `auto ${setup.width}px auto ${setup.height}px` };
  const label = m.pageLabel(pageNumber, pageCount);
  if (!drawn) {
    return (
      <div className="dp-docx__pagerow" data-block={block} style={rowStyle}>
        <div className="dp-docx__page" style={style} role="region" aria-label={label} />
        {comments && <aside className="dp-docx__comments" style={{ width: COMMENTS_WIDTH, marginLeft: COMMENTS_GAP }} aria-hidden />}
      </div>
    );
  }
  // Long documents search every page from text read at layout time, which leaves headers and
  // footers out (they repeat on every page); the drawn pages match it.
  const skip = block !== undefined || undefined;
  return (
    // Off-screen pages skip layout and paint (short documents keep them in the DOM for search, copy and print).
    <div className="dp-docx__pagerow" data-block={block} style={rowStyle}>
    <div ref={pageRef} className="dp-docx__page" style={style} role="region" aria-label={label} data-drawn={skip}>
      {header && (
        <div className="dp-docx__header" data-search-skip={skip} style={{ top: setup.headerDistance, left: setup.marginLeft, right: setup.marginRight }}>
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
        <div className="dp-docx__footer" data-search-skip={skip} style={{ bottom: setup.footerDistance, left: setup.marginLeft, right: setup.marginRight }}>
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
  // Which block this is ("section:block"), for mapping text offsets to pages.
  const key = `${item.section}:${item.block}`;
  if ((item.rows || item.heights) && block.type === 'table') {
    return (
      <BlockBox block={block} data-key={key}>
        <TableView table={block} rowStart={item.rows?.[0]} rowEnd={item.rows?.[1]} repeatHeader={item.repeatHeader} heights={item.heights} cells={item.cells} />
      </BlockBox>
    );
  }
  if (item.clip) {
    return (
      <div className="dp-docx__slice" style={{ height: item.clip[1] - item.clip[0] }}>
        <div style={{ marginTop: -item.clip[0] }}>
          {item.wraps?.map((w, i) => (
            // An empty float where a picture on the earlier page stood (pushed down to its top by a zero-width one).
            <Fragment key={i}>
              <span className="dp-docx__wrap" style={{ float: w.side, width: 0, height: w.top }} />
              <span className="dp-docx__wrap" style={{ float: w.side, clear: w.side, width: w.width, height: w.height }} />
            </Fragment>
          ))}
          <BlockBox block={block} data-key={key} />
        </div>
      </div>
    );
  }
  return <BlockBox block={block} data-key={key} />;
}
