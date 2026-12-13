import { useEffect, useRef } from 'react';
import type { DocxRevision } from '@anypreview/core';
import { useI18n } from '../../messages';

/** A tracked change's card: what it did, who and when, and (when editing) Accept and Reject. */
export function ChangeCard({ rev, box, canDecide, onDecide, onClose }: { rev: DocxRevision; box: { top: number; left: number }; canDecide: boolean; onDecide: (d: 'accept' | 'reject') => void; onClose: () => void }) {
  const { m, locale } = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
  }, [rev]);
  const date = rev.date && !Number.isNaN(new Date(rev.date).getTime()) ? new Date(rev.date).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' }) : undefined;
  return (
    <div
      ref={ref}
      className="dp-docx__change"
      role="dialog"
      aria-label={m.trackedChange}
      style={{ top: box.top, left: box.left }}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') onClose();
      }}
    >
      <div className="dp-docx__comment-head">
        <strong>{m.changeKind(rev.kind, rev.target)}</strong>
      </div>
      <div>
        {rev.author ?? m.unknownAuthor}
        {date && <span> · {date}</span>}
      </div>
      <div className="dp-docx__change-actions">
        {canDecide && (
          <>
            <button type="button" className="dp-btn dp-btn--primary" onClick={() => onDecide('accept')}>
              {m.accept}
            </button>
            <button type="button" className="dp-btn" onClick={() => onDecide('reject')}>
              {m.reject}
            </button>
          </>
        )}
        <button type="button" className="dp-btn dp-btn--text" onClick={onClose}>
          {m.close}
        </button>
      </div>
    </div>
  );
}
