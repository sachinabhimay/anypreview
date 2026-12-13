/** Presentations: .pptx, .ppt and .odp, all read into one slide model. */
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { Presentation } from '@anypreview/core';
import { slideText } from '@anypreview/core/internal/extract/slides';
import type { CitationSlideShape } from '../../citations/hosts';
import { useFitScale, usePageTracking } from '../../fit';
import { useI18n } from '../../messages';
import { domThumbnails } from '../../outline';
import { parserKind, useParsed } from '../../parse';
import type { NavigationHandle, RendererProps } from '../../types';
import { useLatest } from '../../useLatest';
import { useBlobUrls } from '../../useObjectUrl';
import { useNearBlocks } from '../../virtual';
import { Loading, ReadFailed } from '../Message';
import { citationShapes } from './citation-shapes';
import { modelThumbnails, renderedPrintJob, slidesPrintJob } from './offscreen';
import { Presenter } from './Presenter';
import { SlideCanvas, SlideContext, type SlideRenderContext } from './slide';

/** Decks with more slides than this draw only the slides near the view (the rest keep their size). */
const LONG_DECK = 30;

export default function PptxRenderer({ data, detection, zoom, options, onInfo, registerNavigation }: RendererProps) {
  const result = useParsed(parserKind(detection.kind, ['pptx', 'ppt', 'odp']), data, options);
  if (result.status === 'pending') return <Loading />;
  if (result.status === 'error') return <ReadFailed what="presentation" error={result.error} />;
  return <PresentationView pres={result.model} zoom={zoom} onInfo={onInfo} registerNavigation={registerNavigation} />;
}

