import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { type Presentation } from '@doc-preview/core';
import type { RendererProps } from '../../types';
import { useBlobUrls } from '../../useObjectUrl';
import { useFitScale, usePageTracking } from '../../fit';
import { domThumbnails } from '../../outline';
import { SlideCanvas, SlideContext, type SlideRenderContext } from './slide';
import { useI18n } from '../../messages';
import { cloneForPrint, type PrintJob } from '../../print';
import { useParsed } from '../../parse';

export default function PptxRenderer({ data, detection, zoom, options, onInfo, registerNavigation }: RendererProps) {
  const { m } = useI18n();
  const result = useParsed(detection.kind === 'odp' ? 'odp' : 'pptx', data, options);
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
  usePageTracking(rootRef, '[data-slide]', pres.slides.length, onInfo, registerNavigation, 'slide');

  // Slide titles make the outline; rendered slides make the thumbnails.
  useEffect(() => {
    const titled = pres.slides.some((sl) => sl.title);
    onInfo?.({ outline: titled ? pres.slides.map((sl) => ({ title: sl.title ?? m.slideTitle(sl.number), page: sl.number })) : [] });
  }, [pres, onInfo, m]);
  useEffect(() => {
    const root = rootRef.current?.querySelector<HTMLElement>('.dp-pptx__slides');
    if (root) onInfo?.({ thumbnails: domThumbnails(root, '[data-slide] .dp-pptx__frame > div > *', pres.slides.length), print: () => slidesPrintJob(root, pres) });
  }, [pres, media, onInfo]);

  const goTo = useCallback(
    (n: number) => {
      if (presenting !== undefined) setPresenting(Math.min(Math.max(n, 1), pres.slides.length));
      else rootRef.current?.querySelector(`[data-slide="${n}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    },
    [presenting, pres.slides.length],
  );

  const ctx: SlideRenderContext = useMemo(() => ({ media, onSlideLink: goTo }), [media, goTo]);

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
        <div className="dp-pptx__slides">
          {pres.slides.map((slide) => (
            <figure key={slide.number} id={`dp-slide-${slide.number}`} data-slide={slide.number} className="dp-pptx__item" data-hidden={slide.hidden || undefined} aria-label={m.slideTitle(slide.number)} style={{ contentVisibility: 'auto', containIntrinsicSize: `auto ${pres.width * scale}px auto ${pres.height * scale + 32}px` }}>
              <div className="dp-pptx__frame" style={{ width: pres.width * scale, height: pres.height * scale }}>
                <div style={{ transform: `scale(${scale})`, transformOrigin: 'top left' }}>
                  <SlideCanvas slide={slide} width={pres.width} height={pres.height} />
                </div>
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
      {presenting !== undefined && <Presenter pres={pres} index={presenting} onChange={setPresenting} onClose={() => setPresenting(undefined)} />}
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

function Presenter({ pres, index, onChange, onClose }: { pres: Presentation; index: number; onChange: (n: number) => void; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: window.innerWidth, h: window.innerHeight });
  const { m, num, dir } = useI18n();
  const shown = pres.slides.filter((s) => !s.hidden);
  const pos = Math.max(0, shown.findIndex((s) => s.number === index));
  const slide = shown[pos] ?? pres.slides[index - 1]!;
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
    const next = shown[pos + d];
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
      <div className="dp-presenter__stage" style={{ width: pres.width * scale, height: pres.height * scale }}>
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
        {num(pos + 1)} / {num(shown.length)}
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
