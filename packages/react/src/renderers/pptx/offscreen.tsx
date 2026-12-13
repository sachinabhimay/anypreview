/** Slides drawn outside the slide list: for the thumbnails and for printing. */
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import type { Presentation, Slide } from '@anypreview/core';
import { cloneForPrint, type PrintJob } from '../../print';
import type { ThumbnailProvider } from '../../types';
import { SlideCanvas, SlideContext, type SlideRenderContext } from './slide';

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
export function modelThumbnails(pres: Presentation, ctx: SlideRenderContext): ThumbnailProvider {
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
export function renderedPrintJob(pres: Presentation, ctx: SlideRenderContext): PrintJob {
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

/** One sheet per visible slide at the slide's own size (hidden slides are skipped, as in PowerPoint). */
export function slidesPrintJob(root: HTMLElement, pres: Presentation): PrintJob {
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
