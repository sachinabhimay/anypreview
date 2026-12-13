import { useEffect, useRef, useState, type Ref } from 'react';
import { createPortal } from 'react-dom';
import type { Presentation } from '@anypreview/core';
import { useI18n } from '../../messages';
import { useLatest } from '../../useLatest';
import { SlideCanvas } from './slide';

/** Full-screen slideshow: arrow keys / click to advance, Esc to leave. Hidden slides are skipped. */
export function Presenter({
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
  const closeRef = useLatest(onClose);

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
  }, [closeRef]);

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
