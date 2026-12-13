import type { MarkupMode } from '@anypreview/core';
import { useI18n } from '../../messages';
import type { Decision } from './useReview';

const MODES: readonly MarkupMode[] = ['all', 'simple', 'final', 'original'];

export interface ReviewBarProps {
  /** Comments in the document (none: no switch for them). */
  comments: number;
  showComments: boolean;
  onShowComments: (show: boolean) => void;
  /** Tracked changes, when the document has any. */
  changes?: {
    count: number;
    markup: MarkupMode;
    onMarkup: (mode: MarkupMode) => void;
    /** Accept or reject them all; only when some can be. */
    onAll?: (decision: Decision) => void;
  };
}

/** The bar over a reviewed document: its comments, and how its tracked changes are shown. */
export function ReviewBar({ comments, showComments, onShowComments, changes }: ReviewBarProps) {
  const { m } = useI18n();
  return (
    <div className="dp-subbar">
      {comments > 0 && (
        <span className="dp-docx__review">
          <span>{m.commentCount(comments)}</span>
          <label className="dp-check">
            <input type="checkbox" checked={showComments} onChange={(e) => onShowComments(e.target.checked)} /> {m.showComments}
          </label>
        </span>
      )}
      {changes && (
        <span className="dp-docx__review">
          <span>{m.changeCount(changes.count)}</span>
          <label className="dp-check">
            {m.markup}
            <select className="dp-select" value={changes.markup} onChange={(e) => changes.onMarkup(e.target.value as MarkupMode)}>
              {MODES.map((mode) => (
                <option key={mode} value={mode}>
                  {m.markupMode(mode)}
                </option>
              ))}
            </select>
          </label>
          {changes.onAll && (
            <>
              <button type="button" className="dp-btn" onClick={() => changes.onAll!('accept')}>
                {m.acceptAll}
              </button>
              <button type="button" className="dp-btn" onClick={() => changes.onAll!('reject')}>
                {m.rejectAll}
              </button>
            </>
          )}
        </span>
      )}
    </div>
  );
}
