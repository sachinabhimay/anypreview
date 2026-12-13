import { Fragment, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { DocxComment } from '@anypreview/core';
import { useI18n } from '../../messages';
import { Blocks } from './blocks';

/** Width of the comment margin beside each page, and its gap. */
const COMMENTS_WIDTH = 248;
const COMMENTS_GAP = 16;
/** What the margin adds to a page's width. */
export const COMMENTS_SPACE = COMMENTS_WIDTH + COMMENTS_GAP;
const MARGIN_STYLE = { width: COMMENTS_WIDTH, marginLeft: COMMENTS_GAP };

/** The margin's room beside a page that is not drawn. */
export const EmptyCommentsMargin = () => <aside className="dp-docx__comments" style={MARGIN_STYLE} aria-hidden />;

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
export function CommentsMargin({ pageRef, comments }: { pageRef: RefObject<HTMLDivElement | null>; comments: Map<string, DocxComment> }) {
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
    <aside className="dp-docx__comments" style={MARGIN_STYLE} aria-label={m.comments}>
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
