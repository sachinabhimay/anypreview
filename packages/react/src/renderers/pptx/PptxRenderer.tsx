import { useCallback, useEffect, useMemo, useRef, useState, type Ref } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import type { Presentation, Slide } from '@anypreview/core';
import { slideText } from '@anypreview/core/internal/extract/slides';
import type { NavigationHandle, RendererProps, ThumbnailProvider } from '../../types';
import type { CitationSlideShape } from '../../citations/hosts';
import { useNearBlocks } from '../../virtual';
import { useBlobUrls } from '../../useObjectUrl';
import { useFitScale, usePageTracking } from '../../fit';
import { domThumbnails } from '../../outline';
import { SlideCanvas, SlideContext, type SlideRenderContext } from './slide';
import { citationShapes } from './citation-shapes';
import { useI18n } from '../../messages';
import { cloneForPrint, type PrintJob } from '../../print';
import { useParsed } from '../../parse';

/** Decks with more slides than this draw only the slides near the view (the rest keep their size). */
const LONG_DECK = 30;

/** A slide drawn at its own size, scaled by `scale`, outside the slide list (thumbnails, printing). */
function ScaledSlide({ ctx, slide, pres, scale }: { ctx: SlideRenderContext; slide: Slide; pres: Presentation; scale: number }) {
  return (
    <SlideContext.Provider value={ctx}>
      <div style={{ width: pres.width * scale, height: pres.height * scale, overflow: 'hidden' }}>
        <div style={{ transform: scale === 1 ? undefined : `scale(${scale})`, transformOrigin: 'top left' }}>
          <SlideCanvas slide={slide} width={pres.width} height={pres.height} />
        </div>
      </div>
    </SlideContext.Provider>
  );
}

/** Thumbnails drawn from the model, so slides that are not mounted get one too. */
function modelThumbnails(pres: Presentation, ctx: SlideRenderContext): ThumbnailProvider {
  return {
    count: pres.slides.length,
    aspect: () => pres.height / pres.width,
    render: (i, container, width) => {
      const slide = pres.slides[i];
      if (!slide) return;
      const host = document.createElement('div');
      host.setAttribute('aria-hidden', 'true');
      container.appendChild(host);
      const root = createRoot(host);
      root.render(<ScaledSlide ctx={ctx} slide={slide} pres={pres} scale={width / pres.width} />);
      return () => {
        root.unmount();
        host.remove();
      };
    },
  };
}

/** Every visible slide drawn off screen for printing (long decks do not have them all mounted). */
function renderedPrintJob(pres: Presentation, ctx: SlideRenderContext): PrintJob {
  const host = document.createElement('div');
  const root = createRoot(host);
  const shown = pres.slides.filter((sl) => !sl.hidden);
  flushSync(() =>
    root.render(
      <>
        {shown.map((sl) => (
          <div key={sl.number}>
            <ScaledSlide ctx={ctx} slide={sl} pres={pres} scale={1} />
          </div>
        ))}
      </>,
    ),
  );
  const pages = [...host.children].map((el) => ({ node: cloneForPrint(el.firstElementChild as HTMLElement), width: pres.width, height: pres.height }));
  root.unmount();
  return { pages };
}

