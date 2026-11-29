/**
 * Printing. The printable content goes into a hidden, same-origin iframe that holds only the
 * document (with our stylesheet, light theme), so neither the host page nor the viewer's controls
 * print and the host needs no print styles of its own.
 *
 * Renderers describe what to print (`RendererInfo.print`):
 * - `pages`: fixed-size pages (PDF, Word, slides, TIFF), one sheet of paper each, at their own size;
 * - `flow`: flowing content the browser paginates (code, text, Markdown, tables, sheets);
 * - `html`: a whole HTML document printed as is, in a sandbox without scripts.
 */

export interface PrintPage {
  node: Node;
  /** Page size in CSS px. */
  width: number;
  height: number;
}

export interface PrintJob {
  pages?: PrintPage[];
  flow?: Node;
  /** Paper orientation for flowing content. */
  landscape?: boolean;
  /** A complete HTML document, printed in a script-free sandbox. */
  html?: string;
  /** Extra CSS for the print document. */
  css?: string;
  /** Called once printing is done (e.g. to release object URLs). */
  cleanup?: () => void;
}

const px = (n: number) => `${Math.round(n * 100) / 100}px`;

/** The page's stylesheets, so cloned content looks as it does on screen. */
function copiedStyles(): string {
  return [...document.querySelectorAll('style, link[rel="stylesheet"]')].map((el) => el.outerHTML).join('\n');
}

function printCss(job: PrintJob): string {
  const base = `
html, body { margin: 0; padding: 0; background: #fff; }
/* The viewer root is a full-height flex box on screen; on paper it is a plain block. */
.dp-root.dp-print { display: block; height: auto; min-height: 0; overflow: visible; border: 0; border-radius: 0; box-shadow: none; container-type: normal; background: #fff; color: #000; }
.dp-print-page > * { box-shadow: none !important; }
.dp-print img { break-inside: avoid; }
* { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
`;
  if (job.pages?.length) {
    // One named @page per distinct size, so mixed sizes (landscape sections, odd slides) print right.
    const sizes: string[] = [];
    const rules: string[] = [];
    for (const p of job.pages) {
      const key = `${px(p.width)} ${px(p.height)}`;
      if (!sizes.includes(key)) sizes.push(key);
    }
    sizes.forEach((size, i) => rules.push(`@page dp${i} { size: ${size}; margin: 0; }\n.dp-print-page[data-size="${i}"] { page: dp${i}; }`));
    return `${base}
@page { size: ${sizes[0]}; margin: 0; }
${rules.join('\n')}
.dp-print-page { position: relative; overflow: hidden; break-after: page; break-inside: avoid; margin: 0; flex: none; }
.dp-print-page:last-child { break-after: auto; }
${job.css ?? ''}`;
  }
  return `${base}
@page { ${job.landscape ? 'size: landscape; ' : ''}margin: 14mm; }
${job.css ?? ''}`;
}

/** Wait (briefly) for images and fonts in the print document. */
async function settled(doc: Document) {
  const images = [...doc.images].map((img) => (img.complete ? Promise.resolve() : img.decode().catch(() => undefined)));
  await Promise.race([Promise.all(images), new Promise((r) => setTimeout(r, 5000))]);
  await Promise.race([doc.fonts?.ready, new Promise((r) => setTimeout(r, 3000))]);
}

let current: HTMLIFrameElement | undefined;

/** Print a job from a hidden frame. Resolves once the browser's print dialog has been opened. */
export async function printJob(job: PrintJob, opts: { title?: string; lang?: string; dir?: string } = {}): Promise<void> {
  current?.remove();
  const frame = document.createElement('iframe');
  current = frame;
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.title = opts.title ?? 'Print';
  frame.className = 'dp-print-frame';
  Object.assign(frame.style, { position: 'fixed', right: '0', bottom: '0', width: '0', height: '0', border: '0', visibility: 'hidden' });

  const loaded = new Promise<void>((resolve) => frame.addEventListener('load', () => resolve(), { once: true }));
  if (job.html !== undefined) {
    // Untrusted HTML: same origin only so we can call print(); no scripts.
    frame.setAttribute('sandbox', 'allow-same-origin allow-modals');
    frame.srcdoc = job.html;
  } else {
    const title = (opts.title ?? '').replace(/[<&]/g, (c) => (c === '<' ? '&lt;' : '&amp;'));
    frame.srcdoc = `<!doctype html><html${opts.lang ? ` lang="${opts.lang}"` : ''}><head><meta charset="utf-8"><title>${title}</title>${copiedStyles()}<style>${printCss(job)}</style></head><body></body></html>`;
  }
  document.body.append(frame);
  await loaded;

  const win = frame.contentWindow!;
  const doc = frame.contentDocument!;
  if (job.html === undefined) {
    const root = doc.createElement('div');
    root.className = 'dp-root dp-print';
    root.dataset.theme = 'light';
    if (opts.dir) root.dir = opts.dir;
    if (job.pages?.length) {
      const sizes: string[] = [];
      for (const p of job.pages) {
        const key = `${px(p.width)} ${px(p.height)}`;
        if (!sizes.includes(key)) sizes.push(key);
        const page = doc.createElement('div');
        page.className = 'dp-print-page';
        page.dataset.size = String(sizes.indexOf(key));
        page.style.width = px(p.width);
        page.style.height = px(p.height);
        page.append(doc.importNode(p.node, true));
        root.append(page);
      }
    } else if (job.flow) {
      root.append(doc.importNode(job.flow, true));
    }
    doc.body.append(root);
  }
  await settled(doc);

  const done = () => {
    job.cleanup?.();
    // Leave the frame until the dialog is gone (Safari and Firefox print asynchronously).
    setTimeout(() => {
      if (current === frame) current = undefined;
      frame.remove();
    }, 1000);
  };
  win.addEventListener('afterprint', done, { once: true });
  win.focus();
  win.print();
}

/**
 * A deep copy of rendered content that survives moving into the print frame: canvases become
 * images, media become their poster, and anything marked `[data-print-skip]` is dropped.
 */
export function cloneForPrint(el: Element): HTMLElement {
  const copy = el.cloneNode(true) as HTMLElement;
  const sources = el.querySelectorAll('canvas');
  copy.querySelectorAll('canvas').forEach((c, i) => {
    const src = sources[i];
    const img = document.createElement('img');
    try {
      img.src = src ? src.toDataURL('image/png') : '';
    } catch {
      return; // tainted canvas: leave it blank
    }
    img.style.cssText = c.style.cssText;
    img.width = c.width;
    img.height = c.height;
    img.className = c.className;
    c.replaceWith(img);
  });
  copy.querySelectorAll('video').forEach((v) => {
    if (v.poster) {
      const img = document.createElement('img');
      img.src = v.poster;
      img.style.cssText = v.style.cssText;
      img.className = v.className;
      v.replaceWith(img);
    } else v.remove();
  });
  copy.querySelectorAll('audio, [data-print-skip], .dp-subbar, .dp-copytab').forEach((n) => n.remove());
  copy.querySelectorAll('[tabindex]').forEach((n) => n.removeAttribute('tabindex'));
  return copy;
}