function PresentationView({ pres, zoom, onInfo, registerNavigation }: { pres: Presentation } & Pick<RendererProps, 'zoom' | 'onInfo' | 'registerNavigation'>) {
  const media = useBlobUrls(pres.media, () =>
    [...pres.media].map(([path, m]) => [path, new Blob([m.bytes as BlobPart], { type: m.mime })] as [string, Blob]),
  );
  const rootRef = useRef<HTMLDivElement>(null);
  const { m } = useI18n();
  const [showNotes, setShowNotes] = useState(false);
  const [presenting, setPresenting] = useState<number>();
  const hasNotes = pres.slides.some((s) => s.notes);
  // Fit modes use one slide plus its caption and the gutter around it.
  const natural = useMemo(() => ({ w: pres.width + 48, h: pres.height + 72 }), [pres]);
  const scale = useFitScale(rootRef, zoom, natural, onInfo, { x: 0, y: 0 });
  // While presenting, going to a page (a citation, the toolbar) shows that slide in the slideshow.
  const presentingRef = useLatest(presenting);
  const register = useCallback(
    (nav: NavigationHandle | null) =>
      registerNavigation?.(
        nav && {
          ...nav,
          goTo: (page, offset) => {
            if (presentingRef.current !== undefined) setPresenting(Math.min(Math.max(page, 1), pres.slides.length));
            else nav.goTo(page, offset);
          },
        },
      ),
    [registerNavigation, pres.slides.length, presentingRef],
  );
  usePageTracking(rootRef, '[data-slide]', pres.slides.length, onInfo, registerNavigation && register, 'slide');
  const stageRef = useRef<HTMLDivElement>(null);

  // Long decks: only slides near the view are drawn; the others keep their frame (and size).
  const long = pres.slides.length > LONG_DECK;
  const listRef = useRef<HTMLDivElement>(null);
  const near = useNearBlocks(listRef, long ? pres.slides.length : 0, '200%', 2);

  const goTo = useCallback(
    (n: number) => {
      if (presenting !== undefined) setPresenting(Math.min(Math.max(n, 1), pres.slides.length));
      else rootRef.current?.querySelector(`[data-slide="${n}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    },
    [presenting, pres.slides.length],
  );

  const ctx: SlideRenderContext = useMemo(() => ({ media, onSlideLink: goTo }), [media, goTo]);

  usePresentationReport({ pres, ctx, long, rootRef, listRef, show: { at: presenting, stageRef, goTo: setPresenting }, onInfo });

  return (
    <SlideContext.Provider value={ctx}>
      <div ref={rootRef} className="dp-pptx">
        <div className="dp-subbar">
          <span>{pres.unsupported.length > 0 ? m.notShownYet(pres.unsupported) : m.slideCount(pres.slides.length)}</span>
          <span className="dp-row">
            {hasNotes && (
              <label className="dp-check">
                <input type="checkbox" checked={showNotes} onChange={(e) => setShowNotes(e.target.checked)} /> {m.speakerNotes}
              </label>
            )}
            <button type="button" className="dp-btn dp-btn--primary" onClick={() => setPresenting(pres.slides.find((s) => !s.hidden)?.number ?? 1)}>
              {m.present}
            </button>
          </span>
        </div>
        <div ref={listRef} className="dp-pptx__slides">
          {pres.slides.map((slide, i) => (
            <figure
              key={slide.number}
              id={`dp-slide-${slide.number}`}
              data-slide={slide.number}
              data-block={long ? i : undefined}
              className="dp-pptx__item"
              data-hidden={slide.hidden || undefined}
              aria-label={m.slideTitle(slide.number)}
              style={{ contentVisibility: 'auto', containIntrinsicSize: `auto ${pres.width * scale}px auto ${pres.height * scale + 32}px` }}
            >
              <div className="dp-pptx__frame" style={{ width: pres.width * scale, height: pres.height * scale }}>
                {(!long || near.has(i)) && (
                  <div style={{ transform: `scale(${scale})`, transformOrigin: 'top left' }}>
                    <SlideCanvas slide={slide} width={pres.width} height={pres.height} />
                  </div>
                )}
              </div>
              <figcaption className="dp-pptx__caption">
                {slide.number}
                {slide.hidden && <span className="dp-badge">{m.hidden}</span>}
              </figcaption>
              {showNotes && slide.notes && <div className="dp-pptx__notes" style={{ width: pres.width * scale }}>{slide.notes}</div>}
            </figure>
          ))}
        </div>
      </div>
      {presenting !== undefined && <Presenter pres={pres} index={presenting} onChange={setPresenting} onClose={() => setPresenting(undefined)} stageRef={stageRef} />}
    </SlideContext.Provider>
  );
}

interface Report {
  pres: Presentation;
  ctx: SlideRenderContext;
  /** Most slides are not drawn. */
  long: boolean;
  rootRef: RefObject<HTMLDivElement | null>;
  listRef: RefObject<HTMLDivElement | null>;
  /** The slideshow: the slide shown, its stage, and how to move it. */
  show: { at: number | undefined; stageRef: RefObject<HTMLDivElement | null>; goTo: (n: number) => void };
  onInfo: RendererProps['onInfo'];
}

/** What a deck reports to the viewer: outline, thumbnails, printing, search, and its slides for citations. */
function usePresentationReport({ pres, ctx, long, rootRef, listRef, show, onInfo }: Report): void {
  const { m } = useI18n();
  const { at: presenting, stageRef, goTo: present } = show;
  const presentingRef = useLatest(presenting);
  // Slide titles make the outline; rendered slides make the thumbnails.
  useEffect(() => {
    const titled = pres.slides.some((sl) => sl.title);
    onInfo?.({ outline: titled ? pres.slides.map((sl) => ({ title: sl.title ?? m.slideTitle(sl.number), page: sl.number })) : [] });
  }, [pres, onInfo, m]);

  // Thumbnails and printing: from the drawn slides, or for long decks from the model. Long decks
  // also get a search index over every slide's text (most slides are not in the page).
  useEffect(() => {
    const root = listRef.current;
    if (!root) return;
    if (!long) {
      onInfo?.({ thumbnails: domThumbnails(root, '[data-slide] .dp-pptx__frame > div > *', pres.slides.length), print: () => slidesPrintJob(root, pres), searchIndex: undefined });
      return;
    }
    const frame = (i: number) => root.querySelector(`[data-block="${i}"] .dp-pptx__frame`);
    onInfo?.({
      thumbnails: modelThumbnails(pres, ctx),
      print: () => renderedPrintJob(pres, ctx),
      searchIndex: {
        units: pres.slides.length,
        text: (i) => slideText(pres.slides[i]!),
        // The frame only: slide numbers and notes are not part of the index.
        element: (i) => (frame(i)?.querySelector('.dp-slide') ? frame(i) : null),
        reveal: (i) => root.querySelector(`[data-block="${i}"]`)?.scrollIntoView({ block: 'start' }),
      },
    });
    return () => onInfo?.({ searchIndex: undefined });
  }, [pres, long, ctx, listRef, onInfo]);

  // Region citations: each slide, in points (the deck is in CSS px).
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    // In the slideshow, only the slide shown is drawn, on the stage; going to another slide shows it.
    // Read live: a caller may hold this before the slideshow opens or moves.
    const element = (u: number) => {
      const at = presentingRef.current;
      return at !== undefined ? (at === u + 1 ? stageRef.current : null) : root.querySelector<HTMLElement>(`[data-slide="${u + 1}"] .dp-pptx__frame`);
    };
    onInfo?.({
      regionPages: {
        count: pres.slides.length,
        geometry: () => ({ width: pres.width * 0.75, height: pres.height * 0.75, unit: 'pt' }),
        element,
        reveal: (u) => {
          if (presentingRef.current !== undefined) present(u + 1);
          else root.querySelector(`[data-slide="${u + 1}"]`)?.scrollIntoView({ block: 'start' });
        },
      },
    });
    return () => onInfo?.({ regionPages: undefined });
  }, [pres, onInfo, presenting, rootRef, presentingRef, stageRef, present]);

  // Slide and shape citations (C3): each slide's own shapes, by id, name and place.
  useEffect(() => {
    const shapes = (u: number): CitationSlideShape[] | undefined => {
      const slide = pres.slides[u];
      return slide ? citationShapes(slide.elements) : undefined;
    };
    onInfo?.({ citationSlides: { count: pres.slides.length, width: pres.width, height: pres.height, shapes } });
    return () => onInfo?.({ citationSlides: undefined });
  }, [pres, onInfo]);
}
