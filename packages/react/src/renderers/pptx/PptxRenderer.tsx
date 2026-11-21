import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { parsePptx, type Presentation } from '@doc-preview/core';
import type { RendererProps } from '../../types';
import { useBlobUrls } from '../../useObjectUrl';
import { SlideCanvas, SlideContext, type SlideRenderContext } from './slide';

export default function PptxRenderer({ data, zoom, onInfo }: RendererProps) {
  const parsed = useMemo((): { pres: Presentation } | { error: Error } => {
    try {
      return { pres: parsePptx(data) };
    } catch (err) {
      return { error: err instanceof Error ? err : new Error(String(err)) };
    }
  }, [data]);

  if ('error' in parsed) {
    return (
      <div className="dp-message dp-message--error" role="alert">
        <strong>The presentation could not be read.</strong>
        <span>{parsed.error.message}</span>
      </div>
    );
  }
  return <PresentationView pres={parsed.pres} zoom={zoom} onInfo={onInfo} />;
}

function PresentationView({ pres, zoom, onInfo }: { pres: Presentation; zoom: number; onInfo?: RendererProps['onInfo'] }) {
  const media = useBlobUrls(pres.media, () =>
    [...pres.media].map(([path, m]) => [path, new Blob([m.bytes as BlobPart], { type: m.mime })] as [string, Blob]),
  );
  const rootRef = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(1);
  const [showNotes, setShowNotes] = useState(false);
  const [presenting, setPresenting] = useState<number>();
  const [current, setCurrent] = useState(1);
  const hasNotes = pres.slides.some((s) => s.notes);
  const scale = fit * zoom;

  useEffect(() => onInfo?.({ pageCount: pres.slides.length }), [pres, onInfo]);

  // Fit slides to the viewer width at 100% zoom.
  useLayoutEffect(() => {
    const scroller = rootRef.current?.parentElement;
    if (!scroller) return;
    const update = () => setFit(Math.min(1, (scroller.clientWidth - 48) / pres.width));
    update();
    const ro = new ResizeObserver(update);
    ro.observe(scroller);
    return () => ro.disconnect();
  }, [pres.width]);

  // Track the slide in view for the counter: the last slide whose top has passed the upper third.
  useEffect(() => {
    const root = rootRef.current;
    const scroller = root?.parentElement;
    if (!root || !scroller) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const line = scroller.getBoundingClientRect().top + scroller.clientHeight / 3;
      let n = 1;
      for (const el of root.querySelectorAll<HTMLElement>('[data-slide]')) {
        if (el.getBoundingClientRect().top <= line) n = Number(el.dataset.slide);
        else break;
      }
      setCurrent(n);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      scroller.removeEventListener('scroll', onScroll);
      cancelAnimationFrame(frame);
    };
  }, [pres, scale]);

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
          <span>
            Slide {current} of {pres.slides.length}
            {pres.unsupported.length > 0 && ` · Not shown yet: ${pres.unsupported.join(', ')}`}
          </span>
          <span className="dp-row">
            {hasNotes && (
              <label className="dp-check">
                <input type="checkbox" checked={showNotes} onChange={(e) => setShowNotes(e.target.checked)} /> Speaker notes
              </label>
            )}
            <button type="button" className="dp-btn dp-btn--primary" onClick={() => setPresenting(pres.slides.find((s) => !s.hidden)?.number ?? 1)}>
              Present
            </button>
          </span>
        </div>
        <div className="dp-pptx__slides">
          {pres.slides.map((slide) => (
            <figure key={slide.number} id={`dp-slide-${slide.number}`} data-slide={slide.number} className="dp-pptx__item" data-hidden={slide.hidden || undefined} aria-label={`Slide ${slide.number}`}>
              <div className="dp-pptx__frame" style={{ width: pres.width * scale, height: pres.height * scale }}>
                <div style={{ transform: `scale(${scale})`, transformOrigin: 'top left' }}>
                  <SlideCanvas slide={slide} width={pres.width} height={pres.height} />
                </div>
              </div>
              <figcaption className="dp-pptx__caption">
                {slide.number}
                {slide.hidden && <span className="dp-badge">Hidden</span>}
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
function Presenter({ pres, index, onChange, onClose }: { pres: Presentation; index: number; onChange: (n: number) => void; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: window.innerWidth, h: window.innerHeight });
  const shown = pres.slides.filter((s) => !s.hidden);
  const pos = Math.max(0, shown.findIndex((s) => s.number === index));
  const slide = shown[pos] ?? pres.slides[index - 1]!;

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
      aria-label={`Slideshow, slide ${pos + 1} of ${shown.length}`}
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
      <div style={{ width: pres.width * scale, height: pres.height * scale }}>
        <div style={{ transform: `scale(${scale})`, transformOrigin: 'top left' }}>
          <SlideCanvas slide={slide} width={pres.width} height={pres.height} />
        </div>
      </div>
      <div className="dp-presenter__count">
        {pos + 1} / {shown.length}
      </div>
    </div>,
    document.body,
  );
}
