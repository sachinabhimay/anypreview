/** A Word document as laid-out pages, with its comments, tracked changes and, when editing, the paragraph editor. */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { DocxDocument, DocxNote, DocxRevision, MarkupMode } from '@anypreview/core';
import { revisionAuthors, revisionView } from '@anypreview/core/internal/docx/revisions';
import { useFitScale, usePageTracking } from '../../fit';
import { useI18n } from '../../messages';
import type { RendererProps } from '../../types';
import { useBlobUrls } from '../../useObjectUrl';
import { useNearBlocks } from '../../virtual';
import { Loading } from '../Message';
import { Blocks, DocxContext, type DocxRenderContext } from './blocks';
import { ChangeCard } from './ChangeCard';
import { COMMENTS_SPACE } from './CommentsMargin';
import { MeasureCopy, useDocxLayout, type DocxLayout } from './measure';
import { Page } from './Page';
import { contentWidth } from './paginate';
import { ParagraphEditor } from './ParagraphEditor';
import { ReviewBar } from './ReviewBar';
import { useDocxReport } from './useDocxReport';
import { useParagraphEditing, type DocxEditProps } from './useParagraphEditing';
import { useReview, type Decisions } from './useReview';

interface DocxViewProps extends Pick<RendererProps, 'zoom' | 'onInfo' | 'registerNavigation'> {
  doc: DocxDocument;
  /** Tracked changes accepted or rejected in the session, by `DocxRevision.at`. */
  decisions?: Decisions;
  edit?: DocxEditProps;
}

export function DocxView({ doc: source, decisions, zoom, onInfo, registerNavigation, edit }: DocxViewProps) {
  const { m } = useI18n();
  // Tracked changes: the document as the chosen markup mode shows it (Word opens in Simple Markup).
  // Everything below, layout included, works on that, so pages follow the mode.
  const { revisions } = source;
  const [markup, setMarkup] = useState<MarkupMode>('simple');
  const decide = useMemo(() => (decisions?.size ? (r: DocxRevision) => (r.at === undefined ? undefined : decisions.get(r.at)) : undefined), [decisions]);
  const doc = useMemo(() => revisionView(source, markup, decide), [source, markup, decide]);
  const authors = useMemo(() => revisionAuthors(source), [source]);
  /** blob: URLs for embedded images (shared, reference-counted cache). */
  const media = useBlobUrls(doc.media, () => [...doc.media].map(([path, i]) => [path, new Blob([i.bytes as BlobPart], { type: i.mime })] as [string, Blob]));
  const rootRef = useRef<HTMLDivElement>(null);
  const pagesRef = useRef<HTMLDivElement>(null);
  const focusDocument = () => rootRef.current?.focus({ preventScroll: true });

  // Re-measured whenever web fonts finish loading (they change line breaks), in slices (long
  // documents never freeze the page); the previous layout stays until the new one is ready.
  const fontEpoch = useFontEpoch();
  const { layout, slice, measureRef } = useDocxLayout(doc, fontEpoch);
  // Fonts loaded, or the text changed (an edit): a new layout is on its way.
  const reflowing = layout?.epoch !== fontEpoch || layout?.doc !== doc;
  // Pages show the document they were laid out for, until the next layout (an edit can add or remove blocks).
  const pages = layout?.pages;
  const long = layout?.long;

  const [showComments, setShowComments] = useState(doc.comments.length > 0);
  const comments = useMemo(() => new Map(doc.comments.map((c) => [c.id, c])), [doc]);
  // Fit modes use the widest page (plus the gutter around pages) and the first page's height.
  const natural = useMemo(() => {
    const margin = showComments ? COMMENTS_SPACE : 0;
    return { w: Math.max(...doc.sections.map((s) => s.page.width)) + margin + 32, h: doc.sections[0]!.page.height + 40 };
  }, [doc, showComments]);
  // Scale with a transform, not CSS zoom: zoom can re-wrap text differently from the measured
  // layout, while a transform is purely visual. The outer box reserves the scaled size for scrolling.
  const scale = useFitScale(rootRef, zoom, natural, onInfo, { x: 8, y: 0 });
  const pagesSize = useSize(pagesRef, !!layout);
  usePageTracking(rootRef, '.dp-docx__page', pages?.length ?? 0, onInfo, registerNavigation, 'page');
  // Long documents: only pages within two screens of the view are drawn; the others keep their frame.
  const near = useNearBlocks(pagesRef, long ? (pages?.length ?? 0) : 0, '200%', 2);

  const ctxRef = useRef<DocxRenderContext>(undefined);
  useDocxReport({ layout, pagesRef, ctxRef, onInfo });
  const onInternalLink = useInternalLinks(rootRef, long);
  const ctx: DocxRenderContext = { media, pageNumber: 1, pageCount: pages?.length ?? 1, tabSize: doc.defaultTabStop, onInternalLink, layoutEpoch: fontEpoch, revisions, authors };
  ctxRef.current = ctx;

  const editing = useParagraphEditing({ doc, edit, pagesRef, pages, near, hasLayout: !!layout, reflowing, scale, focusDocument });
  const review = useReview({ doc, revisions, decisions, markup, setMarkup, dx: edit?.dx, pagesRef, pages, near, scale, focusDocument });
  const { writable, editor } = editing;
  const { selected, pending } = review;
  const endnotes = useMemo(() => doc.notes.filter((n) => n.kind === 'endnote'), [doc]);
  const pagesClass = ['dp-docx__pages', writable && 'dp-docx__pages--editing', review.hasRevisions && markup === 'simple' && 'dp-docx__pages--simple'].filter(Boolean).join(' ');

  return (
    <div ref={rootRef} className="dp-docx">
      <MeasureCopy slice={slice} ctx={ctx} measureRef={measureRef} noteWidth={contentWidth(doc.sections[0]!)} />
      {doc.unsupported.length > 0 && <div className="dp-docx__notice">{m.notShownYet(doc.unsupported)}</div>}
      {(doc.comments.length > 0 || review.hasRevisions) && (
        <ReviewBar
          comments={doc.comments.length}
          showComments={showComments}
          onShowComments={setShowComments}
          changes={
            review.hasRevisions
              ? {
                  count: edit ? pending.length : revisions!.length,
                  markup,
                  onMarkup: setMarkup,
                  onAll: writable && pending.length > 0 ? (decision) => review.resolve(pending, decision) : undefined,
                }
              : undefined
          }
        />
      )}
      {layout ? (
        <div className="dp-docx__scaler" style={pagesSize ? { width: pagesSize.w * scale, height: pagesSize.h * scale } : undefined}>
          <div // NOSONAR: delegates clicks and keys of the editable paragraphs, which are focusable themselves
            ref={pagesRef}
            className={pagesClass}
            style={{ transform: scale !== 1 ? `scale(${scale})` : undefined }}
            onClick={(e) => {
              if (!review.onClick(e)) editing.onClick(e);
            }}
            onKeyDown={(e) => {
              if (!review.onKeyDown(e)) editing.onKeyDown(e);
            }}
          >
            {layout.pages.map((page, i) => (
              <DocxContext.Provider key={i} value={{ ...ctx, pageNumber: i + 1 }}>
                <Page doc={layout.doc} page={page} comments={showComments ? comments : undefined} block={long ? i : undefined} drawn={!long || near.has(i)} />
              </DocxContext.Provider>
            ))}
            {editor && (
              <ParagraphEditor
                key={editor.open.key}
                paragraph={editor.entry.paragraph}
                at={editor.entry.at}
                runs={editor.open.runs}
                originals={editor.originals}
                box={editor.open.box}
                caret={editor.open.caret}
                canJoinPrev={editor.entry.prev !== undefined}
                canJoinNext={editor.entry.next !== undefined}
                labels={{ editor: m.paragraphEditor, formatting: m.textFormatting, bold: m.bold, italic: m.italic, underline: m.underline }}
                flushRef={editor.flushRef}
                onCommit={editor.commit}
              />
            )}
            {selected && <ChangeCard rev={selected.rev} box={selected.box} canDecide={writable && selected.isPending} onDecide={(d) => review.resolve([selected.rev], d)} onClose={review.close} />}
            {endnotes.length > 0 && (
              <DocxContext.Provider value={ctx}>
                <Endnotes notes={endnotes} width={doc.sections[doc.sections.length - 1]!.page.width} />
              </DocxContext.Provider>
            )}
          </div>
        </div>
      ) : (
        <Loading>{m.layingOut}</Loading>
      )}
    </div>
  );
}

