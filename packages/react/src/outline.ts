import type { OutlineItem, ThumbnailProvider } from './types';

/**
 * Helpers for renderers that draw pages as DOM (Word, PowerPoint, Markdown): build an outline from
 * heading elements, and thumbnails by cloning page elements.
 */

/**
 * Nest headings by level into an outline. Each heading is tagged with `data-dp-outline` so the
 * viewer can scroll to it; `pageOf` gives the 1-based page it sits on.
 */
export function domOutline(
  headings: HTMLElement[],
  level: (el: HTMLElement) => number,
  pageOf?: (el: HTMLElement) => number | undefined,
): OutlineItem[] {
  const root: OutlineItem[] = [];
  const stack: Array<{ level: number; item: OutlineItem }> = [];
  headings.forEach((el, i) => {
    const title = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (!title) return;
    el.dataset.dpOutline = String(i);
    const lv = level(el);
    const item: OutlineItem = { title, page: pageOf?.(el), dest: `[data-dp-outline="${i}"]` };
    while (stack.length && stack[stack.length - 1]!.level >= lv) stack.pop();
    const parent = stack[stack.length - 1]?.item;
    if (parent) (parent.items ??= []).push(item);
    else root.push(item);
    stack.push({ level: lv, item });
  });
  return root;
}

/** 1-based index of the page element (matching `selector` under `root`) containing `el`. */
export function pageIndexOf(el: HTMLElement, root: HTMLElement, selector: string): number | undefined {
  const page = el.closest(selector);
  if (!page) return undefined;
  const i = [...root.querySelectorAll(selector)].indexOf(page);
  return i >= 0 ? i + 1 : undefined;
}

/**
 * Thumbnails made by cloning rendered pages. The clone keeps its stylesheet context by being wrapped
 * in empty copies of its ancestors' classes (up to `root`); `unscale` drops a page's own transform.
 */
export function domThumbnails(root: HTMLElement, selector: string, count: number, options: { unscale?: boolean } = {}): ThumbnailProvider {
  const pageAt = (i: number) => root.querySelectorAll<HTMLElement>(selector)[i];
  return {
    count,
    aspect: (i) => {
      const el = pageAt(i);
      return el && el.offsetWidth ? el.offsetHeight / el.offsetWidth : 1.294;
    },
    render: (i, container, width) => {
      const el = pageAt(i);
      if (!el || !el.offsetWidth) return;
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      const s = width / w;

      const clone = el.cloneNode(true) as HTMLElement;
      if (options.unscale) clone.style.transform = '';
      for (const n of [clone, ...clone.querySelectorAll<HTMLElement>('[id], [data-dp-outline], [data-slide], [data-cell]')]) {
        n.removeAttribute('id');
        n.removeAttribute('data-dp-outline');
        n.removeAttribute('data-slide');
      }
      // Links and controls in a preview must not be reachable.
      for (const n of clone.querySelectorAll<HTMLElement>('a, button, input, [tabindex]')) n.setAttribute('tabindex', '-1');

      let inner: HTMLElement = clone;
      for (let a = el.parentElement; a && a !== root.parentElement; a = a.parentElement) {
        const shell = document.createElement('div');
        shell.className = a.className;
        shell.style.cssText = 'display:block;margin:0;padding:0;transform:none;width:auto;height:auto;min-height:0;overflow:visible;position:static;';
        shell.appendChild(inner);
        inner = shell;
      }
      const box = document.createElement('div');
      box.className = 'dp-thumb__clone';
      box.style.width = `${w}px`;
      box.style.height = `${h}px`;
      box.style.transform = `scale(${s})`;
      box.appendChild(inner);
      container.style.height = `${h * s}px`;
      container.replaceChildren(box);
      return () => container.replaceChildren();
    },
  };
}