export default function PptxRenderer({ data, detection, zoom, options, onInfo, registerNavigation }: RendererProps) {
  const { m } = useI18n();
  const result = useParsed(detection.kind === 'odp' ? 'odp' : detection.kind === 'ppt' ? 'ppt' : 'pptx', data, options);
  if (result.status === 'pending') {
    return (
      <div className="dp-message" role="status">
        <div className="dp-spinner" aria-hidden />
        <span>{m.reading}</span>
      </div>
    );
  }
  const parsed: { pres: Presentation } | { error: Error } = result.status === 'ready' ? { pres: result.model as Presentation } : { error: result.error };

  if ('error' in parsed) {
    return (
      <div className="dp-message dp-message--error" role="alert">
        <strong>{m.readFailed('presentation')}</strong>
        <span>{parsed.error.message}</span>
      </div>
    );
  }
  return <PresentationView pres={parsed.pres} zoom={zoom} onInfo={onInfo} registerNavigation={registerNavigation} />;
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
  const presentingRef = useRef(presenting);
  presentingRef.current = presenting;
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
    [registerNavigation, pres.slides.length],
  );
  usePageTracking(rootRef, '[data-slide]', pres.slides.length, onInfo, registerNavigation && register, 'slide');
  const stageRef = useRef<HTMLDivElement>(null);

  // Long decks: only slides near the view are drawn; the others keep their frame (and size).
  const long = pres.slides.length > LONG_DECK;
  const listRef = useRef<HTMLDivElement>(null);
  const near = useNearBlocks(listRef, long ? pres.slides.length : 0, '200%', 2);

  // Slide titles make the outline; rendered slides make the thumbnails.
  useEffect(() => {
    const titled = pres.slides.some((sl) => sl.title);
    onInfo?.({ outline: titled ? pres.slides.map((sl) => ({ title: sl.title ?? m.slideTitle(sl.number), page: sl.number })) : [] });
  }, [pres, onInfo, m]);

  const goTo = useCallback(
    (n: number) => {
      if (presenting !== undefined) setPresenting(Math.min(Math.max(n, 1), pres.slides.length));
      else rootRef.current?.querySelector(`[data-slide="${n}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    },
    [presenting, pres.slides.length],
  );

  const ctx: SlideRenderContext = useMemo(() => ({ media, onSlideLink: goTo }), [media, goTo]);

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
  }, [pres, media, long, ctx, onInfo]);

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
          if (presentingRef.current !== undefined) setPresenting(u + 1);
          else root.querySelector(`[data-slide="${u + 1}"]`)?.scrollIntoView({ block: 'start' });
        },
      },
    });
    return () => onInfo?.({ regionPages: undefined });
  }, [pres, onInfo, presenting]);

  // Slide and shape citations (C3): each slide's own shapes, by id, name and place.
  useEffect(() => {
    const shapes = (u: number): CitationSlideShape[] | undefined => {
      const slide = pres.slides[u];
      return slide ? citationShapes(slide.elements) : undefined;
    };
    onInfo?.({ citationSlides: { count: pres.slides.length, width: pres.width, height: pres.height, shapes } });
    return () => onInfo?.({ citationSlides: undefined });
  }, [pres, onInfo]);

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

/** Full-screen slideshow: arrow keys / click to advance, Esc to leave. Hidden slides are skipped. */
/** One sheet per visible slide at the slide's own size (hidden slides are skipped, as in PowerPoint). */
function slidesPrintJob(root: HTMLElement, pres: Presentation): PrintJob {
  const pages: NonNullable<PrintJob['pages']> = [];
  for (const fig of root.querySelectorAll<HTMLElement>('[data-slide]')) {
    if (fig.dataset.hidden) continue;
    const inner = fig.querySelector<HTMLElement>('.dp-pptx__frame > div');
    if (!inner) continue;
    const copy = cloneForPrint(inner);
    copy.style.transform = 'none';
    pages.push({ node: copy, width: pres.width, height: pres.height });
  }
  return { pages };
}

function Presenter({
  pres,
  index,
  onChange,
  onClose,
  stageRef,
}: {
  pres: Presentation;
  index: number;
  onChange: (n: number) => void;
  onClose: () => void;
  /** The stage, where citations of the slide shown are drawn. */
  stageRef?: Ref<HTMLDivElement>;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: window.innerWidth, h: window.innerHeight });
  const { m, num, dir } = useI18n();
  const shown = pres.slides.filter((s) => !s.hidden);
  // A hidden slide is shown when asked for by number (a citation, the toolbar), as PowerPoint's
  // "go to slide" does (C3B); stepping from it goes on to the shown slides around it.
  const asked = pres.slides[index - 1];
  const slide = asked && (asked.hidden || shown.length === 0) ? asked : (shown.find((s) => s.number === index) ?? shown[0] ?? pres.slides[0]!);
  // Shown slides up to this one: its place in the count (a hidden slide counts as the one before it).
  const before = shown.filter((s) => s.number < slide.number).length;
  const pos = slide.hidden ? Math.max(0, before - 1) : before;
  // The slide we came from stays underneath while the new one plays its transition.
  const [previous, setPrevious] = useState<number>();
  const shownRef = useRef(slide.number);
  useEffect(() => {
    if (shownRef.current === slide.number) return;
    const forward = slide.number > shownRef.current;
    const animate = forward && slide.transition && slide.transition.type !== 'cut';
    setPrevious(animate ? shownRef.current : undefined);
    shownRef.current = slide.number;
    if (!animate) return;
    // animationend doesn't fire in hidden tabs or with reduced motion; drop the old slide anyway.
    const timer = setTimeout(() => setPrevious(undefined), (slide.transition?.durationMs ?? 0) + 100);
    return () => clearTimeout(timer);
  }, [slide.number, slide.transition]);
  const prevSlide = previous !== undefined ? pres.slides[previous - 1] : undefined;

  // Keep the latest onClose without re-running the full-screen effect on every render.
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    const el = ref.current;
    el?.focus();
    void el?.requestFullscreen?.().catch(() => {});
    const onResize = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    const onFs = () => {
      if (!document.fullscreenElement) closeRef.current();
    };
    window.addEventListener('resize', onResize);
    document.addEventListener('fullscreenchange', onFs);
    return () => {
      window.removeEventListener('resize', onResize);
      document.removeEventListener('fullscreenchange', onFs);
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    };
  }, []);

  const step = (d: number) => {
    const next = slide.hidden ? (d > 0 ? shown.find((s) => s.number > slide.number) : shown.findLast((s) => s.number < slide.number)) : shown[pos + d];
    if (next) onChange(next.number);
    else if (d > 0) onClose();
  };
  const scale = Math.min(size.w / pres.width, size.h / pres.height);

  return createPortal(
    <div
      ref={ref}
      className="dp-presenter"
      tabIndex={-1}
      role="dialog"
      aria-label={m.slideshow(pos + 1, shown.length)}
      dir={dir}
      onClick={() => step(1)}
      onKeyDown={(e) => {
        if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'].includes(e.key)) step(1);
        else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'].includes(e.key)) step(-1);
        else if (e.key === 'Home') onChange(shown[0]!.number);
        else if (e.key === 'End') onChange(shown[shown.length - 1]!.number);
        else if (e.key === 'Escape') onClose();
        else return;
        e.preventDefault();
      }}
    >
      <div ref={stageRef} className="dp-presenter__stage" style={{ width: pres.width * scale, height: pres.height * scale }}>
        {prevSlide && (
          <div className="dp-presenter__layer" aria-hidden>
            <div style={{ transform: `scale(${scale})`, transformOrigin: 'top left' }}>
              <SlideCanvas slide={prevSlide} width={pres.width} height={pres.height} />
            </div>
          </div>
        )}
        <div
          key={slide.number}
          className={`dp-presenter__layer${prevSlide && slide.transition ? ` dp-trans dp-trans--${transitionClass(slide.transition.type)}` : ''}`}
          data-dir={slide.transition?.dir}
          style={prevSlide && slide.transition ? { animationDuration: `${slide.transition.durationMs}ms` } : undefined}
          onAnimationEnd={() => setPrevious(undefined)}
        >
          <div style={{ transform: `scale(${scale})`, transformOrigin: 'top left' }}>
            <SlideCanvas slide={slide} width={pres.width} height={pres.height} />
          </div>
        </div>
      </div>
      <div className="dp-presenter__count">
        {slide.hidden ? m.hidden : `${num(pos + 1)} / ${num(shown.length)}`}
      </div>
    </div>,
    document.body,
  );
}

/** Transitions we animate directly; the rest play as a fade. */
function transitionClass(type: string): string {
  if (['push', 'cover', 'pull'].includes(type)) return 'push';
  if (['wipe', 'split', 'zoom'].includes(type)) return type;
  return 'fade';
}
