import { useLayoutEffect, useState } from 'react';
import type { SheetComment } from '@anypreview/core';
import { useI18n } from '../../messages';
import { Runs } from './Runs';

/** A note or comment thread, placed beside its cell like Excel's hover card. */
export function CommentPopover({ comment, table, canvas, rtl }: { comment: SheetComment; table: React.RefObject<HTMLTableElement | null>; canvas: React.RefObject<HTMLDivElement | null>; rtl: boolean }) {
  const [pos, setPos] = useState<{ x: number; y: number }>();
  const { m, locale } = useI18n();
  useLayoutEffect(() => {
    const td = table.current?.querySelector<HTMLElement>(`[data-cell="${comment.row},${comment.col}"]`);
    const host = canvas.current;
    if (!td || !host) {
      setPos(undefined);
      return;
    }
    const scale = host.offsetWidth ? host.getBoundingClientRect().width / host.offsetWidth : 1;
    const a = td.getBoundingClientRect();
    const h = host.getBoundingClientRect();
    setPos({ x: ((rtl ? a.left : a.right) - h.left) / scale + (rtl ? -8 : 8), y: (a.top - h.top) / scale });
  }, [comment, table, canvas, rtl]);
  if (!pos) return null;
  const date = (iso?: string) => {
    if (!iso) return '';
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });
  };
  return (
    <div
      className={`dp-xl__comment${comment.threaded ? ' dp-xl__comment--thread' : ''}`}
      role="note"
      aria-label={comment.threaded ? m.comment : m.note}
      style={rtl ? { right: `calc(100% - ${pos.x}px)`, top: pos.y } : { left: pos.x, top: pos.y }}
    >
      {comment.thread.map((e, i) => (
        <div key={i} className="dp-xl__comment-entry">
          {(e.author || e.date) && comment.threaded && (
            <div className="dp-xl__comment-head">
              <strong>{e.author ?? m.unknownAuthor}</strong>
              {e.date && <span>{date(e.date)}</span>}
            </div>
          )}
          <div className="dp-xl__comment-body">{e.runs ? <Runs runs={e.runs} /> : e.text}</div>
        </div>
      ))}
    </div>
  );
}
