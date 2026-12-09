/**
 * The Citations panel (CIT-18): every citation in document order with its label, what it quotes
 * or points at, its page and its status. Clicking an entry goes to it; the active citation is
 * marked and kept in view as it changes from the document, the keys or the app. A chunk of its
 * own, loaded by the side panel's Citations tab or `<DocViewerCitations>`.
 */
import { useEffect, useRef } from 'react';
import type { DocViewerController } from '../controller';
import { shortcutLabel } from '../viewer/commands';
import { useCitations } from './useCitations';

const Chevron = ({ up }: { up?: boolean }) => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={up ? 'M4 10l4-4 4 4' : 'M4 6l4 4 4-4'} />
  </svg>
);

export default function CitationsPanel({ viewer, onJump }: { viewer: DocViewerController; onJump?: () => void }) {
  const { m, num } = viewer.i18n;
  const c = useCitations(viewer);
  const listRef = useRef<HTMLOListElement>(null);
  const activeId = c.active?.citation.id;

  // Keep the active entry in view when it changes (from the document, the keys or the app).
  useEffect(() => {
    const list = listRef.current;
    const item = activeId ? list?.querySelector<HTMLElement>(`[data-citation-entry="${CSS.escape(activeId)}"]`) : undefined;
    if (!list || !item) return;
    const a = item.getBoundingClientRect();
    const b = list.getBoundingClientRect();
    if (a.top < b.top || a.bottom > b.bottom) list.scrollTop += a.top < b.top ? a.top - b.top : a.bottom - b.bottom;
  }, [activeId]);

  const title = (label: string, id: 'nextCitation' | 'previousCitation') => {
    const keys = viewer.commands[id].shortcuts;
    return keys.length ? `${label} (${shortcutLabel(keys[0]!)})` : label;
  };

  return (
    <div className="dp-cites">
      <div className="dp-cites__bar">
        <span className="dp-cites__where">{c.active?.place ? m.citationPosition(c.active.place.n, c.count) : m.citationsTab}</span>
        <button type="button" className="dp-btn" aria-label={m.previousCitation} title={title(m.previousCitation, 'previousCitation')} disabled={!c.count} onClick={c.prev}>
          <Chevron up />
        </button>
        <button type="button" className="dp-btn" aria-label={m.nextCitation} title={title(m.nextCitation, 'nextCitation')} disabled={!c.count} onClick={c.next}>
          <Chevron />
        </button>
      </div>
      {c.entries.length ? (
        <ol ref={listRef} className="dp-cites__list" aria-label={m.citationsTab}>
          {c.entries.map((e) => (
            <li key={e.citation.id} data-citation-entry={e.citation.id}>
              <button
                type="button"
                className="dp-cite"
                data-status={e.result.status}
                aria-current={e.active || undefined}
                onClick={() => {
                  c.goTo(e.citation.id);
                  onJump?.();
                }}
              >
                <span className="dp-cite__head">
                  {e.citation.label && <span className="dp-cite__label">{e.citation.label}</span>}
                  {e.where ? (
                    <span className="dp-cite__page dp-cite__where">{e.where}</span>
                  ) : (
                    e.result.page !== undefined && (
                      <span className="dp-cite__page">
                        {m.pageName(viewer.pageKind)} {num(e.result.page)}
                      </span>
                    )
                  )}
                </span>
                <span className="dp-cite__text" data-quote={e.citation.target.type === 'quote' || undefined}>
                  {e.text}
                </span>
                <span className="dp-cite__status">
                  {e.statusText}
                  {e.alsoOn && ` · ${e.alsoOn}`}
                </span>
              </button>
            </li>
          ))}
        </ol>
      ) : (
        <p className="dp-sidebar__empty">{m.noCitations}</p>
      )}
    </div>
  );
}