function Endnotes({ notes, width }: { notes: DocxNote[]; width: number }) {
  const { m } = useI18n();
  return (
    <section className="dp-docx__notes" style={{ width }} aria-label={m.endnotes}>
      <h2 data-search-skip>{m.endnotes}</h2>
      {notes.map((n) => (
        <div key={n.label} id={`dp-note-endnote-${n.label}`} className="dp-docx__note">
          <Blocks blocks={n.blocks} />
        </div>
      ))}
    </section>
  );
}

/** Changes whenever web fonts finish loading. */
function useFontEpoch(): number {
  const [epoch, setEpoch] = useState(0);
  useEffect(() => {
    const fonts = document.fonts;
    if (!fonts) return;
    let alive = true;
    const bump = () => alive && setEpoch((e) => e + 1);
    void fonts.ready.then(bump);
    fonts.addEventListener?.('loadingdone', bump);
    return () => {
      alive = false;
      fonts.removeEventListener?.('loadingdone', bump);
    };
  }, []);
  return epoch;
}

/** An element's own size, transforms aside, once it is there (`mounted`). */
function useSize(ref: RefObject<HTMLElement | null>, mounted: boolean): { w: number; h: number } | undefined {
  const [size, setSize] = useState<{ w: number; h: number }>();
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setSize({ w: el.offsetWidth, h: el.offsetHeight });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref, mounted]);
  return size;
}

/** Goes to a bookmark or heading, by its anchor. */
function useInternalLinks(rootRef: RefObject<HTMLDivElement | null>, long: DocxLayout['long']): (anchor: string) => void {
  const longRef = useRef(long);
  longRef.current = long;
  return useCallback(
    (anchor: string) => {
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
    },
    [rootRef],
  );
}
